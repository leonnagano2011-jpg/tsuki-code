// Forge Code browser UI. Talks to the local server over SSE + JSON POSTs.
import { createBuddy } from "./buddy.js";
import { createVoice } from "./voice.js";
import { openMarker } from "./mark.js";
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// ── Token & API ─────────────────────────────────────────────────────────
const params = new URLSearchParams(location.search);
let token = params.get("t");
// On another device (like an iPad), remember the secret so a bookmark keeps working.
const onMac = ["127.0.0.1", "localhost"].includes(location.hostname);
try {
  const store = onMac ? sessionStorage : localStorage;
  if (token) store.setItem("forge-token", token);
  else token = store.getItem("forge-token");
} catch {}
if (params.has("t")) history.replaceState(null, "", "/");
// On a phone, "Add to Home Screen" should open Forge already signed in.
if (!onMac && token) document.getElementById("manifestLink")?.setAttribute("href", `/manifest.webmanifest?t=${encodeURIComponent(token)}`);

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-forge-token": token || "", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), data);
  return data;
}

// ── Voice ───────────────────────────────────────────────────────────────
const voice = createVoice({
  panel: $("#voicePanel"),
  button: $("#voiceBtn"),
  token: () => token,
  send: (text) => api("/api/send", { text, spoken: true }),
  isBusy: () => busy,
  toast: (text) => toast(text),
  onMac,
  onMode(mode) {
    for (const b of [stageMarc, buddies[0]]) b.headset(mode !== "off");
    if (mode !== "off" && baseMood === "sleep") baseMood = "idle";
    voiceMood = { starting: "happy", listening: "listening", hearing: "hearing", understanding: "puzzled", speaking: "speaking" }[mode] || null;
    if (mode === "off") for (const b of [stageMarc, buddies[0]]) b.level(0);
    drawStageMood();
  },
  onLevel(n) {
    for (const b of [stageMarc, buddies[0]]) b.level(n);
  },
});

// ── State ───────────────────────────────────────────────────────────────
let S = null; // server state
let busy = false;
let replaying = false;
let turn = null; // { root, content }
let textBlock = null; // { node, raw }
let thinkBlock = null; // { node, body, raw }
const tools = new Map();
const approvals = new Map();
const touched = new Set();
let working = null;
let renderQueued = false;

// ── Marc ──────────────────────────────────────────────────────────────
const buddies = [
  createBuddy($("#heroBuddy"), { size: 120, talks: true }),
  createBuddy($("#miniBuddy"), { size: 18, tight: true }),
  createBuddy($("#setupBuddy"), { size: 80 }),
];
const stageMarc = createBuddy($("#stageBuddy"), { size: 256, stage: true });
let baseMood = "idle";
let voiceMood = null; // while voice mode is on, this comes first
let baseTimer = null;
function drawStageMood() {
  const now = baseMood !== "asking" && voiceMood ? voiceMood : baseMood;
  stageMarc.setMood(now);
  buddies[0].setMood(now); // before the first message, you only see this one
}
function stageMood(m, holdMs) {
  clearTimeout(baseTimer);
  baseMood = m;
  drawStageMood();
  if (holdMs) baseTimer = setTimeout(() => { baseMood = "idle"; drawStageMood(); }, holdMs);
}
const SCREEN_FOR = { create_image: "art", edit_image: "art", create_video: "art", join_videos: "art", find_photos: "search", save_photo: "search", look_at_image: "search", web_search: "search", read_web_page: "search", search: "search", list_files: "search" };
function stageFor(e) {
  if (e.type === "user") { stageMarc.computer(false); stageMarc.act("hop"); }
  else if (e.type === "tool_call") stageMarc.computer(true, SCREEN_FOR[e.name] || "code");
  else if (["tool_preparing", "review_start"].includes(e.type)) stageMarc.computer(true, "code");
  else if (["idle", "stopped", "error", "cleared", "refusal"].includes(e.type)) stageMarc.computer(false);
}

// Marc walks between the title and the right side of the chat, always starting
// from where Marc is standing now.
let walk = null;
const feetOf = (svg, x, y, width, height) => {
  const r = svg.getBoundingClientRect();
  return { x: r.left + (r.width * x) / width, y: r.top + (r.height * y) / height, unit: r.width / width };
};
function placeMarc(chatting, live) {
  const main = $(".main");
  if (main.classList.contains("chat") === chatting) return;
  const title = buddies[0].el;
  const body = stageMarc.el.parentElement; // the part that moves
  const titleFeet = () => feetOf(title, 10, 18, 20, 20);
  const stageFeet = () => feetOf(stageMarc.el, 14, 22, 32, 24);
  const start = walk || !chatting ? stageFeet() : titleFeet();
  walk?.cancel();
  walk = null;
  main.classList.toggle("chat", chatting);
  main.classList.toggle("leaving", !chatting); // keeps the big Marc visible for the walk back
  const home = stageFeet();
  const end = chatting ? home : titleFeet();
  const finish = () => {
    stageMarc.walking(false);
    title.style.visibility = "";
    main.classList.remove("leaving");
  };
  if (!live || !start.unit || !home.unit || !end.unit || matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();

  stageMarc.walking(true, end.x < start.x);
  title.style.visibility = "hidden";
  // The page can still move (the progress bar appears, or the window changes size),
  // so every step is worked out from where things are now.
  const homeNow = () => {
    const was = body.style.transform;
    body.style.transform = "";
    const f = stageFeet();
    const box = body.getBoundingClientRect();
    body.style.transform = was;
    return { ...f, left: box.left, top: box.top };
  };
  const ms = Math.max(1200, Math.min(2800, Math.hypot(end.x - start.x, end.y - start.y) * 3.4));
  const began = performance.now();
  const mine = { stop: false, cancel() { this.stop = true; body.style.transform = ""; } };
  walk = mine;
  const step = () => {
    if (mine.stop) return;
    const t = Math.min(1, (performance.now() - began) / ms);
    const now = homeNow();
    const goal = chatting ? now : titleFeet();
    const target = goal.unit ? goal : end;
    // A little hop, then Marc sets off.
    const hop = t < 0.16 ? Math.sin((t / 0.16) * Math.PI) * 24 : 0;
    const go = Math.max(0, (t - 0.16) / 0.84);
    const mix = (from, to) => from + (to - from) * go;
    const at = { x: mix(start.x, target.x), y: mix(start.y, target.y) - hop, unit: mix(start.unit, target.unit) };
    body.style.transformOrigin = `${now.x - now.left}px ${now.y - now.top}px`;
    body.style.transform = `translate(${at.x - now.x}px, ${at.y - now.y}px) scale(${at.unit / now.unit})`;
    if (t < 1) return requestAnimationFrame(step);
    mine.cancel();
    walk = null;
    finish();
    if (chatting && baseMood === "idle") stageMarc.act("wave");
  };
  step();
}
let sleepTimer = null;
function mood(m, holdMs) {
  for (const b of buddies) b.setMood(m, { holdMs });
  stageMood(m, holdMs);
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => { if (!busy) { for (const b of buddies) b.setMood("sleep"); stageMood("sleep"); } }, 120000);
}
function moodFor(e) {
  switch (e.type) {
    case "waiting": case "route": case "thinking_start": case "thinking_delta": case "delegate_start":
      return mood("thinking");
    case "text_delta":
      return buddies[1].mood === "typing" ? null : mood("typing");
    case "tool_preparing": case "tool_call": case "approval_done": case "elicit_done":
      return mood("working");
    case "approval": case "elicit":
      return mood("asking");
    case "review_start": case "review_step":
      return mood("reviewing");
    case "review_result":
      return e.verdict === "pass" ? mood("happy", 3000) : e.verdict === "needs_fix" ? mood("sad", 1800) : null;
    case "error": case "refusal":
      return mood("sad", 5000);
    case "stopped":
      return mood("idle");
    case "idle":
      return ["sad", "happy"].includes(buddies[1].mood) ? null : mood("happy", 1800);
  }
}
document.addEventListener("pointerdown", () => { if (buddies[1].mood === "sleep") mood("idle"); });

// Desktop app: room for the window buttons, click the folder name to switch projects.
if (window.forgeDesktop) {
  document.body.classList.add("desktop", `os-${window.forgeDesktop.platform}`);
  const crumb = document.getElementById("workshop");
  crumb.classList.add("switch");
  crumb.title = "Open another folder (⌘O)";
  crumb.addEventListener("click", () => window.forgeDesktop.openFolder());
  $("#openBrowser").hidden = $("#copyLink").hidden = false;
  $("#openBrowser").onclick = () => { $("#settingsMenu").hidden = true; window.forgeDesktop.openInBrowser(); };
  $("#copyLink").onclick = async () => { $("#settingsMenu").hidden = true; if (await window.forgeDesktop.copyLink()) toast("browser link copied — it only works on this Mac"); };
}

let delegateBox = null;
let reviewBox = null;
const feed = $("#feed");
const scroller = $("#scroller");
const input = $("#input");

// ── Icons ───────────────────────────────────────────────────────────────
const ICON = {
  read_file: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
  write_file: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M12 12v6M9 15h6"/></svg>',
  edit_file: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  list_files: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  bash: '<svg viewBox="0 0 24 24"><path d="m5 8 4 4-4 4M12 17h7"/></svg>',
};
const CHEV = '<svg class="chev" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';

