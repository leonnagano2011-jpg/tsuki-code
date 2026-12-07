// Opens a page Buddy made in a hidden, throwaway browser, scrolls through it at
// desktop and phone sizes, and returns screenshots plus problems it can measure.
// The page has no saved data or permissions, and can't reach other sites
// (except Google Fonts), other apps on this Mac, or Forge itself.
import { BrowserWindow, session as electronSession } from "electron";
import crypto from "node:crypto";

const FONTS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];
const VIEWS = [
  { name: "desktop", width: 1440, height: 900, shots: [0, 0.33, 0.66, 1], out: 1000 },
  { name: "phone", width: 390, height: 844, shots: [0, 0.5, 1], out: 390 },
];
const LIMIT_MS = 60_000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (s, n = 200) => String(s).replace(/\s+/g, " ").slice(0, n);

// Runs inside the page after it has been scrolled from top to bottom.
function audit() {
  const found = [];
  const add = (severity, problem, fix) => found.push({ severity, problem, fix });
  const name = (el) => `<${el.tagName.toLowerCase()}${el.id ? ` id="${el.id}"` : ""}${typeof el.className === "string" && el.className ? ` class="${el.className.slice(0, 40)}"` : ""}>`;
  const boxOf = (el) => el.getBoundingClientRect();
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 2) {
    const who = [...document.body.querySelectorAll("*")].filter((el) => boxOf(el).right > innerWidth + 2).slice(0, 3).map(name);
    add("high", `The page scrolls sideways by ${wide}px${who.length ? ` (check ${who.join(", ")})` : ""}.`, "Keep everything within the screen width; use overflow-x: clip on body for animated parts.");
  }
  const images = [...document.images];
  const broken = images.filter((i) => i.currentSrc || i.getAttribute("src") ? i.complete && !i.naturalWidth : true);
  if (broken.length) add("high", `${broken.length} image(s) don't load: ${broken.slice(0, 4).map((i) => i.getAttribute("src") || "(no address)").join(", ")}.`, "Use files that exist in the project. Get real photos with find_photos and save_photo.");
  const stretched = images.filter((i) => {
    const b = boxOf(i);
    return i.naturalWidth && b.width > 80 && b.height > 80 && getComputedStyle(i).objectFit === "fill" && Math.abs(Math.log(b.width / b.height / (i.naturalWidth / i.naturalHeight))) > 0.08 && !i.closest("svg");
  });
  if (stretched.length) add("medium", `${stretched.length} image(s) look stretched: ${stretched.slice(0, 3).map((i) => i.getAttribute("src")).join(", ")}.`, "Add object-fit: cover, or set height: auto.");
  const noAlt = images.filter((i) => !i.hasAttribute("alt")).length;
  if (noAlt) add("medium", `${noAlt} image(s) have no alt text.`, 'Describe each photo in alt (use alt="" only for decoration).');

  const hidden = [...document.querySelectorAll("h1,h2,h3,p,li,a,button,figure,img")].filter((el) => {
    const b = boxOf(el);
    if (b.width < 2 || b.height < 2 || (el.tagName !== "IMG" && !el.textContent.trim()) || el.closest('[aria-hidden="true"], [data-scene], [hidden]')) return false;
    let o = 1;
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.visibility === "hidden" || n.closest("dialog:not([open])")) return false; // probably a closed menu
      o *= Number(s.opacity);
    }
    return o < 0.05;
  });
  if (hidden.length) add("high", `${hidden.length} item(s) stay invisible after scrolling to them, such as ${name(hidden[0])} "${hidden[0].textContent.trim().slice(0, 40)}".`, "Fix the animation so everything ends up visible. Remove custom opacity rules and use data-reveal.");
  if (document.querySelector("[data-reveal],[data-split],[data-parallax],[data-scene]") && !matchMedia("(prefers-reduced-motion: reduce)").matches && !document.documentElement.classList.contains("fm-on")) {
    add("high", "The scroll effects aren't running.", 'Call add_page_kit, then add <link rel="stylesheet" href="forge-motion.css"> and <script src="forge-motion.js" defer></script>.');
  }
  for (const scene of document.querySelectorAll("[data-scene]")) {
    for (let p = scene.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (p !== document.body && /hidden|auto|scroll/.test(s.overflowX + s.overflowY)) { add("medium", `The pinned scene can't stick because ${name(p)} has overflow set.`, "Use overflow: clip there instead."); break; }
    }
  }

  const texts = [...document.querySelectorAll("p,li,a,span,small,button,figcaption")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) && boxOf(el).width > 1);
  const tiny = texts.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 11.5).length;
  if (tiny > 2) add("medium", `${tiny} pieces of text are smaller than 12px.`, "Use at least 12px, and 16px or more for body text.");
  if (/lorem ipsum/i.test(document.body.innerText)) add("high", "The page still has placeholder text (lorem ipsum).", "Write real text about the subject.");
  const emoji = texts.filter((el) => /^\p{Extended_Pictographic}️?$/u.test(el.textContent.trim())).length;
  if (emoji) add("medium", `${emoji} emoji used as icons or pictures.`, "Use real photos or plain type instead.");
  const dead = [...document.querySelectorAll("a")].filter((a) => {
    const h = a.getAttribute("href");
    if (h === null || h === "" || h === "#") return true;
    return h.startsWith("#") && h !== "#top" && !document.getElementById(decodeURIComponent(h.slice(1)));
  });
  if (dead.length) add("medium", `${dead.length} link(s) go nowhere, such as "${dead[0].textContent.trim().slice(0, 40)}".`, "Point them to a real section or page, or remove them.");
  const h1 = document.querySelectorAll("h1").length;
  if (h1 !== 1) add("low", `The page has ${h1} main headings (h1) instead of 1.`, "");
  if (!document.querySelector('meta[name="viewport"]')) add("high", "The page isn't set up for phones.", '<meta name="viewport" content="width=device-width, initial-scale=1">');
  if (!document.title.trim() || !document.documentElement.lang) add("low", "The page needs a title and a language (lang).", "");
  return found;
}

