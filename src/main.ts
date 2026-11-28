import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/dark.css';
import './styles/v3.css';

import { reduced } from './modules/env';
import { applyInitialTheme, initThemeToggle, isDarkNow } from './modules/theme';
import { gsap, ScrollTrigger } from './modules/motion';
import { initScroll, initHeader } from './modules/scroll';
import { initMenu } from './modules/menu';
import type { ArrivalMode } from './modules/reveals';
import { sunriseSeen, markSunriseSeen, playSunrise } from './modules/sunrise';
import { initCursor } from './modules/cursor';
import type { WeaveHandle, WeaveGraph, GraphMode } from './modules/weave';
import { initRouter, kindOf, type PageInfo, type RouteKind } from './modules/router';
import { mountPage, unmountPage, currentMood } from './modules/pages';
import { initSearch } from './modules/search';

let weave: WeaveHandle | null = null;
let graph: (WeaveGraph & { nodes: { id: string; href: string }[] }) | null = null;
const hrefs = new Map<string, string>();

applyInitialTheme();

const firstMain = document.getElementById('main') as HTMLElement;
const isHome = kindOf(firstMain).kind === 'home';

/* Sunrise gate: first clean arrival this session gets the veil; deep
   links, reduced motion and repeat visits land in final state instead.
   v3: only ever on the home page. */
const deepLink = !isHome || location.hash.length > 1;
const sunrise = !reduced && !deepLink && !sunriseSeen();
markSunriseSeen();
// non-sunrise loads still play the arrival reveal — the page always
// enters the way a scene does on first reach, never "just there"
const arrivalMode: ArrivalMode = sunrise ? 'deferred' : 'auto';

initScroll();
initHeader();
initMenu();
initCursor();
initThemeToggle((dark) => weave?.setDark(dark));

const modeOf = (k: RouteKind): GraphMode => (k === 'graph' ? 'focus' : k === 'home' ? 'ambient' : 'local');

/** live document-space box of the local cluster */
const anchorSource = () => {
  const el = document.querySelector('#main [data-graph-box]');
  if (!el) return null;
  const b = el.getBoundingClientRect();
  if (!b.width) return null;
  return { x: b.left + b.width / 2, y: b.top + window.scrollY + b.height / 2, w: b.width, h: b.height };
};

/** route the weave to a page that is mounted and at rest */
function settleWeave(page: PageInfo, direct: boolean): void {
  if (!weave || !graph) return;
  if (direct) {
    weave.setRoute(modeOf(page.kind), page.node);
    weave.snap(); // direct loads land in the final state, no replay
  }
  // setRoute clears the type filter; keep the one the page has pressed
  const pressed = page.main.querySelector<HTMLElement>('.gv-legend [aria-pressed="true"]');
  if (page.kind === 'graph' && pressed?.dataset.filter) weave.setFilter(pressed.dataset.filter);
  weave.thaw(!direct);
  weave.setAnchorSource(page.kind === 'project' || page.kind === 'lens' ? anchorSource : null);
}

let playArrival: (() => Promise<void>) | null = null;
const router = initRouter({
  onLeave(to, pre, finalScroll) {
    weave?.setRoute(modeOf(to.kind), to.node, pre, finalScroll);
  },
  unmount(page) {
    unmountPage(page, weave);
  },
  mount(page, how) {
    mountPage(
      page,
      {
        direct: how.direct,
        back: how.back,
        arrivalMode: how.direct ? arrivalMode : 'instant',
        onArrivalReady: (play) => (playArrival = play),
      },
      {
        weave: () => weave,
        hrefOf: (id) => hrefs.get(id) ?? null,
        navigate: (href) => router.navigate(href),
      },
    );
    settleWeave(page, how.direct);
  },
});

// search is not needed for first paint — wire it once the main thread is free
const wireSearch = () => initSearch({ weave: () => weave, navigate: (href) => router.navigate(href) });
if ('requestIdleCallback' in window) requestIdleCallback(wireSearch, { timeout: 1500 });
else setTimeout(wireSearch, 300);

if (sunrise) {
  playSunrise({
    onDawn: () => {
      weaveWanted = true;
      weave?.start();
    },
    onArrival: () => void playArrival?.(),
  });
} else if (!reduced && isHome && location.hash.length > 1) {
  // deep links land pre-revealed — ease the page in instead of popping
  gsap.fromTo(
    'main',
    { autoAlpha: 0 },
    { autoAlpha: 1, duration: 0.48, ease: 'power1.inOut', clearProps: 'opacity,visibility' },
  );
}

/* The weave — lazy init after first paint; fades in over --dur-scene.
   While the sunrise veil plays, it is built but held: rendering starts
   (and the fade-in runs) only once the veil logo has landed, so the
   whole load sequence stays light and the field arrives gradually. */
let weaveWanted = !sunrise;
function startWeave(): void {
  const canvas = document.getElementById('weave') as HTMLCanvasElement | null;
  if (!canvas) return;
  // label layer for captured nodes, right above the weave, below content
  const labels = document.createElement('canvas');
  labels.className = 'weave-labels';
  labels.setAttribute('aria-hidden', 'true');
  canvas.after(labels);

  import('./modules/weave')
    .then(({ createWeave }) => {
      weave = createWeave({
        canvas,
        reduced,
        dark: isDarkNow(),
        startPaused: !weaveWanted,
        labels,
        debug: import.meta.env.DEV,
      });
      // dev-only QA handle (transition jump / swing sampling)
      if (import.meta.env.DEV) (window as unknown as { __weave: WeaveHandle }).__weave = weave;
      if (weaveWanted) weave.start();
      else setTimeout(() => weave?.start(), 12000); // failsafe if the veil never lands
      weave.setMood(...currentMood());

      return fetch('/graph.json')
        .then((r) => (r.ok ? r.json() : null))
        .then((g) => {
          if (!g || !weave) return;
          graph = g;
          g.nodes.forEach((n: { id: string; href: string }) => hrefs.set(n.id, n.href));
          weave.setGraph(g);
          settleWeave(router.current(), true);
        });
    })
    .catch(() => {
      /* no WebGL — the site simply runs without the weave */
    });
}

if ('requestIdleCallback' in window) {
  requestIdleCallback(startWeave, { timeout: 600 });
} else {
  setTimeout(startWeave, 250);
}

/* Trigger positions are first measured against fallback-font layout; the
   swap to the real fonts changes the document height after window.load,
   so re-measure whenever the body actually resizes */
let refreshTimer = 0;
const ro = new ResizeObserver(() => {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => ScrollTrigger.refresh(), 150);
});
ro.observe(document.body);
document.fonts.addEventListener('loadingdone', () => ScrollTrigger.refresh());

/* QA: ?weavecheck — v3 weave at rest vs the verbatim v2 weave, buffer
   for buffer (see modules/weavecheck.ts). Never loaded otherwise. */
if (new URLSearchParams(location.search).has('weavecheck')) {
  window.addEventListener('load', () => {
    setTimeout(() => void import('./modules/weavecheck').then((m) => m.runWeaveCheck()), 300);
  });
}