// ── Markdown ────────────────────────────────────────────────────────────
function inline(s) {
  return s
    .split(/(`[^`\n]+`)/g)
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
      return esc(part)
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    })
    .join("");
}

function codeBlock(code, lang) {
  return `<div class="code"><div class="code-head"><span>${esc(lang || "code")}</span><button class="copy" type="button">copy</button></div><pre>${esc(code)}</pre></div>`;
}

function renderMarkdown(src) {
  const lines = src.split("\n");
  let html = "";
  let para = [];
  let list = null;
  const flushPara = () => {
    if (para.length) html += `<p>${inline(para.join("\n")).replace(/\n/g, "<br>")}</p>`;
    para = [];
  };
  const flushList = () => {
    if (list) html += `<${list.type}>${list.items.map((x) => `<li>${inline(x)}</li>`).join("")}</${list.type}>`;
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^\s*```\s*([\w+#.-]*)/))) {
      flushPara();
      flushList();
      const buf = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i]);
      html += codeBlock(buf.join("\n"), m[1]);
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{1,6})\s+(.*)/))) { flushPara(); flushList(); const n = Math.min(4, m[1].length); html += `<h${n}>${inline(m[2])}</h${n}>`; continue; }
    if ((m = line.match(/^\s*[-*+]\s+(.*)/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
      const type = /^\s*\d/.test(line) ? "ol" : "ul";
      flushPara();
      if (!list || list.type !== type) { flushList(); list = { type, items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += " " + line.trim(); continue; }
    if ((m = line.match(/^>\s?(.*)/))) { flushPara(); flushList(); html += `<blockquote>${inline(m[1])}</blockquote>`; continue; }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flushPara(); flushList(); html += "<hr>"; continue; }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return html;
}

// ── Diff ────────────────────────────────────────────────────────────────
function lineDiff(a, b) {
  const A = a.split("\n");
  const B = b.split("\n");
  if (A.length * B.length > 360_000) return [...A.map((t) => ["del", t]), ...B.map((t) => ["add", t])];
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push(["ctx", A[i], j + 1]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(["del", A[i++]]);
    else { out.push(["add", B[j], j + 1]); j++; }
  }
  while (i < n) out.push(["del", A[i++]]);
  while (j < m) { out.push(["add", B[j], j + 1]); j++; }
  return out;
}

function renderDiff(rows, context = 3) {
  const keep = rows.map(() => false);
  rows.forEach((r, k) => {
    if (r[0] !== "ctx") for (let j = Math.max(0, k - context); j <= Math.min(rows.length - 1, k + context); j++) keep[j] = true;
  });
  let html = "";
  let skipped = 0;
  const sign = { add: "+", del: "−", ctx: " " };
  rows.forEach((r, k) => {
    if (!keep[k]) { skipped++; return; }
    if (skipped) { html += `<div class="gap"><span class="ln"></span>⋯ ${skipped} unchanged line${skipped > 1 ? "s" : ""}</div>`; skipped = 0; }
    html += `<div class="${r[0]}"><span class="ln">${r[2] ?? ""}</span><span class="sign">${sign[r[0]]}</span>${esc(r[1]) || " "}</div>`;
  });
  if (skipped) html += `<div class="gap"><span class="ln"></span>⋯ ${skipped} unchanged line${skipped > 1 ? "s" : ""}</div>`;
  return `<div class="diff">${html}</div>`;
}

function previewHtml(p) {
  if (!p) return "";
  if (p.kind === "note") return `<pre class="cmd conn">${esc(p.text)}</pre>`;
  if (p.kind === "plan") return `<div class="plan">${p.planner ? `<p class="conn-note">Planned by ${esc(p.planner)} (smart control).${p.plannerNote ? ` ${esc(p.plannerNote)}` : ""}</p>` : ""}${p.goal ? `<p><b>Goal:</b> ${esc(p.goal)}</p>` : ""}<ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>${p.content?.length ? `<details><summary>words Marc will use (${p.content.length})</summary><ul>${p.content.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>` : ""}${p.checks?.length ? `<p><b>Finished when:</b></p><ul>${p.checks.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p>Tsuki Code checks these itself with a picture before Marc may say he's done.</p>` : ""}<p>Apps: <b>${p.apps.map(esc).join(", ")}</b>. Nothing happens until you click.<br><b>allow, ask me</b>: Marc only uses these apps and asks before risky keys.<br><b>allow on auto</b>: Marc works on its own and may open any app that isn't blocked.<br>Either way, Marc warns you twice before sending, buying, deleting or anything that can't be undone, never types passwords, and stops when you press esc. If you use the mouse, Marc waits until you let go.</p></div>`;
  if (p.kind === "warning") return `<div class="warn warn-${p.step}"><b>${p.step === 2 ? "warning 2 of 2 · last check" : "warning 1 of 2"}</b><pre class="cmd conn">${esc(p.text)}</pre></div>`;
  if (p.kind === "command") return `<pre class="cmd">${esc(p.command)}</pre>`;
  if (p.kind === "connection") return `<pre class="cmd conn">${esc(p.args)}</pre>`;
  if (p.kind === "new") {
    const lines = p.contents.split("\n");
    const rows = lines.slice(0, 400).map((t, k) => ["add", t, k + 1]);
    let html = renderDiff(rows, 0); // every line is new, so every line is shown
    if (lines.length > 400) html += `<div class="diff"><div class="gap">⋯ ${lines.length - 400} more lines</div></div>`;
    return html;
  }
  const rows = lineDiff(p.old, p.new);
  if (!p.full) rows.forEach((r) => (r[2] = undefined)); // snippet edits: line numbers would be relative
  return renderDiff(rows);
}

// ── Scrolling ───────────────────────────────────────────────────────────
const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
let stick = true;
scroller.addEventListener("scroll", () => {
  stick = nearBottom();
  $("#jump").hidden = stick;
});
function follow() {
  if (stick && !replaying) {
    scroller.style.scrollBehavior = "auto";
    scroller.scrollTop = scroller.scrollHeight;
    scroller.style.scrollBehavior = "";
  }
}
$("#jump").onclick = () => { stick = true; scroller.scrollTop = scroller.scrollHeight; };

// ── Feed rendering ──────────────────────────────────────────────────────
function showEmpty() {
  const chatting = feed.children.length > 0;
  if (!chatting) $("#empty").hidden = false; // so the walk can find the title
  placeMarc(chatting, !replaying && !!S);
  $("#empty").hidden = chatting;
}

function ensureTurn() {
  if (turn) return turn;
  const root = el("div", "msg assistant");
  root.innerHTML = `<div class="who"><span class="mark"></span>${esc(S?.buddy || "Marc")}</div>`;
  const content = el("div", "content");
  root.append(content);
  feed.append(root);
  turn = { root, content };
  showEmpty();
  return turn;
}

const VERBS = ["Typing away", "Tinkering", "Stoking the coals", "Tempering", "Smelting", "Annealing", "Quenching", "Folding the steel", "Working the bellows", "Honing", "Shaping"];
function showWorking(label, extra) {
  if (replaying || !busy) return;
  const t = ensureTurn();
  if (!working) {
    working = { node: el("div", "working"), t0: Date.now(), verb: VERBS[Math.floor(Math.random() * VERBS.length)] };
    working.timer = setInterval(drawWorking, 500);
  }
  working.label = label;
  working.extra = extra;
  t.content.append(working.node);
  drawWorking();
  follow();
}
function drawWorking() {
  if (!working) return;
  const secs = Math.floor((Date.now() - working.t0) / 1000);
  working.node.innerHTML = `<span class="bars"><i></i><i></i><i></i><i></i><i></i><i></i></span><span class="lbl">${esc((working.label || working.verb).toLowerCase())}</span><span>${secs}s${working.extra ? " · " + esc(working.extra) : ""}</span><span><kbd>esc</kbd> interrupt</span>`;
}
function hideWorking() {
  if (!working) return;
  clearInterval(working.timer);
  working.node.remove();
  working = null;
}

function queueRender() {
  if (replaying) return;
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (textBlock) textBlock.node.innerHTML = renderMarkdown(textBlock.raw);
    if (thinkBlock) thinkBlock.body.textContent = thinkBlock.raw;
    follow();
  });
}

function notice(kind, title, detail) {
  const n = el("div", `notice ${kind}`, `<div><b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ""}</div>`);
  (turn ? turn.content : feed).append(n);
  follow();
}

function resetFeed() {
  hideWorking();
  feed.innerHTML = "";
  turn = textBlock = thinkBlock = null;
  tools.clear();
  approvals.clear();
  delegateBox = reviewBox = null;
  showEmpty();
}

// ── Live progress ───────────────────────────────────────────────────────
// Always says what's happening, even when a model is silent: local models
// send nothing while they write a whole file.
const st = { stage: "plan", text: "", model: "", kind: "", waits: new Map(), files: new Set(), calls: new Map(), since: 0, start: 0 };
const DOING = { read_file: "Reading", write_file: "Writing", edit_file: "Editing", list_files: "Looking through files:", search: "Searching", look_at_image: "Looking at", create_image: "Creating picture", edit_image: "Editing picture", create_video: "Creating video", join_videos: "Joining", create_voice: "Creating voice", add_voice_to_video: "Adding voice:", bash: "Running", move_path: "Moving", create_folder: "Creating folder", start_app: "Starting app:", stop_app: "Stopping", show_preview: "Opening preview:", web_search: "Searching the web:", read_web_page: "Reading", find_photos: "Looking for photos:", save_photo: "Saving photo", add_page_kit: "Adding the page kit:", delegate: "Handing off:" };
function trackStatus(e) {
  const set = (text, kind = "") => { st.text = text; st.kind = kind; };
  const who = st.model || "The model";
  switch (e.type) {
    case "user":
      Object.assign(st, { stage: "plan", model: "", start: Date.now() });
      st.waits.clear(); st.files.clear(); st.calls.clear();
      set("Starting");
      break;
    case "waiting":
      if (e.model) st.model = e.model;
      set(e.label || `${st.model || "The model"} is working out the next step`, e.local ? "local" : "model");
      break;
    case "route": set(`${e.label} will do this`); break;
    case "thinking_start": case "thinking_delta": set(`${who} is thinking`, "stream"); break;
    case "text_start": case "text_delta": set(`${who} is replying`, "stream"); break;
    case "block_stop": set(`${who} is preparing the next step`, "stream"); break;
    case "nudge": set(`${e.label} stopped without doing anything, so Tsuki Code asked it to finish`); break;
    case "delegate_start": set(`${e.label} is helping with part of the job`); break;
    case "tool_preparing": set(`${who} is preparing: ${e.label}`, "stream"); break;
    case "tool_call":
      st.calls.set(e.id, e);
      if (st.stage === "plan" && !["read_file", "list_files", "search", "web_search", "read_web_page", "find_photos"].includes(e.name)) st.stage = "write";
      set(`${DOING[e.name] || e.label} ${e.detail || ""}`.trim(), "tool");
      break;
    case "tool_progress": {
      const call = st.calls.get(e.id);
      set(`${DOING[call?.name] || call?.label || "Working on"} ${call?.detail || ""}: ${e.text}`, "tool");
      break;
    }
    case "approval": st.waits.set(e.id, `Waiting for you to approve: ${`${e.label} ${e.detail || ""}`.trim()}`); break;
    case "elicit": st.waits.set(e.id, `Waiting for your answer to ${e.service}`); break;
    case "approval_done": case "elicit_done": st.waits.delete(e.id); break;
    case "tool_result": {
      const call = st.calls.get(e.id);
      if (e.ok && ["write_file", "edit_file"].includes(call?.name) && call.input?.path) st.files.add(call.input.path);
      set(e.ok ? "Step done, choosing the next one" : "That step didn't work, deciding what to do");
      break;
    }
    case "review_start":
      st.stage = "check";
      set(`Checking ${e.files.length} changed file${e.files.length === 1 ? "" : "s"}: ${e.label}`, "review");
      break;
    case "review_step": set(`Checking: ${e.detail}`, "review"); break;
    case "review_result":
      if (e.verdict === "needs_fix" && !e.last) { st.stage = "fix"; set(`Fixing ${e.issues.filter((i) => i.severity !== "low").length} reported problem(s)`); }
      else set("Finishing up");
      break;
    case "idle": case "stopped": case "cleared": case "error":
      st.waits.clear();
      break;
    default: return;
  }
  st.since = Date.now();
}
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
function drawStatus() {
  const bar = $("#status");
  bar.hidden = !busy;
  if (!busy) return;
  const quiet = Date.now() - st.since;
  const waiting = [...st.waits.values()].at(-1);
  let text = st.text || "Working";
  if (waiting) text = waiting;
  else if (st.kind === "stream" && quiet > 3000) text = `${st.model || "The model"} is still working. It may be writing a file, which only appears once it's finished`;
  else if (st.kind === "local" && quiet > 8000) text = `Waiting for ${st.model} to start. Ollama may be loading it or busy with another job`;
  else if (quiet > 20000) text += " (taking a while)";
  if (st.files.size && !waiting) text += ` · ${st.files.size} file${st.files.size === 1 ? "" : "s"} changed`;
  if ($("#statusText").textContent !== text) $("#statusText").textContent = text;
  const stages = S?.review ? ["plan", "write", "check", "fix"] : ["plan", "write"];
  const html = stages.map((x) => `<span class="${x === st.stage ? "now" : ""}">${x}</span>`).join("");
  if ($("#statusStages").innerHTML !== html) $("#statusStages").innerHTML = html;
  $("#statusTime").textContent = `${clock(Date.now() - (S?.turnStartedAt || st.start || Date.now()))}${quiet > 5000 && !waiting ? ` · last update ${clock(quiet)} ago` : ""}`;
  bar.classList.toggle("needs-you", !!waiting);
  $("#statusGo").hidden = !waiting;
}
setInterval(drawStatus, 500);
$("#statusGo").onclick = () => approvals.get([...approvals.keys()].at(-1))?.scrollIntoView({ behavior: "smooth", block: "center" });

async function sendMarked(text, mark) {
  try {
    await api("/api/send", { text, mark });
  } catch (err) {
    if (!err.needsOnline) throw err;
    if (!confirm("This conversation has attached files, and the models you've chosen include one that isn't on this Mac (Claude or OpenRouter).\n\nSend the files and this conversation to it? Choose Cancel to keep them on this Mac.")) throw new Error("Not sent.");
    await api("/api/send", { text, mark, online: true });
  }
}

// A picture, video or voice Marc made. It loads through Forge, so it works on your phone too.
function mediaView(path, note) {
  const video = /\.mp4$/i.test(path);
  const sound = /\.m4a$/i.test(path);
  const box = el("figure", "made");
  const item = document.createElement(video ? "video" : sound ? "audio" : "img");
  if (video) Object.assign(item, { controls: true, playsInline: true, preload: "metadata" });
  else if (sound) Object.assign(item, { controls: true, preload: "metadata" });
  else item.alt = `Made by AI: ${path}`;
  item.onerror = () => { box.textContent = `${path} has been moved or deleted.`; };
  // It only gets its full height once it has loaded.
  item.onload = item.onloadedmetadata = () => follow();
  item.src = `/api/media?path=${encodeURIComponent(path)}&t=${encodeURIComponent(token || "")}`;
  const name = document.createElement("figcaption");
  name.textContent = `${path} · made by AI`;
  box.append(item, name);
  if (!video && !sound && S?.editParts) {
    const mark = el("button", "btn made-edit");
    mark.type = "button";
    mark.textContent = "edit a part";
    mark.onclick = () => {
      if (busy) return toast(`${S?.buddy || "Marc"} is working. Wait for it to finish, then try again.`);
      openMarker({ src: item.src, path, send: sendMarked });
    };
    box.append(mark);
  }
  if (note) {
    const check = el("p", "made-note");
    check.textContent = note;
    box.append(check);
  }
  return box;
}

function handle(e) {
  if (e.type !== "hello" && e.type !== "state") trackStatus(e);
  if ((e.agent === "worker" || e.agent === "services") && /^(text_|thinking_|block_stop)/.test(e.type)) return;
  if (!replaying) { moodFor(e); stageFor(e); }
  if (!replaying) voice.event(e);
  switch (e.type) {
    case "hello":
      replaying = true; // reconnecting isn't a new chat, so Marc stays put
      resetFeed();
      replaying = false;
      applyState(e.state);
      replaying = true;
      for (const h of e.history) handle(h);
      replaying = false;
      if (textBlock) textBlock.node.innerHTML = renderMarkdown(textBlock.raw);
      document.querySelectorAll(".md[data-pending]").forEach((n) => n.removeAttribute("data-pending"));
      stick = true;
      requestAnimationFrame(() => { scroller.scrollTop = scroller.scrollHeight; });
      if (busy) showWorking();
      break;
    case "state":
      applyState(e.state);
      break;
    case "cleared":
      resetFeed();
      break;
    case "user": {
      hideWorking();
      turn = textBlock = thinkBlock = null;
      const m = el("div", "msg user");
      m.append(el("div", "bubble", esc(e.text) + (e.mark ? `<div><span class="file-chip"><span>marked part of ${esc(e.mark)}</span></span></div>` : "") + (e.files?.length ? `<div>${e.files.map((f) => `<span class="file-chip"><span>${esc(f.path)}</span></span>`).join("")}</div>` : "")));
      feed.append(m);
      showEmpty();
      stick = true;
      follow();
      break;
    }
    case "busy":
      break;
    case "waiting":
      showWorking(e.label);
      break;
    case "route": {
      const t = ensureTurn();
      t.content.append(el("div", "route", `auto → <b>${esc(e.label)}</b> · ${esc(e.tier)} · ${esc(e.reason)}`));
      break;
    }
    case "delegate_start": {
      const host = tools.get(e.id) || ensureTurn().content;
      delegateBox = el("div", "delegate", `<div class="delegate-head">worker · <b>${esc(e.label)}</b></div>`);
      host.append(delegateBox);
      if (busy && !replaying) showWorking(`${e.label} is on it`);
      break;
    }
    case "delegate_end":
      delegateBox = null;
      break;
    case "review_start": {
      hideWorking();
      const t = ensureTurn();
      reviewBox = el("div", "review", `<div class="rv-head"><span class="mk">◇</span><span>${esc(e.label)} is reviewing ${e.files.length} changed file${e.files.length === 1 ? "" : "s"}${e.round > 1 ? " again" : ""}…</span></div><div class="rv-step"></div>`);
      t.content.append(reviewBox);
      follow();
      break;
    }
    case "review_step":
      if (reviewBox) reviewBox.querySelector(".rv-step").textContent = e.detail;
      break;
    case "review_result": {
      const box = reviewBox || ensureTurn().content.appendChild(el("div", "review"));
      const pass = e.verdict === "pass";
      const skipped = e.verdict === "skipped";
      box.className = `review ${pass ? "pass" : skipped ? "" : "fail"}`;
      const real = e.issues.filter((i) => i.severity !== "low").length;
      const head = pass ? "review passed" : skipped ? "review skipped" : `review found ${real} issue${real === 1 ? "" : "s"}${e.last ? "" : " — fixing"}`;
      const list = !pass && e.issues.length ? `<ul>${e.issues.map((i) => `<li><span class="sev">[${esc(i.severity)}]</span> ${i.file ? `<code>${esc(i.file)}</code> ` : ""}${esc(i.problem)}${i.by ? ` <span class="sev">(${esc(i.by)})</span>` : ""}</li>`).join("")}</ul>` : "";
      const who = e.reviewers?.length ? `<div class="rv-who">${e.reviewers.map((r) => `${esc(r.label)}: ${esc(r.status)}`).join(" · ")}</div>` : "";
      box.innerHTML = `<div class="rv-head"><span class="mk">${pass ? "✓" : skipped ? "◇" : "!"}</span><span>${head}${e.summary ? ` — ${esc(e.summary)}` : ""}</span></div>${who}${list}`;
      reviewBox = null;
      follow();
      break;
    }
    case "nudge":
      ensureTurn().content.append(el("div", "route", `${esc(e.label)} stopped without doing anything, so Tsuki Code asked it to finish`));
      break;
    case "snapshot": {
      // The time machine saved how the project was, just before Marc's first change.
      const line = el("div", e.error ? "route snap-line bad" : "route snap-line", e.error ? esc(e.error) : `snapshot saved · ${esc(new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))} · <button type="button" class="linkish">time machine</button>`);
      line.querySelector("button")?.addEventListener("click", openTimeMachine);
      ensureTurn().content.append(line);
      break;
    }
    case "remembered":
    case "forgot": {
      const line = el("div", "route snap-line", e.type === "forgot" ? `Marc forgot: ${esc(e.text)}` : e.added ? `Marc will remember: ${esc(e.text)} · <button type="button" class="linkish">undo</button>` : `Marc already remembers: ${esc(e.text)}`);
      line.querySelector("button")?.addEventListener("click", async (ev) => {
        try { await api("/api/memory/remove", { id: e.id }); ev.target.closest(".snap-line").textContent = `Marc won't remember: ${e.text}`; } catch (err) { toast(err.message); }
      });
      ensureTurn().content.append(line);
      break;
    }
    case "looked":
      ensureTurn().content.append(el("div", "route snap-line", `Marc looked at ${esc(e.app)} (without clicking)${e.hidden ? ` · ${e.hidden} private-looking line${e.hidden === 1 ? "" : "s"} left out` : ""}`));
      break;
    case "side_by_side": {
      // Your sketch next to the real page.
      const box = el("figure", "made sbs");
      const a = document.createElement("img");
      a.src = `/api/media?path=${encodeURIComponent(e.sketch)}&t=${encodeURIComponent(token || "")}`;
      a.alt = "your sketch";
      const b = document.createElement("img");
      b.src = `data:image/jpeg;base64,${e.shot}`;
      b.alt = "the page";
      box.append(el("div", "sbs-col", "<span>your sketch</span>"), el("div", "sbs-col", `<span>${esc(e.page)}</span>`));
      box.children[0].append(a);
      box.children[1].append(b);
      ensureTurn().content.append(box);
      follow();
      break;
    }
    case "went_back": {
      const line = el("div", "route snap-line", `went back to ${esc(new Date(e.at).toLocaleString())} · ${e.written} file${e.written === 1 ? "" : "s"} put back, ${e.removed} removed · where you were is saved too`);
      feed.append(line);
      if (!replaying) { toast("Went back. Where you were is saved in the time machine too."); loadTree().catch?.(() => {}); }
      follow();
      break;
    }
    case "preview": {
      if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(e.url)) break;
      const b = el("button", "btn preview-link", `show preview: ${esc(e.title)}`);
      b.type = "button";
      b.onclick = () => showPreview(e);
      ensureTurn().content.append(b);
      if (!replaying) showPreview(e);
      follow();
      break;
    }
    case "text_start": {
      hideWorking();
      const t = ensureTurn();
      const node = el("div", "md");
      t.content.append(node);
      textBlock = { node, raw: "" };
      break;
    }
    case "text_delta":
      if (!textBlock) handle({ type: "text_start" });
      textBlock.raw += e.text;
      if (replaying) textBlock.node.innerHTML = ""; // rendered once replay ends
      queueRender();
      break;
    case "thinking_start": {
      hideWorking();
      const t = ensureTurn();
      const node = el("details", "thinking live");
      node.open = !replaying;
      node.innerHTML = "<summary>thinking</summary>";
      const body = el("div", "body");
      node.append(body);
      t.content.append(node);
      thinkBlock = { node, body, raw: "" };
      break;
    }
    case "thinking_delta":
      if (!thinkBlock) handle({ type: "thinking_start" });
      thinkBlock.raw += e.text;
      if (replaying) thinkBlock.body.textContent = thinkBlock.raw;
      queueRender();
      break;
    case "block_stop":
      if (textBlock) textBlock.node.innerHTML = renderMarkdown(textBlock.raw);
      if (thinkBlock) {
        thinkBlock.body.textContent = thinkBlock.raw;
        thinkBlock.node.classList.remove("live");
        thinkBlock.node.open = false;
        if (!thinkBlock.raw.trim()) thinkBlock.node.remove();
      }
      textBlock = thinkBlock = null;
      if (busy && !replaying) showWorking();
      break;
    case "tool_preparing":
      showWorking(`Preparing ${e.label}`, e.chars ? `${(e.chars / 1000).toFixed(1)}k chars` : null);
      break;
    case "tool_call": {
      hideWorking();
      const t = ensureTurn();
      const node = el("div", "tool running");
      node.innerHTML = `<div class="tool-row"><span class="tool-icon">${ICON[e.name] || ICON.bash}</span><span class="tool-label">${esc(e.label)}</span><span class="tool-detail">${esc(e.detail)}</span><span class="tool-status">running</span></div>`;
      node.querySelector(".tool-row").onclick = () => {
        const out = node.querySelector("pre.out");
        if (out) out.hidden = !out.hidden;
        else if (e.input?.path && /read_file|write_file|edit_file/.test(e.name)) openFile(e.input.path);
      };
      (e.agent === "worker" && delegateBox ? delegateBox : t.content).append(node);
      tools.set(e.id, node);
      if ((e.name === "write_file" || e.name === "edit_file") && e.input?.path) touched.add(e.input.path);
      follow();
      break;
    }
    case "approval": {
      hideWorking();
      const t = ensureTurn();
      const isCmd = e.permission === "bash";
      const isConn = e.permission === "connection";
      const isFiles = e.permission === "files";
      const isShow = e.permission === "preview";
      const isWeb = e.permission === "web";
      const isMedia = e.permission === "media";
      const always = e.allowAlways === false ? "" : `<button class="btn" data-d="always">always ${isConn ? "this action" : isCmd ? "commands" : isFiles ? "moves" : isShow ? "previews" : isWeb ? "web" : isMedia ? "pictures, videos and voices" : "edits"}<kbd>a</kbd></button>`;
      const question = isConn ? `use <b>${esc(e.label)}</b>: <span class="path">${esc(e.detail)}</span>?` : isCmd ? "run this command?" : isFiles ? "organise these files?" : isShow ? "show you this preview?" : isWeb ? "use the web for this?" : isMedia ? "make this on your Mac?" : `apply changes to <span class="path">${esc(e.detail)}</span>?`;
      const node = el("div", "approval");
      node.innerHTML = `
        <div class="approval-head"><span class="badge">${isConn ? "connect" : isCmd ? "run" : isFiles ? "move" : isShow ? "show" : isWeb ? "web" : isMedia ? "make" : "edit"}</span><span>${e.job ? `<b>job</b> “${esc(e.job)}”: ` : ""}${question}</span><span class="verdict"></span></div>
        <div class="preview">${previewHtml(e.preview)}</div>
        <div class="approval-actions">
          <button class="btn solid" data-d="yes">allow<kbd>y</kbd></button>
          ${always}
          <input placeholder="or say what to do instead…" />
          <button class="btn danger" data-d="no">deny<kbd>n</kbd></button>
        </div>`;
      // Marc's plan and final steps on your computer: only a click counts, never a key.
      if (e.permission === "computer") {
        node.classList.add("computer");
        node.querySelector(".badge").textContent = "computer";
        const kind = e.preview?.kind;
        node.querySelector(".approval-head span:nth-child(2)").textContent = kind === "plan" ? "let Marc use your computer for this plan?" : kind === "warning" ? (e.preview.step === 2 ? "are you sure? this can't be undone" : "this can't be undone. let Marc do it?") : "let Marc do this?";
        node.querySelectorAll("kbd").forEach((k) => k.remove());
        if (kind === "plan") {
          const yes = node.querySelector('[data-d="yes"]');
          yes.textContent = "allow, ask me";
          yes.classList.remove("solid");
          const auto = el("button", "btn solid auto");
          auto.dataset.d = "auto";
          auto.textContent = "allow on auto";
          yes.before(auto);
        }
        if (kind === "warning") {
          node.classList.add("warning", `warning-${e.preview.step}`);
          node.querySelector('[data-d="yes"]').textContent = e.preview.step === 2 ? "yes, I'm sure" : "continue";
        }
      }
      const note = node.querySelector("input");
      node.querySelectorAll("button[data-d]").forEach((b) => (b.onclick = () => answer(e.id, b.dataset.d, note.value)));
      note.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); answer(e.id, "no", note.value); }
      });
      const tool = tools.get(e.id);
      if (tool) tool.querySelector(".tool-status").textContent = "waiting for you";
      t.content.append(node);
      approvals.set(e.id, node);
      if (!replaying) { stick = true; follow(); }
      break;
    }
    case "elicit": {
      // A connected service asks something in the middle of a task. Every word comes from that
      // service, so it's only ever shown as text. Only a click on submit, decline or cancel
      // answers it: no key does, and neither does Enter in a field.
      hideWorking();
      const t = ensureTurn();
      const node = el("div", "approval elicit");
      node.innerHTML = `
        <div class="approval-head"><span class="badge">question</span><span>${e.job ? `<b>job</b> “${esc(e.job)}”: ` : ""}<b>${esc(e.service)}</b> is asking you</span><span class="verdict"></span></div>
        <div class="elicit-from">This comes from ${esc(e.service)}, a connected service, not from Tsuki Code or Marc. What you submit is sent to ${esc(e.service)}.</div>
        <div class="elicit-message">${esc(e.message) || "(no message)"}</div>
        <form class="elicit-form">${e.fields.map(elicitField).join("")}</form>
        <div class="approval-actions">
          <button class="btn solid" data-a="accept">submit</button>
          <button class="btn" data-a="decline">decline</button>
          <button class="btn" data-a="cancel">cancel</button>
        </div>`;
      const form = node.querySelector("form");
      form.addEventListener("submit", (ev) => ev.preventDefault());
      const buttons = node.querySelectorAll("button[data-a]");
      buttons.forEach((b) => (b.onclick = async () => {
        const action = b.dataset.a;
        if (action === "accept" && !form.reportValidity()) return;
        buttons.forEach((x) => (x.disabled = true));
        try {
          await api("/api/answer", { id: e.id, decision: action, ...(action === "accept" ? { values: elicitValues(node, e.fields) } : {}) });
        } catch (err) {
          toast(err.message);
          if (approvals.get(e.id) === node) buttons.forEach((x) => (x.disabled = false));
        }
      }));
      t.content.append(node);
      approvals.set(e.id, node);
      if (!replaying) { stick = true; follow(); }
      break;
    }
    case "elicit_done": {
      const node = approvals.get(e.id);
      if (!node) break;
      approvals.delete(e.id);
      node.classList.add("done");
      node.querySelectorAll("input, select, button").forEach((x) => (x.disabled = true));
      const v = node.querySelector(".verdict");
      v.className = `verdict ${e.action === "accept" ? "yes" : "no"}`;
      v.textContent = e.action === "accept" ? "sent" : e.action === "decline" ? "declined" : e.why === "timeout" ? "cancelled: nobody answered within an hour" : e.why === "stopped" ? "cancelled: the task was stopped" : "cancelled";
      if (busy && !replaying) showWorking("Working");
      break;
    }
    case "control_start": {
      controlBar(e.apps, e.auto);
      break;
    }
    case "control_step": {
      const t = ensureTurn();
      const node = el("div", "step-card");
      const head = e.kind === "finished" ? "finished · last look" : e.kind === "step_done" ? `step ${e.step} of ${e.of} done` : `step ${e.step} of ${e.of} · in progress`;
      node.innerHTML = `<div class="step-head">${esc(head)}${e.title ? ` · <span>${esc(e.title)}</span>` : ""}</div>` +
        (e.did?.length ? `<ul>${e.did.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : "") +
        (e.shot ? `<img alt="${esc(e.app || "window")} after this step" loading="lazy" src="/api/control/shot?id=${encodeURIComponent(e.shot)}&t=${encodeURIComponent(token || "")}">` : "");
      const img = node.querySelector("img");
      if (img) {
        img.onerror = () => img.replaceWith(el("div", "viewer-note", "picture no longer kept"));
        img.onclick = () => window.open(img.src, "_blank", "noopener");
      }
      t.content.append(node);
      if (!replaying) follow();
      break;
    }
    case "control_end": {
      controlBar(null);
      const t = ensureTurn();
      const node = el("div", "activity");
      const rows = (e.log || []).filter((x) => x.action !== "look");
      node.innerHTML = `<div class="activity-head">computer activity · ${esc(e.why || "finished")}</div>` + rows.map((x) => `<div class="activity-row"><span>${esc(new Date(x.at).toLocaleTimeString())}</span><span>${esc(x.app || "")}</span><span>${esc(x.action)} ${esc(x.detail || "")}</span></div>`).join("");
      t.content.append(node);
      if (!replaying) follow();
      break;
    }
    case "approval_done": {
      const node = approvals.get(e.id);
      if (!node) break;
      const ok = e.decision !== "no";
      approvals.delete(e.id);
      if (ok) {
        node.remove(); // the tool row shows what happened next
        if (e.decision === "always" && !replaying) toast({ run: "commands are always allowed this session", edit: "edits are always allowed this session", move: "moving files is always allowed this session", show: "previews are always allowed this session", web: "web searches, known pages and photos are allowed this session", make: "making pictures, videos and voices is allowed this session", connect: "that action is always allowed this session" }[node.querySelector(".badge").textContent]);
        if (busy && !replaying) showWorking("Working");
        break;
      }
      node.classList.add("done");
      const v = node.querySelector(".verdict");
      v.className = `verdict ${ok ? "yes" : "no"}`;
      v.textContent = `denied${e.note ? ` — “${e.note}”` : ""}`;
      approvals.delete(e.id);
      if (busy && !replaying) showWorking("Working");
      break;
    }
    case "tool_progress": {
      const node = tools.get(e.id);
      if (node) node.querySelector(".tool-status").textContent = e.text;
      break;
    }
    case "tool_result": {
      const node = tools.get(e.id);
      if (!node) break;
      hideWorking();
      node.classList.remove("running");
      node.classList.add(e.ok ? "ok" : "err");
      node.querySelector(".tool-status").textContent = e.summary;
      const out = el("pre", "out");
      out.textContent = e.output;
      out.hidden = true;
      node.append(out);
      if (e.media) {
        node.append(mediaView(e.media, e.note));
        follow();
      }
      if (busy && !replaying) showWorking();
      break;
    }
    case "usage":
      if (S) { S.usage = e.usage; drawCost(); }
      break;
    case "fallback":
      hideWorking();
      notice("info", `${e.from} ${e.reason ? "couldn't finish" : "declined"}, so ${e.to} is continuing`, e.reason);
      break;
    case "refusal":
      hideWorking();
      notice("error", "The model declined this request.", e.category ? `Category: ${e.category}. Try rephrasing, or start a new conversation.` : "Try rephrasing, or start a new conversation.");
      break;
    case "retry":
      notice("info", "stream hiccup — retrying");
      break;
    case "stopped":
      hideWorking();
      notice("info", "interrupted", "say what to do differently");
      break;
    case "error":
      hideWorking();
      notice("error", e.title, e.detail);
      break;
    case "idle":
      hideWorking();
      if (!replaying) loadTree();
      break;
  }
}

// One field of a service's question. Options are picked by their place in the list, so
// the service's own values go back exactly as it sent them.
function elicitField(f, i) {
  const about = f.about ? `<small>${esc(f.about)}</small>` : "";
  const label = `<span class="elicit-label">${esc(f.title)}${f.required ? " <em>required</em>" : ""}</span>${about}`;
  const attr = (k, v) => (v === undefined || v === null ? "" : ` ${k}="${esc(v)}"`);
  const req = f.required ? " required" : "";
  if (f.kind === "boolean") return `<label class="elicit-field elicit-check"><input type="checkbox" data-i="${i}"${f.default ? " checked" : ""}><span>${label}</span></label>`;
  if (f.kind === "choices") return `<fieldset class="elicit-field" data-i="${i}"><legend>${label}</legend>${f.options.map((o, k) => `<label class="elicit-check"><input type="checkbox" data-o="${k}"${f.default?.includes(o.value) ? " checked" : ""}><span>${esc(o.label)}</span></label>`).join("")}</fieldset>`;
  if (f.kind === "choice") {
    const pick = f.options.findIndex((o) => o.value === f.default);
    const none = pick >= 0 && f.required ? "" : `<option value="">${f.required ? "choose…" : "(none)"}</option>`;
    return `<label class="elicit-field">${label}<select data-i="${i}"${req}>${none}${f.options.map((o, k) => `<option value="${k}"${k === pick ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select></label>`;
  }
  if (f.kind === "number" || f.kind === "integer") return `<label class="elicit-field">${label}<input type="number" data-i="${i}" step="${f.kind === "integer" ? 1 : "any"}"${attr("min", f.min)}${attr("max", f.max)}${attr("value", f.default)}${req}></label>`;
  const type = { email: "email", uri: "url", date: "date", "date-time": "datetime-local" }[f.format] || "text";
  let value = f.default;
  if (f.format === "date-time" && value) {
    const d = new Date(value);
    value = Number.isNaN(d.getTime()) ? undefined : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }
  return `<label class="elicit-field">${label}<input type="${type}" data-i="${i}"${attr("minlength", f.minLength)}${attr("maxlength", f.maxLength)}${attr("value", value)}${req}></label>`;
}
function elicitValues(node, fields) {
  return Object.fromEntries(fields.map((f, i) => {
    if (f.kind === "choices") return [f.key, [...node.querySelectorAll(`fieldset[data-i="${i}"] input:checked`)].map((x) => f.options[+x.dataset.o].value)];
    const input = node.querySelector(`[data-i="${i}"]`);
    if (f.kind === "boolean") return [f.key, input.checked];
    if (input.value === "") return [f.key, null];
    if (f.kind === "choice") return [f.key, f.options[+input.value].value];
    if (f.kind === "number" || f.kind === "integer") return [f.key, input.valueAsNumber];
    if (f.format === "date-time") return [f.key, new Date(input.value).toISOString()];
    return [f.key, input.value];
  }));
}

async function answer(id, decision, note) {
  try {
    await api("/api/answer", { id, decision, note });
  } catch (err) {
    toast(err.message);
  }
}

// ── State → chrome ──────────────────────────────────────────────────────
function applyState(state) {
  const first = !S;
  S = state;
  busy = state.busy;
  $("#voiceBtn").hidden = !((onMac || window.isSecureContext) && state.voice && !state.needsKey);
  // "Hey Marc" only works in Forge on this Mac, never from the phone link.
  const canWake = onMac && state.voice && !state.needsKey;
  $("#heyMarc").hidden = !canWake;
  $("#heyMarc").textContent = `“Hey Marc”: ${voice.wake ? "on" : "off"}`;
  if (canWake) voice.resume();
  $("#awayMode").textContent = `away mode: ${state.away ? "on" : "off"}`;
  document.body.classList.toggle("away", !!state.away);
  if (voice.on) voice.changed();
  const folder = state.root.split("/").pop();
  $("#workshop").textContent = state.root.split("/").slice(-2).join("/");
  $("#workshop").title = state.root;
  $("#project").textContent = folder;
  $("#agentName").textContent = state.buddy;
  document.title = `${folder} · Tsuki Code`;

  drawSwitcher(state);

  const eff = $("#effortSelect");
  const autoMode = state.model === "auto";
  eff.innerHTML = autoMode ? `<option>effort auto</option>` : state.efforts.map((x) => `<option value="${x}">effort ${x}</option>`).join("");
  eff.disabled = autoMode;
  if (!autoMode) eff.value = state.effort;
  for (const r of ["master", "worker", "reviewer"]) {
    const rs = $(`#role-${r}`);
    rs.innerHTML = modelOptions(state, r === "worker");
    if (![...rs.options].some((o) => o.value === state.roles[r])) rs.insertAdjacentHTML("beforeend", `<option value="${esc(state.roles[r])}">${esc(state.roles[r])}</option>`);
    rs.value = state.roles[r];
    rs.onchange = () => settings({ roles: { [r]: rs.value } });
  }
  $("#reviewToggle").checked = state.review;
  drawConnections(state);
  drawOpenModels(state);

  $("#thinkingToggle").checked = state.showThinking;
  $("#autoToggle").checked = state.autoApprove;
  $("#smartRow").hidden = !state.hasClaudeKey;
  $("#takeoverRow").hidden = !state.hasClaudeKey || !state.smartControl;
  $("#drivesRow").hidden = !state.hasClaudeKey || !state.smartControl;
  $("#drivesToggle").checked = !!state.claudeDrives;
  $("#takeoverCap").value = String(state.takeoverCap ?? 1);
  $("#smartToggle").checked = !!state.smartControl;
  $("#awayWork").checked = !!state.workWhileAway;
  if ($("#jobsModal").open && (state.job?.id || null) !== (S?.job?.id || null)) loadJobs();
  document.body.classList.toggle("hide-thinking", !state.showThinking);
  $("#allowedNote").textContent = state.allowed.length ? `always allowed: ${state.allowed.map((k) => (k === "bash" ? "commands" : k === "files" ? "moves" : k === "preview" ? "previews" : k === "web" ? "web" : k.startsWith("tool:") ? k.slice(5).replace("__", ": ") : "edits")).join(", ")}` : "you approve every edit and command";

  const mem = $("#memoryCard");
  mem.className = "memory" + (state.hasMemory ? " loaded" : "");
  mem.innerHTML = state.hasMemory
    ? `<b>FORGE.md</b> loaded · <a href="#" id="openMem">view</a>`
    : `<b>no FORGE.md</b><br>project notes ${esc(state.buddy)} reads every session<button class="btn" id="initBtn">create FORGE.md</button>`;
  $("#initBtn")?.addEventListener("click", () => api("/api/init", {}).catch((e) => toast(e.message)));
  $("#openMem")?.addEventListener("click", (ev) => { ev.preventDefault(); openFile("FORGE.md"); });

  $("#emptySub").textContent = `${state.buddy} reads, edits and runs code in ${folder}. you approve every change.`;
  drawCost();
  drawBusy();
  const setup = $("#keySetup");
  const wasHidden = setup.hidden;
  setup.hidden = !state.needsKey;
  const freeNote = $("#freeNote");
  freeNote.hidden = !state.needsKey;
  freeNote.innerHTML = state.freeChoice
    ? `Claude needs a key. Free models on this Mac don't: <button class="btn" id="useFree" type="button">use ${esc(state.freeChoice.replace(/^ollama:/, ""))} instead</button>`
    : `Claude needs a key. To use free models instead, install <a href="https://ollama.com" target="_blank" rel="noopener">Ollama</a> and a model, then refresh the list under ⋯ → open models.`;
  $("#useFree")?.addEventListener("click", () => api("/api/settings", { model: state.freeChoice }).catch((e) => toast(e.message)));
  if (state.needsKey && wasHidden) setTimeout(() => $("#keyInput").focus(), 50);
  if (first) { loadTree(); drawChips(); }
}

function drawCost() {
  $("#costPill").textContent = "$" + (S?.usage.cost || 0).toFixed(4);
}

function drawBusy() {
  $("#sendBtn").hidden = busy;
  $("#stopBtn").hidden = !busy;
  drawStatus();
  if (!busy) hideWorking();
}

async function settings(patch) {
  try {
    applyState(await api("/api/settings", patch));
    $("#modelErr").hidden = true;
    return true;
  } catch (err) {
    if ($("#modelModal").open) { $("#modelErr").textContent = err.message; $("#modelErr").hidden = false; }
    else toast(err.message);
    if (S) applyState(S); // put the controls back to what's really in use
    return false;
  }
}

$("#effortSelect").onchange = (ev) => settings({ effort: ev.target.value });
$("#thinkingToggle").onchange = (ev) => settings({ showThinking: ev.target.checked });
$("#reviewToggle").onchange = (ev) => settings({ review: ev.target.checked });
$("#autoToggle").onchange = (ev) => {
  if (ev.target.checked && !confirm("Auto-approve lets Marc edit files and run any command without asking. Turn it on?")) {
    ev.target.checked = false;
    return;
  }
  settings({ autoApprove: ev.target.checked });
};
$("#smartToggle").onchange = async (ev) => {
  if (await settings({ smartControl: ev.target.checked })) toast(ev.target.checked ? "Smart control is on. When a free model uses your apps, Claude plans the job, checks the result and helps when Marc is stuck. Pictures of that app's window go to Claude, and each job costs a little (see token usage)." : "Smart control is off.");
};
$("#drivesToggle").onchange = async (ev) => {
  if (await settings({ claudeDrives: ev.target.checked })) toast(ev.target.checked ? `Claude does the clicking in computer jobs, even when a free model is chosen. In tests it finished every job, faster, for about 20 cents each. It stops at the Claude takeover limit (${S?.takeoverCap ? `${S.takeoverCap.toFixed(2)}` : "off: turn it on first"}).` : "The free model does the clicking again. Claude plans, checks and takes over only if it's stuck.");
};
$("#takeoverCap").onchange = async (ev) => {
  const cap = Number(ev.target.value);
  if (await settings({ takeoverCap: cap })) toast(cap ? `When the free model is stuck on a computer job, Claude takes over and finishes it, up to ${cap.toFixed(2)} a job.` : "Claude won't take over: it only plans, checks and gives advice.");
};
$("#resetAllowed").onclick = () => { settings({ resetAllowed: true }); toast("Approvals reset — you'll be asked again."); };
$("#settingsBtn").onclick = (ev) => { ev.stopPropagation(); $("#settingsMenu").hidden = !$("#settingsMenu").hidden; };
document.addEventListener("click", (ev) => { if (!ev.target.closest(".menu-wrap")) $("#settingsMenu").hidden = true; });

function showUsage() {
  const u = S.usage;
  $("#usageList").innerHTML = [
    ["Input", u.input], ["Cache read", u.cacheRead], ["Cache write", u.cacheWrite], ["Output", u.output],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v.toLocaleString()} tok</dd>`).join("") + `<dt>Est. cost</dt><dd style="font-weight:700">$${u.cost.toFixed(4)}</dd>`;
  $("#usageModal").showModal();
}
$("#costPill").onclick = showUsage;
$("#costDetails").onclick = showUsage;

$("#newChat").onclick = async () => {
  if (busy) return toast("Stop the current turn first (Esc).");
  if (feed.children.length && !confirm("Start a new session? The current conversation will be cleared.")) return;
  api("/api/clear", {}).catch((e) => toast(e.message));
  input.focus();
};

// ── Model switcher ──────────────────────────────────────────────────────
const CLAUDE_WORKER = "claude-sonnet-5-5";
// The local model tested with Forge, or else the largest one downloaded.
function bestLocal(state) {
  const list = state.openModels.filter((m) => m.source === "ollama");
  return list.find((m) => (m.tag || m.label).startsWith("qwen3.5:9b")) || [...list].sort((a, b) => b.size - a.size)[0];
}
function modelLabel(state, id) {
  return [...state.models, ...state.openModels].find((m) => m.id === id)?.label || id.replace(/^(ollama|openrouter):/, "");
}
function modes(state) {
  const local = bestLocal(state);
  const none = "Open the Ollama app and download a model first";
  return [
    { key: "best", name: "Best", about: "Claude picks the right model for each job. Claude and models on this Mac check the code. Most accurate; uses Anthropic credit.", patch: { model: "auto", roles: { worker: CLAUDE_WORKER }, review: true, reviewers: "auto" }, on: state.model === "auto" && state.roles.worker === CLAUDE_WORKER && state.review },
    { key: "saver", name: "Saver", about: local ? `${local.label} on this Mac does light jobs. Claude does hard jobs, reviews, and steps in if it fails. Uses less credit.` : none, off: !local, patch: local && { model: "auto", roles: { worker: local.id }, review: true, reviewers: "auto" }, on: state.model === "auto" && state.roles.worker.startsWith("ollama:") && state.review },
    { key: "free", name: "Free", about: local ? `${local.label} on this Mac writes the code, and other models on this Mac check it. Free and private.` : none, off: !local, patch: local && { model: local.id, review: true, reviewers: "auto" }, on: state.model.startsWith("ollama:") && state.review && (state.reviewers === "auto" || state.reviewers.every((id) => id.startsWith("ollama:"))) },
  ];
}

function drawSwitcher(state) {
  const list = modes(state);
  const active = list.find((m) => m.on);
  const using = state.model === "auto" ? (active ? (active.key === "saver" ? modelLabel(state, state.roles.worker) + " + Claude" : "Claude") : "custom") : modelLabel(state, state.model);
  $("#modelBtn").innerHTML = `<b>${esc(active ? active.name : state.model === "auto" ? "Auto" : "Manual")}</b><span>${esc(using)}${state.review ? "" : " · no review"}</span><i>▾</i>`;

  const box = $("#modes");
  box.innerHTML = "";
  for (const m of list) {
    const b = el("button", `mode${m.on ? " on" : ""}`, `<b>${m.on ? "● " : "○ "}${m.name}</b><span>${esc(m.about)}</span>`);
    b.type = "button";
    b.disabled = !!m.off;
    b.setAttribute("aria-pressed", String(m.on));
    b.onclick = () => switchTo(m.patch, `${m.name} is on`);
    box.append(b);
  }
  $("#modelReview").checked = state.review;
  drawReviewers(state);
  $("#effortWrap").hidden = !state.models.some((m) => m.id === state.model); // Claude only
  drawModelList(state);
}

function drawModelList(state) {
  const q = $("#modelFilter").value.trim().toLowerCase();
  const box = $("#modelList");
  const top = box.scrollTop;
  box.innerHTML = "";
  const groups = [["on this Mac", state.openModels.filter((m) => m.source === "ollama")], ["Claude", state.models], ["online (OpenRouter)", state.openModels.filter((m) => m.source === "openrouter")]];
  for (const [name, all] of groups) {
    const found = all.filter((m) => m.label.toLowerCase().includes(q) || (m.tag || "").toLowerCase().includes(q));
    if (!found.length) continue;
    box.append(el("div", "model-group", esc(name)));
    for (const m of found) {
      const on = state.model === m.id;
      const b = el("button", `model-row${on ? " on" : ""}`, `<span>${on ? "● " : ""}${esc(m.label)}</span><small>${esc(m.source ? openPrice(m) : "Anthropic credit")}</small>`);
      b.type = "button";
      b.setAttribute("aria-pressed", String(on));
      b.onclick = () => switchTo({ model: m.id }, `${m.label} is on${S.review ? ", and other models will check its work" : ", without review"}`);
      box.append(b);
    }
  }
  if (!box.children.length) box.append(el("p", "conn-note", "No models match."));
  box.scrollTop = top;
}

function drawReviewers(state) {
  $("#reviewerBox").hidden = !state.review;
  const auto = state.reviewers === "auto";
  $("#reviewerNames").textContent = `${state.nextReviewers.join(", ") || "no other model available"}${auto ? " (chosen automatically)" : ""}`;
  $("#reviewerNote").textContent = `Choose up to ${state.maxReviewers}. More reviewers can catch more bugs but take longer. A model never checks its own work. Claude uses Anthropic credit.`;
  const box = $("#reviewerList");
  box.innerHTML = "";
  const add = (label, checked, note, onchange) => {
    const row = el("label", "check", `<input type="checkbox"${checked ? " checked" : ""} /><span></span>${esc(label)} <small>${esc(note)}</small>`);
    row.querySelector("input").onchange = onchange;
    box.append(row);
  };
  add("automatic", auto, "recommended", () => settings({ reviewers: "auto" }));
  const chosen = auto ? [] : state.reviewers;
  for (const m of [...state.openModels.filter((x) => x.source === "ollama"), ...state.models]) {
    add(m.label, chosen.includes(m.id), m.source ? "free" : "Anthropic credit", (ev) => {
      const next = ev.target.checked ? [...chosen, m.id] : chosen.filter((id) => id !== m.id);
      settings({ reviewers: next.length ? next : "auto" });
    });
  }
}

async function switchTo(patch, message) {
  if (await settings(patch)) { $("#modelModal").close(); toast(message); input.focus(); }
}
function openSwitcher() {
  if (!S || document.querySelector("dialog[open]")) return;
  $("#modelErr").hidden = true;
  $("#modelFilter").value = "";
  drawSwitcher(S);
  $("#modelModal").showModal();
  api("/api/open/refresh", {}).catch(() => {}); // newly downloaded models appear by themselves
}
$("#modelBtn").onclick = openSwitcher;
$("#modelClose").onclick = () => $("#modelModal").close();
$("#modelFilter").oninput = () => drawModelList(S);
$("#modelReview").onchange = (ev) => settings({ review: ev.target.checked });
$("#moreModels").onclick = () => { $("#modelModal").close(); $("#openOpen").click(); };

// ── Open models ─────────────────────────────────────────────────────────
const openPrice = (m) => (m.free ? "free" : `$${m.price.in.toFixed(2)} in / $${m.price.out.toFixed(2)} out per million tokens`);

function modelOptions(state, withOpen) {
  const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map((m) => `<option value="${esc(m.id)}" title="${esc(m.source ? openPrice(m) : `$${m.price.in} / $${m.price.out} per MTok`)}">${esc(m.label)}${m.source && !m.free ? " (paid)" : ""}</option>`).join("")}</optgroup>` : "");
  const of = (source) => (withOpen ? state.openModels.filter((m) => m.source === source) : []);
  return group("Claude", state.models) + group("On this Mac", of("ollama")) + group("Online", of("openrouter"));
}

function drawOpenModels(state) {
  const rows = (source, empty) => {
    const list = state.openModels.filter((m) => m.source === source);
    if (!list.length) return `<p class="conn-note">${esc(state.openProblems[source] || empty)}</p>`;
    return `<div class="open-list">${list.map((m) => `<div><span>${esc(m.label)}</span><small>${esc(openPrice(m))}</small></div>`).join("")}</div>`;
  };
  $("#openLocal").innerHTML = rows("ollama", "No downloaded models that can use tools.");
  $("#openOnline").innerHTML = rows("openrouter", state.openRouterKey ? "No matching models right now." : "Add your own key from openrouter.ai/settings/keys to see these.");
  $("#openKeyForm").hidden = state.openRouterKey;
  $("#openKeyRemove").hidden = !state.openRouterKey;
  $("#openPaid").checked = state.allowPaidOpen;
}

async function openAction(path, body) {
  $("#openErr").hidden = true;
  try {
    return await api(path, body);
  } catch (err) {
    $("#openErr").textContent = err.message;
    $("#openErr").hidden = false;
    return null;
  }
}
$("#openOpen").onclick = () => { $("#settingsMenu").hidden = true; $("#openModal").showModal(); openAction("/api/open/refresh", {}); };
$("#openClose").onclick = () => $("#openModal").close();
$("#openRefresh").onclick = () => openAction("/api/open/refresh", {});
$("#openKeyRemove").onclick = () => confirm("Remove your OpenRouter key from Tsuki Code?") && openAction("/api/open/key", { key: "" });
$("#openKeyForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  if (form.key.value.trim() && (await openAction("/api/open/key", { key: form.key.value }))) form.reset();
};
$("#openPaid").onchange = (ev) => {
  if (ev.target.checked && !confirm("Paid models spend your OpenRouter credit. Turn them on?")) { ev.target.checked = false; return; }
  settings({ allowPaidOpen: ev.target.checked });
};

// ── Connections ─────────────────────────────────────────────────────────
const CONN_STATUS = { on: "connected", connecting: "connecting…", waiting: "finish signing in, in your browser", signin: "needs sign-in", error: "problem", off: "off" };
let connChoice = null;
let connCallbackUrl = "";
// The return address to give the service: some only accept "localhost" (it's the same Mac).
function showCallback() {
  $("#connCallback").textContent = connChoice?.localhost ? connCallbackUrl.replace("://127.0.0.1:", "://localhost:") : connCallbackUrl;
}
const connError = (msg) => { $("#connErr").textContent = msg || ""; $("#connErr").hidden = !msg; };

async function connAction(path, body) {
  connError("");
  try {
    return await api(path, body);
  } catch (err) {
    connError(err.message);
    return null;
  }
}

function drawConnections(state) {
  $("#connPending").hidden = !state.connectionsPending;
  connCallbackUrl = state.callbackUrl || "";
  showCallback();
  const list = $("#connList");
  list.innerHTML = "";
  for (const x of state.connections) {
    const row = el("div", `conn-row ${x.status}`, `<span class="nm">${esc(x.name)}</span><span class="st">${esc(CONN_STATUS[x.status] || x.status)}${x.status === "on" ? ` · ${x.tools} tools` : ""}${x.error ? `<small>${esc(x.error)}</small>` : ""}</span>`);
    if (x.status !== "on" && x.status !== "connecting") {
      const b = el("button", "btn", x.status === "error" ? "retry" : "sign in");
      b.onclick = () => connAction("/api/connections/connect", { id: x.id });
      row.append(b);
    }
    const rm = el("button", "btn danger", "remove");
    rm.onclick = () => confirm(`Remove ${x.name}? Tsuki Code will forget its sign-in.`) && connAction("/api/connections/remove", { id: x.id });
    row.append(rm);
    list.append(row);
  }
  const have = new Set(state.connections.map((x) => x.id));
  const box = $("#connPresets");
  box.innerHTML = "";
  // Services that only admit registered apps, before Forge's own app is in place, come last as
  // "coming soon": no one is asked for a client ID.
  const avail = state.presets.filter((x) => !have.has(x.id));
  const left = [...avail.filter((x) => !x.soon), { id: "", name: "Other…", about: "any MCP server address", group: "Any other service", custom: true }, ...avail.filter((x) => x.soon).map((x) => ({ ...x, group: "Coming soon" }))];
  for (const group of [...new Set(left.map((p) => p.group || "Services"))]) {
    box.append(el("div", "conn-group", esc(group)));
    const row = el("div", "conn-presets");
    for (const p of left.filter((x) => (x.group || "Services") === group)) row.append(presetButton(p));
    box.append(row);
  }
}
function presetButton(p) {
  const b = el("button", p.soon ? "conn-preset soon" : "conn-preset", `<b>${esc(p.name)}</b><span>${esc(p.about)}</span>`);
  b.type = "button";
  b.onclick = () => {
    connError("");
    if (!p.needsClient && !p.key && !p.custom) { $("#connForm").hidden = true; return connAction("/api/connections/add", { preset: p.id }); }
    openConnForm(p);
  };
  return b;
}
function openConnForm(p) {
  connChoice = p;
  $("#connForm").reset();
  $("#connForm").hidden = false;
  $("#connFormTitle").textContent = p.custom ? "other service (sign-in details are optional)" : p.name;
  $("#connCustom").hidden = !p.custom;
  $("#connSoon").hidden = !p.soon;
  $("#connSoon").textContent = p.soon ? `${p.name} only lets in apps that are registered with it, and Tsuki Code's registration with ${p.name} isn't finished yet. Once it is, ${p.name} connects in one click here.` : "";
  // Setting-up-an-app steps show only after choosing "own app" below.
  $("#connHow").hidden = !p.how || !!p.needsClient;
  $("#connHow").textContent = p.how || "";
  $("#connKey").hidden = !p.custom && !p.key;
  $("#connKeyNote").textContent = p.key ? `Your ${p.name} API key. It stays on this Mac and is only sent to ${p.name}:` : "Only if the service gave you an API key (otherwise you sign in on its page):";
  $("#connForm").elements.apiKey.placeholder = p.key ? "API key" : "API key or token (optional)";
  $("#connForm").elements.keyHeader.hidden = !!p.key;
  // A client ID is never asked for: one's own app stays possible behind an "advanced" link.
  const ownApp = !!p.soon || (!!p.custom && !p.registry);
  $("#connClient").hidden = true;
  $("#connOwnApp").hidden = !ownApp;
  $("#connOwnApp").textContent = p.soon ? `I have my own ${p.name} app (advanced)` : "the service gave me a client ID (advanced)";
  $("#connSubmit").hidden = !!p.soon;
  showCallback();
  if (p.registry) { $("#connForm").elements.name.value = p.name.slice(0, 40); $("#connForm").elements.url.value = p.url; }
  $("#connForm").scrollIntoView({ block: "nearest" });
}
$("#connOwnApp").onclick = () => {
  $("#connOwnApp").hidden = true;
  $("#connClient").hidden = false;
  $("#connHow").hidden = !connChoice?.how;
  $("#connSubmit").hidden = false;
  showCallback();
};
// Searching the official MCP Registry for more services.
$("#connSearch").onsubmit = async (ev) => {
  ev.preventDefault();
  const q = $("#connQuery").value.trim();
  const out = $("#connResults");
  if (q.length < 2) return;
  out.innerHTML = '<p class="conn-note">searching…</p>';
  try {
    const { results } = await api(`/api/connections/search?q=${encodeURIComponent(q)}`);
    out.innerHTML = results.length ? "" : '<p class="conn-note">Nothing found. Try another word.</p>';
    for (const r of results) {
      const row = el("div", "conn-result", `<div><b>${esc(r.name)}</b> <span class="${r.ownSite ? "by-own" : "by-other"}">by ${esc(r.by)}</span><br><small>${esc(r.about)}</small></div>`);
      const b = el("button", "btn", "add");
      b.type = "button";
      b.onclick = () => {
        connError("");
        if (!r.key) return connAction("/api/connections/add", { name: r.name.slice(0, 40), url: r.url, sse: r.sse });
        openConnForm({ custom: true, registry: true, name: r.name, url: r.url });
      };
      row.append(b);
      out.append(row);
    }
  } catch (err) { out.innerHTML = `<p class="setup-err">${esc(err.message)}</p>`; }
};

$("#openConnections").onclick = () => { $("#settingsMenu").hidden = true; connError(""); $("#connModal").showModal(); };
$("#connClose").onclick = () => $("#connModal").close();
$("#connForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(ev.target));
  const body = connChoice.custom ? f : { preset: connChoice.id, clientId: f.clientId, clientSecret: f.clientSecret, apiKey: f.apiKey };
  if (!body.apiKey) { delete body.apiKey; delete body.keyHeader; }
  if (await connAction("/api/connections/add", body)) { ev.target.reset(); ev.target.hidden = true; }
};

// ── Composer ────────────────────────────────────────────────────────────
function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 240) + "px";
}
input.addEventListener("input", autosize);
input.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    $("#composer").requestSubmit();
  }
});
// ── Attached files ──────────────────────────────────────────────────────
// Files stay in this window until you send. Only then are they copied into the project.
const MAX_ATTACH = 6;
let attached = []; // { file, thumb, id }
let sending = false;
function drawAttached() {
  const box = $("#attached");
  box.innerHTML = "";
  box.hidden = !attached.length;
  for (const a of attached) {
    const chip = el("div", "file-chip", `${a.thumb ? `<img src="${a.thumb}" alt="">` : ""}<span title="${esc(a.file.name)}">${esc(a.file.name)}</span><button type="button" aria-label="Remove ${esc(a.file.name)}">✕</button>`);
    chip.querySelector("button").onclick = () => {
      if (sending) return;
      if (a.thumb) URL.revokeObjectURL(a.thumb);
      attached = attached.filter((x) => x !== a);
      drawAttached();
    };
    box.append(chip);
  }
}
function attach(files) {
  if (sending) return;
  for (const file of files) {
    if (attached.length >= MAX_ATTACH) { toast(`You can attach up to ${MAX_ATTACH} files.`); break; }
    if (file.size > 20e6) { toast(`${file.name} is larger than 20 MB.`); continue; }
    attached.push({ file, thumb: /^image\/(jpeg|png|webp)$/.test(file.type) ? URL.createObjectURL(file) : null, id: null });
  }
  drawAttached();
  input.focus();
}
$("#attachBtn").onclick = () => $("#filePick").click();
$("#filePick").onchange = (ev) => { attach([...ev.target.files]); ev.target.value = ""; };
input.addEventListener("paste", (ev) => {
  const files = [...(ev.clipboardData?.files || [])];
  if (files.length) { ev.preventDefault(); attach(files); }
});
const hasFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes("Files");
document.addEventListener("dragover", (ev) => { if (hasFiles(ev)) { ev.preventDefault(); document.body.classList.add("dropping"); } });
document.addEventListener("dragleave", (ev) => { if (!ev.relatedTarget) document.body.classList.remove("dropping"); });
document.addEventListener("drop", (ev) => {
  document.body.classList.remove("dropping");
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  if (!document.querySelector("dialog[open]")) attach([...ev.dataTransfer.files]);
});
async function uploadAll() {
  for (const a of attached) {
    if (a.id) continue; // already copied on an earlier try
    const res = await fetch(`/api/upload?name=${encodeURIComponent(a.file.name)}`, { method: "POST", headers: { "x-forge-token": token || "", "content-type": "application/octet-stream" }, body: a.file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${a.file.name}: ${data.error || "couldn't be attached"}`);
    a.id = data.id;
    if (data.note) toast(data.note);
  }
  return attached.map((a) => a.id);
}

$("#composer").onsubmit = async (ev) => {
  ev.preventDefault();
  if (sending) return;
  const text = input.value.trim() || (attached.length ? "Please look at the attached files." : "");
  if (!text) return;
  if (/^\/models?$/i.test(text)) { input.value = ""; autosize(); return openSwitcher(); }
  if (busy) return toast(`${S?.buddy || "Marc"} is working — press Esc to stop first.`);
  input.value = "";
  autosize();
  sending = true;
  try {
    const files = await uploadAll();
    try {
      await api("/api/send", { text, files });
    } catch (err) {
      if (!err.needsOnline) throw err;
      if (!confirm("This conversation has attached files, and the models you've chosen include one that isn't on this Mac (Claude or OpenRouter).\n\nSend the files and this conversation to it? Choose Cancel to keep them on this Mac, then switch to Free.")) {
        input.value = text;
        autosize();
        return;
      }
      await api("/api/send", { text, files, online: true });
    }
    for (const a of attached) if (a.thumb) URL.revokeObjectURL(a.thumb);
    attached = [];
    drawAttached();
  } catch (err) {
    input.value = text;
    autosize();
    toast(err.message);
  } finally {
    sending = false;
  }
};
$("#stopBtn").onclick = () => api("/api/stop", {});

$("#keyForm").onsubmit = async (ev) => {
  ev.preventDefault();
  const key = $("#keyInput").value.trim();
  const err = $("#keyErr");
  const btn = $("#keyBtn");
  if (!key) return;
  err.hidden = true;
  btn.disabled = true;
  btn.textContent = "checking…";
  try {
    await api("/api/key", { key });
    $("#keyInput").value = "";
    toast("connected — say hi to Marc");
    input.focus();
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "connect";
  }
};

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && busy && !document.querySelector("dialog[open]")) { api("/api/stop", {}); return; }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") { ev.preventDefault(); openSwitcher(); return; }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "b") { ev.preventDefault(); toggleSidebar(); return; }
  if (document.querySelector("dialog[open]")) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (typing || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const pendingId = [...approvals.keys()].at(-1);
  if (!pendingId) return;
  if (approvals.get(pendingId).classList.contains("computer") || approvals.get(pendingId).classList.contains("elicit")) return; // these need a click
  const d = { y: "yes", a: "always", n: "no" }[ev.key.toLowerCase()];
  // "a" only works when the card offers "always".
  if (d && approvals.get(pendingId).querySelector(`[data-d="${d}"]`)) { ev.preventDefault(); answer(pendingId, d, ""); }
});

feed.addEventListener("click", (ev) => {
  const btn = ev.target.closest(".copy");
  if (!btn) return;
  navigator.clipboard.writeText(btn.closest(".code").querySelector("pre").textContent).then(() => {
    btn.textContent = "copied";
    setTimeout(() => (btn.textContent = "copy"), 1200);
  });
});

function drawChips() {
  const chips = [
    ["Explain this project", "Give me a quick tour of this codebase: what it does and how it's organized."],
    ["Find a bug", "Look through the code for likely bugs and tell me the most important ones."],
    ["Write tests", "Find the most important untested code and add tests for it, then run them."],
    ["Tidy up", "Suggest the three highest-value cleanups in this project, then do the first one."],
  ];
  const box = $("#chips");
  box.innerHTML = "";
  for (const [title, prompt] of chips) {
    const b = el("button", "chip", `<span class="k">${String(box.children.length + 1).padStart(2, "0")}</span>${esc(title.toLowerCase())}`);
    b.title = prompt;
    b.type = "button";
    b.onclick = () => { input.value = prompt; autosize(); input.focus(); };
    box.append(b);
  }
}

// ── File tree & viewer ──────────────────────────────────────────────────
let files = [];
let activePath = null;
async function loadTree() {
  try {
    files = (await api("/api/tree")).files;
    drawTree();
  } catch (err) {
    $("#tree").innerHTML = `<div class="viewer-note">${esc(err.message)}</div>`;
  }
}
const openDirs = new Set();
function drawTree() {
  const q = $("#treeFilter").value.trim().toLowerCase();
  const tree = $("#tree");
  tree.innerHTML = "";
  if (!files.length) { tree.innerHTML = '<div class="viewer-note">No files yet.</div>'; return; }
  if (q) {
    files.filter((f) => f.toLowerCase().includes(q)).slice(0, 400).forEach((f) => tree.append(fileNode(f, f)));
    return;
  }
  const root = {};
  for (const f of files) {
    const parts = f.split("/");
    let cur = root;
    parts.forEach((p, k) => {
      if (k === parts.length - 1) (cur.__files ||= []).push(f);
      else cur = cur[p] ||= {};
    });
  }
  const build = (node, prefix, host) => {
    Object.keys(node).filter((k) => k !== "__files").sort().forEach((dir) => {
      const path = prefix + dir;
      const d = el("details");
      d.open = openDirs.has(path);
      d.ontoggle = () => (d.open ? openDirs.add(path) : openDirs.delete(path));
      const s = el("summary", "node", `${CHEV}<span class="name">${esc(dir)}</span>`);
      s.append(binButton(path, true));
      const kids = el("div", "kids");
      d.append(s, kids);
      host.append(d);
      build(node[dir], path + "/", kids);
    });
    (node.__files || []).sort().forEach((f) => host.append(fileNode(f, f.split("/").pop())));
  };
  build(root, "", tree);
}
function fileNode(path, label) {
  const n = el("div", "node" + (touched.has(path) ? " touched" : "") + (path === activePath ? " active" : ""), `<span class="dot"></span><span class="name">${esc(label)}</span>`);
  n.title = path;
  n.onclick = () => openFile(path);
  n.append(binButton(path, false));
  return n;
}
// A small button that moves a file or folder to the Bin, after asking.
function binButton(path, folder) {
  const b = el("button", "bin", "×");
  b.type = "button";
  b.title = "Move to Bin";
  b.setAttribute("aria-label", `Move ${path} to the Bin`);
  b.onclick = async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const count = folder ? files.filter((f) => f.startsWith(path + "/")).length : 0;
    const what = folder ? `the folder "${path}" and the ${count} file${count === 1 ? "" : "s"} in it` : `"${path}"`;
    if (!confirm(`Move ${what} to the Bin?\n\nYou can put it back from the Bin in Finder.`)) return;
    try {
      await api("/api/file/trash", { path });
      if (activePath && (activePath === path || activePath.startsWith(path + "/"))) $("#closeViewer").click();
      toast(`moved ${path.split("/").pop()} to the Bin`);
    } catch (err) {
      toast(err.message);
    }
    loadTree();
  };
  return b;
}
$("#treeFilter").addEventListener("input", drawTree);
$("#refreshTree").onclick = loadTree;

async function openFile(path) {
  activePath = path;
  drawTree();
  $("#previewPane").hidden = true;
  $("#viewer").hidden = false;
  $("#viewerPath").textContent = path;
  const body = $("#viewerBody");
  body.innerHTML = '<div class="viewer-note">Loading…</div>';
  try {
    const f = await api(`/api/file?path=${encodeURIComponent(path)}`);
    if (f.content == null) { body.innerHTML = `<div class="viewer-note">${esc(f.note)}</div>`; return; }
    const rows = f.content.split("\n").map((l, k) => `<tr><td class="n">${k + 1}</td><td>${esc(l) || " "}</td></tr>`).join("");
    body.innerHTML = `<table>${rows}</table>`;
  } catch (err) {
    body.innerHTML = `<div class="viewer-note">${esc(err.message)}</div>`;
  }
}
function showPreview({ url, title }) {
  if (!onMac) return toast("previews only open in Tsuki Code on the Mac for now");
  $("#viewer").hidden = true;
  $("#previewPane").hidden = false;
  $("#previewTitle").textContent = title;
  $("#previewOpen").href = url;
  $("#previewFrame").src = url;
}
$("#previewReload").onclick = () => { $("#previewFrame").src = $("#previewOpen").href; };
$("#previewClose").onclick = () => { $("#previewPane").hidden = true; $("#previewFrame").src = "about:blank"; };
$("#closeViewer").onclick = () => { $("#viewer").hidden = true; activePath = null; drawTree(); };
$("#mentionFile").onclick = () => {
  if (!activePath) return;
  input.value += (input.value && !input.value.endsWith(" ") ? " " : "") + activePath + " ";
  autosize();
  input.focus();
};

function toggleSidebar() {
  const app = $("#app");
  if (matchMedia("(max-width: 760px)").matches) return app.classList.toggle("side-open");
  app.classList.toggle("no-side");
  try { localStorage.setItem("forge-side", app.classList.contains("no-side") ? "0" : "1"); } catch {}
}
try { if (localStorage.getItem("forge-side") === "1" && !matchMedia("(max-width: 760px)").matches) $("#app").classList.remove("no-side"); } catch {}

$("#themeBtn").onclick = () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("forge-theme", root.dataset.theme); } catch {}
};
$("#toggleSidebar").onclick = toggleSidebar;

// ── Toast ───────────────────────────────────────────────────────────────
let toastTimer;
// While Marc is using another app, Forge shows it here too, with a stop button.
function controlBar(apps, auto) {
  let bar = $("#controlBar");
  if (!apps) { if (bar) bar.hidden = true; return; }
  if (!bar) {
    bar = el("div", "control-bar");
    bar.id = "controlBar";
    bar.innerHTML = `<i></i><span></span><button class="btn danger">stop</button>`;
    bar.querySelector("button").onclick = () => api("/api/stop", {});
    document.body.append(bar);
  }
  bar.querySelector("span").textContent = `Marc is in charge${auto ? " on auto" : ""} · ${apps.join(", ")} · press esc to stop`;
  bar.hidden = false;
}

// The time machine: snapshots of this project, newest first.
async function openTimeMachine() {
  $("#settingsMenu").hidden = true;
  const list = $("#timeList");
  list.innerHTML = "<p class=\"conn-note\">Loading…</p>";
  if (!$("#timeModal").open) $("#timeModal").showModal();
  let snaps = [];
  try { ({ snapshots: snaps } = await api("/api/snapshots")); }
  catch (err) { list.innerHTML = `<p class="conn-note">${esc(err.message)}</p>`; return; }
  if (!snaps.length) { list.innerHTML = "<p class=\"conn-note\">No snapshots yet. One is saved the first time Marc changes something in this project.</p>"; return; }
  list.innerHTML = "";
  snaps.forEach((s, i) => {
    const row = el("div", "snap-row");
    const when = new Date(s.at);
    const day = when.toDateString() === new Date().toDateString() ? "today" : when.toLocaleDateString();
    row.innerHTML = `<div class="snap-when"><b>${esc(when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }))}</b><span>${esc(day)}</span></div><div class="snap-what">${esc(s.why === "restore" ? s.label : s.label ? `Before: ${s.label}` : "Before Marc's changes")}<span>${s.files} file${s.files === 1 ? "" : "s"}${i === 0 ? " · newest" : ""}</span></div>`;
    const b = el("button", "btn", "go back");
    b.type = "button";
    b.onclick = async () => {
      // Two clicks: the first asks, the second goes back.
      if (b.dataset.sure !== "1") {
        list.querySelectorAll("button[data-sure='1']").forEach((x) => { x.dataset.sure = ""; x.textContent = "go back"; x.classList.remove("danger"); });
        b.dataset.sure = "1";
        b.textContent = "yes, go back";
        b.classList.add("danger");
        return;
      }
      b.disabled = true;
      b.textContent = "going back…";
      try {
        await api("/api/snapshots/restore", { id: s.id });
        $("#timeModal").close();
      } catch (err) {
        toast(err.message);
        b.disabled = false;
        b.dataset.sure = "";
        b.textContent = "go back";
        b.classList.remove("danger");
      }
    };
    row.append(b);
    list.append(row);
  });
}
$("#openTime").onclick = openTimeMachine;

// What Marc remembers about you.
function drawFacts(facts) {
  const list = $("#memoryList");
  if (!facts.length) { list.innerHTML = "<p class=\"conn-note\">Nothing yet. Tell Marc something like “remember that I like orange”, or add it below.</p>"; return; }
  list.innerHTML = "";
  for (const f of facts) {
    const row = el("div", "snap-row mem-row", `<div class="snap-what">${esc(f.text)}<span>${f.from === "you" ? "added by you" : "Marc noted it"} · ${esc(new Date(f.at).toLocaleDateString())}</span></div>`);
    const b = el("button", "btn", "remove");
    b.type = "button";
    b.onclick = async () => { try { drawFacts((await api("/api/memory/remove", { id: f.id })).facts); } catch (err) { toast(err.message); } };
    row.append(b);
    list.append(row);
  }
}
$("#openMemory").onclick = async () => {
  $("#settingsMenu").hidden = true;
  try { drawFacts((await api("/api/memory")).facts); } catch (err) { $("#memoryList").innerHTML = `<p class="conn-note">${esc(err.message)}</p>`; }
  $("#memoryModal").showModal();
};
$("#memoryClose").onclick = () => $("#memoryModal").close();
$("#memoryAdd").onsubmit = async (ev) => {
  ev.preventDefault();
  const text = $("#memoryText").value.trim();
  if (!text) return;
  try { drawFacts((await api("/api/memory/add", { text })).facts); $("#memoryText").value = ""; } catch (err) { toast(err.message); }
};

// Away mode: Marc works through the whole job, and your phone hears when he's done or needs you.
$("#awayMode").onclick = async () => {
  $("#settingsMenu").hidden = true;
  try {
    const { away } = await api("/api/away", { on: !S?.away });
    toast(away ? (S?.phoneAlerts ? "Away mode is on. Marc works through the whole job and alerts your phone." : "Away mode is on. Turn on phone alerts (⋯ → phone alerts) on your phone to hear from Marc.") : "Away mode is off.");
  } catch (err) { toast(err.message); }
};
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
$("#phoneAlerts").onclick = async () => {
  $("#settingsMenu").hidden = true;
  const body = $("#alertsBody");
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone;
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const can = window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const count = S?.phoneAlerts || 0;
  body.innerHTML = `<p class="conn-note">In away mode, Tsuki Code alerts your phone when Marc is done, needs your OK, or stops. Alerts only say that, never what you asked. They travel through your phone maker's push service, encrypted.</p><p class="conn-note strong">${count ? `${count} device${count === 1 ? "" : "s"} get alerts now.` : "No devices get alerts yet."}</p>`;
  if (onMac) body.innerHTML += `<p class="conn-note">Turn this on from your phone: open your Tsuki Code link there, then ⋯ → phone alerts. This Mac shows a notice by itself.</p>`;
  else if (!can && iPhone && !standalone) body.innerHTML += `<p class="conn-note">On iPhone, alerts work when Tsuki Code is on your Home Screen: tap the Share button, then <b>Add to Home Screen</b>. Open Tsuki Code from your Home Screen, then come back here.</p>`;
  else if (!can) body.innerHTML += `<p class="conn-note">This browser can't get alerts. Use the secure (https) link, or Safari on iPhone with Tsuki Code on your Home Screen.</p>`;
  else {
    const on = el("button", "btn", "turn on alerts here");
    on.type = "button";
    on.onclick = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js");
        if ((await Notification.requestPermission()) !== "granted") return toast("Alerts weren't allowed. You can allow them in your phone's Settings.");
        const { key } = await api("/api/push/key");
        const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) }));
        const { sent } = await api("/api/push/subscribe", { subscription: sub.toJSON() });
        toast(sent ? "Alerts are on. A test alert is on its way." : "Alerts are on, but the test alert didn't arrive. Check that this phone is online.");
        $("#alertsModal").close();
      } catch (err) { toast(err.message || "Alerts couldn't be turned on."); }
    };
    body.append(on);
  }
  if (count) {
    const off = el("button", "btn", "turn off alerts on all devices");
    off.type = "button";
    off.onclick = async () => { try { await api("/api/push/off", {}); toast("Alerts are off."); $("#alertsModal").close(); } catch (err) { toast(err.message); } };
    body.append(off);
  }
  $("#alertsModal").showModal();
};
$("#alertsClose").onclick = () => $("#alertsModal").close();
$("#heyMarc").onclick = () => {
  const on = voice.setWake(!voice.wake);
  $("#heyMarc").textContent = `“Hey Marc”: ${on ? "on" : "off"}`;
  $("#settingsMenu").hidden = true;
  toast(on ? "“Hey Marc” is on. Tsuki Code listens on this Mac for his name. Only what starts with “Hey Marc” is used." : "“Hey Marc” is off.");
};
$("#timeClose").onclick = () => $("#timeModal").close();

