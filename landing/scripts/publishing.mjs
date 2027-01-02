/** Generate social cards and static-host publishing policy after Astro builds. */
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { leadsShop } from '../leads.mjs';
import { allPosts, categoryProblems, pageProblems, publishedPosts, robotsProblems, topics } from '../blog-validation.mjs';
const dist = new URL(process.env.PUBLISH_DIR || '../dist/', import.meta.url);
const enabled = process.env.PUBLIC_ANALYTICS_ENABLED === 'true';
const gtm = process.env.PUBLIC_GTM_ID || '';
const umami = process.env.PUBLIC_UMAMI_SCRIPT_URL || '';
const id = process.env.PUBLIC_UMAMI_WEBSITE_ID || '';
if (enabled && gtm && !/^GTM-[A-Z0-9]+$/.test(gtm))
  throw new Error('Invalid PUBLIC_GTM_ID');
if (enabled && !!umami !== !!id) throw new Error('Set both Umami variables');
function origin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    throw new Error(
      'Analytics origins require HTTPS without credentials or a port',
    );
  return url.origin;
}
const sources = new Set();
if (enabled && umami && id) sources.add(origin(umami));
if (enabled && gtm) {
  sources.add('https://www.googletagmanager.com');
  for (const source of (process.env.ANALYTICS_EXTRA_ORIGINS || '')
    .split(/\s+/)
    .filter(Boolean))
    sources.add(origin(source));
}
const shop = leadsShop(process.env)?.shop ?? '';
const hashes = new Set();
const blogMedia = new Set();
async function inspect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) await inspect(path);
    else if (entry.name.endsWith('.html')) {
      const html = await readFile(path, 'utf8');
      for (const [file] of html.matchAll(/\/assets\/blog\/[^"'\s,?#)]+/g)) blogMedia.add(decodeURIComponent(file.slice(1)));
      for (const script of html.matchAll(
        /<script\b([^>]*)>([\s\S]*?)<\/script>/g,
      ))
        // JSON-LD is data the browser never runs; its hash would only lengthen the header with every post.
        if (script[2] && !script[1].includes('application/ld+json'))
          hashes.add(
            `'sha256-${createHash('sha256').update(script[2]).digest('base64')}'`,
          );
    }
  }
}
await inspect(dist);
// public/ is copied whole: keep only the films and stills a built page shows, so a draft's stay home.
for (const name of await readdir(new URL('assets/blog/', dist), { recursive: true, withFileTypes: true }).catch(() => [])) {
  if (!name.isFile()) continue;
  const file = `${name.parentPath}/${name.name}`;
  if (!blogMedia.has(file.slice(fileURLToPath(dist).length))) await rm(file);
}
const extra = [...sources].join(' ');
const policy = `default-src 'self'; script-src 'self' ${[...hashes].join(' ')} ${extra}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${extra}; font-src 'self'; connect-src 'self' ${[...sources, shop].join(' ')}; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`;
if (policy.length + 27 > 2000)
  throw new Error('Too many analytics origins for a Pages header');
await writeFile(
  new URL('_headers', dist),
  `/*
  Content-Security-Policy: ${policy}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000
  X-Sellf-Build: ${process.env.CF_PAGES_COMMIT_SHA || 'local'}
/_astro/*
  Cache-Control: public, max-age=31536000, immutable
/fonts/*
  Cache-Control: public, max-age=86400
https://:project.pages.dev/*
  X-Robots-Tag: noindex, nofollow
https://:branch.:project.pages.dev/*
  X-Robots-Tag: noindex, nofollow
`,
);
for (const lang of ['pl', 'en']) {
  for (const privacy of [false, true]) {
    const lines = privacy
      ? lang === 'pl'
        ? ['Prywatność', 'na stronie Sellf.']
        : ['Privacy', 'on the Sellf website.']
      : lang === 'pl'
        ? ['Twój sklep.', 'Twoje zasady.']
        : ['Your shop.', 'Your rules.'];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#0a1628"/><path d="M950 0V630M0 490H1200" stroke="#344962"/><text x="80" y="100" font-family="Arial" font-size="42" font-weight="700" fill="#f1f5f9">Sellf.</text><text x="80" y="265" font-family="Arial" font-size="72" font-weight="700" fill="#f1f5f9">${lines[0]}</text><text x="80" y="360" font-family="Arial" font-size="72" font-weight="700" fill="#38bdf8">${lines[1]}</text><text x="80" y="555" font-family="Arial" font-size="26" fill="#c4cfdf">Self-hosted · Stripe · Source-available</text><text x="1000" y="555" font-family="Arial" font-size="24" fill="#c4cfdf">${lang.toUpperCase()}</text></svg>`;
    await sharp(Buffer.from(svg))
      .png()
      .toFile(
        new URL(`og-${lang}${privacy ? '-privacy' : ''}.png`, dist).pathname,
      );
  }
}
await sharp(new URL('../public/favicon.svg', import.meta.url).pathname)
  .resize(180, 180)
  .png()
  .toFile(new URL('apple-touch-icon.png', dist).pathname);
const content = fileURLToPath(new URL('../src/content/blog/', import.meta.url));
const posts = publishedPosts(content);
const site = 'https://sellf.app/';
const home = (lang) => (lang === 'pl' ? '' : `${lang}/`);
const postUrl = ({ lang, slug }) => `${site}${home(lang)}blog/${slug}/`;
const xml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// Each path exists in both languages; a blog without published posts is not listed at all.
const pages = [{ path: '' }, { path: 'privacy/' }];
const latest = (list) => list.map((p) => p.updated).sort().at(-1);
if (posts.length) pages.push({ path: 'blog/', updated: latest(posts) });
for (const [key, { slug }] of Object.entries(topics)) {
  const own = posts.filter((p) => p.topic === key);
  if (own.length) pages.push({ path: `blog/kategoria/${slug}/`, updated: latest(own) });
}
const entries = [
  ...pages,
  ...posts.map((post) => ({ path: `blog/${post.slug}/`, updated: post.updated, lang: post.lang })),
].flatMap((page) => (page.lang ? [page] : ['pl', 'en'].map((lang) => ({ ...page, lang }))));
await writeFile(
  new URL('sitemap.xml', dist),
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${entries.map(({ path, lang, updated }) => `<url><loc>${site}${home(lang)}${path}</loc>${updated ? `<lastmod>${updated}</lastmod>` : ''}${['pl', 'en', 'x-default'].map((code) => `<xhtml:link rel="alternate" hreflang="${code}" href="${site}${code === 'en' ? 'en/' : ''}${path}"/>`).join('')}</url>`).join('')}</urlset>`,
);
await writeFile(
  new URL('robots.txt', dist),
  'User-agent: *\nAllow: /\nSitemap: https://sellf.app/sitemap.xml\n',
);

const feedText = {
  pl: ['Blog Sellfa', 'Poradniki dla sprzedawców: produkty, lejki i integracje w Sellfie.'],
  en: ['Sellf blog', 'Guides for sellers: products, funnels and integrations in Sellf.'],
};
const rssDate = (day) => new Date(`${day}T08:00:00Z`).toUTCString();
for (const lang of ['pl', 'en']) {
  const own = posts.filter((p) => p.lang === lang);
  const [title, description] = feedText[lang];
  const blog = `${site}${home(lang)}blog/`;
  const newest = own.map((p) => p.updated).sort().at(-1);
  const items = own
    .map((p) => `<item><title>${xml(p.title)}</title><link>${postUrl(p)}</link><guid isPermaLink="true">${postUrl(p)}</guid><description>${xml(p.description)}</description><pubDate>${rssDate(p.date)}</pubDate></item>`)
    .join('');
  await mkdir(new URL(`${home(lang)}blog/`, dist), { recursive: true });
  await writeFile(
    new URL(`${home(lang)}blog/rss.xml`, dist),
    `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${title}</title><link>${blog}</link><description>${description}</description><language>${lang}</language><atom:link href="${blog}rss.xml" rel="self" type="application/rss+xml"/>${newest ? `<lastBuildDate>${rssDate(newest)}</lastBuildDate>` : ''}${items}</channel></rss>\n`,
  );
}

const llms = await readFile(new URL('../public/llms.txt', import.meta.url), 'utf8');
const list = posts.map((p) => `- [${p.title}](${postUrl(p)}): ${p.description}`).join('\n');
await writeFile(new URL('llms.txt', dist), posts.length ? `${llms}\n## Blog\n\n${list}\n` : llms);

// Share image of a post, drawn from the same texts as its cover. Widths are estimated generously:
// the build host may have no Arial and fall back to a wider face.
const fit = (text, width, size) => Math.min(size, Math.floor(width / (String(text).length * 0.62)));
function wrap(text, width) {
  // A one-letter Polish word stays with the word after it.
  const words = text.replace(/(?<=^|\s)([aiouwz]) /gi, '$1\u00a0').split(' ');
  for (let size = 58; ; size -= 4) {
    const max = width / (size * 0.58);
    const lines = words.reduce((out, word) => {
      const next = out.length && `${out.at(-1)} ${word}`;
      if (next && next.length <= max) out[out.length - 1] = next;
      else out.push(word);
      return out;
    }, []);
    if ((lines.length <= 4 && lines.every((line) => line.length <= max)) || size <= 34) return { size, lines };
  }
}
function card({ lang, title, topic, cover }) {
  const text = (x, y, size, fill, value, extra = 'font-weight="700"') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${xml(value)}</text>`;
  const box = (x, y, w, h, r, fill, stroke) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
  const heading = wrap(title, 560);
  const top = 350 - ((heading.lines.length - 1) * heading.size * 1.2) / 2;
  const buttonY = cover.field ? 388 : 318;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" font-family="Arial"><rect width="1200" height="630" fill="#0a1628"/>
${text(72, 96, 42, '#f1f5f9', 'Sellf.')}
${text(72, top - heading.size - 22, 28, '#38bdf8', `// ${topics[topic][lang].toLowerCase()}`, 'font-family="monospace"')}
${heading.lines.map((line, i) => text(72, top + i * heading.size * 1.2, heading.size, '#f1f5f9', line)).join('')}
${text(72, 560, 26, '#c4cfdf', `sellf.app/${home(lang)}blog`, '')}
${box(696, 72, 432, cover.field ? 392 : 322, 24, '#15263e', '#344962')}
${text(732, 132, fit(cover.product, 360, 28), '#f1f5f9', cover.product)}
${text(732, 230, fit(cover.price, 360, 84), '#f1f5f9', cover.price)}
${cover.field ? box(732, 268, 360, 62, 12, '#0a1628', '#344962') + text(756, 308, fit(cover.field, 312, 26), '#a0b2ca', cover.field, '') : ''}
${box(732, buttonY - 30, 360, 66, 12, '#006b9f', '#006b9f')}
${text(912, buttonY + 12, fit(cover.button, 320, 28), '#ffffff', cover.button, 'font-weight="700" text-anchor="middle"')}
<path d="M912 ${cover.field ? 464 : 394}V500" stroke="#67e8b0" stroke-width="2" stroke-dasharray="6 6"/>
${box(696, 500, 432, 76, 16, '#101f34', '#67e8b0')}
<path d="M724 538l9 9 17-19" fill="none" stroke="#67e8b0" stroke-width="5"/>
${text(768, 548, fit(cover.result, 340, 28), '#f1f5f9', cover.result)}
</svg>`;
}
if (posts.length) await mkdir(new URL('og/blog/', dist), { recursive: true });
for (const post of posts)
  await sharp(Buffer.from(card(post)))
    .png()
    .toFile(fileURLToPath(new URL(`og/blog/${post.slug}-${post.lang}.png`, dist)));

// Read back the build as a crawler gets it; a draft has no page in the live one.
const built = (name) => readFile(new URL(name, dist), 'utf8').catch(() => '');
const gaps = robotsProblems(await built('robots.txt'));
for (const post of allPosts(content)) {
  const prefix = home(post.lang);
  const html = await built(`${prefix}blog/${post.slug}/index.html`);
  if (!html) {
    if (!post.draft) gaps.push(`${prefix}blog/${post.slug}/index.html: brak pliku strony`);
    continue;
  }
  gaps.push(...pageProblems(post, { html, sitemap: await built('sitemap.xml'), rss: await built(`${prefix}blog/rss.xml`), llms: await built('llms.txt') }));
}
for (const lang of ['pl', 'en'])
  for (const [topic, { slug }] of Object.entries(topics)) {
    const own = allPosts(content).filter((p) => p.lang === lang && p.topic === topic);
    const out = own.filter((p) => !p.draft);
    const name = `${home(lang)}blog/kategoria/${slug}/index.html`;
    const html = await built(name);
    if (html) gaps.push(...categoryProblems({ topic, lang, posts: out.length ? out : own, draft: !out.length }, { html, sitemap: await built('sitemap.xml') }));
    else if (out.length) gaps.push(`${name}: brak pliku strony`);
  }
if (gaps.length) {
  console.error(`Zbudowany blog ma braki (${gaps.length}):\n- ${gaps.join('\n- ')}`);
  process.exit(1);
}
