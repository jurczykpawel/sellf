/** Static publishing contract for the standalone marketing site. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
for (const [path, lang] of [
  ['index.html', 'pl'],
  ['en/index.html', 'en'],
]) {
  test(`${lang}: complete independent page and search metadata`, () => {
    const html = read(`dist/${path}`);
    assert.match(html, new RegExp(`<html[^>]+lang="${lang}"`));
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1);
    assert.match(html, /rel="canonical"/);
    for (const locale of ['pl', 'en', 'x-default'])
      assert.match(html, new RegExp(`hreflang="${locale}"`));
    for (const section of [
      'features',
      'pricing',
      'deploy-paths',
      'faq',
      'login-wall',
      'subscriptions',
      'tax',
    ])
      assert.match(html, new RegExp(`id="${section}"`));
    assert.match(html, /href="https:\/\/demo.sellf.app"/);
    assert.match(html, /href="https:\/\/docs.sellf.app"/);
    assert.doesNotMatch(
      html,
      /(?:src|href)="(?:\/api\/|\/login|\/store|\/dashboard)/,
    );
    assert.doesNotMatch(html, /href="#"/);
    const canonical = `https://sellf.app/${lang === 'en' ? 'en/' : ''}`;
    assert.match(html, new RegExp(`rel="canonical" href="${canonical}"`));
    assert.match(html, /application\/ld\+json/);
    assert.doesNotMatch(html, /SearchAction/);
    for (const m of html.matchAll(/href="#([^" ]+)"/g))
      assert.ok(html.includes(`id="${m[1]}"`), `missing anchor ${m[1]}`);
    for (const m of html.matchAll(/(?:src|href)="(\/[^"#?]+)"/g)) {
      const asset = m[1];
      if (asset.endsWith('/'))
        assert.ok(
          existsSync(new URL(`../dist${asset}index.html`, import.meta.url)),
          asset,
        );
      else
        assert.ok(
          existsSync(new URL(`../dist${asset}`, import.meta.url)),
          asset,
        );
    }
  });
}
test('publishing files and transport policy', () => {
  assert.match(read('dist/sitemap.xml'), /https:\/\/sellf.app\/en\//);
  assert.match(
    read('dist/robots.txt'),
    /Sitemap: https:\/\/sellf.app\/sitemap.xml/,
  );
  for (const header of [
    'Content-Security-Policy',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Strict-Transport-Security',
  ])
    assert.ok(read('dist/_headers').includes(header));
  assert.ok(existsSync(new URL('../dist/404.html', import.meta.url)));
  for (const lang of ['pl', 'en'])
    assert.ok(existsSync(new URL(`../dist/og-${lang}.png`, import.meta.url)));
});

test('privacy pages and the 404 have explicit indexing policies', () => {
  for (const path of ['privacy/index.html', 'en/privacy/index.html']) {
    const html = read(`dist/${path}`);
    assert.match(html, /rel="canonical"/);
    assert.match(html, /name="robots" content="index, follow"/);
  }
  assert.match(read('dist/404.html'), /name="robots" content="noindex"/);
});

test('the publishing policy covers inline scripts and leaves out JSON-LD, which browsers never run', async () => {
  const { createHash } = await import('node:crypto');
  const policy = read('dist/_headers');
  assert.ok(policy.split('\n').every((line) => line.length <= 2000));
  for (const path of [
    'index.html',
    'en/index.html',
    'privacy/index.html',
    'en/privacy/index.html',
    '404.html',
  ]) {
    const html = read(`dist/${path}`);
    for (const script of html.matchAll(
      /<script\b([^>]*)>([\s\S]*?)<\/script>/g,
    )) {
      if (!script[2]) continue;
      const hash = createHash('sha256').update(script[2]).digest('base64');
      assert.equal(policy.includes(`'sha256-${hash}'`), !script[1].includes('application/ld+json'), path);
    }
    for (const block of html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    ))
      assert.doesNotThrow(() => JSON.parse(block[1]));
  }
});

test('the default artifact has no configured measurement scripts or banner', () => {
  const html = read('dist/index.html');
  assert.doesNotMatch(html, /<div[^>]+data-analytics-config/);
  assert.doesNotMatch(html, /data-analytics-bootstrap/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
});

test('incomplete and non-HTTPS measurement settings fail the publishing build', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const vars of [
    {
      PUBLIC_UMAMI_SCRIPT_URL: 'https://metrics.example.test/script.js',
      PUBLIC_UMAMI_WEBSITE_ID: '',
    },
    {
      PUBLIC_UMAMI_SCRIPT_URL: 'http://metrics.example.test/script.js',
      PUBLIC_UMAMI_WEBSITE_ID: 'example',
    },
    { PUBLIC_GTM_ID: 'wrong-container' },
  ]) {
    const result = spawnSync(process.execPath, ['scripts/publishing.mjs'], {
      cwd: new URL('../', import.meta.url),
      env: {
        ...process.env,
        PUBLIC_ANALYTICS_ENABLED: 'true',
        PUBLIC_UMAMI_SCRIPT_URL: '',
        PUBLIC_UMAMI_WEBSITE_ID: '',
        PUBLIC_GTM_ID: '',
        ...vars,
      },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /Set both Umami variables|Analytics origins require HTTPS|Invalid PUBLIC_GTM_ID/,
    );
  }
});
