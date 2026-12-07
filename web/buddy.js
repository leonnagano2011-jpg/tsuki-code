// Marc — Forge's mascot, from the owner's own 16×16 pixel animation.
// Drawn as SVG rects; moods are CSS classes on the root.
//
//   createBuddy(container, { size, tight, stage }) -> { setMood(mood), poke(), el, … }
//   moods: idle · thinking · typing · working · asking · reviewing · happy · sad · sleep
//   voice moods: listening · hearing · puzzled · speaking
//   "stage" is the big Marc beside the chat: walks, uses a computer and plays around.

const SVGNS = "http://www.w3.org/2000/svg";

// The animation's four different drawings, without the eyes (drawn separately so
// they can change with the mood). # outline · o white · + shade · . clear
// The original 14 frames (80 ms each) go: a a b c c a a b d d d d d d.
// The timing is in style.css (m-a to m-d, and m-eyes).
const LEFT = 3; // every drawing starts 3 squares from the left
const FRAMES = {
  a: { top: 2, rows: [
    "..######..",
    ".#oooooo#.",
    "#oooooooo#",
    "#oooooooo#",
    "#oooooooo#",
    "#+oooooo+#",
    ".#++++++#.",
    "..######..",
    "..#++++#..",
    "..#oooo#..",
    "..#oooo#..",
    "..#oo#+#..",
    "..#oo#+#..",
    "..######..",
  ] },
  b: { top: 2, rows: [
    "..######..",
    ".#oooooo#.",
    "#oooooooo#",
    "#oooooooo#",
    "#oooooooo#",
    "#oooooooo#",
    "#+oooooo+#",
    ".#++++++#.",
    "..######..",
    "..#++++#..",
    "..#oooo#..",
    "..#oo#+#..",
    "..#oo#+#..",
    "..######..",
  ] },
  c: { top: 3, rows: [
    "..######..",
    ".#oooooo#.",
    "#oooooooo#",
    "#oooooooo#",
    "#oooooooo#",
    "#+oooooo+#",
    ".#++++++#.",
    "..######..",
    "..#++++#..",
    "..#oooo#..",
    "..#oo#+#..",
    "..#oo#+#..",
    "..######..",
  ] },
  d: { top: 3, rows: [
    "..######..",
    ".#oooooo#.",
    "#oooooooo#",
    "#oooooooo#",
    "#oooooooo#",
    "#+oooooo+#",
    ".#++++++#.",
    "..######..",
    "..#++++#..",
    "..#oooo#..",
    "..#oo#+#..",
    "..#oo#+#..",
    "..######..",
  ] },
};
// Walking: the same Marc, with the legs apart and then together.
const WALK = {
  w1: { top: 3, rows: [...FRAMES.d.rows.slice(0, 10), "..#oooo#..", ".#oo##++#.", ".####.####"] },
  w2: { top: 2, rows: [...FRAMES.a.rows.slice(0, 11), "..#oooo#..", "...#o+#...", "...####..."] },
};
// Eyes for drawing "a"; style.css moves them down for the others.
const EYES = {
  open: [[7, 5, 1, 2], [10, 5, 1, 2]],
  closed: [[6, 6, 2, 1], [9, 6, 2, 1]],
  small: [[7, 6, 1, 1], [10, 6, 1, 1]],
};
// Mood effects sit beside Marc, so they never cover the artwork.
const LAPTOP = [[12, 13, 4, 1], [15, 9, 1, 4]]; // for the small Marcs
const MOUTH = { wide: [[8, 7, 2, 1]], little: [[9, 7, 1, 1]] };
// Round hands that float beside the body (drawn with half-size squares).
const BALL = [
  "..##..",
  ".#oo#.",
  "#oooo#",
  "#oooo#",
  ".#oo#.",
  "..##..",
];
const HANDS = { left: [1, 10], right: [12, 10] };
// The desk and computer beside the big Marc.
const DESK = [[11, 14, 15, 1], [13, 15, 1, 1], [24, 15, 1, 1]];
const KEYBOARD = [[11.5, 13, 5, 1]];
const MONITOR = [[17, 5, 9, 1], [17, 11, 9, 1], [17, 6, 1, 5], [25, 6, 1, 5], [21, 12, 1, 1], [20, 13, 3, 1]];
const SCREEN = [[18, 6, 7, 5]];
const SCREENS = {
  code: [[18.5, 6.5, 4, 0.5], [19.5, 7.5, 4, 0.5], [19.5, 8.5, 2.5, 0.5], [18.5, 9.5, 5, 0.5]],
  art: [[23, 6.5, 1, 1], [20, 8, 1, 1], [19, 9, 3, 1], [18, 10, 7, 1], [23, 9, 1, 1]],
  search: [[20, 6.5, 2, 0.5], [19.5, 7, 0.5, 2], [22, 7, 0.5, 2], [20, 9, 2, 0.5], [22.5, 9.5, 0.5, 0.5], [23, 10, 0.5, 0.5]],
};
// Headphones for voice conversations, and sound going in or out.
const HEADSET = [[5, 1, 6, 1], [4, 2, 1, 1], [11, 2, 1, 1], [2, 5, 1, 3], [13, 5, 1, 3], [3, 3, 1, 2], [12, 3, 1, 2]];
const WAVES_IN = [[-2, 5, 1, 3], [-4, 4, 1, 5], [-6, 3, 1, 7]];
const WAVES_OUT = [[15, 6, 1, 2], [17, 5, 1, 4], [19, 4, 1, 6]];
const CUP = [[-0.2, 10.6, 1, 1.2], [0.8, 10, 2.4, 2.4]];
const STEAM = [[1, 7.5, 0.5, 1.5], [2.5, 7, 0.5, 1.5]];
const HEART = [[13, -1, 2, 1], [16, -1, 2, 1], [13, 0, 5, 1], [14, 1, 3, 1], [15, 2, 1, 1]];
const BIG_QUESTION = [[14, -3, 3, 1], [13, -2, 1, 1], [17, -2, 1, 2], [16, 0, 1, 1], [15, 1, 1, 1], [15, 3, 1, 1]];
const BIG_Z = [[14, -3, 5, 1], [17, -2, 1, 1], [16, -1, 1, 1], [15, 0, 1, 1], [14, 1, 5, 1]];
const NOTE = [[15, -1, 3, 1], [15, 0, 0.5, 3], [17.5, 0, 0.5, 2], [14, 2.5, 1.5, 1], [16.5, 1.5, 1.5, 1]];
const CONFETTI = [[-3, -3, 1, 1], [1, -5, 1, 1], [4, -4, 1, 1], [8, -5, 1, 1], [12, -4, 1, 1], [15, -5, 1, 1], [19, -3, 1, 1]];
const QUESTION = [[14, 0, 2, 1], [16, 1, 1, 1], [15, 2, 1, 1], [15, 4, 1, 1]];
const DOTS = [[13, 2, 1, 1], [15, 1, 1, 1], [17, 0, 1, 1]];
const ZZZ = [[14, -1, 4, 1], [16, 0, 1, 1], [15, 1, 1, 1], [14, 2, 4, 1]];
const SWEAT = [[14, 3, 1, 2]];
const SPARKS = [[0, 4, 1, 1], [15, 4, 1, 1], [2, 1, 1, 1], [14, 1, 1, 1]];

