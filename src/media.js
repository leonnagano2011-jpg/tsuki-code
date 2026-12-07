// Makes pictures, short videos and voices with the models in ~/Forge-media (not part of
// Forge itself). Each job runs with no internet access, can only save inside its
// own temporary folder, and runs alone with chat models unloaded, because these
// models need most of the Mac's memory.
import fs from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import nodePath from "node:path";
import os from "node:os";
import { spawn, execFileSync } from "node:child_process";
import { ollamaUrl } from "./open-models.js";

export class MediaError extends Error {}

const home = () => process.env.FORGE_MEDIA_DIR || nodePath.join(os.homedir(), "Forge-media");
const at = (...p) => nodePath.join(home(), ...p);
export const mediaPath = at;
const LIMIT_MS = 40 * 60_000;

const NEEDS = {
  create: ["images-env/bin/mflux-generate-z-image-turbo", "models/z-image-turbo-q8"],
  edit: ["images-env/bin/mflux-generate-flux2-edit", "models/flux2-klein-4b-q8"],
  voice: ["voice-env/bin/python", "voice.py", "voices/james-en.wav", "voices/james-ja.wav", "models/ming3-tts-0.5b/model.safetensors", "models/zonos3-mini/model.safetensors", "models/qwen3-tts-1.7b/model.safetensors", "models/qwen3-asr-0.6b/model.safetensors"],
  video: ["video-env/bin/python", "video.py", "FastVideo", "models/fastmetal-5b", "models/taew2_2/taew2_2.safetensors"],
};
// The video program's own copy of ffmpeg, which joins clips and adds voices.
function ffmpeg() {
  try {
    const lib = at("video-env/lib");
    for (const py of readdirSync(lib)) {
      const dir = nodePath.join(lib, py, "site-packages/imageio_ffmpeg/binaries");
      const name = existsSync(dir) && readdirSync(dir).find((f) => f.startsWith("ffmpeg-macos-"));
      if (name) return nodePath.join(dir, name);
    }
  } catch {}
  return null;
}
export const mediaReady = (kind) => kind === "outline" ? ["outline.py", "video-env/bin/python", "models/sam2.1-small/model.safetensors"].every((p) => existsSync(at(p))) : kind === "part" ? mediaReady("edit") && existsSync(at("region.py")) && existsSync(at("images-env/bin/python")) : kind === "join" || kind === "audio" || kind === "mux" ? !!ffmpeg() : process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec") && NEEDS[kind].every((p) => existsSync(at(p)));

export const SHAPES = { square: [1024, 1024], wide: [1280, 720], tall: [720, 1280] };

// Only voices that came with the models: Forge never copies a real person's voice.
export const VOICES = {
  james: { about: "Marc's voice, a warm and natural man", languages: ["English", "Japanese"] },
  wyatt: { about: "American man", languages: ["English", "Japanese"] },
  savannah: { about: "American woman", languages: ["English"] },
  imogen: { about: "British woman", languages: ["English"] },
  rupert: { about: "British man", languages: ["English"] },
  ryan: { about: "lively man", languages: ["English"], style: true },
  aiden: { about: "American man", languages: ["English", "Japanese"], style: true },
  ono_anna: { about: "Japanese woman", languages: ["Japanese"], style: true },
};
export const DEFAULT_VOICE = { English: "james", Japanese: "james" };
export const MAX_FASTER = 1.15; // any faster sounds rushed
const LEAD = 0.15; // a short pause before the voice starts

// How much faster a voice must be to fit a video, or null if that's too much.
export function voiceSpeed(voice, video) {
  const speed = Math.max(1, voice / Math.max(0.1, video - LEAD));
  return speed <= MAX_FASTER ? speed : null;
}

// The video model was trained on 5-second clips, so those also look best.
export const FRAMES = { 2: 49, 5: 121 };

// The closest size these models accept, about one million pixels, same shape.
export function sizeLike(w, h) {
  const scale = Math.sqrt((1024 * 1024) / (w * h));
  const fit = (n) => Math.min(1536, Math.max(512, Math.round((n * scale) / 16) * 16));
  return [fit(w), fit(h)];
}

