// Forge Code entry point: argument parsing, the REPL, slash commands, approvals.
import readline from "node:readline/promises";
import fs from "node:fs/promises";
import nodePath from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { createSession, resetConversation, runTurn, MODELS, EFFORTS, modelInfo, resolveModel } from "./agent.js";
import { fileURLToPath } from "node:url";
import { c, banner, box, cols, shortPath } from "./ui.js";
import { OpenModelError } from "./open-models.js";
import { createCliRenderer, previewText } from "./cli-render.js";
import { startWebServer } from "./server.js";

const VERSION = "0.1.0";
export const PROJECT_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..");
// The desktop app keeps the key in its own app-data folder (FORGE_ENV_PATH).
export const ENV_PATH = process.env.FORGE_ENV_PATH || nodePath.join(PROJECT_DIR, ".env");
export const hasKey = () => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

const HELP = `
${c.bold(c.flame("Commands"))}
  ${c.ember("/help")}              show this list
  ${c.ember("/clear")}             start a fresh conversation
  ${c.ember("/model")} [name]      switch model: ${Object.keys(MODELS).join(", ")} (or a full model id)
  ${c.ember("/effort")} [level]    how hard to think: ${EFFORTS.join(", ")}
  ${c.ember("/thinking")}          show or hide the thinking summaries
  ${c.ember("/cost")}              tokens and spend for this session
  ${c.ember("/init")}              have Marc write FORGE.md notes for this project
  ${c.ember("/memory")}            show the loaded FORGE.md
  ${c.ember("/allow")}             list or reset "always allow" approvals
  ${c.ember("/exit")}              leave the forge

${c.bold(c.flame("Tips"))}
  End a line with ${c.steel("\\")} to keep typing on the next line.
  Press ${c.steel("ctrl+c")} once to stop a turn, twice at the prompt to quit.
`;

function parseArgs(argv) {
  const opts = { model: resolveModel(process.env.FORGE_MODEL || "auto"), effort: process.env.FORGE_EFFORT || "high", prompt: null, autoApprove: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-m" || a === "--model") opts.model = resolveModel(argv[++i]);
    else if (a === "-e" || a === "--effort") opts.effort = argv[++i];
    else if (a === "-p" || a === "--print") opts.prompt = argv[++i];
    else if (a === "-y" || a === "--yes") opts.autoApprove = true;
    else if (a === "-v" || a === "--version") opts.version = true;
    else if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "web" && i === 0) opts.web = true;
    else if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--no-open") opts.noOpen = true;
    else if (!a.startsWith("-") && !opts.prompt) opts.prompt = argv.slice(i).join(" "), (i = argv.length);
  }
  return opts;
}

export async function loadMemory(root) {
  try {
    return (await fs.readFile(nodePath.join(root, "FORGE.md"), "utf8")).trim() || null;
  } catch {
    return null;
  }
}

function statusLine(s) {
  const parts = [
    c.ember("⚒ " + s.buddy),
    c.coal(s.model === "auto" ? "auto models" : s.model.replace(/^claude-/, "")),
    c.coal("effort " + s.effort),
    c.coal("$" + s.usage.cost.toFixed(4)),
    s.autoApprove ? c.rust("auto-approve on") : c.coal("/help"),
  ];
  const text = parts.join(c.coal("  ·  "));
  return c.coal("─".repeat(cols() - 2)) + "\n " + text;
}

