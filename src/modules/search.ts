/* Search — "has it been done?"

   Header magnifier (also `/`, and inside the burger menu on phones)
   opens an overlay: one input, live suggestions on every keystroke.

   · Topics: a facet matches when every typed word is a prefix of some
     word in its label, aliases or description. Ranked by N (projects
     evidencing it), then label matches before the rest, then
     alphabetical. Top 8.
   · Mentioned in: published projects whose text (copy and linkNotes)
     contains the typed phrase (≥ 2 chars), by sector tag, with a snippet
     and N mentions, ranked by N. Top 5.
   · The index is built at build time from the filtered data
     (/search-index.json): no project names, no slugs as text, never an
     internalNote.
   · Combobox + listbox, aria-activedescendant, focus trapped while
     open and returned on close. The selected suggestion is highlighted
     in the background field, exactly like hovering it. */

import { lenis } from './scroll';
import { UI } from '../site/voice';
import type { WeaveHandle } from './weave';

interface Topic {
  id: string;
  type: string;
  label: string;
  aliases: string[];
  description?: string;
  n: number;
  href: string;
}
interface Proj {
  id: string;
  tag: string;
  href: string;
  lines: string[];
}
interface Index {
  topics: Topic[];
  projects: Proj[];
}

const TYPE_LABEL: Record<string, string> = {
  arena: 'Arena',
  method: 'Method',
  skill: 'Capability',
  stack: 'Tech stack',
  challenge: 'Challenge',
  industry: 'Industry',
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** lowercase words, accents folded; '+' kept (c++, "+") */
const words = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9+]+/)
    .filter(Boolean);

interface Prepared {
  topics: (Topic & { lw: string[]; w: string[] })[];
  projects: (Proj & { low: string[] })[];
}

export interface SearchResult {
  topics: Topic[];
  mentions: { p: Proj; n: number; line: string; at: number; len: number }[];
}

