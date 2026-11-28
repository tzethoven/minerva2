/**
 * Themes and Backgrounds.
 *
 * A **Theme** is a named look: five colours applied as CSS custom properties on
 * `:root`, plus a default **Background**. A Background is the thing behind the
 * transcript — nothing, a CSS pattern, or one of seven canvas animations. Both
 * are per device and live in `localStorage`; neither is part of a Space, so two
 * devices on the same Conversation may look nothing alike.
 *
 * ── Provenance ──────────────────────────────────────────────────────────────
 * The palettes, the per-Theme defaults and the canvas effects are lifted from
 * Odysseus's `static/js/theme.js` (and `hexToRgb` from its `color/hex.js`); see
 * `static/THIRD-PARTY.md` and `docs/adr/0004`. Everything Odysseus lifted code
 * needs is in this one file on purpose: replacing it must stay a single-file
 * job.
 *
 * Deliberately left behind: custom palette editing, the colour picker, font,
 * density and text size, frosted glass, the theme modal and the effect-size
 * slider — see the rejected table in `docs/issues/README.md`.
 *
 * ── What Minerva changed ────────────────────────────────────────────────────
 * Odysseus gives every effect its own `requestAnimationFrame` loop that tears
 * itself down when it notices its `body.bg-pattern-*` class has gone. Minerva
 * drives one loop here instead, because it has to be able to stop it: this is a
 * phone app that sits open all day (`docs/issues/0008`).
 *
 * - `prefers-reduced-motion: reduce` starts no canvas at all. The
 *   `body.bg-pattern-*` class is still applied, so a Background that has a CSS
 *   half (`dots`, `synapse`'s grid) still shows as a still pattern.
 * - The loop stops while the tab is hidden and restarts when it comes back.
 * - It is **not** paused while a turn is running: the transcript already says
 *   Minerva is working, and a Background freezing mid-answer reads as a hang.
 */

const STORAGE_KEY = "minerva-appearance";
const DEFAULT_THEME = "dark";

/** The palettes. Five values each: `bg`, `fg`, `panel`, `border`, `red`. */
export const THEMES = {
  dark: { bg: "#282c34", fg: "#9cdef2", panel: "#111111", border: "#355a66", red: "#e06c75" },
  light: { bg: "#f0ebe3", fg: "#5a5248", panel: "#faf6f0", border: "#d4cdc2", red: "#c47d5a" },
  midnight: { bg: "#0d1117", fg: "#c9d1d9", panel: "#161b22", border: "#30363d", red: "#f85149" },
  paper: { bg: "#faf8f5", fg: "#3b3836", panel: "#ffffff", border: "#d5d0c8", red: "#c5ac4a" },
  cyberpunk: { bg: "#0a0a0f", fg: "#0ff0fc", panel: "#12101a", border: "#9b30ff", red: "#e040fb" },
  retrowave: { bg: "#1a1a2e", fg: "#e94560", panel: "#16213e", border: "#533483", red: "#e94560" },
  forest: { bg: "#1b2a1b", fg: "#a8d5a2", panel: "#142414", border: "#3d6b3d", red: "#7cb871" },
  ocean: { bg: "#0b1a2c", fg: "#64d2ff", panel: "#091422", border: "#1e5074", red: "#4facfe" },
  ume: { bg: "#2b1b2e", fg: "#f5c2e7", panel: "#1e1420", border: "#6c4675", red: "#f5a0c0" },
  copper: { bg: "#1c1410", fg: "#e8c39e", panel: "#140f0a", border: "#7a5533", red: "#d4764e" },
  terminal: { bg: "#000000", fg: "#00ff41", panel: "#0a0a0a", border: "#003b00", red: "#00ff41" },
  organs: { bg: "#0a0406", fg: "#efe1c8", panel: "#15080a", border: "#3a1519", red: "#c83240" },
  lavender: { bg: "#f3eef8", fg: "#3d3551", panel: "#faf7ff", border: "#cec3de", red: "#9b6dcc" },
  // Odysseus's `gpt` also carries an `advanced` block of extra properties no
  // other Theme has; dropped with the rest of the custom-colour machinery.
  gpt: { bg: "#212121", fg: "#ececec", panel: "#171717", border: "#424242", red: "#949494" },
  claude: { bg: "#262624", fg: "#f5f4f0", panel: "#30302e", border: "#4a4a47", red: "#c6613f" },
  cute: { bg: "#fff0f5", fg: "#d4608a", panel: "#fff8fa", border: "#f0c0d0", red: "#ff6b9d" },
};

