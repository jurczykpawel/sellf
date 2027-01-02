/** What the blog publishes to search engines and readers, built from fixture posts in a throwaway copy of the site. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pageProblems, robotsProblems, allPosts } from '../blog-validation.mjs';
import { make, text } from './post-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const made = [];
let running;
// On exit, so the copies also go after a failed or interrupted run.
process.on('exit', () => {
  running?.kill('SIGKILL');
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1));

const titles = { pl: 'Jak zebrać maile przed premierą & długo po niej', en: 'How to collect emails before your launch & after' };
function post(slug, lang, head) {
  const body = `${text(lang)}\n<player-stack src="/assets/blog/${slug}/film.mp4" poster="/assets/blog/${slug}/film.webp" title="Film"></player-stack>\n`;
  const description = /^description: "(.*)"$/m.exec(make(lang))[1];
  const own = slug === 'gotowy' ? { title: titles[lang] } : { title: titles[lang].replace('&', '-'), keyword: lang === 'pl' ? 'maile przed' : 'emails before', description: description.replace('.', '!') };
  return make(lang, { head: { ...own, ...head }, body });
}

const films = path.join(root, 'public/assets/blog');

/** Copy of the site, without the films of real posts, with these posts; returns a reader of its built `dist`. */
async function build(posts, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-'));
  made.push(dir);
  for (const name of ['src', 'public', 'scripts', 'astro.config.mjs', 'blog-validation.mjs', 'leads.mjs', 'package.json', 'tsconfig.json'])
    fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true, filter: (file) => file !== films });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
  // The shared node_modules/.astro would mix fixture posts with the real ones.
  const config = path.join(dir, 'astro.config.mjs');
  fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('defineConfig({', "defineConfig({\n  cacheDir: './.cache',"));
  fs.rmSync(path.join(dir, 'src/content/blog'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src/content/blog/en'), { recursive: true });
  for (const [slug, head] of Object.entries(posts)) {
    fs.writeFileSync(path.join(dir, `src/content/blog/${slug}.md`), post(slug, 'pl', head));
    fs.writeFileSync(path.join(dir, `src/content/blog/en/${slug}.md`), post(slug, 'en', head));
    fs.mkdirSync(path.join(dir, `public/assets/blog/${slug}`), { recursive: true });
    fs.writeFileSync(path.join(dir, `public/assets/blog/${slug}/film.mp4`), Buffer.from('6d766864' + '00'.repeat(12) + '000003e800002ee0', 'hex')); // mvhd: 12 s
  }
  for (const args of [['scripts/check-blog.mjs'], ['node_modules/astro/bin/astro.mjs', 'build'], ['scripts/publishing.mjs']]) {
    running = spawn(process.execPath, args, { cwd: dir, env: { ...process.env, BLOG_DRAFTS: '', PUBLIC_LEADS_SHOP_URL: '', PUBLIC_LEADS_PRODUCT: '', ...env } });
    let output = '';
    for (const stream of [running.stdout, running.stderr]) stream.setEncoding('utf8').on('data', (part) => (output += part));
    const [status] = await once(running, 'close');
    assert.equal(status, 0, `${args.join(' ')}\n${output}`);
  }
  const file = (name) => path.join(dir, 'dist', name);
  return { dir, file, has: (name) => fs.existsSync(file(name)), read: (name) => fs.readFileSync(file(name), 'utf8') };
}

const locs = (site) => [...site.read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const landing = ['', 'en/', 'privacy/', 'en/privacy/'].map((p) => `https://sellf.app/${p}`);
const category = 'kategoria/promocje-i-lejki';
const feeds = { pl: 'blog/rss.xml', en: 'en/blog/rss.xml' };

function assertNothingPublished(site) {
  assert.deepEqual(locs(site), landing);
  for (const feed of Object.values(feeds)) assert.doesNotMatch(site.read(feed), /<item>|szkic/);
  assert.doesNotMatch(site.read('llms.txt'), /## Blog|szkic/);
  assert.match(site.read('llms.txt'), /^# Sellf\n[\s\S]*The marketing site has no checkout/);
  assert.ok(!site.has('og/blog'), 'no share images');
  for (const page of ['blog/index.html', 'en/blog/index.html'])
    assert.match(site.read(page), /name="robots" content="noindex"/, page);
}

test('a blog with only drafts publishes nothing of them', async () => {
  const site = await build({ szkic: { draft: true } });
  assertNothingPublished(site);
  assert.ok(!site.has('blog/szkic/index.html'));
  assert.ok(!site.has('assets/blog/szkic/film.mp4'), 'film of a draft stays out');
});

test('the drafts preview shows the post and keeps it out of everything search engines read', async () => {
  const site = await build({ szkic: { draft: true } }, { BLOG_DRAFTS: 'true' });
  assertNothingPublished(site);
  assert.match(site.read('blog/szkic/index.html'), /name="robots" content="noindex"/);
  assert.match(site.read('blog/szkic/index.html'), /property="og:image" content="https:\/\/sellf.app\/og-pl.png"/);
  assert.ok(site.has('assets/blog/szkic/film.mp4'), 'the preview plays its film');
});

test('a published post is found by search engines, feed readers and social cards', async () => {
  const site = await build({ gotowy: { updated: undefined }, szkic: { draft: true } });
  const blog = ['blog/', 'en/blog/', 'blog/gotowy/', 'en/blog/gotowy/', `blog/${category}/`, `en/blog/${category}/`].map((p) => `https://sellf.app/${p}`);
  assert.deepEqual(locs(site).sort(), [...landing, ...blog].sort());
  const sitemap = site.read('sitemap.xml');
  for (const url of blog) {
    const entry = sitemap.split('<url>').find((part) => part.startsWith(`<loc>${url}</loc>`));
    const tail = url.split(/sellf\.app\/(?:en\/)?/)[1];
    assert.match(entry, /<lastmod>2026-01-02<\/lastmod>/, url);
    for (const [lang, href] of [['pl', tail], ['en', `en/${tail}`], ['x-default', tail]])
      assert.ok(entry.includes(`hreflang="${lang}" href="https://sellf.app/${href}"`), `${url} ${lang}`);
  }
  for (const [lang, feed] of Object.entries(feeds)) {
    const xml = site.read(feed);
    const url = `https://sellf.app/${lang === 'en' ? 'en/' : ''}blog/gotowy/`;
    assert.equal(xml.match(/<item>/g).length, 1);
    assert.ok(xml.includes(`<title>${titles[lang].replace('&', '&amp;')}</title>`));
    assert.ok(xml.includes(`<link>${url}</link>`));
    assert.match(xml, /<item>.*<description>[^<]{100,}<\/description>/);
    assert.match(xml, /<pubDate>Fri, 02 Jan 2026 /);
    assert.match(xml, new RegExp(`<language>${lang}</language>`));
    assert.doesNotMatch(xml, /szkic/);

    const prefix = lang === 'en' ? 'en/' : '';
    for (const page of [`${prefix}blog/index.html`, `${prefix}blog/gotowy/index.html`]) {
      const html = site.read(page);
      assert.match(html, new RegExp(`rel="alternate" type="application/rss\\+xml" title="[^"]+" href="https://sellf.app/${feed}"`), page);
      assert.match(html, /name="robots" content="index, follow"/, page);
    }
    assert.ok(site.read(`${prefix}blog/index.html`).includes(`href="/${feed}"`), 'visible feed link');

    const html = site.read(`${prefix}blog/gotowy/index.html`);
    const image = `https://sellf.app/og/blog/gotowy-${lang}.png`;
    assert.ok(html.includes(`rel="canonical" href="${url}"`));
    assert.ok(html.includes('hreflang="pl" href="https://sellf.app/blog/gotowy/"'));
    assert.ok(html.includes('hreflang="en" href="https://sellf.app/en/blog/gotowy/"'));
    assert.ok(html.includes(`property="og:image" content="${image}"`));
    assert.ok(html.includes('property="og:type" content="article"'));
    const data = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]).find((d) => d['@type'] === 'BlogPosting');
    assert.deepEqual(
      [data.headline, data.inLanguage, data.datePublished, data.dateModified, data.image, data.url],
      [titles[lang], lang, '2026-01-02', '2026-01-02', image, url],
    );
    const home = `https://sellf.app/${prefix}`;
    const name = lang === 'pl' ? 'Promocje i lejki' : 'Offers and funnels';
    assert.deepEqual(crumbs(html), [home, `${home}blog/`, `${home}blog/${category}/`, url]);
    assert.ok(html.includes(`href="/${prefix}blog/${category}/">${name}</a>`), 'visible crumb of the category');
    assert.match(html, /class="byline"[^>]*>Sellf</);
    assert.ok(html.includes(`"@type":"VideoObject","name":"Film"`) && html.includes('"contentUrl":"https://sellf.app/assets/blog/gotowy/film.mp4"'));
    assert.ok(html.includes('"duration":"PT12S"') && html.includes('"thumbnailUrl":"https://sellf.app/assets/blog/gotowy/film.webp"'));
    assert.match(html, /data-film="[^"]*ctaEnd[^"]*https:\/\/demo\.sellf\.app/, 'a film ends with a step to the demo');
    const { width, height } = await sharp(site.file(`og/blog/gotowy-${lang}.png`)).metadata();
    assert.deepEqual([width, height], [1200, 630]);
  }
  assert.deepEqual(fs.readdirSync(site.file('og/blog')).sort(), ['gotowy-en.png', 'gotowy-pl.png']);
  const llms = site.read('llms.txt');
  assert.match(llms, /\n## Blog\n/);
  for (const [lang, prefix] of [['pl', ''], ['en', 'en/']])
    assert.ok(llms.includes(`- [${titles[lang]}](https://sellf.app/${prefix}blog/gotowy/): `));
  assert.doesNotMatch(llms, /szkic/);
  assert.ok(site.has('assets/blog/gotowy/film.mp4'));
  assert.ok(!site.has('assets/blog/szkic/film.mp4'));
});

const crumbs = (html) =>
  JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1])
    .find((d) => d['@type'] === 'BreadcrumbList')
    .itemListElement.map((c) => c.item);

test('a category has a page from its first published post, an empty one has no page and no link', async () => {
  const site = await build({ gotowy: {}, szkic: { draft: true, topic: 'payments' } });
  for (const [prefix, h1] of [['', 'Promocje i lejki'], ['en/', 'Offers and funnels']]) {
    const page = `${prefix}blog/${category}/`;
    const html = site.read(`${page}index.html`);
    assert.match(html, new RegExp(`<h1[^>]*>${h1}</h1>`));
    assert.ok(html.includes(`href="/${prefix}blog/gotowy/"`), 'its post');
    assert.ok(!html.includes('szkic'));
    assert.ok(html.includes(`rel="canonical" href="https://sellf.app/${page}"`));
    assert.ok(html.includes(`hreflang="en" href="https://sellf.app/en/blog/${category}/"`));
    assert.match(html, /name="robots" content="index, follow"/);
    assert.ok(html.includes(`href="/${prefix}blog/"`) && html.includes(`href="/${prefix}#pricing"`), 'the whole blog and the offer');
    assert.deepEqual(crumbs(html), [`https://sellf.app/${prefix}`, `https://sellf.app/${prefix}blog/`, `https://sellf.app/${page}`]);
    const list = site.read(`${prefix}blog/index.html`);
    assert.ok(list.includes(`href="/${page}"`), 'linked from the blog');
    assert.ok(!list.includes('platnosci-i-podatki') && !list.includes('porownania'), 'no link to an empty category');
    assert.ok(!site.has(`${prefix}blog/kategoria/platnosci-i-podatki/index.html`));
  }
});

test('comparisons stand under the heading of their group', async () => {
  const slug = 'alternatywa-dla-gumroad';
  const site = await build({ [slug]: { topic: 'comparisons' } });
  const html = site.read('blog/kategoria/porownania/index.html');
  assert.match(html, new RegExp(`<h2[^>]*>Pliki i e-booki</h2>[\\s\\S]*<h3[^>]*>\\s*<a href="/blog/${slug}/"`));
  assert.doesNotMatch(html, />Kursy</, 'no heading over an empty group');
});

test('a post sets its own change date and film ending', async () => {
  const filmEnd = { title: 'Lista', cta: 'Pobierz', url: 'https://sellf.app/lista' };
  const site = await build({ gotowy: { updated: '2026-03-05', filmEnd } });
  assert.equal(site.read('sitemap.xml').match(/<lastmod>2026-03-05<\/lastmod>/g).length, 6);
  assert.match(site.read('blog/rss.xml'), /<lastBuildDate>Thu, 05 Mar 2026 /);
  assert.match(site.read('blog/gotowy/index.html'), /"dateModified":"2026-03-05"/);
  const film = /data-film="([^"]*)"/.exec(site.read('blog/gotowy/index.html'))[1].replaceAll('&quot;', '"').replaceAll('&#34;', '"');
  assert.match(film, /"title":"Lista","button":{"label":"Pobierz","url":"https:\/\/sellf\.app\/lista"/, 'a post can have its own film ending');
});

const shop = { PUBLIC_LEADS_SHOP_URL: 'https://shop.example/', PUBLIC_LEADS_PRODUCT: 'pierwsza-sprzedaz' };
const filmOf = (site, page) => JSON.parse(/data-film="([^"]*)"/.exec(site.read(`${page}/index.html`))[1].replace(/&quot;|&#34;/g, '"').replace(/&#38;|&amp;/g, '&'));
const connect = (site) => /connect-src ([^;]*);/.exec(site.read('_headers'))[1].trim();

