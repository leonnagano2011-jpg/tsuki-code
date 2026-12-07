// Forge motion kit: scroll effects with no other code needed.
// Add attributes to your HTML (see forge-motion.css for the looks):
//   data-reveal="up|left|right|scale|fade|clip"   appears as you scroll to it
//   data-delay="200"                              waits (milliseconds)
//   data-stagger                                  on a parent: its data-reveal children appear one by one
//   data-split                                    on a heading: words rise one by one
//   data-parallax-frame > img data-parallax="0.15" photo drifts inside its frame (give the frame a height)
//   data-scene > data-pin                         pinned scene; use var(--progress) (0 to 1) in CSS
(() => {
  const root = document.documentElement;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  if (calm.matches || !("IntersectionObserver" in window)) return;

  const start = () => {
    for (const parent of document.querySelectorAll("[data-stagger]")) {
      [...parent.children].filter((c) => c.hasAttribute("data-reveal")).forEach((c, i) => c.style.setProperty("--fm-i", Math.min(i, 8)));
    }
    for (const el of document.querySelectorAll("[data-delay]")) el.style.setProperty("--fm-delay", `${Number(el.dataset.delay) || 0}ms`);

    // Wrap words but keep the spaces and any inner tags, so text still reads, copies and wraps normally.
    for (const el of document.querySelectorAll("[data-split]")) {
      let count = 0;
      const texts = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) texts.push(walker.currentNode);
      for (const node of texts) {
        const parts = document.createDocumentFragment();
        for (const piece of node.data.split(/(\s+)/)) {
          if (!piece.trim()) { parts.append(piece); continue; }
          const word = document.createElement("span");
          const inner = document.createElement("span");
          word.className = "fm-word";
          inner.textContent = piece;
          inner.style.setProperty("--fm-w", Math.min(count++, 14));
          word.append(inner);
          parts.append(word);
        }
        node.replaceWith(parts);
      }
    }

    root.classList.add("fm-on");
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        // Also show anything already scrolled past (for example after a jump link).
        if (!e.isIntersecting && e.boundingClientRect.top > 0) continue;
        e.target.classList.add("fm-in");
        seen.unobserve(e.target);
      }
    }, { rootMargin: "0px 0px -8% 0px" });
    // Wait one frame so the starting position is drawn before it animates.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const el of document.querySelectorAll("[data-reveal], [data-split]")) seen.observe(el);
    }));

    const drifting = [...document.querySelectorAll("[data-parallax]")].map((el) => ({ el, box: el.closest("[data-parallax-frame]") || el.parentElement, speed: Math.max(-0.3, Math.min(0.3, Number(el.dataset.parallax) || 0.15)) }));
    const scenes = [...document.querySelectorAll("[data-scene]")];
    let queued = false;
    const draw = () => {
      queued = false;
      const h = innerHeight;
      // Measure everything first, then change it, to keep scrolling smooth.
      const moves = drifting.map((d) => ({ d, r: d.box.getBoundingClientRect() })).filter(({ r }) => r.bottom > -100 && r.top < h + 100);
      const steps = scenes.map((s) => ({ s, r: s.getBoundingClientRect() }));
      for (const { d, r } of moves) {
        const limit = r.height * 0.095; // never shows the photo's edge
        const y = (r.top + r.height / 2 - h / 2) * -d.speed;
        d.el.style.setProperty("--fm-y", `${Math.max(-limit, Math.min(limit, y)).toFixed(1)}px`);
      }
      for (const { s, r } of steps) s.style.setProperty("--progress", Math.max(0, Math.min(1, -r.top / Math.max(1, r.height - h))).toFixed(4));
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    addEventListener("scroll", queue, { passive: true });
    addEventListener("resize", queue);
    addEventListener("load", queue);
    draw();
    // If the visitor turns on reduced motion later, stop everything at once.
    calm.addEventListener("change", () => {
      if (!calm.matches) return;
      removeEventListener("scroll", queue);
      removeEventListener("resize", queue);
      removeEventListener("load", queue);
      seen.disconnect();
      root.classList.remove("fm-on");
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
