import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKER,
  accepted,
  align,
  alignAll,
  applySpans,
  locateRange,
  rangeSpans,
  censorAlso,
  closedWordsOf,
  joinSheetSeams,
  messageId,
  nameSpans,
  parseWords,
  percentRect,
  queryFromPhrase,
  queryFromWords,
  splitArticles,
  stemSpans,
  tokenize,
  wordsUnderBox,
} from '../src/pager.ts';
import { buildNicks, classifyNick, nickCore, nickKey, profileCandidates } from '../src/pagerNicks.ts';

const filler = (n: number) => Array.from({ length: n }, (_, i) => `● Привет, номер ${i}! Это довольно длинное сообщение, чтобы колонка вышла большой. Лена ${i}.`).join('\n\n');

test('a glued column with bullets is split into messages, continuation joins the previous one', () => {
  const pieces = splitArticles([
    { text: filler(12) },
    { text: `продолжение без маркера. Хвост.\n\n${filler(12)}` },
  ]);
  assert.equal(pieces.length, 24);
  assert.ok(pieces[11].text.endsWith('продолжение без маркера. Хвост.'));
  assert.ok(!pieces[0].text.startsWith('●'));
  assert.equal(pieces[12].article, 1);
});

test('numbered columns keep the printed number as seq', () => {
  const text = Array.from({ length: 8 }, (_, i) => `${84 + i}. Сообщение под номером ${84 + i}, достаточно длинное для склейки колонки. ПТ.`).join('\n\n') + '\n\nпродолжение восьмого.';
  const pieces = splitArticles([{ title: 'Комсомольск-на-Амуре', text: text + ' '.repeat(400) }]);
  assert.deepEqual(pieces.map(piece => piece.seq), [84, 85, 86, 87, 88, 89, 90, 91]);
  assert.equal(pieces[0].title, 'Комсомольск-на-Амуре');
  assert.ok(pieces[7].text.endsWith('продолжение восьмого.'));
});

test('editorial pieces with a title stay whole; short messages are untouched', () => {
  const editorial = { title: 'Девочка-тинейджер, позвони на пейджер!!!', text: filler(15) };
  assert.equal(splitArticles([editorial]).length, 1);
  const pieces = splitArticles([{ text: 'Маша, привет! Егор.' }, { title: '220.', text: 'Ещё одно. Лена.' }, { text: '  ' }]);
  assert.equal(pieces.length, 2);
  assert.equal(pieces[1].seq, 220);
  assert.equal(pieces[1].title, null);
});

test('a short column where every paragraph is numbered is still several messages', () => {
  const pieces = splitArticles([{ text: '15. Люблю Мариночку! Дима.\n\n16. Люблю! Люблю! Крутень.\n\n17. Троих? Моралист ПТ.' }]);
  assert.deepEqual(pieces.map(piece => piece.seq), [15, 16, 17]);
  assert.equal(splitArticles([{ title: 'ПРАВИЛА', text: '1. Не более 25 слов.\n\n2. Разборчиво.\n\n3. Без телефонов.' }]).length, 1);
});

test('an unnumbered piece after an unfinished numbered message is its tail, past the coupon form', () => {
  const pieces = splitArticles([
    { text: '43. Ура! Вероника.\n\n44. Тебе 17 лет. ПТ.\n\n45. Всех с НГ! Привет для' },
    { title: 'Сначала прочти правила на обороте!', text: 'не более 25 слов' },
    { text: 'Кисы в г. Иркутск!', byline: 'КиМ' },
    { text: '46. Хай!', byline: 'Тутта Ларсен' },
  ]);
  const tail = pieces.find(piece => piece.text.endsWith('Привет для Кисы в г. Иркутск!'));
  assert.ok(tail);
  assert.equal(tail.byline, 'КиМ');
  assert.ok(!pieces.some(piece => piece.text === 'Кисы в г. Иркутск!'));
  // A signed message is finished: the next unnumbered piece is a message of its own.
  assert.equal(splitArticles([{ text: '251. Девчонки, напишите! Смотри', byline: 'М-202.' }, { text: 'Ветер, перестань дуть!', byline: 'ТВОИ ДРУЗЬЯ.' }]).length, 2);
});

