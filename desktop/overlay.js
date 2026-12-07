// What you see while Marc uses your Mac: a bar at the top of the screen with
// Marc (animated) and "Marc in charge", an orange outline around the window
// Marc is using, and Marc's orange square cursor, which glides smoothly to
// every spot before Marc clicks or types. It never takes clicks, and it's
// hidden from screen pictures so Marc never sees itself. While it's showing,
// esc stops Marc. Using the mouse yourself doesn't stop Marc: he waits until
// you've let go of it, then carries on.
import { BrowserWindow, screen, globalShortcut } from "electron";

// Marc's drawings, the same as Forge's mascot (web/buddy.js). # outline · o white · + shade
const FRAMES = {
  a: [2, ["..######..", ".#oooooo#.", "#oooooooo#", "#oooooooo#", "#oooooooo#", "#+oooooo+#", ".#++++++#.", "..######..", "..#++++#..", "..#oooo#..", "..#oooo#..", "..#oo#+#..", "..#oo#+#..", "..######.."]],
  b: [2, ["..######..", ".#oooooo#.", "#oooooooo#", "#oooooooo#", "#oooooooo#", "#oooooooo#", "#+oooooo+#", ".#++++++#.", "..######..", "..#++++#..", "..#oooo#..", "..#oo#+#..", "..#oo#+#..", "..######.."]],
  c: [3, ["..######..", ".#oooooo#.", "#oooooooo#", "#oooooooo#", "#oooooooo#", "#+oooooo+#", ".#++++++#.", "..######..", "..#++++#..", "..#oooo#..", "..#oo#+#..", "..#oo#+#..", "..######.."]],
};

