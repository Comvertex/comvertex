import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/dark.css';
import './styles/v3.css';

import { reduced, finePointer } from './modules/env';
import { applyInitialTheme, initThemeToggle, isDarkNow } from './modules/theme';
import { gsap, ScrollTrigger } from './modules/motion';
import { initScroll, initHeader, initSpy, type SceneId } from './modules/scroll';
import { initMenu } from './modules/menu';
import { initReveals, type ArrivalMode } from './modules/reveals';
import { sunriseSeen, markSunriseSeen, playSunrise } from './modules/sunrise';
import { initCursor } from './modules/cursor';
import { initForm } from './modules/form';
import type { WeaveHandle } from './modules/weave';

let weave: WeaveHandle | null = null;
let currentScene: SceneId = 'arrival';

/* Per-scene weave mood: +15% density on Portfolio; −30% and slowed on Contact */
const MOODS: Record<SceneId, [number, number]> = {
  arrival: [1, 1],
  services: [1, 1],
  portfolio: [1.15, 1],
  about: [1, 1],
  contact: [0.7, 0.6],
};

function applyMood(id: SceneId): void {
  currentScene = id;
  weave?.setMood(...MOODS[id]);
}

applyInitialTheme();

/* Sunrise gate: first clean arrival this session gets the veil; deep
   links, reduced motion and repeat visits land in final state instead */
const isHome = !!document.getElementById('arrival');
const deepLink = !isHome || location.hash.length > 1;
const sunrise = !reduced && !deepLink && !sunriseSeen();
markSunriseSeen();
// non-sunrise loads still play the arrival reveal — the page always
// enters the way a scene does on first reach, never "just there"
const arrivalMode: ArrivalMode = sunrise ? 'deferred' : 'auto';

initScroll();
initHeader();
initMenu();
const { playArrival } = initReveals(arrivalMode);
initSpy(applyMood);
initCursor();
initThemeToggle((dark) => weave?.setDark(dark));

if (sunrise) {
  playSunrise({
    onDawn: () => {
      weaveWanted = true;
      weave?.start();
    },
    onArrival: () => void playArrival(),
  });
} else if (!reduced && deepLink) {
  // deep links land pre-revealed — ease the page in instead of popping
  gsap.fromTo(
    'main',
    { autoAlpha: 0 },
    { autoAlpha: 1, duration: 0.48, ease: 'power1.inOut', clearProps: 'opacity,visibility' },
  );
}

initForm((successEl) => {
  // one orange node drifts to rest beside the confirmation line
  const r = successEl.getBoundingClientRect();
  const x = Math.min(window.innerWidth - 24, r.right + 28);
  const y = r.top + r.height / 2;
  weave?.landOrangeNode(x, y);
});

/* The weave — lazy init after first paint; fades in over --dur-scene.
   While the sunrise veil plays, it is built but held: rendering starts
   (and the fade-in runs) only once the veil logo has landed, so the
   whole load sequence stays light and the field arrives gradually. */
let weaveWanted = !sunrise;
function startWeave(): void {
  const canvas = document.getElementById('weave') as HTMLCanvasElement | null;
  if (!canvas) return;
  import('./modules/weave')
    .then(({ createWeave }) => {
      weave = createWeave({ canvas, reduced, dark: isDarkNow(), startPaused: !weaveWanted });
      if (weaveWanted) weave.start();
      else setTimeout(() => weave?.start(), 12000); // failsafe if the veil never lands
      applyMood(currentScene);

      // Portfolio row hover: the weave gathers gently behind it
      if (finePointer && !reduced) {
        document.querySelectorAll<HTMLElement>('.pf-row').forEach((row) => {
          row.addEventListener('pointerenter', () =>
            weave?.setFocusRect(row.getBoundingClientRect()),
          );
          row.addEventListener('pointerleave', () => weave?.setFocusRect(null));
        });
      }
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