/**
 * The Backgrounds, in the order they are offered.
 *
 * `none` and `dots` are pure CSS; the rest draw on a canvas. `synapse` is both —
 * a CSS grid with pulses running along it.
 */
export const BACKGROUNDS = [
  { name: "none", label: "None" },
  { name: "dots", label: "Dots" },
  { name: "synapse", label: "Synapse" },
  { name: "rain", label: "Rain" },
  { name: "constellations", label: "Constellations" },
  { name: "perlin-flow", label: "Flow" },
  { name: "petals", label: "Petals" },
  { name: "sparkles", label: "Sparkles" },
  { name: "embers", label: "Embers" },
];

/** Each Theme's own Background. Anything not listed comes up bare. */
const THEME_BACKGROUND = {
  dark: "none",
  light: "dots",
  midnight: "rain",
  paper: "dots",
  cyberpunk: "synapse",
  retrowave: "embers",
  forest: "petals",
  ocean: "constellations",
  terminal: "perlin-flow",
  organs: "rain",
  ume: "petals",
  cute: "sparkles",
};

/** Effect colour per Theme, where `--fg` is the wrong colour to draw with. */
const THEME_EFFECT_COLOR = {
  midnight: "#ffffff",
  organs: "#451616",
  cute: "#ff8cb8",
  ume: "#f5a0c0",
};

/** Effect intensity (0..1) per Theme. Anything not listed runs at full. */
const THEME_EFFECT_INTENSITY = {
  midnight: 0.5,
  terminal: 0.8,
  organs: 0.65,
};

// ── Colour helpers ────────────────────────────────────────────────────────────

/** Parse `#rgb` or `#rrggbb`. Pure; returns null on anything else. */
export function hexToRgb(hex) {
  let h = String(hex || "").trim().replace(/^#/, "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Is this Theme a light one?
 *
 * Used only to set `:root.light`, which the lifted stylesheet uses to tell the
 * browser to draw native form controls light (`color-scheme`). The colours
 * themselves are set inline and win over that class either way.
 */
export function isLight(colors) {
  const rgb = hexToRgb(colors.bg);
  if (!rgb) return false;
  // Rec. 601 luma: good enough to sort a palette into light or dark.
  return (rgb.r * 299 + rgb.g * 587 + rgb.b * 114) / 1000 > 128;
}

// ── Applying a Theme ──────────────────────────────────────────────────────────

function applyColors(colors) {
  const style = document.documentElement.style;
  style.setProperty("--bg", colors.bg);
  style.setProperty("--fg", colors.fg);
  style.setProperty("--panel", colors.panel);
  style.setProperty("--border", colors.border);
  style.setProperty("--red", colors.red);
  document.documentElement.classList.toggle("light", isLight(colors));
  // The phone's status bar reads this, so a Theme that does not update it leaves
  // a dark strip above a light app.
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.bg);
}

// ── The animation loop ────────────────────────────────────────────────────────

const CANVAS_BACKGROUNDS = {
  synapse: synapse,
  rain: rain,
  constellations: constellations,
  "perlin-flow": perlinFlow,
  petals: petals,
  sparkles: sparkles,
  embers: embers,
};

const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");

/** The running Background, if one is drawing. */
let running;

function effectColor(fallback = "#9cdef2") {
  const style = getComputedStyle(document.documentElement);
  return (
    style.getPropertyValue("--bg-effect-color").trim() ||
    style.getPropertyValue("--fg").trim() ||
    fallback
  );
}

function effectIntensity() {
  const value = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--bg-effect-intensity"),
  );
  return Number.isNaN(value) ? 1 : value;
}

/**
 * The full-window canvas every effect draws on, sized in device pixels.
 *
 * `view.onResize` is where an effect that keeps positions in window coordinates
 * rebuilds them.
 */
function canvasView(name) {
  const canvas = document.createElement("canvas");
  canvas.id = `${name}-canvas`;
  canvas.style.cssText =
    "position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:0;";
  // Decorative: a screen reader has nothing to say about an empty canvas.
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const view = { canvas, ctx, w: 0, h: 0, onResize: () => {} };
  view.resize = () => {
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    canvas.width = view.w * dpr;
    canvas.height = view.h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    view.onResize();
  };
  return view;
}

