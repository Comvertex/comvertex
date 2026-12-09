/* The weave — persistent node field, production OGL re-implementation
   of the prototype's canvas-2D reference.

   · viewport-sized WebGL canvas (fixed), field parallaxes at 0.3× scroll
   · density: area/16000 (≥700px) — ~90 nodes/viewport at 1440, cap 440;
     area/9000 below 700px (~mobile reference density)
   · every ~43rd node is orange, links glow warm
   · links within 150px (105px <700px); alphas run ~50% above the
     prototype reference (client asked for a more present field)
   · gaussian pointer pull (lerp 0.05), faint upward drift, edge wrap
   · per-scene mood: density +15% on Portfolio, −30% and slowed on Contact
   · 60fps cap, DPR ≤2, paused when tab hidden
   · reduced motion: one seeded still frame, no drift, no pointer

   v3 — the weave is the graph. The first N particles of the pool are
   tagged as graph nodes (N = projects + topics). A tagged particle
   flows like any other until captured: a per-particle capture value
   (eased ~0.075/frame, smoothstepped) blends its drawn position, size,
   colour and alpha from the flow toward a structural target. Release
   eases it back from wherever it is. Proximity and cursor links are
   weighted by (1 − capture); semantic edges by the capture of both
   ends. With nothing captured or highlighted every one of those terms
   is an exact identity, so the home page is the v2 weave — verified by
   ?weavecheck against a verbatim copy of the v2 module. */

import { Renderer, Program, Mesh, Geometry, Transform } from 'ogl';

export type GraphMode = 'ambient' | 'local' | 'focus';

export interface WeaveGraphNode {
  id: string;
  type: string; // 'project' | facet type
  label: string;
}

export interface WeaveGraph {
  nodes: WeaveGraphNode[];
  edges: [number, number][];
}

/** document-space rect of the box the local cluster centres on */
export interface AnchorBox {
  x: number; // centre, viewport x
  y: number; // centre, document y
  w: number;
  h: number;
}

export interface WeaveHandle {
  setMood(density: number, speed: number): void;
  setFocusRect(rect: DOMRect | null): void;
  landOrangeNode(x: number, y: number): void;
  /** live palette swap when the visitor flips the theme toggle */
  setDark(dark: boolean): void;
  /** begin rendering (no-op if already running) — used with startPaused */
  start(): void;
  destroy(): void;

  // ── v3 graph ──
  setGraph(graph: WeaveGraph): void;
  /** switch capture mode. `pre` is the destination box measured before
      the page is shown, `preScroll` the scroll it will land at — the
      cluster flies straight there and is held until thaw(). */
  setRoute(mode: GraphMode, cur: string | null, pre?: AnchorBox | null, preScroll?: number): void;
  /** live measure of the cluster box once the page is mounted */
  setAnchorSource(fn: (() => AnchorBox | null) | null): void;
  /** the new page is in place at its final scroll — track it rigidly.
      `jumped`: the scroll was just set by a route change (not the
      visitor), so the field's parallax absorbs it instead of jumping */
  thaw(jumped?: boolean): void;
  /** next frame lands every capture in its final state (direct loads) */
  snap(): void;
  /** row/chip/search highlight; landEl: the row dot the node lands on */
  highlight(id: string | null, landEl?: Element | null): void;
  hover(id: string | null): void;
  select(id: string | null): void;
  setFilter(type: string | null): void;
  /** nearest captured node under a viewport point */
  pick(x: number, y: number, touch?: boolean): string | null;
  dragStart(id: string): void;
  dragMove(x: number, y: number): void;
  dragEnd(): void;
  readonly mode: GraphMode;

  // weavecheck only (debug option)
  __step?(now: number): void;
  __buffers?(): Record<string, unknown>;
}

export interface WeaveOptions {
  canvas: HTMLCanvasElement;
  reduced: boolean;
  /** dark theme: nodes/links in whisper blue, accent lifted */
  dark?: boolean;
  seed?: number;
  /** build everything but hold rendering until start() — lets the sunrise
      veil run without WebGL cost, then fade the field in after landing */
  startPaused?: boolean;
  /** 404: one orange node sits alone, unconnected — anchor in viewport px */
  loneAnchor?: () => { x: number; y: number } | null;
  /** label layer for captured nodes (2D canvas above the weave) */
  labels?: HTMLCanvasElement | null;
  /** weavecheck: expose __step / __buffers */
  debug?: boolean;
}

const MAX_NODES = 440;
const MAX_SEGS = 4200;
const MAX_SEM = 600; // semantic edge headroom beyond the weave's own cap
const EXTRA = 2; // point slots past the pool: 404 lone node, current-node halo

const BLUE_LIGHT_THEME = [43 / 255, 95 / 255, 163 / 255] as const; // --blue-500
const ORANGE_LIGHT_THEME = [194 / 255, 73 / 255, 28 / 255] as const; // --orange-600
const BLUE_DARK_THEME = [127 / 255, 165 / 255, 207 / 255] as const; // --blue-300
const ORANGE_DARK_THEME = [216 / 255, 98 / 255, 47 / 255] as const; // lifted accent
const INK_LIGHT = '74,92,119'; // --ink-2 family, label ink
const INK_DARK = '169,182,201';

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface WNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  orange: boolean;
  a: number; // current alpha (density modulation)
  g: number; // cursor-contact glow (0..1, eased)
  gt: number; // glow target set by the cursor pass each frame
  px: number; // projected draw pos (CSS px, viewport space)
  py: number;
}

const POINT_VERT = /* glsl */ `
attribute vec2 position;
attribute float aSize;
attribute vec4 aColor;
attribute float aRing;
uniform vec2 uRes;
varying vec4 vColor;
varying float vRing;
void main() {
  vColor = aColor;
  vRing = aRing;
  vec2 clip = position / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = aSize;
}
`;

// aRing = 0 is the v2 sprite, unchanged; 1 draws a hairline ring
// (arena nodes and the current-node halo in the graph)
const POINT_FRAG = /* glsl */ `
precision mediump float;
varying vec4 vColor;
varying float vRing;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a;
  if (vRing > 0.5) {
    a = (smoothstep(0.5, 0.44, d) - smoothstep(0.38, 0.32, d)) * vColor.a;
  } else {
    a = smoothstep(0.5, 0.32, d) * vColor.a;
  }
  gl_FragColor = vec4(vColor.rgb * a, a);
}
`;

const LINE_VERT = /* glsl */ `
attribute vec2 position; // x: 0..1 along segment, y: -0.5..0.5 across
attribute vec2 iA;
attribute vec2 iB;
attribute vec4 iColor;
attribute float iFlow;
uniform vec2 uRes;
uniform float uWidth;
varying vec4 vColor;
varying float vX;
varying float vFlow;
void main() {
  vColor = iColor;
  vX = position.x;
  vFlow = iFlow;
  vec2 dir = iB - iA;
  float len = max(length(dir), 0.0001);
  vec2 n = vec2(-dir.y, dir.x) / len;
  vec2 p = iA + dir * position.x + n * uWidth * position.y;
  vec2 clip = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`;

