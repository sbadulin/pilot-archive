// Sheets shown side by side in the spreads view. Two sheets pair only when their printed pages
// face each other: a sheet after pages missing from the scan starts a new spread.
export function groupSpreads(count: number, largePages: number[] = [], missing: number[] = []): number[][] {
  if (count < 1) return [];
  const large = new Set(largePages);
  const numbering = printedPages(count, largePages, missing);
  const groups: number[][] = [[1]];
  for (let page = 2; page <= count;) {
    const apart = numbering.gapBefore(page + 1).length > 0;
    if (page === count || large.has(page) || page + 1 === count || large.has(page + 1) || apart) groups.push([page++]);
    else { groups.push([page, page + 1]); page += 2; }
  }
  return groups;
}

// A large sheet is a scanned two-page spread, so it carries two printed page numbers. A large first
// sheet is the outer side of the folded issue: the front page and the last one, not pages 1–2.
// missing: printed pages the scan lacks (missingPages.ts); numbering jumps over them.
export function printedPages(count: number, largePages: number[] = [], missing: number[] = []) {
  const large = new Set(largePages);
  const gap = new Set(missing);
  const starts: number[] = [];
  const outer = count > 1 && large.has(1);
  const width = (sheet: number) => (large.has(sheet) && !(outer && sheet === 1) ? 2 : 1);
  let next = 1;
  for (let sheet = 1; sheet <= count; sheet++) {
    while (gap.has(next)) next++;
    starts.push(next);
    next += width(sheet);
  }
  const first = (sheet: number) => starts[sheet - 1] ?? sheet;
  // Pages lost after the last sheet still belong to the issue.
  const total = Math.max(outer ? next : next - 1, ...missing);
  return {
    total,
    first,
    label: (sheet: number) => (outer && sheet === 1 ? `1, ${total}` : width(sheet) === 2 ? `${first(sheet)}–${first(sheet) + 1}` : `${first(sheet)}`),
    // The missing pages just before this sheet, for a mark between it and the previous one.
    gapBefore: (sheet: number) => {
      if (sheet < 2 || sheet > count) return [];
      const previous = starts[sheet - 2] + width(sheet - 1);
      return Array.from({ length: starts[sheet - 1] - previous }, (_, index) => previous + index);
    },
    sheetFor: (page: number) => {
      if (outer && page === total) return 1;
      let sheet = 1;
      while (sheet < count && starts[sheet] <= page) sheet++;
      return sheet;
    },
  };
}