test('message ids are stable strings per issue, sheet and position', () => {
  assert.equal(messageId({ year: 2000, number: '22', serial: '0087' }, 9, 14), '2000-22-0087-p9-14');
});

test('a message torn between two sheets of one issue is joined, the word break undone', () => {
  const at = (serial: string, sheet: number, n: number, text: string, from: string | null = null) =>
    ({ id: `2002-32-${serial}-p${sheet}-${n}`, year: 2002, number: '32', serial, sheet, text, from, to: [] as string[], byline: null });
  const joined = joinSheetSeams([
    at('0201', 10, 64, '83. Чайф: «Не дай мне повод подойти слишком близ-'),
    at('0201', 23, 1, 'ко!» ПТ.', 'ПТ'),
    at('0201', 23, 2, 'Лучше поздно, чем никогда. ЛСД.', 'ЛСД'),
    at('0201', 23, 3, 'хвост внутри полосы — не стык.'),
    at('0202', 9, 1, 'другой номер со строчной.'),
  ]);
  assert.deepEqual(joined.map(message => message.id), ['2002-32-0201-p10-64', '2002-32-0201-p23-2', '2002-32-0201-p23-3', '2002-32-0202-p9-1']);
  assert.equal(joined[0].text, '83. Чайф: «Не дай мне повод подойти слишком близко!» ПТ.');
  assert.equal(joined[0].from, 'ПТ');
  // The word put together at the seam is reported for a second check: «Петро-» | «вой» is a surname.
  const seams: { text: string; word: boolean }[] = [];
  joinSheetSeams([at('0201', 10, 1, 'Привет Маше Петро-'), at('0201', 23, 1, 'вой! Лена.')], (_, seam) => seams.push(seam));
  joinSheetSeams([at('0201', 10, 1, 'Передай привет'), at('0201', 23, 1, 'всем. Лена.')], (_, seam) => seams.push(seam));
  assert.deepEqual(seams, [{ text: 'Петровой!', word: true }, { text: 'привет всем.', word: false }]);
  // The pieces are joined after censorship: a hold or a closure on either side carries over.
  const censored = joinSheetSeams([
    { ...at('0201', 10, 64, 'Позвони мне на █████, мой номер не забудь, а то я так и не'), redactions: [{ kind: 'find' }] },
    { ...at('0201', 23, 1, 'дождусь. ПТ.'), hold: true },
  ]);
  assert.equal(censored.length, 1);
  assert.equal(censored[0].hold, true);
  assert.equal(censored[0].redactions?.length, 1);
  // A finished message before the seam stays apart, whatever starts the next sheet.
  assert.equal(joinSheetSeams([at('0201', 10, 1, 'Конец. Лена.'), at('0201', 23, 1, 'и ещё.')]).length, 2);
});

const tsv = [
  'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
  '1\t1\t0\t0\t0\t0\t0\t0\t1000\t2000\t-1\t',
  ...[
    ['Пишите', 100, 100, 80],
    ['мне:', 190, 100, 50],
    ['ул.', 250, 100, 30],
    ['Пионерская,', 290, 100, 120],
    ['14-', 420, 100, 30],
    ['9.', 100, 130, 20],
    ['Таня.', 130, 130, 60],
  ].map(([text, left, top, width]) => `5\t1\t3\t1\t1\t1\t${left}\t${top}\t${width}\t25\t96\t${text}`),
].join('\n');

test('words under a box are recovered and located in the message text', () => {
  const page = parseWords(tsv);
  assert.equal(page.width, 1000);
  const box = percentRect(page, [24, 4.9, 46, 6.4]);
  const covered = new Set(wordsUnderBox(page, box));
  assert.deepEqual([...covered].map(i => page.words[i].raw), ['ул.', 'Пионерская,', '14-']);
  const query = queryFromWords(page.words, covered);
  // Перенос «14-» / «9.» склеен в одно слово, закрытое целиком.
  assert.deepEqual(query.filter(token => token.covered).map(token => token.norm), ['ул', 'пионерская', '14-9']);
  const text = 'Таня из СШ 5 ищет друзей! Пишите мне: ул. Пионерская, 14-9. Таня.';
  const tokens = tokenize(text);
  const found = align(query, tokens);
  assert.ok(accepted(found));
  const span = { start: tokens[found.first].start, end: tokens[found.last].end };
  assert.equal(text.slice(span.start, span.end), 'ул. Пионерская, 14-9');
});

