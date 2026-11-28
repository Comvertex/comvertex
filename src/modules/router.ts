/* Router — the shell (canvas, header, clouds, cursor, menu) never
   unmounts; only <main> is swapped.

   · intercepts same-origin links, History API, real paths
   · fetches the destination's prerendered HTML (prefetched on intent);
     if the fetch fails it falls back to a normal page load
   · measures the destination's graph box before showing it, so the
     cluster flies straight to its final place (no aim-and-correct)
   · outgoing page fades (~300ms) while the graph already moves;
     destination lands at scroll 0, or its saved scroll on back/forward
     (home always restores); Lenis jumps without easing
   · focus moves to the new h1 and the title is announced
   · the sector tag travels row → page header, and back */

import { gsap, ScrollTrigger } from './motion';
import { reduced, DUR } from './env';
import { scrollJump, scrollToSection, lenis } from './scroll';

export type RouteKind = 'home' | 'project' | 'lens' | 'graph';

export interface PageInfo {
  kind: RouteKind;
  node: string | null;
  path: string;
  main: HTMLElement;
}

export interface PreMeasure {
  x: number;
  y: number; // document y at the final scroll
  w: number;
  h: number;
}

export interface RouterHooks {
  /** a route is about to change — move the graph now */
  onLeave(to: { kind: RouteKind; node: string | null }, pre: PreMeasure | null, finalScroll: number): void;
  /** tear down the outgoing page (listeners, ScrollTriggers) */
  unmount(page: PageInfo): void;
  /** the new content is in place, at its final scroll */
  mount(page: PageInfo, how: { direct: boolean; back: boolean; hash: string }): void;
}

interface HistState {
  cvx: 1;
  idx: number;
  scroll: number;
}

const NAV_LABEL: Record<RouteKind, (main: HTMLElement) => string> = {
  home: () => 'All work',
  graph: () => 'Graph',
  project: (m) => m.querySelector('[data-pv-tag] .pf-tag')?.textContent?.trim() ?? 'Back',
  lens: (m) => m.querySelector('.pv-name')?.textContent?.trim() ?? 'Back',
};

const normPath = (p: string) => (p.replace(/\.html$/, '').replace(/\/+$/, '') || '/');

export function kindOf(main: HTMLElement): { kind: RouteKind; node: string | null } {
  const el = main.querySelector<HTMLElement>('[data-route]');
  if (!el) return { kind: 'home', node: null };
  return { kind: el.dataset.route as RouteKind, node: el.dataset.node ?? null };
}

