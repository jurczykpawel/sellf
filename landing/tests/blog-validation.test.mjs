import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blogProblems, comparisonGroups, offerAnchors, rules, topics, listOrder } from '../blog-validation.mjs';
import { newPost } from '../scripts/new-post.mjs';
import { make, filler, text } from './post-fixture.mjs';

function problems(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-test-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), content);
    }
    return blogProblems(dir).join('\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const pair = (pl, en) => ({ 'wpis.md': make('pl', pl), 'en/wpis.md': make('en', en) });

test('a complete pair passes', () => assert.equal(problems(pair()), ''));
test('the real blog passes', () => assert.deepEqual(blogProblems(fileURLToPath(new URL('../src/content/blog/', import.meta.url))), []));
test('a ready post in one language stops the build', () => assert.match(problems({ 'wpis.md': make('pl') }), /gotowy w pl, a w en brakuje pliku/));
test('a draft translation holds the ready original back', () => assert.match(problems(pair({}, { head: { draft: true } })), /gotowy w pl, a w en ma draft: true/));
const draft = { head: { draft: true } };
test('a pair of drafts passes', () => assert.equal(problems(pair(draft, draft)), ''));
test('a draft meets the same rules', () => assert.match(problems(pair({ head: { draft: true, title: 'x' } }, draft)), /blog\/wpis\.md: tytuł z dopiskiem/));
test('a draft without its other language is refused', () => assert.match(problems({ 'wpis.md': make('pl', draft) }), /blog\/en\/wpis\.md: .*brakuje pliku/));

const answer = (words) => `maile przed premierą zbierzesz np. 5.12 za 49,99 zł w wersji 2026.12.5. ${filler('Slowo', words - 12)}.`;
test('a first paragraph of 60 words passes', () => assert.equal(problems(pair({ lead: answer(60) })), ''));
for (const [name, lead, expected] of [
  ['61 words', answer(61), /pierwszy akapit ma 61 słów, ma mieć do 60/],
  ['one sentence', 'maile przed premierą np. 5 za 49,99 zł.', /pierwszy akapit ma 1 zdań/],
  ['four sentences', 'maile przed premierą. Raz. Dwa. Trzy.', /pierwszy akapit ma 4 zdań/],
])
  test(`first paragraph: ${name}`, () => assert.match(problems(pair({ lead })), expected));

// A second post with its own title, description and phrase.
const other = (lang, head, body = text(lang)) => {
  const pl = lang === 'pl';
  const own = { title: pl ? 'Jak zebrać maile przed premierą nowego ebooka' : 'How to collect emails before your ebook launch', keyword: pl ? 'maile przed' : 'emails before' };
  const description = /^description: "(.*)"$/m.exec(make(lang))[1].replace('.', '!');
  return make(lang, { head: { ...own, description, ...head }, body });
};
const two = (first, second, head) => ({ ...pair(first('pl'), first('en')), 'inny.md': second('pl', head), 'en/inny.md': second('en', head) });
const linking = (head) => (lang) => ({ head, body: `${text(lang)}\n[Drugi](${lang === 'pl' ? '' : '/en'}/blog/inny/)\n` });
test('two posts with their own words pass, a draft may link a draft', () => assert.equal(problems(two(linking({ draft: true }), other, { draft: true })), ''));
test('a published post cannot link a draft', () => assert.match(problems(two(linking({}), other, { draft: true })), /blog\/wpis\.md: link \/blog\/inny\/ prowadzi do szkicu/));
test('two posts cannot share a title, a description or a phrase', () => {
  const found = problems(two(() => ({}), (lang) => make(lang)));
  for (const field of ['tytuł', 'opis', 'fraza'])
    assert.match(found, new RegExp(`blog/wpis\\.md: ${field} „.+” jest już we wpisie src/content/blog/inny\\.md`));
});

test('a translation without an original is refused', () => assert.match(problems({ 'en/wpis.md': make('en') }), /brak polskiego oryginału/));
for (const [name, pl, en, expected] of [
  ['an English link without /en/', {}, { link: '/#pricing' }, /bez prefiksu języka \/en\//],
  ['a link to a place the landing lacks', { link: '/ceny/' }, {}, /nie ma na stronie/],
  ['no link to the offer', { link: '/blog/' }, {}, /żadnego linku do oferty/],
  ['no heading that asks', { body: text('pl').replace('Jak zebrać', 'Jakość:') }, {}, /blog\/wpis\.md: żaden nagłówek ## z frazą nie jest pytaniem/],
  ['no question in English', {}, { body: text('en').replace('How to collect', 'Collect') }, /en\/wpis\.md: żaden nagłówek/],
  ['a short title', { head: { title: 'Maile' } }, {}, /tytuł z dopiskiem „· Sellf”/],
  ['a long description', { head: { description: 'x'.repeat(170) } }, {}, /opis ma 170 znaków/],
  ['the phrase missing from the first words', { lead: filler('slowo', 60) }, {}, /pierwszych 40 słowach/],
  ['thin text', { body: 'maile przed premierą [Licencje](/#pricing)\n\n## maile przed premierą\n\n## Dwa\n' }, {}, /słów, ma być co najmniej 300/],
  ['a Polish post without a topic', { head: { topic: undefined } }, {}, /blog\/wpis\.md: brak tematu/],
  ['an English post without a topic', {}, { head: { topic: undefined } }, /blog\/en\/wpis\.md: brak tematu/],
  ['a topic outside the list', { head: { topic: 'inne' } }, { head: { topic: 'inne' } }, /brak tematu/],
  ['a topic key of the old list', { head: { topic: 'products' } }, { head: { topic: 'products' } }, /brak tematu/],
  ['a comparison in no group of its page', { head: { topic: 'comparisons' } }, { head: { topic: 'comparisons' } }, /comparisonGroups/],
  ['two languages with two topics', {}, { head: { topic: 'selling' } }, /inny temat niż w oryginale/],
  ['a translation without a cover', {}, { head: { cover: undefined } }, /en\/wpis\.md: brak okładki/],
  ['a ready post without a date', { head: { date: undefined } }, {}, /blog\/wpis\.md: brak daty/],
  ['a date that is not a day', { head: { date: '2 stycznia' } }, {}, /brak daty/],
  ['a change date that is not a day', {}, { head: { updated: 'wczoraj' } }, /updated/],
  ['an untranslated cover', {}, { head: { cover: { product: 'Rozdział 1', price: '0', button: 'Wyślij', result: 'Nowy adres' } } }, /okładka taka sama/],
])
  test(`rule: ${name}`, () => assert.match(problems(pair(pl, en)), expected));

// A film or a screenshot shows the interface in the reader's language: `film-pl.mp4`, `pl/krok-1.webp`.
const media = (lang, name) => ({ body: `![Panel](/assets/blog/wpis/${lang}/${name}.webp) ![Film](/assets/blog/wpis/film-${lang}.webp)\n${text(lang)}` });
test('each language may show its own pictures of the same things', () => assert.equal(problems(pair(media('pl', 'krok'), media('en', 'krok'))), ''));
test('different pictures in the translation are refused', () => assert.match(problems(pair(media('pl', 'krok'), media('en', 'inny'))), /inne obrazy/));
test('new:post creates a pair of drafts to fill in and refuses to overwrite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-new-'));
  try {
    const made = newPost(dir, 'maile', 'maile przed premierą', '2026-12-22');
    assert.equal(made.length, 2);
    assert.match(blogProblems(dir).join(), /nie jest pytaniem/, 'an unfilled draft stops the build');
    assert.throws(() => newPost(dir, 'maile', 'x'), /już istnieje/);
    assert.throws(() => newPost(dir, 'Zły Adres', 'x'), /Adres wpisu/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('seven categories, each with an address and texts of the right length in both languages', () => {
  assert.equal(Object.keys(topics).join(), 'selling,funnels,payments,access,integrations,comparisons,news');
  assert.equal(new Set(Object.values(topics).map((t) => t.slug)).size, 7);
  for (const [key, topic] of Object.entries(topics))
    for (const lang of ['pl', 'en']) {
      const { title, description, lead } = topic.page[lang];
      const tag = (title + rules.suffix).length;
      assert.ok(tag >= rules.tag[0] && tag <= rules.tag[1], `${key} ${lang}: title ${tag}`);
      assert.ok(description.length >= rules.description[0] && description.length <= rules.description[1], `${key} ${lang}: description ${description.length}`);
      assert.ok(topic[lang] && lead);
    }
});
test('every comparison of the blog is in exactly one group', () => {
  const dir = new URL('../src/content/blog/', import.meta.url);
  const comparisons = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && /^topic: comparisons$/m.test(fs.readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(comparisonGroups.flatMap((g) => g.slugs).sort(), comparisons.map((f) => f.slice(0, -3)).sort());
});

test('every offer anchor a post may link exists on both landing pages', () => {
  for (const page of ['index.html', 'en/index.html']) {
    const html = fs.readFileSync(new URL(`../dist/${page}`, import.meta.url), 'utf8');
    for (const id of offerAnchors) assert.ok(html.includes(`id="${id}"`), `${page}#${id}`);
  }
});

test('posts of one day alternate between categories, a newer day still goes first', () => {
  const at = (slug, day, topic) => ({ slug, date: new Date(day), topic });
  const posts = [at('a', '2026-01-01', 'comparisons'), at('b', '2026-01-01', 'comparisons'), at('c', '2026-01-01', 'selling'), at('d', '2026-01-01', 'news'), at('e', '2026-01-02', 'comparisons')];
  assert.equal(listOrder(posts, (p) => p.topic).map((p) => p.slug).join(''), 'ecadb');
});
