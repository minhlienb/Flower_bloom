// ============================================================
// Flower — Main Script
// ============================================================

// Native ES modules (no bundler — the entire directory is deployed as a static site). Vercel deploys the entire src/ directory.
import { PALETTES, THEMES } from './src/palette.js';
import { createCaustics } from './src/caustics.js?v=2';
import { createDust } from './src/dust.js';
import { initBreath } from './src/breath.js';
import { createTitleMotion } from './src/title-motion.js';
import { createWebGPURenderer } from './src/webgpu/renderer.js?v=4';

const N = 120, M = 28;
const KEEP_BUFFER = /[?&]preserve=1/.test(location.search);
const LAYERS = [
  { n: 9, s: 0.47, off: 0, depth: 11.25 },  // outer layer
  { n: 9, s: 0.30, off: 20, depth: 0 },     // inner layer
];
// Y-up coordinates, origin (0,0) = flower center. The petal edge is an S-curve (cubic Bézier).
const Q = [[40, 370], [160, 510], [310, 270], [470, 430]];
const AXIS_ANG = Math.atan2(400, 255);
// Underwater: hair/petals float, anchored at the center, with free tips lagging behind their bases.
// Energy = smoothed scroll velocity magnitude; scroll direction creates a current pulling the tips in the opposite direction.
const FLOW = {
  restEnergy: 0.14,   // slow drift level when not scrolling
  velFull: 550,      // px/s at maximum energy (lower values make moderate scrolling produce a strong current)
  attack: 10, decay: 1.4, kickDecay: 4.6,  // 1/s: rises quickly, fades more slowly, leaving a residual current after scrolling stops
  speedRest: 0.4, speedActive: 2.0,      // flow field time speed
  amp: 82,            // maximum petal tip drift (world units)
  scale: 140,         // flow field "eddy" size
  drag: 160,          // scroll current's pull on petal tips (the drift amount while scrolling)
  radius: 300,
};
// Multiplier for scroll impulses before smoothing. >1 produces a stronger current for the same scroll
// without changing the constants above; set to 1 to restore the original feel.
const SCROLL_GAIN = 1.35;
// P(-1) ≡ P1: the intro no longer has a separate pose. The flower starts exactly in the P1 state
// (camera fit, spin at 2 rad), then the P_TWEEN spring + P_SPIN lag bring it down to P0 —
// the same code path as scrolling back from the bottom to the top, so the two paths cannot diverge.
// Idle background layer: waves flutter more slowly than before. Its weight fades while scrolling so the current dominates.
const WIND = { amp: 46, period: 3.4, fadeOnScroll: 0.6 };
// Idle motion: the flower drifts slowly along an ellipse and "breathes" in scale, like a floating object.
const ORBIT = { rx: 26, ry: 18, px: 110, py: 137, rz: 0.05, pz: 170, breathe: 0.012, pb: 23 };
// ---------- Position keyframes ----------
// P0: starting position (keyframe recorded from debug_tilt) — flower close-up, camera low and level
const P0 = {
  rx: 0.1157, ry: -0.1849, rz: 0.05, py: 16.9, scale: 1,
  cam: { x: 40, y: -515, z: 650, lookX: -190, lookY: 140, fov: 37 },
};
// P1: default page position (saved from the current code state) — free orbit, camera fit
const P1 = {
  rx: 0, ry: 0, rz: 0, py: 0, scale: 1,
  cam: { x: 0, y: 0, z: null, lookX: 0, lookY: 0, fov: 35 },  // z:null = use default fitted camera.z
};
// Responsive: flower width (~534 world units) and desired frame fill ratio.
// Landscape keeps the desktop version; portrait zooms out and centers the flower so it fits in the frame.
const FRAME = {
  flowerW: 534,
  p0Fill: 0.85,          // P0 (first screen): flower fills ~85% of the width
  p1Fill: 0.65,          // P1 (later screens): flower fills ~65% of the width
  p0Dist: Math.hypot(P0.cam.x, P0.cam.y, P0.cam.z),
};
// (The P2_COL / PALETTES / THEMES palettes were moved to src/palette.js)
// Directional lighting: image B brightens toward the upper right (~43° by brightness regression) and darkens toward the lower left.
const LIGHT = { angle: 43, tone: 0.25, hi: 0.18, alpha: 0.2 };  // angle (degrees); dark tone bias; added brightness; stroke intensity difference
const SPRING = { k: 6, c: 2.2 };  // slightly underdamped spring for scroll flow: overshoots a little, then settles
const P_TWEEN = { k: 3.0, c: 1.7 };  // "heavy feel" for P0->P1 tween: rises slowly (ω≈1.7rad/s), overshoots ~12%, then settles, ζ≈0.49
const P_SPIN = { rad: 2, lag: 2.0, axis: 'z' };  // P0->P1 rotates ~2 rad in the screen plane; exponential lag does NOT overshoot: advances and drifts like inertia, without reversing

// GLSL preprocessor directives (rather than in shader files because they depend on JS constants)
const GLSL_FLOW = `#define R0 ${FLOW.radius.toFixed(1)}\n#define FLOW_SCALE ${FLOW.scale.toFixed(1)}\n#define DRAG ${FLOW.drag.toFixed(1)}\n#define WIND_AMP ${WIND.amp.toFixed(1)}\n#define WIND_PERIOD ${WIND.period.toFixed(1)}\n`;

// ---------- Load GLSL shaders from shaders.glsl ----------
async function loadShaders() {
  const resp = await fetch('shaders.glsl?v=2');
  if (!resp.ok) throw new Error(`Failed to load shaders.glsl: ${resp.status}`);
  const all = await resp.text();
  // Split the file by "// ---------- KEY ----------" markers (the file combines 4 shaders)
  const result = {};
  const re = /^[ \t]*\/\/[ \t]*-{3,}[ \t]*([A-Z][A-Z0-9_]*)/gm;
  const marks = [];
  let m;
  while ((m = re.exec(all)) !== null) marks.push({ key: m[1], start: all.indexOf('\n', m.index) + 1 });
  for (let i = 0; i < marks.length; i++) {
    const { key, start } = marks[i];
    if (key in result) continue;          // skip duplicate declarations (FRAG reuses marker names?)
    result[key] = all.slice(start, i + 1 < marks.length ? marks[i + 1].start : undefined).trim();
  }
  // Prepend preprocessor directives to VERT shader
  result.VERT = GLSL_FLOW + result.VERT;
  return result;
}

