// Open models: local ones through Ollama, online ones through OpenRouter.
// Forge keeps every conversation in Claude's format. This file translates a
// copy for each request, so the saved history is never changed.
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export const ollamaUrl = () => process.env.FORGE_OLLAMA_URL || "http://127.0.0.1:11434";
const routerUrl = () => process.env.FORGE_OPENROUTER_URL || "https://openrouter.ai/api/v1";
// Ollama's default context is too small for coding; 16 GB Macs get a careful size.
const LOCAL_CONTEXT = os.totalmem() > 20 * 2 ** 30 ? 32768 : 16384;

export class OpenModelError extends Error {}

const catalog = new Map(); // id -> { id, tag, label, source, free, price, context }
// Forge's own names for the models it keeps on this Mac. "tag" stays Ollama's name, which
// is what Forge checks when it picks a model for a job; "label" is what people see.
// A name covers the model in any download size of it (qwen3.5:9b and qwen3.5:9b-q4_K_M).
// The third part is what each is built on, which the model says if someone asks.
const LOCAL_NAMES = [
  ["bonsai-2:27b", "Ginga 1.0 27b", "Bonsai 2 27B, an open model made by PrismML"],
  ["gpt-oss:20b", "Mangetsu 1.0 20b", "gpt-oss-20b, an open model made by OpenAI"],
  ["qwen3.5:9b", "Yoru 1.0 9b", "Qwen3.5 9B, an open model made by Alibaba's Qwen team"],
  ["ministral-3:8b", "Hoshi 1.0 8b", "Ministral 3 8B, an open model made by Mistral AI"],
  ["lfm3:1.7b", "Hotaru 1.0 1.7b", "LFM3 1.7B, an open model made by Liquid AI"],
];
// Models on this Mac that Forge leaves out of its list and never uses (owner's choice, Dec 6, 2026).
const LOCAL_HIDDEN = ["deepseek-r1:8b", "gemma4:e4b", "granite4.1:8b", "qwen3:14b", "qwen3:8b"];
const isTag = (name, base) => name === base || name.startsWith(base + "-");
// A model id Forge doesn't use any more, such as a choice saved before it was hidden.
export const isHiddenLocal = (id) => /^ollama:/.test(id || "") && LOCAL_HIDDEN.some((base) => isTag(id.slice(7), base));
const named = (name) => LOCAL_NAMES.find(([base]) => isTag(name, base));
const localLabel = (name) => named(name)?.[1] || name;
// Added to every instruction a named model on this Mac gets, so it knows its own name.
export function openIdentity(id, buddy) {
  const m = catalog.get(id);
  if (!m?.builtOn) return "";
  return `\n\nWhich AI you are: the model you run on is called ${m.label}, and it runs on this Mac. If someone asks which model or AI you are, say you're ${buddy}, running on ${m.label}. Only if they ask what ${m.label} is built on, say ${m.builtOn}.`;
}
let problems = {};
export const isOpen = (id) => /^(ollama|openrouter):/.test(id || "");
export const openModel = (id) => catalog.get(id);
// Can this model's private thinking be turned off?
export const canSkipThinking = (id) => !!catalog.get(id)?.thinking && !/^gpt-oss/.test(catalog.get(id).tag);
export const openModels = () => [...catalog.values()];
export const openProblems = () => problems;
const nameOf = (id) => id.slice(id.indexOf(":") + 1);

async function getJson(url, init = {}) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Where Ollama's program can be on a Mac.
const ollamaPlaces = () => [
  process.env.FORGE_OLLAMA_BIN,
  path.join(os.homedir(), ".local/ollama/ollama"),
  "/Applications/Ollama.app/Contents/Resources/ollama",
  path.join(os.homedir(), "Applications/Ollama.app/Contents/Resources/ollama"),
  "/opt/homebrew/bin/ollama",
  "/usr/local/bin/ollama",
].filter(Boolean);

const ollamaUp = () => fetch(`${ollamaUrl()}/api/version`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);

