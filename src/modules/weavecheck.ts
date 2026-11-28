/* ?weavecheck — proves the v3 weave renders the v2 weave exactly while
   nothing is captured or highlighted (the home page at rest).

   Builds two weaves on offscreen canvases with the same seed: the v3
   module with the full graph attached in ambient mode, and the verbatim
   v2 reference. Both are stepped with a fixed dt through the same
   scripted inputs — pointer path, pointer leave, scroll, mood changes,
   portfolio focus rect, the contact landing node, a theme flip — and
   every CPU-side buffer the GPU draws from (point positions, sizes,
   colours; line endpoints, colours, flow flags; segment count) is
   compared with === on every frame. Then the same in reduced motion.

   Loaded only behind the query flag; result in the console, on
   window.__weavecheck and in a corner badge. */

import { createWeave, type WeaveGraph, type WeaveHandle } from './weave';
import { createWeaveV2 } from './weave-v2-reference';

interface Mismatch {
  scenario: string;
  frame: number;
  buffer: string;
  index: number;
  v3: number;
  v2: number;
}

export interface WeaveCheckResult {
  ok: boolean;
  frames: number;
  comparisons: number;
  mismatches: Mismatch[];
  tagged: number;
  finePointer: boolean;
}

const POOL = 440;

function canvasOff(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.setAttribute('aria-hidden', 'true');
  c.style.cssText = 'position:fixed;left:-99999px;top:0;width:10px;height:10px;pointer-events:none';
  document.body.appendChild(c);
  return c;
}

type Bufs = Record<string, Float32Array | number>;

function compare(
  scenario: string,
  frame: number,
  a: Bufs,
  b: Bufs,
  out: Mismatch[],
): number {
  let n = 0;
  const seg = b.seg as number;
  if (a.seg !== seg) {
    out.push({ scenario, frame, buffer: 'seg', index: 0, v3: a.seg as number, v2: seg });
    return 1;
  }
  const spans: [string, number][] = [
    // the v2 pool plus its 404 slot; v3 has one more slot (halo), unused at rest
    ['posData', (POOL + 1) * 2],
    ['sizeData', POOL + 1],
    ['colorData', (POOL + 1) * 4],
    ['iAData', seg * 2],
    ['iBData', seg * 2],
    ['iColorData', seg * 4],
    ['iFlowData', seg],
  ];
  for (const [name, len] of spans) {
    const x = a[name] as Float32Array;
    const y = b[name] as Float32Array;
    for (let i = 0; i < len; i++) {
      n++;
      if (x[i] !== y[i] && !(Number.isNaN(x[i]) && Number.isNaN(y[i]))) {
        if (out.length < 20) out.push({ scenario, frame, buffer: name, index: i, v3: x[i], v2: y[i] });
        else return n;
      }
    }
  }
  return n;
}

function move(x: number, y: number): void {
  window.dispatchEvent(
    new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', bubbles: true }),
  );
}

export async function runWeaveCheck(): Promise<WeaveCheckResult> {
  const graph = (await fetch('/graph.json').then((r) => r.json())) as WeaveGraph;
  const mismatches: Mismatch[] = [];
  let comparisons = 0;
  let frames = 0;
  const startScroll = window.scrollY;
  const W = window.innerWidth;
  const H = window.innerHeight;

  const scenario = (name: string, reduced: boolean, count: number) => {
    const c3 = canvasOff();
    const c2 = canvasOff();
    const v3: WeaveHandle = createWeave({
      canvas: c3,
      reduced,
      seed: 4242,
      startPaused: true,
      debug: true,
    });
    v3.setGraph(graph);
    v3.setRoute('ambient', null);
    v3.thaw(); // settled home page, exactly as main.ts leaves it
    const v2 = createWeaveV2({ canvas: c2, reduced, seed: 4242, startPaused: true });

    const focusEl = document.querySelector('.pf-row') ?? document.body;
    let t = 2000;
    for (let f = 0; f < count; f++) {
      // ── scripted inputs, applied to both before the frame ──
      if (!reduced) {
        if (f < 520 || f > 560) {
          move(W * (0.5 + 0.42 * Math.sin(f * 0.031)), H * (0.5 + 0.4 * Math.sin(f * 0.047 + 1)));
        }
        if (f === 520) document.dispatchEvent(new PointerEvent('pointerleave'));
      }
      if (f === 120) [v3, v2].forEach((w) => w.setMood(1.15, 1));
      if (f === 180) window.scrollTo({ top: startScroll + 900, behavior: 'instant' as ScrollBehavior });
      if (f === 260) {
        const r = focusEl.getBoundingClientRect();
        [v3, v2].forEach((w) => w.setFocusRect(r));
      }
      if (f === 340) [v3, v2].forEach((w) => w.setFocusRect(null));
      if (f === 380) [v3, v2].forEach((w) => w.setMood(0.7, 0.6));
      if (f === 420) [v3, v2].forEach((w) => w.landOrangeNode(W * 0.6, H * 0.5));
      if (f === 600) [v3, v2].forEach((w) => w.setDark(true));
      if (f === 700) window.scrollTo({ top: startScroll + 2400, behavior: 'instant' as ScrollBehavior });
      if (f === 760) [v3, v2].forEach((w) => w.setDark(false));

      v3.__step!(t);
      (v2 as unknown as { __step(n: number): void }).__step(t);
      comparisons += compare(
        name,
        f,
        v3.__buffers!() as Bufs,
        (v2 as unknown as { __buffers(): Bufs }).__buffers(),
        mismatches,
      );
      frames++;
      t += 16.7;
      if (mismatches.length >= 20) break;
    }
    v3.destroy();
    v2.destroy();
    c3.remove();
    c2.remove();
  };

  scenario('motion', false, 900);
  scenario('reduced', true, 60);
  window.scrollTo({ top: startScroll, behavior: 'instant' as ScrollBehavior });

  const result: WeaveCheckResult = {
    ok: mismatches.length === 0,
    frames,
    comparisons,
    mismatches,
    tagged: graph.nodes.length,
    finePointer: matchMedia('(pointer: fine)').matches,
  };
  (window as unknown as { __weavecheck: WeaveCheckResult }).__weavecheck = result;

  const msg = result.ok
    ? `weavecheck PASS — ${frames} frames, ${comparisons.toLocaleString('en')} values identical (graph: ${result.tagged} tagged, pointer path ${result.finePointer ? 'exercised' : 'not available'})`
    : `weavecheck FAIL — ${mismatches.length} mismatches, first: ${JSON.stringify(mismatches[0])}`;
  console[result.ok ? 'log' : 'error']('[weavecheck] ' + msg);
  const badge = document.createElement('div');
  badge.id = 'weavecheck';
  badge.setAttribute('role', 'status');
  badge.textContent = msg;
  badge.style.cssText =
    'position:fixed;left:12px;bottom:12px;z-index:9999;padding:8px 12px;border-radius:8px;' +
    'font:12px/1.4 var(--font-mono),monospace;color:#fff;background:' +
    (result.ok ? '#1f7a4a' : '#b3261e');
  document.body.appendChild(badge);
  return result;
}