// ---------- Cubic Bézier evaluation: bez(a, b, c, d, t) -> number (one coordinate) ----------
function bez(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

// ---------- Smoothstep 0..1 (smooth motion for scroll-driven tween) ----------
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ---------- Bake helpers (once at load time, instead of recalculating each frame) ----------
// Glow: bake 4 masks (halo/mid/core/streak) into RGBA. Colors still come from uniforms, so P1->P2 palette changes remain smooth.
function bakeGlowTexture(size) {
  const data = new Uint8Array(size * size * 4);
  const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
  const sstep = (e0, e1, x) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };
  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) / size * 2 - 1;
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size * 2 - 1;
      const r = Math.hypot(px, py), a = Math.atan2(py, px);
      const caus = 0.5 + 0.5 * Math.sin(px * 9) * Math.sin(py * 8);
      const halo = Math.exp(-r * r * 6) * (0.85 + 0.3 * caus);
      const mid = Math.exp(-r * r * 40);
      const core = Math.exp(-r * r * 220);
      const streak = Math.pow(Math.max(0, Math.cos(9 * a)), 28) * Math.exp(-r * 7) * sstep(0, 0.08, r);
      const edge = 1 - sstep(0.85, 1, r);      // bake the faded edge into the mask too, avoiding runtime r calculations
      const o = (y * size + x) * 4;
      data[o] = Math.round(clamp01(halo * edge) * 255);
      data[o + 1] = Math.round(clamp01(mid * edge) * 255);
      data[o + 2] = Math.round(clamp01(core * edge) * 255);
      data[o + 3] = Math.round(clamp01(streak * edge) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
// (bakeDustSprite / bakeCausticTile were moved to src/dust.js and src/caustics.js)

// ---------- Create geometries ----------
function createGeometries() {
  const pos = new Float32Array(N * M * 3); // z = stroke position within the petal (0..1)
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), s = 2 * t - 1;
    const A = [bez(Q[0][0], Q[1][0], Q[2][0], Q[3][0], t), bez(Q[0][1], Q[1][1], Q[2][1], Q[3][1], t)];
    const len = Math.hypot(A[0], A[1]), d = [A[0] / len, A[1] / len], n = [d[1], -d[0]];
    const st = [n[0] * s * 6, n[1] * s * 6];
    const c1 = [0.30 * A[0] + n[0] * s * 63, 0.30 * A[1] + n[1] * s * 63];
    const c2 = [0.72 * A[0] + n[0] * s * 49, 0.72 * A[1] + n[1] * s * 49];
    for (let j = 0; j < M; j++) {
      const u = j / (M - 1), o = (i * M + j) * 3;
      pos[o] = bez(st[0], c1[0], c2[0], A[0], u);
      pos[o + 1] = bez(st[1], c1[1], c2[1], A[1], u);
      pos[o + 2] = t;
    }
  }
  const lineIdx = [], rimIdx = [], fillIdx = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < M - 1; j++) lineIdx.push(i * M + j, i * M + j + 1);
  for (let i = 0; i < N - 1; i++) {
    rimIdx.push(i * M + M - 1, (i + 1) * M + M - 1);
    for (let j = 0; j < M - 1; j++) {
      const a = i * M + j, b = a + 1, c = a + M, d = c + 1;
      fillIdx.push(a, b, c, b, d, c);
    }
  }
  const ax = [Math.cos(AXIS_ANG), Math.sin(AXIS_ANG)];
  let lmax = 0;
  for (let i = 0; i < N * M; i++) lmax = Math.max(lmax, pos[i * 3] * ax[0] + pos[i * 3 + 1] * ax[1]);
  const inst = [];
  LAYERS.forEach((L, li) => {
    for (let j = 0; j < L.n; j++) {
      const T = (L.off + j * 360 / L.n) * Math.PI / 180, mir = j % 2 ? -1 : 1;
      const eff = mir === 1 ? AXIS_ANG : Math.PI - AXIS_ANG;
      inst.push({ rot: T - eff, s: L.s, depth: L.depth, mir, seed: (j * 0.37 + li * 0.21) % 1 });
    }
  });
  const d1 = new Float32Array(inst.length * 4), iRot = new Float32Array(inst.length * 4);
  inst.forEach((p, k) => {
    d1.set([p.depth, p.s, p.mir, p.seed], k * 4);
    iRot.set([Math.cos(p.rot), Math.sin(p.rot), Math.pow(p.s, 1.6), Math.pow(p.s, 1.4)], k * 4);
  });
  // Bake the static vertex shader terms into attributes (once, shared by lines/rim/fill):
  //   aPetal = (axial u, u^1.25); aBake = (rho, rho^1.6, rho^1.4) from the rest shape.
  //   iRot = rotation cos/sin + per-instance scale^1.6/scale^1.4.
  const V = N * M;
  const aPetal = new Float32Array(V * 2), aBake = new Float32Array(V * 3);
  for (let k = 0; k < V; k++) {
    const x = pos[k * 3], y = pos[k * 3 + 1];
    const u = Math.max(0, Math.min(1.1, (x * ax[0] + y * ax[1]) / lmax));
    aPetal[k * 2] = u; aPetal[k * 2 + 1] = Math.pow(u, 1.25);
    const rho = Math.min(1.2, Math.hypot(x, y) / FLOW.radius);
    aBake[k * 3] = rho; aBake[k * 3 + 1] = Math.pow(rho, 1.6); aBake[k * 3 + 2] = Math.pow(rho, 1.4);
  }
  const aPetalAttr = new THREE.BufferAttribute(aPetal, 2);
  const aBakeAttr = new THREE.BufferAttribute(aBake, 3);
  const iRotAttr = new THREE.InstancedBufferAttribute(iRot, 4);
  const make = (idx) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('iData', new THREE.InstancedBufferAttribute(d1, 4));   // depth, scale, mirror, seed
    g.setAttribute('aPetal', aPetalAttr);                                 // static attribute sharing the GPU buffer
    g.setAttribute('aBake', aBakeAttr);
    g.setAttribute('iRot', iRotAttr);
    g.setIndex(idx);
    g.instanceCount = inst.length;
    return g;
  };
  // Convex hull of the entire flower at rest, fully open.
  // Used to anchor the P0 frame (bottom 5% / right -5%): only each petal's boundary points
  // are needed, not the entire N×M grid, so the hull contains only a few dozen points.
  const hp = [];
  for (const p of inst) {
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      if (i !== 0 && i !== N - 1 && j !== 0 && j !== M - 1) continue;   // grid edges only
      const o = (i * M + j) * 3, x = pos[o] * p.mir, y = pos[o + 1];
      hp.push([(c * x - s * y) * p.s, (s * x + c * y) * p.s]);
    }
  }
  hp.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of hp) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = hp.length - 1; i >= 0; i--) {
    const q = hp[i];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  const hull = lo.slice(0, -1).concat(up.slice(0, -1));
  return { lines: make(lineIdx), rim: make(rimIdx), fill: make(fillIdx), count: inst.length, pos, ax, lmax, hull };
}