// Values use --name=value, so a description can never be read as another option.
export function mediaCommand(kind, { prompt, size, seed, input, inputs, seconds = 5, output, text, voice, language, style, sound, speed, length }) {
  if (kind === "voice") return [at("voice-env/bin/python"), ["-P", at("voice.py"), "speak", `--text=${text}`, `--voice=${voice}`, `--lang=${language}`, ...(style ? [`--style=${style}`] : []), `--output=${output}`]];
  const quiet = ["-nostdin", "-hide_banner", "-loglevel", "error"];
  const spoken = ["-protocol_whitelist", "file", "-f", "wav", "-i", sound];
  if (kind === "audio") return [ffmpeg(), [...quiet, ...spoken, "-ar", "48000", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output]];
  if (kind === "mux") {
    // The picture is copied exactly. Silence fills any time after the voice.
    const mix = `[1:a:0]atempo=${speed.toFixed(4)},aresample=48000,adelay=${LEAD * 1000}:all=1,apad[a]`;
    return [ffmpeg(), [...quiet, "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-i", input, ...spoken, "-filter_complex", mix, "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", length.toFixed(3), "-movflags", "+faststart", output]];
  }
  const [width, height] = size;
  if (kind === "join") {
    // Each clip can only be read as a plain video, never as a list of other files.
    const clips = inputs.flatMap((f) => ["-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-i", f]);
    const fit = inputs.map((_, n) => `[${n}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:-1:-1,setsar=1,fps=24[v${n}]`).join(";");
    const all = inputs.map((_, n) => `[v${n}]`).join("");
    return [ffmpeg(), ["-nostdin", "-hide_banner", "-loglevel", "error", ...clips, "-filter_complex", `${fit};${all}concat=n=${inputs.length}:v=1:a=0[out]`, "-map", "[out]", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", output]];
  }
  const common = [`--prompt=${prompt}`, `--seed=${seed}`, `--width=${width}`, `--height=${height}`];
  if (kind === "video") return [at("video-env/bin/python"), ["-P", at("video.py"), ...common, `--num-frames=${FRAMES[seconds]}`, "--fps=24", `--output-path=${output}`]];
  const image = [...common, "--low-ram", "--no-exif", `--output=${output}`];
  if (kind === "edit") return [at(NEEDS.edit[0]), ["--model", at("models/flux2-klein-4b-q8"), "--base-model", "flux2-klein-4b", "--steps", "4", "--image-paths", input, ...image]];
  return [at(NEEDS.create[0]), ["--model", at("models/z-image-turbo-q8"), "--base-model", "z-image-turbo", "--steps", "9", ...image]];
}

const quoted = (p) => JSON.stringify(p);
export async function sandboxRules(job) {
  const cache = execFileSync("/usr/bin/getconf", ["DARWIN_USER_CACHE_DIR"], { encoding: "utf8" }).trim();
  // Graphics software keeps its compiled code in the cache folder.
  const folders = [await fs.realpath(job), await fs.realpath(cache)];
  return `(version 1)\n(allow default)\n(deny network*)\n(deny file-write*)\n(allow file-write* ${folders.map((f) => `(subpath ${quoted(f)})`).join(" ")} (subpath "/dev"))`;
}

// Chat models and the picture and video models don't fit in memory together.
// Voices are small, so they only need the biggest chat models unloaded.
async function unloadChatModels(signal, allowed = 0) {
  const loaded = async () => {
    const res = await fetch(`${ollamaUrl()}/api/ps`, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    return (await res.json()).models || [];
  };
  let models;
  try {
    models = await loaded();
  } catch (err) {
    if (signal.aborted) throw err;
    return; // Ollama isn't running, so nothing is loaded
  }
  if (allowed && models.every((m) => m.size > 0) && models.reduce((n, m) => n + m.size, 0) <= allowed) return;
  for (const m of models) {
    await fetch(`${ollamaUrl()}/api/generate`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: m.name || m.model, keep_alive: 0 }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    }).catch((err) => { if (signal.aborted) throw err; });
  }
  for (let n = 0; n < 40; n++) {
    if (!(await loaded().catch(() => ["unknown"])).length) return;
    if (signal.aborted) throw signal.reason;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new MediaError("A chat model is still using the Mac's memory. Wait for it to finish, then try again.");
}

const LIGHT = { join: "Joining the clips", audio: "Saving the sound", mux: "Adding the voice" };
let busy = false;
let heavy = false;
export const heavyBusy = () => heavy;
export const beforeHeavy = new Set(); // things to turn off first, to free memory

/** Make one file. Returns its path inside `job`, a temporary folder the caller deletes. */
export async function makeMedia(kind, options, { job, signal, progress = () => {} }) {
  if (!mediaReady(kind)) throw new MediaError("The models for this aren't installed on this Mac.");
  if (busy) throw new MediaError("Another picture, video or voice is already being made. Wait for it to finish.");
  busy = true;
  try {
    if (!LIGHT[kind]) {
      heavy = true;
      for (const turnOff of beforeHeavy) turnOff();
      progress("Making room in memory");
      await unloadChatModels(signal, kind === "voice" ? 11e9 : 0);
    }
    if (signal.aborted) throw signal.reason;
    const output = nodePath.join(job, `out.${{ video: "mp4", join: "mp4", mux: "mp4", voice: "wav", audio: "m4a" }[kind] || "png"}`);
    const [cmd, args] = mediaCommand(kind, { ...options, output });
    progress(LIGHT[kind] || (kind === "voice" ? "Making the voice and checking its words" : "Loading the model"));
    const { code, log, timedOut } = await run(cmd, args, { job, rules: await sandboxRules(job), signal, progress });
    if (signal.aborted) throw signal.reason;
    if (timedOut) throw new MediaError("This took too long, so Tsuki Code stopped it.");
    const made = await fs.stat(output).catch(() => null);
    if (code !== 0 || !made?.size) throw new MediaError(`It couldn't be made. ${log.trim().split("\n").at(-1)?.slice(0, 300) || ""}`.trim());
    return output;
  } finally {
    busy = heavy = false;
  }
}

/** One step of editing part of a picture (see region.py). Returns what it reports. */
export async function regionStep(args, { job, signal }) {
  const { code, log, timedOut } = await run(at("images-env/bin/python"), ["-I", at("region.py"), ...args.map(String)], { job, rules: await sandboxRules(job), signal, progress() {} });
  if (signal.aborted) throw signal.reason;
  const last = log.trim().split("\n").at(-1) || "";
  if (code !== 0 || timedOut) throw new MediaError(`That picture couldn't be edited. ${last.slice(0, 200)}`.trim());
  try { return JSON.parse(last); } catch { return {}; }
}

/** Traces the edited thing's exact outline (see outline.py). Returns null if it can't, so the box is used instead. */
export async function outlineStep(args, { job, signal }) {
  if (!mediaReady("outline")) return null;
  const { code, log, timedOut } = await run(at("video-env/bin/python"), ["-I", at("outline.py"), ...args.map(String)], { job, rules: await sandboxRules(job), signal, progress() {} });
  if (signal.aborted) throw signal.reason;
  if (code !== 0 || timedOut) return null;
  try { return JSON.parse(log.trim().split("\n").at(-1)); } catch { return null; }
}

/** How long a video is, in seconds. */
export async function videoLength(file, { job, signal }) {
  const { log } = await run(ffmpeg(), ["-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-i", file], { job, rules: await sandboxRules(job), signal, progress() {} });
  if (signal.aborted) throw signal.reason;
  const t = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(log);
  if (!t || !/Stream #0.*Video:/.test(log)) throw new MediaError("That file couldn't be opened as a video.");
  return Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
}

// A short list of settings: no API keys or anything else from Forge.
export const jobEnv = (job) => ({
  HOME: os.homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8", TMPDIR: job + nodePath.sep,
  HF_HOME: nodePath.join(job, "hf"), MFLUX_CACHE_DIR: nodePath.join(job, "mflux"), MPLCONFIGDIR: nodePath.join(job, "mpl"),
  HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1",
});

function run(cmd, args, { job, rules, signal, progress }) {
  return new Promise((resolve) => {
    const env = jobEnv(job);
    const child = spawn("/usr/bin/sandbox-exec", ["-p", rules, cmd, ...args], { cwd: job, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    let timedOut = false;
    // It only writes to its own temporary folder, so it's safe to stop at once.
    const stop = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
    const timer = setTimeout(() => { timedOut = true; stop(); }, LIMIT_MS);
    const read = (d) => {
      log = (log + d).slice(-8000);
      const step = [...String(d).matchAll(/(\d{1,3})%\|/g)].at(-1);
      if (step) progress(`${Math.min(100, Number(step[1]))}% of the current stage`);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const finish = (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve({ code, log, timedOut });
    };
    child.on("close", finish);
    child.on("error", (err) => { log = err.message; finish(127); });
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}
