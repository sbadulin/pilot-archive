// Прецеденты цензуры одним коротким списком: решения с причинами из redactions.json всех
// выпусков кэша, без служебных полей, координат и повторов.
//
//   node scripts/redaction-precedents.mjs [--except ГГГГ-НН-СССС] > precedents.md
//
// Агенты, которые проверяют новый выпуск, раньше читали два-три redactions.json целиком
// (около 50 тыс. токенов) и держали их в контексте весь разбор. Здесь только закрытия и ручные
// «оставить» из всех выпусков, с короткой причиной: оставленные находки сканера и примеры общего
// правила по фамилии не нужны.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const except = args.includes('--except') ? args[args.indexOf('--except') + 1] : '';
const cacheRoot = join(process.env.PILOT_ARCHIVE_ROOT ?? join(homedir(), 'Downloads/Reading'), 'pilot-archive-fulltext-cache');
const clip = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

// Что закрывает решение, словами: фраза, абзац, область, рамка, фамилия, слово сканера.
function target(item) {
  if (item.name) return `фамилия «${item.name}»`;
  if (item.find) return `«${clip(item.find, 40)}»`;
  if (item.from) return `«${clip(item.from, 30)} … ${clip(item.to ?? '', 30)}»`;
  if (item.region) return item.fill ? 'область целиком' : item.hug ? 'область по краю текста' : 'область построчно';
  if (item.box) return 'рамка';
  return item.word ? `слово «${item.word}»` : 'фрагмент';
}

const lines = [];
const seen = new Set();
for (const id of readdirSync(cacheRoot).filter((name) => /^\d{4}-\d{2,3}-\d{4,5}$/.test(name)).sort()) {
  const file = join(cacheRoot, id, 'redactions.json');
  if (id === except || !existsSync(file)) continue;
  for (const item of JSON.parse(readFileSync(file, 'utf8')).items ?? []) {
    if (!item.reason || (!item.approved && !item.keep)) continue;
    // Оставленные находки сканера — это словарь, а не прецедент: из них нужны только ручные.
    if (item.keep && item.source === 'scanner') continue;
    // Фамилию Путина закрывает общее правило, примеры не нужны.
    if (/общее правило|по общему правилу/i.test(item.reason)) continue;
    // Оставленные находки сканера с одной и той же причиной повторяются из выпуска в выпуск.
    const key = `${item.approved ? '+' : '-'}${item.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const where = item.sheet ? ` л.${item.sheet}` : '';
    lines.push(`- ${id}${where} ${item.approved ? 'ЗАКРЫТО' : 'оставлено'} ${target(item)}: ${clip(item.reason.replace(/\s+/g, ' '), 150)}`);
  }
}
console.log(`# Прецеденты цензуры (${lines.length})\n\nЗАКРЫТО — approved, оставлено — keep. Полный формат решений: docs/REDACTION.md.\n\n${lines.join('\n')}`);
