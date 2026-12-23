/** What the blog publishes to search engines and readers, built from fixture posts in a throwaway copy of the site. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { make, text } from './post-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const made = [];
after(() => made.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

const titles = { pl: 'Jak zebrać maile przed premierą & długo po niej', en: 'How to collect emails before your launch & after' };
function post(slug, lang, head) {
  const body = `${text(lang)}\n<player-stack src="/assets/blog/${slug}/film.mp4"></player-stack>\n`;
  return make(lang, { head: { title: titles[lang], ...head }, body });
}

/** Copy of the site with these posts; returns a reader of its built `dist`. */
function build(posts, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-'));
  made.push(dir);
  for (const name of ['src', 'public', 'scripts', 'astro.config.mjs', 'blog-validation.mjs', 'package.json', 'tsconfig.json'])
    fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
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
    fs.writeFileSync(path.join(dir, `public/assets/blog/${slug}/film.mp4`), 'film');
  }
  for (const args of [['scripts/check-blog.mjs'], ['node_modules/astro/bin/astro.mjs', 'build'], ['scripts/publishing.mjs']]) {
    const run = spawnSync(process.execPath, args, { cwd: dir, env: { ...process.env, BLOG_DRAFTS: '', ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `${args.join(' ')}\n${run.stdout}\n${run.stderr}`);
  }
  const file = (name) => path.join(dir, 'dist', name);
  return { file, has: (name) => fs.existsSync(file(name)), read: (name) => fs.readFileSync(file(name), 'utf8') };
}

const locs = (site) => [...site.read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const landing = ['', 'en/', 'privacy/', 'en/privacy/'].map((p) => `https://sellf.app/${p}`);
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

test('a blog with only drafts publishes nothing of them', () => {
  const site = build({ szkic: { draft: true } });
  assertNothingPublished(site);
  assert.ok(!site.has('blog/szkic/index.html'));
  assert.ok(!site.has('assets/blog/szkic/film.mp4'), 'film of a draft stays out');
});

test('the drafts preview shows the post and keeps it out of everything search engines read', () => {
  const site = build({ szkic: { draft: true } }, { BLOG_DRAFTS: 'true' });
  assertNothingPublished(site);
  assert.match(site.read('blog/szkic/index.html'), /name="robots" content="noindex"/);
  assert.match(site.read('blog/szkic/index.html'), /property="og:image" content="https:\/\/sellf.app\/og-pl.png"/);
  assert.ok(site.has('assets/blog/szkic/film.mp4'), 'the preview plays its film');
});

test('a published post is found by search engines, feed readers and social cards', async () => {
  const site = build({ gotowy: { updated: undefined }, szkic: { draft: true } });
  const blog = ['blog/', 'en/blog/', 'blog/gotowy/', 'en/blog/gotowy/'].map((p) => `https://sellf.app/${p}`);
  assert.deepEqual(locs(site).sort(), [...landing, ...blog].sort());
  const sitemap = site.read('sitemap.xml');
  for (const url of blog) {
    const entry = sitemap.split('<url>').find((part) => part.startsWith(`<loc>${url}</loc>`));
    const tail = url.includes('gotowy') ? 'blog/gotowy/' : 'blog/';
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
    assert.match(html, /"@type":"BreadcrumbList".*"position":3,"name":"[^"]+","item":"[^"]+\/blog\/gotowy\/"/);
    assert.match(html, /class="byline"[^>]*>Sellf</);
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

test('a change date moves the sitemap, the feed and the structured data', () => {
  const site = build({ gotowy: { updated: '2026-03-05' } });
  assert.equal(site.read('sitemap.xml').match(/<lastmod>2026-03-05<\/lastmod>/g).length, 4);
  assert.match(site.read('blog/rss.xml'), /<lastBuildDate>Thu, 05 Mar 2026 /);
  assert.match(site.read('blog/gotowy/index.html'), /"dateModified":"2026-03-05"/);
});
