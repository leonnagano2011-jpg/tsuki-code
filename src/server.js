// Local web server for the browser UI. Listens on 127.0.0.1 only and requires
// a per-run token, so other websites in your browser can't drive the agent.
import http from "node:http";
import { readActivity, controlStatus, controlShot, stopControl, screenLocked } from "./control.js";
import { readJobs, saveJobs, updateJob, newJob, nextRunAt, idleSeconds, sleepScreen, JobError } from "./jobs.js";
import { listSnapshots, goBack, TimeMachineError } from "./timemachine.js";
import { readFacts, addFact, removeFact, ExtraError } from "./extras.js";
import { alert, publicKey, addDevice, devices, removeAllDevices, PushError } from "./push.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import nodePath from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runTurn, createSession, warmUp, resetConversation, pickReviewers, goesOnline, MAX_REVIEWERS, DEFAULT_ROLES, MODELS, EFFORTS, modelInfo, resolveModel } from "./agent.js";
import { BOX, confine, confineReal, realFile, ToolError } from "./tools.js";
import os from "node:os";
import { saveUpload, UploadError, MAX_UPLOAD, MAX_FILES } from "./uploads.js";
import Anthropic from "@anthropic-ai/sdk";
import { describeError, loadMemory, hasKey, ENV_PATH } from "./index.js";
import { c } from "./ui.js";
import { listen, say, startVoice, stopVoice, voiceReady, MAX_RECORDING } from "./voice.js";
import { MediaError, beforeHeavy, mediaReady } from "./media.js";
import { ConnectionManager, PRESETS, searchRegistry, forgeApp, checkElicitAnswer, AnswerError } from "./connections.js";
import { isOpen, openModel, openModels, openProblems, refreshOpenModels, checkRouterKey, isHiddenLocal } from "./open-models.js";

const WEB_DIR = nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), "..", "web");
const STATIC = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/style.css": ["style.css", "text/css"], "/favicon.svg": ["favicon.svg", "image/svg+xml"], "/buddy.js": ["buddy.js", "text/javascript"], "/mark.js": ["mark.js", "text/javascript"], "/voice.js": ["voice.js", "text/javascript"], "/voice-core.js": ["voice-core.js", "text/javascript"], "/voice-worklet.js": ["voice-worklet.js", "text/javascript"] };
const IGNORED = new Set(["node_modules", ".git", "dist", "build", ".next", ".venv", "__pycache__", ".DS_Store"]);
const MAX_LOG = 6000;

// Optional private access through Tailscale Serve. Both values must be set and valid.
export function cleanRemote(r) {
  const host = String(r?.host || "").toLowerCase();
  const login = String(r?.login || "").trim().toLowerCase();
  return /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(host) && /^[^\s@]+@[^\s@]+$/.test(login) ? { host, login } : null;
}

// "mac", "remote" (the owner's account, through Tailscale Serve), or null to refuse.
// Serve removes any Tailscale-User-* headers a visitor sends and adds its own.
// Forge still only listens on this Mac, so other devices can't skip Serve.
export function whereFrom(headers, remote) {
  const host = (headers.host || "").replace(/:\d+$/, "").toLowerCase();
  const passedOn = Object.keys(headers).some((h) => h.startsWith("tailscale-") || h.startsWith("x-forwarded-") || h === "forwarded");
  if (["127.0.0.1", "localhost"].includes(host)) return passedOn ? null : "mac";
  if (!remote || host !== remote.host || headers["tailscale-funnel-request"]) return null;
  return String(headers["tailscale-user-login"] || "").toLowerCase() === remote.login ? "remote" : null;
}

