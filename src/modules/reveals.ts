/* Reveal choreography — masked rises, hairline draws, per-line H1 mask.
   All durations/eases are the motion tokens. Mobile runs at 0.8×.
   Deep links land pre-revealed (no replay). Reduced motion: everything
   rests in its final composed position (no hiding at all). */

import { gsap, ScrollTrigger } from './motion';
import { reduced, isNarrow, DUR } from './env';

const SCENES = ['arrival', 'services', 'portfolio', 'browse', 'about', 'contact'];

const k = () => (isNarrow() ? 0.8 : 1);

/* Split an element's text into per-line mask/line span pairs.
   Returns a restore fn that puts the original content back. */
function splitLines(el: HTMLElement): { lines: HTMLElement[]; restore: () => void } {
  const original = el.innerHTML;
  const text = el.textContent ?? '';
  const words = text.split(' ');
  el.innerHTML = words
    .map((wd) => `<span class="h1-word" style="display:inline-block">${wd}</span>`)
    .join(' ');
  const spans = Array.from(el.querySelectorAll<HTMLElement>('.h1-word'));
  const rows: HTMLElement[][] = [];
  let lastTop: number | null = null;
  spans.forEach((s) => {
    const top = s.offsetTop;
    if (top !== lastTop) {
      rows.push([]);
      lastTop = top;
    }
    rows[rows.length - 1].push(s);
  });
  el.innerHTML = rows
    .map(
      (row) =>
        `<span class="h1-line-mask"><span class="h1-line">${row
          .map((s) => s.textContent)
          .join(' ')}</span></span>`,
    )
    .join('');
  const lines = Array.from(el.querySelectorAll<HTMLElement>('.h1-line'));
  return {
    lines,
    restore: () => {
      el.innerHTML = original;
    },
  };
}

function preReveal(section: HTMLElement): void {
  section.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => {
    gsap.set(el, { clearProps: 'all' });
  });
  section.querySelectorAll<HTMLElement>('.rule').forEach((el) => {
    gsap.set(el, { clearProps: 'all' });
  });
}

/* Sections at/above a deep-linked hash land pre-revealed */
function preRevealedIds(): Set<string> {
  const done = new Set<string>();
  const hash = location.hash.replace('#', '');
  const idx = SCENES.indexOf(hash);
  if (idx > 0) for (let i = 0; i <= idx; i++) done.add(SCENES[i]);
  return done;
}

async function fontsSettled(): Promise<void> {
  await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]);
}

/* ── 01 Arrival · load sequence ─────────────────────────────────
   Prepared eagerly (elements hidden pre-paint, H1 split once fonts
   settle) and returns a play() so the sunrise veil can fire it at
   its settle step instead of on load. */
async function arrivalSetup(skip: boolean): Promise<() => void> {
  const noop = () => {};
  const section = document.getElementById('arrival');
  if (!section || reduced || skip) return noop;

  const kicker = section.querySelector<HTMLElement>('.arrival-kicker');
  const h1 = section.querySelector<HTMLElement>('h1');
  const lead = section.querySelector<HTMLElement>('.arrival-lead');
  const ctas = section.querySelector<HTMLElement>('.hero-ctas');
  if (!kicker || !h1 || !lead || !ctas) return noop;

  gsap.set([kicker, lead, ctas], { y: 24, autoAlpha: 0 });
  gsap.set(h1, { autoAlpha: 0 });

  await fontsSettled();

  const { lines, restore } = splitLines(h1);
  gsap.set(h1, { autoAlpha: 0 });
  // 120, not 110 — the masks now reach below the line box for
  // descenders, so lines must start a touch lower to stay hidden
  gsap.set(lines, { yPercent: 120 });

  return () => {
    gsap.set(h1, { autoAlpha: 1 });
    const f = k();
    const tl = gsap.timeline({ defaults: { ease: 'lift' } });
    tl.to(kicker, { y: 0, autoAlpha: 1, duration: DUR.reveal * f }, 0);
    tl.to(lines, { yPercent: 0, duration: DUR.reveal * f, stagger: 0.12 * f }, 0.12 * f);
    tl.to(lead, { y: 0, autoAlpha: 1, duration: DUR.reveal * f }, 0.26 * f);
    tl.to(ctas, { y: 0, autoAlpha: 1, duration: DUR.reveal * f }, 0.4 * f);
    tl.call(() => restore(), [], `+=${0.1}`);
  };
}

/* ── Generic per-element masked rises ───────────────────────── */
function elementReveals(section: HTMLElement, skip?: (el: HTMLElement) => boolean): void {
  section.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => {
    if (skip?.(el)) return;
    const delay = (parseInt(el.dataset.reveal || '0', 10) / 1000) * k();
    gsap.set(el, { y: 24, autoAlpha: 0 });
    gsap.to(el, {
      y: 0,
      autoAlpha: 1,
      duration: DUR.reveal * k(),
      ease: 'lift',
      delay,
      scrollTrigger: { trigger: el, start: 'top 88%', once: true },
    });
  });
}

