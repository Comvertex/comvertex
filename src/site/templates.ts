/* Page templates — pure string functions over the model, run at build
   time only (prerender + dev middleware). The client router fetches the
   prerendered HTML, so template output is single-source and project
   names never enter the JS bundle.

   Markup reuses the live v2 grammar: .pf-row (portfolio rows),
   .svc-row (numbered rows), .scene-kicker, .rule. New page parts use
   the v3 classes in styles/v3.css. */

import {
  type Model,
  type Facet,
  type FacetType,
  type Project,
  INDEXED_TYPES,
  MIN_INDEXED_PROJECTS,
  TYPE_LABEL,
  TYPE_ORDER,
  TYPE_PLURAL,
} from './model';

export const esc = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const pad2 = (n: number) => String(n).padStart(2, '0');

const isPast = (status: string) => /^past\b/i.test(status.trim());

/* ── Shared pieces ─────────────────────────────────────────── */

/** Portfolio row, live markup as a link. Shows sectorTag only. */
export function rowHTML(
  m: Model,
  p: Project,
  opts: { text?: string; delay?: number; last?: boolean } = {},
): string {
  const delay = opts.delay != null ? ` data-row="${opts.delay}"` : '';
  return (
    `<a class="pf-row" href="${m.hrefOf(p.slug)}" data-node="${p.slug}"${delay}>` +
    `<span class="rule" aria-hidden="true"></span>` +
    (opts.last ? `<span class="rule rule--btm" aria-hidden="true"></span>` : '') +
    `<p class="pf-sector"><span class="pf-dot" aria-hidden="true"></span><span class="pf-tag">${esc(p.sectorTag)}</span></p>` +
    `<p class="pf-desc">${esc(opts.text ?? p.rowSummary)}</p>` +
    `<p class="pf-status${isPast(p.status) ? ' pf-status--past' : ''}">${esc(p.status)}` +
    `<span class="pf-enter" aria-hidden="true">Enter →</span></p>` +
    `</a>`
  );
}

export function rowsHTML(m: Model, list: Project[], text?: (p: Project) => string): string {
  return list
    .map((p, i) => rowHTML(m, p, { text: text?.(p), last: i === list.length - 1 }))
    .join('');
}

export function chipHTML(m: Model, id: string, count?: number): string {
  const f = m.facet.get(id)!;
  return (
    `<a class="chip" href="${m.hrefOf(id)}" data-node="${id}">${esc(f.label)}` +
    (count ? ` <small>${count}</small>` : '') +
    `</a>`
  );
}

/** chips grouped by type, in the fixed type order */
export function groupsHTML(m: Model, ids: string[], counts?: Map<string, number>): string {
  return TYPE_ORDER.map((t) => {
    const list = ids.filter((id) => m.facet.get(id)?.type === t);
    if (!list.length) return '';
    return (
      `<div class="cg" data-type="${t}"><p class="scene-kicker">${TYPE_PLURAL[t]}</p>` +
      `<div class="chips">${list.map((id) => chipHTML(m, id, counts?.get(id))).join('')}</div></div>`
    );
  }).join('');
}

/* ── Home: injected into the live index.html ───────────────── */

export function homePortfolioRows(m: Model): string {
  return m.projects
    .map((p, i) =>
      rowHTML(m, p, { delay: 120 + Math.min(i, 6) * 80, last: i === m.projects.length - 1 }),
    )
    .join('\n');
}

/** home Browse-by: the strongest topics per type; the rest live in the graph */
export const BROWSE_TOP = 6;

/** /graph link that opens with one type highlighted (and, without JS,
    jumps to that type's group in the node list) */
export const graphTypeHref = (t: FacetType) => `/graph?type=${t}#all-${t}`;

export function homeBrowseGroups(m: Model): string {
  const counts = new Map(m.facets.map((f) => [f.id, m.projectsOf(f.id).length]));
  return TYPE_ORDER.map((t, i) => {
    const top = m.facets
      .filter((f) => f.type === t)
      .sort((a, b) => counts.get(b.id)! - counts.get(a.id)! || a.label.localeCompare(b.label))
      .slice(0, BROWSE_TOP);
    if (!top.length) return '';
    return (
      `<div class="cg" data-reveal="${120 + i * 60}"><p class="scene-kicker">${TYPE_PLURAL[t]}</p>` +
      `<div class="chips">${top.map((f) => chipHTML(m, f.id, counts.get(f.id))).join('')}` +
      `<a class="cg-more" href="${graphTypeHref(t)}">See all in the graph<span class="visually-hidden"> (${TYPE_PLURAL[t].toLowerCase()})</span> <span aria-hidden="true">→</span></a>` +
      `</div></div>`
    );
  }).join('\n');
}