export function initRouter(hooks: RouterHooks): { navigate: (href: string) => void; current: () => PageInfo } {
  const main = document.getElementById('main') as HTMLElement;
  const header = document.getElementById('site-header');
  const cache = new Map<string, Promise<string>>();
  const labels = new Map<number, string>(); // history idx → page label
  const homeScroll = { y: 0 };

  // the router owns scroll on back/forward. ScrollTrigger keeps its own
  // copy of this setting and writes it back on refresh, so set it there
  history.scrollRestoration = 'manual';
  ScrollTrigger.clearScrollMemory('manual');

  let page: PageInfo = { ...kindOf(main), path: normPath(location.pathname), main };
  let idx = 0;
  const st = history.state as HistState | null;
  if (st && st.cvx) idx = st.idx;
  history.replaceState({ cvx: 1, idx, scroll: window.scrollY } satisfies HistState, '', location.href);
  labels.set(idx, NAV_LABEL[page.kind](main));

  // live region announcing the new page title
  const announcer = document.createElement('div');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('aria-live', 'polite');
  announcer.setAttribute('aria-atomic', 'true');
  document.body.appendChild(announcer);

  // header height, uncondensed — the sticky header is in flow, so the
  // destination's document offset depends on whether it will condense
  const headerFull = () => {
    if (!header) return 0;
    const delta = window.innerWidth > 900 ? 38 : 0;
    return header.classList.contains('is-condensed') ? header.offsetHeight + delta : header.offsetHeight;
  };
  const headerAt = (scroll: number) => {
    const full = headerFull();
    return scroll > 48 && window.innerWidth > 900 ? full - 38 : full;
  };

  const fetchPage = (path: string): Promise<string> => {
    let p = cache.get(path);
    if (!p) {
      p = fetch(path, { headers: { Accept: 'text/html' }, credentials: 'same-origin' }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.text();
      });
      p.catch(() => cache.delete(path));
      cache.set(path, p);
    }
    return p;
  };

  const internal = (a: HTMLAnchorElement | null): URL | null => {
    if (!a || !a.href) return null;
    if (a.target && a.target !== '_self') return null;
    if (a.hasAttribute('download') || a.getAttribute('rel') === 'external') return null;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return null;
    if (/\.(xml|json|png|jpe?g|svg|webp|woff2?|txt|pdf)$/i.test(url.pathname)) return null;
    return url;
  };

  // prefetch on intent
  const intent = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a') as HTMLAnchorElement | null;
    const url = internal(a);
    if (url && normPath(url.pathname) !== page.path) void fetchPage(normPath(url.pathname)).catch(() => {});
  };
  document.addEventListener('pointerover', intent, { passive: true });
  document.addEventListener('touchstart', intent, { passive: true });
  document.addEventListener('focusin', intent);

  let busy = false;
  let queued: { href: string; back: boolean } | null = null;

  async function go(href: string, opts: { back?: boolean; pop?: HistState | null; tag?: Element | null } = {}) {
    const url = new URL(href, location.href);
    const path = normPath(url.pathname);
    if (busy) {
      queued = { href, back: !!opts.back };
      return;
    }
    busy = true;
    const from = page;

    let html: string;
    try {
      html = await fetchPage(path);
    } catch {
      location.assign(url.href); // fallback: a normal page load
      return;
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const nextMain = doc.querySelector<HTMLElement>('main#main');
    if (!nextMain) {
      location.assign(url.href);
      return;
    }
    const to = kindOf(nextMain);

    // ── where the destination will rest ──
    const pop = opts.pop ?? null;
    let finalScroll = 0;
    if (pop) finalScroll = pop.scroll;
    else if (to.kind === 'home' && !url.hash) finalScroll = homeScroll.y;
    if (from.kind === 'home') homeScroll.y = window.scrollY;
    // remember where we were — only possible while our entry is current;
    // on back/forward the browser has already moved to the destination
    // entry (its scroll was saved continuously while it was current)
    if (!pop) history.replaceState({ ...(history.state as HistState), scroll: window.scrollY }, '');

    // ── measure the destination's graph box before it is shown ──
    let pre: PreMeasure | null = null;
    if (to.kind === 'project' || to.kind === 'lens') {
      const probe = document.createElement('div');
      const mainTopNow = main.getBoundingClientRect().top + window.scrollY;
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = `position:absolute;left:0;right:0;top:${mainTopNow}px;visibility:hidden;pointer-events:none;z-index:-1`;
      probe.innerHTML = nextMain.innerHTML;
      main.parentElement!.appendChild(probe);
      const box = probe.querySelector('[data-graph-box]')?.getBoundingClientRect();
      if (box && box.width > 0) {
        const docY = box.top + window.scrollY - mainTopNow + headerAt(finalScroll);
        pre = { x: box.left + box.width / 2, y: docY + box.height / 2, w: box.width, h: box.height };
      }
      probe.remove();
    }

    hooks.onLeave(to, pre, finalScroll);

    // ── the sector tag travels with the page ──
    let ghost: { el: HTMLElement; from: DOMRect; src: Element } | null = null;
    if (opts.tag && !reduced) {
      const r = opts.tag.getBoundingClientRect();
      const el = opts.tag.cloneNode(true) as HTMLElement;
      el.classList.add('v3-ghost');
      el.removeAttribute('data-pv-tag');
      el.style.left = `${r.left}px`;
      el.style.top = `${r.top}px`;
      document.body.appendChild(el);
      (opts.tag as HTMLElement).style.visibility = 'hidden';
      ghost = { el, from: r, src: opts.tag };
    }

    // ── outgoing fade ──
    if (!reduced) {
      await main
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: DUR.swift * 1000 - 20,
          easing: 'cubic-bezier(0.65,0,0.35,1)',
          fill: 'forwards',
        })
        .finished.catch(() => {});
    }

    hooks.unmount(from);
    if (ghost) (ghost.src as HTMLElement).style.visibility = '';

    // ── swap ──
    main.innerHTML = nextMain.innerHTML;
    document.title = doc.title;
    syncHead(doc);
    if (!pop) {
      idx++;
      history.pushState({ cvx: 1, idx, scroll: finalScroll } satisfies HistState, '', url.href);
    } else {
      idx = pop.idx;
    }
    page = { ...to, path, main };
    labels.set(idx, NAV_LABEL[to.kind](main));
    main.getAnimations().forEach((a) => a.cancel());

    scrollJump(finalScroll);
    if (to.kind === 'home' && url.hash && !pop) scrollToSection(url.hash, { instant: true });
    hooks.mount(page, { direct: false, back: !!pop || !!opts.back, hash: url.hash });

    // back link: say where it goes, and go back through history
    const back = main.querySelector<HTMLAnchorElement>('[data-back]');
    const prev = labels.get(idx - 1);
    if (back && prev && idx > 0) {
      back.textContent = `← ${prev}`;
      back.dataset.history = '1';
    }

    // land the travelling tag
    if (ghost) {
      const g = ghost;
      const dst =
        to.kind === 'project'
          ? main.querySelector('[data-pv-tag]')
          : from.kind === 'project' && from.node
            ? main.querySelector(`.pf-row[data-node="${CSS.escape(from.node)}"] .pf-sector`)
            : null;
      if (dst && dst.getBoundingClientRect().height > 0) {
        const b = dst.getBoundingClientRect();
        (dst as HTMLElement).style.visibility = 'hidden';
        g.el
          .animate(
            [{ transform: 'translate(0,0)' }, { transform: `translate(${b.left - g.from.left}px,${b.top - g.from.top}px)` }],
            { duration: (DUR.scene - DUR.swift) * 1000, easing: 'cubic-bezier(0.65,0,0.35,1)', fill: 'forwards' },
          )
          .finished.catch(() => {})
          .then(() => {
            (dst as HTMLElement).style.visibility = '';
            g.el.remove();
          });
      } else {
        g.el.remove();
      }
    }
    if (from.kind === 'project' && from.node) {
      const row = main.querySelector(`.pf-row[data-node="${CSS.escape(from.node)}"]`);
      if (row) {
        row.classList.remove('is-arrived');
        void (row as HTMLElement).offsetWidth;
        row.classList.add('is-arrived');
      }
    }

    // focus + announce
    const h1 = main.querySelector<HTMLElement>('h1');
    if (h1) {
      if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
      h1.focus({ preventScroll: true });
    }
    announcer.textContent = '';
    window.setTimeout(() => (announcer.textContent = doc.title), 60);

    window.setTimeout(
      () => {
        busy = false;
        if (queued) {
          const q = queued;
          queued = null;
          void go(q.href, { back: q.back });
        }
      },
      reduced ? 0 : (DUR.scene - DUR.swift) * 1000 + 60,
    );
  }

  function syncHead(doc: Document): void {
    const sel = [
      'meta[name="description"]',
      'link[rel="canonical"]',
      'meta[property="og:title"]',
      'meta[property="og:description"]',
      'meta[property="og:url"]',
    ];
    for (const s of sel) {
      const a = document.head.querySelector(s);
      const b = doc.head.querySelector(s);
      const attr = s.startsWith('link') ? 'href' : 'content';
      if (a && b) a.setAttribute(attr, b.getAttribute(attr) ?? '');
    }
    document.head.querySelectorAll('meta[name="robots"]').forEach((m) => m.remove());
    const robots = doc.head.querySelector('meta[name="robots"]');
    if (robots) document.head.appendChild(robots.cloneNode());
  }

  // ── link interception ──
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a') as HTMLAnchorElement | null;
    const url = internal(a);
    if (!url || !a) return;
    const path = normPath(url.pathname);

    if (a.dataset.history === '1' && a.hasAttribute('data-back')) {
      e.preventDefault();
      history.back();
      return;
    }
    if (path === page.path) {
      // same page: section glide (home) or back to the top
      e.preventDefault();
      if (url.hash && scrollToSection(url.hash)) {
        history.replaceState(history.state, '', url.hash === '#arrival' ? path : url.hash);
      } else {
        if (lenis) lenis.scrollTo(0, { duration: DUR.scene });
        else window.scrollTo(0, 0);
        history.replaceState(history.state, '', path);
      }
      return;
    }
    e.preventDefault();
    const tag = a.classList.contains('pf-row') ? a.querySelector('.pf-sector') : null;
    const fromTag = page.kind === 'project' && a.hasAttribute('data-back') ? main.querySelector('[data-pv-tag]') : null;
    void go(url.href, { tag: tag ?? fromTag });
  });

  window.addEventListener('popstate', (e) => {
    const s = e.state as HistState | null;
    const path = normPath(location.pathname);
    if (path === page.path) {
      // hash-only change on the same page
      if (location.hash) scrollToSection(location.hash);
      return;
    }
    const back = !!s && s.idx < idx;
    const tag = back && page.kind === 'project' ? main.querySelector('[data-pv-tag]') : null;
    void go(location.href, { pop: s ?? { cvx: 1, idx: 0, scroll: 0 }, back, tag });
  });

  // keep the saved scroll of the current entry fresh
  let saveT = 0;
  window.addEventListener(
    'scroll',
    () => {
      window.clearTimeout(saveT);
      saveT = window.setTimeout(() => {
        if (busy) return;
        const s = history.state as HistState | null;
        if (s && s.cvx) history.replaceState({ ...s, scroll: window.scrollY }, '');
      }, 120);
    },
    { passive: true },
  );

  hooks.mount(page, { direct: true, back: false, hash: location.hash });

  return {
    navigate: (href: string) => {
      const url = new URL(href, location.href);
      if (normPath(url.pathname) === page.path) {
        // same page: behave like a same-page link
        if (!(url.hash && scrollToSection(url.hash))) {
          if (lenis) lenis.scrollTo(0, { duration: DUR.scene });
          else window.scrollTo(0, 0);
        }
        return;
      }
      void go(url.href);
    },
    current: () => page,
  };
}

