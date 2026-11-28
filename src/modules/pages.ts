/* Per-page behaviour, mounted and torn down by the router. The shell
   (weave, header, menu, cursor, theme) is set up once in main.ts. */

import { ScrollTrigger, gsap } from './motion';
import { reduced, finePointer } from './env';
import { initSpy, type SceneId } from './scroll';
import { initReveals, disposeReveals, type ArrivalMode } from './reveals';
import { initForm } from './form';
import { revealPage, type PageInfo } from './router';
import type { WeaveHandle } from './weave';

/* Per-scene weave mood: +15% density on Portfolio; −30% and slowed on Contact */
const MOODS: Record<SceneId, [number, number]> = {
  arrival: [1, 1],
  services: [1, 1],
  portfolio: [1.15, 1],
  about: [1, 1],
  contact: [0.7, 0.6],
};

export interface PageEnv {
  weave: () => WeaveHandle | null;
  /** id → href for every graph node (from graph.json) */
  hrefOf: (id: string) => string | null;
  navigate: (href: string) => void;
}

/** graph selection bar: URL segment → the type's display name */
const KIND_LABEL: Record<string, string> = {
  work: 'Project',
  arena: 'Arena',
  method: 'Method',
  capability: 'Capability',
  stack: 'Tech stack',
  challenge: 'Challenge',
  industry: 'Industry',
};

let ac: AbortController | null = null;
let currentScene: SceneId = 'arrival';

export function currentMood(): [number, number] {
  return MOODS[currentScene];
}

/** below 900px the graph is ambience and feedback, never the control:
    no canvas hit-testing at all on those widths */
const phone = () => window.innerWidth < 900;

/** UI under the pointer — never a graph pick */
const uiTarget = (t: EventTarget | null) =>
  !!(t as Element | null)?.closest?.(
    'a, button, input, textarea, header, .menu, .search, .gv-legend, .gv-sel, .gv-index, .pv-title',
  );

