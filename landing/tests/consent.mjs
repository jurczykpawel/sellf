/** Tests analytics against local fixtures, without contacting any remote service. */
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const requests = [];
const results = [];
try {
  for (const host of ['sellf.app', 'preview.pages.dev', 'localhost']) {
    const ctx = await browser.newContext();
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === 'metrics.example.test') {
        requests.push('umami');
        await route.fulfill({
          contentType: 'text/javascript',
          body: 'window.umami={track:(event,data)=>{(window.testEvents??=[]).push({event,...data})}}',
        });
        return;
      }
      if (url.hostname === 'www.googletagmanager.com') {
        requests.push('gtm');
        await route.fulfill({
          contentType: 'text/javascript',
          body: 'window.testGtm=true;',
        });
        return;
      }
      assert.equal(url.hostname, host);
      const path = url.pathname.endsWith('/')
        ? `${url.pathname}index.html`
        : url.pathname;
      const file = new URL(
        `../artifacts/analytics-dist${path}`,
        import.meta.url,
      );
      const contentType = path.endsWith('.html')
        ? 'text/html'
        : path.endsWith('.js')
          ? 'text/javascript'
          : path.endsWith('.css')
            ? 'text/css'
            : path.endsWith('.woff2')
              ? 'font/woff2'
              : path.endsWith('.svg')
                ? 'image/svg+xml'
                : 'application/octet-stream';
      await route.fulfill({ contentType, body: await readFile(file) });
    });
    const page = await ctx.newPage();
    await page.goto(`https://${host}/`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#consent-dialog')).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    assert.deepEqual(
      axe.violations.map((item) => item.id),
      [],
    );
    assert.equal(requests.length, 0);
    await page.locator('[data-consent="reject"]').click();
    assert.equal(requests.length, 0);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#consent-dialog')).not.toBeVisible();
    await page.locator('[data-open-consent]').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#consent-dialog')).not.toBeVisible();
    await expect(page.locator('[data-open-consent]')).toBeFocused();
    await page.locator('[data-open-consent]').click();
    await page.locator('#consent-analytics').check();
    await page.locator('[data-consent="save"]').click();
    if (host === 'sellf.app') {
      await expect.poll(() => requests.length).toBe(1);
      assert.deepEqual(requests, ['umami']);
      await page.locator('[data-open-consent]').click();
      await page.locator('[data-consent="accept"]').click();
      await expect.poll(() => requests.length).toBe(2);
      assert.deepEqual(requests, ['umami', 'gtm']);
      // Prevent navigation while preserving the CTA event listener.
      await page
        .locator('[data-cta="hero-demo"]')
        .evaluate((el) =>
          el.addEventListener('click', (event) => event.preventDefault()),
        );
      await page.locator('[data-cta="hero-demo"]').click();
      const events = await page.evaluate(() => ({
        umami: window['testEvents'],
        layer: window.dataLayer.map((item) =>
          Array.isArray(item) || typeof item.length === 'number'
            ? Array.from(item)
            : item,
        ),
      }));
      const client = events.umami.find((e) => e.event === 'cta_click');
      const server = events.layer.find((e) => e.event === 'cta_click');
      assert.equal(client.event_id, server.event_id);
      assert.equal(client.name, 'hero-demo');
      assert.equal(events.layer[0][2].ad_storage, 'denied');
      await page.locator('[data-open-consent]').click();
      await Promise.all([
        page.waitForEvent('load'),
        page.locator('[data-consent="reject"]').click(),
      ]);
      await page.waitForLoadState('networkidle');
      assert.equal(requests.length, 2, 'revocation must stop loading trackers');
      results.push({
        host,
        preConsent: 0,
        analyticsOnly: ['umami'],
        acceptAll: ['umami', 'gtm'],
        sharedEventId: true,
        revoked: true,
      });
    } else {
      await page.locator('[data-open-consent]').click();
      await page.locator('[data-consent="accept"]').click();
      await page.waitForLoadState('networkidle');
      assert.equal(requests.length, 0);
      results.push({ host, trackingRequests: 0, consentUI: true });
    }
    requests.length = 0;
    await ctx.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  new URL('../artifacts/consent-results.json', import.meta.url),
  JSON.stringify(results, null, 2),
);
console.log(JSON.stringify(results, null, 2));
