// Printed pages that the scan of an issue lacks, by issue key (year-number-serial, as in the cache,
// the pager and the graphics catalogue). The reader, the pager, the graphics catalogue and the
// bylines number pages with printedPages (readerLayout.ts), which skips these, so a link to page 15
// still opens page 15. The site names the gap on the issue card and in the reader.
//
// Kept here and not in the manifest: approving another issue rewrites the manifest, this table stays.
const MISSING_PAGES: Record<string, number[]> = {
  // The only known copy came without sheets 11–14 (the file was named «!нет 11-14 стр.»).
  '2006-10-0257': [11, 12, 13, 14],
};

export const missingPages = (issue: string): number[] => MISSING_PAGES[issue] ?? [];

// The key of a manifest issue: number and serial are already padded there («09», «0256»).
export const issueKey = (issue: { year: number; number: string; serial: string }) => `${issue.year}-${issue.number}-${issue.serial}`;

// «11–14», «3, 7–8»: runs of pages joined with an en dash.
export function missingLabel(pages: number[]) {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const page of sorted) {
    const last = runs.at(-1);
    if (last && page === last[1] + 1) last[1] = page;
    else runs.push([page, page]);
  }
  return runs.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
}
