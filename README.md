# comvertex.digital — v3 graph navigation

Static multi-page site for Comvertex (fractional direction & digital consultancy).
v3 keeps everything v2 "Digital Ascent" had and adds a navigable graph: projects
and the topics that connect them (arenas, methods, capabilities, stack, challenges,
industries) are nodes, every node is a page, and the background weave *is* that
graph. Spec: `design_handoff_comvertex_v3/README.md` (gitignored, not published).

## Stack

- **Vite + vanilla TypeScript** — static output, no framework
- **GSAP + ScrollTrigger** — reveals, header condense, scroll-spy
- **Lenis** (lerp 0.09) — the scroll camera
- **OGL** — the weave: WebGL node field (instanced line quads + points). v3 tags the
  first N particles as graph nodes and captures them into structure; no second renderer
- **Netlify Forms** — contact form, client-side success crossfade, no backend

Fonts are self-hosted woff2 only: Satoshi + Switzer (Fontshare licence) and
JetBrains Mono (OFL). Zero third-party requests site-wide; no analytics, no
cookie banner. Search runs entirely in the browser.

## Routes

`/` home · `/graph` · `/work/<slug>` · `/arena|method|capability|stack|challenge|industry/<id>` · 404.
Every route is prerendered to static HTML at build time (`build/site-plugin.ts`,
templates in `src/site/`), so each URL loads directly and works without JavaScript.
A small client router (`src/modules/router.ts`) swaps only `<main>`; the canvas,
header, clouds and cursor never unmount.

## Content data

The build reads only the committed **`src/data/graph-data.json`**.

To update content, edit `graph-data.json` in the design hand-off bundle and re-import
locally (never part of the Netlify build — the bundle is gitignored):

```sh
npm run import-data      # strips every internalNote, validates links, writes src/data/
```

- `publish: false` on a project removes it everywhere (page, rows, node, links,
  search) and recomputes every count; topics left with no project disappear too.
- A project's `name` renders only on its own page. Elsewhere it is its `sectorTag`.
  Search never indexes names or slugs.
- Search synonyms live in each facet's `aliases` — extend them in the data, not in code.
- Voice: topic and project copy carries no personal pronouns (no I, my, me, mine, we, our).
  The build fails if one appears in a facet `description`, a `linkNotes` sentence, a project
  field or a string the v3 templates add (`src/site/voice.ts`). The v2 home sections keep
  their first person.

## Build contexts

The plugin reads Netlify's `CONTEXT`:

| Context | Unpublished projects | Indexing |
|---|---|---|
| `production` | dropped | home, projects, arenas, methods and any topic evidenced in 2+ projects indexed (and in the sitemap); single-project topics + `/graph` `noindex, follow` |
| `deploy-preview`, `branch-deploy` | dropped | `noindex, nofollow` site-wide (meta + `X-Robots-Tag`) |
| local | dropped (set `SITE_INCLUDE_UNPUBLISHED=1` to show them) | as production |

## Develop

```sh
npm install
npm run dev       # http://localhost:5173 — all routes served by the same templates
npm run build     # dist/
npm run preview
```

QA flags:

- `?reduced` forces the JS reduced-motion path (CSS follows the real media query).
- `?dark` forces the dark theme.
- `?weavecheck` runs the v3 weave (graph attached, nothing hovered) against a verbatim
  copy of the v2 weave (`src/modules/weave-v2-reference.ts`) through scripted pointer,
  scroll, mood, focus-rect, landing and theme inputs, comparing every draw buffer
  with `===` each frame. Result in the console, on `window.__weavecheck` and in a
  corner badge.

## Deploy

Netlify builds `npm run build` and publishes `dist/` (see `netlify.toml`).
`404.html` in the publish directory is picked up automatically.