// ---------- Camera input ----------
function trackPointer(bounds, signal) {
  const state = { x: 0, y: 0, lastMove: 0 };
  const reset = () => { state.x = state.y = 0; state.lastMove = 0; };
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = bounds().getBoundingClientRect();
    state.x = (e.clientX - r.left) / r.width - 0.5;
    state.y = (e.clientY - r.top) / r.height - 0.5;
    state.lastMove = performance.now();
  }, { signal, passive: true });
  const release = (e) => { if (e.pointerType === 'mouse') reset(); };
  document.documentElement.addEventListener('pointerleave', release, { signal });
  addEventListener('pointerup', release, { signal });
  addEventListener('pointercancel', release, { signal });

  const orientation = window.DeviceOrientationEvent;
  if (!orientation || !isSecureContext || !navigator.maxTouchPoints) return state;

  let angle, pitch, roll;
  function tilt({ beta, gamma }) {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma) || document.hidden) return;
    const rotation = screen.orientation?.angle ?? window.orientation ?? 0;
    if (rotation !== angle) {
      angle = rotation;
      pitch = beta;
      roll = gamma;
      reset();
      return;
    }
    // Equivalent Euler readings can flip at vertical. Use the nearest tilt.
    const dy = (beta - pitch + 450) % 180 - 90;
    const dx = (gamma - roll + 270) % 180 - 90;
    const rad = THREE.MathUtils.degToRad(angle);
    const c = Math.cos(rad), s = Math.sin(rad);
    // A 15° tilt reaches the same camera offset as the viewport edge.
    const x = THREE.MathUtils.clamp((dx * c + dy * s) / 30, -0.5, 0.5);
    const y = THREE.MathUtils.clamp((dy * c - dx * s) / 30, -0.5, 0.5);
    if (Math.abs(x - state.x) + Math.abs(y - state.y) < 0.01) return;
    state.x = x;
    state.y = y;
    state.lastMove = performance.now();
  }
  function enableTilt() {
    addEventListener('deviceorientation', tilt, { signal });
    document.addEventListener('visibilitychange', () => { angle = undefined; reset(); }, { signal });
  }
  if (typeof orientation.requestPermission !== 'function') {
    enableTilt();
  } else {
    // Safari requires a user gesture before it will deliver sensor events.
    window.addEventListener('touchend', async () => {
      try {
        if (await orientation.requestPermission() === 'granted' && !signal.aborted) enableTilt();
      } catch (error) {
        console.warn('Motion permission unavailable', error);
      }
    }, { capture: true, passive: true, once: true, signal });
  }
  return state;
}

