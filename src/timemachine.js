// The time machine: before Marc changes anything in a project, Forge saves a
// snapshot of its files, so the owner can go back to any earlier point.
//
// Snapshots live in Forge's own data folder, never inside the project. Each file's
// contents are stored once (named by its SHA-256), so snapshots of a mostly
// unchanged project take almost no extra space. Going back first saves a snapshot
// of how things are now, so going back can itself be undone.
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import nodePath from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export const KEEP = 60; // snapshots kept per project; older ones are removed
export const MAX_FILES = 5000;
export const MAX_FILE = 25 * 1024 * 1024; // bigger files are left out (and never touched when going back)
export const MAX_TOTAL = 400 * 1024 * 1024; // more than this per snapshot is left out too
// Folders that are rebuilt by tools, and secrets, are never saved or touched.
const SKIP_DIRS = new Set(["node_modules", ".git", ".hg", ".svn", "dist", "build", ".next", ".nuxt", ".cache", ".parcel-cache", ".turbo", ".vite", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", "coverage", ".DS_Store"]);
const skipFile = (name) => name === ".DS_Store" || /^\.env(\..*)?$/.test(name) || /\.(pem|key|p12)$/i.test(name);

export class TimeMachineError extends Error {}

const home = () => process.env.FORGE_TIME_MACHINE || nodePath.join(process.env.FORGE_ENV_PATH ? nodePath.dirname(process.env.FORGE_ENV_PATH) : nodePath.join(os.homedir(), ".forge"), "time-machine");
async function storeFor(root) {
  const real = await fs.realpath(root);
  const id = crypto.createHash("sha256").update(real).digest("hex").slice(0, 20);
  const dir = nodePath.join(home(), id);
  await fs.mkdir(nodePath.join(dir, "snaps"), { recursive: true, mode: 0o700 });
  await fs.mkdir(nodePath.join(dir, "blobs"), { recursive: true, mode: 0o700 });
  // Says which project this is, for anyone looking in the folder.
  await fs.writeFile(nodePath.join(dir, "project.txt"), real + "\n", { mode: 0o600 }).catch(() => {});
  return { real, dir };
}

// Every file Forge would save: [relative path with "/", full path, stat].
async function walk(real) {
  const out = [];
  const skipped = [];
  async function visit(dir, rel) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = nodePath.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await visit(full, r);
      } else if (e.isFile()) {
        if (skipFile(e.name)) continue;
        const st = await fs.stat(full).catch(() => null);
        if (!st) continue;
        if (st.size > MAX_FILE) { skipped.push(r); continue; }
        if (out.length >= MAX_FILES) throw new TimeMachineError(`This project has more than ${MAX_FILES} files, so the time machine can't save it.`);
        out.push([r, full, st]);
      }
      // Links and other special files are left alone.
    }
  }
  await visit(real, "");
  return { files: out, skipped };
}

const hashFile = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash("sha256");
  createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
});
const blobPath = (dir, hash) => nodePath.join(dir, "blobs", hash.slice(0, 2), hash.slice(2));

async function readSnap(dir, id) {
  if (!/^[0-9]{13}-[a-f0-9]{6}$/.test(id)) throw new TimeMachineError("That snapshot doesn't exist.");
  try { return JSON.parse(await fs.readFile(nodePath.join(dir, "snaps", `${id}.json`), "utf8")); } catch { throw new TimeMachineError("That snapshot doesn't exist."); }
}
async function snapIds(dir) {
  const names = await fs.readdir(nodePath.join(dir, "snaps")).catch(() => []);
  return names.filter((n) => /^[0-9]{13}-[a-f0-9]{6}\.json$/.test(n)).map((n) => n.slice(0, -5)).sort();
}
const same = (a, b) => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => b[k] && b[k].h === a[k].h && b[k].m === a[k].m);
};

// Only one snapshot or restore at a time per project.
const locks = new Map();
async function locked(key, job) {
  const before = locks.get(key) || Promise.resolve();
  const run = before.catch(() => {}).then(job);
  locks.set(key, run);
  try { return await run; } finally { if (locks.get(key) === run) locks.delete(key); }
}

/**
 * Save how the project looks now. Returns the snapshot's summary, or the newest
 * one when nothing has changed since it was saved.
 */
