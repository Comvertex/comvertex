/* Voice — Matteo's rule for topic and project copy (hand-off rev 4):
   no personal pronouns. No I, my, me, mine, we or our, as whole words.
   Covers every facet description, every linkNotes sentence, every
   project field and every string the v3 templates add. The v2 home
   sections (hero, Services, About, mechanism, Contact, footer) keep
   their first person and are not checked.

   The build fails when a pronoun appears in covered copy (see
   build/site-plugin.ts). User-facing strings that live in client code
   are declared here so the same check covers them. */

/** `I` is case-sensitive (lowercase "i" is never a word in copy; "AI",
    "I/O" and "i.e." are not pronouns); the others match any case */
const RE_I = /\bI\b(?![/.])/;
const RE_REST = /\b(?:my|me|mine|we|our)\b/i;

export interface PronounHit {
  word: string;
  context: string;
}

/** the first pronoun in a text, with a little context, or null */
export function findPronoun(text: string): PronounHit | null {
  for (const re of [RE_I, RE_REST]) {
    const m = re.exec(text);
    if (m) {
      const at = m.index;
      const context = text.slice(Math.max(0, at - 40), at + m[0].length + 40).replace(/\s+/g, ' ');
      return { word: m[0], context: (at > 40 ? '…' : '') + context + '…' };
    }
  }
  return null;
}

/** visible text of a markup fragment, plus the attribute values a
    reader hears (aria-label, placeholder, title, alt) */
export function textOfHTML(html: string): string {
  const attrs: string[] = [];
  html.replace(/\s(?:aria-label|placeholder|title|alt)="([^"]*)"/g, (_, v: string) => {
    attrs.push(v);
    return '';
  });
  const text = html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return [text, ...attrs]
    .join(' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}

/** user-facing strings rendered by client code (search overlay) */
export const UI = {
  searchPlaceholder: 'Has it been done? Try SEO, migration, agents',
  searchEmpty: 'Nothing on that yet.',
  searchAsk: 'Ask directly →',
} as const;