let starting = null;
// Nothing starts Ollama after the Mac restarts, so Forge does it when it isn't
// running. It only listens on this Mac, and keeps running after Forge quits.
// Skipped when Forge is pointed at another Ollama (FORGE_OLLAMA_URL).
export function startOllama() {
  if (process.env.FORGE_OLLAMA_URL || process.env.FORGE_NO_OLLAMA_START) return Promise.resolve(false);
  starting ??= (async () => {
    if (await ollamaUp()) return true;
    const bin = ollamaPlaces().find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });
    if (!bin) return false;
    const logs = path.join(os.homedir(), ".ollama", "logs");
    fs.mkdirSync(logs, { recursive: true });
    const out = fs.openSync(path.join(logs, "server.log"), "a");
    try {
      const child = spawn(bin, ["serve"], { detached: true, stdio: ["ignore", out, out], cwd: os.homedir(), env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" } });
      child.on("error", () => {});
      child.unref();
    } finally {
      fs.closeSync(out);
    }
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await ollamaUp()) return true;
    }
    return false;
  })().finally(() => { starting = null; });
  return starting;
}

// Only lists models that can use tools; Buddy can't edit files without them.
export async function refreshOpenModels() {
  const found = [];
  const trouble = {};
  await startOllama().catch(() => false);
  try {
    const { models = [] } = await getJson(`${ollamaUrl()}/api/tags`);
    for (const m of models) {
      // Ollama's "cloud" models send your code online, so they don't belong under "on this Mac".
      if (m.remote_host || /[-:]cloud$/.test(m.name)) continue;
      if (LOCAL_HIDDEN.some((base) => isTag(m.name, base))) continue;
      const info = await getJson(`${ollamaUrl()}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: m.name }) }).catch(() => null);
      if (!info?.capabilities?.includes("tools")) continue;
      const max = Number(Object.entries(info.model_info || {}).find(([k]) => k.endsWith(".context_length"))?.[1]) || LOCAL_CONTEXT;
      found.push({ id: `ollama:${m.name}`, tag: m.name, label: localLabel(m.name), builtOn: named(m.name)?.[2], source: "ollama", size: m.size || 0, free: true, vision: info.capabilities.includes("vision"), thinking: info.capabilities.includes("thinking"), price: { in: 0, out: 0 }, context: Math.min(max, LOCAL_CONTEXT) });
    }
  } catch {
    trouble.ollama = "Ollama isn't running and Tsuki Code couldn't start it. Open the Ollama app, then click refresh.";
  }
  if (process.env.OPENROUTER_API_KEY) {
    try {
      const { data = [] } = await getJson(`${routerUrl()}/models`);
      for (const m of data) {
        if (!m.supported_parameters?.includes("tools") || m.id.endsWith(":batch")) continue;
        const price = { in: Number(m.pricing?.prompt) * 1e6, out: Number(m.pricing?.completion) * 1e6 };
        if (!(price.in >= 0 && price.out >= 0)) continue; // unknown or variable price
        // A ":free" model has its own name, so it can't quietly turn into a paid one.
        const free = price.in === 0 && price.out === 0 && (m.id.endsWith(":free") || m.id === "openrouter/free");
        if (!free && !/^(deepseek|qwen)\//.test(m.id)) continue;
        found.push({ id: `openrouter:${m.id}`, tag: m.id, label: m.id, source: "openrouter", free, price, context: Number(m.context_length) || 32768 });
      }
    } catch (err) {
      trouble.openrouter = `Couldn't load OpenRouter's models (${err.message}).`;
    }
  }
  catalog.clear();
  // Named models first, in the order the owner listed them (largest first); then the rest by name.
  const order = (m) => { const i = LOCAL_NAMES.findIndex(([base]) => isTag(m.tag, base)); return i < 0 ? LOCAL_NAMES.length : i; };
  for (const m of found.sort((a, b) => a.source.localeCompare(b.source) || Number(b.free) - Number(a.free) || order(a) - order(b) || a.label.localeCompare(b.label))) catalog.set(m.id, m);
  problems = trouble;
}

export async function checkRouterKey(key) {
  const res = await fetch(`${routerUrl()}/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 401 || res.status === 403) throw new Error("OpenRouter rejected this key.");
  if (!res.ok) throw new Error(`OpenRouter couldn't check the key (HTTP ${res.status}).`);
}

// Claude-format history -> chat messages. Claude's private thinking is left out.
export function toChat(system, messages, local, withImages = false) {
  const out = [{ role: "system", content: system }];
  const names = new Map();
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    if (m.role === "assistant") {
      const uses = blocks.filter((b) => b.type === "tool_use");
      const msg = { role: "assistant", content: text };
      if (uses.length) {
        msg.tool_calls = uses.map((u) => {
          names.set(u.id, u.name);
          const fn = { name: u.name, arguments: local ? u.input : JSON.stringify(u.input) };
          return local ? { function: fn } : { id: u.id, type: "function", function: fn };
        });
      }
      if (text || uses.length) out.push(msg);
      continue;
    }
    for (const r of blocks.filter((b) => b.type === "tool_result")) {
      const body = typeof r.content === "string" ? r.content : (r.content || []).map((b) => (b.type === "text" ? b.text : `[${b.type} not shown]`)).join("\n");
      const content = (r.is_error ? "Error: " : "") + (body || "(no output)");
      out.push(local ? { role: "tool", tool_name: names.get(r.tool_use_id), content } : { role: "tool", tool_call_id: r.tool_use_id, content });
    }
    const pictures = withImages ? blocks.filter((b) => b.type === "image" && b.source?.type === "base64").map((b) => b.source.data) : [];
    if (text || pictures.length) out.push({ role: "user", content: text, ...(pictures.length ? { images: pictures } : {}) });
  }
  return out;
}

// Shortens old tool results and old file contents, keeping the newest messages
// whole. Works on a copy.
export function shorten(messages, keep) {
  const cut = messages.length - keep;
  return messages.map((m, i) => {
    if (i >= cut || typeof m.content === "string") return m;
    return {
      ...m,
      content: m.content.map((b) => {
        if (b.type === "tool_result") {
          const text = typeof b.content === "string" ? b.content : JSON.stringify(b.content);
          return text.length > 500 ? { ...b, content: `${text.slice(0, 200)}\n[Older result shortened. Use the tool again if you need the rest.]` } : b;
        }
        if (b.type === "tool_use" && b.input && typeof b.input === "object") {
          const input = Object.fromEntries(Object.entries(b.input).map(([k, v]) => [k, typeof v === "string" && v.length > 500 ? `[Older content left out: ${v.length} characters. Use read_file to see the file now.]` : v]));
          return { ...b, input };
        }
        return b;
      }),
    };
  });
}

/**
 * Stream one reply. Returns a Claude-format message, plus `cost` in dollars.
 * on.text / on.thinking / on.tool report progress.
 */
export async function streamOpen({ model, system, tools, messages, signal, on, format, images, think, warm, keep }) {
  // The list may be from a moment when Ollama was off: look again once.
  if (!catalog.get(model) && /^ollama:/.test(model || "")) await refreshOpenModels().catch(() => {});
  const info = catalog.get(model);
  if (!info) throw new OpenModelError("That model isn't available. Refresh the list under ⋯ → open models.");
  const local = info.source === "ollama";
  let sent = messages;
  let chat = toChat(system, sent, local);
  if (images?.length && !(local && info.vision)) throw new OpenModelError(`${info.label} can't look at images.`);
  const toolList = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));

  // Stop instead of letting the server silently drop the start of the conversation.
  const reserve = Math.min(16000, Math.floor(info.context / 3));
  const tooLong = () => Buffer.byteLength(JSON.stringify(chat) + JSON.stringify(toolList)) / 3 > info.context - reserve;
  for (const keep of [10, 6, 3, 1]) {
    if (!tooLong()) break;
    sent = shorten(messages, keep);
    chat = toChat(system, sent, local);
  }
  if (tooLong()) throw new OpenModelError(`This conversation is too long for ${info.label}. Click + new, or switch to a Claude model.`);

  if (local && info.vision) chat = toChat(system, sent, local, true); // attached pictures, only to models on this Mac
  if (images?.length) chat.at(-1).images = images; // after the size check: pictures aren't counted as text

  const body = local
    ? { model: nameOf(model), messages: chat, ...(toolList.length ? { tools: toolList } : {}), ...(format ? { format } : {}), ...(think === false && canSkipThinking(model) ? { think: false } : {}), ...(keep ? { keep_alive: keep } : {}), stream: true, options: { num_ctx: info.context, num_predict: warm ? 1 : reserve, ...(format ? { temperature: 0 } : {}) } }
    : { model: nameOf(model), messages: chat, tools: toolList, stream: true, max_tokens: reserve, usage: { include: true } };
  let res;
  try {
    res = await fetch(local ? `${ollamaUrl()}/api/chat` : `${routerUrl()}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(local ? {} : { authorization: `Bearer ${process.env.OPENROUTER_API_KEY || ""}` }) },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new OpenModelError(local ? "Couldn't reach Ollama. Open the Ollama app and try again." : "Couldn't reach OpenRouter.");
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    if (res.status === 401) throw new OpenModelError("OpenRouter rejected your key. Add it again under ⋯ → open models.");
    if (res.status === 402) throw new OpenModelError("OpenRouter says your account needs credit for this model.");
    if (res.status === 429) throw new OpenModelError(`${info.label} has hit its usage limit. Wait a while or pick another model.`);
    // Ollama sometimes can't read a tool request the model wrote. Trying the step again usually works.
    if (local && res.status === 500 && /XML syntax|parsing tool call|tool call|unexpected end of JSON|expected element type/i.test(detail)) throw Object.assign(new OpenModelError(`${info.label} wrote a tool request Ollama couldn't read.`), { garbled: true });
    throw new OpenModelError(`${info.label} returned an error (HTTP ${res.status}). ${detail}`);
  }

  let text = "";
  let finished = null;
  const calls = new Map();
  const usage = { input_tokens: 0, output_tokens: 0 };
  let cost = 0;
  const addText = (s) => { if (s) { text += s; on.text(s); } };

  const handle = (d) => {
    if (d.error) {
      const why = String(d.error.message || d.error).slice(0, 240);
      // A local model sometimes writes a tool request Ollama can't read. Nothing
      // has run yet and it costs nothing, so that step can safely be tried again.
      throw Object.assign(new OpenModelError(`${info.label}: ${why}`), { garbled: local && /syntax error|pars(e|ing)\b|unmarshal|invalid character|expected element type/i.test(why) });
    }
    if (local) {
      if (d.message?.thinking) on.thinking(d.message.thinking);
      addText(d.message?.content);
      for (const tc of d.message?.tool_calls || []) {
        calls.set(calls.size, { name: tc.function?.name, args: tc.function?.arguments });
        on.tool(tc.function?.name);
      }
      if (d.done) {
        finished = d.done_reason || "stop";
        usage.input_tokens = d.prompt_eval_count || 0;
        usage.output_tokens = d.eval_count || 0;
      }
      return;
    }
    const choice = d.choices?.[0];
    const delta = choice?.delta || {};
    if (delta.reasoning) on.thinking(delta.reasoning);
    addText(delta.content);
    for (const tc of delta.tool_calls || []) {
      const key = tc.index ?? 0;
      const call = calls.get(key) || { name: "", args: "" };
      if (tc.function?.name && !call.name) { call.name = tc.function.name; on.tool(call.name); }
      call.args += tc.function?.arguments || "";
      calls.set(key, call);
    }
    if (choice?.finish_reason) finished = choice.finish_reason;
    if (d.usage) {
      usage.input_tokens = d.usage.prompt_tokens || 0;
      usage.output_tokens = d.usage.completion_tokens || 0;
      cost = Number(d.usage.cost ?? (usage.input_tokens * info.price.in + usage.output_tokens * info.price.out) / 1e6) || 0;
    }
  };

  const decoder = new TextDecoder();
  let buf = "";
  const line = (raw) => {
    let s = raw.trim();
    if (!local) {
      if (!s.startsWith("data:")) return;
      s = s.slice(5).trim();
      if (s === "[DONE]") return;
    }
    if (s) handle(JSON.parse(s));
  };
  try {
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    }
    line(buf);
  } catch (err) {
    if (signal?.aborted || err instanceof OpenModelError) throw err;
    throw new OpenModelError(`The connection to ${info.label} was interrupted.`);
  }
  // Never act on half a reply.
  if (!finished || finished === "error") throw new OpenModelError(`${info.label} stopped before finishing its reply.`);

  const content = [];
  if (text.trim()) content.push({ type: "text", text });
  for (const call of calls.values()) {
    let input = call.args;
    if (typeof input === "string") {
      try {
        input = JSON.parse(input || "{}");
      } catch {
        input = null;
      }
    }
    const valid = input && typeof input === "object" && !Array.isArray(input);
    content.push({
      type: "tool_use",
      id: `toolu_open_${crypto.randomBytes(12).toString("hex")}`,
      // Claude reads this history later and only accepts plain names.
      name: String(call.name || "unknown").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "unknown",
      // Broken input is replaced, so the tool's own check rejects it.
      input: valid ? input : { invalid_json: String(call.args).slice(0, 500) },
    });
  }
  // Some models put everything in their private thinking and say nothing.
  const empty = !content.length;
  if (empty) content.push({ type: "text", text: "(no reply)" });
  return { content, empty, model, usage, cost, stop_reason: finished === "length" ? "max_tokens" : calls.size ? "tool_use" : "end_turn" };
}