test('one setting puts the sign-up form after every film, in both languages', async () => {
  const site = await build({ gotowy: {}, drugi: {} }, shop);
  for (const [prefix, lang, title] of [['', 'pl', /Pierwsza sprzedaż/], ['en/', 'en', /first sale/]])
    for (const slug of ['gotowy', 'drugi']) {
      const { emailGate: gate, ctaEnd } = filmOf(site, `${prefix}blog/${slug}`);
      assert.equal(ctaEnd.enabled, false, 'the form takes the place of the card');
      assert.deepEqual([gate.enabled, gate.at, gate.product, gate.altchaFormat, gate.remember], [true, 'after', 'pierwsza-sprzedaz', 'base64', false]);
      assert.equal(gate.challengeUrl, 'https://shop.example/api/leads/challenge?product=pierwsza-sprzedaz');
      assert.equal(gate.webhookUrl, `https://shop.example/api/leads/submit?product=pierwsza-sprzedaz&locale=${lang}`);
      assert.match(gate.messages.title, title);
      assert.equal(gate.privacy.href, `/${prefix}privacy/`);
      assert.deepEqual([gate.marketingConsent.required, gate.marketingConsent.version], [false, `1:${lang}`]);
    }
  assert.equal(connect(site), "'self' https://shop.example");
});