export const OVERLAY_PAGE = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font:600 14px -apple-system,"Avenir Next",sans-serif;cursor:none;-webkit-font-smoothing:antialiased}
#bar{position:absolute;top:40px;left:50%;transform:translate(-50%,-140%);transition:transform .45s cubic-bezier(.2,.9,.3,1.2);background:#0a0a0a;color:#fff;border-radius:20px;padding:8px 20px 8px 8px;display:flex;gap:12px;align-items:center;box-shadow:0 8px 28px rgba(0,0,0,.35),0 0 0 2px #ff5a1f;white-space:nowrap}
#bar.on{transform:translate(-50%,0)}
#tile{width:54px;height:58px;flex:none;background:#ff5a1f;border-radius:12px;display:grid;place-items:center;overflow:hidden}
#marc{width:46px;height:54px}
#marc .o{fill:#0a0a0a}#marc .f{fill:#fff}#marc .s{fill:#d9d9d9}#marc .e{fill:#0a0a0a}
#marc .body{transform-origin:50% 100%;transform-box:fill-box}
#marc.busy .body{animation:hop .5s ease-in-out infinite}
@keyframes hop{50%{transform:translateY(-1.2px)}}
#marc .hand{fill:#fff;stroke:#0a0a0a;stroke-width:.35;transform-box:fill-box;transform-origin:50% 50%}
#marc.busy .hand.l{animation:tap .32s steps(2) infinite}#marc.busy .hand.r{animation:tap .32s steps(2) infinite .16s}
@keyframes tap{50%{transform:translateY(1px)}}
#txt{display:flex;flex-direction:column;gap:3px}
#top{display:flex;gap:10px;align-items:center}
#pill{background:#ff5a1f;color:#fff;font-size:11.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:3px 9px;border-radius:9px}
#mode{font-size:11px;color:#ff9a6f;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
#msg{font-size:15px}
#sub{font-size:12px;font-weight:500;color:#bdbdbd;display:flex;gap:8px;align-items:center}
#sub i{width:8px;height:8px;background:#ff5a1f;animation:bl 1s steps(2) infinite}@keyframes bl{50%{opacity:.3}}
kbd{font:700 11px -apple-system,sans-serif;background:#2a2a2a;border:1px solid #444;border-radius:4px;padding:0 5px;color:#fff}
#box{position:absolute;border:4px solid #ff5a1f;border-radius:12px;display:none;box-shadow:0 0 0 2px rgba(255,90,31,.25);transition:left .35s,top .35s,width .35s,height .35s}
#cur{position:absolute;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;background:#ff5a1f;border-radius:4px;box-shadow:0 0 0 3px #fff,0 6px 18px rgba(0,0,0,.35);display:none;will-change:transform}
#cur.press{animation:press .28s ease-out}@keyframes press{40%{scale:.7}}
#ring{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;border:3px solid #ff5a1f;border-radius:6px;opacity:0;pointer-events:none}
#ring.go{animation:ring .5s ease-out}@keyframes ring{0%{opacity:.9;scale:1}100%{opacity:0;scale:3}}
#tag{position:absolute;left:0;top:0;background:#ff5a1f;color:#fff;font-size:12.5px;font-weight:700;padding:3px 9px;border-radius:10px;display:none;will-change:transform;box-shadow:0 2px 8px rgba(0,0,0,.25)}
#cur.wait{animation:pulse 1.2s ease-in-out infinite}@keyframes pulse{50%{box-shadow:0 0 0 3px #fff,0 0 0 10px rgba(255,90,31,.35)}}
</style>
<div id="box"></div><div id="ring"></div><div id="cur"></div><div id="tag"></div>
<div id="bar"><div id="tile"><svg id="marc" viewBox="0 0 16 18" shape-rendering="crispEdges"></svg></div><div id="txt"><div id="top"><span id="pill">Marc in charge</span><span id="mode"></span></div><div id="msg"></div><div id="sub"><i></i><span id="what"></span><span>· press <kbd>esc</kbd> to stop</span></div></div></div>
<script>
const $=(id)=>document.getElementById(id);
const FRAMES=__FRAMES__;
// Marc: each drawing is drawn once, and only one shows at a time.
const svg=$("marc");const NS="http://www.w3.org/2000/svg";
const body=document.createElementNS(NS,"g");body.setAttribute("class","body");svg.append(body);
const frames={};
for(const [k,[top,rows]] of Object.entries(FRAMES)){const g=document.createElementNS(NS,"g");g.style.display="none";
 rows.forEach((row,y)=>{for(let x=0;x<row.length;x++){const m=row[x];if(m===".")continue;const r=document.createElementNS(NS,"rect");
  r.setAttribute("x",x+3);r.setAttribute("y",y+top);r.setAttribute("width",1.04);r.setAttribute("height",1.04);r.setAttribute("class",m==="#"?"o":m==="o"?"f":"s");g.append(r)}});
 body.append(g);frames[k]={g,top}}
const eyes=document.createElementNS(NS,"g");body.append(eyes);
function eye(open){eyes.innerHTML="";const list=open?[[7,5,1,2],[10,5,1,2]]:[[6,6,2,1],[9,6,2,1]];for(const[x,y,w,h]of list){const r=document.createElementNS(NS,"rect");r.setAttribute("x",x);r.setAttribute("y",y);r.setAttribute("width",w);r.setAttribute("height",h);r.setAttribute("class","e");eyes.append(r)}}
for(const side of ["l","r"]){const c=document.createElementNS(NS,"rect");c.setAttribute("class","hand "+side);c.setAttribute("x",side==="l"?1.2:12.8);c.setAttribute("y",11);c.setAttribute("width",2);c.setAttribute("height",2);c.setAttribute("rx",.9);body.append(c)}
// The animation's order: a a b c c a a b, 80 ms each, with a blink now and then.
const ORDER="aabccaab";let step=0,blinkAt=Date.now()+2500,look=0;
setInterval(()=>{const k=ORDER[step++%ORDER.length];for(const n in frames)frames[n].g.style.display=n===k?"":"none";
 const dy=frames[k].top-2;const now=Date.now();const blink=now>blinkAt&&now<blinkAt+160;if(now>blinkAt+160)blinkAt=now+2000+Math.random()*3000;
 eye(!blink);eyes.setAttribute("transform","translate("+look+" "+dy+")")},80);
function banner(app,auto){$("msg").textContent="Marc is controlling your computer for now";$("mode").textContent=auto?"auto · asks twice before anything final":"asks before anything final";$("what").textContent="using "+app;$("bar").classList.add("on");$("marc").classList.add("busy")}
function status(t){$("what").textContent=t}
function off(){$("bar").classList.remove("on");$("cur").style.display="none";$("tag").style.display="none";$("box").style.display="none"}
function outline(b){const s=$("box");if(!b){s.style.display="none";return}Object.assign(s.style,{display:"block",left:b.x-6+"px",top:b.y-6+"px",width:b.w+4+"px",height:b.h+4+"px"})}
// Marc's cursor glides along an eased path, the same one the real pointer takes.
let pos=null,anim=0;
const ease=(t)=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
function place(x,y){$("cur").style.transform="translate("+x+"px,"+y+"px)";$("tag").style.transform="translate("+(x+18)+"px,"+(y+16)+"px)";look=x<innerWidth/2-200?-1:x>innerWidth/2+200?1:0}
function glide(x,y,ms,tag,wait){const c=$("cur"),g=$("tag");c.style.display="block";g.style.display="block";g.textContent=tag;c.classList.toggle("wait",!!wait);
 const from=pos||{x:x,y:y};pos={x:x,y:y};cancelAnimationFrame(anim);const t0=performance.now()+40;
 const tick=(now)=>{const k=Math.min(1,Math.max(0,(now-t0)/Math.max(ms,1)));const e=ease(k);place(from.x+(x-from.x)*e,from.y+(y-from.y)*e);
  if(k<1)anim=requestAnimationFrame(tick);else if(!wait&&tag!=="your turn"){c.classList.remove("press");void c.offsetWidth;c.classList.add("press");const r=$("ring");r.style.left=x+"px";r.style.top=y+"px";r.classList.remove("go");void r.offsetWidth;r.classList.add("go")}};
 anim=requestAnimationFrame(tick)}
</script>`.replace("__FRAMES__", JSON.stringify(FRAMES));

// How long a glide takes: longer for longer trips, so it always looks smooth.
export const glideMs = (from, to) => (from ? Math.round(Math.min(1100, Math.max(260, 220 + Math.hypot(to.x - from.x, to.y - from.y) * 0.55))) : 260);

export function createOverlay({ onStop, capturable = false }) {
  let win = null;
  let active = false;
  let paused = false;
  let expected = null; // where Marc last put the pointer
  let graceUntil = 0;
  let before = null; // where it was, while Marc is still moving it
  let beforeUntil = 0;
  let timer = null;
  let origin = { x: 0, y: 0 };

  const ensure = () => {
    if (win && !win.isDestroyed()) return win;
    const d = screen.getPrimaryDisplay();
    origin = { x: d.bounds.x, y: d.bounds.y };
    win = new BrowserWindow({
      ...d.bounds, transparent: true, frame: false, hasShadow: false, focusable: false, skipTaskbar: true, resizable: false, movable: false,
      show: false, enableLargerThanScreen: true, webPreferences: { sandbox: true, contextIsolation: true, javascript: true },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setIgnoreMouseEvents(true);
    if (!capturable) win.setContentProtection(true); // left out of screen pictures, so Marc sees only the app
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(OVERLAY_PAGE));
    return win;
  };
  const run = (fn, ...args) => {
    const w = ensure();
    const code = `${fn}(${args.map((a) => JSON.stringify(a)).join(",")})`;
    const go = () => w.webContents.executeJavaScript(code).catch(() => {});
    w.webContents.isLoading() ? w.webContents.once("did-finish-load", go) : go();
  };
  const stop = (why) => {
    if (!active) return;
    onStop(why);
  };
  // Notices when the user moves the mouse (not Marc), so Marc can wait for them.
  let last = null;
  let userMovedAt = 0;
  const watch = () => {
    if (!active) return;
    const p = screen.getCursorScreenPoint();
    const moved = last && Math.hypot(p.x - last.x, p.y - last.y) > 3;
    last = p;
    if (moved && !paused && Date.now() >= graceUntil) {
      userMovedAt = Date.now();
      expected = p; // Marc's next glide starts from where the user left the pointer
    }
  };
  // Marc is about to move the pointer itself for ms: don't mistake that for the user.
  const moving = (x, y, ms) => {
    before = expected;
    beforeUntil = Date.now() + ms + 4000;
    graceUntil = Math.max(graceUntil, Date.now() + ms + 400);
    expected = { x, y };
  };

  return {
    show({ app, auto = false }) {
      ensure();
      run("banner", app, auto);
      if (active) return;
      active = true;
      paused = false;
      expected = screen.getCursorScreenPoint();
      graceUntil = Date.now() + 800;
      try {
        globalShortcut.register("Escape", () => stop("you pressed esc"));
      } catch {}
      timer = setInterval(watch, 120);
      win.showInactive();
    },
    status(text) {
      if (active) run("status", String(text).slice(0, 80));
    },
    outline(b) {
      run("outline", b && { x: b.x - origin.x, y: b.y - origin.y, w: b.w, h: b.h });
    },
    // Starts the glide to (x, y) and says how long it takes, so the real pointer can match it.
    cursor(x, y, tag = "Marc") {
      const from = expected || screen.getCursorScreenPoint();
      const ms = glideMs(from, { x, y });
      moving(x, y, ms);
      run("glide", x - origin.x, y - origin.y, ms, tag, tag !== "Marc");
      return ms;
    },
    // A drag: the cursor carries something from where it is to (x, y).
    drag(x, y) {
      const ms = Math.max(700, glideMs(expected, { x, y }) + 300);
      moving(x, y, ms + 600);
      run("glide", x - origin.x, y - origin.y, ms, "Marc", false);
      return ms;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      expected = screen.getCursorScreenPoint();
      graceUntil = Date.now() + 1200;
    },
    moved: () => null, // using the mouse never stops Marc: only esc does
    // Waits until the user hasn't touched the mouse for a moment (at most 30 seconds).
    async settle() {
      const t0 = Date.now();
      if (Date.now() - userMovedAt > 900) return;
      run("status", "waiting while you use the mouse");
      while (active && Date.now() - userMovedAt < 900 && Date.now() - t0 < 30_000) await new Promise((r) => setTimeout(r, 150));
    },
    hide() {
      active = false;
      clearInterval(timer);
      try {
        globalShortcut.unregister("Escape");
      } catch {}
      if (win && !win.isDestroyed()) {
        run("off");
        win.hide();
      }
    },
  };
}
