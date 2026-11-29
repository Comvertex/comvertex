/* The site's content model — pure data, no DOM. Used at build time by
   the prerender plugin (pages, sitemap, search index, graph data).
   The client never imports this with the raw data: it receives only
   the anonymised graph.json / search-index.json the build writes. */

export type FacetType = 'arena' | 'method' | 'skill' | 'stack' | 'challenge' | 'industry';

export interface Facet {
  id: string;
  type: FacetType;
  label: string;
  description?: string;
  arena?: string;
  aliases?: string[];
}

export interface Project {
  slug: string;
  publish: boolean;
  sectorTag: string;
  name: string;
  status: string;
  role: string;
  rowSummary: string;
  lede: string;
  aiSentence?: string;
  facts: { value: string; label: string }[];
  bottleneck: string;
  priorities: string[];
  removal: string[];
  result: string;
  links: string[];
  /** facet id → one sentence: what was done with that topic here. Public
      copy with no personal pronouns (see voice.ts), shown outside the
      project page, so never a name */
  linkNotes?: Record<string, string>;
}

export interface RawData {
  types: Record<FacetType, string>;
  facets: Facet[];
  projects: Project[];
}

export const TYPE_ORDER: FacetType[] = ['arena', 'method', 'skill', 'stack', 'challenge', 'industry'];

export const TYPE_LABEL: Record<FacetType, string> = {
  arena: 'Arena',
  method: 'Method',
  skill: 'Capability',
  stack: 'Tech stack',
  challenge: 'Challenge',
  industry: 'Industry',
};

export const TYPE_PLURAL: Record<FacetType, string> = {
  arena: 'Arenas',
  method: 'Methods',
  skill: 'Capabilities',
  stack: 'Tech stack',
  challenge: 'Challenges',
  industry: 'Industries',
};

export const TYPE_PATH: Record<FacetType, string> = {
  arena: 'arena',
  method: 'method',
  skill: 'capability',
  stack: 'stack',
  challenge: 'challenge',
  industry: 'industry',
};

/** node pages search engines always index. Any other topic page is
    indexed once MIN_INDEXED_PROJECTS projects evidence it (rev 4) and
    stays `noindex, follow` below that, as does /graph */
export const INDEXED_TYPES = new Set<FacetType>(['arena', 'method']);
export const MIN_INDEXED_PROJECTS = 2;

const AI_IDS = new Set(['ai-automation', 'ai-agent-systems', 'claude-agents']);

export interface Model {
  projects: Project[];
  facets: Facet[];
  facet: Map<string, Facet>;
  project: Map<string, Project>;
  /** facet id → published projects that evidence it, in data order */
  projectsOf: (id: string) => Project[];
  /** graph neighbours (project links + method→arena) of any node */
  neighbours: (id: string) => string[];
  methodsOf: (arenaId: string) => Facet[];
  isAI: (id: string) => boolean;
  hrefOf: (id: string) => string;
  edges: [string, string][];
}