export function mountPage(
  page: PageInfo,
  how: { direct: boolean; back: boolean; arrivalMode?: ArrivalMode; onArrivalReady?: (play: () => Promise<void>) => void },
  env: PageEnv,
): void {
  ac = new AbortController();
  const signal = ac.signal;
  const main = page.main;
  const w = env.weave;

  // graph data hover: rows, chips, numbered rows → highlight the node
  // rows, chips and numbered rows — never the page wrapper, which also
  // carries data-node (the page's own node)
  const hoverable = '[data-node]:not([data-route])';
  const highlightFrom = (el: Element | null) => {
    const node = el?.closest<HTMLElement>(hoverable);
    const id = node?.dataset.node ?? null;
    const dot = page.kind === 'home' && node?.classList.contains('pf-row') ? node.querySelector('.pf-dot') : null;
    w()?.highlight(id, dot);
  };
  main.addEventListener('pointerover', (e) => highlightFrom(e.target as Element), { signal });
  main.addEventListener('pointerleave', () => w()?.highlight(null), { signal });
  main.addEventListener(
    'pointerout',
    (e) => {
      const to = (e as PointerEvent).relatedTarget as Element | null;
      if (!to || !to.closest?.(hoverable)) w()?.highlight(null);
    },
    { signal },
  );
  main.addEventListener('focusin', (e) => highlightFrom(e.target as Element), { signal });
  main.addEventListener('focusout', () => w()?.highlight(null), { signal });

  // nav state
  document.querySelectorAll<HTMLAnchorElement>('[data-nav="graph"]').forEach((a) => {
    if (page.kind === 'graph') a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  if (page.kind === 'home') {
    const { playArrival } = initReveals(how.arrivalMode ?? 'instant', !how.direct);
    how.onArrivalReady?.(playArrival);
    initSpy((id) => {
      currentScene = id;
      w()?.setMood(...MOODS[id]);
    });
    initForm((successEl) => {
      // one orange node drifts to rest beside the confirmation line
      const r = successEl.getBoundingClientRect();
      const x = Math.min(window.innerWidth - 24, r.right + 28);
      const y = r.top + r.height / 2;
      w()?.landOrangeNode(x, y);
    });
    // Portfolio row hover: the weave gathers gently behind it (v2), and
    // the project's particle lands on the row's dot (v3, via highlight)
    if (finePointer && !reduced) {
      main.querySelectorAll<HTMLElement>('.pf-row').forEach((row) => {
        row.addEventListener('pointerenter', () => w()?.setFocusRect(row.getBoundingClientRect()), { signal });
        row.addEventListener('pointerleave', () => w()?.setFocusRect(null), { signal });
      });
    }
    // (initReveals has already refreshed ScrollTrigger — no second reflow)
  } else {
    currentScene = 'arrival';
    w()?.setMood(1, 1);
    if (!how.direct) revealPage(main);
  }

  if (page.kind === 'graph') mountGraph(main, env, signal);
  if (page.kind === 'project' || page.kind === 'lens') mountLocal(env, signal);
}

export function unmountPage(page: PageInfo, weave: WeaveHandle | null): void {
  ac?.abort();
  ac = null;
  disposeReveals();
  ScrollTrigger.getAll().forEach((t) => t.kill());
  gsap.killTweensOf(page.main.querySelectorAll('*'));
  document.querySelectorAll('[data-spy].is-active').forEach((l) => l.classList.remove('is-active'));
  document.body.style.cursor = '';
  weave?.setFocusRect(null);
  weave?.highlight(null);
}

/* ── local pages: the cluster beside the title is clickable (desktop);
      on phones the chips are the navigation and a pressed chip lights
      its dot and link in the motif ── */
function mountLocal(env: PageEnv, signal: AbortSignal): void {
  const w = env.weave;
  const main = document.getElementById('main');
  main?.addEventListener(
    'pointerdown',
    (e) => {
      if (!phone()) return;
      const chip = (e.target as Element).closest<HTMLElement>('.chip[data-node], .pf-row[data-node], .svc-row[data-node], .pv-did-link[data-node]');
      if (chip) w()?.highlight(chip.dataset.node ?? null);
    },
    { signal, passive: true },
  );
  const release = () => {
    if (phone()) w()?.highlight(null);
  };
  main?.addEventListener('pointerup', release, { signal, passive: true });
  main?.addEventListener('pointercancel', release, { signal, passive: true });

  if (!matchMedia('(hover: hover)').matches) {
    window.addEventListener(
      'pointerup',
      (e) => {
        if (phone() || uiTarget(e.target)) return;
        const id = w()?.pick(e.clientX, e.clientY, true);
        const href = id ? env.hrefOf(id) : null;
        if (href) env.navigate(href);
      },
      { signal },
    );
    return;
  }
  window.addEventListener(
    'pointermove',
    (e) => {
      if (phone() || uiTarget(e.target)) return;
      const id = w()?.pick(e.clientX, e.clientY) ?? null;
      w()?.hover(id);
      document.body.style.cursor = id ? 'pointer' : '';
    },
    { signal, passive: true },
  );
  window.addEventListener(
    'click',
    (e) => {
      if (phone() || uiTarget(e.target)) return;
      const id = w()?.pick(e.clientX, e.clientY);
      const href = id ? env.hrefOf(id) : null;
      if (href) env.navigate(href);
    },
    { signal },
  );
}

/* ── graph view: hover traces, click opens, drag rearranges;
      touch: first tap selects, second opens ── */
function mountGraph(main: HTMLElement, env: PageEnv, signal: AbortSignal): void {
  const w = env.weave;
  main.querySelectorAll<HTMLElement>('[data-js-only]').forEach((el) => {
    if (!el.classList.contains('gv-sel')) el.hidden = false;
  });
  const legend = main.querySelector('.gv-legend');
  // phones: the list under the filters shows the selected type only
  // (CSS applies .is-off below 900px; the desktop list stays complete)
  const listFor = (type: string | null) =>
    main.querySelectorAll<HTMLElement>('.gv-index .cg[data-type]').forEach((g) => {
      g.classList.toggle('is-off', !!type && g.dataset.type !== type);
    });
  legend?.addEventListener(
    'click',
    (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-filter]');
      if (!b) return;
      legend.querySelectorAll('button').forEach((q) => q.setAttribute('aria-pressed', String(q === b)));
      w()?.setFilter(b.dataset.filter || null);
      listFor(b.dataset.filter || null);
    },
    { signal },
  );

  // /graph?type=method (Browse-by "See all in the graph"): open with
  // that kind of node highlighted
  const preType = new URLSearchParams(location.search).get('type');
  const preBtn = preType ? legend?.querySelector<HTMLButtonElement>(`button[data-filter="${CSS.escape(preType)}"]`) : null;
  if (legend && preBtn) {
    legend.querySelectorAll('button').forEach((q) => q.setAttribute('aria-pressed', String(q === preBtn)));
    w()?.setFilter(preType);
    listFor(preType);
  }

  const sel = main.querySelector<HTMLElement>('.gv-sel');
  const selLabel = main.querySelector<HTMLElement>('.gv-sel-label');
  const selOpen = main.querySelector<HTMLAnchorElement>('.gv-sel-open');
  let selected: string | null = null;
  const showSel = (id: string | null, label = '') => {
    selected = id;
    w()?.select(id);
    if (!sel || !selLabel || !selOpen) return;
    sel.hidden = !id;
    if (id) {
      selLabel.textContent = label;
      selOpen.href = env.hrefOf(id) ?? '#';
    }
  };

  let down: { id: string; x: number; y: number; touch: boolean } | null = null;
  window.addEventListener(
    'pointermove',
    (e) => {
      if (down && !down.touch) {
        w()?.dragMove(e.clientX, e.clientY);
        return;
      }
      if (phone() || e.pointerType === 'touch' || uiTarget(e.target)) return;
      const id = w()?.pick(e.clientX, e.clientY) ?? null;
      w()?.hover(id);
      document.body.style.cursor = id ? 'pointer' : '';
    },
    { signal, passive: true },
  );
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (phone() || uiTarget(e.target)) {
        down = null;
        return;
      }
      const touch = e.pointerType === 'touch';
      const id = w()?.pick(e.clientX, e.clientY, touch) ?? null;
      down = id ? { id, x: e.clientX, y: e.clientY, touch } : null;
      if (id && !touch) {
        w()?.dragMove(e.clientX, e.clientY);
        w()?.dragStart(id);
        e.preventDefault();
      }
    },
    { signal },
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      const d = down;
      down = null;
      w()?.dragEnd();
      if (!d) {
        if (!uiTarget(e.target)) showSel(null);
        return;
      }
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // a drag, not a click
      const href = env.hrefOf(d.id);
      if (d.touch && selected !== d.id) {
        const label = document.querySelector(`.gv-index [data-node="${CSS.escape(d.id)}"]`)?.textContent ?? '';
        const kind = env.hrefOf(d.id)?.split('/')[1] ?? '';
        showSel(d.id, `${KIND_LABEL[kind] ?? kind} · ${label.replace(/\s+\d+$/, '')}`);
        return;
      }
      if (href) env.navigate(href);
    },
    { signal },
  );
}
