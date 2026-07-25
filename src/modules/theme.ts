/* Theme — the luminous light composition is the default for everyone.
   Dark is a deliberate visitor choice via the header toggle (persisted
   in localStorage) or the ?dark QA override. Never inferred from
   prefers-color-scheme: forced-dark browsers lie about it. */

import { reduced } from './env';

const KEY = 'cvxTheme';

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function remember(v: 'dark' | 'light'): void {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode — the choice just won't persist */
  }
}

export const initialDark = (() => {
  if (new URLSearchParams(location.search).has('dark')) return true;
  return stored() === 'dark';
})();

export function isDarkNow(): boolean {
  return document.documentElement.classList.contains('dark');
}

function applyDom(dark: boolean): void {
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  document.querySelectorAll<HTMLImageElement>('img[data-logo]').forEach((img) => {
    img.src = dark ? '/logo-white-text.png' : '/logo-blue-text.png';
  });
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#10151F' : '#FCFBF8');
}

/* pre-paint: module scripts run before first render */
export function applyInitialTheme(): void {
  if (initialDark) applyDom(true);
}

export function initThemeToggle(onChange?: (dark: boolean) => void): void {
  document.querySelectorAll<HTMLButtonElement>('.theme-toggle').forEach((btn) => {
    const setLabel = (d: boolean) => {
      btn.setAttribute('aria-label', d ? 'Switch to light theme' : 'Switch to dark theme');
      btn.setAttribute('aria-pressed', String(d));
    };
    setLabel(isDarkNow());
    btn.addEventListener('click', () => {
      const next = !isDarkNow();
      const root = document.documentElement;
      if (!reduced) {
        // brief global colour transition so the swap glides, not snaps
        root.classList.add('theming');
        window.setTimeout(() => root.classList.remove('theming'), 420);
      }
      applyDom(next);
      remember(next ? 'dark' : 'light');
      setLabel(next);
      onChange?.(next);
    });
  });
}
