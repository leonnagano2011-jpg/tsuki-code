// Forge desktop app: a native window around the same local server the browser
// version uses. Pick a project folder; Buddy works inside it.
import { app, BrowserWindow, dialog, Menu, shell, ipcMain, nativeTheme, protocol, net, clipboard, session as browserSession, systemPreferences, Notification, powerSaveBlocker } from "electron";
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(here, "..", "web");
app.setName("Tsuki Code");
// Lets "Hey Marc" start listening when Forge opens, without a click first. Forge's window only shows Forge's own pages.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// The key lives in the app's own data folder; a dev checkout's .env also works.
// "Application Support/Forge" belongs to the older Forge Code app, so use a separate folder.
app.setPath("userData", process.env.FORGE_USER_DATA || path.join(app.getPath("appData"), "Forge Mac mini"));
const userData = app.getPath("userData");
process.env.FORGE_ENV_PATH = path.join(userData, "forge.env");
for (const f of [process.env.FORGE_ENV_PATH, path.join(here, "..", ".env")]) {
  try {
    process.loadEnvFile(f);
  } catch {}
}

// Apps opened from the Dock get a bare PATH; borrow the login shell's so
// commands like npm, git and python work in the bash tool.
try {
  const shellPath = process.env.SHELL || "/bin/zsh";
  const out = execFileSync(shellPath, ["-ilc", 'printf "__PATH__%s" "$PATH"'], { encoding: "utf8", timeout: 5000 });
  const p = out.split("__PATH__").pop().trim();
  if (p) process.env.PATH = p;
} catch {}

const { createSession } = await import("../src/agent.js");
const { startWebServer } = await import("../src/server.js");
const { capturePage } = await import("./capture.js");
const { loadMemory, VERSION } = await import("../src/index.js");
const { setControlHost, stopControl } = await import("../src/control.js");
const { macDriver } = await import("../src/mac-driver.js");
const { createOverlay } = await import("./overlay.js");
let current = null; // the open project's session, for computer control

// ── Settings ────────────────────────────────────────────────────────────
const CONFIG = path.join(userData, "config.json");
const readConfig = () => {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  } catch {
    return {};
  }
};
const writeConfig = (patch) => {
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify({ ...readConfig(), ...patch }, null, 2));
};

