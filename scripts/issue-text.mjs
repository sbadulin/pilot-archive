// Текст выпуска одним файлом для чтения глазами (агентом-цензором или человеком): по полосам,
// материалы с заголовком, подписью и рамкой, без служебных полей распознавания.
//
//   node scripts/issue-text.mjs ГГГГ-НН-СССС > issue.md
//
// Агент, который читал 24 файла sheet-NN.json по одному, делал на это 24 шага, и на каждом
// заново читался весь его контекст. Один файл читается в два-три шага.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [id] = process.argv.slice(2);
if (!id) throw new Error('Usage: issue-text.mjs ГГГГ-НН-СССС');
const dir = join(process.env.PILOT_ARCHIVE_ROOT ?? join(homedir(), 'Downloads/Reading'), 'pilot-archive-fulltext-cache', id);
const out = [`# ${id}: текст по полосам (лист PDF; рамки в процентах полосы)`];
for (const file of readdirSync(dir).filter((name) => /^sheet-\d+\.json$/.test(name)).sort()) {
  const { sheet, result } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  out.push(`\n## Лист ${sheet} · ${result?.pageType ?? '?'}`);
  for (const article of result?.articles ?? []) {
    const box = article.box ? ` [${article.box.map((value) => Math.round(value)).join(', ')}]` : '';
    out.push(`\n### ${article.title ?? '(без заголовка)'}${article.byline ? ` — ${article.byline}` : ''}${box}\n${(article.text ?? '').trim()}`);
  }
}
console.log(out.join('\n'));
