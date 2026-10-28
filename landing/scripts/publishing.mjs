/** Generate social cards and static-host publishing policy after Astro builds. */
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import sharp from 'sharp';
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
const hashes = new Set();
async function inspect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) await inspect(path);
    else if (entry.name.endsWith('.html')) {
      const html = await readFile(path, 'utf8');
      for (const script of html.matchAll(
        /<script\b[^>]*>([\s\S]*?)<\/script>/g,
      ))
        if (script[1])
          hashes.add(
            `'sha256-${createHash('sha256').update(script[1]).digest('base64')}'`,
          );
    }
  }
}
await inspect(dist);
const extra = [...sources].join(' ');
const policy = `default-src 'self'; script-src 'self' ${[...hashes].join(' ')} ${extra}; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${extra}; font-src 'self'; connect-src 'self' ${extra}; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`;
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
const urls = ['', 'en/', 'privacy/', 'en/privacy/'];
await writeFile(
  new URL('sitemap.xml', dist),
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urls.map((path) => `<url><loc>https://sellf.app/${path}</loc>${['pl', 'en', 'x-default'].map((locale) => `<xhtml:link rel="alternate" hreflang="${locale}" href="https://sellf.app/${locale === 'en' ? 'en/' : ''}${path.includes('privacy') ? 'privacy/' : ''}"/>`).join('')}</url>`).join('')}</urlset>`,
);
await writeFile(
  new URL('robots.txt', dist),
  'User-agent: *\nAllow: /\nSitemap: https://sellf.app/sitemap.xml\n',
);
