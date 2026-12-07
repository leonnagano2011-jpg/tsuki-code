// The parts of voice mode that don't need a microphone or speakers, so they can be tested.

// Works out when someone starts and stops talking. Give it 30 ms pieces of sound at 16 kHz.
export class SpeechFinder {
  constructor({ quiet = 29, enough = 8, before = 14, longest = 1900 } = {}) {
    // In pieces: a 0.87-second pause ends a turn, and speech must last 0.24 seconds.
    Object.assign(this, { quiet, enough, before, longest });
    this.noise = 0.004;
    this.reset();
  }
  reset() {
    this.recent = [];
    this.kept = null;
    this.loud = 0;
    this.silent = 0;
    this.level = 0;
  }
  // Returns "start", "cancel", { sound } or null.
  push(piece) {
    let sum = 0;
    for (const x of piece) sum += x * x;
    const level = Math.sqrt(sum / piece.length);
    this.level = level;
    const loud = level > Math.max(0.01, this.noise * (this.kept ? 2 : 3));
    if (!this.kept) {
      // Follow the room's background noise, but not someone talking.
      this.noise = Math.min(0.03, loud ? this.noise * 0.998 + level * 0.002 : this.noise * 0.95 + level * 0.05);
      this.recent.push(piece);
      if (this.recent.length > this.before) this.recent.shift();
      if (!loud) return null;
      this.kept = [...this.recent];
      this.recent = [];
      this.loud = 1;
      this.silent = 0;
      return "start";
    }
    this.kept.push(piece);
    if (loud) {
      this.loud++;
      this.silent = 0;
    } else this.silent++;
    if (this.silent < this.quiet && this.kept.length < this.longest) return null;
    const { kept, loud: heard } = this;
    this.reset();
    if (heard < this.enough) return "cancel"; // a click or a cough
    return { sound: toPcm(kept) };
  }
}

// Plain 16-bit sound.
export function toPcm(pieces) {
  const out = new Int16Array(pieces.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pieces) for (const x of p) out[at++] = Math.max(-1, Math.min(1, x)) * 32767;
  return out;
}

// Only what sounds right out loud.
export function speakable(text) {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/[^\s。、]+/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/gm, "")
    .replace(/[*~|]+/g, "")
    .replace(/(^|\s)_+|_+(?=\s|$)/g, "$1")
    .replace(/[\p{Extended_Pictographic}‍️]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Splits a reply into sentences as it arrives. Code is never read out.
export class Sentences {
  constructor({ longest = 220, most = 900 } = {}) {
    Object.assign(this, { longest, most });
    this.reset();
  }
  reset() {
    this.text = "";
    this.code = false;
    this.said = 0;
    this.cut = false;
    this.small = "";
  }
  push(more) {
    this.text += more;
    return this.take(false);
  }
  flush() {
    const out = this.take(true);
    if (this.small && /[\p{L}\p{N}]/u.test(this.small) && !this.cut) out.push(this.small);
    this.small = "";
    this.text = "";
    this.code = false;
    return out;
  }
  take(all) {
    const out = [];
    for (;;) {
      const fence = this.text.indexOf("```");
      if (this.code) {
        if (fence < 0) {
          this.text = all ? "" : this.text.slice(-2);
          return out;
        }
        this.text = this.text.slice(fence + 3);
        this.code = false;
        continue;
      }
      const open = fence < 0 ? this.text : this.text.slice(0, fence);
      // A full stop only ends a sentence if there's a space after it (so "3.5" is kept together).
      let end = /[。！？!?]+["'”’」』）)]*|\.+["'”’)]*(?=\s)|\n+/.exec(open.replace(/(?:^|\n)\s*\d+\.(?=\s)|\b(?:Mr|Mrs|Ms|Dr|vs|e\.g|i\.e)\.(?=\s)/g, (m) => m.replace(/\./g, "x")));
      let length = end ? end.index + end[0].length : 0;
      if (!end && open.length > this.longest) {
        const cut = Math.max(open.lastIndexOf("、", this.longest), open.lastIndexOf(", ", this.longest), open.lastIndexOf(" ", this.longest));
        length = cut > 40 ? cut + 1 : this.longest;
      }
      if (length > this.longest) length = this.longest;
      if (!length) {
        if (fence >= 0) length = fence;
        else if (all) length = open.length;
      }
      if (!length) {
        if (fence === 0) {
          this.text = this.text.slice(3);
          this.code = true;
          continue;
        }
        return out;
      }
      // A tiny sentence by itself ("Hey!") leaves an awkward gap, so it waits for the next one.
      const start = speakable(this.text.slice(0, length));
      const tiny = /[\u3040-\u30ff\u4e00-\u9fff]/.test(start) ? 6 : 12;
      const rest = this.text.slice(length);
      if (end && start && start.length < tiny && !this.small && !/```/.test(this.text) && (!all || rest.trim())) {
        this.small = start;
        this.text = rest;
        continue;
      }
      const words = [this.small, start].filter(Boolean).join(/[\u3040-\u30ff]/.test(start) ? "" : " ");
      this.small = "";
      this.text = rest;
      if (!/[\p{L}\p{N}]/u.test(words) || this.cut) continue;
      if (this.said + words.length > this.most) {
        this.cut = true;
        out.push(/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(words) ? "続きは画面をご覧ください。" : "The rest is on the screen.");
        continue;
      }
      this.said += words.length;
      out.push(words);
    }
  }
}

// "Hey Marc": does what was heard start with Marc's name? Returns null, or
// { rest } with whatever was said after it ("" if nothing). Speech-to-text often
// writes "Mark", so that counts too.
const WAKE = [
  /^[\s"'“「]*(?:hey|hi|hay|okay|ok|yo)[\s,.!、。-]*(?:marc|mark|marco|marx|marks)(?![\p{L}\p{N}])[\s,.!?、。」"”'-]*/iu,
  /^[\s"'“「]*(?:ヘイ|へい|ねえ|ねぇ|ハイ|はい|おい)?[\s、,。!！ー]*(?:マーク|マルク)(?:くん|さん|君)?(?![\p{L}\p{N}])[\s、,。!！?？」"”]*/u,
];
export function matchWake(text) {
  const t = String(text || "");
  for (const re of WAKE) {
    const m = t.match(re);
    // Japanese needs a greeting or a pause after the name, so a sentence that merely starts with "マーク" doesn't count.
    if (!m) continue;
    if (re === WAKE[1] && !/^[\s"'“「]*(?:ヘイ|へい|ねえ|ねぇ|ハイ|はい|おい)/u.test(t) && !/[、,。!！?？]\s*$/u.test(m[0]) && m[0].trim().length < t.trim().length) continue;
    return { rest: t.slice(m[0].length).replace(/^[\s\p{P}]+/u, "").trim() };
  }
  return null;
}
