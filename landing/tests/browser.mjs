/** Local-only browser checks. Run only after acquiring the shared browser slot. */
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { chromium, webkit, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
const base = process.env.LANDING_URL || 'http://127.0.0.1:4404';
const artifacts = new URL('../artifacts/', import.meta.url);
await mkdir(artifacts, { recursive: true });
const profile = `/private/tmp/sellf-w104-chrome-${process.pid}`;
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chrome',
  headless: true,
  viewport: { width: 1440, height: 900 },
  recordVideo: { dir: new URL('video/', artifacts).pathname },
});
const results = [];
try {
  // First visit with an empty cache and slow fonts: the real faces arrive and the text stays in place.
  const blog = await context.newPage();
  await blog.route('**/*.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await blog.addInitScript(() => {
    window.shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.shift += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await blog.goto(base + '/blog/');
  await blog.waitForFunction(() => ['Geist', 'DM Sans'].every((family) => [...document.fonts].some((f) => f.family.replaceAll('"', '') === family && f.status === 'loaded')));
  await blog.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 100))));
  const text = await blog.evaluate(() => {
    const width = (family) => {
      const el = document.createElement('span');
      el.style.cssText = `position:absolute;font:700 40px ${family}`;
      el.textContent = 'Blog Sellfa';
      document.body.append(el);
      return el.getBoundingClientRect().width;
    };
    const main = document.querySelector('main');
    main.insertAdjacentHTML('beforeend', '<div class="prose"><p>a</p><ol><li>b</li><li>c</li></ol><ul><li>d</li></ul><p>e</p></div>');
    const style = (selector) => getComputedStyle(main.querySelector(`.prose ${selector}`));
    return {
      shift: window.shift,
      swapped: width('Geist, Arial') !== width('Arial'),
      ol: style('ol').listStyleType,
      ul: style('ul').listStyleType,
      after: parseFloat(style('ol').marginBottom),
      between: parseFloat(style('li + li').marginTop),
    };
  });
  assert.deepEqual([text.ol, text.ul, text.swapped], ['decimal', 'disc', true], 'numbered steps in the real font');
  assert.ok(text.after >= 20 && text.between >= 12, 'steps have room');
  assert.ok(text.shift < 0.02, `layout shift ${text.shift}`);
  results.push({ blog: true, ...text });
  await blog.close();
  for (const [lang, path] of [
    ['pl', '/'],
    ['en', '/en/'],
  ]) {
    for (const width of [1440, 390]) {
      const page = await context.newPage();
      const errors = [];
      const external = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('response', (response) => {
        if (response.status() >= 400)
          errors.push(`${response.status()} ${response.url()}`);
      });
      await page.route('**/*', async (route) => {
        if (!route.request().url().startsWith(base)) {
          external.push(route.request().url());
          await route.abort();
        } else await route.continue();
      });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(base + path);
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        'horizontal overflow',
      );
      await page.screenshot({
        path: new URL(`${lang}-${width}-hero.png`, artifacts).pathname,
      });
      // Load below-the-fold images before taking the complete page capture.
      await page.locator('#start').scrollIntoViewIfNeeded();
      await page.evaluate(() =>
        Promise.all(
          [...document.images].map(async (img) => {
            img.loading = 'eager';
            await img.decode().catch(() => {});
          }),
        ),
      );
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await page.screenshot({
        path: new URL(`${lang}-${width}-full.png`, artifacts).pathname,
        fullPage: true,
      });
      for (const section of ['pricing', 'deploy-paths', 'checkout', 'faq']) {
        await page
          .locator('#' + section)
          .evaluate((el) =>
            el.scrollIntoView({ block: 'start', behavior: 'instant' }),
          );
        await page.screenshot({
          path: new URL(`${lang}-${width}-${section}.png`, artifacts).pathname,
        });
      }
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      assert.deepEqual(
        axe.violations.map((v) => ({
          id: v.id,
          nodes: v.nodes.map((n) => n.target),
        })),
        [],
      );
      await page.locator('#revenue').focus();
      await page.locator('#revenue').press('End');
      await expect
        .poll(async () =>
          (await page.locator('[data-fee="sellf"]').textContent()).replace(
            /\D/g,
            '',
          ),
        )
        .toBe('3400');
      await page.locator('#faq summary').first().click();
      await expect(page.locator('#faq details').first()).toHaveAttribute(
        'open',
        '',
      );
      await page.locator('.theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      const light = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      assert.deepEqual(
        light.violations.map((v) => v.id),
        [],
      );
      await page.screenshot({
        path: new URL(`${lang}-${width}-light.png`, artifacts).pathname,
      });
      await page.locator('.theme-toggle').click();
      await page.evaluate(() => document.activeElement?.blur());
      await page.keyboard.press('Tab');
      // Test the skip link directly from a clean document focus sequence.
      await page.reload();
      const restoredRevenue = Number(
        await page.locator('#revenue').inputValue(),
      );
      await expect
        .poll(async () =>
          (await page.locator('#revenue-output').textContent()).replace(
            /\D/g,
            '',
          ),
        )
        .toBe(String(restoredRevenue));
      await page.keyboard.press('Tab');
      await expect(page.locator('.skip-link')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#main-content')).toBeFocused();
      const focusOrder = new Set();
      for (let n = 0; n < 150; n++) {
        await page.keyboard.press('Tab');
        const focus = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return null;
          const r = el.getBoundingClientRect();
          return {
            key: [
              ...document.querySelectorAll('a,button,input,summary'),
            ].indexOf(el),
            width: r.width,
            height: r.height,
            left: r.left,
            right: r.right,
          };
        });
        if (!focus) continue;
        if (focusOrder.has(focus.key)) break;
        assert.ok(
          focus.width > 0 &&
            focus.height > 0 &&
            focus.left >= 0 &&
            focus.right <= width + 1,
          'keyboard focus stays visible',
        );
        focusOrder.add(focus.key);
      }
      assert.ok(focusOrder.size >= 35, 'keyboard reaches the complete page');

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.addStyleTag({ content: 'html{font-size:200%}' });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        'zoom overflow',
      );
      for (const section of ['fee-comparison', 'technology']) {
        await page
          .locator('#' + section)
          .evaluate((el) =>
            el.scrollIntoView({ block: 'start', behavior: 'instant' }),
          );
        await page.screenshot({
          path: new URL(`${lang}-${width}-${section}-zoom.png`, artifacts)
            .pathname,
        });
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      results.push({
        lang,
        width,
        axe: axe.violations.length,
        lightAxe: light.violations.length,
        consoleErrors: errors,
        externalRequests: external,
      });
      await page.close();
    }
  }
  for (const fontState of [
    'normal',
    'missing',
    'delayed',
    'heading-first',
    'body-first',
  ]) {
    const fontPage = await context.newPage();
    await fontPage.setViewportSize({ width: 390, height: 844 });
    await fontPage.route('**/*.woff2', async (route) => {
      if (fontState === 'missing') return route.abort();
      const delay =
        fontState === 'delayed' ||
        (fontState === 'heading-first' &&
          route.request().url().includes('dm-sans')) ||
        (fontState === 'body-first' && route.request().url().includes('geist'));
      if (delay) await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });
    await fontPage.goto(base);
    await fontPage.evaluate(() => document.fonts.ready);
    for (const size of ['20px', '24px', '200%']) {
      await fontPage.addStyleTag({ content: `html{font-size:${size}}` });
      assert.equal(
        await fontPage.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        `Chrome ${fontState} ${size}`,
      );
    }
    results.push({
      engine: 'chrome',
      width: 390,
      fontState,
      textSizes: ['20px', '24px', '200%'],
      overflow: false,
    });
    await fontPage.close();
  }
  const page = await context.newPage();
  await page.goto(base + '/does-not-exist/');
  assert.equal(
    (await page.request.get(base + '/does-not-exist/')).status(),
    404,
  );
  await page.close();
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
// Phone menu: touch and keyboard, both languages, narrowest common widths.
const phone = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [lang, root, names] of [
    ['pl', '/', ['Funkcje', 'Licencje', 'Blog', 'Dokumentacja', 'GitHub ↗']],
    ['en', '/en/', ['Features', 'Pricing', 'Blog', 'Docs', 'GitHub ↗']],
  ]) {
    for (const width of [320, 390]) {
      const ctx = await phone.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
      const button = page.getByRole('button', { name: 'Menu' });
      const menu = page.locator('#site-menu');
      const open = async (state) => {
        await expect(menu)[state ? 'toBeVisible' : 'toBeHidden']();
        await expect(button).toHaveAttribute('aria-expanded', String(state));
      };
      const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `header overflow ${lang} ${width}`);
      for (const path of [root, `${root}blog/`]) {
        await page.goto(base + path);
        await fits();
        await open(false);
        const header = await page.locator('.site-header').boundingBox();
        assert.ok(header.height <= 90, `header stays in one row, has ${header.height}px`);
        await button.tap();
        await open(true);
        await fits();
        assert.deepEqual(await menu.getByRole('link').allTextContents(), names);
        for (const target of [button, ...(await menu.getByRole('link').all())]) {
          const box = await target.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44, `touch target ${box.width}x${box.height}`);
          assert.ok(box.x >= 0 && box.x + box.width <= width, 'inside the screen');
        }
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
        assert.deepEqual(axe.violations.map((v) => v.id), []);
        await button.tap();
        await open(false);

        await button.focus();
        await page.keyboard.press('Enter');
        await open(true);
        for (const name of names) {
          await page.keyboard.press('Tab');
          await expect(menu.getByRole('link', { name, exact: true })).toBeFocused();
        }
        await page.keyboard.press('Escape');
        await open(false);
        await expect(button).toBeFocused();

        // Choosing a link closes the menu and lands on the section, from the same page and from another.
        await button.tap();
        await menu.getByRole('link', { name: names[1], exact: true }).tap();
        await page.waitForURL(`${base}${root}#pricing`);
        await open(false);
        await expect(page.locator('#pricing h2').first()).toBeInViewport();
      }
      await page.goto(base + root);
      await button.tap();
      await page.setViewportSize({ width: 1200, height: 844 });
      await expect(button).toBeHidden();
      for (const name of names) await expect(page.locator('.main-nav').getByRole('link', { name, exact: true })).toBeVisible();
      assert.equal(await menu.evaluate((el) => el.matches(':popover-open')), false, 'closed when the screen gets wide');
      assert.deepEqual(errors, []);
      results.push({ menu: true, lang, width });
      await ctx.close();
    }
  }
} finally {
  await phone.close();
}
// WebKit, no-JS and delayed/unavailable font states share the same local artifact.
const wk = await webkit.launch({ headless: true });
try {
  for (const width of [390, 760, 1440]) {
    for (const fontState of [
      'normal',
      'missing',
      'delayed',
      'heading-first',
      'body-first',
    ]) {
      const ctx = await wk.newContext({ viewport: { width, height: 900 } });
      if (fontState === 'missing')
        await ctx.route('**/*.woff2', (route) => route.abort());
      if (fontState === 'delayed')
        await ctx.route('**/*.woff2', async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 300));
          await route.continue();
        });
      if (fontState === 'heading-first' || fontState === 'body-first') {
        await ctx.route('**/*.woff2', async (route) => {
          const delayed = fontState === 'heading-first' ? 'dm-sans' : 'geist';
          if (route.request().url().includes(delayed))
            await new Promise((resolve) => setTimeout(resolve, 300));
          await route.continue();
        });
      }
      const page = await ctx.newPage();
      await page.goto(base);
      await page.evaluate(() => document.fonts.ready);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      for (const size of ['20px', '24px', '200%']) {
        await page.addStyleTag({ content: `html{font-size:${size}}` });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          ),
          false,
          `WebKit ${width} ${fontState} ${size}`,
        );
      }
      results.push({ engine: 'webkit', width, fontState, overflow: false });
      await ctx.close();
    }
  }
  const ctx = await wk.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const page = await ctx.newPage();
  await page.goto(base);
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('#faq summary').first()).toBeVisible();
  await page.locator('#faq summary').first().click();
  await expect(page.locator('#faq details').first()).toHaveAttribute(
    'open',
    '',
  );
  results.push({
    engine: 'webkit',
    javaScript: false,
    content: true,
    faq: true,
  });
  await ctx.close();
} finally {
  await wk.close();
}
await writeFile(
  new URL('browser-results.json', artifacts),
  JSON.stringify(results, null, 2),
);
console.log(JSON.stringify(results, null, 2));
