/* Camera: Lenis smooth scroll (lerp 0.09) + anchor navigation + scroll-spy + header */

import Lenis from 'lenis';
import { gsap, ScrollTrigger } from './motion';
import { reduced, DUR, easeGlide } from './env';

export let lenis: Lenis | null = null;

export function initScroll(): void {
  if (!reduced) {
    lenis = new Lenis({ lerp: 0.09 });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add((time) => {
      lenis!.raf(time * 1000);
    });
    gsap.ticker.lagSmoothing(0);
  }
}

/* Section scroll — the v2 nav glide (--dur-scene, --ease-glide). Same-page
   anchor clicks are delegated from the router now, because v3 swaps the
   page content and the nav links point at /#section from every route. */
export function scrollToSection(hash: string, opts: { instant?: boolean } = {}): boolean {
  if (hash.length < 2) return false;
  const target = document.querySelector<HTMLElement>(hash);
  if (!target && hash !== '#arrival') return false;
  // arrival IS the top of the page — scroll fully home, header expands
  const dest: HTMLElement | number = hash === '#arrival' || !target ? 0 : target;
  if (lenis && !opts.instant) {
    lenis.start();
    lenis.scrollTo(dest, { duration: DUR.scene, easing: easeGlide });
  } else if (lenis) {
    lenis.scrollTo(dest, { immediate: true, force: true });
  } else if (dest === 0) {
    window.scrollTo(0, 0);
  } else {
    (target as HTMLElement).scrollIntoView();
  }
  return true;
}

/** jump without easing (route changes); keeps Lenis in step */
export function scrollJump(y: number): void {
  if (lenis) {
    lenis.resize();
    lenis.scrollTo(y, { immediate: true, force: true });
  }
  window.scrollTo(0, y);
}

export function initHeader(): void {
  const header = document.getElementById('site-header');
  const progress = header?.querySelector<HTMLElement>('.header-progress');
  if (!header) return;

  let condensed = false;
  const onScroll = () => {
    const sc = window.scrollY;
    const c = sc > 48;
    if (c !== condensed) {
      condensed = c;
      header.classList.toggle('is-condensed', c);
    }
    if (progress) {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      progress.style.transform = `scaleX(${Math.min(1, Math.max(0, sc / max))})`;
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  onScroll();
}

export type SceneId = 'arrival' | 'services' | 'portfolio' | 'about' | 'contact';

export function initSpy(onScene?: (id: SceneId) => void): void {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-spy]'));
  const setActive = (id: string | null) => {
    links.forEach((l) => l.classList.toggle('is-active', l.dataset.spy === id));
  };

  (['arrival', 'services', 'portfolio', 'about', 'contact'] as SceneId[]).forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    ScrollTrigger.create({
      trigger: el,
      start: 'top center',
      end: 'bottom center',
      onToggle: (self) => {
        if (!self.isActive) return;
        setActive(id === 'arrival' ? null : id);
        onScene?.(id);
      },
    });
  });
}