// ---------- Main scene init ----------
async function initScene(shaders, renderer) {
  renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: KEEP_BUFFER });
  // Preserve the canvas buffer only for explicit captures; normal browser screenshots do not need it.
  // Limit pixel ratio by the fill-rate budget: 2K@2x (5120×2880) drops to ~45–60 FPS,
  // while 2K@1.25x (3200×1800) still reaches 120 FPS with almost no visible difference for the soft flower.
  const PR_BUDGET = 5.8e6;                            // ~5.8 million canvas pixels to maintain 120 FPS
  // Threshold is in PHYSICAL PIXELS: Windows/macOS at 200% scaling on a 2560x1600 screen gives innerHeight of only 800 CSS pixels,
  // so multiply by devicePixelRatio to detect a large display. Apply only to genuinely wide screens (not phones with dpr 3).
  const BIG_PHYS_H = 1200;                            // > 1200 physical pixels high (1440p/1600p/4K/ultrawide)
  const PR_BUDGET_BIG = 3.2e6;                        // ~45% fewer pixels than the normal budget
  const dprCap = (w, h) => {
    const dpr = devicePixelRatio || 1;
    const big = h * dpr > BIG_PHYS_H && w >= 900;      // large display, not a phone (even in landscape)
    const cap = Math.sqrt((big ? PR_BUDGET_BIG : PR_BUDGET) / Math.max(1, w * h));
    return big
      ? Math.max(0.6, Math.min(dpr, cap))              // three resolution scale: 0.6x .. dpr
      : Math.max(1, Math.min(dpr, 2, cap));            // normal screens: unchanged
  };
  renderer.setPixelRatio(dprCap(innerWidth, innerHeight));
  renderer.domElement.style.opacity = '0';   // show only at begin(): avoid flashing the flower at P1 before the curtain opens
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, 10, 4000);
  camera.position.set(P0.cam.x, P0.cam.y, P0.cam.z); camera.fov = P0.cam.fov;  // boot directly into P0
  const G = createGeometries();
  const PAL = PALETTES[new URLSearchParams(location.search).get('palette')] || PALETTES.cool;
  const bgGrad = `radial-gradient(ellipse at center, ${PAL.bg[0]} 0%, ${PAL.bg[1]} 100%)`;
  // Use longhand instead of shorthand to retain the solid background-color underneath, so the scrollbar gutter
  // and overscroll area do not show white. `--bg0` is also the custom scrollbar background in styles.css.
  document.documentElement.style.backgroundColor = PAL.bg[0];
  document.documentElement.style.backgroundImage = bgGrad;
  document.documentElement.style.backgroundAttachment = 'fixed';
  document.documentElement.style.setProperty('--bg0', PAL.bg[0]);
  const loaderEl = document.getElementById('loader');
  if (loaderEl) loaderEl.style.background = bgGrad;   // curtain matches the page background, with no seam during the wipe
  document.documentElement.style.setProperty('--ink', PAL.ink);   // ivory text from the palette
  const pno = document.getElementById('pno');
  const secs = [...document.querySelectorAll('.sec')];
  const SECN = Math.max(2, secs.length);   // section count determines color and camera pacing
  const titleMotion = createTitleMotion(secs);
  let scrollMax = 0, secBounds = [];
  const measureLayout = () => {
    scrollMax = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    secBounds = secs.map((el) => [el.offsetTop, el.offsetTop + el.offsetHeight]);
    // Custom scrollbar: thumb height follows the viewport / full page ratio (in svh)
    const sh = document.documentElement.scrollHeight || 1;
    document.documentElement.style.setProperty('--sbh', (100 * innerHeight / sh).toFixed(2) + 'svh');
  };
  const onScroll = () => {
    if (!pno) return;
    const i = scrollMax > 0 ? Math.max(0, Math.min(SECN - 1, Math.round(scrollY / scrollMax * (SECN - 1)))) : 0;
    pno.textContent = '0' + (i + 1);
  };
  addEventListener('scroll', onScroll, { passive: true });
  const col = (h) => ({ value: new THREE.Color(h) });
  const U = {
    uAmp: { value: FLOW.amp }, uEnergy: { value: 0 }, uPhase: { value: 0 }, uDrift: { value: 0 },
    uTime: { value: 0 }, uWind: { value: 1 }, uLmax: { value: G.lmax }, uAxis: { value: new THREE.Vector2(G.ax[0], G.ax[1]) },
    uGdir: { value: new THREE.Vector2(320, 410).normalize() },
    uLight: { value: new THREE.Vector2(Math.cos(LIGHT.angle * Math.PI / 180), Math.sin(LIGHT.angle * Math.PI / 180)) },
    uLightK: { value: new THREE.Vector3(LIGHT.tone, LIGHT.hi, LIGHT.alpha) },
    uC0: col(PAL.ramp[0]), uC1: col(PAL.ramp[1]), uC2: col(PAL.ramp[2]), uC3: col(PAL.ramp[3]), uC4: col(PAL.ramp[4]), uDeep: col(PAL.deep),
  };
  const mat = (alpha) => new THREE.ShaderMaterial({
    uniforms: Object.assign({ uAlpha: { value: alpha } }, U),
    ...(shaders && { vertexShader: shaders.VERT, fragmentShader: shaders.FRAG }),
    transparent: true, depthWrite: false, depthTest: false,
  });
  const group = new THREE.Group(); scene.add(group);
  const glowTex = bakeGlowTexture(256);              // center glow masks baked once (halo/mid/core/streak)
  const glowU = { uEnergy: U.uEnergy, uPhase: U.uPhase, uGlowTex: { value: glowTex },
                  uHalo: col(PAL.glow.halo), uMid: col(PAL.glow.mid),
                  uCore: col(PAL.glow.core), uStreak: col(PAL.glow.streak) };
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.ShaderMaterial({
    uniforms: glowU,
    ...(shaders && { vertexShader: shaders.GLOW_VERT, fragmentShader: shaders.GLOW_FRAG }),
    transparent: true, depthWrite: false, depthTest: false }));
  glow.renderOrder = 0; group.add(glow);
  let { caustics, cauU, cauRT } = createCaustics({ renderer, scene, camera, U });
  // Section palettes pre-parsed into THREE.Color (no allocations in the loop)
  const TH = THEMES.map((t) => ({
    ramp: t.ramp.map((h) => new THREE.Color(h)),
    deep: new THREE.Color(t.deep),
    glow: ['halo', 'mid', 'core', 'streak'].map((k) => new THREE.Color(t.glow[k])),
  }));
  [[new THREE.Mesh(G.fill, mat(0.05)), 1], [new THREE.LineSegments(G.lines, mat(0.20)), 2], [new THREE.LineSegments(G.rim, mat(0.62)), 3]]
    .forEach(([o, ro]) => { o.frustumCulled = false; o.renderOrder = ro; group.add(o); });
  const { dust, foregroundDust, dustU, dustSprite, DUST } = createDust({ scene, U });

  // The existing dust layers rise into place as the curtain opens.
  let dustIntro = 0;

  const frameZ = (aspect) => Math.max(760, FRAME.flowerW / FRAME.p1Fill / aspect)
    / (2 * Math.tan(THREE.MathUtils.degToRad(17.5)));   // keep height 760, but ensure enough width for the flower in portrait

  // ---- Anchor the flower in section 01: bottom edge = bottom 5%, right edge = right -5% (like CSS) ----
  // The flower bbox uses its rest pose (without wind/drift), so drift remains visible; only the base frame is fixed.
  const P0_ANCHOR = { right: 1.1, bottom: -0.9 };    // NDC: 1.1 = 105% width, -0.9 = 95% height
  const p0Cam = new THREE.PerspectiveCamera(P0.cam.fov, 1, 10, 4000);
  const p0Rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(P0.rx, P0.ry, P0.rz, 'XYZ'));
  const p0V = new THREE.Vector3();
  const hullWorld = G.hull.map(([x, y]) => {
    const v = new THREE.Vector3(x, y, 0).applyMatrix4(p0Rot);
    v.y += P0.py;                                    // rest pose: group raised by P0.py
    return v;
  });
  const p0Look = { x: 0, y: 0 };                     // solved lookAt for P0 (instead of P0.cam.lookX/lookY)
  const solveP0Look = (aspect) => {
    const p0k = Math.max(1, (FRAME.flowerW / FRAME.p0Fill)
      / (2 * Math.tan(THREE.MathUtils.degToRad(P0.cam.fov / 2)) * aspect) / FRAME.p0Dist);
    const cx = P0.cam.x * p0k, cy = P0.cam.y * p0k, cz = P0.cam.z * p0k;
    p0Cam.aspect = aspect; p0Cam.fov = P0.cam.fov;
    p0Cam.position.set(cx, cy, cz); p0Cam.updateProjectionMatrix();
    const dist = Math.hypot(cx, cy - P0.py, cz);
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(P0.cam.fov / 2)), halfW = halfH * aspect;
    let lx = P0.cam.lookX * p0k, ly = P0.cam.lookY * p0k;   // start from the old P0 frame
    for (let it = 0; it < 6; it++) {                        // two edges to match; a few iterations converge
      p0Cam.lookAt(lx, ly, 0); p0Cam.updateMatrixWorld(true);
      let maxX = -Infinity, minY = Infinity;
      for (const v of hullWorld) {
        p0V.copy(v).project(p0Cam);
        if (p0V.x > maxX) maxX = p0V.x;
        if (p0V.y < minY) minY = p0V.y;
      }
      const ex = P0_ANCHOR.right - maxX, ey = P0_ANCHOR.bottom - minY;
      if (Math.abs(ex) < 5e-4 && Math.abs(ey) < 5e-4) break;
      lx -= ex * halfW; ly -= ey * halfH;                  // move lookAt opposite to the image
    }
    p0Look.x = lx; p0Look.y = ly;
  };

  // "lean" = high browser zoom or a narrow screen: glyphs must rasterize at 10x device pixels, so per-character blur
  // (7 CSS px -> 70 device px) and per-frame skew on large text blocks are the biggest raster costs. See styles.css.
  let lean = false;
  const LEAN_FORCE = new URLSearchParams(location.search).get('lean');   // ?lean=1 | ?lean=0 for A/B testing on real devices
  const setLean = () => {
    const next = LEAN_FORCE === '1' ? true : LEAN_FORCE === '0' ? false
      : (devicePixelRatio >= 3 || innerWidth < 560);
    if (next === lean) return;
    lean = next;
    document.documentElement.classList.toggle('lean', lean);
    titleMotion?.setLean(lean);
    if (lean) { secs.forEach((el) => { el.style.transform = ''; }); }   // clear residual skew
  };
  const fit = () => {
    const w = innerWidth, h = innerHeight;
    setLean();
    renderer.setPixelRatio(dprCap(w, h));             // maintain the fill-rate budget on resize / retina displays
    renderer.setSize(w, h);
    camera.aspect = w / h; camera.position.z = frameZ(camera.aspect);
    camera.updateProjectionMatrix();
    solveP0Look(camera.aspect);                       // re-anchor the flower when the aspect ratio changes
    const pr = renderer.getPixelRatio();              // gl_FragCoord uses device pixels, not CSS pixels
    cauU.uRes.value.set(w * pr, h * pr);              // maintain caustic wave density on retina displays
    dustU.uPixel.value = pr;                          // maintain dust particle size in physical pixels on retina displays
    const density = Math.min(1, (navigator.maxTouchPoints ? Math.min(w, h) : w) / 800);
    dust.geometry.setDrawRange(0, Math.round(DUST.n * density));
    foregroundDust.geometry.setDrawRange(0, Math.round(foregroundDust.geometry.attributes.position.count * density));
    dustU.uSpreadX.value = Math.max(0.45, Math.min(1, (w / h) / 1.45));  // portrait: maintain desktop dust density
    measureLayout();                                  // cache scrollMax + secBounds on resize to avoid layout reads each frame
    onScroll();
  };
  const ac = new AbortController(), { signal } = ac;       // remove all listeners with one abort() call
  addEventListener('resize', fit, { signal }); fit();
  if (window.visualViewport) visualViewport.addEventListener('resize', fit, { signal });  // iOS: address bar expands and contracts
  // DELIBERATELY ignore prefers-reduced-motion: this is an art site and motion is the content.
  const pointer = trackPointer(() => renderer.domElement, signal);

  // Scroll -> signed impulse. ScrollTrigger only reports velocity; smoothing and the spring are in the loop below.
  let kick = 0, trigger = null;
  if (window.gsap && window.ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    trigger = ScrollTrigger.create({
      trigger: document.querySelector('main') || document.body, start: 'top top', end: 'bottom bottom',
      onUpdate: (self) => {
        const v = Math.max(-1, Math.min(1, (self.getVelocity() / FLOW.velFull) * SCROLL_GAIN));
        if (Math.abs(v) > Math.abs(kick)) kick = v;
      },
    });
  } else console.warn('Thiếu GSAP/ScrollTrigger: hoa chỉ trôi chậm, không phản ứng với cuộn.');
  // Lenis: smooth, lingering scrolling — actual scrollY remains the source of truth, so camera/spin springs stay unchanged,
  // with only a soft inertia layer added upfront. Lenis rAF runs in the GSAP ticker to stay in sync.
  let lenis = null;
  const ua = navigator.userAgent;
  const isSafari = /^((?!chrome|chromium|android|firefox|edge).)*safari/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);      // iPadOS pretending to be desktop
  if (window.Lenis && !isSafari) {
    lenis = new Lenis({ duration: 1.25, wheelMultiplier: 0.9, touchMultiplier: 1.6, smoothWheel: true });
    if (window.ScrollTrigger) lenis.on('scroll', ScrollTrigger.update);
    if (window.gsap) {
      gsap.ticker.add((time) => lenis.raf(time * 1000));
      gsap.ticker.lagSmoothing(0);
    }
    if (document.documentElement.classList.contains('is-loading')) lenis.stop();  // loader still present -> no scrolling yet
  }

  const rest = FLOW.restEnergy;
  let energy = 0, phase = 0, drift = 0, driftVel = 0;
  let scrollBlend = 1, scrollVel = 0;   // 0 = P0, 1 = P1. Start at P1 and spring back to P0.
  let tiltX = 0, tiltY = 0;             // scroll-driven base rotation, before spin
  let parallaxX = 0, parallaxY = 0, orbitTime = 0;
  const cameraTarget = new THREE.Vector3();
  const cameraOffset = new THREE.Vector3();
  const orbitY = new THREE.Vector3(0, 1, 0);
  const orbitX = new THREE.Vector3(1, 0, 0);
  let spinProg = 1;                     // separate spin progress: exponential lag, no overshoot (inertia without reversing)
  let themeCur = 0;                     // section color progress (0..SECN-1), delayed by exponential lag
  const flowerColors = [U.uC0, U.uC1, U.uC2, U.uC3, U.uC4, U.uDeep,
    glowU.uHalo, glowU.uMid, glowU.uCore, glowU.uStreak];
  const fromColors = flowerColors.map(({ value }) => value.clone());
  let paletteOffset = 0, colorFade = 1, currentSection = 0;
  function fadeToOffset(offset) {
    flowerColors.forEach(({ value }, i) => fromColors[i].copy(value));
    paletteOffset = offset;
    colorFade = 0;
  }
  addEventListener('click', (event) => {
    if (!begun || event.defaultPrevented || event.target.closest('dialog, a, button, input, textarea, select, [contenteditable]') ||
        !window.getSelection().isCollapsed) return;
    fadeToOffset((paletteOffset + 1) % TH.length);
  }, { signal });
  let skew = 0, lastY = scrollY, lastSkewT = '';  // A3: text skews with scroll velocity and settles smoothly
  let vinKey = '';                      // .vin based on section center: update only on state changes (no style churn)
  let dayBlend = 0, inkDark = false;    // light background blend (from theme.paper), exponential lag; caustics = quad shader (cauU.uDay)
  const daylight = document.querySelector('.daylight');
  const toneA = document.querySelector('.tone.a'), toneB = document.querySelector('.tone.b');
  let toneIdx = -1, toneOA = -1, toneOB = -1;
  const clock = new THREE.Clock();
  // ---- Landing P(-1) -> P0: starts exactly when the curtain opens ----
  // P(-1) ≡ P1, so the "intro" simply holds the P1 state until reveal, then releases the
  // P_TWEEN spring + P_SPIN lag to return to P0 — just like scrolling back from the bottom to the top.
  let begun = false, arrived = false;
  const begin = () => {
    if (begun) return;
    begun = true;
    scrollBlend = 1; scrollVel = 0; spinProg = 1;        // lock in the exact P1 state at reveal
    arrWall = performance.now();
    arrRec = true; arrI = 0; arrCount = 0; arrMaxMs = 0; arrMaxAt = 0;   // measure landing frame times separately
    document.documentElement.classList.remove('is-loading');
    renderer.domElement.style.opacity = '';             // let the active section control the canvas fade
    lenis?.start();
    requestAnimationFrame(() => trigger?.refresh?.());   // ScrollTrigger remeasures after scrolling is unlocked
  };
  let firstFrameResolve, firstFrame = false;
  const ready = new Promise((res) => { firstFrameResolve = res; });
  let p0kCur = 1;

  // ---- Debug stats (KEEP): frame time + element rects, instead of recording video ----
  // Usage: window.flower.stats()  |  open ?stats=1 to view the HUD in the lower-left corner.
  // stats(false) is the lightweight HUD version: no layout/rect reads, so the HUD itself does not cause debug jank.
  const FT_N = 240, ftBuf = new Float32Array(FT_N);
  let ftI = 0, ftCount = 0, ftLast = 0, hudLast = 0;
  const ARR_N = 900, arrBuf = new Float32Array(ARR_N);   // separate frame times for the P1->P0 landing (measured from reveal)
  let arrI = 0, arrCount = 0, arrRec = false;
  let arrWall = 0, arrMaxMs = 0, arrMaxAt = 0;         // timing of the worst landing frame (ms since reveal)
  const pctl = (arr, p) => arr.length ? arr[Math.max(0, Math.min(arr.length - 1, Math.round(p * (arr.length - 1))))] : 0;
  const summarize = (buf, count, cap) => {
    const n = Math.min(count, cap);
    const arr = Array.from(buf.subarray(0, n)).sort((a, b) => a - b);
    const avg = n ? arr.reduce((a, b) => a + b, 0) / n : 0;
    return {
      n, fps: avg ? +(1000 / avg).toFixed(1) : 0,
      avg: +avg.toFixed(2), p50: +pctl(arr, 0.5).toFixed(2),
      p95: +pctl(arr, 0.95).toFixed(2), p99: +pctl(arr, 0.99).toFixed(2), max: +pctl(arr, 1).toFixed(2),
      jank: n ? +(arr.filter((v) => v > 25).length / n).toFixed(3) : 0,      // >25ms: drops >=3 120Hz intervals
      drop: n ? +(arr.filter((v) => v > 16.7).length / n).toFixed(3) : 0,    // >16.7ms: drops >=2 120Hz intervals
    };
  };
  const ftPush = (ms) => {
    ftBuf[ftI] = ms; ftI = (ftI + 1) % FT_N; if (ftCount < FT_N) ftCount++;
    if (arrRec) {
      arrBuf[arrI] = ms; arrI = (arrI + 1) % ARR_N; if (arrCount < ARR_N) arrCount++;
      if (ms > arrMaxMs) { arrMaxMs = ms; arrMaxAt = Math.round(performance.now() - arrWall); }
    }
  };
  const rectOf = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
  };
  const ndcBounds = () => {
    let maxX = -Infinity, minY = Infinity;
    for (const v of hullWorld) {
      p0V.copy(v).project(camera);
      if (p0V.x > maxX) maxX = p0V.x;
      if (p0V.y < minY) minY = p0V.y;
    }
    return { right: +maxX.toFixed(4), bottom: +minY.toFixed(4) };
  };
  const stats = (full = true) => {
    const ft = summarize(ftBuf, ftCount, FT_N);
    const arrt = summarize(arrBuf, arrCount, ARR_N);
    return {
      frames: ft.n, fps: ft.fps, avg: ft.avg, p50: ft.p50, p95: ft.p95, p99: ft.p99, max: ft.max,
      jank: ft.jank, drop: ft.drop,
      arrivalFt: { ...arrt, maxAt: arrMaxAt },            // maxAt: when the worst frame occurred (ms since reveal)
      arrival: { begun, arrived, spin: +spinProg.toFixed(3) },
      scroll: { y: Math.round(scrollY), max: Math.round(scrollMax), blend: +scrollBlend.toFixed(3) },
      vp: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      ...(full ? {
        flower: ndcBounds(),
        rects: { loader: rectOf('#loader'), mark: rectOf('.loader-mark'), title: rectOf('.sec:first-child .sectitle'), verse: rectOf('.sec:first-child .verse'), canvas: rectOf('canvas') },
      } : null),
    };
  };
  const hud = /[?&]stats=1/.test(location.search) ? (() => {
    const d = document.createElement('div');
    d.id = 'stats-hud';
    d.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:12;padding:8px 10px;border-radius:6px;pointer-events:none;white-space:pre;font:400 11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;color:#8ff;background:rgba(8,10,20,.72);text-shadow:0 1px 0 #000';
    document.body.appendChild(d);
    return d;
  })() : null;
  let fpsHud, fpsStart = 0, fpsFrames = 0;
  const showFPS = (visible = true) => {
    if (!visible) {
      fpsHud?.remove();
      fpsHud = undefined;
      fpsStart = fpsFrames = 0;
      return;
    }
    if (fpsHud) return;
    fpsHud = document.createElement('output');
    fpsHud.id = 'fps-hud';
    fpsHud.setAttribute('aria-hidden', 'true');
    fpsHud.style.cssText = 'position:fixed;top:12px;right:12px;z-index:12;padding:5px 8px;border-radius:6px;pointer-events:none;font:500 12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#8ff;background:rgba(8,10,20,.72)';
    fpsHud.textContent = '— FPS';
    document.body.appendChild(fpsHud);
  };
  const resetFPS = () => {
    fpsStart = fpsFrames = 0;
    if (fpsHud) fpsHud.textContent = '— FPS';
  };
  document.addEventListener('visibilitychange', resetFPS, { signal });
  if (new URLSearchParams(location.search).get('fps') === '1') showFPS();
  const renderFrame = () => {
    const nowMs = performance.now();
    if (ftLast) ftPush(nowMs - ftLast);              // actual frame time (not clamped like simulation dt)
    ftLast = nowMs;
    const dt = Math.min(clock.getDelta(), 0.05);
    const target = kick, mag = Math.abs(target); kick *= Math.exp(-dt * FLOW.kickDecay);
    energy += (mag - energy) * (1 - Math.exp(-dt * (mag > energy ? FLOW.attack : FLOW.decay)));
    driftVel += (SPRING.k * (target - drift) - SPRING.c * driftVel) * dt; drift += driftVel * dt;
    phase += dt * (FLOW.speedRest + FLOW.speedActive * energy);  // accumulate time so the flow does not jerk when energy changes
    U.uEnergy.value = rest + (1 - rest) * energy; U.uPhase.value = phase; U.uDrift.value = drift;
    U.uTime.value = clock.elapsedTime;
    U.uWind.value = 1 - WIND.fadeOnScroll * energy;
    // Idle motion: very slow elliptical drift, slight tilt, scale "breathing" — a floating object that never stands still.
    // (runs even when the OS enables reduced motion — intentionally bypassed)
    // Lerp P0 -> P1 with scroll: target = smoothstep of scroll, but s passes through a spring
    // (P_TWEEN) for a heavy feel: slow acceleration, slight overshoot, then settling.
    const smax = scrollMax;                          // cached by measureLayout(): avoid reading scrollHeight each frame (forced layout)
    const f = smax > 0 ? Math.max(0, Math.min(1, scrollY / smax)) : 0;
    // A3: text tilts with the flow — skewY responds to actual scroll velocity (px/s), settling smoothly with exponential lag
    if (dt > 0 && !lean) {
      const vel = (scrollY - lastY) / dt; lastY = scrollY;
      const tgt = Math.max(-4.5, Math.min(4.5, vel * 0.0028));
      skew += (tgt - skew) * (1 - Math.exp(-dt * 7));
      const t = Math.abs(skew) < 0.02 ? '' : 'skewY(' + skew.toFixed(3) + 'deg)';
      if (t !== lastSkewT) { secs.forEach(el => el.style.transform = t); lastSkewT = t; }
    } else if (dt > 0) lastY = scrollY;
    // Reveal verse/heading as the section passes the middle of the viewport (viewport center within section bounds)
    const vc = scrollY + innerHeight * 0.5;
    const key = secs.map((el, i) => (secBounds[i] && secBounds[i][0] <= vc && vc < secBounds[i][1]) ? '1' : '0').join('');
    if (key !== vinKey) {
      vinKey = key;
      secs.forEach((el, i) => {
        const active = key.charAt(i) === '1';
        if (el.classList.contains('vin') === active) return;
        el.classList.toggle('vin', active);
        titleMotion?.setActive(i, active);
      });
    }
    // ---- SECTION COLORS ----
    // Continuous progress 0..SECN-1 (section 1 -> last section), slightly delayed by exponential lag for smooth color changes.
    // Each section has a palette: petals + glow + deep (shader) and background hue (tone). Text does NOT change color.
    const kT = begun ? Math.max(0, Math.min(SECN - 1, f * (SECN - 1))) : 0;
    const section = Math.round(kT);
    if (section !== currentSection) {
      currentSection = section;
      if (paletteOffset) fadeToOffset(0);
    }
    themeCur += (kT - themeCur) * (1 - Math.exp(-dt * 2.4));
    if (Math.abs(kT - themeCur) < 0.001) themeCur = kT;
    const thI = Math.min(SECN - 2, Math.max(0, Math.floor(themeCur)));
    const thT = smoothstep(0, 1, Math.min(1, Math.max(0, themeCur - thI)));
    const paletteIndex = (thI + paletteOffset) % TH.length;
    const A = TH[paletteIndex], B = TH[(paletteIndex + 1) % TH.length];
    for (let ci = 0; ci < 5; ci++) U['uC' + ci].value.copy(A.ramp[ci]).lerp(B.ramp[ci], thT);
    U.uDeep.value.copy(A.deep).lerp(B.deep, thT);
    ['halo', 'mid', 'core', 'streak'].forEach((k, i) => {
      glowU['u' + k[0].toUpperCase() + k.slice(1)].value.copy(A.glow[i]).lerp(B.glow[i], thT);
    });
    if (colorFade < 1) {
      colorFade = Math.min(1, colorFade + dt / .45);
      const remaining = 1 - smoothstep(0, 1, colorFade);
      flowerColors.forEach(({ value }, i) => value.lerp(fromColors[i], remaining));
    }
    // Background: cross-fade 2 tone layers (only opacity writes -> compositor, no repaint); background color changes once per boundary
    if (toneA && toneB) {
      if (toneIdx !== thI) {
        toneIdx = thI;
        toneA.style.backgroundColor = THEMES[thI].tone;
        toneB.style.backgroundColor = THEMES[thI + 1].tone;
        toneOA = toneOB = -1;
      }
      const oa = THEMES[thI].toneA * (1 - thT), ob = THEMES[thI + 1].toneA * thT;
      if (Math.abs(oa - toneOA) > 0.004) { toneOA = oa; toneA.style.opacity = oa.toFixed(3); }
      if (Math.abs(ob - toneOB) > 0.004) { toneOB = ob; toneB.style.opacity = ob.toFixed(3); }
    }
    // Light background (paper) = theme.paper, retaining exponential lag for caustics/dust
    const paperT = THEMES[thI].paper + (THEMES[thI + 1].paper - THEMES[thI].paper) * thT;
    dayBlend += (paperT - dayBlend) * (1 - Math.exp(-dt * 2));
    // Snap to the target when close: otherwise dayBlend approaches 1 from below and caustics/paper always fall ~4% short
    if (Math.abs(paperT - dayBlend) < 0.002) dayBlend = paperT;
    // Text: switch to dark ink when the background is light for sufficient contrast. Change only ONCE at the threshold;
    // the CSS transition (color .7s) handles smoothing, avoiding an abrupt color change.
    const inkShould = dayBlend > 0.45;
    if (inkShould !== inkDark) {
      inkDark = inkShould;
      document.documentElement.style.setProperty('--ink', inkDark ? '#14151f' : PAL.ink);
    }
    // Touch .daylight styles only when necessary: at dayBlend=0, display:none removes one composited layer per frame.
    if (daylight && (dayBlend > 0.001 || daylight.style.display !== 'none')) {
      const on = dayBlend > 0.001;
      daylight.style.display = on ? '' : 'none';
      if (on) daylight.style.opacity = (dayBlend * 0.97).toFixed(3);
    }
    cauU.uDay.value = dayBlend;        // sunlit ripples follow the same whiteness — alpha 0 outside sec5, so the GPU mostly skips them
    caustics.visible = dayBlend > 0.01; // outside sec5: skip the full-screen pass entirely instead of rasterizing and discarding
    dustU.uDrift.value = scrollY * DUST.driftK;          // dust drifts more slowly than the page -> distant layer
    if (begun && dustIntro < 1) dustIntro = Math.min(1, dustIntro + dt / 3.6);
    dustU.uIntro.value = dustIntro;
    dustU.uOpacity.value = DUST.opacity * (1 - dayBlend) * smoothstep(0, 0.16, dustIntro);
    dust.visible = foregroundDust.visible = begun && dayBlend < 0.99;
    // Before the curtain opens, target = 1 (hold P1) -> load in the exact P1 state; only after reveal does the spring return to P0.
    const sTarget = begun ? smoothstep(0, 1 / (SECN - 1), f) : 1;   // 0 = P0, 1 = P1 (end of section 2)
    scrollVel += (P_TWEEN.k * (sTarget - scrollBlend) - P_TWEEN.c * scrollVel) * dt;
    scrollBlend += scrollVel * dt;
    // settle completely near the target to avoid bouncing indefinitely around 0/1
    if (Math.abs(sTarget - scrollBlend) < 0.0008 && Math.abs(scrollVel) < 0.002) { scrollBlend = sTarget; scrollVel = 0; }
    if (begun && !arrived && sTarget === 0 && scrollBlend === 0 && scrollVel === 0) { arrived = true; arrRec = false; }  // landing complete: stop measuring
    const s = 1 - scrollBlend;
    // Responsive P0: zoom out on narrow screens based on flower width (shared by landing and camera)
    p0kCur = Math.max(1, (FRAME.flowerW / FRAME.p0Fill)
      / (2 * Math.tan(THREE.MathUtils.degToRad(P0.cam.fov / 2)) * camera.aspect) / FRAME.p0Dist);
    {
      // Freeze idle orbit during camera input; petal shader time continues uninterrupted.
      if (!pointer.lastMove || nowMs - pointer.lastMove > 800) orbitTime += dt;
      const ease = 1 - Math.exp(-dt * 4);
      const strength = THREE.MathUtils.lerp(0.5, 2, THREE.MathUtils.clamp(scrollBlend, 0, 1));
      parallaxX += (pointer.x * 0.15 * strength - parallaxX) * ease;
      parallaxY += (pointer.y * 0.1 * strength - parallaxY) * ease;
      const t = orbitTime, TAU = Math.PI * 2;
      group.position.x = Math.sin(t * TAU / ORBIT.px) * ORBIT.rx;
      group.position.y = Math.cos(t * TAU / ORBIT.py) * ORBIT.ry + (P0.py - P1.py) * s;
      group.rotation.z = Math.sin(t * TAU / ORBIT.pz) * ORBIT.rz + (P0.rz - P1.rz) * s
                       + (P_SPIN.axis === 'z' ? P_SPIN.rad * spinProg : 0);
      group.scale.setScalar((1 + ORBIT.breathe * Math.sin(t * TAU / ORBIT.pb)) * (1 + (P0.scale - P1.scale) * s));
    }
    // Keep the scroll transition; do not tilt the flower with the mouse.
    const tiltEase = 1 - Math.exp(-dt * 1.7);
    tiltY += ((P0.ry - P1.ry) * s - tiltY) * tiltEase;
    tiltX += ((P0.rx - P1.rx) * s - tiltX) * tiltEase;
    // Spin follows its own exponentially lagged progress without overshooting.
    // Reverse scrolling rotates back toward P0.
    spinProg += (sTarget - spinProg) * (1 - Math.exp(-dt * P_SPIN.lag));
    if (P_SPIN.axis === 'y') { group.rotation.y = tiltY + P_SPIN.rad * spinProg; group.rotation.x = tiltX; }
    else if (P_SPIN.axis === 'x') { group.rotation.x = tiltX + P_SPIN.rad * spinProg; group.rotation.y = tiltY; }
    else { group.rotation.x = tiltX; group.rotation.y = tiltY; }
    // Camera: P0 (close-up, anchored bottom-right) -> P1 (default fit).
    const camDefZ = frameZ(camera.aspect);
    // p0kCur zooms out on narrow screens to fit the flower's width.
    camera.position.x = THREE.MathUtils.lerp(P0.cam.x * p0kCur, P1.cam.x, 1 - s);
    camera.position.y = THREE.MathUtils.lerp(P0.cam.y * p0kCur, P1.cam.y, 1 - s);
    camera.position.z = THREE.MathUtils.lerp(P0.cam.z * p0kCur, P1.cam.z ?? camDefZ, 1 - s);
    const fovNow = THREE.MathUtils.lerp(P0.cam.fov, P1.cam.fov, 1 - s);
    if (fovNow !== camera.fov) { camera.fov = fovNow; camera.updateProjectionMatrix(); }   // Update the projection only when the field of view changes.
    cameraTarget.set(THREE.MathUtils.lerp(p0Look.x, P1.cam.lookX, 1 - s), THREE.MathUtils.lerp(p0Look.y, P1.cam.lookY, 1 - s), 0);
    // Orbit around the flower while preserving the neutral composition.
    cameraOffset.copy(camera.position).sub(group.position)
      .applyAxisAngle(orbitY, parallaxX)
      .applyAxisAngle(orbitX, parallaxY);
    camera.position.copy(group.position).add(cameraOffset);
    cameraTarget.sub(group.position)
      .applyAxisAngle(orbitY, parallaxX)
      .applyAxisAngle(orbitX, parallaxY)
      .add(group.position);
    camera.lookAt(cameraTarget);
    renderer.render(scene, camera);
    if (!firstFrame) { firstFrame = true; firstFrameResolve(); }   // first frame drawn -> loader may close
    if (fpsHud) {
      if (!fpsStart) fpsStart = nowMs;
      else fpsFrames++;
      const elapsed = nowMs - fpsStart;
      if (elapsed >= 1000) {
        fpsHud.textContent = `${(fpsFrames * 1000 / elapsed).toFixed(1)} FPS`;
        fpsStart = nowMs;
        fpsFrames = 0;
      }
    }
    if (hud && nowMs - hudLast > 400) {
      hudLast = nowMs;
      const s = stats(false);                          // lightweight version: no layout reads -> HUD does not cause jank
      hud.textContent = `fps ${s.fps}  ft ${s.avg}  p95 ${s.p95}  p99 ${s.p99}  max ${s.max}  jank ${(s.jank * 100).toFixed(0)}%\n`
        + `arrival ft p95 ${s.arrivalFt.p95}  max ${s.arrivalFt.max}@${(s.arrivalFt.maxAt / 1000).toFixed(1)}s  n ${s.arrivalFt.n}\n`
        + `arrival begun ${s.arrival.begun ? 'y' : 'n'} settled ${s.arrival.arrived ? 'y' : 'n'} spin ${s.arrival.spin}\n`
        + `scroll ${s.scroll.y}/${s.scroll.max}  blend ${s.scroll.blend}  ${s.vp.w}x${s.vp.h}`;
    }
  };
  renderer.setAnimationLoop(renderFrame);
  let sceneDisposed = false;
  const dispose = () => {
    sceneDisposed = true;
    ac.abort(); trigger?.kill(); renderer.setAnimationLoop(null);
    showFPS(false);
    titleMotion?.dispose();
    group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    dust.geometry.dispose(); foregroundDust.geometry.dispose(); dust.material.dispose(); // Shared material.
    glowTex.dispose(); dustSprite.dispose(); cauRT.dispose();   // texture/RT bake
    renderer.dispose(); renderer.domElement.remove();
  };
  async function recoverWebGL() {
    const fallbackShaders = await loadShaders();
    if (sceneDisposed) return;
    const previous = renderer;
    const oldCanvas = previous.domElement;
    const fallback = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: KEEP_BUFFER });
    fallback.domElement.style.opacity = oldCanvas.style.opacity;
    for (const object of group.children) {
      const material = object.material;
      if (!material?.uniforms) continue;
      if (material.uniforms.uGlowTex) {
        material.vertexShader = fallbackShaders.GLOW_VERT;
        material.fragmentShader = fallbackShaders.GLOW_FRAG;
      } else {
        material.vertexShader = fallbackShaders.VERT;
        material.fragmentShader = fallbackShaders.FRAG;
      }
      material.needsUpdate = true;
    }
    previous.dispose();
    renderer = fallback;
    ({ caustics, cauU, cauRT } = createCaustics({ renderer, scene, camera, U }));
    oldCanvas.replaceWith(renderer.domElement);
    fit();
    Object.assign(window.flower, { renderer, cauU, cauRT });
    renderer.setAnimationLoop(renderFrame);
  }
  window.flower = { U, glowU, dustU, cauU, renderer, cauRT, glowTex, dustSprite, camera, group, p0Look,
    dispose, showFPS,
    // Debug palette: apply ONE palette to all themes (compare flower colors in the same layout).
    // flower.setPalette({ ramp:[5], deep, glow:{halo,mid,core,streak}, tone, toneA, paper })
    setPalette: (p) => {
      if (!p || !Array.isArray(p.ramp) || p.ramp.length !== 5) return false;
      for (let i = 0; i < THEMES.length; i++) {
        const t = THEMES[i];
        t.ramp = p.ramp.slice();
        if (p.deep) t.deep = p.deep;
        if (p.glow) t.glow = { halo: p.glow.halo, mid: p.glow.mid, core: p.glow.core, streak: p.glow.streak };
        if (p.tone !== undefined) t.tone = p.tone;
        if (p.toneA !== undefined) t.toneA = p.toneA;
        if (p.paper !== undefined) t.paper = p.paper;
        TH[i].ramp = t.ramp.map((h) => new THREE.Color(h));
        TH[i].deep = new THREE.Color(t.deep);
        TH[i].glow = ['halo', 'mid', 'core', 'streak'].map((k) => new THREE.Color(t.glow[k]));
      }
      toneIdx = -1;                       // force background layer redraw
      return true;
    },
    // Measure flower edge NDC (using the rest-pose hull) — check bottom 5% / right -5% anchoring
    ndcBounds,
    // Debug (keep): frame time + element positions + landing/scroll state
    stats,
    getState: () => ({ s: +scrollBlend.toFixed(3), theme: +themeCur.toFixed(2), cam: camera.position.toArray().map(v => +v.toFixed(1)), fov: camera.fov, rot: [group.rotation.x, group.rotation.y, group.rotation.z].map(v => +v.toFixed(3)), spin: +spinProg.toFixed(3), begun, arrived }) };
  if (renderer.isWebGPURenderer) renderer.onDeviceLost(info => {
    resetFPS();
    console.warn('WebGPU device lost; switching to WebGL.', info.message);
    recoverWebGL().catch(error => console.error('WebGL recovery failed:', error));
  });
  return { ready, begin, measure: measureLayout };
}

