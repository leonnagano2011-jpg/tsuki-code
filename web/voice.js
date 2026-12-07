// Voice mode: listens, sends what it heard as a message, and reads the reply out
// loud. The microphone is only on while it's your turn to talk.
import { SpeechFinder, Sentences, matchWake } from "./voice-core.js";

const SILENT_MS = 2 * 60_000; // turn off if nobody talks for this long
const WAKE_SILENT_MS = 25_000; // after "Hey Marc", go back to waiting sooner
const WAKE_LONGEST = 12 * 16000; // longer talk (a video, a meeting) isn't checked for "Hey Marc"
const LABEL = {
  starting: "Getting ready",
  listening: "Listening. Go ahead and talk",
  hearing: "I can hear you",
  understanding: "Working out what you said",
  thinking: "Marc is thinking",
  speaking: "Marc is talking",
  waiting: "Say “Hey Marc” to talk",
  waking: "Was that “Hey Marc”?",
};

export function createVoice({ panel, button, token, send, isBusy, toast, onMac = true, onMode = () => {}, onLevel = () => {} }) {
  const $ = (name) => panel.querySelector(`[data-v="${name}"]`);
  const finder = new SpeechFinder();
  const sentences = new Sentences();
  let mode = "off";
  let mic = null; // { stream, context }
  let awake = null; // keeps a phone's screen on
  let speaker = null;
  let playing = null;
  let queue = []; // sentences waiting to be said
  let talking = false;
  let run = 0; // changes whenever voice mode stops, so late answers are ignored
  let speech = 0; // changes whenever talking is skipped
  let lastHeard = 0;
  let japanese = false;
  try { japanese = localStorage.getItem("forge-voice-ja") === "1"; } catch {}
  let patience = null; // says something if the reply is slow
  let expecting = null; // a timer, from sending your words until Marc has answered
  // "Hey Marc": on this Mac, Forge can wait for Marc's name instead of a click.
  let wake = false;
  try { wake = onMac && localStorage.getItem("forge-heymarc") === "1"; } catch {}
  let chat = 0; // changes whenever a conversation goes back to waiting
  let wakeErrorAt = 0;

  function show(next) {
    mode = next;
    onMode(next);
    panel.hidden = next === "off";
    button.classList.toggle("on", next !== "off");
    button.setAttribute("aria-pressed", String(next !== "off"));
    panel.dataset.mode = next;
    $("state").textContent = LABEL[next] || "";
    $("skip").hidden = next !== "speaking";
    $("end").textContent = next === "waiting" || next === "waking" ? "turn off" : "end";
    panel.classList.toggle("waiting", next === "waiting" || next === "waking");
    const on = next === "listening" || next === "hearing" || next === "waiting";
    for (const t of mic?.stream.getAudioTracks() || []) t.enabled = on;
    if (!on) {
      finder.reset();
      $("level").style.transform = "scaleX(0)";
    }
  }

  async function call(path, body, raw = false) {
    const res = await fetch(path, { method: "POST", headers: { "x-forge-token": token() || "", "content-type": raw ? "application/octet-stream" : "application/json" }, body: raw ? body : JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Voice didn't work.");
    return res;
  }

  async function start(standby = false) {
    if (mode !== "off") return;
    const mine = ++run;
    sentences.reset();
    queue = [];
    $("heard").textContent = "";
    show("starting");
    let stream;
    let context;
    let output;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Voice needs the secure (https) link on this device.");
      // Safari only allows sound that's set up during the tap itself, before any waiting.
      context = new AudioContext();
      output = new AudioContext();
      const ready = Promise.all([context.resume(), output.resume()]);
      ready.catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      if (mine !== run) throw null;
      for (const t of stream.getAudioTracks()) t.enabled = false;
      mic = { stream, context };
      speaker = output;
      await Promise.race([ready, new Promise((_, no) => setTimeout(() => no(new Error("Sound couldn't start. Tap the microphone button again.")), 8000))]);
      await context.audioWorklet.addModule("/voice-worklet.js");
      if (mine !== run) throw null;
      // The voice models load while you're already talking. While only waiting for
      // "Hey Marc", they load the first time something is said instead.
      if (!standby) call("/api/voice/start", { japanese }).catch((err) => { if (mine === run) stop(err.message); });
      const pieces = new AudioWorkletNode(context, "pieces", { numberOfOutputs: 0 });
      pieces.port.onmessage = (ev) => heard(ev.data);
      context.createMediaStreamSource(stream).connect(pieces);
      for (const t of stream.getAudioTracks()) t.onended = () => { if (mine === run) stop("The microphone was disconnected, so voice mode is off."); };
      context.onstatechange = () => {
        // A phone call, for example, can take over the microphone.
        if (mine === run && context.state !== "running") stop("Something else is using the sound, so voice mode is off.");
      };
      if (!onMac) navigator.wakeLock?.request("screen").then((lock) => (mine === run ? (awake = lock) : lock.release()), () => {});
      mode = "ready";
      if (standby) show("waiting");
      else next();
    } catch (err) {
      for (const t of stream?.getTracks() || []) t.stop();
      for (const c of [context, output]) if (c && c.state !== "closed") c.close().catch(() => {});
      if (!err || mine !== run) return; // turned off while starting
      stop();
      toast(
        err.name === "NotFoundError" ? onMac ? "No microphone found. Connect one to this Mac, then try again." : "No microphone found on this device."
        : err.name === "NotAllowedError" && !onMac ? "The microphone isn't allowed. In Safari, open the page menu, tap Website Settings, set Microphone to Allow, then try again."
        : err.name === "NotAllowedError" ? "Tsuki Code can't use the microphone. Allow it in System Settings → Privacy & Security → Microphone, then reopen Tsuki Code."
        : err.message,
      );
    }
  }

  function stop(why) {
    if (mode === "off") return;
    run++;
    chat++;
    expect(false);
    waitKindly(false);
    hush();
    for (const t of mic?.stream.getTracks() || []) t.stop();
    for (const c of [mic?.context, speaker]) {
      if (!c) continue;
      c.onstatechange = null;
      if (c.state !== "closed") c.close().catch(() => {});
    }
    awake?.release().catch(() => {});
    mic = speaker = awake = null;
    show("off");
    call("/api/voice/stop", {}).catch(() => {});
    if (why) toast(why);
  }

  // Forge takes a moment to say Marc is busy, so don't listen again too early.
  function expect(on) {
    clearTimeout(expecting);
    const mine = run;
    expecting = on ? setTimeout(() => { if (mine !== run) return; expecting = null; next(); }, 10_000) : null;
  }

  // If nothing's been said after a few seconds, say something short. These never
  // claim that any work has been done.
  const HOLD_ON = { en: ["Okay, let me work on that.", "Sure, give me a moment.", "Hmm, let me think."], ja: ["はい、少し待ってくださいね。", "わかりました。少々お待ちください。", "うーん、ちょっと考えますね。"] };
  let turnNumber = 0;
  function waitKindly(on = true) {
    clearTimeout(patience);
    const mine = run;
    const list = HOLD_ON[japanese ? "ja" : "en"];
    patience = on ? setTimeout(() => { if (mine === run && !talking && !queue.length && mode !== "listening") say([list[turnNumber++ % list.length]]); }, 2600) : null;
  }

  // After a conversation started with "Hey Marc", go back to waiting for his name.
  function rest() {
    chat++;
    expect(false);
    waitKindly(false);
    hush();
    $("heard").textContent = "";
    show("waiting");
  }

  // Whose turn is it?
  function next() {
    if (["off", "starting", "understanding", "waiting", "waking"].includes(mode)) return;
    if (talking || queue.length) return show("speaking");
    if (isBusy() || expecting) return show("thinking");
    if (mode !== "listening" && mode !== "hearing") {
      lastHeard = Date.now();
      show("listening");
    }
  }

  function heard(piece) {
    if (mode === "waiting") {
      // Only Marc's name counts. Nothing is sent anywhere unless it starts with it.
      if (isBusy()) return finder.reset(); // a typed message is being worked on
      const result = finder.push(piece);
      $("level").style.transform = `scaleX(${Math.min(1, finder.level * 8)})`;
      if (result?.sound) checkWake(result.sound);
      return;
    }
    if (mode !== "listening" && mode !== "hearing") return;
    if (isBusy()) return next(); // a typed message has started
    const result = finder.push(piece);
    const loud = Math.min(1, finder.level * 8);
    $("level").style.transform = `scaleX(${loud})`;
    onLevel(loud);
    if (result === "start") show("hearing");
    else if (result === "cancel") show("listening");
    else if (result?.sound) understand(result.sound);
    else if (mode === "listening" && wake && Date.now() - lastHeard > WAKE_SILENT_MS) rest();
    else if (mode === "listening" && Date.now() - lastHeard > SILENT_MS) stop("Voice mode turned off after 2 minutes of silence.");
  }

  async function checkWake(sound) {
    if (sound.length > WAKE_LONGEST) return;
    const mine = run;
    const conv = chat;
    show("waking");
    let text = "";
    try {
      ({ text } = await (await call("/api/voice/listen", sound.buffer, true)).json());
    } catch (err) {
      if (mine !== run || conv !== chat) return;
      // Say why once in a while (the models may be busy making a video), not every time.
      if (Date.now() - wakeErrorAt > 5 * 60_000) { wakeErrorAt = Date.now(); toast(`“Hey Marc” couldn't listen just now. ${err.message}`); }
      return show("waiting");
    }
    if (mine !== run || conv !== chat) return;
    const m = matchWake(text);
    if (!m || isBusy()) return show("waiting");
    japanese = /[぀-ヿ一-鿿]/.test(text);
    try { localStorage.setItem("forge-voice-ja", japanese ? "1" : "0"); } catch {}
    call("/api/voice/start", { japanese }).catch(() => {}); // gets the chat model ready too
    lastHeard = Date.now();
    if (m.rest) return send0(m.rest);
    show("listening");
    say([japanese ? "はい？" : "Yes?"]);
  }

  async function understand(sound) {
    const mine = run;
    show("understanding");
    try {
      const { text } = await (await call("/api/voice/listen", sound.buffer, true)).json();
      if (mine !== run) return;
      if (text) return send0(text);
    } catch (err) {
      if (mine !== run) return;
      toast(err.message);
    }
    show("listening");
  }

  // Sends what you said as a message. Marc's reply is read out as it arrives.
  async function send0(text) {
    const mine = run;
    const conv = chat;
    show("understanding");
    try {
      {
        $("heard").textContent = `You said: ${text}`;
        japanese = /[぀-ヿ一-鿿]/.test(text);
        try { localStorage.setItem("forge-voice-ja", japanese ? "1" : "0"); } catch {}
        sentences.reset();
        expect(true);
        waitKindly();
        await send(text);
        if (mine !== run || conv !== chat) return;
        // The reply is on its way. Its events decide what happens next.
        mode = "sent";
        return next();
      }
    } catch (err) {
      if (mine !== run || conv !== chat) return;
      expect(false);
      waitKindly(false);
      if (err.needsOnline) return stop("This conversation has attached files, so send your first message by typing. Tsuki Code will ask before anything goes online.");
      toast(err.message);
    }
    show("listening");
  }

  function say(list) {
    if (mode === "off" || !list.length) return;
    clearTimeout(patience);
    queue.push(...list);
    if (!talking) talk();
  }

  // Prepares the next sentence while the current one is playing, so there are no long gaps.
  async function talk() {
    const mine = run;
    const turn = speech;
    const live = () => mine === run && turn === speech;
    let spoken = 0;
    const fetchNext = () => {
      let text = queue.shift();
      if (!text) return null;
      // Sentences said together flow better than one at a time. The first one still
      // goes by itself, so Marc can start sooner.
      const kana = (t) => /[\u3040-\u30ff]/.test(t);
      while (spoken++ > 0 && queue.length && text.length + queue[0].length < 200 && kana(text) === kana(queue[0])) text += (kana(text) ? "" : " ") + queue.shift();
      const sound = call("/api/voice/say", { text }).then((r) => r.arrayBuffer()).then((b) => (live() ? speaker.decodeAudioData(b) : null));
      sound.catch(() => {});
      return sound;
    };
    talking = true;
    if (mode !== "understanding") show("speaking");
    try {
      let ready = fetchNext();
      while (ready && live()) {
        const sound = await ready.catch(() => null); // the words are still on screen
        ready = fetchNext();
        if (sound && live()) await play(sound);
        ready ??= fetchNext();
      }
    } finally {
      if (live()) {
        talking = false;
        next();
      }
    }
  }

  function play(sound) {
    return new Promise((done) => {
      const source = speaker.createBufferSource();
      source.buffer = sound;
      source.connect(speaker.destination);
      source.onended = done;
      playing = source;
      source.start();
    });
  }

  function hush() {
    speech++;
    queue = [];
    talking = false;
    sentences.reset();
    try { playing?.stop(); } catch {}
    playing = null;
  }

  // Events from Forge. Only new ones: old messages are never read out.
  function event(e) {
    // While only waiting for "Hey Marc", typed conversations aren't read out.
    if (mode === "off" || mode === "waiting" || mode === "waking" || e.agent === "worker") return;
    if (["idle", "error", "stopped", "cleared"].includes(e.type)) {
      expect(false);
      waitKindly(false);
    }
    if (e.type === "user") {
      sentences.reset();
      if (mode !== "understanding") next();
    } else if (e.type === "text_delta") say(sentences.push(e.text));
    else if (e.type === "block_stop") say(sentences.flush());
    else if (e.type === "approval") say([japanese ? "画面で確認をお願いします。" : "I need your OK on the screen."]);
    else if (e.type === "error") {
      sentences.reset();
      say([japanese ? "うまくいきませんでした。画面をご覧ください。" : "Something went wrong. Please check the screen."]);
    } else if (e.type === "stopped" || e.type === "cleared") hush();
    else if (e.type === "idle") say(sentences.flush());
  }

  // Turns "Hey Marc" on or off. It only works in Forge on this Mac.
  function setWake(on) {
    wake = onMac && on;
    try { localStorage.setItem("forge-heymarc", wake ? "1" : "0"); } catch {}
    if (wake && mode === "off") start(true);
    else if (!wake && (mode === "waiting" || mode === "waking")) stop();
    return wake;
  }
  // Starts waiting when Forge opens, once sound is allowed to start.
  let resumed = false;
  function resume() {
    if (!wake || mode !== "off" || resumed) return;
    resumed = true; // once per page: if the microphone isn't allowed, don't keep asking
    const test = new AudioContext();
    const ok = test.state === "running";
    test.close().catch(() => {});
    if (ok) return start(true);
    const go = () => { document.removeEventListener("pointerdown", go, true); if (wake && mode === "off") start(true); };
    document.addEventListener("pointerdown", go, true);
  }

  button.onclick = () => {
    if (mode === "off") return start();
    if (mode === "waiting" || mode === "waking") { chat++; lastHeard = Date.now(); return show("listening"); }
    return wake ? rest() : stop();
  };
  $("end").onclick = () => (mode === "waiting" || mode === "waking" ? (setWake(false), toast("“Hey Marc” is off.")) : wake ? rest() : stop());
  $("skip").onclick = () => { hush(); next(); };
  window.addEventListener("pagehide", () => stop());
  // Never keep a phone's microphone on in the background.
  if (!onMac) document.addEventListener("visibilitychange", () => { if (document.hidden) stop("Voice mode turned off because you left Tsuki Code."); });
  return { event, changed: next, stop, setWake, resume, get wake() { return wake; }, get on() { return mode !== "off" && mode !== "waiting" && mode !== "waking"; } };
}