test('a post words the form its own way or keeps the demo button', async () => {
  const site = await build({ gotowy: { filmEnd: { title: 'Lista dla kursu', cta: 'Chcę listę' } }, drugi: { filmEnd: { url: 'https://demo.sellf.app' } } }, shop);
  const own = filmOf(site, 'blog/gotowy').emailGate.messages;
  assert.deepEqual([own.title, own.submit], ['Lista dla kursu', 'Chcę listę']);
  const demo = filmOf(site, 'blog/drugi');
  assert.equal(demo.emailGate, undefined);
  assert.deepEqual([demo.ctaEnd.enabled, demo.ctaEnd.button.url], [true, 'https://demo.sellf.app']);
});

test('without both shop settings the film ends with the demo button and the page calls no shop', async () => {
  for (const env of [{}, { PUBLIC_LEADS_SHOP_URL: shop.PUBLIC_LEADS_SHOP_URL }, { PUBLIC_LEADS_PRODUCT: shop.PUBLIC_LEADS_PRODUCT }]) {
    const site = await build({ gotowy: {} }, env);
    const film = filmOf(site, 'blog/gotowy');
    assert.equal(film.emailGate, undefined);
    assert.equal(film.ctaEnd.button.url, 'https://demo.sellf.app');
    assert.equal(connect(site), "'self'");
  }
});