test('find phrases match despite OCR differences, numbers only exactly', () => {
  const tokens = tokenize('Звоните 4-50-22! Ваша Ксю.');
  assert.ok(accepted(align(queryFromPhrase('4-50-22!'), tokens)));
  assert.ok(!accepted(align(queryFromPhrase('4-50-23'), tokens)));
  const words = tokenize('Пр. Ленина, 40, кв. 55 — мой адрес');
  const found = align(queryFromPhrase('Пр.Ленипа, 40, кв. 55'), words);
  assert.ok(accepted(found));
  assert.equal(found.first, 0);
});

test('find closes every occurrence, not only the best one', () => {
  const text = 'Звони 4-50-22, а лучше 4-50-22! Или пиши: 4-50-22.';
  const tokens = tokenize(text);
  const found = alignAll(queryFromPhrase('4-50-22'), tokens);
  assert.equal(found.length, 3);
  const spans = found.map(hit => ({ start: tokens[hit.first].start, end: tokens[hit.last].end }));
  assert.equal(applySpans(text, spans), `Звони ${MARKER}, а лучше ${MARKER}! Или пиши: ${MARKER}.`);
  assert.equal(alignAll(queryFromPhrase('4-50-23'), tokens).length, 0);
});

test('a range is closed from its first to its last line, across messages; a missing end is not a success', () => {
  const pieces = ['Привет всем! Маузер.', 'Сам вчера два короба съел, психотропный препарат. Тов. Маузер.', 'Пока! Лена.'];
  const tokens = pieces.map(tokenize);
  const range = locateRange(queryFromPhrase('Сам вчера'), queryFromPhrase('психотропный препарат.'), tokens);
  assert.ok(range);
  const spans = rangeSpans(range, tokens, pieces.map(piece => piece.length));
  assert.deepEqual([...spans.keys()], [1]);
  assert.equal(applySpans(pieces[1], [spans.get(1)!]), `${MARKER}. Тов. Маузер.`);
  // Конец в следующем сообщении: первое закрыто до конца, второе — с начала.
  const across = locateRange(queryFromPhrase('два короба'), queryFromPhrase('Пока'), tokens);
  const acrossSpans = rangeSpans(across!, tokens, pieces.map(piece => piece.length));
  assert.deepEqual([...acrossSpans.keys()], [1, 2]);
  assert.equal(acrossSpans.get(1)!.end, pieces[1].length);
  assert.equal(acrossSpans.get(2)!.start, 0);
  assert.equal(locateRange(queryFromPhrase('Сам вчера'), queryFromPhrase('ведро глюквы'), tokens), null);
});

test('signature words close by fuzzy match, not only exact', () => {
  const closed = new Set(['нерусь']);
  assert.equal(censorAlso('Hерусь', closed), MARKER);
  assert.equal(censorAlso('Ваша Нерусь из 9А', closed), `Ваша ${MARKER} из 9А`);
  assert.equal(censorAlso('Таня', closed, [{ start: 0, end: 4 }]), MARKER);
});

test('redaction spans are merged and replaced by one marker', () => {
  const text = 'Я живу на ул. Мира, 10. Пиши!';
  const out = applySpans(text, [{ start: 10, end: 13 }, { start: 14, end: 18 }, { start: 20, end: 22 }]);
  assert.equal(out, `Я живу на ${MARKER}. Пиши!`);
});

test('the name rule closes the surname with first name and initials', () => {
  const text = 'Выбрали В. В. Путина, а Владимир Путин молчит; путина лосося идёт.';
  const out = applySpans(text, nameSpans(text, 'Путин'));
  assert.equal(out, `Выбрали ${MARKER}, а ${MARKER} молчит; путина лосося идёт.`);
});