export async function startWebServer(session, { port, open, version, embedded = false, token: fixedToken, remote: remoteSetting, trash }) {
  const remote = cleanRemote(remoteSetting);
  const token = /^[a-f0-9]{32}$/.test(fixedToken || "") ? fixedToken : crypto.randomBytes(16).toString("hex");
  const clients = new Set();
  const log = []; // event history, replayed when the page reloads
  const pending = new Map(); // approval id -> resolve
  let controller = null;
  let turnStartedAt = null;
  let job = null; // the job from the list that Marc is doing now: { id, title, controller, session }

  // Kept next to the API key, readable only by this user.
  const connections = new ConnectionManager({
    file: nodePath.join(nodePath.dirname(ENV_PATH), "connections.json"),
    openUrl: openBrowser,
    onChange: () => pushState(),
  });
  session.connections = connections;

  // Model choices survive a restart. Auto-approve and paid open models never do.
  const prefsFile = nodePath.join(nodePath.dirname(ENV_PATH), "preferences.json");
  const claudeIds = new Set(Object.values(MODELS).map((m) => m.id));
  const keepable = (id) => claudeIds.has(id) || (/^ollama:./.test(id) && !isHiddenLocal(id)) || /^openrouter:(.+:free|openrouter\/free)$/.test(id);
  try {
    const p = JSON.parse(await fs.readFile(prefsFile, "utf8"));
    if (session.model === "auto" && keepable(p.model)) session.model = p.model; // a model given at launch wins
    if (EFFORTS.includes(p.effort)) session.effort = p.effort;
    if (typeof p.review === "boolean") session.review = p.review;
    if (Array.isArray(p.reviewers)) {
      const kept = p.reviewers.filter((id) => claudeIds.has(id) || /^ollama:./.test(id)).slice(0, MAX_REVIEWERS);
      if (kept.length) session.reviewers = kept;
    }
    for (const r of ["master", "worker", "reviewer"]) {
      const id = p.roles?.[r];
      if (claudeIds.has(id) || (r === "worker" && keepable(id))) session.roles[r] = id;
    }
    if (typeof p.smartControl === "boolean") session.smartControl = p.smartControl;
    if (typeof p.workWhileAway === "boolean") session.workWhileAway = p.workWhileAway;
    if ([0, 0.3, 1, 3].includes(p.takeoverCap)) session.takeoverCap = p.takeoverCap;
    if (typeof p.claudeDrives === "boolean") session.claudeDrives = p.claudeDrives;
  } catch {} // none saved yet, or unreadable: use the defaults
  const savePrefs = async () => {
    const { model, effort, review, reviewers, roles, smartControl, workWhileAway, takeoverCap, claudeDrives } = session;
    await fs.mkdir(nodePath.dirname(prefsFile), { recursive: true });
    await fs.writeFile(prefsFile, JSON.stringify({ model, effort, review, reviewers, roles, smartControl: !!smartControl, workWhileAway: !!workWhileAway, takeoverCap, claudeDrives: !!claudeDrives }, null, 2), { mode: 0o600 });
  };

  // Someone without an Anthropic key starts on a free model on this Mac,
  // instead of being stopped by the key screen.
  function freeDefault() {
    const local = openModels().filter((m) => m.source === "ollama");
    const liked = ["qwen3.5", "qwen3", "gemma4", "ministral", "granite"];
    for (const name of liked) {
      const m = local.filter((x) => x.tag.startsWith(name + ":")).sort((a, b) => a.size - b.size)[0];
      if (m) return m;
    }
    return local[0] || openModels().find((m) => m.source === "openrouter" && m.free) || null;
  }
  function adoptFree() {
    if (hasKey() || isOpen(session.model) || controller) return;
    const m = freeDefault();
    if (m) session.model = m.id;
  }

  const state = () => ({
    version,
    computer: controlStatus(),
    buddy: session.buddy,
    root: session.root,
    model: session.model,
    effort: session.effort,
    showThinking: session.showThinking,
    autoApprove: session.autoApprove,
    allowed: [...session.allowed],
    hasMemory: !!session.memory,
    busy: !!controller || !!job,
    away: !!session.away,
    smartControl: !!session.smartControl,
    takeoverCap: session.takeoverCap,
    claudeDrives: !!session.claudeDrives,
    workWhileAway: !!session.workWhileAway,
    job: job ? { id: job.id, title: job.title } : null,
    phoneAlerts: devices().length,
    voice: voiceReady(),
    editParts: mediaReady("part"),
    turnStartedAt,
    usage: session.usage,
    models: Object.entries(MODELS).map(([key, m]) => ({ key, id: m.id, label: m.label, price: m.price })),
    efforts: EFFORTS,
    roles: session.roles,
    review: session.review,
    reviewers: session.reviewers,
    maxReviewers: MAX_REVIEWERS,
    nextReviewers: pickReviewers(session, new Set(session.model === "auto" ? [] : [session.model])).map((id) => modelInfo(id).label),
    // Only Claude needs an Anthropic key: free models work without one.
    needsKey: !hasKey() && !isOpen(session.model),
    hasClaudeKey: hasKey(),
    freeChoice: freeDefault()?.id || null,
    desktop: !!embedded,
    openModels: openModels().filter((m) => m.free || session.allowPaidOpen),
    openProblems: openProblems(),
    openRouterKey: !!process.env.OPENROUTER_API_KEY,
    allowPaidOpen: session.allowPaidOpen,
    connections: connections.list(),
    callbackUrl: connections.redirectUrl,
    // Services with Forge's own app need no setup: one click, then Allow on the service's page.
    // Services that only admit registered apps, before Forge's own app is filled in, show as
    // "coming soon"; using one's own app there stays available behind an "advanced" link.
    presets: PRESETS.map(({ id, name, about, group, needsClient, key, how, localhost }) => {
      const plain = about.replace(/\s*\(needs your own [^)]*\)/, "");
      if (forgeApp(id)) return { id, name, about: plain, group, builtIn: true };
      return { id, name, about: plain, group, needsClient: !!needsClient, soon: !!needsClient, key: !!key, how: how || "", localhost: !!localhost };
    }),
    // Connected after this conversation began: available from the next one.
    connectionsPending: !!session.frozen && connections.toolDefs().defs.some((d) => !session.frozen.routes.has(d.name)),
  });

  const broadcast = (event, { keep = true } = {}) => {
    if (keep) {
      log.push(event);
      if (log.length > MAX_LOG) log.splice(0, log.length - MAX_LOG);
    }
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of clients) if (!res.writableEnded && !res.destroyed) res.write(data);
  };
  const pushState = () => broadcast({ type: "state", state: state() }, { keep: false });

  const ask = (tool, input, preview, id) =>
    new Promise((resolve) => {
      const signal = controller?.signal;
      const finish = (answer) => {
        pending.delete(id);
        signal?.removeEventListener("abort", onAbort);
        broadcast({ type: "approval_done", id, decision: answer.allow ? (answer.always ? "always" : answer.auto ? "auto" : "yes") : "no", note: answer.note || null });
        resolve(answer);
      };
      const onAbort = () => finish({ allow: false });
      signal?.addEventListener("abort", onAbort, { once: true });
      pending.set(id, finish);
      if (session.away) notifyAway("Marc needs your OK", "Open Tsuki Code to allow or deny.", "approval");
      broadcast({ type: "approval", id, label: tool.label, permission: tool.permission, allowAlways: tool.allowAlways !== false, detail: input.path || input.command || tool.describe?.(input) || "", preview });
    });

  // Esc stops computer control through this.
  session.stopTurn = () => controller?.abort();

  // Away mode: alerts on your phone (and this Mac). They never say what you asked.
  const notifyAway = (title, body, tag) => {
    alert(title, body, tag).catch(() => {});
    try { session.notify?.(title, body); } catch {}
  };

  // In voice mode, get the chat model ready whenever nothing else is happening.
  let warming = null;
  let warm = ""; // the model that's ready
  let talkedAt = 0;
  const coolDown = () => { warm = ""; warming?.abort(); };
  beforeHeavy.add(coolDown);
  const warmLater = () => {
    if (controller || warm === session.model || Date.now() - talkedAt > 10 * 60_000) return;
    warming?.abort();
    const mine = (warming = new AbortController());
    const model = session.model;
    warmUp(session, AbortSignal.any([mine.signal, AbortSignal.timeout(90_000)])).then((done) => { if (done && warming === mine) warm = model; }, () => {});
  };

  let restoring = false;
  const send = (text, files = [], spoken = false, mark = null) => {
    if (controller || restoring || job) return false;
    warming?.abort(); // answering always comes first
    if (spoken) talkedAt = Date.now();
    controller = new AbortController();
    turnStartedAt = Date.now();
    const away = !!session.away;
    let failed = false;
    if (away) session.keepAwake?.(true); // the Mac doesn't sleep while Marc works
    broadcast({ type: "user", text, files: files.map(({ name, kind, path }) => ({ name, kind, path })), ...(mark ? { mark: mark.path } : {}), at: Date.now() });
    pushState();
    runTurn(session, text, {
      ask, signal: controller.signal, files, spoken, mark,
      emit: (e) => {
        if (e.type === "review_start") { stopVoice(); coolDown(); } // reviewers need the memory
        // Step alerts say only how far Marc got: the details stay in Forge.
        if (session.away && e.type === "control_step" && e.kind === "step_done") notifyAway(`Marc finished step ${e.step} of ${e.of}`, "Open Tsuki Code to see a picture and what was done.", "step");
        broadcast(e);
      },
    })
      .catch((err) => {
        failed = true;
        const [title, detail] = describeError(err);
        broadcast({ type: "error", title, detail });
      })
      .finally(async () => {
        const stopped = controller?.signal.aborted;
        controller = null;
        turnStartedAt = null;
        if (away) {
          session.keepAwake?.(false);
          if (stopped) notifyAway("Marc stopped", "The task was stopped. Open Tsuki Code to see how far it got.", "done");
          else if (failed) notifyAway("Marc ran into a problem", "Open Tsuki Code to see what happened.", "done");
          else notifyAway("Marc is done", "Open Tsuki Code to see what was done.", "done");
        }
        session.memory = await loadMemory(session.root);
        pushState();
        if (spoken) warmLater();
      });
    return true;
  };

  // ── Jobs ─────────────────────────────────────────────────────────────────
  // Work from the list runs one job at a time, when Marc isn't busy, each in a fresh
  // conversation with the same model and settings. Its plan is allowed on auto (the owner
  // chose that when adding it), but anything else that needs a yes waits for the owner,
  // with an alert on the phone, for up to an hour. Alerts never say what the job is.
  const ANSWER_WITHIN = 60 * 60_000;
  const askForJob = (j, signal) => (tool, input, preview, id) => {
    if (preview?.kind === "plan") return Promise.resolve({ allow: true, auto: true });
    return new Promise((resolve) => {
      const finish = (answer) => {
        pending.delete(id);
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        broadcast({ type: "approval_done", id, decision: answer.allow ? (answer.always ? "always" : answer.auto ? "auto" : "yes") : "no", note: answer.note || null });
        resolve(answer);
      };
      const onAbort = () => finish({ allow: false });
      const timer = setTimeout(() => finish({ allow: false, note: "Nobody answered within an hour, so Marc didn't do it." }), ANSWER_WITHIN);
      signal.addEventListener("abort", onAbort, { once: true });
      pending.set(id, finish);
      notifyAway("A Tsuki Code job needs your OK", "Open Tsuki Code to allow or deny.", "approval");
      broadcast({ type: "approval", id, label: tool.label, permission: tool.permission, allowAlways: false, detail: input.path || input.command || tool.describe?.(input) || "", preview, job: j.title });
    });
  };

  // A connected service asking the owner something in the middle of a task (MCP "elicitation",
  // form mode). It shows as a card from that service and only the owner's own answer goes back:
  // auto-approve, "always" and jobs never answer it. Stopping the turn or job cancels it, and so
  // does nobody answering within an hour. Alerts never say what it asks, or which service asks.
  connections.onElicit = ({ service, message, fields, signal }) =>
    new Promise((resolve) => {
      const id = `ask_${crypto.randomBytes(8).toString("hex")}`;
      const stops = [signal, controller?.signal, job?.controller.signal].filter(Boolean);
      const finish = (answer, why) => {
        if (pending.get(id) !== finish) return;
        pending.delete(id);
        clearTimeout(timer);
        for (const s of stops) s.removeEventListener("abort", onAbort);
        broadcast({ type: "elicit_done", id, action: answer.action, ...(why ? { why } : {}) });
        resolve(answer);
      };
      finish.form = fields; // marks this as a service's question, for /api/answer
      const onAbort = () => finish({ action: "cancel" }, "stopped");
      const timer = setTimeout(() => finish({ action: "cancel" }, "timeout"), ANSWER_WITHIN);
      pending.set(id, finish);
      for (const s of stops) s.addEventListener("abort", onAbort, { once: true });
      if (session.away || job) notifyAway("Tsuki Code needs your answer", "A connected service is asking you something. Open Tsuki Code to answer.", "approval");
      broadcast({ type: "elicit", id, service, message, fields, ...(job ? { job: job.title } : {}) });
      if (stops.some((s) => s.aborted)) onAbort();
    });

  const runJob = async (j) => {
    const js = createSession({ model: session.model, effort: session.effort, buddy: session.buddy, root: session.root, memory: session.memory, smartControl: session.smartControl });
    js.takeoverCap = session.takeoverCap;
    js.claudeDrives = session.claudeDrives;
    js.allowed = new Set([...(j.allow || ["web"])].filter((k) => k !== "bash" || (j.allow || []).includes("bash")));
    js.readServices = (j.allow || []).includes("services"); // reading from connected services without asking; changes still ask
    Object.assign(js, { roles: { ...session.roles }, autoApprove: session.autoApprove, review: session.review, reviewers: session.reviewers, allowPaidOpen: session.allowPaidOpen, away: session.away, capture: session.capture, notify: session.notify, keepAwake: session.keepAwake, connections: session.connections });
    // From the phone, computer control only works in away mode, as for any request from there.
    js.turnFrom = j.from === "remote" ? "remote" : "mac";
    js.shots = session.shots ??= new Map(); // step pictures show in Tsuki Code like any other
    const ctl = new AbortController();
    js.stopTurn = () => ctl.abort();
    job = { id: j.id, title: j.title, controller: ctl, session: js };
    session.activeJob = js;
    updateJob(j.id, (x) => { x.status = "running"; x.note = ""; });
    broadcast({ type: "job", id: j.id, title: j.title, status: "running" });
    pushState();
    session.keepAwake?.(true);
    const run = { at: Date.now(), reply: "", steps: [] };
    let locked = false;
    // A job that worked before: Marc gets the steps that worked last time, to follow if the screen looks the same.
    const before = (j.runs || []).find((r) => r.ok && !r.stopped && r.trail?.length && !r.checked?.failed?.length);
    const text = before ? `${j.text}\n\n[Tsuki Code: this job ran before and worked. The steps that worked last time, in order:\n${before.trail.map((t, k) => `${k + 1}. ${t}`).join("\n")}\nDo the same if the screen looks the same, checking each step. If something looks different, work it out as usual.]` : j.text;
    try {
      await runTurn(js, text, {
        signal: ctl.signal, files: [], spoken: false,
        ask: askForJob(j, ctl.signal),
        emit: (e) => {
          if (e.type === "text_delta" && e.agent !== "worker" && e.agent !== "services") run.reply = (run.reply + e.text).slice(-4000);
          if (e.type === "control_step") { run.steps.push({ step: e.step, of: e.of, title: e.title, did: e.did, shot: e.shot }); broadcast({ type: "job", id: j.id, title: j.title, status: "running", step: e.step, of: e.of }); }
          if (e.type === "tool_result" && e.summary === "screen locked") locked = true;
        },
      });
      run.ok = true;
    } catch (err) {
      run.ok = false;
      run.error = describeError(err)[0];
    }
    run.stopped = ctl.signal.aborted;
    run.checked = js.control?.checked || null;
    run.takeover = js.control?.tookOver ? { model: js.control.tookOver.model, why: js.control.tookOver.why } : null;
    run.trail = (js.control?.trail || []).filter((t) => t.ok && t.did).map((t) => `${t.a} (${t.did})`).slice(0, 40);
    run.cost = +js.usage.cost.toFixed(4);
    run.reply = run.reply.trim().slice(-2000);
    run.ms = Date.now() - run.at;
    session.keepAwake?.(false);
    session.activeJob = null;
    job = null;
    // The screen was locked: try again once it's unlocked. Otherwise a daily job waits for tomorrow.
    const waitUnlock = locked && !js.control;
    const saved = updateJob(j.id, (x) => {
      x.runs = [run, ...(x.runs || [])].slice(0, 5);
      if (waitUnlock) { x.status = "waiting"; x.needsScreen = true; x.next = Date.now() + 60_000; x.note = "waiting for the Mac to be unlocked"; }
      else if (x.when.type === "daily") { x.status = "waiting"; x.next = nextRunAt(x.when, Date.now() + 60_000); x.note = ""; }
      else { x.status = run.stopped ? "stopped" : run.ok ? "done" : "failed"; x.next = null; x.note = ""; }
    });
    broadcast({ type: "job", id: j.id, title: j.title, status: saved?.status || "done" });
    if (!waitUnlock) notifyAway(run.stopped ? "A Tsuki Code job stopped" : run.ok ? "A Tsuki Code job is done" : "A Tsuki Code job ran into a problem", "Open Tsuki Code to see what was done.", "job");
    pushState();
    keepForJobs();
  };

  // "Work while I'm away" (the owner's choice, off unless turned on): while jobs are running or
  // due within 12 hours, the screen stays awake, so the Mac doesn't lock by itself and Marc can
  // use apps. When the list is clear and nobody has used the Mac for 5 minutes, Forge puts the
  // screen to sleep, which locks it if the Mac asks for a password after sleep.
  const SOON = 12 * 3600_000;
  let screenKept = false;
  const keepForJobs = async () => {
    const soon = readJobs().some((x) => x.status === "waiting" && x.next && x.next - Date.now() < SOON);
    const want = !!session.workWhileAway && (soon || !!job);
    if (want === screenKept) return;
    screenKept = want;
    session.keepScreenOn?.(want);
    if (!want && session.workWhileAway && !controller && (await idleSeconds()) >= 300) await sleepScreen();
  };

  let ticking = false;
  const tick = async () => {
    if (ticking || controller || job || restoring) return;
    ticking = true;
    try {
      const due = readJobs().filter((x) => x.status === "waiting" && x.next && x.next <= Date.now()).sort((a, b) => a.next - b.next);
      if (due.length) {
        const locked = await screenLocked();
        const next = due.find((x) => !(x.needsScreen && locked));
        if (next) { runJob(next).catch((err) => broadcast({ type: "error", title: "A job couldn't run.", detail: err.message })); return; }
      }
      await keepForJobs();
    } finally {
      ticking = false;
    }
  };
  const jobTimer = setInterval(() => tick().catch(() => {}), 20_000);
  jobTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      // Block DNS-rebinding: only answer to our own host names, and to the
      // owner's account if private access is set up.
      const from = whereFrom(req.headers, remote);
      // Voice works on this Mac, or on the owner's own devices over private HTTPS.
      const canTalk = from === "mac" || (from === "remote" && req.headers["x-forwarded-proto"] === "https");
      if (!from) return reply(res, 403, { error: "bad host" });
      const url = new URL(req.url, "http://127.0.0.1");

      // Lets a phone add Forge to its Home Screen (needed for alerts on iPhone). The
      // app it adds opens with the access code only if this request already had it.
      if (req.method === "GET" && url.pathname === "/manifest.webmanifest") {
        const t = url.searchParams.get("t") || "";
        const good = t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token));
        res.writeHead(200, { "content-type": "application/manifest+json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ name: "Tsuki Code", short_name: "Tsuki Code", start_url: good ? `/?t=${token}` : "/", scope: "/", display: "standalone", background_color: "#0a0a0a", theme_color: "#0a0a0a", icons: [{ src: "/favicon.svg", sizes: "any", type: "image/svg+xml" }] }));
      }
      if (req.method === "GET" && url.pathname === "/sw.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store", "service-worker-allowed": "/" });
        return res.end(await fs.readFile(nodePath.join(WEB_DIR, "sw.js")));
      }
      if (req.method === "GET" && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        res.writeHead(200, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" });
        return res.end(await fs.readFile(nodePath.join(WEB_DIR, file)));
      }
      // Where services send the browser after sign-in. It has no Forge token:
      // the one-time random `state` is what proves the sign-in is ours.
      if (from === "mac" && req.method === "GET" && url.pathname === "/oauth/callback") {
        let text;
        try {
          text = `${await connections.finishSignin({ state: url.searchParams.get("state"), code: url.searchParams.get("code"), error: url.searchParams.get("error") })} is connected. You can close this tab and go back to Tsuki Code.`;
        } catch (err) {
          text = err.message;
        }
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" });
        return res.end(text);
      }
      if (!url.pathname.startsWith("/api/")) return reply(res, 404, { error: "not found" });

      const given = req.headers["x-forge-token"] || url.searchParams.get("t");
      if (!given || given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) {
        return reply(res, 401, { error: "missing or wrong token — open the link printed in the terminal" });
      }

      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(`data: ${JSON.stringify({ type: "hello", state: state(), history: log })}\n\n`);
        clients.add(res);
        const ping = setInterval(() => res.write(": ping\n\n"), 20000);
        req.on("close", () => {
          clearInterval(ping);
          clients.delete(res);
        });
        return;
      }
      if (route === "GET /api/state") return reply(res, 200, state());
      // More services: search the official MCP Registry (only the words typed go there).
      if (route === "GET /api/connections/search") {
        try {
          return reply(res, 200, { results: await searchRegistry(url.searchParams.get("q") || "") });
        } catch (err) {
          return reply(res, 502, { error: err.message || "The registry didn't answer." });
        }
      }
      if (route === "GET /api/control/shot") {
        const image = controlShot(session, url.searchParams.get("id") || "");
        if (!image) return reply(res, 404, { error: "That picture is gone." });
        const buf = Buffer.from(image, "base64");
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "private, no-store", "content-length": buf.length, "x-content-type-options": "nosniff" });
        return res.end(buf);
      }
      if (route === "GET /api/control/activity") return reply(res, 200, { activity: readActivity(200) });
      // What Marc remembers about you.
      if (route === "GET /api/memory") return reply(res, 200, { facts: readFacts() });
      if (route === "POST /api/memory/add" || route === "POST /api/memory/remove") {
        const body = await readJson(req);
        try {
          if (route.endsWith("add")) addFact(String(body.text || ""), "you");
          else removeFact(String(body.id || ""));
          return reply(res, 200, { facts: readFacts() });
        } catch (err) {
          return reply(res, 400, { error: err instanceof ExtraError ? err.message : "That didn't work." });
        }
      }
      // Jobs: work for later, at a time, or every day.
      if (route === "GET /api/jobs") return reply(res, 200, { jobs: readJobs(), running: job?.id || null, workWhileAway: !!session.workWhileAway });
      if (route === "POST /api/jobs/add") {
        const body = await readJson(req);
        try {
          const j = newJob({ text: body.text, when: body.when, from, allow: body.allow });
          setTimeout(() => tick().catch(() => {}), 500);
          pushState();
          return reply(res, 200, { job: j, jobs: readJobs() });
        } catch (err) {
          return reply(res, 400, { error: err instanceof JobError ? err.message : "That job couldn't be added." });
        }
      }
      if (route === "POST /api/jobs/remove") {
        const body = await readJson(req);
        if (job?.id === body.id) return reply(res, 409, { error: "That job is running. Stop it first." });
        saveJobs(readJobs().filter((x) => x.id !== body.id));
        keepForJobs();
        return reply(res, 200, { jobs: readJobs() });
      }
      if (route === "POST /api/jobs/run") {
        const body = await readJson(req);
        const j = updateJob(String(body.id || ""), (x) => { x.status = "waiting"; x.next = Date.now(); });
        if (!j) return reply(res, 404, { error: "There's no such job." });
        setTimeout(() => tick().catch(() => {}), 300);
        return reply(res, 200, { jobs: readJobs() });
      }
      if (route === "POST /api/jobs/stop") {
        if (!job) return reply(res, 200, { jobs: readJobs() });
        stopControl(session, "you stopped the job");
        job?.controller.abort();
        return reply(res, 200, { jobs: readJobs() });
      }
      // Away mode, and alerts on your phone.
      if (route === "POST /api/away") {
        const body = await readJson(req);
        session.away = body.on === true;
        pushState();
        return reply(res, 200, { away: session.away });
      }
      if (route === "GET /api/push/key") return reply(res, 200, { key: publicKey() });
      if (route === "POST /api/push/subscribe") {
        const body = await readJson(req);
        try {
          addDevice(body.subscription, from === "mac" ? "this Mac" : "phone");
          pushState();
          const sent = await alert("Tsuki Code", "Alerts are on. You'll hear from Marc here.", "hello");
          return reply(res, 200, { ok: true, sent });
        } catch (err) {
          return reply(res, 400, { error: err instanceof PushError ? err.message : "Alerts couldn't be turned on." });
        }
      }
      if (route === "POST /api/push/off") {
        removeAllDevices();
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "GET /api/snapshots") {
        try { return reply(res, 200, { snapshots: await listSnapshots(session.root) }); }
        catch (err) { return reply(res, 409, { error: err instanceof TimeMachineError ? err.message : "The time machine couldn't read its snapshots." }); }
      }
      if (route === "POST /api/snapshots/restore") {
        const { id } = await readJson(req);
        // Never while Marc is working: he could be changing the same files.
        if (controller) return reply(res, 409, { error: "Marc is working. Stop him or wait until he's finished, then go back." });
        if (restoring) return reply(res, 409, { error: "Already going back." });
        restoring = true;
        try {
          const done = await goBack(session.root, String(id || ""));
          session.wentBack = new Date(done.at).toLocaleString();
          broadcast({ type: "went_back", at: done.at, label: done.label, removed: done.removed, written: done.written, saved: done.saved?.id || null });
          return reply(res, 200, done);
        } catch (err) {
          return reply(res, 409, { error: err instanceof TimeMachineError ? err.message : `Going back didn't work: ${err.message}` });
        } finally { restoring = false; }
      }
      if (route === "GET /api/tree") return reply(res, 200, { files: await listTree(session.root) });
      if (route === "GET /api/file") {
        const p = url.searchParams.get("path") || "";
        const file = confine(session.root, p);
        const stat = await fs.stat(file);
        if (stat.size > 512_000) return reply(res, 200, { path: p, content: null, note: `File is ${(stat.size / 1024).toFixed(0)} KB — too big to preview.` });
        const buf = await fs.readFile(file);
        if (buf.includes(0)) return reply(res, 200, { path: p, content: null, note: "Binary file." });
        return reply(res, 200, { path: p, content: buf.toString("utf8") });
      }

      if (route === "GET /api/media") return await sendMedia(req, res, session.root, url.searchParams.get("path") || "");

      if (req.method !== "POST") return reply(res, 404, { error: "not found" });
      if (route === "POST /api/upload") {
        if (controller) return reply(res, 409, { error: "Marc is working. Attach files when it's finished." });
        if (session.uploads.size >= 30) session.uploads.delete(session.uploads.keys().next().value);
        const chunks = [];
        let size = Number(req.headers["content-length"]) || 0;
        let tooBig = size > MAX_UPLOAD;
        size = 0;
        if (!tooBig) {
          // Keep reading past the limit (without keeping the data), so the reply arrives properly.
          for await (const c of req) {
            size += c.length;
            if (size > MAX_UPLOAD * 2) return req.destroy();
            if (size > MAX_UPLOAD) { tooBig = true; chunks.length = 0; }
            else chunks.push(c);
          }
        }
        if (tooBig) {
          // Don't reuse this connection: part of the file may still be arriving.
          res.setHeader("connection", "close");
          req.resume();
          return reply(res, 413, { error: `Files can be up to ${MAX_UPLOAD / 1e6} MB.` });
        }
        try {
          const file = await saveUpload(session.root, url.searchParams.get("name") || "file", Buffer.concat(chunks));
          session.uploads.set(file.id, file);
          return reply(res, 200, { id: file.id, name: file.name, kind: file.kind, path: file.path, note: file.kind === "pdf" && !file.text ? "No readable text was found in this PDF. It may be a scan." : null });
        } catch (err) {
          return reply(res, 400, { error: err instanceof UploadError || err instanceof ToolError ? err.message : "That file couldn't be saved." });
        }
      }
      if (url.pathname.startsWith("/api/voice/")) {
        if (!canTalk) return reply(res, 403, { error: "Voice needs your secure (https) private link." });
        try {
          if (route === "POST /api/voice/listen") {
            const chunks = [];
            let size = 0;
            for await (const c of req) {
              size += c.length;
              if (size > MAX_RECORDING) {
                res.setHeader("connection", "close");
                reply(res, 413, { error: "Recordings can be up to 60 seconds long." });
                return req.destroy();
              }
              chunks.push(c);
            }
            return reply(res, 200, await listen(Buffer.concat(chunks)));
          }
          const ask = await readJson(req);
          if (route === "POST /api/voice/start") {
            const big = isOpen(session.model) && openModel(session.model)?.size > 11e9;
            if (big) return reply(res, 409, { error: `${modelInfo(session.model).label} needs too much memory to use with voice. Choose a smaller chat model first.` });
            // Both get ready at the same time, while you're already talking.
            talkedAt = Date.now();
            warm = ""; // it may have been unloaded since last time
            warmLater();
            await startVoice(ask.japanese === true);
            return reply(res, 200, { ok: true });
          }
          if (route === "POST /api/voice/say") {
            const sound = await say(ask.text);
            res.writeHead(200, { "content-type": "audio/wav", "cache-control": "no-store", "content-length": sound.length });
            return res.end(sound);
          }
          if (route === "POST /api/voice/stop") {
            stopVoice();
            warming?.abort();
            talkedAt = 0;
            return reply(res, 200, { ok: true });
          }
          return reply(res, 404, { error: "not found" });
        } catch (err) {
          return reply(res, 409, { error: err instanceof MediaError ? err.message : "Voice didn't work. Try again." });
        }
      }
      const body = await readJson(req);

      if (route === "POST /api/key") {
        const key = String(body.key || "").trim();
        if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return reply(res, 400, { error: "That doesn't look like an Anthropic API key — it should start with sk-ant-" });
        // Check the key with Anthropic before saving it.
        const client = new Anthropic({ apiKey: key });
        try {
          await client.models.retrieve(session.roles.master);
        } catch (err) {
          if (err instanceof Anthropic.AuthenticationError) return reply(res, 400, { error: "Anthropic rejected this key. Create a new one and try again." });
          if (err instanceof Anthropic.PermissionDeniedError) return reply(res, 400, { error: "This key works, but can't use this model. Check your account's access." });
          if (err instanceof Anthropic.APIConnectionError) return reply(res, 502, { error: "Couldn't reach Anthropic to check the key. Check your internet connection." });
          if (!(err instanceof Anthropic.NotFoundError)) return reply(res, 400, { error: err.message });
        }
        await saveKey("ANTHROPIC_API_KEY", key);
        process.env.ANTHROPIC_API_KEY = key;
        session.client = client;
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/send") {
        const text = String(body.text || "").trim();
        if (!text) return reply(res, 400, { error: "empty message" });
        if (!hasKey() && !isOpen(session.model)) return reply(res, 409, { error: "Choose a free model, or add your Anthropic API key to use Claude." });
        const ids = Array.isArray(body.files) ? [...new Set(body.files)] : [];
        const files = ids.map((id) => session.uploads.get(id));
        if (ids.length > MAX_FILES || files.some((f) => !f)) return reply(res, 400, { error: `Attach up to ${MAX_FILES} files, then try again.` });
        if ((files.length || session.usedUpload) && !session.onlineOk && goesOnline(session)) {
          if (body.online !== true) return reply(res, 409, { error: "Your attached files would leave this Mac.", needsOnline: true });
          session.onlineOk = true;
        }
        const spoken = body.spoken === true && canTalk;
        let mark = null;
        if (body.mark) {
          const box = BOX.safeParse(body.mark.box);
          const path = String(body.mark.path || "").replace(/^\.\//, "");
          const real = box.success && /\.(png|jpe?g)$/i.test(path) && path.length < 500 && !/[\0-\x1f"]/.test(path) && (await realFile(session.root, path).catch(() => null));
          if (!real || !mediaReady("part")) return reply(res, 400, { error: "That area can't be edited. Mark it again." });
          mark = { path, box: box.data.map(Math.round) };
        }
        if (!controller) session.turnFrom = from; // computer control only works from this Mac
        return send(text, files, spoken, mark) ? reply(res, 200, { ok: true }) : reply(res, 409, { error: job ? "Marc is doing a job from your list. Wait for it, or stop it in ⋯ → jobs." : "Marc is still working — stop the turn first." });
      }
      if (route === "POST /api/answer") {
        const finish = pending.get(body.id);
        if (!finish) return reply(res, 404, { error: "no such approval" });
        // A service's question: submit, decline or cancel only, and a submitted form must fit it.
        if (finish.form) {
          const action = body.decision;
          if (!["accept", "decline", "cancel"].includes(action)) return reply(res, 400, { error: "Answer with submit, decline or cancel." });
          let content;
          try {
            if (action === "accept") content = checkElicitAnswer(finish.form, body.values);
          } catch (err) {
            return reply(res, 400, { error: err instanceof AnswerError ? err.message : "That answer couldn't be sent." });
          }
          finish(action === "accept" ? { action, content } : { action });
          pushState();
          return reply(res, 200, { ok: true });
        }
        const d = body.decision;
        finish(d === "yes" ? { allow: true } : d === "auto" ? { allow: true, auto: true } : d === "always" ? { allow: true, always: true } : { allow: false, note: (body.note || "").trim() || undefined });
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/stop") {
        controller?.abort();
        if (job) { stopControl(session, "you stopped it"); job.controller.abort(); }
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/settings") {
        // Changing models halfway through a job could change its cost or skip its review.
        if ((controller || job) && ["model", "roles", "review", "reviewers", "effort", "allowPaidOpen", "smartControl", "takeoverCap", "claudeDrives"].some((k) => k in body)) return reply(res, 409, { error: "Marc is working. Wait for it to finish, or press Esc to stop it, then switch." });
        const usable = (id) => !isOpen(id) || (openModel(id) && (openModel(id).free || session.allowPaidOpen));
        if (typeof body.allowPaidOpen === "boolean") {
          session.allowPaidOpen = body.allowPaidOpen;
          // Turning paid models off also stops using one that's selected.
          if (!usable(session.model)) session.model = "auto";
          if (!usable(session.roles.worker)) session.roles.worker = DEFAULT_ROLES.worker;
        }
        if ("reviewers" in body) {
          const ok = (id) => claudeIds.has(id) || openModel(id)?.source === "ollama";
          const list = body.reviewers;
          if (list !== "auto" && !(Array.isArray(list) && list.length && list.length <= MAX_REVIEWERS && list.every(ok))) return reply(res, 400, { error: `Choose 1 to ${MAX_REVIEWERS} reviewers: Claude or models on this Mac.` });
          session.reviewers = list === "auto" ? "auto" : [...new Set(list)];
        }
        if (body.model) {
          const id = resolveModel(String(body.model));
          if (!usable(id)) return reply(res, 400, { error: "That model isn't available." });
          session.model = id;
        }
        if (body.effort && EFFORTS.includes(body.effort)) session.effort = body.effort;
        if (typeof body.showThinking === "boolean") session.showThinking = body.showThinking;
        if (typeof body.autoApprove === "boolean") session.autoApprove = body.autoApprove;
        if (typeof body.smartControl === "boolean") session.smartControl = body.smartControl && hasKey();
        if ([0, 0.3, 1, 3].includes(body.takeoverCap)) session.takeoverCap = body.takeoverCap;
        if (typeof body.claudeDrives === "boolean") session.claudeDrives = body.claudeDrives;
        if (typeof body.workWhileAway === "boolean") { session.workWhileAway = body.workWhileAway; keepForJobs(); }
        if (body.resetAllowed) session.allowed.clear();
        if (typeof body.review === "boolean") session.review = body.review;
        if (body.roles && typeof body.roles === "object") {
          const ids = new Set(Object.values(MODELS).map((m) => m.id));
          for (const r of ["router", "worker", "master", "reviewer"]) if (ids.has(body.roles[r]) || (r === "worker" && isOpen(body.roles[r]) && usable(body.roles[r]))) session.roles[r] = body.roles[r];
        }
        await savePrefs().catch((err) => console.error("Couldn't save model choices:", err.message));
        pushState();
        return reply(res, 200, state());
      }
      if (route === "POST /api/clear") {
        if (controller) return reply(res, 409, { error: "Stop the current turn first." });
        resetConversation(session);
        log.length = 0;
        broadcast({ type: "cleared" }, { keep: false });
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/file/trash") {
        // Moves a file or folder from the left-hand list to the Bin, so it can be put back.
        if (controller) return reply(res, 409, { error: "Marc is working. Delete it when it's finished." });
        const p = String(body.path || "").trim();
        let target;
        try {
          target = await confineReal(session.root, p);
        } catch (err) {
          return reply(res, 400, { error: err instanceof ToolError ? err.message : "That path isn't allowed." });
        }
        if (!p || target === nodePath.resolve(session.root)) return reply(res, 400, { error: "Tsuki Code won't delete the whole project folder." });
        if (!(await fs.lstat(target).catch(() => null))) return reply(res, 404, { error: "That file isn't there anymore." });
        await (trash || moveToBin)(target);
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/open/refresh") {
        await refreshOpenModels();
        adoptFree();
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/open/key") {
        // An empty key removes the saved one.
        const key = String(body.key || "").trim();
        if (key && !/^sk-or-[A-Za-z0-9_-]{20,}$/.test(key)) return reply(res, 400, { error: "OpenRouter keys start with sk-or-" });
        try {
          if (key) await checkRouterKey(key);
        } catch (err) {
          return reply(res, 400, { error: err.message });
        }
        await saveKey("OPENROUTER_API_KEY", key);
        if (key) process.env.OPENROUTER_API_KEY = key;
        else delete process.env.OPENROUTER_API_KEY;
        await refreshOpenModels();
        pushState();
        return reply(res, 200, { ok: true });
      }
      if (route === "POST /api/connections/add") {
        try {
          const id = await connections.add(body);
          return reply(res, 200, { id, status: await connections.connect(id) });
        } catch (err) {
          return reply(res, 400, { error: err.message });
        }
      }
      if (route === "POST /api/connections/connect" || route === "POST /api/connections/remove") {
        const id = String(body.id || "");
        if (!connections.list().some((x) => x.id === id)) return reply(res, 404, { error: "No such connection." });
        if (route.endsWith("remove")) {
          await connections.remove(id);
          return reply(res, 200, { ok: true });
        }
        return reply(res, 200, { status: await connections.connect(id) });
      }
      if (route === "POST /api/init") {
        if (session.usedUpload && !session.onlineOk && goesOnline(session)) return reply(res, 409, { error: "This conversation has attached files. Click + new first." });
        if (!controller) session.turnFrom = from;
        const ok = send(
          "Explore this project and write a concise FORGE.md at the workshop root for future sessions: what the project is, how to build/test/run it, key directories, and code conventions. Keep it under 60 lines. If FORGE.md exists, improve it instead.",
        );
        return ok ? reply(res, 200, { ok: true }) : reply(res, 409, { error: "busy" });
      }
      return reply(res, 404, { error: "not found" });
    } catch (err) {
      reply(res, 500, { error: err.message });
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  }).catch((err) => {
    if (err.code === "EADDRINUSE" && !embedded) {
      console.log(c.rust(`  ✖ Port ${port} is busy.`) + c.coal(` Try: forge web --port ${port + 1}`));
      process.exit(1);
    }
    throw err;
  });

  session.apps.ownPorts.add(server.address().port);
  const link = `http://127.0.0.1:${server.address().port}/?t=${token}`;
  await connections
    .load(`http://127.0.0.1:${server.address().port}/oauth/callback`)
    .catch((err) => broadcast({ type: "error", title: "Connections couldn't load.", detail: err.message }));
  refreshOpenModels().then(() => { adoptFree(); pushState(); });
  const close = () => {
    controller?.abort();
    clearInterval(jobTimer);
    job?.controller.abort();
    if (screenKept) session.keepScreenOn?.(false);
    warming?.abort();
    beforeHeavy.delete(coolDown);
    stopVoice();
    connections.close();
    session.apps.close();
    // Marc may still be finishing a step, so forget these pages before closing them.
    const open = [...clients];
    clients.clear();
    for (const res of open) res.end();
    server.close();
    server.closeAllConnections?.();
  };
  // Inside the desktop app: no console banner, no browser, no process exit.
  if (embedded) return { url: link, close };

  console.log("");
  console.log("  " + c.ember("☾ Tsuki Code") + c.coal(" — browser UI is running"));
  console.log("  " + c.under(c.steel(link)));
  console.log(c.coal("  Model ") + c.ash(modelInfo(session.model).label) + c.coal(" · ctrl+c here to shut down"));
  if (!hasKey()) console.log(c.flame("  No API key yet — paste it on the page that just opened."));
  if (open) openBrowser(link);

  process.on("SIGINT", () => {
    console.log(c.coal("\n  The fire's banked. See you next time."));
    process.exit(0);
  });
  return { url: link, close };
}

