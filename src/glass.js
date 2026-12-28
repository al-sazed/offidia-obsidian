// Liquid glass motion: spring-driven lens, springy presses, pointer reflections and edge refraction.
// Does nothing unless <html> has the og-glass class.
(() => {
  const root = document.documentElement;
  const SURFACES = ".menu,.dbpop,.texpop,.fmtbar,.modal,.toast";
  const LENS = ".side-btn,.tnode,.side-more,.menu .item,.st-item,.tb-btn,.share-btn";
  const PRESS = ".tb-btn,.share-btn,.mode-btn,.side-btn,.tpl-chip,.empty-hint button,.menu .item,.tnode";
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const on = () => root.classList.contains("og-glass");

  // Damped spring sampled into a CSS linear() easing.
  const spring = (() => {
    const damping = .55, omega = 17, wd = omega * Math.sqrt(1 - damping * damping), points = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40 * .6;
      points.push((1 - Math.exp(-damping * omega * t) * (Math.cos(wd * t) + damping * omega / wd * Math.sin(wd * t))).toFixed(4));
    }
    points[points.length - 1] = "1";
    return "linear(" + points.join(",") + ")";
  })();

  // ---- lens: a pane of glass that flows from one item to the next ----
  let lens = null, target = null, frameId = 0, last = 0;
  const state = { x: 0, y: 0, w: 0, h: 0, o: 0 }, speed = { x: 0, y: 0, w: 0, h: 0, o: 0 };
  function step(now) {
    frameId = 0;
    if (!lens) return;
    const live = target && target.isConnected && target.getClientRects().length;
    const rect = live ? target.getBoundingClientRect() : null;
    const goal = rect ? { x: rect.left, y: rect.top, w: rect.width, h: rect.height, o: 1 } : { x: state.x, y: state.y, w: state.w, h: state.h, o: 0 };
    const dt = Math.min(.032, (now - (last || now)) / 1000 || .016);
    last = now;
    let moving = false;
    for (const key in state) {
      if (calm.matches) { state[key] = goal[key]; speed[key] = 0; continue; }
      for (let i = 0; i < 4; i++) { // small sub-steps keep the spring stable
        speed[key] += ((goal[key] - state[key]) * 520 - speed[key] * 36) * (dt / 4);
        state[key] += speed[key] * (dt / 4);
      }
      if (Math.abs(goal[key] - state[key]) > (key === "o" ? .01 : .25) || Math.abs(speed[key]) > (key === "o" ? .05 : 4)) moving = true;
    }
    // Stretch along the direction of travel and thin across it, like a drop of liquid.
    const sx = 1 + Math.min(.16, Math.abs(speed.x) / 5500), sy = 1 + Math.min(.3, Math.abs(speed.y) / 2200);
    lens.style.transform = "translate(" + state.x + "px," + state.y + "px) scale(" + (sx / Math.sqrt(sy)) + "," + (sy / Math.sqrt(sx)) + ")";
    lens.style.width = state.w + "px";
    lens.style.height = state.h + "px";
    lens.style.opacity = String(Math.max(0, Math.min(1, state.o)));
    if (moving || live) frameId = requestAnimationFrame(step); else last = 0;
  }
  const wake = () => { if (!frameId) frameId = requestAnimationFrame(step); };
  function aim(element) {
    if (!on()) return;
    if (!lens) { lens = document.createElement("div"); lens.className = "og-lens"; lens.setAttribute("aria-hidden", "true"); document.body.append(lens); }
    root.classList.add("og-lens-on");
    if (element && state.o < .05) { // appear in place instead of flying in from a corner
      const r = element.getBoundingClientRect();
      Object.assign(state, { x: r.left, y: r.top, w: r.width, h: r.height });
      speed.x = speed.y = speed.w = speed.h = 0;
    }
    target = element;
    if (element) lens.style.borderRadius = getComputedStyle(element).borderRadius;
    wake();
  }
  document.addEventListener("pointerover", event => {
    if (on()) aim(event.target instanceof Element ? event.target.closest(LENS) : null);
  }, true);
  document.addEventListener("pointerleave", () => aim(null));

  // ---- press: squash, then spring back ----
  let pressed = null, held = null;
  document.addEventListener("pointerdown", event => {
    if (!on() || calm.matches || !(event.target instanceof Element)) return;
    pressed = event.target.closest(PRESS);
    if (pressed) held = pressed.animate([{ scale: "1" }, { scale: ".94" }], { duration: 110, easing: "ease-out", fill: "forwards" });
  }, true);
  const release = () => {
    if (!pressed) return;
    pressed.animate([{ scale: ".94" }, { scale: "1" }], { duration: 600, easing: spring });
    held?.cancel();
    pressed = held = null;
  };
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);

  // ---- reflection follows the pointer ----
  document.addEventListener("pointermove", event => {
    if (!on() || !(event.target instanceof Element)) return;
    const surface = event.target.closest(SURFACES);
    if (!surface) return;
    const r = surface.getBoundingClientRect();
    surface.style.setProperty("--og-x", event.clientX - r.left + "px");
    surface.style.setProperty("--og-y", event.clientY - r.top + "px");
  }, { capture: true, passive: true });

  // ---- refraction: bend what is behind a surface near its rounded edge (Chromium only) ----
  const NS = "http://www.w3.org/2000/svg";
  const filters = new Map();
  let defs = null;
  function lensFilter(width, height, radius) {
    const id = "og-r-" + width + "-" + height + "-" + radius;
    if (filters.has(id)) return id;
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return "";
    const image = context.createImageData(width, height), bezel = Math.min(22, width / 3, height / 3);
    const halfW = width / 2, halfH = height / 2, corner = Math.min(radius, halfW, halfH);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = x + .5 - halfW, py = y + .5 - halfH;
      const qx = Math.abs(px) - (halfW - corner), qy = Math.abs(py) - (halfH - corner);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const inside = corner - outside - Math.min(Math.max(qx, qy), 0); // distance from the edge
      let nx = 0, ny = 0;
      if (outside > 0) { nx = Math.max(qx, 0) / outside * Math.sign(px); ny = Math.max(qy, 0) / outside * Math.sign(py); }
      else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
      const bend = inside < bezel ? Math.pow(1 - Math.max(0, inside) / bezel, 2) : 0;
      const at = (y * width + x) * 4;
      image.data[at] = 128 - nx * bend * 127; image.data[at + 1] = 128 - ny * bend * 127; image.data[at + 2] = 128; image.data[at + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    if (!defs) {
      const svg = document.createElementNS(NS, "svg");
      svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.style.position = "absolute";
      defs = svg.appendChild(document.createElementNS(NS, "defs"));
      document.body.append(svg);
    }
    const make = (name, attributes) => {
      const node = document.createElementNS(NS, name);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
      return node;
    };
    const filter = make("filter", { id, x: 0, y: 0, width, height, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
    filter.append(
      make("feImage", { href: canvas.toDataURL(), x: 0, y: 0, width, height, result: "map", preserveAspectRatio: "none" }),
      make("feDisplacementMap", { in: "SourceGraphic", in2: "map", scale: 44, xChannelSelector: "R", yChannelSelector: "G" }));
    defs.append(filter);
    filters.set(id, filter);
    if (filters.size > 24) { const [oldest, node] = filters.entries().next().value; node.remove(); filters.delete(oldest); }
    return id;
  }
  function refract(element) {
    const width = element.offsetWidth, height = element.offsetHeight;
    if (!on() || width < 40 || height < 30 || width * height > 900000) return;
    const id = lensFilter(width, height, Math.round(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0));
    if (id) element.style.backdropFilter = "blur(7px) url(#" + id + ") saturate(180%)";
  }
  const sizes = new ResizeObserver(entries => entries.forEach(entry => refract(entry.target)));
  const seen = new Set();

  // ---- keep up with the editor's re-rendering ----
  function tidy() {
    const background = getComputedStyle(document.body).backgroundColor.match(/\d+/g) || [255, 255, 255];
    root.classList.toggle("og-dark", Number(background[0]) + Number(background[1]) + Number(background[2]) < 384);
    for (const element of seen) if (!element.isConnected || !on()) { sizes.unobserve(element); element.style.backdropFilter = ""; seen.delete(element); }
    const main = document.querySelector(".main");
    if (main) main.classList.toggle("og-under", on() && ![...main.querySelectorAll(":scope>.banner")].some(banner => banner.offsetHeight));
    if (!on()) { lens?.remove(); lens = null; target = null; state.o = 0; root.classList.remove("og-lens-on"); return; }
    for (const element of document.querySelectorAll(SURFACES)) if (!seen.has(element)) { seen.add(element); sizes.observe(element); }
    // Keyboard selection in menus moves the lens too.
    const chosen = document.querySelector(".menu .item.active");
    if (chosen && chosen !== target) aim(chosen);
    else if (target && !target.isConnected) aim(null);
  }
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; tidy(); }); } };
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  new MutationObserver(later).observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
  later();
})();