/** Services rows: live copy, now links to their arena pages */
export const SERVICE_ARENAS = [
  'fractional-direction',
  'ai-automation',
  'ecommerce-platforms',
  'operations-growth',
];

/** the four kinds of topic that carry a linkNotes sentence per project */
const NOTED_TYPES: FacetType[] = ['skill', 'stack', 'challenge', 'industry'];

/** project page: "What was done" — each typed topic as a link plus
    what was done with it. Every typed link is listed (note or not), so
    on phones it can replace those four chip groups as the navigation */
function didHere(m: Model, p: Project): string {
  const groups = NOTED_TYPES.map((t) => {
    const ids = p.links.filter((id) => m.facet.get(id)?.type === t);
    if (!ids.length) return '';
    const items = ids
      .map((id) => {
        const note = p.linkNotes?.[id];
        return (
          `<li><a class="pv-did-link" href="${m.hrefOf(id)}" data-node="${id}">${esc(m.facet.get(id)!.label)}</a>` +
          (note ? `<p>${esc(note)}</p>` : '') +
          `</li>`
        );
      })
      .join('');
    return `<div class="cg pv-did-group" data-type="${t}"><h3 class="scene-kicker">${TYPE_PLURAL[t]}</h3><ul class="pv-did-list">${items}</ul></div>`;
  }).join('');
  if (!groups) return '';
  return `<section class="pv-did" data-pv aria-labelledby="pv-did-h">
    <h2 id="pv-did-h">What was done</h2>
    ${groups}
  </section>`;
}

/** first sentence of a description, for meta */
const firstSentence = (t: string) => {
  const m = t.match(/^[\s\S]*?[.!?](?=\s|$)/);
  return (m ? m[0] : t).trim();
};

/** "39 connections" — the phone motif's caption (graph neighbours) */
const connections = (m: Model, id: string) => {
  const n = m.neighbours(id).length;
  return `${n} connection${n === 1 ? '' : 's'}`;
};

/* ── Page heads ────────────────────────────────────────────── */

export interface Head {
  title: string;
  description: string;
  path: string;
  index: boolean;
}

/* ── Project page ──────────────────────────────────────────── */

