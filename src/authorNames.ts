// Author names found in bylines, shared by the recognition script and the site search.

// Latin letters that look like Cyrillic ones; scans and models mix them freely («K.O.T.T.»).
// The key folds case first, so a letter maps the same way in «DJ VIT» and «DJ Vit»: b, h and t
// stand for their capitals В, Н and Т, though in lower case they do not look like в, н, т.
const LOOKALIKES: Record<string, string> = {
  a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', '@': 'а',
};

// Search key: one key for every spelling a reader would consider the same name.
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[abcehkmoptxy@]/g, (ch) => LOOKALIKES[ch])
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Variant key: one search suggestion per spelling. Case, ё and a trailing dot do not make
// a new variant; a nick's own spelling («Svetk@», Latin letters) does.
export function variantKey(name: string): string {
  return name.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
}

// Curator corrections for names the model misread: { wrong spelling: right spelling }.
export function applyNameFix(name: string, fixes: Record<string, string>): string {
  const key = variantKey(name);
  for (const [wrong, right] of Object.entries(fixes)) if (variantKey(wrong) === key) return right;
  return name;
}

// Exactly one letter replaced, added or dropped.
export const oneSubstitutionOrGap = (a: string, b: string) => {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) === 1;
};

// Same words except one word of 5+ letters that is one letter off: a misreading
// («Васиуалий» / «Васисуалий») or a spelling variant of one name. Search shows them as one.
export function similarNames(a: string, b: string): boolean {
  const x = normalizeName(a).split(' ');
  const y = normalizeName(b).split(' ');
  if (x.length !== y.length) return false;
  const differing = x.flatMap((w, i) => (w === y[i] ? [] : [[w, y[i]]]));
  if (differing.length !== 1) return false;
  const [p, q] = differing[0];
  return Math.min(p.length, q.length) >= 5 && oneSubstitutionOrGap(p, q);
}

// Stable id from where a name was found: re-importing a sheet keeps curator edits and adds no duplicates.
export async function creditId(c: { year: number; number: string; serial: string; sheet: number; title: string | null; byline: string; name: string }) {
  const bytes = new TextEncoder().encode([c.year, c.number, c.serial, c.sheet, c.title ?? '', c.byline, c.name].join('\u0000'));
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type CreditKind = 'article' | 'letter' | 'pager' | 'photo' | 'drawing' | 'other';

export type SheetArticle = { title?: string | null; byline?: string | null; authors?: string[]; kind?: string };
export type SheetResult = { articles?: SheetArticle[]; credits?: { kind?: string; name?: string | null }[] };

export type SheetContext = { year: number; number: string; serial: string; sheet: number; printedPage: number; source: string };

export type Credit = SheetContext & { kind: CreditKind; title: string | null; byline: string; name: string; nameKey: string };

const articleKind = (kind?: string): CreditKind => (kind === 'letter' || kind === 'pager' || kind === 'other' ? kind : 'article');

// One credit per distinct author name in each signed material on a sheet.
export function creditsFromSheet(result: SheetResult, context: SheetContext, fixes: Record<string, string> = {}): Credit[] {
  const credits: Credit[] = [];
  const add = (kind: CreditKind, title: string | null, byline: string, names: string[]) => {
    const seen = new Set<string>();
    for (const raw of names) {
      const name = applyNameFix(raw.trim(), fixes);
      const nameKey = normalizeName(name);
      if (!nameKey || seen.has(nameKey)) continue;
      seen.add(nameKey);
      credits.push({ ...context, kind, title, byline, name, nameKey });
    }
  };
  for (const article of result.articles ?? []) {
    // Bylines come back with the scan's line breaks («Князь Тишины\n& Punisher»).
    const byline = article.byline?.replace(/\s+/g, ' ').trim();
    if (!byline) continue;
    add(articleKind(article.kind), article.title?.trim() || null, byline, article.authors?.length ? article.authors : [byline]);
  }
  for (const credit of result.credits ?? []) {
    const name = credit.name?.trim();
    if (!name) continue;
    add(credit.kind === 'drawing' ? 'drawing' : 'photo', null, name, [name]);
  }
  return credits;
}