export { VERSION };

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.version) return console.log(VERSION);
  if (opts.help) {
    console.log(`forge web [--port 4242] [--no-open]   open the browser UI\nforge [prompt] [-m opus|sonnet|haiku|fable] [-e ${EFFORTS.join("|")}] [-p prompt] [-y]\n${HELP}`);
    return;
  }
  if (!EFFORTS.includes(opts.effort)) opts.effort = "high";

  // A key saved from the browser setup screen lives in Forge's own .env file.
  try {
    process.loadEnvFile(ENV_PATH);
  } catch {}

  // The browser UI can ask for the key itself, so only the terminal needs it up front.
  if (!opts.web && !hasKey()) {
    console.log(
      box([
        c.bold(c.flame("No API key found")),
        "",
        "Tsuki Code talks to Claude through the Anthropic API.",
        `Get a key at ${c.under(c.steel("https://platform.claude.com/settings/keys"))} then run:`,
        "",
        c.steel("  export ANTHROPIC_API_KEY=sk-ant-..."),
        "",
        `Or run ${c.steel("npm start")} in ${shortPath(PROJECT_DIR)} and paste it in the browser.`,
      ]),
    );
    process.exitCode = 1;
    return;
  }

  const root = process.cwd();
  const memory = await loadMemory(root);
  const buddy = process.env.FORGE_BUDDY_NAME || "Marc";
  const session = createSession({ model: opts.model, effort: opts.effort, buddy, root, memory, autoApprove: opts.autoApprove });
  if (opts.web) return startWebServer(session, { port: opts.port || 4242, open: !opts.noOpen, version: VERSION });
  const renderer = createCliRenderer(session);

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY, historySize: 200 });
  let turnController = null;
  let lastSigint = 0;
  let closed = false;
  rl.on("close", () => (closed = true));
  rl.on("SIGINT", () => {
    if (turnController && !turnController.signal.aborted) {
      turnController.abort();
      return;
    }
    if (Date.now() - lastSigint < 1500) {
      console.log(c.coal("\n  The fire's banked. See you next time."));
      process.exit(0);
    }
    lastSigint = Date.now();
    rl.write(null, { ctrl: true, name: "u" });
    process.stdout.write(c.coal("\n  (press ctrl+c again to exit)\n"));
    rl.prompt();
  });

  const ask = async (tool, input, preview) => {
    console.log("");
    console.log(c.flame(`  ┃ ${buddy} wants to ${{ bash: "run a command", files: `organise files: ${tool.describe(input)}`, preview: `show you ${tool.describe(input)}`, media: `${tool.label.toLowerCase()}: ${tool.describe(input)}`, web: `use the web (${tool.label.toLowerCase()}: ${tool.describe(input)})` }[tool.permission] || `change ${input.path}`}`));
    if (preview) console.log(previewText(preview));
    const kind = { bash: "shell commands", files: "moving files", preview: "previews", media: "making pictures, videos and voices", web: "web searches, known pages and photo downloads" }[tool.permission] || "file edits";
    const q = `  ${c.ember("┃")} ${c.moss("[y]")} yes   ${c.flame("[a]")} always allow ${kind}   ${c.rust("[n]")} no ${c.coal("(add a note after n)")}  ${c.ember("›")} `;
    let answer;
    try {
      answer = (await rl.question(q, { signal: turnController?.signal })).trim();
    } catch {
      return { allow: false };
    }
    const lower = answer.toLowerCase();
    if (lower === "" || lower === "y" || lower === "yes") return { allow: true };
    if (lower === "a" || lower === "always") return { allow: true, always: true };
    const note = answer.replace(/^n(o)?\b[\s,:-]*/i, "").trim();
    return { allow: false, note: note || undefined };
  };

  const send = async (content) => {
    turnController = new AbortController();
    try {
      console.log("");
      await runTurn(session, content, { ask, emit: renderer.emit, signal: turnController.signal });
    } catch (err) {
      reportError(err);
    } finally {
      turnController = null;
    }
  };

  // One-shot mode: forge -p "explain this repo"
  if (opts.prompt && !process.stdin.isTTY) {
    await send(opts.prompt);
    rl.close();
    return;
  }

  console.log(banner({ version: VERSION, model: session.model, effort: session.effort, cwd: root, buddy, hasMemory: !!memory }));
  if (opts.prompt) await send(opts.prompt);

  while (!closed) {
    console.log("\n" + statusLine(session));
    let line;
    try {
      line = await readInput(rl);
    } catch {
      break;
    }
    if (line === null) break;
    const text = line.trim();
    if (!text) continue;
    if (text.startsWith("/")) {
      const result = await command(text, session, send);
      if (result === "exit") break;
      continue;
    }
    await send(text);
  }
  rl.close();
  console.log(c.coal("  The fire's banked. See you next time."));
}

async function readInput(rl) {
  const lines = [];
  let prompt = c.ember(" ▸ ");
  while (true) {
    const line = await rl.question(prompt);
    if (line.endsWith("\\")) {
      lines.push(line.slice(0, -1));
      prompt = c.coal(" ┆ ");
      continue;
    }
    lines.push(line);
    return lines.join("\n");
  }
}