// ── Welcome page assets (forge://app/…) ─────────────────────────────────
protocol.registerSchemesAsPrivileged([{ scheme: "forge", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let server = null;

async function openProject(folder) {
  if (!folder || !fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) return false;
  server?.close();
  const memory = await loadMemory(folder);
  const session = createSession({ model: "auto", effort: "high", buddy: process.env.FORGE_BUDDY_NAME || "Marc", root: folder, memory });
  session.capture = capturePage; // lets reviews look at the finished page
  // Away mode: a notice on this Mac, and the Mac stays awake while Marc works.
  session.notify = (title, body) => { if (Notification.isSupported()) new Notification({ title, body, silent: false }).show(); };
  let awake = null;
  session.keepAwake = (on) => {
    if (on && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension");
    else if (!on && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  };
  // "Work while I'm away": the screen stays on (so the Mac doesn't lock by itself) while jobs wait.
  let screenOn = null;
  session.keepScreenOn = (on) => {
    if (on && screenOn === null) screenOn = powerSaveBlocker.start("prevent-display-sleep");
    else if (!on && screenOn !== null) { powerSaveBlocker.stop(screenOn); screenOn = null; }
  };
  current = session;
  // Same address every launch (port 4242 when free), so the browser link can be bookmarked.
  let token = readConfig().token;
  if (!/^[a-f0-9]{32}$/.test(token || "")) {
    token = crypto.randomBytes(16).toString("hex");
    writeConfig({ token });
  }
  // `remote` is off unless the owner sets up private access (see README).
  const opts = { open: false, version: VERSION, embedded: true, token, remote: readConfig().remote, trash: (p) => shell.trashItem(p) };
  server = await startWebServer(session, { ...opts, port: 4242 }).catch(() => startWebServer(session, { ...opts, port: 0 }));
  const recent = [folder, ...(readConfig().recent || []).filter((f) => f !== folder)].slice(0, 8);
  writeConfig({ folder, recent });
  app.addRecentDocument(folder);
  win.setTitle(`${path.basename(folder)} — Tsuki Code`);
  if (process.platform === "darwin") win.setRepresentedFilename(folder);
  await win.loadURL(server.url);
  buildMenu();
  return true;
}

async function pickFolder() {
  const r = await dialog.showOpenDialog(win, {
    title: "Open a project folder",
    buttonLabel: "Open",
    properties: ["openDirectory", "createDirectory"],
  });
  if (r.canceled || !r.filePaths[0]) return false;
  return openProject(r.filePaths[0]);
}

async function showWelcome() {
  server?.close();
  server = null;
  win.setTitle("Tsuki Code");
  await win.loadURL("forge://app/welcome.html");
}

function createWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 720,
    minHeight: 520,
    title: "Tsuki Code",
    backgroundColor: dark ? "#0a0a0a" : "#ffffff",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 14 },
    icon: path.join(here, "..", "build", "icon.png"),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Links open in the real browser; the window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (ev, url) => {
    const ok = url.startsWith("forge://") || (server && url.startsWith(new URL(server.url).origin));
    if (!ok) {
      ev.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
}

// Only Forge's own page can use the microphone, and nothing can use the camera or
// your location. Previews and other pages can't ask for any of them.
const SIMPLE = new Set(["clipboard-sanitized-write", "fullscreen"]);
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
const isForge = (url) => !!server && !!url && originOf(url) === new URL(server.url).origin;
function setPermissions() {
  const ses = browserSession.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, done, details) => {
    if (SIMPLE.has(permission)) return done(true);
    const types = details.mediaTypes || [];
    const ok = permission === "media" && types.length === 1 && types[0] === "audio" && details.isMainFrame && contents === win?.webContents && isForge(details.requestingUrl) && isForge(contents.getURL());
    if (!ok) return done(false);
    if (process.platform !== "darwin") return done(true);
    // macOS asks the user the first time.
    systemPreferences.askForMediaAccess("microphone").then((yes) => done(yes), () => done(false));
  });
  ses.setPermissionCheckHandler((contents, permission, origin, details) =>
    SIMPLE.has(permission) || (permission === "media" && details.mediaType === "audio" && details.isMainFrame && contents === win?.webContents && isForge(origin)));
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const recent = (readConfig().recent || []).filter((f) => fs.existsSync(f));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: "appMenu" }] : []),
      {
        label: "File",
        submenu: [
          { label: "Open Folder…", accelerator: "CmdOrCtrl+O", click: () => pickFolder().then(buildMenu) },
          {
            label: "Open Recent",
            submenu: recent.length ? recent.map((f) => ({ label: f.replace(app.getPath("home"), "~"), click: () => openProject(f).then(buildMenu) })) : [{ label: "None", enabled: false }],
          },
          { label: "Close Folder", click: () => showWelcome() },
          { type: "separator" },
          isMac ? { role: "close" } : { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "Browser",
        submenu: [
          { label: "Open in Browser", accelerator: "CmdOrCtrl+Shift+B", enabled: !!server, click: () => server && shell.openExternal(server.url) },
          { label: "Copy Browser Link", enabled: !!server, click: () => server && clipboard.writeText(server.url) },
        ],
      },
      {
        label: "View",
        submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
      },
      { role: "windowMenu" },
    ]),
  );
}

ipcMain.handle("open-folder", async () => {
  const ok = await pickFolder();
  buildMenu();
  return ok;
});
ipcMain.handle("open-recent", async (_e, folder) => {
  const known = (readConfig().recent || []).includes(folder);
  const ok = known && (await openProject(folder));
  buildMenu();
  return ok;
});
ipcMain.handle("open-in-browser", () => (server ? shell.openExternal(server.url).then(() => true) : false));
ipcMain.handle("copy-link", () => {
  if (!server) return false;
  clipboard.writeText(server.url);
  return true;
});
ipcMain.handle("recent", () => (readConfig().recent || []).filter((f) => fs.existsSync(f)).map((f) => ({ path: f, name: path.basename(f), short: f.replace(app.getPath("home"), "~") })));

app.whenReady().then(async () => {
  protocol.handle("forge", (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(WEB_DIR, decodeURIComponent(pathname)));
    if (!file.startsWith(WEB_DIR + path.sep)) return new Response("not found", { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  if (process.platform === "darwin" && app.dock) {
    try {
      app.dock.setIcon(path.join(here, "..", "build", "icon.png"));
    } catch {}
  }
  setPermissions();
  // Computer control: Marc uses other apps, with Forge's notice showing.
  // macOS asks the owner once to allow Forge under Accessibility.
  if (process.platform === "darwin") {
    const overlay = createOverlay({ onStop: (why) => current && stopControl(current, why) });
    setControlHost({ driver: macDriver, overlay, ready: () => systemPreferences.isTrustedAccessibilityClient(true), trusted: () => systemPreferences.isTrustedAccessibilityClient(false), canSee: () => systemPreferences.getMediaAccessStatus("screen") });
    app.on("will-quit", () => overlay.hide());
  }
  createWindow();
  buildMenu();
  const last = readConfig().folder;
  if (!(last && (await openProject(last).catch(() => false)))) await showWelcome();
});

app.on("window-all-closed", () => {
  server?.close();
  app.quit();
});
