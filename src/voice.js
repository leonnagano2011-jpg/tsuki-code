// Listening and speaking for voice conversations. The voice models stay loaded in
// one small program that has no internet access, opens no ports, and only takes
// requests from Forge. Recordings are deleted as soon as they've been turned into text.
import fs from "node:fs/promises";
import nodePath from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { MediaError, beforeHeavy, heavyBusy, jobEnv, mediaPath, mediaReady, sandboxRules } from "./media.js";

export const MAX_RECORDING = 60 * 16000 * 2; // 60 seconds of 16-bit sound at 16 kHz
export const MAX_SAY = 400;
const IDLE_MS = Number(process.env.FORGE_VOICE_IDLE_MS) || 5 * 60_000;
const START_MS = 90_000;
const ASK_MS = 60_000;

export const voiceReady = () => mediaReady("voice");
export const languageOf = (text) => (/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text) ? "Japanese" : "English");

let helper = null; // { child, job, ready, waiting, nextId, idle }

export async function startVoice(japanese = false) {
  if (!voiceReady()) throw new MediaError("The voice models aren't installed on this Mac.");
  if (heavyBusy()) throw new MediaError("A picture, video or voice is being made. Voice will work again when it's finished.");
  helper ??= launch();
  const mine = helper;
  await mine.ready;
  rest(mine);
  if (japanese && !mine.closed) ask(mine, { op: "prepare", lang: "Japanese" }).catch(() => {});
}

function launch() {
  const h = { child: null, job: null, waiting: new Map(), nextId: 1, idle: null, closed: false };
  h.ready = (async () => {
    h.job = await fs.mkdtemp(nodePath.join(os.tmpdir(), "forge-voice-"));
    const rules = await sandboxRules(h.job);
    if (h.closed) throw new MediaError("Voice was turned off.");
    await new Promise((resolve, reject) => {
      const child = (h.child = spawn("/usr/bin/sandbox-exec", ["-p", rules, mediaPath("voice-env/bin/python"), "-P", mediaPath("voice.py"), "serve"], { cwd: h.job, env: jobEnv(h.job), detached: true, stdio: ["pipe", "pipe", "pipe"] }));
      const timer = setTimeout(() => { reject(new MediaError("The voice models took too long to start.")); close(h); }, START_MS);
      let buf = "";
      let log = "";
      child.stdin.on("error", () => {});
      child.stderr.on("data", (d) => { log = (log + d).slice(-2000); });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.ready) { clearTimeout(timer); resolve(); }
          const waiter = h.waiting.get(msg.id);
          if (waiter) waiter(msg);
        }
      });
      const ended = (why) => {
        clearTimeout(timer);
        reject(new MediaError(`The voice models couldn't start. ${why}`.trim()));
        close(h);
      };
      child.on("error", (err) => ended(err.message));
      child.on("close", () => ended(log.trim().split("\n").at(-1)?.slice(0, 200) || ""));
    });
  })();
  h.ready.catch(() => close(h));
  return h;
}

function rest(h) {
  clearTimeout(h.idle);
  if (h.closed) return;
  h.idle = setTimeout(() => close(h), IDLE_MS);
  h.idle.unref?.();
}

function close(h) {
  if (helper === h) helper = null;
  if (h.closed) return;
  h.closed = true;
  clearTimeout(h.idle);
  if (h.child?.pid) {
    try { process.kill(-h.child.pid, "SIGKILL"); } catch {}
  }
  for (const waiter of [...h.waiting.values()]) waiter({ error: "Voice was turned off." });
  // Wait for the folder to exist first, even if voice was turned off while starting.
  h.ready.catch(() => {}).finally(() => h.job && fs.rm(h.job, { recursive: true, force: true }).catch(() => {}));
}

export function stopVoice() {
  if (helper) close(helper);
}
beforeHeavy.add(stopVoice);

function ask(h, request) {
  return new Promise((resolve, reject) => {
    const id = h.nextId++;
    const timer = setTimeout(() => {
      h.waiting.delete(id);
      reject(new MediaError("Voice stopped responding, so Tsuki Code turned it off."));
      close(h);
    }, ASK_MS);
    h.waiting.set(id, (msg) => {
      clearTimeout(timer);
      h.waiting.delete(id);
      if (msg.error) reject(new MediaError(`Voice didn't work. ${msg.error}`));
      else resolve(msg);
    });
    rest(h);
    if (h.closed) return h.waiting.get(id)({ error: "Voice was turned off." });
    h.child.stdin.write(JSON.stringify({ ...request, id }) + "\n");
  });
}

async function ready() {
  await startVoice();
  if (!helper) throw new MediaError("Voice was turned off.");
  return helper;
}

/** Turn a recording (16-bit mono sound at 16 kHz) into text. */
export async function listen(pcm) {
  if (!Buffer.isBuffer(pcm) || pcm.length % 2 || pcm.length < 3200 || pcm.length > MAX_RECORDING) throw new MediaError("That recording is too short, too long or damaged.");
  const h = await ready();
  const name = `heard-${crypto.randomUUID()}.pcm`;
  const file = nodePath.join(h.job, name);
  try {
    await fs.writeFile(file, pcm, { mode: 0o600, flag: "wx" });
    const { text, language } = await ask(h, { op: "listen", file: name });
    const words = String(text || "").trim().slice(0, 4000);
    // Load the Japanese voice while the chat model is still thinking.
    if (words && languageOf(words) === "Japanese" && !h.closed) ask(h, { op: "prepare", lang: "Japanese" }).catch(() => {});
    return { text: /[\p{L}\p{N}]/u.test(words) ? words : "", language: Array.isArray(language) ? language[0] || null : language || null };
  } finally {
    await fs.rm(file, { force: true });
  }
}

/** Say one or two sentences. Returns a .wav file's contents. */
export async function say(text) {
  const words = String(text || "").trim();
  if (!words || words.length > MAX_SAY || words.includes("\0") || !/[\p{L}\p{N}]/u.test(words)) throw new MediaError("There are no words to say, or there are too many.");
  const h = await ready();
  const name = `say-${crypto.randomUUID()}.wav`;
  const file = nodePath.join(h.job, name);
  try {
    await ask(h, { op: "say", text: words, lang: languageOf(words), file: name });
    return await fs.readFile(file);
  } finally {
    await fs.rm(file, { force: true });
  }
}
