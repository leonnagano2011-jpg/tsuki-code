// Terminal look & feel for Forge Code: ember palette, banner, spinner, markdown.

const ESC = "\x1b[";
const supportsColor = process.stdout.isTTY && !process.env.NO_COLOR;

const rgb = (r, g, b) => (s) =>
  supportsColor ? `${ESC}38;2;${r};${g};${b}m${s}${ESC}39m` : String(s);
const wrap = (open, close) => (s) =>
  supportsColor ? `${ESC}${open}m${s}${ESC}${close}m` : String(s);

export const c = {
  ember: rgb(255, 122, 26), // primary brand
  flame: rgb(255, 176, 46),
  spark: rgb(255, 220, 120),
  coal: rgb(120, 110, 104),
  ash: rgb(170, 162, 155),
  steel: rgb(126, 184, 218),
  moss: rgb(120, 200, 120),
  rust: rgb(230, 90, 80),
  bold: wrap("1", "22"),
  dim: wrap("2", "22"),
  italic: wrap("3", "23"),
  under: wrap("4", "24"),
  bgAdd: (s) => (supportsColor ? `${ESC}48;2;22;56;30m${s}${ESC}49m` : `+ ${s}`),
  bgDel: (s) => (supportsColor ? `${ESC}48;2;66;24;24m${s}${ESC}49m` : `- ${s}`),
};

export const cols = () => Math.max(40, Math.min(process.stdout.columns || 80, 120));
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");

// ── Banner ────────────────────────────────────────────────────────────────
const LOGO = [
  "███████  ██████  ██████   ██████  ███████",
  "██      ██    ██ ██   ██ ██       ██     ",
  "█████   ██    ██ ██████  ██   ███ █████  ",
  "██      ██    ██ ██   ██ ██    ██ ██     ",
  "██       ██████  ██   ██  ██████  ███████",
];
const HEAT = [rgb(255, 228, 130), rgb(255, 196, 70), rgb(255, 150, 40), rgb(255, 112, 30), rgb(225, 70, 30)];

export function banner({ version, model, effort, cwd, buddy, hasMemory }) {
  const out = [];
  out.push("");
  if (cols() >= 50) {
    LOGO.forEach((line, i) => out.push("  " + HEAT[i](line)));
    out.push("  " + c.coal("─".repeat(18)) + c.ember(" C O D E ") + c.coal("─".repeat(14)));
  } else {
    out.push("  " + c.bold(c.ember("FORGE CODE")));
  }
  out.push("");
  const rows = [
    `${c.ember("⚒")}  ${c.bold(buddy)} is at the anvil  ${c.coal("v" + version)}`,
    "",
    `${c.coal("workshop")}  ${c.ash(fit(shortPath(cwd), cols() - 18))}`,
    `${c.coal("model   ")}  ${c.ash(model)} ${c.coal("·")} ${c.ash("effort " + effort)}`,
    `${c.coal("memory  ")}  ${hasMemory ? c.moss("FORGE.md loaded") : c.coal("none — run /init to create FORGE.md")}`,
  ];
  out.push(box(rows));
  out.push("");
  out.push(c.coal("  Tips: ") + c.ash("describe a task in plain words") + c.coal(" · ") + c.ash("/help") + c.coal(" for commands · ") + c.ash("ctrl+c") + c.coal(" to stop a turn"));
  out.push("");
  return out.join("\n");
}

export function box(rows, color = c.ember) {
  const width = Math.min(cols() - 4, Math.max(...rows.map((r) => strip(r).length)) + 4);
  const top = "  " + color("┏" + "━".repeat(width - 2) + "┓");
  const bot = "  " + color("┗" + "━".repeat(width - 2) + "┛");
  const body = rows.map((r) => {
    const pad = Math.max(0, width - 4 - strip(r).length);
    return "  " + color("┃") + " " + r + " ".repeat(pad) + " " + color("┃");
  });
  return [top, ...body, bot].join("\n");
}

const fit = (s, n) => (s.length > n ? "…" + s.slice(s.length - n + 1) : s);

export function shortPath(p) {
  const home = process.env.HOME;
  return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}

// ── Spinner ───────────────────────────────────────────────────────────────
const FRAMES = ["·", "∙", "•", "✦", "✶", "✷", "✸", "✷", "✶", "✦", "•", "∙"];
const VERBS = [
  "Stoking the coals", "Hammering", "Tempering", "Smelting", "Annealing",
  "Quenching", "Folding the steel", "Working the bellows", "Casting", "Honing",
  "Riveting", "Forging", "Heating the billet", "Shaping",
];