/** pure ranking — exported for the acceptance checks */
export function runQuery(ix: Prepared, q: string): SearchResult {
  const toks = words(q);
  if (!toks.length) return { topics: [], mentions: [] };
  const topics = ix.topics
    .filter((f) => toks.every((t) => f.w.some((w) => w.startsWith(t))))
    .map((f) => ({ f, inL: toks.some((t) => f.lw.some((w) => w.startsWith(t))) ? 1 : 0 }))
    .sort((a, b) => b.f.n - a.f.n || b.inL - a.inL || a.f.label.localeCompare(b.f.label))
    .slice(0, 8)
    .map((x) => x.f);

  const ql = q.trim().toLowerCase();
  const mentions =
    ql.length < 2
      ? []
      : ix.projects
          .map((p) => {
            const hits = p.low.map((l, i) => [l.indexOf(ql), i] as const).filter(([at]) => at >= 0);
            return hits.length
              ? { p, n: hits.length, line: p.lines[hits[0][1]], at: hits[0][0], len: ql.length }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => !!x)
          .sort((a, b) => b.n - a.n)
          .slice(0, 5);
  return { topics, mentions };
}

export function prepare(ix: Index): Prepared {
  return {
    topics: ix.topics.map((f) => ({
      ...f,
      lw: words(f.label),
      w: words(f.label + ' ' + f.aliases.join(' ') + ' ' + (f.description ?? '')),
    })),
    projects: ix.projects.map((p) => ({ ...p, low: p.lines.map((l) => l.toLowerCase()) })),
  };
}

export function initSearch(opts: {
  weave: () => WeaveHandle | null;
  navigate: (href: string) => void;
}): void {
  const root = document.getElementById('search');
  const input = document.getElementById('q') as HTMLInputElement | null;
  const list = document.getElementById('q-results');
  const status = document.getElementById('q-status');
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.search-btn, .menu-search'));
  if (!root || !input || !list || !status) return;

  let ix: Prepared | null = null;
  let loading: Promise<void> | null = null;
  const load = () =>
    (loading ??= fetch('/search-index.json')
      .then((r) => r.json())
      .then((j: Index) => {
        ix = prepare(j);
      })
      .catch(() => {
        loading = null;
      }));
  buttons.forEach((b) => b.addEventListener('pointerover', () => void load(), { once: true }));

  let items: { id: string; href: string }[] = [];
  let sel = 0;
  let opener: HTMLElement | null = null;

  const mark = () => {
    const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'));
    options.forEach((o, i) => o.setAttribute('aria-selected', String(i === sel)));
    const on = options[sel];
    if (on) {
      input.setAttribute('aria-activedescendant', on.id);
      on.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded', String(options.length > 0));
    // the background field tracks the selection, like a hover
    highlight(items[sel]?.id ?? null);
  };

  const highlight = (id: string | null) => opts.weave()?.highlight(id);

  const render = () => {
    const q = input.value;
    items = [];
    sel = 0;
    if (!ix) {
      list.innerHTML = '';
      mark();
      if (q.trim()) void load().then(render);
      return;
    }
    const { topics, mentions } = runQuery(ix, q);
    let html = '';
    let k = 0;
    if (topics.length) {
      html += `<div role="group" aria-labelledby="sr-h-t"><span class="sr-h" id="sr-h-t" role="presentation">Topics</span>`;
      for (const f of topics) {
        items.push({ id: f.id, href: f.href });
        html +=
          `<a class="sr" role="option" id="sr-${k++}" href="${f.href}" data-id="${f.id}" tabindex="-1">` +
          `<span class="sr-t">${TYPE_LABEL[f.type] ?? f.type}</span><span class="sr-l">${esc(f.label)}</span>` +
          `<span class="sr-c">${f.n} project${f.n === 1 ? '' : 's'}</span></a>`;
      }
      html += `</div>`;
    }
    if (mentions.length) {
      html += `<div role="group" aria-labelledby="sr-h-m"><span class="sr-h" id="sr-h-m" role="presentation">Mentioned in</span>`;
      for (const m of mentions) {
        items.push({ id: m.p.id, href: m.p.href });
        const a = Math.max(0, m.at - 40);
        const end = m.at + m.len;
        const snip =
          (a ? '…' : '') +
          esc(m.line.slice(a, m.at)) +
          `<mark>${esc(m.line.slice(m.at, end))}</mark>` +
          esc(m.line.slice(end, end + 60)) +
          (m.line.length > end + 60 ? '…' : '');
        html +=
          `<a class="sr" role="option" id="sr-${k++}" href="${m.p.href}" data-id="${m.p.id}" tabindex="-1">` +
          `<span class="sr-t">Project</span><span class="sr-l">${esc(m.p.tag)}<small>${snip}</small></span>` +
          `<span class="sr-c">${m.n} mention${m.n === 1 ? '' : 's'}</span></a>`;
      }
      html += `</div>`;
    }
    if (q.trim() && !topics.length && !mentions.length) {
      html = `<p class="sr-none">${UI.searchEmpty} <a href="/#contact" data-search-ask>${UI.searchAsk}</a></p>`;
    }
    list.innerHTML = html;
    status.textContent = q.trim()
      ? items.length
        ? `${topics.length} topic${topics.length === 1 ? '' : 's'}, ${mentions.length} project mention${mentions.length === 1 ? '' : 's'}`
        : UI.searchEmpty
      : '';
    mark();
  };

  const open = (from?: HTMLElement | null) => {
    if (!root.hidden) return;
    opener = from ?? (document.activeElement as HTMLElement | null);
    void load();
    root.hidden = false;
    buttons.forEach((b) => b.setAttribute('aria-expanded', 'true'));
    document.documentElement.style.overflow = 'hidden';
    lenis?.stop();
    input.value = '';
    render();
    requestAnimationFrame(() => input.focus());
  };

  const close = (returnFocus = true) => {
    if (root.hidden) return;
    root.hidden = true;
    buttons.forEach((b) => b.setAttribute('aria-expanded', 'false'));
    document.documentElement.style.overflow = '';
    lenis?.start();
    highlight(null);
    input.setAttribute('aria-expanded', 'false');
    if (returnFocus && opener && document.contains(opener)) opener.focus();
    opener = null;
  };

  const go = (href: string) => {
    close(false);
    opts.navigate(href);
  };

  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      if (b.classList.contains('menu-search')) {
        // leave the burger sheet first, then open over the page
        document.getElementById('menu-close')?.click();
        window.setTimeout(() => open(document.querySelector<HTMLElement>('#burger')), 0);
        return;
      }
      root.hidden ? open(b) : close();
    }),
  );

  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) sel = (sel + 1) % items.length;
      mark();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) sel = (sel - 1 + items.length) % items.length;
      mark();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (items[sel]) go(items[sel].href);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Home' && items.length && !input.value) {
      sel = 0;
      mark();
    }
  });

  // focus trap: Tab stays inside the dialog
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      input.focus();
    } else if (e.key === 'Escape') {
      close();
    }
  });

  list.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a');
    if (!a) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // new tab etc.
    e.preventDefault();
    go(a.getAttribute('href')!);
  });
  list.addEventListener('pointerover', (e) => {
    const a = (e.target as Element).closest<HTMLElement>('[role="option"]');
    if (!a) return;
    const i = Array.from(list.querySelectorAll('[role="option"]')).indexOf(a);
    if (i >= 0 && i !== sel) {
      sel = i;
      mark();
    }
  });
  root.addEventListener('click', (e) => {
    if (e.target === root) close();
  });

  // `/` opens from anywhere that isn't a text field
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName))) return;
    e.preventDefault();
    open(document.querySelector<HTMLElement>('.search-btn'));
  });
}