test('scanner stems close whole words; closed words are closed in signatures too', () => {
  const text = 'Привет всем трансвеститам! Нерусь.';
  const at = text.indexOf('Нерусь');
  const spans = [...stemSpans(text, 'трансвестит'), { start: at, end: at + 'Нерусь'.length }];
  // Между закрытыми словами одни знаки — один маркер.
  assert.equal(applySpans(text, spans), `Привет всем ${MARKER}.`);
  const closed = closedWordsOf(text, spans);
  assert.equal(censorAlso('Нерусь', closed), MARKER);
  assert.equal(censorAlso('Лена', closed), 'Лена');
});

test('nick classes: first names, generic words, real names, editorial and creative nicks', () => {
  for (const name of ['Лена', 'Катя', 'Иринка', 'Ленчик', 'Юля Н', 'Танюха', 'Vitaly']) assert.equal(classifyNick(name), 'firstName', name);
  for (const name of ['Я', 'Мы', 'Незнакомка', 'Твоя Лолита', 'Твой Медвежонок', 'Девушка с характером', 'Те, кого вы не знаете']) assert.equal(classifyNick(name), 'generic', name);
  for (const name of ['ПИЛОТЫ', 'Редакция']) assert.equal(classifyNick(name), 'editorial', name);
  for (const name of ['ТТ', 'ПТ']) assert.equal(classifyNick(name), 'unique', `${name} wrote under a nick`);
  assert.equal(classifyNick('Настя Никонова'), 'realName');
  assert.equal(classifyNick('Лена, Марина и Лена'), 'group');
  for (const name of ['BAD', 'П@нд@', 'Lexx', 'WerWolf', 'Маузер', 'Безобидная Маньячка', 'Lee-der, г. Амурск', 'Чернокнижник']) assert.equal(classifyNick(name), 'unique', name);
});

test('nicks are merged only by explicit aliases; Bad Girl is someone else', () => {
  const rules = { aliases: { 'Умиротворенный BAD': 'BAD' } };
  assert.notEqual(nickKey('Умиротворенный BAD'), nickKey('BAD'));
  assert.equal(nickKey('Умиротворенный BAD', rules), nickKey('BAD'));
  assert.equal(nickKey('ICEPAC'), nickKey('Icepac'));
  assert.notEqual(nickKey('Bad Girl', rules), nickKey('BAD'));
  const nicks = buildNicks([
    { id: 'a', date: '2000-05-31', from: 'Умиротворенный BAD' },
    { id: 'b', date: '2000-06-14', from: 'BAD.' },
    { id: 'c', date: '2000-06-14', from: 'Bad Girl' },
  ], rules);
  const bad = nicks.find(nick => nick.key === nickKey('BAD'));
  assert.equal(bad?.name, 'BAD');
  assert.equal(bad?.messages, 2);
  assert.equal(bad?.first, '2000-05-31');
  assert.equal(bad?.unique, true);
});

test('similar nicks become profile candidates, not merges; distinct people are left out', () => {
  const messages = ['ICE', 'ICEPAC', 'Ice Pac', 'Icepac', 'Kurt', 'Kurtочк@', 'Растроганный ПТ', 'ПТ'].map((from, i) => ({ id: String(i), date: '2000-01-01', from }));
  const nicks = buildNicks(messages);
  assert.equal(nicks.length, 7);
  const rules = { distinct: [['Kurt', 'Kurtочк@']] };
  const candidates = profileCandidates(nicks, rules);
  const ice = candidates.find(candidate => candidate.names.includes('ICE'));
  assert.deepEqual(new Set(ice?.names.map(name => name.toLowerCase())), new Set(['ice', 'icepac', 'ice pac']));
  assert.ok(!candidates.some(candidate => candidate.names.includes('Kurt')));
  assert.ok(profileCandidates(nicks).some(candidate => candidate.names.includes('Kurt')));
  assert.ok(candidates.some(candidate => candidate.names.includes('Растроганный ПТ') && candidate.names.includes('ПТ')));
  const separate = profileCandidates(nicks, { distinct: [['ПТ', 'Растроганный ПТ']] });
  assert.ok(!separate.some(candidate => candidate.names.includes('Растроганный ПТ')), 'a «different people» answer also stops the adjective hint');
});