export class Spinner {
  constructor() {
    this.timer = null;
    this.active = false;
  }
  start(label) {
    if (!process.stdout.isTTY) return;
    this.stop();
    this.active = true;
    this.label = label || VERBS[Math.floor(Math.random() * VERBS.length)];
    this.t0 = Date.now();
    let i = 0;
    const draw = () => {
      const secs = Math.floor((Date.now() - this.t0) / 1000);
      const frame = FRAMES[i++ % FRAMES.length];
      const heat = HEAT[Math.floor(i / 3) % HEAT.length];
      const extra = this.extra ? c.coal(" · " + this.extra) : "";
      process.stdout.write(
        `\r${ESC}2K  ${heat(frame)} ${c.flame(this.label + "…")} ${c.coal(`(${secs}s · ctrl+c to stop)`)}${extra}`,
      );
    };
    draw();
    this.timer = setInterval(draw, 90);
  }
  setExtra(text) {
    this.extra = text;
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.extra = null;
    if (this.active && process.stdout.isTTY) process.stdout.write(`\r${ESC}2K`);
    this.active = false;
  }
}

// ── Streaming markdown renderer (line-buffered) ───────────────────────────
export class MarkdownStream {
  constructor(write = (s) => process.stdout.write(s)) {
    this.write = write;
    this.buf = "";
    this.inFence = false;
    this.first = true;
  }
  push(text) {
    this.buf += text;
    let nl;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      this.emit(this.buf.slice(0, nl));
      this.buf = this.buf.slice(nl + 1);
    }
  }
  flush() {
    if (this.buf.length) this.emit(this.buf);
    this.buf = "";
  }
  emit(line) {
    const lead = this.first ? c.ember("◆ ") : "  ";
    this.first = false;
    const fence = line.match(/^\s*```(\S*)/);
    if (fence) {
      this.inFence = !this.inFence;
      const label = this.inFence && fence[1] ? " " + fence[1] + " " : "";
      this.write(lead + c.coal((this.inFence ? "╭─" : "╰─") + label + "─".repeat(Math.max(0, 24 - label.length))) + "\n");
      return;
    }
    if (this.inFence) {
      this.write(lead + c.coal("│ ") + c.steel(line) + "\n");
      return;
    }
    this.write(lead + renderLine(line) + "\n");
  }
}

export function renderLine(line) {
  let m;
  if ((m = line.match(/^(#{1,6})\s+(.*)$/))) return c.bold(c.flame(inline(m[2])));
  if ((m = line.match(/^(\s*)[-*+]\s+(.*)$/))) return m[1] + c.ember("• ") + inline(m[2]);
  if ((m = line.match(/^(\s*)(\d+)\.\s+(.*)$/))) return m[1] + c.ember(m[2] + ".") + " " + inline(m[3]);
  if ((m = line.match(/^>\s?(.*)$/))) return c.coal("┃ ") + c.italic(inline(m[1]));
  if (/^\s*([-*_])\1{2,}\s*$/.test(line)) return c.coal("─".repeat(Math.min(40, cols() - 6)));
  return inline(line);
}

function inline(s) {
  return s
    .replace(/`([^`]+)`/g, (_, x) => c.steel(x))
    .replace(/\*\*([^*]+)\*\*/g, (_, x) => c.bold(x))
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, (_, p, x) => p + c.italic(x));
}

// ── Misc helpers ──────────────────────────────────────────────────────────
export function toolLine(name, detail) {
  return `  ${c.ember("▪")} ${c.bold(name)}${detail ? c.coal("  " + detail) : ""}`;
}
export function resultLine(text, ok = true) {
  return `    ${c.coal("└")} ${ok ? c.ash(text) : c.rust(text)}`;
}

export function diffPreview(oldStr, newStr, maxLines = 14) {
  const out = [];
  const o = oldStr.split("\n");
  const n = newStr.split("\n");
  o.slice(0, maxLines).forEach((l) => out.push("    " + c.bgDel(c.rust("- " + l))));
  if (o.length > maxLines) out.push(c.coal(`    … ${o.length - maxLines} more removed`));
  n.slice(0, maxLines).forEach((l) => out.push("    " + c.bgAdd(c.moss("+ " + l))));
  if (n.length > maxLines) out.push(c.coal(`    … ${n.length - maxLines} more added`));
  return out.join("\n");
}

export function truncate(s, n) {
  s = String(s).replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
