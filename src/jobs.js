// Jobs: work the owner gives Marc for later or on a schedule. They run one at a time, when
// Marc isn't busy, each in a fresh conversation of its own. The list is kept on this Mac.
import fs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

export const MAX_JOBS = 50;
const dataDir = () => (process.env.FORGE_ENV_PATH ? nodePath.dirname(process.env.FORGE_ENV_PATH) : nodePath.join(os.homedir(), ".forge"));
const FILE = () => process.env.FORGE_JOBS_FILE || nodePath.join(dataDir(), "jobs.json");

export class JobError extends Error {}

export function readJobs() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE(), "utf8"));
    return Array.isArray(list) ? list.filter((j) => j && typeof j.id === "string" && typeof j.text === "string") : [];
  } catch {
    return [];
  }
}
export function saveJobs(list) {
  fs.mkdirSync(nodePath.dirname(FILE()), { recursive: true, mode: 0o700 });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}
// Changes one job in the saved list, by id.
export function updateJob(id, change) {
  const list = readJobs();
  const j = list.find((x) => x.id === id);
  if (!j) return null;
  change(j);
  saveJobs(list);
  return j;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
// When a job should next run: "now" (as soon as Marc is free), "at" a date and time, or
// "daily" at a time. Times are this Mac's local time.
export function nextRunAt(when, after = Date.now()) {
  if (when.type === "now") return after;
  if (when.type === "at") return Date.parse(when.at);
  const [, h, m] = TIME.exec(when.time);
  const d = new Date(after);
  d.setHours(Number(h), Number(m), 0, 0);
  if (d.getTime() <= after) d.setDate(d.getDate() + 1);
  return d.getTime();
}

// What a job may do without asking (computer control's plan is always allowed): the web,
// changing files in the project (the time machine keeps a snapshot), organising files, making
// pictures, showing previews, and reading from connected services (anything that changes something
// there still asks). Commands are off unless the owner ticks them.
export const JOB_ALLOWS = ["web", "write", "files", "media", "preview", "services", "bash"];
export const JOB_DEFAULT_ALLOWS = ["web", "write", "files", "media", "preview", "services"];

export function newJob({ text, when, from, allow }) {
  const words = String(text || "").replace(/\s+/g, " ").trim();
  if (words.length < 3) throw new JobError("Say what Marc should do.");
  if (words.length > 4000) throw new JobError("Keep a job under 4000 characters.");
  const type = when?.type;
  if (!["now", "at", "daily"].includes(type)) throw new JobError("Choose when: now, at a time, or every day.");
  if (type === "daily" && !TIME.test(String(when.time || ""))) throw new JobError("Choose a time for every day.");
  if (type === "at" && !(Date.parse(when.at) > Date.now() - 60_000)) throw new JobError("Choose a time that hasn't passed.");
  const list = readJobs();
  if (list.length >= MAX_JOBS) throw new JobError(`There are already ${MAX_JOBS} jobs. Remove some first.`);
  const clean = type === "daily" ? { type, time: when.time } : type === "at" ? { type, at: new Date(Date.parse(when.at)).toISOString() } : { type };
  const allowed = Array.isArray(allow) ? JOB_ALLOWS.filter((k) => allow.includes(k)) : JOB_DEFAULT_ALLOWS;
  const job = { id: crypto.randomBytes(5).toString("hex"), title: words.slice(0, 90), text: words, when: clean, allow: allowed, from: from === "remote" ? "remote" : "mac", status: "waiting", next: nextRunAt(clean), created: Date.now(), runs: [] };
  saveJobs([...list, job]);
  return job;
}

// Seconds since anyone used this Mac's keyboard, mouse or trackpad.
export function idleSeconds() {
  return new Promise((resolve) => {
    execFile("/usr/sbin/ioreg", ["-c", "IOHIDSystem", "-d", "4"], { timeout: 5000, maxBuffer: 4_000_000 }, (err, out) => {
      const ns = !err && /"HIDIdleTime" = (\d+)/.exec(out || "");
      resolve(ns ? Number(ns[1]) / 1e9 : 0);
    });
  });
}
// Puts the screen to sleep. That locks the Mac if it asks for a password after sleep
// (System Settings → Lock Screen); Forge never changes that setting.
export function sleepScreen() {
  return new Promise((resolve) => execFile("/usr/bin/pmset", ["displaysleepnow"], { timeout: 5000 }, (err) => resolve(!err)));
}
