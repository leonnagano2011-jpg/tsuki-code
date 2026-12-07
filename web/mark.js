// Mark part of a picture with a finger or mouse, and say how to change it.

// Two points on the screen -> left, top, right and bottom, in thousandths of the picture.
export function toBox(rect, a, b) {
  const part = (v, start, size) => Math.round(Math.max(0, Math.min(1, (v - start) / size)) * 1000);
  const x = [part(a.x, rect.left, rect.width), part(b.x, rect.left, rect.width)].sort((p, q) => p - q);
  const y = [part(a.y, rect.top, rect.height), part(b.y, rect.top, rect.height)].sort((p, q) => p - q);
  return [x[0], y[0], x[1], y[1]];
}
export const bigEnough = ([x0, y0, x1, y1]) => x1 - x0 >= 20 && y1 - y0 >= 20;

export function openMarker({ src, path, send }) {
  const dialog = document.createElement("dialog");
  dialog.className = "marker";
  dialog.tabIndex = -1;
  dialog.innerHTML = `
    <form class="marker-form">
      <p class="marker-help" role="status">Drag a box around the part to change.</p>
      <div class="marker-area"><div class="marker-picture"><img draggable="false" alt="Picture to mark" /><div class="marker-box" hidden></div></div></div>
      <input class="marker-text" maxlength="600" placeholder="What should change? For example: make it pink" aria-label="What should change?" />
      <div class="marker-buttons"><button type="button" class="btn" data-m="cancel">cancel</button><button type="submit" class="btn solid" disabled>change this part</button></div>
    </form>`;
  const $ = (q) => dialog.querySelector(q);
  const img = $("img");
  const frame = $(".marker-box");
  const text = $(".marker-text");
  const go = $("[type=submit]");
  let start = null;
  let box = null;
  let sending = false;
  const ready = () => { go.disabled = sending || !box || !text.value.trim(); };
  const draw = (b) => {
    const [x0, y0, x1, y1] = b.map((v) => v / 10);
    Object.assign(frame.style, { left: `${x0}%`, top: `${y0}%`, width: `${x1 - x0}%`, height: `${y1 - y0}%` });
    frame.hidden = false;
  };
  const picture = $(".marker-picture");
  picture.onpointerdown = (ev) => {
    if (!ev.isPrimary || (ev.pointerType === "mouse" && ev.button !== 0) || !img.naturalWidth) return;
    ev.preventDefault();
    text.blur(); // hides the phone's keyboard, so the whole picture fits
    start = { x: ev.clientX, y: ev.clientY };
    picture.setPointerCapture(ev.pointerId);
  };
  picture.onpointermove = (ev) => {
    if (start && ev.isPrimary) draw(toBox(img.getBoundingClientRect(), start, { x: ev.clientX, y: ev.clientY }));
  };
  const finish = (ev) => {
    if (!start || !ev.isPrimary) return;
    const next = toBox(img.getBoundingClientRect(), start, { x: ev.clientX, y: ev.clientY });
    start = null;
    if (ev.type === "pointerup" && bigEnough(next)) {
      box = next;
      $(".marker-help").textContent = "Now say what should change. Drag again to mark a different part.";
    } else if (ev.type === "pointerup" && !box) $(".marker-help").textContent = "That's too small. Drag a bigger box.";
    if (box) draw(box);
    else frame.hidden = true;
    ready();
  };
  picture.onpointerup = picture.onpointercancel = finish;
  text.oninput = ready;
  img.onerror = () => { $(".marker-help").textContent = `${path} has been moved or deleted.`; };
  $("[data-m=cancel]").onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  $("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (go.disabled) return;
    sending = true;
    ready();
    try {
      await send(text.value.trim(), { path, box });
      dialog.close();
    } catch (err) {
      $(".marker-help").textContent = err.message;
      sending = false;
      ready();
    }
  };
  img.src = src;
  document.body.append(dialog);
  dialog.showModal();
  dialog.focus(); // not the text box, so a phone's keyboard stays closed for now
}