export function buildModel(raw: RawData, opts: { includeUnpublished: boolean }): Model {
  const projects = raw.projects.filter((p) => opts.includeUnpublished || p.publish === true);

  const used = new Set<string>();
  projects.forEach((p) => p.links.forEach((l) => used.add(l)));
  // a facet survives only while some shipped project still evidences it
  let facets = raw.facets.filter((f) => used.has(f.id));
  // a method whose arena vanished would dangle — drop it too
  const ids = new Set(facets.map((f) => f.id));
  facets = facets.filter((f) => f.type !== 'method' || (f.arena && ids.has(f.arena)));
  const facetIds = new Set(facets.map((f) => f.id));
  // keep project link lists consistent with the surviving facets
  const cleanProjects = projects.map((p) => ({
    ...p,
    links: p.links.filter((l) => facetIds.has(l)),
    linkNotes: Object.fromEntries(
      Object.entries(p.linkNotes ?? {}).filter(([k]) => facetIds.has(k) && p.links.includes(k)),
    ),
  }));

  const facet = new Map(facets.map((f) => [f.id, f]));
  const project = new Map(cleanProjects.map((p) => [p.slug, p]));
  for (const slug of project.keys()) {
    if (facet.has(slug)) throw new Error(`id collision between project and facet: ${slug}`);
  }

  const by = new Map<string, Project[]>();
  cleanProjects.forEach((p) =>
    p.links.forEach((l) => {
      if (!by.has(l)) by.set(l, []);
      by.get(l)!.push(p);
    }),
  );

  const nb = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!nb.has(a)) nb.set(a, new Set());
    if (!nb.has(b)) nb.set(b, new Set());
    nb.get(a)!.add(b);
    nb.get(b)!.add(a);
  };
  const edges: [string, string][] = [];
  cleanProjects.forEach((p) =>
    p.links.forEach((l) => {
      edges.push([p.slug, l]);
      link(p.slug, l);
    }),
  );
  facets.forEach((f) => {
    if (f.type === 'method' && f.arena) {
      edges.push([f.id, f.arena]);
      link(f.id, f.arena);
    }
  });

  const hrefOf = (id: string): string => {
    if (project.has(id)) return `/work/${id}`;
    const f = facet.get(id);
    if (!f) throw new Error(`unknown node ${id}`);
    return `/${TYPE_PATH[f.type]}/${f.id}`;
  };

  return {
    projects: cleanProjects,
    facets,
    facet,
    project,
    projectsOf: (id) => by.get(id) ?? [],
    neighbours: (id) => [...(nb.get(id) ?? [])],
    methodsOf: (arenaId) => facets.filter((f) => f.type === 'method' && f.arena === arenaId),
    isAI: (id) => {
      if (AI_IDS.has(id)) return true;
      const f = facet.get(id);
      return !!f && f.type === 'method' && f.arena === 'ai-automation';
    },
    hrefOf,
    edges,
  };
}

/** Client graph payload — anonymous: projects carry sectorTag, never name */
export interface GraphNode {
  id: string;
  type: 'project' | FacetType;
  label: string;
  href: string;
}
export interface GraphPayload {
  nodes: GraphNode[];
  edges: [number, number][];
}

export function graphPayload(m: Model): GraphPayload {
  const nodes: GraphNode[] = m.projects.map((p) => ({
    id: p.slug,
    type: 'project',
    label: p.sectorTag,
    href: m.hrefOf(p.slug),
  }));
  // prototype order: projects, then arena, method, skill, challenge, industry, stack
  (['arena', 'method', 'skill', 'challenge', 'industry', 'stack'] as FacetType[]).forEach((t) =>
    m.facets
      .filter((f) => f.type === t)
      .forEach((f) => nodes.push({ id: f.id, type: t, label: f.label, href: m.hrefOf(f.id) })),
  );
  const idx = new Map(nodes.map((n, i) => [n.id, i]));
  return { nodes, edges: m.edges.map(([a, b]) => [idx.get(a)!, idx.get(b)!]) };
}

/** Search payload — built from the filtered model. Never includes
    `name` (anonymity outside project pages) or slugs as search text. */
export interface SearchTopic {
  id: string;
  type: FacetType;
  label: string;
  aliases: string[];
  description: string;
  n: number;
  href: string;
}
export interface SearchProject {
  id: string;
  tag: string;
  href: string;
  lines: string[];
}
export interface SearchPayload {
  topics: SearchTopic[];
  projects: SearchProject[];
}

export function searchPayload(m: Model): SearchPayload {
  return {
    topics: m.facets.map((f) => ({
      id: f.id,
      type: f.type,
      label: f.label,
      aliases: f.aliases ?? [],
      description: f.description ?? '',
      n: m.projectsOf(f.id).length,
      href: m.hrefOf(f.id),
    })),
    projects: m.projects.map((p) => ({
      id: p.slug,
      tag: p.sectorTag,
      href: m.hrefOf(p.slug),
      lines: [
        p.sectorTag,
        p.rowSummary,
        p.lede,
        p.aiSentence ?? '',
        p.bottleneck,
        ...p.priorities,
        ...p.removal,
        p.result,
        ...p.facts.map((f) => f.label),
        ...Object.values(p.linkNotes ?? {}),
      ].filter(Boolean),
    })),
  };
}