async function command(text, s, send) {
  const [cmd, ...rest] = text.slice(1).split(/\s+/);
  const arg = rest.join(" ").trim();
  switch (cmd) {
    case "help":
    case "?":
      console.log(HELP);
      break;
    case "exit":
    case "quit":
      return "exit";
    case "clear":
      resetConversation(s);
      console.log(c.moss("  ✔ Fresh anvil. Conversation cleared."));
      break;
    case "model":
      if (!arg) {
        console.log(`  current: ${c.flame(s.model)}`);
        console.log(`  ${c.ember("auto".padEnd(7))} picks per task: ${c.coal(`worker ${modelInfo(s.roles.worker).label} · master ${modelInfo(s.roles.master).label} · reviewer ${modelInfo(s.roles.reviewer).label}`)}`);
        for (const [k, m] of Object.entries(MODELS)) console.log(`  ${c.ember(k.padEnd(7))} ${m.id}  ${c.coal(`$${m.price.in}/$${m.price.out} per MTok`)}`);
      } else {
        s.model = resolveModel(arg);
        console.log(c.moss(`  ✔ model → ${s.model}`));
      }
      break;
    case "effort":
      if (!EFFORTS.includes(arg)) console.log(`  current: ${c.flame(s.effort)}  ${c.coal("options: " + EFFORTS.join(", "))}`);
      else {
        s.effort = arg;
        console.log(c.moss(`  ✔ effort → ${arg}`));
      }
      break;
    case "thinking":
      s.showThinking = !s.showThinking;
      console.log(c.moss(`  ✔ thinking summaries ${s.showThinking ? "shown" : "hidden"}`));
      break;
    case "cost": {
      const u = s.usage;
      console.log(
        box([
          c.bold(c.flame("Session spend")),
          `${c.coal("input        ")} ${u.input.toLocaleString()} tokens`,
          `${c.coal("cache read   ")} ${u.cacheRead.toLocaleString()} tokens`,
          `${c.coal("cache write  ")} ${u.cacheWrite.toLocaleString()} tokens`,
          `${c.coal("output       ")} ${u.output.toLocaleString()} tokens`,
          `${c.coal("est. cost    ")} ${c.flame("$" + u.cost.toFixed(4))}  ${c.coal("(" + modelInfo(s.model).id + " list prices)")}`,
        ]),
      );
      break;
    }
    case "memory":
      console.log(s.memory ? s.memory : c.coal("  No FORGE.md in this workshop. Run /init to create one."));
      break;
    case "allow":
      if (arg === "reset") {
        s.allowed.clear();
        console.log(c.moss("  ✔ approvals reset — I'll ask again."));
      } else {
        console.log(`  always allowed: ${s.allowed.size ? [...s.allowed].join(", ") : c.coal("nothing")}  ${c.coal("(/allow reset to clear)")}`);
      }
      break;
    case "init":
      await send(
        "Explore this project and write a concise FORGE.md at the workshop root for future sessions: what the project is, how to build/test/run it, key directories, and code conventions. Keep it under 60 lines. If FORGE.md exists, improve it instead.",
      );
      s.memory = await loadMemory(s.root);
      break;
    default:
      console.log(c.rust(`  Unknown command /${cmd}.`) + c.coal(" Try /help."));
  }
}

export function describeError(err) {
  if (err instanceof OpenModelError) return ["The open model couldn't finish.", err.message];
  if (err instanceof Anthropic.AuthenticationError) return ["Your API key was rejected.", "Check ANTHROPIC_API_KEY."];
  if (err instanceof Anthropic.PermissionDeniedError) return ["This key can't use that model or feature.", err.message];
  if (err instanceof Anthropic.NotFoundError) return ["Model not found.", "Try switching to Opus."];
  if (err instanceof Anthropic.RateLimitError) return ["Rate limited.", "Give it a moment and try again."];
  if (err instanceof Anthropic.BadRequestError) return ["The API rejected the request.", err.message];
  if (err instanceof Anthropic.APIConnectionError) return ["Couldn't reach the API.", "Check your connection."];
  if (err instanceof Anthropic.APIError) return [`API error ${err.status ?? ""}`.trim(), err.message];
  return ["Something broke.", err?.message || String(err)];
}

function reportError(err) {
  const [title, detail] = describeError(err);
  console.log(`\n  ${c.rust("✖ " + title)}${detail ? c.coal("  " + detail) : ""}`);
}