const LINE_FRAG = /* glsl */ `
precision mediump float;
varying vec4 vColor;
varying float vX;
varying float vFlow;
uniform float uTime;
uniform vec3 uAccent;
void main() {
  float a = vColor.a;
  vec3 rgb = vColor.rgb;
  if (vFlow > 0.5) {
    // energy drains from the node (x=0) toward the cursor (x=1):
    // the line stays solid link-blue while a distinct orange packet
    // travels along it — colour does the work, not transparency
    float wave = 0.5 + 0.5 * sin((vX * 2.0 - uTime * 1.6) * 6.28318);
    float band = smoothstep(0.62, 0.95, wave);
    rgb = mix(rgb, uAccent, band);
    a *= 0.9 + 0.5 * band;
  }
  gl_FragColor = vec4(rgb * a, a);
}
`;

/* local cluster: neighbour order, top to bottom */
/* retarget spring, per 60fps frame: ω ≈ 0.14, critically damped */
const SPRING_K = 0.02;
const SPRING_C = 2 * Math.sqrt(SPRING_K);
const GOAL_EASE = 0.1;

const RING_ORDER = ['project', 'arena', 'method', 'industry', 'challenge', 'skill', 'stack'];
const NODE_R: Record<string, number> = { project: 4.6, arena: 4, method: 3.1 };

