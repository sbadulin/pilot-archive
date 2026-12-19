// Размечает графику выпуска по сканам: graphics/<номер>.json и вырезки graphics/crops/ в кэше
// (не в репозитории). Дальше — scripts/graphics-artists.json и npm run graphics:site.
//
//   node scripts/graphics-mark.mjs [--cache <dir>] 1999-01-0022 1999-02-0023 …
//
// Один короткий вызов claude на полосу; ответ хранится в <номер>/graphics-NN.json, готовые полосы
// заново не читаются. Модель отдаёт рамки в тысячных долях полосы: картинку она видит уменьшенной.
// Подпись художника она лишь предлагает — чей рисунок, решают по вырезке. Готовый graphics/<номер>.json
// не перезаписывается: в нём могут быть ручные правки.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { claudeArgs, claudeOptions } from './claude-cli.mjs';

const run = promisify(execFile);
const KINDS = ['drawing', 'cartoon', 'comic', 'vignette', 'logo', 'photo', 'chart', 'ad', 'other'];
const args = process.argv.slice(2);
const at = args.indexOf('--cache');
const cacheRoot = at >= 0 ? args.splice(at, 2)[1] : join(process.env.PILOT_ARCHIVE_ROOT ?? join(homedir(), 'Downloads/Reading'), 'pilot-archive-fulltext-cache');
if (!args.length || args.some((id) => !/^\d{4}-\d{2}-\d{4}$/.test(id))) throw new Error('Usage: node scripts/graphics-mark.mjs [--cache <dir>] <issue id>…');

const prompt = (file) => `Прочитай картинку ${file} — это полоса молодёжной газеты. Перечисли всю графику на ней: рисунки, карикатуры, комиксы, виньетки, рисованные заставки рубрик, логотипы, фотографии, схемы. Линейки, плашки, рамки и заголовки обычным шрифтом не нужны.
Ответь только JSON-массивом без пояснений: [{"box":[x0,y0,x1,y1],"kind":"…","what":"…","signature":"…"}]
box — рамка в тысячных долях ширины (x) и высоты (y) картинки, целиком вместе с подписью художника, но без соседнего текста.
kind — одно из: ${KINDS.join(', ')}.
what — что изображено, по-русски, до 12 слов; без оценок и без слов из чёрных плашек.
signature — подпись или знак художника на самом рисунке либо печатное «Рис. …» рядом, буква в букву; если её нет или не прочесть, null. Не угадывай.
Если графики нет, ответь [].`;

const valid = (item) => Array.isArray(item?.box) && item.box.length === 4 && item.box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)
  && item.box[0] < item.box[2] && item.box[1] < item.box[3] && KINDS.includes(item.kind) && typeof item.what === 'string';

async function mark(issue, name) {
  const out = join(cacheRoot, issue, name.replace('page-', 'graphics-').replace('.jpg', '.json'));
  if (existsSync(out)) return 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const { stdout } = await run('claude', claudeArgs(prompt(join(cacheRoot, issue, name)), { read: true, effort: 'low' }),
        claudeOptions({ maxBuffer: 16 * 1024 * 1024, timeout: 5 * 60 * 1000 }));
      const reply = JSON.parse(stdout);
      if (reply.is_error) throw new Error(String(reply.result).slice(0, 200));
      const items = JSON.parse(reply.result.slice(reply.result.indexOf('['), reply.result.lastIndexOf(']') + 1));
      const bad = items.filter((item) => !valid(item));
      if (bad.length) throw new Error(`bad items: ${JSON.stringify(bad).slice(0, 200)}`);
      writeFileSync(out, JSON.stringify({ items, usage: reply.usage, costUsd: reply.total_cost_usd }, null, 2));
      console.log(`${issue} ${name}: ${items.length}`);
      return reply.total_cost_usd ?? 0;
    } catch (error) {
      if (attempt === 2) throw new Error(`${issue} ${name}: ${error.message.slice(-300)}`);
    }
  }
}

const jobs = args.flatMap((issue) => readdirSync(join(cacheRoot, issue)).filter((name) => /^page-\d+\.jpg$/.test(name)).sort().map((name) => [issue, name]));
let cost = 0;
const failed = new Set();
const queue = [...jobs];
await Promise.all([1, 2].map(async () => {
  for (let job; (job = queue.shift()); ) {
    try { cost += await mark(...job); } catch (error) { failed.add(job[0]); console.error(error.message); }
  }
}));

const crops = join(cacheRoot, 'graphics', 'crops');
mkdirSync(crops, { recursive: true });
for (const issue of args) {
  const list = join(cacheRoot, 'graphics', `${issue}.json`);
  if (failed.has(issue) || existsSync(list)) { console.log(`${issue}: ${failed.has(issue) ? 'has failed sheets, run again' : 'already marked'}`); continue; }
  const graphics = [];
  for (const [, name] of jobs.filter(([id]) => id === issue)) {
    const page = join(cacheRoot, issue, name);
    const sheet = Number(name.slice(5, 7));
    const [width, height] = execFileSync('magick', ['identify', '-format', '%w %h', page], { encoding: 'utf8' }).trim().split(' ').map(Number);
    const { items } = JSON.parse(readFileSync(join(cacheRoot, issue, `graphics-${name.slice(5, 7)}.json`), 'utf8'));
    items.forEach(({ box: [x0, y0, x1, y1], kind, what, signature }, index) => {
      const box = [x0 * width, y0 * height, x1 * width, y1 * height].map((n) => Math.round(n / 1000));
      const crop = `crops/${issue}-s${name.slice(5, 7)}-${index + 1}.jpg`;
      execFileSync('magick', [page, '-crop', `${box[2] - box[0]}x${box[3] - box[1]}+${box[0]}+${box[1]}`, '+repage', '-quality', '88', join(cacheRoot, 'graphics', crop)]);
      graphics.push({ sheet, box, kind, what, signature: signature || null, veselov: 'no', crop });
    });
  }
  writeFileSync(list, JSON.stringify(graphics, null, 1));
  console.log(`${issue}: ${graphics.length} graphics`);
}
console.log(`Cost: $${cost.toFixed(2)}`);
if (failed.size) process.exit(1);