test('a closing formula before the nick is not the nick («С уважением О\'К» is O\'K)', () => {
  assert.equal(nickCore("С уважением О'К"), "О'К");
  assert.equal(nickCore("С уважением, O'K."), "O'K");
  assert.equal(nickCore('С любовью, Kurtочк@'), 'Kurtочк@');
  assert.equal(nickKey("С уважением О'К"), nickKey("O'K"));
  assert.equal(nickCore('С уважением'), 'С уважением');
});

test('a signature shared by several readers gets no profile', () => {
  const nicks = buildNicks([
    { id: 'a', date: '2000-03-01', from: 'Киса' },
    { id: 'b', date: '2000-05-01', from: 'Киса (8А СШ 18)' },
    { id: 'c', date: '2000-05-01', from: 'Спорти' },
  ], { shared: ['Киса'] });
  const kisa = nicks.find(nick => nick.name === 'Киса');
  assert.equal(kisa?.class, 'shared');
  assert.equal(kisa?.unique, false);
  assert.deepEqual(kisa?.ids, ['a', 'b']);
  assert.equal(nicks.find(nick => nick.name === 'Спорти')?.unique, true);
});

test('a joint signature counts for each of its authors and makes no nick of its own', () => {
  const rules = { joint: { 'ICEPAC&Liga-X': ['ICEPAC', 'Liga-X'] } };
  const nicks = buildNicks([
    { id: 'a', date: '2000-02-16', from: 'ICEPAC' },
    { id: 'b', date: '2000-02-23', from: 'ICEPAC&Liga-X' },
    { id: 'c', date: '2000-03-22', from: 'Liga-X' },
  ], rules);
  const byName = new Map(nicks.map(nick => [nick.name, nick]));
  assert.deepEqual(byName.get('ICEPAC')?.ids, ['a', 'b']);
  assert.deepEqual(byName.get('Liga-X')?.ids, ['b', 'c']);
  assert.equal(byName.has('ICEPAC&Liga-X'), false);
  assert.ok(byName.get('ICEPAC')?.spellings.includes('ICEPAC&Liga-X'));
});

test('a DJ name is a nick; a lone DJ and a joint signature are not', () => {
  for (const name of ['DJ VIT', 'Dj L', 'DJ Лера']) assert.equal(classifyNick(name), 'unique', name);
  assert.equal(classifyNick('Dj'), 'generic');
  assert.notEqual(classifyNick('DJ Poison & Cr@zy'), 'unique');
});

test('each paragraph under a section heading is a message; a P.S. stays with its message', () => {
  const pieces = splitArticles([
    { rubric: 'PAGER • ПЕЙДЖЕР', title: 'Ищем', text: 'Нужны музыканты. Обращаться по телефону.\n\nДарья! Ваша статья великолепна! Bloodgirl' },
    { rubric: 'PAGER • ПЕЙДЖЕР', title: 'Сообщаем', text: 'А я всё равно умнее. Труп.\n\nP.S. Винни, с Днём Рождения.\n\nЯ канула в бездну. Труп' },
  ]);
  assert.deepEqual(pieces.map((piece) => [piece.title, piece.text.slice(0, 12)]), [
    [null, 'Нужны музыка'], [null, 'Дарья! Ваша '], [null, 'А я всё равн'], [null, 'Я канула в б'],
  ]);
  assert.match(pieces[2].text, /P\.S\. Винни/);
});

test('numbered messages under a section heading keep their numbers', () => {
  const pieces = splitArticles([{ title: 'ИЩУ', text: '1. Эй, люди! Ждём.\n\n2. Рома, приходи. Мила\n\n3. Всем привет. Порше.' }]);
  assert.deepEqual(pieces.map((piece) => piece.seq), [1, 2, 3]);
});