export function createWeave(opts: WeaveOptions): WeaveHandle {
  const { canvas, reduced } = opts;
  let BLUE = opts.dark ? BLUE_DARK_THEME : BLUE_LIGHT_THEME;
  let ORANGE = opts.dark ? ORANGE_DARK_THEME : ORANGE_LIGHT_THEME;
  let INK = opts.dark ? INK_DARK : INK_LIGHT;
  // DPR cap: ≤2 desktop, ≤1.5 on small screens — fill rate is the
  // dominant cost on weak mobile GPUs and the field reads identically
  let dpr = Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.5 : 2);
  const rnd =
    reduced || opts.seed != null ? mulberry32(opts.seed ?? 20260719) : Math.random;

  const renderer = new Renderer({
    canvas,
    dpr,
    alpha: true,
    depth: false,
    antialias: false,
    premultipliedAlpha: true,
    powerPreference: 'low-power',
  });
  const gl = renderer.gl;
  const scene = new Transform();

  // ── geometry: points ──
  const posData = new Float32Array((MAX_NODES + EXTRA) * 2);
  const sizeData = new Float32Array(MAX_NODES + EXTRA);
  const colorData = new Float32Array((MAX_NODES + EXTRA) * 4);
  const ringData = new Float32Array(MAX_NODES + EXTRA);

  const pointGeo = new Geometry(gl, {
    position: { size: 2, data: posData, usage: gl.DYNAMIC_DRAW },
    aSize: { size: 1, data: sizeData, usage: gl.DYNAMIC_DRAW },
    aColor: { size: 4, data: colorData, usage: gl.DYNAMIC_DRAW },
    aRing: { size: 1, data: ringData, usage: gl.DYNAMIC_DRAW },
  });
  const pointProgram = new Program(gl, {
    vertex: POINT_VERT,
    fragment: POINT_FRAG,
    uniforms: { uRes: { value: [1, 1] } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  pointProgram.setBlendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const points = new Mesh(gl, { geometry: pointGeo, program: pointProgram, mode: gl.POINTS });
  points.setParent(scene);

  // ── geometry: instanced line quads ──
  const SEG_CAP = MAX_SEGS + MAX_SEM;
  const quad = new Float32Array([0, -0.5, 1, -0.5, 0, 0.5, 1, 0.5]);
  const iAData = new Float32Array(SEG_CAP * 2);
  const iBData = new Float32Array(SEG_CAP * 2);
  const iColorData = new Float32Array(SEG_CAP * 4);
  const iFlowData = new Float32Array(SEG_CAP);

  const lineGeo = new Geometry(gl, {
    position: { size: 2, data: quad },
    iA: { size: 2, data: iAData, instanced: 1, usage: gl.DYNAMIC_DRAW },
    iB: { size: 2, data: iBData, instanced: 1, usage: gl.DYNAMIC_DRAW },
    iColor: { size: 4, data: iColorData, instanced: 1, usage: gl.DYNAMIC_DRAW },
    iFlow: { size: 1, data: iFlowData, instanced: 1, usage: gl.DYNAMIC_DRAW },
  });
  const lineProgram = new Program(gl, {
    vertex: LINE_VERT,
    fragment: LINE_FRAG,
    uniforms: {
      uRes: { value: [1, 1] },
      uWidth: { value: 1 },
      uTime: { value: 0 },
      uAccent: { value: [ORANGE[0], ORANGE[1], ORANGE[2]] },
    },
    transparent: true,
    cullFace: false,
    depthTest: false,
    depthWrite: false,
  });
  lineProgram.setBlendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const lines = new Mesh(gl, {
    geometry: lineGeo,
    program: lineProgram,
    mode: gl.TRIANGLE_STRIP,
  });
  lines.setParent(scene);

  // ── simulation state ──
  const nodes: WNode[] = [];
  for (let i = 0; i < MAX_NODES; i++) {
    nodes.push({
      x: rnd(),
      y: rnd(),
      vx: (rnd() * 2 - 1) * 0.00014,
      vy: (rnd() * 2 - 1) * 0.00014 - 0.00005,
      r: 0.8 + rnd() * 1.1,
      orange: i % 43 === 7,
      a: 1,
      g: 0,
      gt: 0,
      px: 0,
      py: 0,
    });
  }

  // ── v3 capture state (parallel arrays; neutral = v2) ──
  const cap = new Float32Array(MAX_NODES); // eased capture 0..1
  const ce = new Float32Array(MAX_NODES); // smoothstepped capture
  const dim = new Float32Array(MAX_NODES).fill(1);
  const la = new Float32Array(MAX_NODES); // label alpha
  const sx = new Float32Array(MAX_NODES); // smoothed target, viewport px
  const sy = new Float32Array(MAX_NODES);
  const svx = new Float32Array(MAX_NODES); // target velocity (spring)
  const svy = new Float32Array(MAX_NODES);
  const gsx = new Float32Array(MAX_NODES); // eased goal the spring chases
  const gsy = new Float32Array(MAX_NODES);
  const held = new Uint8Array(MAX_NODES); // 1 while a target is live
  const docAnchored = new Uint8Array(MAX_NODES); // target tracks page scroll

  let G: {
    nodes: WeaveGraphNode[];
    edges: Int32Array;
    nb: number[][];
    idx: Map<string, number>;
    tagged: number;
    hx: Float32Array;
    hy: Float32Array;
    ph: Float32Array;
    laid: boolean;
  } | null = null;
  let mode: GraphMode = 'ambient';
  let curIdx = -1;
  let hoverIdx = -1;
  let selIdx = -1;
  let extIdx = -1;
  let dragIdx = -1;
  const dragPt = { x: 0, y: 0 };
  let filter: string | null = null;
  let landEl: Element | null = null;
  let hotIdx = -1;
  let hotE = 0;
  /** the current (or fading) highlight came from a portfolio row, which
      draws no lines into the field: only its particle lands on the dot */
  let hotLands = false;
  const ring = new Map<number, { side: number; row: number; cnt: number }>();
  const anchor = { x: 0, y: 0, w: 0, h: 0, rx: 110, r: 200, set: false };
  let anchorSource: (() => AnchorBox | null) | null = null;
  let frozenScroll: number | null = null; // pre-measured, page not yet shown
  let lastScroll = window.scrollY;
  // route changes jump the scroll (restored / reset); the field must not
  // jump with it, so the parallax absorbs those jumps. 0 until a route
  // change, so (scrollY - 0) is scrollY exactly — the v2 field.
  let parallaxShift = 0;
  // while a route change is in flight the field holds its parallax: any
  // scroll the swap makes is absorbed at thaw (null = not in transit)
  let transitScroll: number | null = null;
  let labelsDirty = false;
  let monoFont = 'monospace';
  let snapNext = false;

  let w = 0;
  let h = 0;
  let pad = 150;
  let linkR = 150;
  let fieldW = 0;
  let fieldH = 0;
  let baseCount = 0;

  const ptr = { x: 0.72, y: 0.2, tx: 0.72, ty: 0.2 };
  const mood = { density: 1, speed: 1, dCur: 1, sCur: 1 };
  // rect is retained while strength fades out, so the radius eases back
  const focus = { rect: null as DOMRect | null, active: false, s: 0 };
  let landing: { node: WNode; x: number; y: number; t: number } | null = null;
  let destroyed = false;
  let paused = false;
  let halted = false; // governor gave up — hold the last frame
  let raf = 0;
  let lastFrame = 0;
  let lastTime = performance.now();
  let shown = false;

  /* Frame-time governor: if a device can't hold the target frame rate,
     step down — first render resolution, then node density, and as a
     last resort hold a still frame (same design, weave at rest). */
  let densityScale = 1;
  let govTier = 0;
  let govWarmup = 60;
  let govCount = 0;
  let govAccum = 0;

  const governor = (gap: number) => {
    if (govWarmup > 0) {
      govWarmup--;
      return;
    }
    govAccum += Math.min(gap, 200);
    if (++govCount < 90) return;
    const avg = govAccum / govCount;
    govCount = 0;
    govAccum = 0;
    if (avg <= 27) return; // holding ≥ ~37fps of real work — leave it be
    govTier++;
    if (govTier === 1) {
      dpr = 1;
      renderer.dpr = 1;
      resize();
    } else if (govTier === 2) {
      densityScale = 0.6;
    } else {
      halted = true;
      cancelAnimationFrame(raf);
    }
  };

  const labelCtx = opts.labels ? opts.labels.getContext('2d') : null;

  const resize = () => {
    w = window.innerWidth;
    h = window.innerHeight;
    renderer.setSize(w, h);
    linkR = w < 700 ? 105 : 150;
    pad = linkR;
    fieldW = w + pad * 2;
    fieldH = h + pad * 2;
    const density = w < 700 ? 9000 : 16000;
    baseCount = Math.min(Math.round(MAX_NODES / 1.15), Math.round((fieldW * fieldH) / density));
    pointProgram.uniforms.uRes.value = [w, h];
    lineProgram.uniforms.uRes.value = [w, h];
    if (opts.labels && labelCtx) {
      const ldpr = Math.min(window.devicePixelRatio || 1, 2);
      opts.labels.width = Math.round(w * ldpr);
      opts.labels.height = Math.round(h * ldpr);
      // same CSS box as the WebGL canvas (OGL sizes it in px). A 100lvh
      // label layer stretched against an innerHeight-sized field on
      // phones with the URL bar showing — labels drifted off their dots
      opts.labels.style.width = `${w}px`;
      opts.labels.style.height = `${h}px`;
      labelCtx.setTransform(ldpr, 0, 0, ldpr, 0, 0);
      labelsDirty = true;
    }
  };
  resize();
  for (let i = 0; i < MAX_NODES; i++) nodes[i].a = i < baseCount ? 1 : 0;

  let resizeTimer = 0;
  const onResize = () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      // ignore height-only wobble (mobile URL bar) to avoid repaint jumps
      if (window.innerWidth === w && Math.abs(window.innerHeight - h) < 120) return;
      resize();
      if (reduced) frame(performance.now(), true);
    }, 150);
  };
  window.addEventListener('resize', onResize);

  // fast follower for the connection lines — same lerp as the visible
  // node cursor, so the energy lines appear to root at the cursor dot
  const cur = { x: -9999, y: -9999, tx: -9999, ty: -9999 };

  const onMove = (e: PointerEvent) => {
    ptr.tx = e.clientX / w;
    ptr.ty = e.clientY / h;
    if (cur.tx < -9000) {
      cur.x = e.clientX;
      cur.y = e.clientY;
    }
    cur.tx = e.clientX;
    cur.ty = e.clientY;
  };
  const onLeave = () => {
    cur.tx = -9999;
    cur.ty = -9999;
    cur.x = -9999;
    cur.y = -9999;
  };
  const finePtr = matchMedia('(pointer: fine)').matches;
  if (!reduced && finePtr) {
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
  }

  const onVisibility = () => {
    if (reduced || halted || !started) return;
    if (document.hidden) {
      paused = true;
      cancelAnimationFrame(raf);
    } else if (paused && !destroyed) {
      paused = false;
      lastTime = performance.now();
      raf = requestAnimationFrame(loop);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const inFocus = (x: number, y: number): boolean => {
    const r = focus.rect;
    if (!r) return false;
    return x > r.left - 24 && x < r.right + 24 && y > r.top - 24 && y < r.bottom + 24;
  };

  /* ── v3 helpers ─────────────────────────────────────────── */

  /** seeded force layout for the graph view, normalised to a unit box */
  const layout = () => {
    if (!G || G.laid) return;
    const T = G.tagged;
    const r = mulberry32(23);
    const fvx = new Float32Array(T);
    const fvy = new Float32Array(T);
    const fx = new Float32Array(T);
    const fy = new Float32Array(T);
    const { hx, hy, ph, edges } = G;
    for (let i = 0; i < T; i++) {
      const a = r() * 6.283;
      const d = 0.25 + r() * 0.75;
      hx[i] = Math.cos(a) * d;
      hy[i] = Math.sin(a) * d;
      ph[i] = r() * 6.283;
    }
    for (let it = 0; it < 520; it++) {
      for (let i = 0; i < T; i++) {
        fx[i] = -hx[i] * 0.012;
        fy[i] = -hy[i] * 0.012;
      }
      for (let i = 0; i < T; i++) {
        for (let j = i + 1; j < T; j++) {
          let dx = hx[i] - hx[j];
          let dy = hy[i] - hy[j];
          const d2 = Math.max(0.0006, dx * dx + dy * dy);
          const d = Math.sqrt(d2);
          const f = 0.0019 / d2;
          dx /= d;
          dy /= d;
          fx[i] += dx * f;
          fy[i] += dy * f;
          fx[j] -= dx * f;
          fy[j] -= dy * f;
        }
      }
      for (let k = 0; k < edges.length; k += 2) {
        const a = edges[k];
        const b = edges[k + 1];
        const dx = hx[b] - hx[a];
        const dy = hy[b] - hy[a];
        const d = Math.sqrt(dx * dx + dy * dy) || 0.001;
        const f = (d - 0.2) * 0.05;
        fx[a] += (dx / d) * f;
        fy[a] += (dy / d) * f;
        fx[b] -= (dx / d) * f;
        fy[b] -= (dy / d) * f;
      }
      for (let i = 0; i < T; i++) {
        fvx[i] = (fvx[i] + fx[i]) * 0.6;
        fvy[i] = (fvy[i] + fy[i]) * 0.6;
        hx[i] += fvx[i];
        hy[i] += fvy[i];
      }
    }
    let ax = 0;
    let ay = 0;
    for (let i = 0; i < T; i++) {
      ax += hx[i];
      ay += hy[i];
    }
    ax /= T;
    ay /= T;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < T; i++) {
      hx[i] -= ax;
      hy[i] -= ay;
      mx = Math.max(mx, Math.abs(hx[i]));
      my = Math.max(my, Math.abs(hy[i]));
    }
    for (let i = 0; i < T; i++) {
      hx[i] /= mx || 1;
      hy[i] /= my || 1;
    }
    G.laid = true;
  };

  /** below 900px the graph is ambience and feedback, never the control */
  const phone = () => w < 900;

  const frameBox = () => {
    if (phone()) {
      // backdrop band under the header + title, above the filters (the
      // graph page reserves it: the filters start 46svh from the top)
      const top = 78 + 64;
      const bottom = Math.max(top + 120, h * 0.46 - 12);
      return { cx: w / 2, cy: (top + bottom) / 2, sx: w * 0.42, sy: Math.max(40, (bottom - top) / 2 - 14) };
    }
    return { cx: w / 2, cy: h / 2 + 12, sx: w * 0.4, sy: (h - 220) * 0.46 };
  };

  const setAnchor = (b: AnchorBox) => {
    anchor.x = b.x;
    anchor.y = b.y;
    anchor.w = b.w;
    anchor.h = b.h;
    anchor.rx = w < 900 ? 54 : Math.min(120, b.w * 0.28);
    anchor.r = Math.max(anchor.rx * 1.5, Math.min(b.h * 0.5, 230));
    anchor.set = true;
  };

  const ringPos = (rg: { side: number; row: number; cnt: number }, ay: number) => {
    const gap = Math.min(27, (anchor.h * 0.9) / Math.max(rg.cnt, 1));
    const dy = (rg.row - (rg.cnt - 1) / 2) * gap;
    const half = ((rg.cnt - 1) / 2) * gap + gap * 1.4;
    const yn = dy / half;
    return {
      x: anchor.x + rg.side * anchor.rx * (0.35 + 0.65 * Math.sqrt(Math.max(0, 1 - yn * yn))),
      y: ay + dy,
    };
  };

  /** phone motif: current node centred, neighbours on two short arcs
      inside the fixed 200px box (never wider/taller than the box) */
  const motifPos = (rg: { side: number; row: number; cnt: number }, ay: number) => {
    const span = Math.min(150, 24 + rg.cnt * 9) * (Math.PI / 180);
    const th = rg.cnt > 1 ? -span / 2 + (span * rg.row) / (rg.cnt - 1) : 0;
    const rx = Math.min(anchor.w * 0.32, 120);
    const ry = Math.min(anchor.h * 0.44, 88);
    return { x: anchor.x + rg.side * rx * Math.cos(th), y: ay + ry * Math.sin(th) };
  };

  /** the active highlight: hovered / selected / external, with neighbours */
  const hiSet = (): { h: number; s: Set<number> } | null => {
    if (!G) return null;
    const hI = dragIdx >= 0 ? dragIdx : hoverIdx >= 0 ? hoverIdx : selIdx >= 0 ? selIdx : extIdx;
    if (hI < 0) return null;
    const s = new Set(G.nb[hI]);
    s.add(hI);
    return { h: hI, s };
  };

  let still = 0;
  /** reduced motion / halted: repaint once after a state change */
  const kick = () => {
    if (!started || destroyed || (!reduced && !halted)) return;
    cancelAnimationFrame(still);
    still = requestAnimationFrame(() => frame(performance.now(), true));
  };

  const mixRGB = (o: number) => [
    BLUE[0] + (ORANGE[0] - BLUE[0]) * o,
    BLUE[1] + (ORANGE[1] - BLUE[1]) * o,
    BLUE[2] + (ORANGE[2] - BLUE[2]) * o,
  ];

  function frame(now: number, force = false): void {
    const dt = force ? 16.7 : Math.min(50, now - lastTime);
    lastTime = now;
    const step = dt / 16.7;

    // mood easing
    mood.dCur += (mood.density - mood.dCur) * 0.03 * step;
    mood.sCur += (mood.speed - mood.sCur) * 0.03 * step;
    focus.s += ((focus.active ? 1 : 0) - focus.s) * 0.1 * step;

    if (!reduced) {
      ptr.x += (ptr.tx - ptr.x) * 0.05 * step;
      ptr.y += (ptr.ty - ptr.y) * 0.05 * step;
    }

    const activeCount = Math.min(MAX_NODES, Math.round(baseCount * mood.dCur * densityScale));
    const scrollOff = (((transitScroll ?? window.scrollY) - parallaxShift) * 0.3) % fieldH;
    const px = ptr.x * w;
    const py = ptr.y * h;
    const lone = opts.loneAnchor ? opts.loneAnchor() : null;

    // ── v3: per-frame graph state (inert while G is null) ──
    const T = G ? G.tagged : 0;
    const hi = G ? hiSet() : null;
    const hot = hi ? hi.h : -1;
    const snapNow = snapNext && !!G && (mode !== 'local' || anchor.set);
    if (snapNow) snapNext = false;
    const ease = reduced || snapNow ? 1 : Math.min(1, 0.075 * step);
    const easeT = reduced || snapNow ? 1 : Math.min(1, 0.12 * step);
    const scrollNow = window.scrollY;
    const dS = scrollNow - lastScroll;
    lastScroll = scrollNow;
    let land: { x: number; y: number } | null = null;
    let box: ReturnType<typeof frameBox> | null = null;
    let ay = 0;
    if (G) {
      if (hot >= 0) {
        hotIdx = hot;
        // kept through the fade-out, so leaving a row never flashes lines
        hotLands = !!landEl;
      }
      hotE += ((hot >= 0 ? 1 : 0) - hotE) * (reduced ? 1 : Math.min(1, (hot >= 0 ? 0.3 : 0.1) * step));
      if (mode === 'ambient' && hot >= 0 && landEl && !reduced) {
        const b = landEl.getBoundingClientRect();
        if (b.width) land = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
      if (mode === 'focus') box = frameBox();
      if (mode === 'local') {
        if (frozenScroll == null && anchorSource) {
          const m = anchorSource();
          if (m && m.w > 0) {
            if (!anchor.set) setAnchor(m);
            else {
              // ease toward the live box (header settle, fonts) —
              // never a snap, and page scroll stays rigid (doc space)
              const k = reduced ? 1 : 0.2 * step;
              setAnchor({
                x: anchor.x + (m.x - anchor.x) * k,
                y: anchor.y + (m.y - anchor.y) * k,
                w: m.w,
                h: m.h,
              });
            }
          }
        }
        ay = anchor.y - (frozenScroll ?? scrollNow);
      }
    }

    // ── advance + project nodes ──
    for (let i = 0; i < MAX_NODES; i++) {
      const n = nodes[i];
      const target = i < activeCount ? 1 : 0;

      // v3 capture targets — all neutral unless G is set and a mode asks
      let capT = 0;
      let va = target;
      let dimT = 1;
      let tl = 0;
      let gx = 0;
      let gy = 0;
      let docT = 0;
      if (G) {
        if (i < T) {
          const rg = mode === 'local' ? ring.get(i) : undefined;
          if (mode === 'focus' && box) {
            capT = 1;
            va = 1;
            gx = box.cx + G.hx[i] * box.sx + (reduced ? 0 : Math.sin(now * 0.00028 + G.ph[i]) * 7);
            gy = box.cy + G.hy[i] * box.sy + (reduced ? 0 : Math.cos(now * 0.00023 + G.ph[i] * 1.7) * 7);
            if (!reduced && cur.tx > -9000) {
              const q = cur.x - gx;
              const st = cur.y - gy;
              const it = Math.exp(-(q * q + st * st) / 40000) * 0.2;
              gx += q * it;
              gy += st * it;
            }
            const t = G.nodes[i].type;
            if (filter && t !== filter && t !== 'project') dimT = 0.16;
            if (hi) dimT = hi.s.has(i) ? 1 : 0.13;
            tl = t === 'project' || t === 'arena' ? 1 : t === 'method' ? 0.7 : 0.5;
            if (filter) tl = t === filter ? 1 : 0;
            if (hi) tl = hi.s.has(i) ? 1 : 0;
            // phone: no labels except on the highlighted type
            if (phone()) tl = filter && t === filter ? 1 : 0;
          } else if (mode === 'local' && anchor.set && (i === curIdx || rg)) {
            capT = 1;
            va = 1;
            docT = 1;
            if (i === curIdx) {
              gx = anchor.x;
              gy = ay;
            } else if (rg) {
              const q = phone() ? motifPos(rg, ay) : ringPos(rg, ay);
              gx = q.x;
              gy = q.y;
              tl = phone() ? 0 : 1;
              if (hi && hi.h !== curIdx && hi.h !== i && ring.has(hi.h)) dimT = 0.4;
            }
          } else if (mode === 'ambient' && hi && hi.s.has(i)) {
            va = 1;
            n.gt = Math.max(n.gt, i === hi.h ? 1 : 0.45);
            if (land && i === hi.h) {
              capT = 1;
              gx = land.x;
              gy = land.y;
            }
          }
        } else if (mode === 'focus') dimT = 0.45;
      }

      n.a +=
        va === target
          ? (target - n.a) * 0.04 * step
          : (va - n.a) * (reduced ? 1 : Math.min(1, (va > n.a ? 0.12 : 0.04) * step));

      const isLanding = landing && landing.node === n;
      if (!reduced && !isLanding) {
        const sp = mood.sCur * step;
        n.x += n.vx * sp + Math.sin(now * 0.0003 + n.r * 9) * 0.00004 * sp;
        n.y += n.vy * sp + Math.cos(now * 0.00025 + n.r * 7) * 0.000015 * sp;
        if (n.x < -0.02) n.x = 1.02;
        if (n.x > 1.02) n.x = -0.02;
        if (n.y < -0.01) n.y = 1.01;
        if (n.y > 1.01) n.y = -0.01;
      }

      const wx = n.x * fieldW - pad;
      let wy = (n.y * fieldH - scrollOff) % fieldH;
      if (wy < 0) wy += fieldH;
      wy -= pad;

      if (reduced) {
        n.px = wx;
        n.py = wy;
      } else {
        const dx = px - wx;
        const dy = py - wy;
        const pull = Math.exp(-(dx * dx + dy * dy) / 90000) * 0.22;
        n.px = wx + dx * pull;
        n.py = wy + dy * pull;
      }

      if (isLanding && landing) {
        landing.t = Math.min(1, landing.t + 0.012 * step);
        const e = 1 - Math.pow(1 - landing.t, 3);
        n.px = n.px + (landing.x - n.px) * e;
        n.py = n.py + (landing.y - n.py) * e;
      }

      // ── v3: capture blend (skipped entirely while nothing is held) ──
      if (G && i < T) {
        if (dragIdx === i) {
          gx = dragPt.x;
          gy = dragPt.y;
        }
        if (capT > 0) {
          if (!held[i] || dragIdx === i || easeT === 1) {
            // fresh capture: the target starts where it should end up
            // (and drags, reduced motion and snaps go straight there)
            sx[i] = gsx[i] = gx;
            sy[i] = gsy[i] = gy;
            svx[i] = 0;
            svy[i] = 0;
          } else {
            // rigid with page scroll once the page is live
            if (docT && docAnchored[i] && frozenScroll == null) {
              sy[i] -= dS;
              gsy[i] -= dS;
            }
            // retarget: the goal eases in, a critically damped spring
            // chases it — velocity and acceleration both start from
            // zero, no overshoot; a node never leaps toward a new home
            const st = Math.min(step, 2);
            gsx[i] += (gx - gsx[i]) * GOAL_EASE * st;
            gsy[i] += (gy - gsy[i]) * GOAL_EASE * st;
            svx[i] += (SPRING_K * (gsx[i] - sx[i]) - SPRING_C * svx[i]) * st;
            svy[i] += (SPRING_K * (gsy[i] - sy[i]) - SPRING_C * svy[i]) * st;
            sx[i] += svx[i] * st;
            sy[i] += svy[i] * st;
          }
          held[i] = 1;
          docAnchored[i] = docT;
        }
        // released: the remembered target holds still in the viewport
        // while the particle eases back into the flow
        cap[i] += (capT - cap[i]) * ease;
        const c = cap[i];
        const e = c * c * (3 - 2 * c);
        ce[i] = e;
        if (e > 0.0001) {
          n.px = n.px + (sx[i] - n.px) * e;
          n.py = n.py + (sy[i] - n.py) * e;
        } else if (capT === 0) {
          held[i] = 0;
          ce[i] = 0;
        }
      }
      if (G) {
        dim[i] += (dimT - dim[i]) * easeT;
        if (i < T) la[i] += (tl - la[i]) * easeT;
      }

      // cursor-contact glow: ignite fast, fade soft; dots warm to
      // orange and swell slightly while the cursor holds them
      n.g += (n.gt - n.g) * (n.gt > n.g ? 0.35 : 0.1) * step;
      n.gt = 0; // the cursor pass re-arms this every frame it connects

      posData[i * 2] = n.px;
      posData[i * 2 + 1] = n.py;
      const e = ce[i];
      if (e === 0 && dim[i] === 1 && !(i === hot || i === curIdx)) {
        // v2 path, verbatim
        sizeData[i] = Math.max(2, n.r * 2 * dpr * (1 + 0.4 * n.g));
        const c = n.orange ? ORANGE : BLUE;
        const glow = n.g;
        const alpha = ((n.orange ? 0.62 : 0.4) + 0.4 * glow) * n.a;
        colorData[i * 4] = c[0] + (ORANGE[0] - c[0]) * glow;
        colorData[i * 4 + 1] = c[1] + (ORANGE[1] - c[1]) * glow;
        colorData[i * 4 + 2] = c[2] + (ORANGE[2] - c[2]) * glow;
        colorData[i * 4 + 3] = Math.min(1, alpha);
        ringData[i] = 0;
      } else {
        // weave dot → graph node
        const t = G && i < T ? G.nodes[i].type : 'filler';
        const on = !!G && i < T && (i === hot || i === curIdx) && (e > 0.5 || mode === 'ambient');
        const big = mode === 'focus' ? 1.25 : 1;
        const motif = mode === 'local' && phone();
        const sr = (motif ? (i === curIdx ? 3.6 : 2) : (NODE_R[t] ?? 2.5) * big) * (on && e > 0.5 ? 1.25 : 1);
        const fr = n.r * (1 + 0.4 * n.g); // v2 sizing for weave dots
        const rr = fr + (sr - fr) * (mode === 'ambient' ? 0 : e);
        sizeData[i] = Math.max(2, rr * 2 * dpr);
        const o = on ? 1 : (1 - e) * Math.max(n.orange ? 1 : 0, n.g);
        const alpha =
          (((n.orange ? 0.62 : 0.4) + 0.4 * n.g) * (1 - e) + (t === 'project' ? 0.95 : 0.8) * e) *
          n.a *
          dim[i];
        const c = mixRGB(o);
        colorData[i * 4] = c[0];
        colorData[i * 4 + 1] = c[1];
        colorData[i * 4 + 2] = c[2];
        colorData[i * 4 + 3] = Math.min(1, alpha);
        ringData[i] = t === 'arena' && e > 0.6 && !on ? 1 : 0;
        if (ringData[i]) sizeData[i] = Math.max(2, (rr + 0.7) * 2 * dpr);
      }
    }

    // ── lone node (404) ──
    let drawCount = MAX_NODES;
    if (lone) {
      const bob = reduced ? 0 : Math.sin(now * 0.0011) * 4;
      posData[MAX_NODES * 2] = lone.x;
      posData[MAX_NODES * 2 + 1] = lone.y + bob;
      sizeData[MAX_NODES] = 2.2 * 2 * dpr;
      colorData[MAX_NODES * 4] = ORANGE[0];
      colorData[MAX_NODES * 4 + 1] = ORANGE[1];
      colorData[MAX_NODES * 4 + 2] = ORANGE[2];
      colorData[MAX_NODES * 4 + 3] = 0.85;
      drawCount = MAX_NODES + 1;
    }

    // ── v3: orange halo around the current page's node ──
    if (G && curIdx >= 0 && ce[curIdx] > 0.5) {
      if (!lone) {
        colorData[MAX_NODES * 4 + 3] = 0; // empty 404 slot
        sizeData[MAX_NODES] = 0;
      }
      const s = MAX_NODES + 1;
      const t = G.nodes[curIdx].type;
      const rr = phone() ? 3.6 * 1.25 + 5 : (NODE_R[t] ?? 2.5) * 1.25 + 7;
      posData[s * 2] = posData[curIdx * 2];
      posData[s * 2 + 1] = posData[curIdx * 2 + 1];
      sizeData[s] = rr * 2 * dpr;
      colorData[s * 4] = ORANGE[0];
      colorData[s * 4 + 1] = ORANGE[1];
      colorData[s * 4 + 2] = ORANGE[2];
      colorData[s * 4 + 3] = 0.35 * ce[curIdx];
      ringData[s] = 1;
      drawCount = MAX_NODES + 2;
    }

    // ── links ──
    let seg = 0;
    const focusMul = 1 + 0.3 * focus.s;
    for (let i = 0; i < activeCount && seg < MAX_SEGS; i++) {
      const a = nodes[i];
      if (a.a < 0.03) continue;
      if (ce[i] >= 0.5) continue; // captured: out of the weave mesh
      for (let j = i + 1; j < activeCount; j++) {
        const b = nodes[j];
        if (b.a < 0.03) continue;
        if (ce[j] >= 0.5) continue;
        let eff = linkR;
        if (focus.s > 0.01 && inFocus(a.px, a.py) && inFocus(b.px, b.py)) {
          eff = linkR * focusMul;
        }
        const dx = a.px - b.px;
        const dy = a.py - b.py;
        if (Math.abs(dx) > eff || Math.abs(dy) > eff) continue;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= eff) continue;
        const near = 1 - d / eff;
        const warm = a.orange || b.orange;
        let alpha = near * (warm ? 0.25 : 0.19) * a.a * b.a;
        if (ce[i] !== 0 || ce[j] !== 0 || dim[i] !== 1 || dim[j] !== 1) {
          alpha *= (1 - ce[i]) * (1 - ce[j]) * Math.min(dim[i], dim[j]);
        }
        const c = warm ? ORANGE : BLUE;
        iAData[seg * 2] = a.px;
        iAData[seg * 2 + 1] = a.py;
        iBData[seg * 2] = b.px;
        iBData[seg * 2 + 1] = b.py;
        iColorData[seg * 4] = c[0];
        iColorData[seg * 4 + 1] = c[1];
        iColorData[seg * 4 + 2] = c[2];
        iColorData[seg * 4 + 3] = alpha;
        iFlowData[seg] = 0;
        seg++;
        if (seg >= MAX_SEGS) break;
      }
    }

    // ── cursor connections — the node cursor draws energy from the
    //    dots it reaches (flow-shaded lines, node → cursor) ──
    if (!reduced && cur.tx > -9000) {
      cur.x += (cur.tx - cur.x) * 0.28 * step;
      cur.y += (cur.ty - cur.y) * 0.28 * step;
      const CURSOR_R = linkR * 1.25;
      for (let i = 0; i < activeCount && seg < MAX_SEGS; i++) {
        const n = nodes[i];
        if (n.a < 0.05) continue;
        if (ce[i] >= 0.5) continue;
        const dx = n.px - cur.x;
        const dy = n.py - cur.y;
        if (Math.abs(dx) > CURSOR_R || Math.abs(dy) > CURSOR_R) continue;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= CURSOR_R || d < 8) continue;
        const near = 1 - d / CURSOR_R;
        n.gt = near; // connected — the dot lights up while held
        iAData[seg * 2] = n.px;
        iAData[seg * 2 + 1] = n.py;
        iBData[seg * 2] = cur.x;
        iBData[seg * 2 + 1] = cur.y;
        iColorData[seg * 4] = BLUE[0];
        iColorData[seg * 4 + 1] = BLUE[1];
        iColorData[seg * 4 + 2] = BLUE[2];
        let alpha = near * 0.34 * n.a;
        if (ce[i] !== 0 || dim[i] !== 1) alpha *= (1 - ce[i]) * dim[i];
        iColorData[seg * 4 + 3] = alpha;
        iFlowData[seg] = 1;
        seg++;
      }
    }

    // ── v3: semantic links — the graph's edges, fading in with capture ──
    if (G) {
      const E = G.edges;
      for (let k = 0; k < E.length && seg < SEG_CAP; k += 2) {
        const ia = E[k];
        const ib = E[k + 1];
        const a = nodes[ia];
        const b = nodes[ib];
        let wgt = Math.min(ce[ia], ce[ib]) * Math.min(dim[ia], dim[ib]);
        let o = 0;
        let kk = 0.3;
        const touch = hot >= 0 && (ia === hot || ib === hot);
        const isCur = curIdx >= 0 && (ia === curIdx || ib === curIdx);
        if (mode === 'focus' && touch) {
          o = 1;
          kk = 0.7;
        } else if (mode === 'local' && touch && isCur) {
          o = 1;
          kk = 0.7;
        } else if (isCur) kk = 0.5;
        if (wgt < 0.02) {
          // ambient: quiet blue lines from the hovered node to wherever
          // its neighbours happen to be flowing (chips, Services rows,
          // search). Never from a portfolio row (Matteo, 9 Dec)
          if (mode === 'ambient' && hotE > 0.02 && !hotLands && (ia === hotIdx || ib === hotIdx)) {
            wgt = hotE * Math.min(a.a, b.a);
            kk = 0.17;
            o = 0;
          } else continue;
        }
        const c = mixRGB(o);
        iAData[seg * 2] = posData[ia * 2];
        iAData[seg * 2 + 1] = posData[ia * 2 + 1];
        iBData[seg * 2] = posData[ib * 2];
        iBData[seg * 2 + 1] = posData[ib * 2 + 1];
        iColorData[seg * 4] = c[0];
        iColorData[seg * 4 + 1] = c[1];
        iColorData[seg * 4 + 2] = c[2];
        iColorData[seg * 4 + 3] = Math.min(1, wgt * kk);
        iFlowData[seg] = 0;
        seg++;
      }
    }

    // ── upload + draw ──
    pointGeo.attributes.position.needsUpdate = true;
    pointGeo.attributes.aSize.needsUpdate = true;
    pointGeo.attributes.aColor.needsUpdate = true;
    pointGeo.attributes.aRing.needsUpdate = true;
    pointGeo.setDrawRange(0, drawCount);

    lineGeo.attributes.iA.needsUpdate = true;
    lineGeo.attributes.iB.needsUpdate = true;
    lineGeo.attributes.iColor.needsUpdate = true;
    lineGeo.attributes.iFlow.needsUpdate = true;
    lineGeo.instancedCount = seg;
    lineProgram.uniforms.uTime.value = now * 0.001;

    lines.visible = seg > 0;
    renderer.render({ scene });

    if (G && labelCtx) drawLabels(hot, T);

    if (!shown) {
      shown = true;
      canvas.classList.add('is-on');
    }
  }

  /* ── labels: 2D overlay, captured nodes only ──────────────── */
  const placed: number[] = [];
  const order: number[] = [];
  function drawLabels(hot: number, T: number): void {
    if (!G || !labelCtx) return;
    order.length = 0;
    for (let i = 0; i < T; i++) if (la[i] > 0.03 && ce[i] > 0.4) order.push(i);
    if (!order.length) {
      if (labelsDirty) {
        labelCtx.clearRect(0, 0, w, h);
        labelsDirty = false;
      }
      return;
    }
    labelsDirty = true;
    const ctx = labelCtx;
    ctx.clearRect(0, 0, w, h);
    const m = w < 900;
    ctx.font = `${m ? 9 : 10.5}px ${monoFont}`;
    ctx.textBaseline = 'middle';
    const rank = (i: number) => {
      if (i === hot) return 0;
      const t = G!.nodes[i].type;
      return t === 'project' ? 1 : t === 'arena' ? 2 : t === 'method' ? 3 : 4;
    };
    order.sort((a, b) => rank(a) - rank(b));
    placed.length = 0;
    const fits = (lx: number, ly: number, tw: number) => {
      for (let q = 0; q < placed.length; q += 3) {
        if (lx < placed[q] + placed[q + 2] + 6 && lx + tw + 6 > placed[q] && Math.abs(ly - placed[q + 1]) < 13) {
          return false;
        }
      }
      return lx > 4 && lx + tw < w - 4;
    };
    for (const i of order) {
      const txt = G.nodes[i].label.toUpperCase();
      const tw = ctx.measureText(txt).width;
      const nx = posData[i * 2];
      const ny = posData[i * 2 + 1];
      let lx = 0;
      let ly = ny;
      let ok = true;
      const rg = mode === 'local' ? ring.get(i) : undefined;
      if (rg) {
        lx = rg.side > 0 ? nx + 10 : nx - 10 - tw;
        lx = Math.max(6, Math.min(w - tw - 6, lx));
      } else {
        const cand = [
          [nx + 10, ny],
          [nx - 10 - tw, ny],
          [nx - tw / 2, ny - 14],
          [nx - tw / 2, ny + 14],
        ];
        ok = false;
        for (const c of cand) {
          if (fits(c[0], c[1], tw)) {
            lx = c[0];
            ly = c[1];
            ok = true;
            break;
          }
        }
        if (!ok && i === hot) {
          lx = Math.max(6, Math.min(w - tw - 6, nx + 10));
          ok = true;
        }
      }
      if (!ok) continue;
      placed.push(lx, ly, tw);
      const n = nodes[i];
      const al = Math.min(la[i], n.a) * ce[i];
      if (i === hot) {
        ctx.fillStyle = `rgba(${Math.round(ORANGE[0] * 255)},${Math.round(ORANGE[1] * 255)},${Math.round(ORANGE[2] * 255)},${al.toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(${INK},${(al * dim[i] * 0.95).toFixed(3)})`;
      }
      ctx.fillText(txt, lx, ly);
    }
  }

  function loop(now: number): void {
    if (destroyed || paused || halted) return;
    raf = requestAnimationFrame(loop);
    if (now - lastFrame < 16) return; // 60fps cap
    const gap = now - lastFrame;
    lastFrame = now;
    frame(now);
    governor(gap);
  }

  let started = false;
  const start = () => {
    if (started || destroyed) return;
    started = true;
    if (reduced) {
      frame(performance.now(), true);
    } else {
      lastTime = performance.now();
      raf = requestAnimationFrame(loop);
    }
  };
  if (!opts.startPaused) start();

  const idxOf = (id: string | null) => (G && id != null ? (G.idx.get(id) ?? -1) : -1);

  const handle: WeaveHandle = {
    start,
    setDark(dark: boolean) {
      BLUE = dark ? BLUE_DARK_THEME : BLUE_LIGHT_THEME;
      ORANGE = dark ? ORANGE_DARK_THEME : ORANGE_LIGHT_THEME;
      INK = dark ? INK_DARK : INK_LIGHT;
      lineProgram.uniforms.uAccent.value = [ORANGE[0], ORANGE[1], ORANGE[2]];
      // running loops pick the new palette up next frame; still frames
      // (reduced motion, governor-halted) need one explicit repaint
      if (started && (reduced || halted)) frame(performance.now(), true);
    },
    setMood(density: number, speed: number) {
      mood.density = density;
      mood.speed = speed;
    },
    setFocusRect(rect: DOMRect | null) {
      if (rect) focus.rect = rect;
      focus.active = !!rect;
    },
    landOrangeNode(x: number, y: number) {
      const n = nodes.find((nd, i) => nd.orange && i < baseCount) ?? nodes[7];
      landing = { node: n, x, y, t: 0 };
    },

    setGraph(graph: WeaveGraph) {
      const N = Math.min(graph.nodes.length, MAX_NODES);
      const idx = new Map<string, number>();
      graph.nodes.slice(0, N).forEach((n, i) => idx.set(n.id, i));
      const nb: number[][] = Array.from({ length: N }, () => []);
      const flat: number[] = [];
      for (const [a, b] of graph.edges) {
        if (a >= N || b >= N) continue;
        flat.push(a, b);
        nb[a].push(b);
        nb[b].push(a);
      }
      G = {
        nodes: graph.nodes.slice(0, N),
        edges: Int32Array.from(flat),
        nb,
        idx,
        tagged: N,
        hx: new Float32Array(N),
        hy: new Float32Array(N),
        ph: new Float32Array(N),
        laid: false,
      };
      monoFont = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
      kick();
    },

    setRoute(m: GraphMode, curId: string | null, pre?: AnchorBox | null, preScroll?: number) {
      mode = m;
      curIdx = m === 'local' ? idxOf(curId) : -1;
      hoverIdx = -1;
      selIdx = -1;
      extIdx = -1;
      landEl = null;
      dragIdx = -1;
      filter = null;
      ring.clear();
      anchorSource = null;
      anchor.set = false;
      frozenScroll = null;
      if (m === 'focus') layout();
      if (m === 'local' && G && curIdx >= 0) {
        if (pre && pre.w > 0) {
          setAnchor(pre);
          frozenScroll = preScroll ?? 0;
        }
        const list = G.nb[curIdx]
          .slice()
          .sort(
            (a, b) =>
              RING_ORDER.indexOf(G!.nodes[a].type) - RING_ORDER.indexOf(G!.nodes[b].type) ||
              G!.nodes[a].label.localeCompare(G!.nodes[b].label),
          );
        let R = list.slice(0, Math.ceil(list.length / 2));
        let L = list.slice(Math.ceil(list.length / 2)).reverse();
        if (G.nodes[curIdx].type !== 'project') {
          // node page: projects right, other nodes left
          const pr = list.filter((i) => G!.nodes[i].type === 'project');
          const ot = list.filter((i) => G!.nodes[i].type !== 'project');
          if (pr.length && ot.length) {
            R = pr;
            L = ot;
          }
        }
        R.forEach((i, row) => ring.set(i, { side: 1, row, cnt: R.length }));
        L.forEach((i, row) => ring.set(i, { side: -1, row, cnt: L.length }));
      }
      lastScroll = window.scrollY;
      transitScroll = window.scrollY;
      kick();
    },
    setAnchorSource(fn) {
      anchorSource = fn;
      kick();
    },
    snap() {
      snapNext = true;
      kick();
    },
    thaw(jumped = false) {
      if (jumped && transitScroll != null) parallaxShift += window.scrollY - transitScroll;
      transitScroll = null;
      lastScroll = window.scrollY;
      frozenScroll = null;
      kick();
    },
    highlight(id: string | null, el?: Element | null) {
      extIdx = idxOf(id);
      landEl = el ?? null;
      kick();
    },
    hover(id: string | null) {
      hoverIdx = idxOf(id);
      kick();
    },
    select(id: string | null) {
      selIdx = idxOf(id);
      kick();
    },
    setFilter(type: string | null) {
      filter = type;
      kick();
    },
    pick(x: number, y: number, touch = false): string | null {
      if (!G || mode === 'ambient' || phone()) return null;
      let best = -1;
      let bd = (touch ? 26 : 16) ** 2;
      for (let i = 0; i < G.tagged; i++) {
        if (cap[i] < 0.6 || nodes[i].a < 0.3 || i === curIdx) continue;
        const dx = posData[i * 2] - x;
        const dy = posData[i * 2 + 1] - y;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      return best >= 0 ? G.nodes[best].id : null;
    },
    dragStart(id: string) {
      if (mode !== 'focus') return;
      dragIdx = idxOf(id);
    },
    dragMove(x: number, y: number) {
      dragPt.x = x;
      dragPt.y = y;
      kick();
    },
    dragEnd() {
      if (!G || dragIdx < 0) return;
      const b = frameBox();
      G.hx[dragIdx] = Math.max(-1.1, Math.min(1.1, (dragPt.x - b.cx) / b.sx));
      G.hy[dragIdx] = Math.max(-1.1, Math.min(1.1, (dragPt.y - b.cy) / b.sy));
      dragIdx = -1;
      kick();
    },
    get mode() {
      return mode;
    },

    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };

  if (opts.debug) {
    handle.__step = (now: number) => frame(now, true);
    handle.__buffers = () => ({
      posData,
      sizeData,
      colorData,
      iAData,
      iBData,
      iColorData,
      iFlowData,
      seg: lineGeo.instancedCount,
      cap,
      ce,
      sx,
      sy,
      held,
    });
  }

  return handle;
}