// Save the key to Forge's .env (readable only by you), keeping any other lines.
async function saveKey(name, key) {
  const old = await fs.readFile(ENV_PATH, "utf8").catch(() => "");
  const lines = old.split("\n").filter((l) => l.trim() && !new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(l));
  if (key) lines.push(`${name}=${key}`);
  await fs.writeFile(ENV_PATH, lines.join("\n") + "\n", { mode: 0o600 });
  await fs.chmod(ENV_PATH, 0o600);
}

// Pictures, videos and voices shown in the chat. Safari needs to fetch videos in parts.
const MEDIA_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4", ".m4a": "audio/mp4" };
async function sendMedia(req, res, root, path) {
  let file;
  try {
    file = await realFile(root, path);
  } catch {
    return reply(res, 404, { error: "not found" });
  }
  const type = MEDIA_TYPES[nodePath.extname(file).toLowerCase()];
  if (!type) return reply(res, 404, { error: "not found" });
  const { size } = await fs.stat(file);
  const head = { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "accept-ranges": "bytes" };
  let start = 0;
  let end = size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  const partial = !!range && !!(range[1] || range[2]);
  if (partial) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else start = Math.max(0, size - Number(range[2]));
    if (start > end || start >= size) {
      res.writeHead(416, { "content-range": `bytes */${size}` });
      return res.end();
    }
    head["content-range"] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(partial ? 206 : 200, { ...head, "content-length": size ? end - start + 1 : 0 });
  if (!size) return res.end();
  createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
}

