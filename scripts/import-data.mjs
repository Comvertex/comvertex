#!/usr/bin/env node
/* Manual, local step — never part of the Netlify build (the hand-off
   bundle is gitignored and absent there).

   Reads the design hand-off's graph-data.json, strips every
   `internalNote` (working commentary that must never ship), drops the
   bundle's own meta block, and writes the committed data file the
   build reads: src/data/graph-data.json.

   `publish` flags are kept: the build applies the filter per context,
   so pulling a project stays a one-line data change.

   Usage:  npm run import-data [-- path/to/graph-data.json] */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(process.argv[2] ?? resolve(root, 'design_handoff_comvertex_v3/graph-data.json'));
const out = resolve(root, 'src/data/graph-data.json');

const raw = JSON.parse(readFileSync(src, 'utf8'));

const PRIVATE_KEYS = new Set(['internalNote']);
let stripped = 0;
const clean = (v) => {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (PRIVATE_KEYS.has(k)) {
        stripped++;
        continue;
      }
      o[k] = clean(val);
    }
    return o;
  }
  return v;
};

const facets = clean(raw.facets);
const projects = clean(raw.projects);

// sanity: every link resolves, every method has a real arena
const ids = new Set(facets.map((f) => f.id));
const errors = [];
for (const f of facets) {
  if (f.type === 'method' && !ids.has(f.arena)) errors.push(`method ${f.id} → unknown arena ${f.arena}`);
}
for (const p of projects) {
  for (const l of p.links) if (!ids.has(l)) errors.push(`${p.slug} → unknown facet ${l}`);
  if (typeof p.publish !== 'boolean') errors.push(`${p.slug} has no boolean publish flag`);
}
if (errors.length) {
  console.error('import-data: data errors\n  ' + errors.join('\n  '));
  process.exit(1);
}

const data = {
  imported: new Date().toISOString().slice(0, 10),
  types: raw.types,
  facets,
  projects,
};

const json = JSON.stringify(data, null, 2) + '\n';
if (/internalNote/i.test(json)) {
  console.error('import-data: a private note survived the strip — refusing to write');
  process.exit(1);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, json);
console.log(
  `import-data: ${projects.length} projects (${projects.filter((p) => p.publish).length} published), ` +
    `${facets.length} facets, ${stripped} private notes stripped → src/data/graph-data.json`,
);
