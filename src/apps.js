// Runs the apps Buddy builds and serves pages for the preview panel.
// Everything here is reachable from this Mac only.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import nodePath from "node:path";
import { spawn, execFile } from "node:child_process";

const START_WAIT_MS = 25_000;
const MAX_APPS = 4;
const TYPES = {
  ".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".mp4": "video/mp4", ".webm": "video/webm",
  ".wasm": "application/wasm", ".txt": "text/plain", ".md": "text/plain", ".csv": "text/plain", ".pdf": "application/pdf",
};
const LOOPBACK = /^(127\.0\.0\.1|\[::1\]):\d+$/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Every address the app (or anything it started) is listening on.
function listeners(pgid) {
  return new Promise((resolve) => {
    execFile("lsof", ["-nP", "-a", "-g", String(pgid), "-iTCP", "-sTCP:LISTEN", "-Fn"], { timeout: 5000 }, (err, stdout) => {
      // lsof exits 1 when it finds nothing; a missing lsof means we can't check.
      if (err && err.code !== 1) return resolve(null);
      resolve([...new Set(stdout.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(1)))]);
    });
  });
}

export class AppManager {
  apps = new Map(); // id -> { id, command, child, log, url }
  ownPorts = new Set(); // Tsuki Code's own pages are never shown in the preview
  #static = null;
  #nextId = 1;

  constructor() {
    // Never leave an app running after Forge quits.
    process.once("exit", () => this.close());
  }

  async start({ command, cwd, env, signal }) {
    if (this.apps.size >= MAX_APPS) throw new Error(`${MAX_APPS} apps are already running. Stop one with stop_app first.`);
    const child = spawn(process.env.SHELL || "/bin/sh", ["-c", command], {
      cwd,
      env: { ...env, HOST: "127.0.0.1", BROWSER: "none" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true, // its own group, so stopping it also stops whatever it started
    });
    const app = { id: String(this.#nextId++), command, child, log: "", url: null, exited: false };
    const keep = (d) => (app.log = (app.log + d).slice(-8000));
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    // A running app or preview shouldn't keep a one-shot terminal run open.
    child.unref();
    child.stdout.unref?.();
    child.stderr.unref?.();
    child.on("error", (err) => { keep(err.message); app.exited = true; });
    child.on("exit", (code) => { keep(`\n[exit ${code}]`); app.exited = true; });
    this.apps.set(app.id, app);

    try {
      const until = Date.now() + START_WAIT_MS;
      while (Date.now() < until && !signal?.aborted) {
        await pause(300);
        const found = child.pid ? await listeners(child.pid) : [];
        if (found === null) throw new Error("Tsuki Code couldn't check whether the app is private to this Mac, so it was stopped.");
        const open = found.filter((a) => !LOOPBACK.test(a));
        if (open.length) throw new Error(`The app was stopped because other devices could reach it (${open.join(", ")}). Make it listen on 127.0.0.1 only, then start it again.`);
        if (found.length) {
          const port = Number(found[0].split(":").pop());
          app.url = `http://${found[0].startsWith("[") ? "localhost" : "127.0.0.1"}:${port}/`;
          return app;
        }
        if (app.exited) throw new Error(`The app stopped right away.\n${app.log.slice(-2000)}`);
      }
      throw new Error(`The app didn't open a local address within ${START_WAIT_MS / 1000} seconds, so it was stopped.\n${app.log.slice(-2000)}`);
    } catch (err) {
      this.stop(app.id);
      throw err;
    }
  }

  stop(id) {
    const app = this.apps.get(id);
    if (!app) return null;
    this.apps.delete(id);
    const kill = (sig) => { try { process.kill(-app.child.pid, sig); } catch {} };
    if (app.child.pid) {
      kill("SIGTERM");
      setTimeout(() => kill("SIGKILL"), 2000).unref();
    }
    return app;
  }

  // Only pages from this Mac, and never Forge itself.
  checkUrl(text) {
    let url;
    try { url = new URL(text); } catch { throw new Error("That isn't a valid address."); }
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.username || url.password) throw new Error("The preview only shows pages from this Mac, like http://127.0.0.1:3000/.");
    if (!url.port) throw new Error("Include the port, like http://127.0.0.1:3000/.");
    if (this.ownPorts.has(Number(url.port))) throw new Error("That's Tsuki Code's own address.");
    return url.href;
  }

  // A read-only server for one project's files. It uses a different port from
  // Forge, so previewed pages can't reach into Forge's own page.
  async fileUrl(root, file) {
    if (!this.#static) {
      const prefix = `/${crypto.randomBytes(16).toString("hex")}/`;
      const realRoot = await fs.realpath(root);
      const server = http.createServer(async (req, res) => {
        const fail = (code) => { res.writeHead(code, { "content-type": "text/plain" }); res.end(code === 404 ? "Not found. Use relative links (like style.css, not /style.css)." : "Not allowed"); };
        try {
          const host = (req.headers.host || "").replace(/:\d+$/, "");
          if (!["127.0.0.1", "localhost"].includes(host) || !["GET", "HEAD"].includes(req.method)) return fail(403);
          const path = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
          if (!path.startsWith(prefix)) return fail(404);
          const rel = path.slice(prefix.length) || "index.html";
          // Hidden files (like .env) are never served.
          if (rel.split("/").some((part) => part.startsWith("."))) return fail(403);
          let real = await fs.realpath(nodePath.join(realRoot, rel));
          if ((await fs.stat(real)).isDirectory()) real = await fs.realpath(nodePath.join(real, "index.html"));
          const inside = nodePath.relative(realRoot, real);
          if (inside.startsWith("..") || nodePath.isAbsolute(inside) || inside.split(nodePath.sep).some((part) => part.startsWith("."))) return fail(403);
          const type = TYPES[nodePath.extname(real).toLowerCase()];
          if (!type) return fail(403);
          const body = await fs.readFile(real);
          res.writeHead(200, { "content-type": /^text|json|javascript/.test(type) ? `${type}; charset=utf-8` : type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
          res.end(req.method === "HEAD" ? undefined : body);
        } catch {
          fail(404);
        }
      });
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
      server.unref();
      this.#static = { server, prefix };
    }
    const { server, prefix } = this.#static;
    return `http://127.0.0.1:${server.address().port}${prefix}${file.split(nodePath.sep).map(encodeURIComponent).join("/")}`;
  }

  close() {
    for (const app of this.apps.values()) { try { process.kill(-app.child.pid, "SIGTERM"); } catch {} }
    this.apps.clear();
    this.#static?.server.close();
    this.#static?.server.closeAllConnections?.();
    this.#static = null;
  }
}