function resume() {
  if (!running || running.frame || document.hidden) return;
  const step = () => {
    running.frame = requestAnimationFrame(step);
    running.draw();
  };
  running.frame = requestAnimationFrame(step);
}

function pause() {
  if (!running) return;
  if (running.frame) cancelAnimationFrame(running.frame);
  running.frame = 0;
}

function stopBackground() {
  if (!running) return;
  pause();
  window.removeEventListener("resize", running.onResize);
  running.view.canvas.remove();
  running = undefined;
}

const BG_CLASSES = BACKGROUNDS.filter((bg) => bg.name !== "none").map(
  (bg) => `bg-pattern-${bg.name}`,
);

function applyBackground(name) {
  stopBackground();
  document.body.classList.remove(...BG_CLASSES);
  if (name !== "none") document.body.classList.add(`bg-pattern-${name}`);

  const make = CANVAS_BACKGROUNDS[name];
  // No canvas under reduced motion: whatever the stylesheet draws for this
  // class is the still fallback.
  if (!make || REDUCED_MOTION.matches) return;

  const view = canvasView(name);
  view.resize();
  const draw = make(view);
  const onResize = () => view.resize();
  window.addEventListener("resize", onResize);
  running = { name, view, draw, onResize, frame: 0 };
  resume();
}

document.addEventListener("visibilitychange", () => (document.hidden ? pause() : resume()));
// A reduced-motion preference can be turned on while the page is open.
REDUCED_MOTION.addEventListener("change", () => applyBackground(state.background));

// ── The owner's choice ────────────────────────────────────────────────────────

/**
 * What is on screen.
 *
 * `background` is always a concrete Background. `chosen` records whether the
 * owner picked it: a Theme change adopts the new Theme's default Background
 * only while they have not, so a Background chosen on purpose outlives every
 * later Theme change (`docs/issues/0008`).
 */
const state = { theme: DEFAULT_THEME, background: THEME_BACKGROUND[DEFAULT_THEME] ?? "none", chosen: false };

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!saved) return;
    if (THEMES[saved.theme]) state.theme = saved.theme;
    state.background = BACKGROUNDS.some((bg) => bg.name === saved.background)
      ? saved.background
      : (THEME_BACKGROUND[state.theme] ?? "none");
    state.chosen = Boolean(saved.chosen);
  } catch {
    // A corrupt or blocked localStorage is not a reason to fail to paint.
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private-mode Safari throws on write. The look still applies for this
    // session; only the memory of it is lost.
  }
}

/** Paint the current choice. */
function paint() {
  const colors = THEMES[state.theme] ?? THEMES[DEFAULT_THEME];
  applyColors(colors);
  const style = document.documentElement.style;
  // Removed rather than set empty: `var(--bg-effect-color, var(--fg))` in the
  // stylesheet only falls back when the property is absent.
  const color = THEME_EFFECT_COLOR[state.theme];
  if (color) style.setProperty("--bg-effect-color", color);
  else style.removeProperty("--bg-effect-color");
  style.setProperty("--bg-effect-intensity", String(THEME_EFFECT_INTENSITY[state.theme] ?? 1));
  applyBackground(state.background);
}

/** Read the stored choice and apply it. Safe to call before the body exists. */
export function applyAppearance() {
  load();
  if (document.body) paint();
  else document.addEventListener("DOMContentLoaded", paint, { once: true });
}

export function activeAppearance() {
  return { ...state };
}

// ── The Appearance section ────────────────────────────────────────────────────

function swatch(name, colors, active) {
  // A div, not a button: the lifted stylesheet styles bare `button` heavily, and
  // its padding pushes a Theme's name out past the swatch's own outline.
  const row = document.createElement("div");
  row.className = `theme-swatch${active ? " active" : ""}`;
  row.dataset.theme = name;
  row.setAttribute("role", "button");
  row.tabIndex = 0;
  row.title = name;
  row.setAttribute("aria-pressed", String(active));
  const dots = document.createElement("div");
  dots.className = "theme-swatch-colors";
  for (const key of ["bg", "panel", "fg", "red"]) {
    const dot = document.createElement("span");
    dot.style.background = colors[key];
    dots.append(dot);
  }
  const label = document.createElement("span");
  label.className = "theme-swatch-name";
  label.textContent = name;
  row.append(dots, label);
  return row;
}

