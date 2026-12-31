/** One scenario, one run: the film with a voice-over, its poster and the pictures for a post, in Polish and English. */
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { adminPanel, baseUrl, resetData, startApp, startStack, stopStack, work } from './tutorial/env.mjs';
import { film, speak } from './tutorial/film.mjs';
import { pion } from './tutorial/pion.mjs';
import { recorder, scale, viewport } from './tutorial/record.mjs';

const slug = process.argv[2];
if (!slug) throw new Error('Usage: bun run tutorial -- <post slug> [pl|en]');
const locales = process.argv[3] ? [process.argv[3]] : ['pl', 'en'];
const { default: scenario } = await import(`../tutorials/${slug}.mjs`);
const assets = resolve(import.meta.dirname, `../public/assets/blog/${slug}`);
// The vertical cut is for social apps, not for the site: it stays among the ignored artifacts.
const target = (locale) =>
  pion ? { video: `${work}/pion/${slug}-${locale}.mp4`, poster: `${work}/pion/${slug}-${locale}.webp` } : { video: `${assets}/film-${locale}.mp4`, poster: `${assets}/film-${locale}.webp` };

// The voice comes first: a missing key should not cost a whole recording.
const voices = {};
const usage = { input: 0, output: 0 };
for (const locale of locales) {
  voices[locale] = [];
  for (const step of scenario.steps) {
    const read = await speak(step.say[locale], locale, `${work}/voice`);
    usage.input += read.usage?.promptTokenCount ?? 0;
    usage.output += read.usage?.candidatesTokenCount ?? 0;
    voices[locale].push(read.pcm);
  }
}