export async function snapshot(root, label = "", why = "before") {
  const { real, dir } = await storeFor(root);
  return locked(dir, async () => {
    const { files, skipped } = await walk(real);
    const manifest = {};
    let total = 0;
    for (const [rel, full, st] of files) {
      total += st.size;
      if (total > MAX_TOTAL) throw new TimeMachineError("This project is too big for the time machine (over 400 MB of files).");
      const hash = await hashFile(full);
      const dest = blobPath(dir, hash);
      if (!(await fs.stat(dest).catch(() => null))) {
        await fs.mkdir(nodePath.dirname(dest), { recursive: true, mode: 0o700 });
        const tmp = `${dest}.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
        await fs.copyFile(full, tmp);
        // The file may have changed while it was being copied; check what was stored.
        if ((await hashFile(tmp)) !== hash) { await fs.rm(tmp, { force: true }); throw new TimeMachineError(`${rel} changed while it was being saved. Try again.`); }
        await fs.chmod(tmp, 0o600);
        await fs.rename(tmp, dest);
      }
      manifest[rel] = { h: hash, m: st.mode & 0o777, s: st.size };
    }
    const ids = await snapIds(dir);
    const last = ids.length ? await readSnap(dir, ids.at(-1)).catch(() => null) : null;
    if (last && same(last.files, manifest)) return summary(last);
    const at = Date.now();
    const snap = { id: `${at}-${crypto.randomBytes(3).toString("hex")}`, at, label: String(label).replace(/\s+/g, " ").trim().slice(0, 140), why, files: manifest, skipped: skipped.slice(0, 50) };
    await fs.writeFile(nodePath.join(dir, "snaps", `${snap.id}.json`), JSON.stringify(snap), { mode: 0o600 });
    await prune(dir, [...ids, snap.id]);
    return summary(snap);
  });
}

const summary = (s) => ({ id: s.id, at: s.at, label: s.label, why: s.why, files: Object.keys(s.files).length });

// Keep the newest KEEP snapshots, and remove stored files nothing uses any more.
async function prune(dir, ids) {
  const old = ids.slice(0, Math.max(0, ids.length - KEEP));
  if (!old.length) return;
  for (const id of old) await fs.rm(nodePath.join(dir, "snaps", `${id}.json`), { force: true });
  const used = new Set();
  for (const id of ids.slice(old.length)) {
    const s = await readSnap(dir, id).catch(() => null);
    for (const f of Object.values(s?.files || {})) used.add(f.h);
  }
  for (const a of await fs.readdir(nodePath.join(dir, "blobs")).catch(() => [])) {
    for (const b of await fs.readdir(nodePath.join(dir, "blobs", a)).catch(() => [])) {
      if (!used.has(a + b) && /^[a-f0-9]+$/.test(b)) await fs.rm(nodePath.join(dir, "blobs", a, b), { force: true });
    }
  }
}

/** Snapshots for this project, newest first, each with how many files differ from now. */
export async function listSnapshots(root) {
  const { dir } = await storeFor(root);
  const out = [];
  for (const id of (await snapIds(dir)).reverse()) {
    const s = await readSnap(dir, id).catch(() => null);
    if (s) out.push(summary(s));
  }
  return out;
}

/**
 * Make the project match a snapshot. Files added since then are removed, changed
 * files are put back, and removed files come back. Big files, secrets and the
 * folders tools rebuild are never touched. Returns the snapshot saved just before.
 */
export async function goBack(root, id) {
  const { real, dir } = await storeFor(root);
  const target = await readSnap(dir, id);
  // Check every stored file is really there before changing anything.
  for (const f of Object.values(target.files)) {
    const p = blobPath(dir, f.h);
    if (!(await fs.stat(p).catch(() => null))) throw new TimeMachineError("Part of that snapshot is missing, so nothing was changed.");
  }
  const when = new Date(target.at).toLocaleString();
  const saved = await snapshot(root, `Just before going back to ${when}`, "restore");
  return locked(dir, async () => {
    const { files } = await walk(real);
    let removed = 0, written = 0;
    const inside = (rel) => {
      const full = nodePath.resolve(real, rel);
      if (full !== real && !full.startsWith(real + nodePath.sep)) throw new TimeMachineError("That snapshot has a file outside the project, so nothing more was changed.");
      return full;
    };
    for (const rel of Object.keys(target.files)) inside(rel); // check them all before changing anything
    for (const [rel, full] of files) {
      if (!target.files[rel]) { await fs.rm(full, { force: true }); removed++; }
    }
    for (const [rel, f] of Object.entries(target.files)) {
      const full = inside(rel);
      const now = await fs.lstat(full).catch(() => null);
      if (now?.isFile() && now.size === f.s && (await hashFile(full)) === f.h) {
        if ((now.mode & 0o777) !== f.m) await fs.chmod(full, f.m);
        continue;
      }
      if (now && !now.isFile()) throw new TimeMachineError(`${rel} is now a folder or link, so it was left as it is. Nothing else after it was changed.`);
      await fs.mkdir(nodePath.dirname(full), { recursive: true });
      const tmp = `${full}.forge-${crypto.randomBytes(4).toString("hex")}`;
      await fs.copyFile(blobPath(dir, f.h), tmp);
      await fs.chmod(tmp, f.m);
      await fs.rename(tmp, full);
      written++;
    }
    // Folders left empty by removed files go too (but never the project itself).
    for (const [rel] of files) {
      if (target.files[rel]) continue;
      let d = nodePath.dirname(inside(rel));
      while (d !== real && d.startsWith(real + nodePath.sep)) {
        if ((await fs.readdir(d).catch(() => ["x"])).length) break;
        await fs.rmdir(d).catch(() => {});
        d = nodePath.dirname(d);
      }
    }
    return { ok: true, at: target.at, label: target.label, removed, written, saved };
  });
}