/**
 * Build Appearance, and make `trigger` open it.
 *
 * **A layer, not a Destination.** A Destination is one of the places *in a Space*
 * the owner can be, and arriving at one leaves the last (CONTEXT.md); Appearance
 * is the Shell's, belongs to no Space, and is opened over whatever the owner was
 * already doing and then dismissed. So it is a modal reached from the sidebar's
 * pinned bottom bar rather than a section stacked among a Space's Conversations,
 * Modules and Memory — which is what it was, and which said the Theme was the
 * same kind of thing as a Conversation.
 *
 * Built once, on the first open, and then shown and hidden: sixteen swatches and
 * a picker are cheap to keep and the state they display is this module's own.
 * A swatch still previews live, which is the reason the choice was in the sidebar
 * in the first place — the modal is translucent chrome over the transcript, so
 * the Background is visible behind it as it changes.
 */
export function mountAppearance(trigger) {
  if (!trigger) return;
  let overlay;

  const open = () => {
    overlay ??= buildAppearance();
    overlay.hidden = false;
    overlay.querySelector(".theme-swatch")?.focus();
  };
  trigger.addEventListener("click", open);
  trigger.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open();
    }
  });
}

/**
 * The Appearance modal itself, using the same lifted `.modal` parts as the
 * confirm overlay (confirm.js) so there is one dialog shape in the Shell — plus
 * `.minerva-dialog`, which is what actually makes either of them a dialog. The
 * lifted `.modal` is a tool-window overlay: undimmed and `pointer-events: none`, so
 * this had no backdrop and the backdrop-dismiss below could never fire
 * (docs/adr/0021).
 *
 * Dismissed by the ×, the backdrop and Escape — every way out, since there is
 * nothing here to confirm: a Theme applies the moment it is picked.
 */
function buildAppearance() {
  const overlay = document.createElement("div");
  overlay.className = "modal minerva-dialog";
  overlay.id = "appearance-modal";
  overlay.hidden = true;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Appearance");

  const box = document.createElement("div");
  box.className = "modal-content";
  const header = document.createElement("div");
  header.className = "modal-header";
  const heading = document.createElement("h4");
  heading.textContent = "Appearance";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "modal-close";
  close.setAttribute("aria-label", "Close");
  header.append(heading, close);
  const body = document.createElement("div");
  body.className = "modal-body";

  const grid = document.createElement("div");
  grid.className = "theme-grid";

  const select = document.createElement("select");
  select.className = "theme-fd-select";
  select.id = "background-select";
  select.setAttribute("aria-label", "Background");
  select.append(
    ...BACKGROUNDS.map((bg) => {
      const option = document.createElement("option");
      option.value = bg.name;
      option.textContent = bg.label;
      return option;
    }),
  );

  function repaint() {
    for (const row of grid.children) {
      const active = row.dataset.theme === state.theme;
      row.classList.toggle("active", active);
      row.setAttribute("aria-pressed", String(active));
    }
    select.value = state.background;
  }

  grid.append(
    ...Object.entries(THEMES).map(([name, colors]) => {
      const row = swatch(name, colors, name === state.theme);
      const choose = () => {
        state.theme = name;
        // A Background the owner chose survives; otherwise the Theme brings its own.
        if (!state.chosen) state.background = THEME_BACKGROUND[name] ?? "none";
        save();
        paint();
        repaint();
      };
      row.addEventListener("click", choose);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          choose();
        }
      });
      return row;
    }),
  );

  select.addEventListener("change", () => {
    state.background = select.value;
    state.chosen = true;
    save();
    applyBackground(state.background);
    repaint();
  });

  const label = document.createElement("label");
  label.className = "theme-fd-label";
  label.htmlFor = select.id;
  label.textContent = "Background";
  const group = document.createElement("div");
  group.className = "theme-fd-group";
  group.append(label, select);
  const row = document.createElement("div");
  row.className = "theme-fd-row";
  row.append(group);

  body.append(grid, row);
  box.append(header, body);
  overlay.append(box);
  document.body.append(overlay);

  const dismiss = () => (overlay.hidden = true);
  close.addEventListener("click", dismiss);
  // Only the backdrop itself; a click inside the box must not dismiss it.
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) dismiss();
  });
  // Owned here while it is up, like the confirm overlay's, so the sidebar's
  // Escape handling never has to know this exists.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !overlay.hidden) {
        event.preventDefault();
        dismiss();
      }
    },
    true,
  );

  repaint();
  return overlay;
}

