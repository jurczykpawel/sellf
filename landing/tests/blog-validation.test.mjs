import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blogProblems, offerAnchors } from '../blog-validation.mjs';
import { newPost } from '../scripts/new-post.mjs';

// A pair that meets every rule; each test breaks one thing.
const filler = (word, n) => Array.from({ length: n }, (_, i) => `${word}${'abcdefghij'[i % 10]}`).join(' ');
const meta = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
const text = (lang, { link, lead } = {}) => {
  const pl = lang === 'pl';
  const phrase = pl ? 'maile przed premierą' : 'emails before your launch';
  return `${lead ?? phrase} ${filler(pl ? 'slowo' : 'word', 320)}\n\n## ${phrase}\n\n[${pl ? 'Licencje Sellfa' : 'Sellf licences'}](${link ?? (pl ? '/#pricing' : '/en/#pricing')})\n\n## ${pl ? 'Start' : 'Launch'}\n`;
};
const make = (lang, { head = {}, body, ...rest } = {}) => {
  const pl = lang === 'pl';
  const data = {
    title: pl ? 'Jak zebrać maile przed premierą swojego kursu' : 'How to collect emails before your launch day',
    keyword: pl ? 'maile przed premierą' : 'emails before your launch',
    description: pl
      ? 'Darmowy rozdział kursu zbiera maile, zanim otworzysz sprzedaż. Pokazujemy, jak ustawić go w Sellfie i gdzie trafiają zapisy od Twoich kupujących.'
      : 'A free chapter collects emails before you open sales. See how to set it up in Sellf, where the signups go and what your future buyers receive from you.',
    topic: 'funnels',
    cover: { product: pl ? 'Rozdział 1' : 'Chapter 1', price: '0', button: pl ? 'Wyślij' : 'Send', result: pl ? 'Nowy adres' : 'New address' },
    ...(pl && { date: '2026-01-02' }),
    ...head,
  };
  return `---\n${meta(data)}\n---\n\n${body ?? text(lang, rest)}`;
};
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
test('a pair of drafts passes', () => assert.equal(problems(pair({ head: { draft: true, title: 'x' } }, { head: { draft: true } })), ''));
test('a translation without an original is refused', () => assert.match(problems({ 'en/wpis.md': make('en') }), /brak polskiego oryginału/));
for (const [name, pl, en, expected] of [
  ['an English link without /en/', {}, { link: '/#pricing' }, /bez prefiksu języka \/en\//],
  ['a link to a place the landing lacks', { link: '/ceny/' }, {}, /nie ma na stronie/],
  ['no link to the offer', { link: '/blog/' }, {}, /żadnego linku do oferty/],
  ['a short title', { head: { title: 'Maile' } }, {}, /tytuł z dopiskiem „· Sellf”/],
  ['a long description', { head: { description: 'x'.repeat(170) } }, {}, /opis ma 170 znaków/],
  ['the phrase missing from the first words', { lead: filler('slowo', 60) }, {}, /pierwszych 40 słowach/],
  ['thin text', { body: 'maile przed premierą [Licencje](/#pricing)\n\n## maile przed premierą\n\n## Dwa\n' }, {}, /słów, ma być co najmniej 300/],
  ['a Polish post without a topic', { head: { topic: undefined } }, {}, /blog\/wpis\.md: brak tematu/],
  ['an English post without a topic', {}, { head: { topic: undefined } }, /blog\/en\/wpis\.md: brak tematu/],
  ['a topic outside the list', { head: { topic: 'inne' } }, { head: { topic: 'inne' } }, /brak tematu/],
  ['two languages with two topics', {}, { head: { topic: 'products' } }, /inny temat niż w oryginale/],
  ['a translation without a cover', {}, { head: { cover: undefined } }, /en\/wpis\.md: brak okładki/],
  ['an untranslated cover', {}, { head: { cover: { product: 'Rozdział 1', price: '0', button: 'Wyślij', result: 'Nowy adres' } } }, /okładka taka sama/],
])
  test(`rule: ${name}`, () => assert.match(problems(pair(pl, en)), expected));

test('new:post creates a pair of drafts and refuses to overwrite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-new-'));
  try {
    const made = newPost(dir, 'maile', 'maile przed premierą', '2026-12-22');
    assert.equal(made.length, 2);
    assert.deepEqual(blogProblems(dir), []);
    assert.throws(() => newPost(dir, 'maile', 'x'), /już istnieje/);
    assert.throws(() => newPost(dir, 'Zły Adres', 'x'), /Adres wpisu/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('every offer anchor a post may link exists on both landing pages', () => {
  for (const page of ['index.html', 'en/index.html']) {
    const html = fs.readFileSync(new URL(`../dist/${page}`, import.meta.url), 'utf8');
    for (const id of offerAnchors) assert.ok(html.includes(`id="${id}"`), `${page}#${id}`);
  }
});