test('a shop address without HTTPS stops the build', async () => {
  const { leadsShop } = await import('../leads.mjs');
  assert.throws(() => leadsShop({ ...shop, PUBLIC_LEADS_SHOP_URL: 'http://shop.example' }), /HTTPS/);
  assert.throws(() => leadsShop({ ...shop, PUBLIC_LEADS_PRODUCT: 'a b' }), /PUBLIC_LEADS_PRODUCT/);
  assert.equal(leadsShop({ ...shop, PUBLIC_LEADS_SHOP_URL: 'http://127.0.0.1:3000' }).shop, 'http://127.0.0.1:3000');
});

test('a built page or publishing file with a gap is reported', async () => {
  const site = await build({ gotowy: {}, szkic: { draft: true } }, { BLOG_DRAFTS: 'true' });
  const posts = allPosts(path.join(site.dir, 'src/content/blog')).filter((p) => p.lang === 'pl');
  const [ready, draft] = ['gotowy', 'szkic'].map((slug) => posts.find((p) => p.slug === slug));
  const files = (slug) => ({ html: site.read(`blog/${slug}/index.html`), sitemap: site.read('sitemap.xml'), rss: site.read('blog/rss.xml'), llms: site.read('llms.txt') });
  const good = files('gotowy');
  assert.deepEqual([pageProblems(ready, good), pageProblems(draft, files('szkic'))], [[], []]);
  for (const [name, part, find, put, expected] of [
    ['a second h1', 'html', '</h1>', '</h1><h1>x</h1>', /2 nagłówków h1/],
    ['canonical', 'html', 'rel="canonical"', 'rel="x"', /canonical/],
    ['hreflang', 'html', /hreflang="en"/g, 'hreflang="x"', /hreflang en/],
    ['BlogPosting', 'html', '"BlogPosting"', '"X"', /brak BlogPosting/],
    ['author address', 'html', '"url":"https://sellf.app/"', '"x":""', /author/],
    ['BreadcrumbList', 'html', 'BreadcrumbList', 'X', /brak BreadcrumbList/],
    ['VideoObject', 'html', '"VideoObject"', '"X"', /VideoObject/],
    ['visible author', 'html', 'class="byline"', 'class="x"', /autora/],
    ['visible date', 'html', '<time datetime="2026-01-02"', '<time datetime="2025-01-02"', /daty/],
    ['noindex on a published post', 'html', 'content="index, follow"', 'content="noindex"', /index, follow/],
    ['sitemap', 'sitemap', /<lastmod>[^<]+<\/lastmod>/g, '', /sitemap\.xml/],
    ['rss', 'rss', /<link>[^<]+gotowy\/<\/link>/, '', /rss\.xml/],
    ['llms.txt', 'llms', /blog\/gotowy\//g, '', /llms\.txt/],
  ]) {
    const broken = { ...good, [part]: good[part].replace(find, put) };
    assert.match(pageProblems(ready, broken).join('\n'), expected, name);
  }
  const shown = { ...good, html: files('szkic').html.replace('content="noindex"', 'content="index, follow"') };
  assert.match(pageProblems(draft, shown).join(), /noindex/);
  fs.writeFileSync(site.file(`blog/${category}/index.html`), site.read(`blog/${category}/index.html`).replace('rel="canonical"', 'rel="x"'));
  const gap = spawnSync(process.execPath, ['scripts/publishing.mjs'], { cwd: site.dir, env: { ...process.env, BLOG_DRAFTS: 'true' }, encoding: 'utf8' });
  assert.match(gap.stderr, /blog\/kategoria\/promocje-i-lejki\/index\.html: brak canonical/);
  assert.deepEqual(robotsProblems(site.read('robots.txt')), []);
  assert.match(robotsProblems('User-agent: *\nAllow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n').join(), /PerplexityBot/);

  fs.writeFileSync(site.file('blog/gotowy/index.html'), good.html.replace('BreadcrumbList', 'X'));
  const run = spawnSync(process.execPath, ['scripts/publishing.mjs'], { cwd: site.dir, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /blog\/gotowy\/index\.html: brak BreadcrumbList/);
});