/* ── Rows: hairline draws, then content rises (80ms stagger) ── */
function rowReveals(section: HTMLElement, skip?: (el: HTMLElement) => boolean): void {
  section.querySelectorAll<HTMLElement>('[data-row]').forEach((row) => {
    if (skip?.(row)) return;
    const delay = (parseInt(row.dataset.row || '0', 10) / 1000) * k();
    const rules = Array.from(row.querySelectorAll<HTMLElement>('.rule'));
    const content = Array.from(row.children).filter(
      (c) => !c.classList.contains('rule'),
    ) as HTMLElement[];
    const dot = row.querySelector<HTMLElement>('.pf-dot');

    gsap.set(rules, { scaleX: 0 });
    // opacity, not autoAlpha: waiting rows stay in the accessibility tree,
    // so a row link always has a readable name (same pixels as before)
    gsap.set(content, { y: 24, opacity: 0 });

    const f = k();
    const tl = gsap.timeline({
      delay,
      scrollTrigger: { trigger: row, start: 'top 88%', once: true },
    });
    tl.to(rules, { scaleX: 1, duration: DUR.reveal * f, ease: 'glide' }, 0);
    tl.to(
      content,
      { y: 0, opacity: 1, duration: DUR.reveal * f, ease: 'lift', stagger: 0.08 * f },
      0.24 * f,
    );
    if (dot) {
      tl.fromTo(
        dot,
        { scale: 1 },
        {
          scale: 1.6,
          duration: (DUR.swift / 2) * f,
          ease: 'fluid',
          yoyo: true,
          repeat: 1,
          transformOrigin: '50% 50%',
        },
        `-=${0.3 * f}`,
      );
    }
  });
}

/* ── About card: shadow settles from shadow-1 to shadow-2 ───── */
function aboutCardShadow(section: HTMLElement, skip?: (el: HTMLElement) => boolean): void {
  const card = section.querySelector<HTMLElement>('.mech-card');
  if (!card || skip?.(card)) return;
  const s1 = '0 1px 2px rgba(12,30,55,.04), 0 6px 20px rgba(12,30,55,.05)';
  const s2 = '0 2px 4px rgba(12,30,55,.05), 0 16px 44px rgba(12,30,55,.08)';
  gsap.fromTo(
    card,
    { boxShadow: s1 },
    {
      boxShadow: s2,
      duration: DUR.reveal * 1.5,
      ease: 'lift',
      scrollTrigger: { trigger: card, start: 'top 88%', once: true },
    },
  );
}

export type ArrivalMode = 'auto' | 'deferred' | 'instant';

/* v3 perf: a scene's reveals (hide + ScrollTrigger per element) are set
   up only when the scene comes within ~1.5 viewports of the screen, not
   all at boot. Scenes already that close at boot set up immediately,
   exactly as v2. Setup runs while the scene is still well below the
   fold, so at normal scroll speed every element is hidden long before
   it can be seen and rises at the same 'top 88%' trigger as before. If
   a fast jump outruns the margin, elements already on screen at setup
   are left in their final state rather than hidden — never a pop. */
const SETUP_AHEAD = 1.5; // viewports
let sceneObserver: IntersectionObserver | null = null;

/** route change: stop waiting for scenes that are leaving the DOM */
export function disposeReveals(): void {
  sceneObserver?.disconnect();
  sceneObserver = null;
}

function setupScene(id: string, section: HTMLElement, skip?: (el: HTMLElement) => boolean): void {
  elementReveals(section, skip);
  rowReveals(section, skip);
  if (id === 'about') aboutCardShadow(section, skip);
}

export function initReveals(
  arrivalMode: ArrivalMode = 'auto',
  /** v3: returning to home from another page — land fully composed */
  restore = false,
): {
  playArrival: () => Promise<void>;
} {
  const noop = { playArrival: async () => {} };
  if (reduced) return noop; // everything already rests in final position

  const done = restore ? new Set(SCENES) : preRevealedIds();
  const skipArrival = done.size > 0 || arrivalMode === 'instant';

  const prepared = arrivalSetup(skipArrival);
  if (arrivalMode === 'auto') prepared.then((play) => play());

  disposeReveals();
  const vh = window.innerHeight;
  const later: [string, HTMLElement][] = [];
  ['services', 'portfolio', 'browse', 'about', 'contact'].forEach((id) => {
    const section = document.getElementById(id);
    if (!section) return;
    if (done.has(id)) {
      preReveal(section);
      return;
    }
    if (section.getBoundingClientRect().top < vh * (1 + SETUP_AHEAD)) setupScene(id, section);
    else later.push([id, section]);
  });

  if (later.length) {
    // already in view (or passed) when set up late: leave it composed
    const onScreen = (el: HTMLElement) => el.getBoundingClientRect().top < window.innerHeight;
    const byEl = new Map(later.map(([id, el]) => [el, id]));
    sceneObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const section = e.target as HTMLElement;
          sceneObserver?.unobserve(section);
          if (!section.isConnected) continue;
          setupScene(byEl.get(section)!, section, onScreen);
        }
      },
      { rootMargin: `0px 0px ${SETUP_AHEAD * 100}% 0px` },
    );
    later.forEach(([, el]) => sceneObserver!.observe(el));
  }

  ScrollTrigger.refresh();

  return {
    playArrival: () => prepared.then((play) => play()),
  };
}

/* 404 page: simple load-in stack (no scroll dependence) */
export function initLoadReveals(): void {
  if (reduced) return;
  const els = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
  els.forEach((el) => gsap.set(el, { y: 24, autoAlpha: 0 }));
  fontsSettled().then(() => {
    els.forEach((el) => {
      const delay = (parseInt(el.dataset.reveal || '0', 10) / 1000) * k();
      gsap.to(el, { y: 0, autoAlpha: 1, duration: DUR.reveal * k(), ease: 'lift', delay });
    });
  });
}