async function view(url, v, problems, shots, stop) {
  const origin = new URL(url).origin;
  const ses = electronSession.fromPartition(`forge-check-${crypto.randomUUID()}`); // in memory only
  ses.setPermissionRequestHandler((_w, _p, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  const outside = new Set();
  const missing = new Set();
  ses.webRequest.onBeforeRequest((d, done) => {
    let ok = false;
    try {
      const u = new URL(d.url);
      ok = u.origin === origin || ["data:", "blob:"].includes(u.protocol) || (u.protocol === "ws:" && u.host === new URL(url).host) || FONTS.includes(u.origin);
      if (!ok) outside.add(`${u.protocol}//${u.host}`);
    } catch {}
    done({ cancel: !ok });
  });
  ses.webRequest.onCompleted((d) => { if (d.statusCode >= 400 && !d.url.endsWith("/favicon.ico")) missing.add(new URL(d.url).pathname.split("/").slice(2).join("/") || d.url); });

  const win = new BrowserWindow({
    show: false, frame: false, useContentSize: true, width: v.width, height: v.height,
    webPreferences: { session: ses, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  stop.addEventListener("abort", close, { once: true });
  try {
    const page = win.webContents;
    const errors = new Set();
    page.setAudioMuted(true);
    page.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (e) => e.preventDefault());
    page.on("console-message", (e) => { if (e.level === "error" && !/Failed to load resource|ERR_BLOCKED_BY_CLIENT/.test(e.message)) errors.add(short(e.message)); });
    await page.loadURL(url);
    await Promise.race([page.executeJavaScript("document.fonts.ready.then(() => true)"), pause(4000)]);
    await pause(1200);
    const run = (code) => page.executeJavaScript(code);
    const height = () => run("Math.max(0, document.documentElement.scrollHeight - innerHeight)");
    const go = (y) => run(`window.scrollTo({ top: ${Math.round(y)}, behavior: "instant" })`);
    let end = Number(await height()) || 0;
    const step = Math.max(v.height * 0.6, end / 30);
    for (let y = 0; y <= end + step; y += step) { await go(y); await pause(140); }
    await pause(1500);
    const found = await run(`(${audit.toString()})()`);
    for (const p of Array.isArray(found) ? found.slice(0, 20) : []) {
      problems.push({ severity: ["high", "medium", "low"].includes(p.severity) ? p.severity : "medium", problem: short(p.problem, 300), fix: short(p.fix, 300), view: v.name });
    }
    for (const m of [...errors].slice(0, 3)) problems.push({ severity: "high", problem: `The page has a script error: ${m}`, fix: "Fix the script.", view: v.name });
    if (missing.size) problems.push({ severity: "high", problem: `Missing files: ${[...missing].slice(0, 5).map((m) => short(m, 80)).join(", ")}.`, fix: "Create them or fix their paths (use relative paths).", view: v.name });
    if (outside.size) problems.push({ severity: "medium", problem: `The page loads things from other sites: ${[...outside].slice(0, 4).join(", ")}.`, fix: "Save photos with save_photo and keep scripts in the project. Only Google Fonts may come from another site.", view: v.name });
    end = Number(await height()) || 0;
    for (const at of v.shots) {
      await go(end * at);
      await pause(900);
      const image = await page.capturePage();
      if (image.isEmpty()) continue;
      shots.push({ label: `${v.name}, ${at === 0 ? "top" : at === 1 ? "bottom" : `${Math.round(at * 100)}% down`}`, jpeg: image.resize({ width: v.out, quality: "good" }).toJPEG(78).toString("base64") });
    }
  } finally {
    stop.removeEventListener("abort", close);
    close();
    ses.webRequest.onBeforeRequest(null);
    ses.webRequest.onCompleted(null);
    await ses.clearStorageData().catch(() => {});
  }
}

export async function capturePage(url, signal) {
  const limit = AbortSignal.timeout(LIMIT_MS);
  const stop = AbortSignal.any([limit, ...(signal ? [signal] : [])]);
  const ended = new Promise((_, reject) => stop.addEventListener("abort", () => reject(new Error(limit.aborted ? "the page took too long to check" : "stopped")), { once: true }));
  ended.catch(() => {});
  const parts = VIEWS.map(() => ({ problems: [], shots: [] })); // both sizes at once, kept in order
  const work = Promise.all(VIEWS.map((v, i) => view(url, v, parts[i].problems, parts[i].shots, stop)));
  work.catch(() => {});
  await Promise.race([work, ended]);
  const problems = parts.flatMap((p) => p.problems);
  const shots = parts.flatMap((p) => p.shots);
  // The same problem at both sizes is reported once.
  const merged = new Map();
  for (const p of problems) {
    const same = merged.get(p.problem);
    if (same) same.view = "desktop and phone";
    else merged.set(p.problem, { ...p });
  }
  return { problems: [...merged.values()], shots };
}