const MOODS = ["idle", "thinking", "typing", "working", "asking", "reviewing", "happy", "sad", "sleep", "listening", "hearing", "puzzled", "speaking"];
const CALM = ["idle", "typing", "asking"]; // the eyes may follow the pointer
// Little performances: how long each one lasts, and when Marc does them.
const ACTS = { bounce: 1120, look: 2400, hop: 900, spin: 800, wave: 1600, dance: 2600, note: 2400, heart: 1500, sip: 2800 };
const PLAY = { idle: ["bounce", "look", "look", "hop", "spin", "wave", "dance", "note"], busy: ["sip"], click: ["heart", "spin", "hop", "wave", "dance"] };
const EYES_FOR = { sleep: "closed", sad: "small", reviewing: "small" };

// Joins neighbouring squares of one kind into wider rects.
function runs(rows, mark, y0) {
  const list = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== mark) continue;
      let w = 1;
      while (row[x + w] === mark) w++;
      list.push([LEFT + x, y0 + y, w, 1]);
      x += w - 1;
    }
  });
  return list;
}

function rects(list, cls) {
  const g = document.createElementNS(SVGNS, "g");
  if (cls) g.setAttribute("class", cls);
  for (const [x, y, w, h] of list) {
    const r = document.createElementNS(SVGNS, "rect");
    r.setAttribute("x", x);
    r.setAttribute("y", y);
    r.setAttribute("width", w);
    r.setAttribute("height", h);
    g.append(r);
  }
  return g;
}

