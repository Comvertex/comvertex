/* Site plugin — prerenders every v3 route to static HTML.

   · The processed index.html (live v2 shell, hashed assets) is the
     template: its <main> is swapped per route, head tags rewritten.
   · Home keeps its hand-written markup; only the Portfolio rows and
     the "Browse by" scene are filled from data (markers).
   · Emits work/<slug>.html, <type>/<id>.html, graph.html — Netlify
     serves /work/<slug> from work/<slug>.html without a redirect.
   · Emits sitemap.xml, graph.json (anonymous client graph) and
     search-index.json (no names, no slugs as text).
   · Build context (Netlify's CONTEXT): unpublished projects are
     always dropped unless SITE_INCLUDE_UNPUBLISHED=1 (local only);
     deploy previews and branch deploys are noindex site-wide.
   · Reads only the committed src/data/graph-data.json — never the
     gitignored hand-off bundle.
   · Voice check (rev 4): the build fails if a personal pronoun (I, my,
     me, mine, we, our) appears in any facet description, linkNote or
     project field, in the rendered main of any v3 route, in the search
     dialog of the shell or in the UI strings client code renders. The
     v2 home sections are not checked. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin, ViteDevServer } from 'vite';
import { buildModel, graphPayload, searchPayload, type Model, type RawData } from '../src/site/model';
import {
  type Head,
  esc,
  graphPage,
  homeBrowseGroups,
  homePortfolioRows,
  lensPage,
  projectPage,
} from '../src/site/templates';
import { UI, findPronoun, textOfHTML } from '../src/site/voice';

const ORIGIN = 'https://www.comvertex.digital';
const DATA = fileURLToPath(new URL('../src/data/graph-data.json', import.meta.url));
const INDEX = fileURLToPath(new URL('../index.html', import.meta.url));

interface Route {
  path: string;
  file: string;
  render: () => { main: string; head: Head };
}

function loadModel(): { model: Model; noindex: boolean; context: string } {
  const text = readFileSync(DATA, 'utf8');
  if (/internalNote/i.test(text)) {
    throw new Error('src/data/graph-data.json contains a private note — re-run npm run import-data');
  }
  const raw = JSON.parse(text) as RawData;
  assertVoiceData(raw);
  const context = process.env.CONTEXT ?? 'local';
  const includeUnpublished = context === 'local' && process.env.SITE_INCLUDE_UNPUBLISHED === '1';
  const noindex =
    context === 'deploy-preview' || context === 'branch-deploy' || process.env.SITE_NOINDEX === '1';
  return { model: buildModel(raw, { includeUnpublished }), noindex, context };
}

/* ── Voice check ───────────────────────────────────────────── */

const voiceError = (where: string, hit: { word: string; context: string }) =>
  new Error(`voice: personal pronoun "${hit.word}" in ${where}: ${hit.context}`);

/** every facet description, every linkNote, every string project field
    (published or not: unpublished copy is one flag away from shipping) */
function assertVoiceData(raw: RawData): void {
  const check = (where: string, text: string) => {
    const hit = findPronoun(text);
    if (hit) throw voiceError(where, hit);
  };
  for (const f of raw.facets) {
    if (f.description) check(`facet ${f.id} description`, f.description);
  }
  for (const p of raw.projects) {
    for (const [k, v] of Object.entries(p)) {
      if (k === 'linkNotes') {
        for (const [id, note] of Object.entries(v as Record<string, string>)) check(`${p.slug} linkNotes.${id}`, note);
      } else if (typeof v === 'string') {
        check(`${p.slug} ${k}`, v);
      } else if (Array.isArray(v)) {
        v.forEach((item, i) => {
          if (typeof item === 'string') check(`${p.slug} ${k}[${i}]`, item);
          else if (item && typeof item === 'object') {
            for (const [ik, iv] of Object.entries(item as Record<string, unknown>)) {
              if (typeof iv === 'string') check(`${p.slug} ${k}[${i}].${ik}`, iv);
            }
          }
        });
      }
    }
  }
}

/** the visible text (and aria-label / placeholder / title / alt) of a
    rendered v3 fragment: template strings and data together */
function assertVoiceHTML(where: string, html: string): void {
  const hit = findPronoun(textOfHTML(html));
  if (hit) throw voiceError(where, hit);
}

/** the strings the shell and client code add: the search dialog in
    index.html and the UI constants search.ts renders */
function assertVoiceShell(shell: string): void {
  const start = shell.indexOf('id="search"');
  const end = shell.indexOf('<main id="main">');
  if (start < 0 || end < 0) throw new Error('index.html: search dialog or <main> not found');
  assertVoiceHTML('index.html search dialog', shell.slice(shell.lastIndexOf('<', start), end));
  for (const [k, v] of Object.entries(UI)) assertVoiceHTML(`voice.ts UI.${k}`, v);
}

function routesOf(m: Model): Route[] {
  const r: Route[] = [];
  for (const p of m.projects) {
    r.push({ path: m.hrefOf(p.slug), file: `${m.hrefOf(p.slug).slice(1)}.html`, render: () => projectPage(m, p) });
  }
  for (const f of m.facets) {
    r.push({ path: m.hrefOf(f.id), file: `${m.hrefOf(f.id).slice(1)}.html`, render: () => lensPage(m, f) });
  }
  r.push({ path: '/graph', file: 'graph.html', render: () => graphPage(m) });
  return r;
}