// Before the stack: a missing browser should not leave a database and a panel running.
const browser = await chromium.launch();
const env = startStack();
// The admin-panel test helpers read the environment when they are imported.
Object.assign(process.env, env);
const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
const { acceptAllCookies } = await import('../../admin-panel/tests/helpers/consent.ts');
// The checkout and the panel name the Stripe account behind the test keys; the films show the made-up shop instead.
const Stripe = createRequire(`${adminPanel}/package.json`)('stripe');
const account = await new Stripe(process.env.STRIPE_SECRET_KEY).accounts.retrieve();
const accountNames = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
const stopApp = await startApp(env);
// macOS formats date fields by the system region (day first here), whatever the page language; only a preference of the test browser overrides it.
const region = (verb, ...value) => process.platform === 'darwin' && spawnSync('defaults', [verb, 'chrome-headless-shell', 'AppleLocale', ...value]);
try {
  let filmed = 0;
  for (const locale of locales) {
    // The panel caches a public product page by its slug for 60 s, and the next language reuses the slugs.
    await new Promise((done) => setTimeout(done, Math.max(0, filmed + 60_000 - Date.now())));
    await resetData();
    const owner = { email: 'marta@example.com', password: 'example-password-1' };
    // Right after a reset the auth service can still be restarting and answers 502.
    for (let attempt = 1; ; attempt++) {
      const { data: account, error } = await db.auth.admin.createUser({ ...owner, email_confirm: true });
      if (!error) {
        // The panel gives the first admin role at its own sign-in screen, which the recording skips.
        const admin = await db.from('admin_users').insert({ user_id: account.user.id });
        if (admin.error) throw admin.error;
        break;
      }
      if (!(error.status >= 500) || attempt === 30) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    }
    const data = scenario.data[locale];
    // The panel shows amounts in the shop's currency: a Polish seller sees złoty, an English one dollars.
    // A fresh database has no settings row yet, and the reset just emptied it.
    const shopName = locale === 'pl' ? 'Sklep Ani' : 'Ania’s Shop';
    const shop = await db.from('shop_config').insert({ default_currency: locale === 'pl' ? 'PLN' : 'USD', shop_name: shopName });
    if (shop.error) throw shop.error;
    await scenario.seed(db, data);

    if (locale === 'en') region('write', 'en_US');
    // Vertical cut: order details name the buyer's device, and a headless browser reads as "Bot" there.
    const agent = pion ? { userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version()} Safari/537.36` } : {};
    const context = await browser.newContext({ ...agent, viewport, deviceScaleFactor: scale, locale: locale === 'en' ? 'en-US' : locale, timezoneId: 'Europe/Warsaw', baseURL: baseUrl });
    // A Sellf release published after this branch would open its "New version available" dialog over the panel.
    await context.route('**/api/v1/system/update-check*', (route) => route.fulfill({ status: 503 }));
    // A shop mail is shown on a blank page, and Chromium keeps such a page away from pictures on localhost.
    await context.route('**/auth-email-logo.png', (route) => route.fulfill({ path: `${import.meta.dirname}/../../admin-panel/public/auth-email-logo.png` }));
    // Upright, the empty frame of a product without a picture and icon fills a third of the checkout.
    if (pion) await context.addInitScript(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('div.aspect-video.bg-sf-accent-soft:has(> span:empty) { display: none }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    });
    // The product form previews the address of the recording machine.
    await context.addInitScript(() => new MutationObserver(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return;
      const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); )
        if (/http:\/\/localhost:\d+/.test(node.data) && !node.parentElement.closest('pre, code')) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
    }).observe(document, { subtree: true, childList: true, characterData: true }));
    await context.addInitScript(({ names, shop }) => {
      // Stripe joins the words with non-breaking spaces. Writing only a changed text keeps the observer from waking itself forever.
      const all = names.map((name) => new RegExp(name.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'gi'));
      new MutationObserver(() => {
        if (!document.body) return;
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walk.nextNode()); ) {
          const text = all.reduce((left, name) => left.replace(name, shop), node.data);
          if (text !== node.data) node.data = text;
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    }, { names: accountNames, shop: typeof data.shop === 'string' ? data.shop : shopName });
    const page = await context.newPage();
    page.on('requestfailed', (request) => console.error('failed:', request.url().split(/[?#]/)[0], request.failure()?.errorText));
    await acceptAllCookies(page);
    // The same restarting auth service can refuse the first sign-in.
    for (let attempt = 1; ; attempt++) {
      try {
        await setAuthSession(page, owner.email, owner.password);
        break;
      } catch (error) {
        if (attempt === 30) throw error;
        await new Promise((done) => setTimeout(done, 1000));
      }
    }
    const shotsDir = `${assets}/${locale}`;
    mkdirSync(pion ? `${work}/pion` : shotsDir, { recursive: true });
    const r = recorder(page, { shotsDir, db, columns: scenario.columns });
    const messages = JSON.parse(readFileSync(`${adminPanel}/src/messages/${locale}.json`, 'utf8'));
    const m = (key) => key.split('.').reduce((node, part) => node[part], messages);
    const steps = [];
    for (const [i, step] of scenario.steps.entries()) {
      const signIn = () => setAuthSession(page, owner.email, owner.password);
      await step.run(r, { locale, data, m, signIn, pion }).catch(async (error) => {
        await page.screenshot({ path: `${work}/failure-${locale}.png`, fullPage: true });
        console.error('frames:', page.frames().map((frame) => frame.url().split(/[?#]/)[0]));
        throw new Error(`Step ${i + 1} failed, see ${work}/failure-${locale}.png`, { cause: error });
      });
      steps.push({ events: r.take(), pcm: voices[locale][i], text: step.say[locale], captionsHigh: step.captionsHigh });
    }
    await context.close();
    region('delete');
    filmed = Date.now();

    const { video, poster } = target(locale);
    const seconds = await film(steps, { video, poster, wav: `${work}/voice-${locale}.pcm` });
    console.log(`${locale}: ${video} ${Math.round(seconds)} s, ${(statSync(video).size / 1e6).toFixed(1)} MB`);
    for (const { shot } of pion ? [] : scenario.steps.filter((s) => s.shot)) {
      const { width, height } = await sharp(`${shotsDir}/${shot.name}.webp`).metadata();
      console.log(`<img src="/assets/blog/${slug}/${locale}/${shot.name}.webp" alt="${shot.alt[locale]}" width="${width}" height="${height}" loading="lazy">`);
    }
  }
  console.log(`voice: ${usage.input} text tokens, ${usage.output} audio tokens`);
} finally {
  region('delete');
  await browser.close();
  await scenario.close?.();
  stopApp();
  if (!process.env.KEEP_STACK) stopStack();
}