export function createBuddy(container, { size = 64, track = true, tight = false, stage = false, talks = stage, label = "Marc" } = {}) {
  // "tight" leaves out the space around Marc. Size is the width; whole pixels per square look sharpest.
  const [vx, vy, vw, vh] = stage ? [-6, -6, 32, 24] : tight ? [2, 1, 12, 16] : [-2, -2, 20, 20];
  const height = Math.round((size * vh) / vw);
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`);
  svg.setAttribute("width", size);
  svg.setAttribute("height", height);
  svg.style.setProperty("--bw", `${size}px`);
  svg.style.setProperty("--bh", `${height}px`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.classList.add("buddy", "idle");
  if (stage) svg.classList.add("stage");

  // Each drawing is three layers: outline, white and shade. CSS shows one drawing at a time.
  const figure = document.createElementNS(SVGNS, "g");
  figure.setAttribute("class", "b-figure");
  for (const [name, { top: y0, rows }] of Object.entries(stage ? { ...FRAMES, ...WALK } : FRAMES)) {
    const frame = document.createElementNS(SVGNS, "g");
    frame.setAttribute("class", `b-frame b-frame-${name}`);
    for (const [mark, cls] of [["#", "b-outline"], ["o", "b-fill"], ["+", "b-shade"]]) frame.append(rects(runs(rows, mark, y0), cls));
    figure.append(frame);
  }

  // Outside: follows the bounce. Inside: follows the pointer or the mood.
  const bounce = document.createElementNS(SVGNS, "g");
  bounce.setAttribute("class", "b-bounce");
  const eyes = document.createElementNS(SVGNS, "g");
  eyes.setAttribute("class", "b-eyes");
  const eyeSets = {};
  for (const [name, list] of Object.entries(EYES)) {
    eyeSets[name] = rects(list, `b-eye b-eye-${name}`);
    eyes.append(eyeSets[name]);
  }
  bounce.append(eyes);

  const laptop = rects(LAPTOP, "b-prop b-laptop");
  const question = rects(stage ? BIG_QUESTION : QUESTION, "b-prop b-question");
  const dots = rects(DOTS, "b-prop b-dots");
  const zzz = rects(stage ? BIG_Z : ZZZ, "b-prop b-zzz");
  const sweat = rects(SWEAT, "b-prop b-sweat");
  const sparks = rects(SPARKS, "b-prop b-sparks");

  figure.append(bounce, sweat);
  if (!stage) figure.append(laptop);
  svg.append(figure, question, dots, zzz, sparks);
  if (talks) {
    for (const [name, list] of Object.entries(MOUTH)) bounce.append(rects(list, `b-mouth b-mouth-${name}`));
    const head = document.createElementNS(SVGNS, "g");
    head.setAttribute("class", "b-head");
    head.append(rects(HEADSET, "b-headset"));
    figure.append(head);
    // Outside: where the hand is. Inside: how it moves there.
    for (const [side, [x, y]] of Object.entries(HANDS)) {
      const hand = document.createElementNS(SVGNS, "g");
      hand.setAttribute("class", `b-hand b-hand-${side}`);
      const ball = document.createElementNS(SVGNS, "g");
      ball.setAttribute("class", "b-ball");
      for (const [mark, cls] of [["#", "b-outline"], ["o", "b-fill"]]) ball.append(rects(runs(BALL, mark, 0).map(([rx, ry, w]) => [x + (rx - LEFT) / 2, y + ry / 2, w / 2, 0.5]), cls));
      hand.append(ball);
      figure.append(hand);
    }
    for (const [list, name] of [[WAVES_IN, "in"], [WAVES_OUT, "out"]]) svg.append(rects(list, `b-waves b-waves-${name}`));
  }
  if (stage) {
    figure.append(rects(CUP, "b-act b-cup"));
    const pc = document.createElementNS(SVGNS, "g");
    pc.setAttribute("class", "b-pc");
    pc.append(rects(DESK, "b-desk"), rects(SCREEN, "b-screen"), rects(MONITOR, "b-monitor"), rects(KEYBOARD, "b-keys"));
    for (const [name, list] of Object.entries(SCREENS)) pc.append(rects(list, `b-show b-show-${name}`));
    svg.insertBefore(pc, figure); // so the hands are in front
    for (const [list, name] of [[STEAM, "steam"], [HEART, "heart"], [NOTE, "note"], [CONFETTI, "confetti"]]) svg.append(rects(list, `b-act b-${name}`));
    svg.dataset.screen = "code";
  }
  container.append(svg);

  let mood = "idle";
  let resetTimer = null;
  const showEyes = () => {
    const want = EYES_FOR[mood] || "open";
    for (const [name, g] of Object.entries(eyeSets)) g.style.display = name === want ? "" : "none";
  };
  showEyes();

  // Eyes follow the pointer while idle-ish.
  let gaze = 0;
  const onMove = (ev) => {
    if (!track || !CALM.includes(mood) || svg.classList.contains("has-pc")) return;
    const box = svg.getBoundingClientRect();
    const dx = ev.clientX - (box.left + box.width / 2);
    const nx = dx < -40 ? -2 : 0; // Marc already looks right, so only glances left
    if (nx !== gaze) {
      gaze = nx;
      eyes.style.transform = `translateX(${nx}px)`;
    }
  };
  window.addEventListener("pointermove", onMove, { passive: true });

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let act = null;
  let actTimer = null;
  let putAway = null;
  function endAct() {
    clearTimeout(actTimer);
    if (act) svg.classList.remove(`act-${act}`);
    act = null;
  }

  const api = {
    el: svg,
    // A short performance, such as "spin".
    act(name) {
      if (!stage || still.matches || !ACTS[name] || svg.classList.contains("walking")) return;
      endAct();
      void svg.getBBox(); // so the same one can play twice in a row
      act = name;
      svg.classList.add(`act-${name}`);
      actTimer = setTimeout(endAct, ACTS[name]);
    },
    // The computer stays out for the whole task, so it doesn't keep popping in and out.
    computer(out, screen) {
      clearTimeout(putAway);
      if (screen) svg.dataset.screen = screen;
      if (out) svg.classList.add("has-pc");
      else putAway = setTimeout(() => svg.classList.remove("has-pc"), 500);
    },
    headset(on) {
      svg.classList.toggle("has-headset", on);
    },
    // How loudly you're talking, from 0 to 1.
    level(n) {
      svg.style.setProperty("--level", Math.max(0, Math.min(1, n)).toFixed(2));
    },
    walking(on, left = false) {
      if (on) endAct();
      svg.classList.toggle("walking", on);
      svg.classList.toggle("facing-left", on && left);
    },
    get mood() {
      return mood;
    },
    setMood(next, { holdMs } = {}) {
      if (!MOODS.includes(next)) next = "idle";
      clearTimeout(resetTimer);
      if (next !== mood) {
        endAct();
        svg.classList.remove(mood);
        svg.classList.add(next);
        mood = next;
        showEyes();
        if (!CALM.includes(mood)) {
          eyes.style.transform = "";
          gaze = 0;
        }
      }
      if (holdMs) resetTimer = setTimeout(() => api.setMood("idle"), holdMs);
    },
    poke() {
      svg.classList.remove("poked");
      void svg.getBBox();
      svg.classList.add("poked");
      setTimeout(() => svg.classList.remove("poked"), 600);
    },
  };
  svg.addEventListener("click", () => {
    if (mood === "sleep") api.setMood("idle");
    if (stage && !still.matches) api.act(PLAY.click[Math.floor(Math.random() * PLAY.click.length)]);
    else api.poke();
  });
  // Marc stands still when idle, apart from a quick blink every few seconds.
  const blink = () => {
    setTimeout(blink, 3500 + Math.random() * 4500);
    if (mood !== "idle" || act || still.matches || document.hidden || svg.classList.contains("walking")) return;
    for (const [name, g] of Object.entries(eyeSets)) g.style.display = name === "closed" ? "" : "none";
    setTimeout(showEyes, 130);
  };
  setTimeout(blink, 3000);
  // Once in a while, Marc does something fun, then goes back to standing still.
  if (stage) {
    let last = "";
    const play = () => {
      setTimeout(play, 45_000 + Math.random() * 45_000);
      if (document.hidden || act || !container.getClientRects().length) return;
      const list = mood === "idle" ? PLAY.idle : ["working", "thinking"].includes(mood) && svg.classList.contains("has-pc") && Math.random() < 0.5 ? PLAY.busy : [];
      const options = list.filter((x) => x !== last || list.length === 1);
      if (options.length) api.act((last = options[Math.floor(Math.random() * options.length)]));
    };
    setTimeout(play, 45_000);
  }
  return api;
}