const setMeta = (html: string, attr: 'name' | 'property', key: string, value: string) =>
  html.replace(
    new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`),
    (_, a: string, b: string) => `${a}${esc(value)}${b}`,
  );

function withRobots(html: string, content: string | null): string {
  html = html.replace(/\s*<meta name="robots"[^>]*>/g, '');
  if (!content) return html;
  return html.replace(/(<link rel="canonical"[^>]*>)/, `$1\n    <meta name="robots" content="${content}" />`);
}

function robotsFor(index: boolean, noindex: boolean): string | null {
  if (noindex) return 'noindex, nofollow';
  return index ? null : 'noindex, follow';
}

/** Swap <main> and rewrite the head of the home shell for one route */
function renderRoute(shell: string, main: string, head: Head, noindex: boolean): string {
  let html = shell.replace(/<main id="main">[\s\S]*?<\/main>/, `<main id="main">${main}</main>`);
  const url = ORIGIN + head.path;
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(head.title)}</title>`);
  html = html.replace(
    /(<meta\s+name="description"\s+content=")[^"]*(")/,
    (_, a: string, b: string) => `${a}${esc(head.description)}${b}`,
  );
  html = html.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`);
  html = setMeta(html, 'property', 'og:title', head.title);
  html = setMeta(html, 'property', 'og:description', head.description);
  html = setMeta(html, 'property', 'og:url', url);
  // organisation JSON-LD belongs to the home page only
  html = html.replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  return withRobots(html, robotsFor(head.index, noindex));
}

/** titles and meta use " · " as the separator, never an em or en dash */
const EN_EM_DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
function assertCleanHead(html: string, file: string): void {
  const head = html.slice(0, html.indexOf('</head>'));
  const tags = head.match(/<title>[\s\S]*?<\/title>|<meta\b[^>]*>/g) ?? [];
  const bad = tags.filter((t) => EN_EM_DASH.test(t));
  if (bad.length) {
    throw new Error(`${file}: dash in title/meta: ${bad[0].replace(/\s+/g, ' ').slice(0, 120)}`);
  }
}

function fillHome(html: string, m: Model, noindex: boolean): string {
  if (!html.includes('<!--v3:portfolio-->') || !html.includes('<!--v3:browse-->')) {
    throw new Error('index.html is missing a v3 data marker');
  }
  html = html.replace('<!--v3:portfolio-->', homePortfolioRows(m));
  html = html.replace('<!--v3:browse-->', homeBrowseGroups(m));
  return withRobots(html, robotsFor(true, noindex));
}

function sitemap(m: Model, routes: Route[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const urls = ['/', ...routes.filter((r) => r.render().head.index).map((r) => r.path)];
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map((u) => `  <url>\n    <loc>${ORIGIN}${u === '/' ? '/' : u}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`).join('\n') +
    `\n</urlset>\n` +
    `<!-- ${m.projects.length} projects · ${m.facets.length} topics -->\n`
  );
}

export function sitePlugin(): Plugin {
  let isBuild = false;
  return {
    name: 'comvertex-site',
    enforce: 'post',
    configResolved(c) {
      isBuild = c.command === 'build';
    },

    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (!ctx.filename.endsWith('index.html')) {
          // 404 and anything else: robots only (preview → noindex)
          const { noindex } = loadModel();
          return noindex ? withRobots(html, 'noindex, nofollow') : html;
        }
        const { model, noindex } = loadModel();
        return fillHome(html, model, noindex);
      },
    },

    generateBundle(_, bundle) {
      if (!isBuild) return;
      const { model, noindex, context } = loadModel();
      const shellAsset = bundle['index.html'];
      if (!shellAsset || shellAsset.type !== 'asset') throw new Error('index.html not in bundle');
      const shell = String(shellAsset.source);
      const routes = routesOf(model);

      assertCleanHead(shell, 'index.html');
      assertVoiceShell(shell);
      const nf = bundle['404.html'];
      if (nf && nf.type === 'asset') assertCleanHead(String(nf.source), '404.html');
      for (const r of routes) {
        const { main, head } = r.render();
        assertVoiceHTML(r.file, main + ` <title>${esc(head.title)}</title> <meta name="description" content="${esc(head.description)}">`);
        const html = renderRoute(shell, main, head, noindex);
        assertCleanHead(html, r.file);
        this.emitFile({ type: 'asset', fileName: r.file, source: html });
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap(model, routes) });
      this.emitFile({ type: 'asset', fileName: 'graph.json', source: JSON.stringify(graphPayload(model)) });
      this.emitFile({ type: 'asset', fileName: 'search-index.json', source: JSON.stringify(searchPayload(model)) });
      if (noindex) {
        this.emitFile({ type: 'asset', fileName: '_headers', source: '/*\n  X-Robots-Tag: noindex, nofollow\n' });
      }
      this.warn(
        `[${context}] ${model.projects.length} projects, ${model.facets.length} topics, ` +
          `${routes.length + 1} routes${noindex ? ', noindex site-wide' : ''}`,
      );
    },

    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const path = (req.url ?? '/').split('?')[0].replace(/\.html$/, '').replace(/\/$/, '') || '/';
          if (path === '/graph.json' || path === '/search-index.json') {
            const { model } = loadModel();
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(path === '/graph.json' ? graphPayload(model) : searchPayload(model)));
            return;
          }
          if (path === '/sitemap.xml') {
            const { model } = loadModel();
            res.setHeader('Content-Type', 'application/xml');
            res.end(sitemap(model, routesOf(model)));
            return;
          }
          const { model, noindex } = loadModel();
          const route = routesOf(model).find((r) => r.path === path);
          if (!route) return next();
          const shell = await server.transformIndexHtml(req.url ?? path, readFileSync(INDEX, 'utf8'));
          const { main, head } = route.render();
          assertVoiceHTML(route.file, main);
          res.setHeader('Content-Type', 'text/html');
          res.end(renderRoute(shell, main, head, noindex));
        } catch (e) {
          next(e);
        }
      });
    },
  };
}