export function projectPage(m: Model, p: Project): { main: string; head: Head } {
  const li = (a: string[]) => `<ul>${a.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  const related = m.projects
    .filter((q) => q !== p)
    .map((q) => ({ q, n: q.links.filter((l) => p.links.includes(l)).length }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((r) => r.q);

  const steps =
    `<div class="pv-step svc-row" data-pv><span class="rule" aria-hidden="true"></span><span class="svc-idx">01</span><h2>The bottleneck</h2><p>${esc(p.bottleneck)}</p></div>` +
    `<div class="pv-step svc-row" data-pv><span class="rule" aria-hidden="true"></span><span class="svc-idx">02</span><h2>The priorities</h2>${li(p.priorities)}</div>` +
    `<div class="pv-step svc-row" data-pv><span class="rule" aria-hidden="true"></span><span class="svc-idx">03</span><h2>The removal</h2>${li(p.removal)}</div>` +
    `<div class="pv-step pv-step--result svc-row" data-pv><span class="rule" aria-hidden="true"></span><span class="rule rule--btm" aria-hidden="true"></span><span class="svc-idx">04</span><h2>The result</h2><p>${esc(p.result)}</p></div>`;

  const facts = p.facts.slice(0, 4);

  const main = `
<div class="pv" data-route="project" data-node="${p.slug}">
  <a class="pv-back" href="/#portfolio" data-back>← All work</a>
  <div class="pv-hero">
    <div class="pv-title">
      <p class="pv-tag pf-sector" data-pv-tag><span class="pf-dot" aria-hidden="true"></span><span class="pf-tag">${esc(p.sectorTag)}</span></p>
      <div class="pv-rule" aria-hidden="true"></div>
      <h1 class="pv-name" tabindex="-1"><span class="pv-mask"><span>${esc(p.name)}</span></span></h1>
      <p class="pv-lede" data-pv>${esc(p.lede)}</p>
      <dl class="pv-meta" data-pv><div><dt>Role</dt><dd>${esc(p.role)}</dd></div><div><dt>Status</dt><dd>${esc(p.status)}</dd></div></dl>
    </div>
    <div class="pv-graph" data-graph-box aria-hidden="true"></div>
    <p class="pv-motif-cap">${connections(m, p.slug)}</p>
  </div>
  <section class="pv-conn" data-pv aria-label="Connections">${groupsHTML(m, p.links)}</section>
  ${facts.length ? `<div class="pv-facts" data-pv>${facts.map((f) => `<div class="pv-fact"><strong>${esc(f.value)}</strong><span>${esc(f.label)}</span></div>`).join('')}</div>` : ''}
  <div class="pv-steps svc-rows">${steps}</div>
  ${didHere(m, p)}
  ${
    related.length
      ? `<section class="pv-more" data-pv>
    <p class="scene-kicker">Connected work</p>
    <h2>Shares the most nodes with this one</h2>
    <div class="pf-rows">${rowsHTML(m, related)}</div>
  </section>`
      : ''
  }
</div>`;

  return {
    main,
    head: {
      title: `${p.name} · ${p.sectorTag} · Comvertex`,
      description: p.lede,
      path: m.hrefOf(p.slug),
      index: true,
    },
  };
}

/* ── Node ("lens") page ────────────────────────────────────── */

export function lensPage(m: Model, f: Facet): { main: string; head: Head } {
  const ps = m.projectsOf(f.id);
  const total = m.projects.length;
  const evidenced = `Evidenced in ${ps.length} of ${total} project${total === 1 ? '' : 's'}.`;
  const ai = m.isAI(f.id);

  const parent =
    f.type === 'method' && f.arena && m.facet.has(f.arena)
      ? `<div class="pv-parent" data-pv><p class="scene-kicker">Part of</p>${chipHTML(m, f.arena)}</div>`
      : '';

  const methods = f.type === 'arena' ? m.methodsOf(f.id) : [];
  const practice = methods.length
    ? `<section class="pv-sub" data-pv>
    <p class="scene-kicker">In practice · the methods inside this arena</p>
    <div class="svc-rows">${methods
      .map(
        (mt, i) =>
          `<a class="svc-row" href="${m.hrefOf(mt.id)}" data-node="${mt.id}"><span class="rule" aria-hidden="true"></span>${
            i === methods.length - 1 ? '<span class="rule rule--btm" aria-hidden="true"></span>' : ''
          }<span class="svc-idx">${pad2(i + 1)}</span><h2>${esc(mt.label)}</h2><div><p>${esc(
            mt.description ?? '',
          )}</p><span class="svc-where">${m
            .projectsOf(mt.id)
            .map((p) => esc(p.sectorTag))
            .join(' &nbsp;/&nbsp; ')}</span></div></a>`,
      )
      .join('')}</div>
  </section>`
    : '';

  // co-occurring nodes; an arena's own methods are already listed above
  const co = new Map<string, number>();
  ps.forEach((p) =>
    p.links.forEach((l) => {
      if (l === f.id) return;
      const lf = m.facet.get(l);
      if (f.type === 'arena' && lf?.type === 'method' && lf.arena === f.id) return;
      co.set(l, (co.get(l) ?? 0) + 1);
    }),
  );
  const top = [...co.keys()]
    .sort((a, b) => co.get(b)! - co.get(a)! || m.facet.get(a)!.label.localeCompare(m.facet.get(b)!.label))
    .slice(0, 26);

  const main = `
<div class="pv" data-route="lens" data-node="${f.id}">
  <a class="pv-back" href="/#browse" data-back>← All topics</a>
  <div class="pv-hero">
    <div class="pv-title">
      <p class="pv-tag pf-sector"><span class="pf-dot" aria-hidden="true"></span><span class="pf-tag">${TYPE_LABEL[f.type]}</span></p>
      <div class="pv-rule" aria-hidden="true"></div>
      <h1 class="pv-name" tabindex="-1"><span class="pv-mask"><span>${esc(f.label)}</span></span></h1>
      ${f.description ? `<p class="pv-lede" data-pv>${esc(f.description)}</p>` : ''}
      <p class="pv-evidence" data-pv>${evidenced}</p>
      ${parent}
    </div>
    <div class="pv-graph" data-graph-box aria-hidden="true"></div>
    <p class="pv-motif-cap">${connections(m, f.id)}</p>
  </div>
  ${practice}
  <section class="pv-sub" data-pv>
    <p class="scene-kicker">${ai ? 'Where it shows up · and what the agents actually do there' : 'Where it shows up'}</p>
    <div class="pf-rows">${rowsHTML(m, ps, (p) => p.linkNotes?.[f.id] || (ai && p.aiSentence) || p.rowSummary)}</div>
  </section>
  ${
    top.length
      ? `<section class="pv-more" data-pv>
    <p class="scene-kicker">Often alongside</p>
    <h2>Nodes that share projects with this one</h2>
    ${groupsHTML(m, top, co)}
  </section>`
      : ''
  }
</div>`;

  return {
    main,
    head: {
      title: `${f.label} · ${TYPE_LABEL[f.type]} · Comvertex`,
      description: f.description ? firstSentence(f.description) : evidenced,
      path: m.hrefOf(f.id),
      // arenas and methods always; a typed topic once 2+ projects evidence it
      index: INDEXED_TYPES.has(f.type) || ps.length >= MIN_INDEXED_PROJECTS,
    },
  };
}

/* ── Graph view ────────────────────────────────────────────── */

export function graphPage(m: Model): { main: string; head: Head } {
  const typesInUse = TYPE_ORDER.filter((t) => m.facets.some((f) => f.type === t));
  const legend =
    `<button type="button" data-filter="" aria-pressed="true">All</button>` +
    `<button type="button" data-filter="project" aria-pressed="false" class="gv-phone-only">Projects</button>` +
    typesInUse
      .map((t) => `<button type="button" data-filter="${t}" aria-pressed="false">${TYPE_PLURAL[t]}</button>`)
      .join('');

  const group = (title: string, links: string, id: string) =>
    `<div class="cg" id="${id}" data-type="${id.replace(/^all-/, '')}"><p class="scene-kicker">${title}</p><div class="chips">${links}</div></div>`;

  const list =
    group(
      'Projects',
      m.projects
        .map((p) => `<a class="chip" href="${m.hrefOf(p.slug)}" data-node="${p.slug}">${esc(p.sectorTag)}</a>`)
        .join(''),
      'all-project',
    ) +
    typesInUse
      .map((t: FacetType) =>
        group(
          TYPE_PLURAL[t],
          m.facets
            .filter((f) => f.type === t)
            .map((f) => chipHTML(m, f.id, m.projectsOf(f.id).length))
            .join(''),
          `all-${t}`,
        ),
      )
      .join('');

  const main = `
<div class="gv" data-route="graph">
  <div class="gv-stage">
    <h1 class="gv-title" tabindex="-1">The graph</h1>
    <p class="gv-hint" data-pv><span class="gv-h-mouse">Hover to trace · click to open · drag to rearrange</span><span class="gv-h-touch">Tap a node to trace it · tap again to open</span><span class="gv-h-phone">Pick a type below to light it up</span></p>
    <div class="gv-legend" role="group" aria-label="Highlight a kind of node" data-js-only hidden>${legend}</div>
    <div class="gv-sel" data-js-only hidden><span class="gv-sel-label"></span><a class="gv-sel-open" href="#">Open →</a></div>
  </div>
  <section class="gv-index" aria-labelledby="gv-index-h">
    <p class="scene-kicker">Every node, as a list</p>
    <h2 id="gv-index-h">${m.projects.length} projects, ${m.facets.length} topics</h2>
    ${list}
  </section>
</div>`;

  return {
    main,
    head: {
      title: 'The graph · every project and topic · Comvertex',
      description: `${m.projects.length} projects and ${m.facets.length} topics (arenas, methods, capabilities, stack, challenges and industries) and how they connect.`,
      path: '/graph',
      index: false,
    },
  };
}