// ── Jobs ────────────────────────────────────────────────────────────────
const whenText = (j) => j.when.type === "daily" ? `every day at ${j.when.time}` : j.when.type === "at" ? new Date(j.when.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "as soon as Marc is free";
function drawJobs({ jobs, running }) {
  const list = $("#jobList");
  if (!jobs.length) { list.innerHTML = '<p class="conn-note">No jobs yet.</p>'; return; }
  list.innerHTML = "";
  for (const j of jobs.slice().reverse()) {
    const last = j.runs?.[0];
    const status = running === j.id ? "working on it now" : j.status === "waiting" ? (j.note || (j.next ? `next: ${new Date(j.next).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "waiting")) : j.status;
    const row = el("div", "job");
    row.innerHTML = `<div class="job-title">${esc(j.title)}</div><div class="job-meta">${esc(whenText(j))} · ${esc(status)}${last ? ` · last run ${esc(new Date(last.at).toLocaleString([], { dateStyle: "short", timeStyle: "short" }))}: ${last.stopped ? "stopped" : last.ok ? "finished" : "problem"}${last.checked ? `, ${last.checked.passed} of ${last.checked.of} checks right` : ""}${last.takeover ? ", Claude took over" : ""}${last.cost ? `, ${last.cost.toFixed(2)}` : ""}` : ""}</div>`;
    if (last?.reply || last?.steps?.length || last?.error) {
      const more = el("details", "job-more");
      more.innerHTML = `<summary>what happened</summary>${last.error ? `<p class="setup-err">${esc(last.error)}</p>` : ""}${last.reply ? `<p class="job-reply">${esc(last.reply)}</p>` : ""}${(last.steps || []).filter((s) => s.shot).map((s) => `<figure><img loading="lazy" alt="step ${s.step}" src="/api/control/shot?id=${encodeURIComponent(s.shot)}&t=${encodeURIComponent(token || "")}"><figcaption>step ${s.step} of ${s.of}${s.title ? `: ${esc(s.title)}` : ""}</figcaption></figure>`).join("")}`;
      row.append(more);
    }
    const actions = el("div", "job-actions");
    const btn = (label, path, cls = "btn") => { const b = el("button", cls, label); b.type = "button"; b.onclick = async () => { try { drawJobs({ ...(await api(path, { id: j.id })), running: S?.job?.id || null }); } catch (err) { toast(err.message); } }; actions.append(b); };
    if (running === j.id) btn("stop", "/api/jobs/stop", "btn danger");
    else { btn("run now", "/api/jobs/run"); btn("remove", "/api/jobs/remove", "btn danger"); }
    row.append(actions);
    list.append(row);
  }
}
async function loadJobs() {
  try { drawJobs(await api("/api/jobs")); } catch (err) { $("#jobList").innerHTML = `<p class="conn-note">${esc(err.message)}</p>`; }
}
$("#openJobs").onclick = () => { $("#settingsMenu").hidden = true; loadJobs(); $("#jobsModal").showModal(); };
$("#jobsClose").onclick = () => $("#jobsModal").close();
$("#jobWhen").onchange = () => { $("#jobAt").hidden = $("#jobWhen").value !== "at"; $("#jobTime").hidden = $("#jobWhen").value !== "daily"; };
$("#jobAdd").onsubmit = async (ev) => {
  ev.preventDefault();
  const type = $("#jobWhen").value;
  const when = type === "at" ? { type, at: $("#jobAt").value ? new Date($("#jobAt").value).toISOString() : "" } : type === "daily" ? { type, time: $("#jobTime").value } : { type };
  try {
    const allow = [...($("#allowWeb").checked ? ["web"] : []), ...($("#allowFiles").checked ? ["write", "files", "media", "preview"] : []), ...($("#allowServices").checked ? ["services"] : []), ...($("#allowBash").checked ? ["bash"] : [])];
    const { jobs } = await api("/api/jobs/add", { text: $("#jobText").value, when, allow });
    $("#jobText").value = "";
    drawJobs({ jobs, running: S?.job?.id || null });
    toast(type === "now" ? "Added. Marc starts it as soon as he's free." : "Added to the list.");
  } catch (err) { toast(err.message); }
};
$("#awayWork").onchange = async (ev) => {
  if (ev.target.checked && !confirm("Work while I'm away keeps this Mac's screen awake while jobs wait, so it stays unlocked. Anyone who can reach the Mac could use it and see your files and accounts. Only do this if the Mac is somewhere safe. Turn it on?")) { ev.target.checked = false; return; }
  if (await settings({ workWhileAway: ev.target.checked })) toast(ev.target.checked ? "On. The screen stays awake while jobs wait, then sleeps when they're done." : "Off. Jobs that need apps wait until you unlock the Mac.");
};

$("#openActivity").onclick = async () => {
  $("#settingsMenu").hidden = true;
  const { activity } = await api("/api/control/activity").catch(() => ({ activity: [] }));
  $("#activityList").innerHTML = activity.length ? activity.slice().reverse().map((x) => `<div class="activity-row"><span>${esc(new Date(x.at).toLocaleString())}</span><span>${esc(x.app || "")}</span><span>${esc(x.action)} ${esc(x.detail || "")}</span></div>`).join("") : "<p class=\"conn-note\">Marc hasn't used your computer yet.</p>";
  $("#activityModal").showModal();
};
$("#activityClose").onclick = () => $("#activityModal").close();

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

// ── Connect ─────────────────────────────────────────────────────────────
function connect() {
  const conn = $("#connState");
  if (!token) {
    conn.className = "conn down";
    conn.textContent = "no token";
    notice("error", "This page needs its access link.", "Open the link printed in the terminal where you ran “forge web”.");
    return;
  }
  const es = new EventSource(`/api/events?t=${encodeURIComponent(token)}`);
  es.onopen = () => { conn.className = "conn up"; conn.textContent = "connected"; };
  es.onerror = () => { conn.className = "conn down"; conn.textContent = "reconnecting…"; };
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === "state" || e.type === "hello") { handle(e); return; }
    if (e.type === "job" && $("#jobsModal").open) loadJobs();
    if (e.type === "busy") { busy = true; drawBusy(); }
    if (e.type === "idle") { busy = false; drawBusy(); }
    handle(e);
  };
}

const style = document.createElement("style");
style.textContent = "body.hide-thinking .thinking{display:none}";
document.head.append(style);
showEmpty();
connect();
input.focus();