/* ── page reveal: name through a mask, hairline draws, blocks rise ── */
export function revealPage(main: HTMLElement): void {
  if (reduced) return;
  const k = window.innerWidth <= 900 ? 0.8 : 1;
  const name = main.querySelector('.pv-mask > span');
  if (name) {
    gsap.fromTo(
      name,
      { yPercent: 110 },
      { yPercent: 0, duration: (DUR.reveal + 0.16) * k, delay: 0.16 * k, ease: 'lift', clearProps: 'transform' },
    );
  }
  const rule = main.querySelector('.pv-rule');
  if (rule) {
    gsap.fromTo(
      rule,
      { scaleX: 0 },
      { scaleX: 1, duration: DUR.reveal * k, delay: 0.12 * k, ease: 'glide', clearProps: 'transform' },
    );
  }
  const blocks = Array.from(
    main.querySelectorAll<HTMLElement>('.pv-back, [data-pv], .gv-hint, .gv-legend'),
  ).filter((el) => !el.hidden);
  blocks.forEach((el, i) => {
    gsap.fromTo(
      el,
      // opacity only: rising blocks (row links included) stay readable
      { opacity: 0, y: 20 },
      {
        opacity: 1,
        y: 0,
        duration: DUR.reveal * k,
        delay: (0.22 + Math.min(i, 8) * 0.06) * k,
        ease: 'lift',
        clearProps: 'opacity,transform',
      },
    );
  });
}
