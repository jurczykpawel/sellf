/**
 * Buyer's course: Start page and one lesson at a time, own products and accounts.
 * With SHOTS_DIR (and FILM_FILE) set it also saves the review screenshots.
 *
 * @see src/app/[locale]/p/[slug]/components/CourseView.tsx
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createTestAdmin, createTestUser, setAuthSession, supabaseAdmin as db } from './helpers/admin-auth';
import { checkAccessibility } from './helpers/axe';
import { acceptAllCookies } from './helpers/consent';
import { CANARY, IMAGE_URL, courseFixture } from './helpers/course-fixture';

test.describe.configure({ mode: 'serial' });

const run = randomUUID().slice(0, 8);
const TOKEN = 'dGFrZW9z.Y291cnNl';
const NAME = 'TakeOS · Wczesny dostęp';
let buyer: Awaited<ReturnType<typeof createTestUser>>;
let stranger: Awaited<ReturnType<typeof createTestUser>>;
let admin: Awaited<ReturnType<typeof createTestAdmin>>;
const products: string[] = [];

async function product(key: string, content_config: object, extra: Record<string, unknown> = {}, access: Record<string, unknown> | null = {}) {
  const slug = `course-${key}-${run}`;
  const created = await db.from('products').insert({ name: NAME, description: 'Skill do Claude Code i Codex, który tworzy pionowe rolki w stylu Twojej marki.', icon: '🎬',
    slug, price: 49, currency: 'PLN', is_active: true, content_delivery_type: 'content', content_config, ...extra }).select('id').single();
  expect(created.error).toBeNull();
  products.push(created.data!.id);
  if (access) expect((await db.from('user_product_access').insert({ product_id: created.data!.id, user_id: buyer.userId, ...access })).error).toBeNull();
  return { id: created.data!.id as string, slug };
}

let main: { id: string; slug: string };

test.beforeAll(async () => {
  buyer = await createTestUser('course-buyer');
  stranger = await createTestUser('course-stranger');
  admin = await createTestAdmin('course-admin');
  main = await product('main', courseFixture(), { issue_license_on_purchase: true, license_tier: 'registered', seller_id: admin.userId });
  expect((await db.from('issued_licenses').insert({ seller_id: admin.userId, original_seller_id: admin.userId, product_id: main.id, email: buyer.email, user_id: buyer.userId,
    order_id: `free_${buyer.userId}_${main.id}`, kid: 'kid-fixture', license_key: TOKEN, issuance_source: 'purchase' })).error).toBeNull();
});

test.afterAll(async () => {
  await db.from('issued_licenses').delete().in('product_id', products);
  await db.from('payment_transactions').delete().in('product_id', products);
  await db.from('user_product_access').delete().in('product_id', products);
  await db.from('products').delete().in('id', products);
  await buyer?.cleanup();
  await stranger?.cleanup();
  await admin?.cleanup();
});

async function signIn(page: Page, who: { email: string; password: string } = buyer) {
  page.on('console', message => { if (message.type() === 'error') console.log('CONSOLE', message.text().slice(0, 900)); });
  // Film and image come from a stand-in: no public network.
  const film = process.env.FILM_FILE ? readFileSync(process.env.FILM_FILE) : '';
  await page.route(/^https:\/\/(media\.example\.test|vz-course\.b-cdn\.net)\//, route => route.fulfill(route.request().url() === IMAGE_URL
    ? { contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="690" height="140">${['#ffe2aa', '#ec957d', '#204099', '#116d98'].map((c, i) => `<rect x="${i * 172.5}" width="172.5" height="140" fill="${c}"/>`).join('')}</svg>` }
    : { contentType: 'video/mp4', body: film }));
  await acceptAllCookies(page);
  await setAuthSession(page, who.email, who.password);
}

const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
const toc = (page: Page) => page.getByRole('navigation', { name: 'Spis lekcji' });
const open = (page: Page, query = '', slug = main.slug) => page.goto(`/pl/p/${slug}${query}`);

test('Start shows the key, the first step and numbered lessons; hidden material is sent nowhere', async ({ page }) => {
  await signIn(page);
  const response = await open(page);
  await expect(h1(page)).toHaveText(NAME);
  await expect(page.getByText(TOKEN)).toBeVisible();
  await expect(page.getByRole('link', { name: /Zacznij: Instalacja TakeOS/ })).toBeVisible();
  await expect(page.locator('main section h2')).toHaveText(['Zacznij tutaj', 'Kurs']);
  await expect(page.locator('main section a').nth(3)).toContainText(/04\s*Moduł 1\. Temat i haczyk\s*5 min/);
  await expect(page.locator('article')).toHaveCount(0);
  expect(await response!.text()).not.toContain(CANARY);
  const rsc = await page.request.get(`/pl/p/${main.slug}`, { headers: { RSC: '1' } });
  expect(await rsc.text()).not.toContain(CANARY);
  const api = await page.request.get(`/api/public/products/${main.slug}/content`);
  expect(await api.text()).not.toContain(CANARY);
  expect((await api.json()).product.content_config.sections).toHaveLength(4);
});

test('a lesson link opens that lesson; moving around keeps history and asks the server nothing', async ({ page }) => {
  await signIn(page);
  await open(page, '?lesson=rolka&payment=failed&return_url=%2Fx');
  await expect(h1(page)).toHaveText('Pierwsza rolka w kolorach Twojej marki');
  await expect(page.getByText('Lekcja 3 z 9')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(1);
  await expect(page.locator('article > p').first()).toHaveText('Zacznij tutaj·Lekcja 3 z 9·1 min czytania');
  await expect(page.locator('article').getByText('webaim.org', { exact: true })).toBeVisible();
  await expect(page.locator('article h2')).toHaveText(['Jak kolory zmieniają ten sam kadr', 'Prompt', 'Sprawdź kontrast kolorów', 'Pobierz paletę kolorów']);
  // The last text is named like the lesson, so its own headings sit right under the H1.
  await expect(page.locator('article h3')).toHaveText(['Wybierz styl', 'Sprawdź kadr']);
  await expect(page.locator('article').getByRole('heading', { name: 'Pierwsza rolka w kolorach Twojej marki' })).toHaveCount(1);
  await expect(toc(page).getByRole('link', { name: /Pierwsza rolka/ })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('playerstack-embed')).toHaveCount(1);

  await page.getByText('W tej lekcji').click();
  await page.getByRole('link', { name: 'Sprawdź kadr', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sprawdź kadr' })).toBeInViewport();

  const requests: string[] = [];
  page.on('request', request => { if (/\/api\/public\/products\/|[?&]_rsc=/.test(request.url())) requests.push(request.url()); });
  const next = page.getByRole('link', { name: /Następna/ });
  await expect(next).toHaveAttribute('href', `/pl/p/${main.slug}?lesson=m1`);
  await next.click();
  await expect(h1(page)).toHaveText('Moduł 1. Temat i haczyk');
  await expect(h1(page)).toBeFocused();
  await expect(h1(page)).toBeInViewport();
  await expect(page.getByTestId('playerstack-embed')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/pl/p/${main.slug}\\?lesson=m1$`));
  await page.getByRole('link', { name: /Poprzednia/ }).click();
  await expect(page.getByText('Lekcja 3 z 9')).toBeVisible();
  await toc(page).getByRole('link', { name: 'Start' }).click();
  await expect(h1(page)).toHaveText(NAME);
  await page.goBack();
  await expect(page.getByText('Lekcja 3 z 9')).toBeVisible();
  await page.goBack();
  await expect(h1(page)).toHaveText('Moduł 1. Temat i haczyk');
  await page.goForward();
  await expect(page.getByText('Lekcja 3 z 9')).toBeVisible();
  expect(requests).toEqual([]);

  const [tab] = await Promise.all([page.context().waitForEvent('page'), toc(page).getByRole('link', { name: /Instalacja/ }).click({ modifiers: ['ControlOrMeta'] })]);
  await expect(tab).toHaveURL(/\?lesson=instalacja$/);
  await expect(page.getByText('Lekcja 3 z 9')).toBeVisible();
  await tab.close();
});

test('the language switch keeps the lesson or says why it cannot', async ({ page }) => {
  await signIn(page);
  await open(page, '?lesson=rolka');
  const language = page.getByRole('navigation', { name: 'Język lekcji' });
  await language.getByRole('link', { name: 'EN' }).click();
  await expect(h1(page)).toHaveText('Your first reel in your brand colours');
  await expect(page.locator('article h1')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveURL(/\?lang=en&lesson=rolka$/);
  await open(page, '?lesson=m6');
  await language.getByRole('link', { name: 'EN' }).click();
  await expect(h1(page)).toHaveText(NAME);
  await expect(page.getByRole('status').filter({ hasText: 'Tej lekcji nie ma jeszcze po angielsku.' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Installing TakeOS/ }).first()).toBeVisible();
  await open(page, '?lesson=nie-ma-takiej');
  await expect(page.getByText('Nie ma takiej lekcji. Wybierz lekcję z listy.')).toBeVisible();

  const full = courseFixture();
  const english = await product('en-only', { content_items: full.content_items.filter(item => item.id.startsWith('en-')), sections: full.sections.slice(2) });
  await open(page, '', english.slug);
  await expect(page.getByText('Nie ma jeszcze lekcji po polsku')).toBeVisible();
  await page.getByRole('link', { name: 'Pokaż lekcje po angielsku' }).click();
  await expect(page.getByRole('link', { name: /Installing TakeOS/ }).first()).toBeVisible();

  const polish = await product('pl-only', { content_items: full.content_items.filter(item => !item.id.startsWith('en-')), sections: full.sections.slice(0, 2) });
  await open(page, '', polish.slug);
  await expect(h1(page)).toHaveText(NAME);
  await expect(language).toHaveCount(0);

  const hidden = await product('hidden', { content_items: [{ ...full.content_items[0], is_active: false }], sections: [{ id: 's', lang: 'pl', title: 'S', lessons: [{ id: 'l', title: 'L', item_ids: [full.content_items[0].id] }] }] });
  await open(page, '', hidden.slug);
  await expect(page.getByText('Nie ma jeszcze opublikowanych lekcji')).toBeVisible();
});

test('keyboard reaches a lesson and copying the prompt works with a 44px button', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await signIn(page);
  await open(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Pomiń spis lekcji' })).toBeFocused();
  const link = toc(page).getByRole('link', { name: /Pierwsza rolka/ });
  for (let i = 0; i < 15 && !await link.evaluate(node => node === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(h1(page)).toBeFocused();
  const copy = page.getByRole('button', { name: 'Kopiuj' });
  expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await copy.click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Przygotuj trzy palety');
  await expect(page.locator('article img[alt="Kolory pierwszego kadru"]')).toHaveAttribute('referrerpolicy', 'no-referrer');
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`Start and lesson pass axe without sideways scroll (${theme}, ${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await signIn(page);
      await page.addInitScript(value => localStorage.setItem('sf_theme', value), theme);
      for (const [name, query] of [['start', ''], ['lekcja', '?lesson=rolka']]) {
        await open(page, query);
        await expect(h1(page)).toBeVisible();
        if (query) {
          await expect(page.getByText('W tej lekcji')).toBeVisible();
          await expect(page.getByTestId('playerstack-embed')).toBeAttached();
          if (width === 390) {
            await expect(toc(page)).toHaveCount(0);
            await page.locator('summary', { hasText: 'Spis lekcji' }).click();
            await toc(page).locator('a[aria-current=page]').click();
            await expect(toc(page)).toHaveCount(0);
            await expect(h1(page)).toBeFocused();
            await page.locator('summary', { hasText: 'Spis lekcji' }).click();
            await toc(page).getByRole('link', { name: /Ustawienia/ }).click();
            await expect(h1(page)).toHaveText('Ustawienia przed pierwszą rolką');
            await expect(toc(page)).toHaveCount(0);
            await page.goBack();
            await expect(page.getByTestId('playerstack-embed')).toBeAttached();
          }
        }
        await checkAccessibility(page, { excludeSelectors: ['#cc-main', 'player-stack'] });
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        if (process.env.SHOTS_DIR) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await expect.poll(() => page.locator('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete))).toBe(true);
          await page.screenshot({ path: `${process.env.SHOTS_DIR}/${name}-${width}-${theme}.png`, fullPage: true, animations: 'disabled' });
        }
      }
    });
  }
}

test('a 200 character title wraps at 320px', async ({ page }) => {
  const long = 'Bardzodługitytułbezprzerw'.repeat(8);
  const config = courseFixture();
  config.sections[0].title = long.slice(0, 100);
  config.sections[0].lessons[2].title = long;
  const wide = await product('long', config, { name: long });
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page);
  for (const query of ['', '?lesson=rolka', '?lesson=ustawienia']) {
    await open(page, query, wide.slug);
    await expect(h1(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), query).toBeLessThanOrEqual(0);
  }
});

test('bundle parts, event date, expiry and an unreadable layout', async ({ page }) => {
  await signIn(page);
  const part = await product('part', { content_items: [] });
  const bundle = await product('bundle', courseFixture(), { is_bundle: true });
  expect((await db.from('bundle_items').insert({ bundle_product_id: bundle.id, component_product_id: part.id })).error).toBeNull();
  await open(page, '', bundle.slug);
  await expect(page.getByTestId('bundle-includes').getByRole('link')).toHaveAttribute('href', `/pl/p/${part.slug}`);

  const event = await product('event', courseFixture(), { event_mode: true, vat_exempt: true });
  const session = await db.from('product_sessions').insert({ product_id: event.id, starts_at: '2099-06-01T12:00:00Z', timezone: 'Europe/Warsaw', title: 'Spotkanie czerwcowe', capacity: 10, online_url: 'https://meet.example.test/x' }).select('id').single();
  expect(session.error).toBeNull();
  const tier = await db.from('product_price_tiers').insert({ session_id: session.data!.id, price: 49, sort: 0 });
  expect(tier.error).toBeNull();
  const order = await db.rpc('place_order', { p_order: { product_id: event.id, currency: 'PLN', customer_email: buyer.email, session_id: `cs_test_${run}event`, metadata: { event_ip: `seed-${run}` } },
    p_lines: [{ product_id: event.id, item_type: 'main_product', product_name: NAME, quantity: 1, unit_price: 49, total_price: 49, discounted_total: 49, currency: 'PLN', session_id: session.data!.id }] });
  expect(order.error).toBeNull();
  expect((await db.from('payment_transactions').update({ status: 'completed', user_id: buyer.userId }).eq('product_id', event.id)).error).toBeNull();
  expect((await db.from('seat_reservations').update({ status: 'confirmed' }).eq('session_id', session.data!.id)).error).toBeNull();
  await open(page, '', event.slug);
  await expect(page.getByRole('heading', { name: 'Spotkanie czerwcowe' })).toBeVisible();

  const expired = await product('expired', courseFixture(), {}, { access_granted_at: '2020-01-01T00:00:00Z', access_expires_at: '2020-02-01T00:00:00Z' });
  const gone = await open(page, '?lesson=rolka', expired.slug);
  expect(await gone!.text()).not.toContain('Instalacja TakeOS');
  await expect(page.locator('article')).toHaveCount(0);

  const broken = courseFixture();
  broken.sections[0].lessons[0].item_ids.push('brak-takiego');
  const unreadable = await product('broken', broken);
  await open(page, '?lesson=rolka', unreadable.slug);
  await expect(page.getByRole('button', { name: 'Odśwież stronę' })).toBeVisible();
  await expect(page.getByText('Nie możemy teraz wyświetlić lekcji tego kursu.')).toBeVisible();
  const api = await page.request.get(`/api/public/products/${unreadable.slug}/content`);
  expect((await api.json()).product.content_config).toEqual({ course_error: true });
});

test('a visitor without access gets no lesson title, the admin preview sees what the buyer sees', async ({ page, browser }) => {
  await signIn(page, stranger);
  const refused = await open(page, '?lesson=rolka');
  expect(await refused!.text()).not.toContain('Instalacja TakeOS');
  await expect(page.getByText('Pierwsza rolka w kolorach')).toHaveCount(0);
  expect((await page.request.get(`/api/public/products/${main.slug}/content`)).status()).toBe(403);

  const context = await browser.newContext();
  const preview = await context.newPage();
  await signIn(preview, admin);
  const response = await open(preview, '?preview=1&lesson=rolka');
  await expect(preview.getByText('Lekcja 3 z 9')).toBeVisible();
  await expect(preview.getByText('Tryb podglądu')).toBeVisible();
  expect(await response!.text()).not.toContain(CANARY);
  await expect(preview.getByRole('link', { name: /Następna/ })).toHaveAttribute('href', `/pl/p/${main.slug}?preview=1&lesson=m1`);
  await context.close();
});

test('a flat list keeps the plain screen', async ({ page }) => {
  const { content_items } = courseFixture();
  const flat = await product('flat', { content_items: content_items.slice(0, 5), sections: [] });
  await signIn(page);
  await open(page, '?lesson=rolka', flat.slug);
  await expect(page.locator('main h3')).toHaveCount(5);
  await expect(page.getByRole('navigation', { name: 'Spis lekcji' })).toHaveCount(0);
});