// ---------- Boot ----------
(async function boot() {
  const prog = (v) => window.__load && window.__load(v);
  const MIN_SHOW = 900, FILL = 420;                  // show for at least 0.9s; last 0.42s lets the bar finish
  const t0 = window.__loadT0 || performance.now();
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
  // Wait for resources to actually finish (load: libs/CSS + fonts: woff2), not just the flower's first frame.
  // This prevents the loader from closing early while the network is still loading resources.
  const loadDone = document.readyState === 'complete' ? Promise.resolve()
    : new Promise((r) => addEventListener('load', r, { once: true }));
  let app = null;
  try {
    prog(52);                                        // 4 CDN scripts have executed, main.js starts
    const renderer = await createWebGPURenderer({ preserveDrawingBuffer: KEEP_BUFFER });
    const shaders = renderer ? null : await loadShaders();
    prog(72);                                        // renderer and fallback shaders ready
    app = await initScene(shaders, renderer);
    prog(90);                                        // scene built: baking complete, textures ready
    await Promise.all([
      withTimeout(app.ready, 4000),                  // first frame drawn
      withTimeout(loadDone, 30000),                  // all resources (libs, CSS)
    ]);
    // CSS (including @font-face) only registers fonts AFTER load -> wait for the actual woff2 files here.
    await withTimeout((document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve(), 15000);
    app?.measure?.();                                  // remeasure sections after fonts change (before opening the curtain)
  } catch (err) {
    console.error('Không khả thi:', err);            // still open the loader to avoid leaving the page stuck
  }
  initBreath();
  prog(100);
  // Loader opened itself before the app was ready: release the P1->P0 spring as soon as the first frame is drawn (canvas still hidden -> no flash)
  if (window.__revealMode === 'fallback') { if (app) app.begin(); return; }
  // The bar reaches 100 only at the end, avoiding a stall at 99% throughout the minimum display wait.
  const elapsed = performance.now() - t0;
  await new Promise((r) => setTimeout(r, Math.max(0, MIN_SHOW - FILL - elapsed)));
  prog(100);
  await new Promise((r) => setTimeout(r, FILL));
  if (window.__revealLoader) window.__revealLoader(app && app.begin);
  else if (app) app.begin();                         // in case old HTML has no loader
})();