// ── The lifted effects ────────────────────────────────────────────────────────
//
// Each takes the canvas view and returns a function that draws exactly one
// frame. Odysseus's versions owned their own loop and teardown; that is the
// only change of substance.

/** Small light pulses running along the CSS grid the stylesheet draws. */
function synapse(view) {
  const { ctx } = view;
  const GRID = 24; // matches the CSS grid size
  const MAX_PULSES = 20;
  const SPEED_MIN = 2;
  const SPEED_MAX = 22;
  const TRAIL_LEN = 12;
  let pulses = [];

  function spawn() {
    const speed = SPEED_MIN + Math.random() * (SPEED_MAX - SPEED_MIN);
    if (Math.random() > 0.5) {
      const row = Math.floor(Math.random() * (Math.ceil(view.h / GRID) + 1));
      pulses.push({ x: -TRAIL_LEN, y: row * GRID, dx: speed, dy: 0 });
    } else {
      const col = Math.floor(Math.random() * (Math.ceil(view.w / GRID) + 1));
      pulses.push({ x: col * GRID, y: -TRAIL_LEN, dx: 0, dy: speed });
    }
  }

  return function draw() {
    ctx.clearRect(0, 0, view.w, view.h);
    const color = effectColor();
    if (pulses.length < MAX_PULSES && Math.random() < 0.12) spawn();

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.x += p.dx;
      p.y += p.dy;
      if (p.x > view.w + TRAIL_LEN || p.y > view.h + TRAIL_LEN) {
        pulses.splice(i, 1);
        continue;
      }
      const tx = p.x - (p.dx > 0 ? TRAIL_LEN : 0);
      const ty = p.y - (p.dy > 0 ? TRAIL_LEN : 0);
      const grad = ctx.createLinearGradient(tx, ty, p.x, p.y);
      grad.addColorStop(0, "transparent");
      grad.addColorStop(1, color);
      ctx.strokeStyle = grad;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      ctx.globalAlpha = 0.55;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

/** Thin vertical streaks falling. Intensity also thins and slows them. */
function rain(view) {
  const { ctx } = view;
  const MAX_DROPS = 130;
  const drops = [];

  function spawn() {
    const len = 20 + Math.random() * 40;
    drops.push({
      x: Math.random() * view.w,
      y: -len,
      len,
      speed: 4 + Math.random() * 8,
      alpha: 0.32 + Math.random() * 0.28,
    });
  }

  return function draw() {
    ctx.clearRect(0, 0, view.w, view.h);
    const color = effectColor();
    const inten = effectIntensity();
    const speedMult = 0.35 + inten * 0.65;
    if (drops.length < MAX_DROPS * inten && Math.random() < 0.6 * inten) spawn();

    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.y += d.speed * speedMult;
      if (d.y > view.h + d.len) {
        drops.splice(i, 1);
        continue;
      }
      const grad = ctx.createLinearGradient(d.x, d.y - d.len, d.x, d.y);
      grad.addColorStop(0, "transparent");
      grad.addColorStop(1, color);
      ctx.strokeStyle = grad;
      ctx.globalAlpha = d.alpha;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y - d.len);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
}

/** Drifting stars that link up when they pass close to each other. */
function constellations(view) {
  const { ctx } = view;
  const STAR_COUNT = 50;
  const CONNECT_DIST = 120;
  let stars = [];
  let t = 0;

  function initStars() {
    stars = [];
    for (let i = 0; i < STAR_COUNT; i++) {
      stars.push({
        x: Math.random() * view.w,
        y: Math.random() * view.h,
        vx: (Math.random() - 0.5) * 0.15,
        vy: (Math.random() - 0.5) * 0.15,
        r: 0.8 + Math.random() * 0.8,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }
  initStars();
  view.onResize = initStars;

  return function draw() {
    t += 0.01;
    ctx.clearRect(0, 0, view.w, view.h);
    const color = effectColor();

    for (const s of stars) {
      s.x += s.vx;
      s.y += s.vy;
      if (s.x < 0) s.x = view.w;
      if (s.x > view.w) s.x = 0;
      if (s.y < 0) s.y = view.h;
      if (s.y > view.h) s.y = 0;
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = 0.5;
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const dx = stars[i].x - stars[j].x;
        const dy = stars[i].y - stars[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < CONNECT_DIST) {
          ctx.globalAlpha = (1 - dist / CONNECT_DIST) * 0.15;
          ctx.beginPath();
          ctx.moveTo(stars[i].x, stars[i].y);
          ctx.lineTo(stars[j].x, stars[j].y);
          ctx.stroke();
        }
      }
    }

    ctx.fillStyle = color;
    for (const s of stars) {
      const twinkle = 0.5 + 0.5 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = 0.15 + twinkle * 0.25;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

function noise2d(x, y) {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function smoothNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const a = noise2d(ix, iy);
  const b = noise2d(ix + 1, iy);
  const c = noise2d(ix, iy + 1);
  const d = noise2d(ix + 1, iy + 1);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Particles following a noise field, smeared by a very slow fade to `--bg`. */
function perlinFlow(view) {
  const { ctx } = view;
  const particles = [];
  let t = 0;
  let cachedBg = "";
  let fadeStyle = "";

  function fill() {
    if (particles.length > 0) return;
    for (let i = 0; i < 200; i++) {
      particles.push({ x: Math.random() * view.w, y: Math.random() * view.h, life: Math.random() });
    }
  }
  fill();
  view.onResize = fill;

  function fade() {
    const bg =
      getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() || "#282c34";
    if (bg !== cachedBg) {
      cachedBg = bg;
      const { r, g, b } = hexToRgb(bg) ?? { r: 0, g: 0, b: 0 };
      fadeStyle = `rgba(${r},${g},${b},0.02)`;
    }
    return fadeStyle;
  }

  return function draw() {
    ctx.fillStyle = fade();
    ctx.fillRect(0, 0, view.w, view.h);
    const color = effectColor();
    for (const p of particles) {
      const angle = smoothNoise(p.x * 0.004 + t * 0.0008, p.y * 0.004 + 100) * Math.PI * 6;
      const speed = 1 + smoothNoise(p.x * 0.003, p.y * 0.003 + 50) * 1.5;
      p.x += Math.cos(angle) * speed;
      p.y += Math.sin(angle) * speed;
      p.life -= 0.001;
      if (p.life <= 0 || p.x < 0 || p.x > view.w || p.y < 0 || p.y > view.h) {
        p.x = Math.random() * view.w;
        p.y = Math.random() * view.h;
        p.life = 1;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = p.life * 0.15;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    t++;
  };
}

/** Petals falling and wobbling. */
function petals(view) {
  const { ctx } = view;
  const flakes = [];

  function make() {
    return {
      x: Math.random() * view.w,
      y: -10 - Math.random() * 40,
      size: 3 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.03,
      vy: 0.3 + Math.random() * 0.6,
      drift: Math.random() * Math.PI * 2,
      driftSpeed: 0.008 + Math.random() * 0.012,
      wobble: 0.3 + Math.random() * 0.8,
    };
  }

  function fill() {
    if (flakes.length > 0) return;
    for (let i = 0; i < 30; i++) {
      const p = make();
      p.y = Math.random() * view.h;
      flakes.push(p);
    }
  }
  fill();
  view.onResize = fill;

  return function draw() {
    ctx.clearRect(0, 0, view.w, view.h);
    const color = effectColor();
    for (const p of flakes) {
      p.y += p.vy;
      p.rot += p.vr;
      p.drift += p.driftSpeed;
      p.x += Math.sin(p.drift) * p.wobble;
      if (p.y > view.h + 15) Object.assign(p, make());
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = color;
      // Two overlapping ellipses read as a petal.
      ctx.globalAlpha = 0.2;
      ctx.beginPath();
      ctx.ellipse(-p.size * 0.2, 0, p.size * 0.6, p.size * 0.3, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.15;
      ctx.beginPath();
      ctx.ellipse(p.size * 0.2, 0, p.size * 0.6, p.size * 0.3, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  };
}

/** Four-point stars twinkling in place. */
function sparkles(view) {
  const { ctx } = view;
  const stars = [];

  function make() {
    return {
      x: Math.random() * view.w,
      y: Math.random() * view.h,
      size: 2 + Math.random() * 5,
      phase: Math.random() * Math.PI * 2,
      speed: 0.015 + Math.random() * 0.03,
      life: 0.5 + Math.random() * 0.5,
    };
  }

  function fill() {
    if (stars.length > 0) return;
    for (let i = 0; i < 35; i++) stars.push(make());
  }
  fill();
  view.onResize = fill;

  function drawStar(x, y, r, color, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(r * 0.15, -r * 0.15, r, 0);
    ctx.quadraticCurveTo(r * 0.15, r * 0.15, 0, r);
    ctx.quadraticCurveTo(-r * 0.15, r * 0.15, -r, 0);
    ctx.quadraticCurveTo(-r * 0.15, -r * 0.15, 0, -r);
    ctx.fill();
    ctx.restore();
  }

  return function draw() {
    ctx.clearRect(0, 0, view.w, view.h);
    const color = effectColor();
    for (const s of stars) {
      s.phase += s.speed;
      const twinkle = Math.sin(s.phase);
      const alpha = Math.max(0, twinkle) * 0.25 * s.life;
      const scale = 0.5 + Math.max(0, twinkle) * 0.5;
      if (alpha > 0.01) drawStar(s.x, s.y, s.size * scale, color, alpha);
      if (s.phase > Math.PI * 6) Object.assign(s, make());
    }
    ctx.globalAlpha = 1;
  };
}

/** Warm particles rising, with the occasional burst from the bottom edge. */
function embers(view) {
  const { ctx } = view;
  const sparks = [];

  function make() {
    return {
      x: Math.random() * view.w,
      y: view.h + Math.random() * 40,
      vx: (Math.random() - 0.5) * 0.3,
      vy: -0.3 - Math.random() * 0.8,
      r: 0.3 + Math.random() * 0.6,
      life: 0,
      maxLife: 220 + Math.random() * 220,
      wobble: Math.random() * Math.PI * 2,
      spark: false,
    };
  }

  function fill() {
    if (sparks.length > 0) return;
    for (let i = 0; i < 60; i++) {
      const e = make();
      e.y = Math.random() * view.h;
      e.life = Math.random() * e.maxLife;
      sparks.push(e);
    }
  }
  fill();
  view.onResize = fill;

  function rgba(hex, a) {
    const { r, g, b } = hexToRgb(hex) ?? { r: 0, g: 0, b: 0 };
    return `rgba(${r},${g},${b},${a})`;
  }

  return function draw() {
    // destination-out keeps the canvas transparent where nothing is burning.
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(0, 0, view.w, view.h);
    ctx.globalCompositeOperation = "lighter";
    const color = effectColor("#c9a95a");

    for (let i = sparks.length - 1; i >= 0; i--) {
      const e = sparks[i];
      e.wobble += 0.03;
      e.x += e.vx + Math.sin(e.wobble) * 0.5;
      e.y += e.vy;
      e.life++;
      if (e.life > e.maxLife || e.y < -20) {
        sparks.splice(i, 1);
        if (sparks.length < 70) sparks.push(make());
        continue;
      }
      if (!e.spark && Math.random() < 0.003) e.spark = true;
      const lifeRatio = e.life / e.maxLife;
      const fade = Math.min(1, Math.min(lifeRatio * 4, (1 - lifeRatio) * 3));
      const r = e.r * (e.spark ? 2.4 : 1);
      const a = (e.spark ? 0.9 : 0.55) * fade;
      const grad = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, r * 4);
      grad.addColorStop(0, rgba(color, a));
      grad.addColorStop(0.4, rgba(color, a * 0.3));
      grad.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = grad;
      ctx.fillRect(e.x - r * 4, e.y - r * 4, r * 8, r * 8);
      ctx.fillStyle = rgba("#ffffff", a * 0.6);
      ctx.beginPath();
      ctx.arc(e.x, e.y, r * 0.5, 0, Math.PI * 2);
      ctx.fill();
      e.spark = false;
    }

    if (Math.random() < 0.015) {
      const bx = Math.random() * view.w;
      for (let i = 0; i < 5; i++) {
        const e = make();
        e.x = bx + (Math.random() - 0.5) * 40;
        e.y = view.h - 10;
        e.vy *= 1.5;
        sparks.push(e);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  };
}