function reply(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error("body too large");
  }
  return body ? JSON.parse(body) : {};
}

// Used when Forge runs in a terminal without the app: the Mac's Bin is ~/.Trash.
async function moveToBin(target) {
  if (process.platform !== "darwin") throw new Error("Deleting from the list needs the Tsuki Code app on a Mac.");
  const bin = nodePath.join(os.homedir(), ".Trash");
  const base = nodePath.basename(target);
  let dest = nodePath.join(bin, base);
  for (let n = 2; await fs.lstat(dest).then(() => true, () => false); n++) {
    const ext = nodePath.extname(base);
    dest = nodePath.join(bin, `${nodePath.basename(base, ext)} ${n}${ext}`);
  }
  await fs.rename(target, dest);
}

async function listTree(root) {
  const files = [];
  for await (const entry of fs.glob("**/*", { cwd: root, withFileTypes: true, exclude: (d) => IGNORED.has(d.name) })) {
    if (!entry.isFile()) continue;
    files.push(nodePath.relative(root, nodePath.join(entry.parentPath, entry.name)));
    if (files.length >= 3000) break;
  }
  return files.sort();
}

function openBrowser(url) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "rundll32" : "xdg-open";
  const args = process.platform === "win32" ? ["url.dll,FileProtocolHandler", url] : [url];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}
