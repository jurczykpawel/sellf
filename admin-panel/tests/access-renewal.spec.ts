/** Buyer and seller screens with local Stripe Elements and the real order and grant RPCs. */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import pl from '@/messages/pl.json';
import { createTestAdmin, createTestUser, setAuthSession, supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { courseFixture } from './helpers/course-fixture';
import { openFormSection } from './helpers/product-form';
import dispute from './fixtures/stripe/charge_dispute_created_needs_response.json';

test.setTimeout(90000);
const ago = (days: number) => new Date(Date.now() - 86400000 * days).toISOString();
const name = 'Nagranie webinaru „Pierwsza automatyzacja”';
const products: string[] = [];
let buyer: Awaited<ReturnType<typeof createTestUser>>;
let seller: Awaited<ReturnType<typeof createTestAdmin>>;
test.beforeEach(async ({ page }) => {
  seller = await createTestAdmin('renew-seller');
  buyer = await createTestUser('renew-buyer');
  await acceptAllCookies(page);
  await page.route('https://js.stripe.com/**', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
});
test.afterEach(async () => {
  for (const table of ['issued_licenses', 'user_product_access', 'payment_transactions', 'products'])
    await db.from(table).delete().in(table === 'products' ? 'id' : 'product_id', products).throwOnError();
  products.length = 0;
  await buyer.cleanup();
  await seller.cleanup();
});

async function product(extra: object = {}, grant: object | null = {}) {
  const id = randomUUID(), slug = 'renew-' + id, access = randomUUID();
  await db.from('products').insert({ id, slug, name, description: 'Kurs wideo', price: 0, currency: 'PLN', vat_exempt: true,
    seller_id: seller.userId, is_active: true, auto_grant_duration_days: 30, available_until: ago(1),
    renewal_enabled: true, renewal_price: 49, renewal_after_sale: true, content_delivery_type: 'content',
    content_config: { ...courseFixture(), localized: { en: { name: 'Webinar recording' } } }, ...extra }).throwOnError();
  products.push(id);
  if (grant) await db.from('user_product_access').insert({ id: access, product_id: id, user_id: buyer.userId, grant_source: 'manual',
    access_granted_at: ago(31), access_expires_at: ago(1), ...grant }).throwOnError();
  return { id, slug, access, url: '/pl/checkout/' + slug + '/renew' };
}
type Item = Awaited<ReturnType<typeof product>>;
const signIn = (page: Page) => setAuthSession(page, buyer.email, buyer.password);
const offer = (page: Page) => page.getByRole('link', { name: /Przedłuż na 30 dni za 49\s*zł/ });

async function stripe(page: Page, item: Item, mode: 'pay' | 'pending' | 'changed' | 'disabled' | 'net' | 'processing' | 'unavailable') {
  const sid = 'cs_test_' + item.id.replaceAll('-', '');
  const amount = mode === 'net' ? 6027 : 4900;
  await page.addInitScript(({ sid, amount, item }) => {
    const session = { id: sid, currency: 'pln', email: null, lineItems: [], status: { type: 'open' },
      total: { total: { minorUnitsAmount: amount, amount: (amount / 100).toFixed(2) } } };
    const success = async () => ({ type: 'success', session });
    Object.assign(window, { Stripe: Object.assign(() => ({
      elements() {}, createToken() {}, createPaymentMethod() {}, confirmCardPayment() {},
      initCheckoutElementsSdk: () => ({
        on() {}, changeAppearance() {}, loadFonts() {},
        createPaymentElement: () => ({
          mount(target: HTMLElement) { target.textContent = 'Karta testowa •••• 4242'; },
          on(event: string, handler: () => void) { if (event === 'ready') queueMicrotask(handler); },
          off() {}, update() {}, unmount() {}, destroy() {},
        }),
        loadActions: async () => ({ type: 'success', actions: {
          getSession: () => session, updateBillingAddress: success, updateEmail: success,
          confirm: async () => {
            location.href = '/payment/success?session_id=' + sid + '&locale=pl&product=' + item.slug;
            return success();
          },
        } }),
      }),
    }), { version: 'dahlia' }) });
  }, { sid, amount, item });
  if (mode === 'unavailable') return () => {};
  // The test ends the wait: React's development double effect sends two checks at once.
  let settled = false, changed = false;
  await page.route('**/api/create-payment-intent', async route => {
    const body = route.request().postDataJSON();
    if (body.expireOnly) {
      if (mode === 'processing') return route.fulfill({ status: 409, json: { code: 'CHECKOUT_PAYMENT_PENDING' } });
      if (mode === 'pending' && body.renewal) {
        expect(body).toEqual({ productId: item.id, expireOnly: true, renewal: true });
        if (!settled) return route.fulfill({ status: 409, json: { code: 'CHECKOUT_PAYMENT_PENDING' } });
      }
      return route.fulfill({ json: { success: true } });
    }
    expect(body.renewal).toEqual({ shown_unit_price: changed ? 59 : 49, shown_days: changed ? 14 : 30, currency: 'PLN', access_version: 1 });
    for (const key of ['couponCode','customAmount','repurchase','bumpProductIds','currency']) expect(body).not.toHaveProperty(key);
    if (mode === 'pending' && !settled) return route.fulfill({ status: 409, json: { code: 'renewal_pending' } });
    if (mode === 'pay') {
      const result = await db.rpc('place_order', {
        p_order: { product_id: item.id, session_id: sid, user_id: buyer.userId, customer_email: buyer.email, currency: 'PLN',
          payment_provider: 'stripe', metadata: { sellf_renewal: { access_id: item.access, access_version: 1 } } },
        p_lines: [{ product_id: item.id, product_name: name, currency: 'PLN', item_type: 'main_product', quantity: 1,
          total_price: 49, unit_price: 49, discounted_total: 49, access_duration_override: 30 }],
      }).throwOnError();
      expect(result.data).toMatchObject({ success: true });
    }
    return route.fulfill({ json: { clientSecret: sid + '_secret_x', bindingToken: 'r.test', checkoutSessionId: sid, amount } });
  });
  await page.route('**/api/update-payment-metadata', async route => {
    if (mode === 'processing') return route.fulfill({ status: 409, json: { code: 'CHECKOUT_PAYMENT_PENDING' } });
    if (mode === 'disabled') return route.fulfill({ status: 403, json: { code: 'renewal_unavailable' } });
    if (mode === 'changed') changed = true;
    if (changed) return route.fulfill({ status: 409, json: { code: 'renewal_changed',
      offer: { unit_price: 59, duration_days: 14, currency: 'PLN', access_version: 1 } } });
    if (mode === 'pay') {
      const result = await db.rpc('process_stripe_payment_completion_with_bump', {
        product_id_param: item.id, customer_email_param: buyer.email, user_id_param: buyer.userId, session_id_param: sid,
        stripe_payment_intent_id: 'pi_' + sid.slice(8), currency_param: 'PLN', amount_total: amount, amount_subtotal_param: amount,
      }).throwOnError();
      expect(result.data).toMatchObject({ access_granted: true });
      await db.from('payment_transactions').update({ fulfillment_pending: false }).eq('session_id', sid).throwOnError();
    }
    return route.fulfill({ json: { success: true } });
  });
  return () => { settled = true; };
}

async function pay(page: Page) {
  await page.locator('#fullName').fill('Anna Nowak');
  for (const box of await page.locator('input[type=checkbox][required]:visible').all()) await box.check();
  await page.locator('button[type=submit]:visible').click();
}

for (const width of [390, 1440]) test.describe(width + 'px', () => {
  test.use({ viewport: { width, height: 900 }, timezoneId: 'Europe/Warsaw', actionTimeout: 10000 });
  for (const theme of ['light', 'dark']) test('seller to course ' + theme, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('sf_theme', value), theme);
    async function shot(key: string) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.SHOTS_DIR) await page.screenshot({ path: process.env.SHOTS_DIR + '/' + key + '-' + width + '-' + theme + '.png',
        fullPage: key === 'kasa', animations: 'disabled' });
    }
    const item = await product({ renewal_enabled: false, renewal_after_sale: false, renewal_price: null,
      success_redirect_url: '/skip-course' });
    await setAuthSession(page, seller.email, seller.password);
    await page.goto('/pl/dashboard/products?open=' + item.id);
    const form = pl.admin.products.form;
    const save = page.getByRole('button', { name: form.updateProduct, exact: true });
    await expect(save).toBeVisible({ timeout: 30000 });
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    await openFormSection(page, form.sections.delivery.title);
    const toggle = page.getByLabel('Klient może przedłużyć wygasły dostęp');
    await expect(toggle).toBeVisible();
    await page.locator('#auto-grant-duration').clear();
    await expect(toggle).toBeDisabled();
    await page.locator('#auto-grant-duration').fill('30');
    await toggle.check();
    await page.getByLabel(/Cena przedłużenia/).fill('49');
    await expect(page.getByLabel('Na ile dni')).toHaveAttribute('placeholder', '30');
    await page.getByLabel(/Pozwól przedłużać/).check();
    await expect(page.getByText(/Klient zapłaci 49\s*zł za 30 dni/)).toBeVisible();
    await toggle.evaluate(element => element.closest('fieldset')!.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await shot('ustawienia');
    await save.click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15000 });
    await signIn(page);
    await page.goto('/pl/my-products');
    await expect(offer(page)).toHaveAttribute('href', item.url, { timeout: 20000 });
    await expect(page.getByText('Sprzedaż zakończona')).toBeVisible();
    await shot('produkty');
    const response = await page.request.get('/pl/p/' + item.slug);
    await page.goto('/pl/p/' + item.slug);
    expect(await response!.text()).not.toContain('Instalacja TakeOS');
    await expect(offer(page)).toHaveAttribute('href', item.url);
    await shot('wygasl');
    await stripe(page, item, 'pay');
    const checkout = await page.goto(item.url + '?repurchase=1&coupon=wrong&amount=50');
    expect(checkout!.headers()['cache-control']).toMatch(/private|no-store/);
    await expect(page.locator('meta[name=robots]').last()).toHaveAttribute('content', /noindex/);
    await expect(page.getByText('Karta testowa', { exact: false })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: /30\s+dni/ })).toBeVisible();
    await expect(page.locator('#couponCode,input[name=quantity]')).toHaveCount(0);
    const scope = 'sellf:checkout-session:';
    expect(await page.evaluate(key => !!sessionStorage.getItem(key), scope + 'renewal:' + item.slug)).toBe(true);
    expect(await page.evaluate(key => sessionStorage.getItem(key), scope + item.slug)).toBeNull();
    await shot('kasa');
    await pay(page);
    await expect(page).toHaveURL(/payment-status/, { timeout: 15000 });
    await expect(page.getByRole('link', { name: /Zacznij: Instalacja TakeOS/ })).toBeVisible({ timeout: 25000 });
    const row = (await db.from('user_product_access').select('*').eq('id', item.access).single().throwOnError()).data!;
    expect(Date.parse(row.access_expires_at) - Date.parse(row.access_granted_at)).toBe(30 * 86400000);
    const end = new Date(row.access_expires_at).toLocaleDateString('pl', { timeZone: 'Europe/Warsaw', dateStyle: 'long' });
    await expect(page.getByText(end, { exact: false }).first()).toBeVisible();
  });

  test('currency change asks for a fresh price', async ({ page }) => {
    const item = await product({ price: 89, available_until: null });
    await setAuthSession(page, seller.email, seller.password);
    await page.goto('/pl/dashboard/products?open=' + item.id);
    const save = page.getByRole('button', { name: pl.admin.products.form.updateProduct, exact: true });
    await expect(save).toBeVisible({ timeout: 30000 });
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    await page.locator('#currency').selectOption('EUR');
    await save.click();
    await expect(page.getByText(/Wpisz nową cenę.*EUR/)).toBeVisible();
    await page.getByLabel(/Cena przedłużenia/).clear();
    await save.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await db.from('products').select('currency,renewal_price').eq('id', item.id).single()).data)
      .toEqual({ currency: 'EUR', renewal_price: null });
  });

  test('ordinary repurchase without renewal or a matching order', async ({ page }) => {
    const item = await product({ price: 79, available_until: null, renewal_enabled: false, renewal_price: null },
      { grant_source: 'purchase' });
    const decision = await db.rpc('access_renewal_offer', { p_product_id: item.id, p_user_id: buyer.userId }).throwOnError();
    expect(decision.data).toEqual({ reason: 'no_source' });
    await signIn(page);
    await page.goto('/pl/p/' + item.slug);
    await expect(page.getByRole('link', { name: /Kup ponownie/ })).toHaveAttribute('href', '/pl/checkout/' + item.slug);
  });

  test('active course with an expired license', async ({ page }) => {
    const item = await product({ price: 79, available_until: null, issue_license_on_purchase: true, license_tier: 'registered' }, { access_expires_at: ago(-1) });
    await db.from('issued_licenses').insert({ seller_id: seller.userId, original_seller_id: seller.userId, product_id: item.id,
      email: buyer.email, user_id: buyer.userId, order_id: 'free_' + buyer.userId + '_' + item.id, kid: 'kid-fixture',
      license_key: 'cGF5bG9hZA.c2lnbmF0dXJl', issuance_source: 'purchase', expires_at: ago(1) }).throwOnError();
    await signIn(page);
    await page.goto('/pl/p/' + item.slug);
    await expect(page.locator('a[href$="?repurchase=1"]')).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
  });

  test('login and another account', async ({ page }) => {
    const item = await product();
    await page.goto(item.url);
    await expect(page).toHaveURL(/login/);
    expect(new URL(page.url()).searchParams.get('redirect_to')).toBe(item.url);
    const other = await product({}, null);
    await signIn(page);
    const response = await page.request.get(other.url);
    await page.goto(other.url);
    expect(await response!.text()).not.toContain('shown_unit_price');
    await expect(page.locator('a[href="/pl/my-products"]').first()).toBeVisible();
  });

  test('translated, ordinary, free, paused and pending access', async ({ page }) => {
    await product({ name: 'Active', content_config: {}, available_until: null }, { access_expires_at: null });
    await product({ name: 'No source', content_config: {} }, { grant_source: 'purchase' });
    const net = await product({ price: 79, vat_rate: 23, vat_exempt: false, price_includes_vat: false, available_until: null });
    await product({ price: 79, available_until: null, renewal_enabled: false, content_config: {}, name: 'Regular' });
    const free = await product({ available_until: null, content_config: {}, name: 'Free' });
    for (const pending of [true, false]) {
      const item = await product({ name: pending ? 'Transfer' : 'Dispute', content_config: {}, available_until: null }, { grant_source: 'purchase' });
      const { data: order } = await db.from('payment_transactions').insert({ product_id: item.id, user_id: buyer.userId, customer_email: buyer.email,
        currency: 'PLN', amount: 4900, pricing_snapshot_version: 1, status: pending ? 'awaiting_payment' : 'completed',
        session_id: pending ? null : 'cs_test_' + item.id.replaceAll('-', ''), payment_provider: pending ? 'bank_transfer' : 'stripe', metadata: { access_on_placement: pending },
        access_terms: { [buyer.userId + ':' + item.id]: { grantedAt: ago(31), expiresAt: ago(1), own: true, grantVersion: 1,
          grantExpiresAt: ago(1), accessId: item.access } } }).select('id').single().throwOnError();
      const d = dispute.data.object;
      if (!pending) await db.rpc('apply_payment_dispute', { p_transaction_id: order!.id, p_dispute_id: 'du_' + order!.id,
        p_status: d.status, p_closed: false, p_reason: d.reason, p_amount: d.amount, p_currency: d.currency,
        p_created: new Date(d.created * 1000).toISOString() }).throwOnError();
    }
    await signIn(page);
    await page.goto('/pl/my-products');
    await expect(page.getByText('Czekamy na Twój przelew')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('heading', { name: /Twoje produkty.*1/ })).toBeVisible();
    await expect(page.getByText('No source', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/wstrzymany do rozstrzygnięcia sporu/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Kup ponownie' })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Odbierz ponownie za darmo' })).toHaveAttribute('href', '/pl/checkout/' + free.slug);
    await expect(page.getByText('Dispute', { exact: true })).toHaveCount(1);
    await page.goto('/pl/p/' + free.slug);
    await expect(page.getByRole('link', { name: 'Odbierz ponownie za darmo' })).toBeVisible();
    await page.goto('/en/my-products');
    await expect(page.getByText('Webinar recording', { exact: true })).toHaveCount(1);
    await expect(page.getByRole('link', { name: /Renew.*30 days.*49.*net/i })).toBeVisible();
    await stripe(page, net, 'net');
    await page.goto(net.url.replace('/pl/', '/en/'));
    await expect(page.getByText(/30 days/).first()).toBeVisible();
    await expect(page.getByText(/23%/).first()).toBeVisible();
  });

  test('seller disables renewal between page and session creation', async ({ page }) => {
    const item = await product();
    await signIn(page);
    await stripe(page, item, 'unavailable');
    await page.route('**/api/create-payment-intent', async route => {
      await db.from('products').update({ renewal_enabled: false }).eq('id', item.id).throwOnError();
      await route.continue();
    });
    const creation = page.waitForResponse(r => r.url().endsWith('/api/create-payment-intent'));
    await page.goto(item.url);
    const refusal = await creation;
    expect(await refusal.json()).toMatchObject({ code: 'renewal_unavailable', reason: 'disabled' });
    await expect(page.getByRole('link', { name: 'Wróć do moich produktów' })).toBeVisible();
    expect((await db.from('payment_transactions').select('id').eq('product_id', item.id).throwOnError()).data).toEqual([]);
  });

  for (const mode of ['changed','disabled','pending','processing'] as const) test(mode, async ({ page }) => {
    const item = await product();
    await signIn(page);
    const settlePayment = await stripe(page, item, mode);
    await page.goto(item.url);
    if (mode === 'pending') {
      await page.getByRole('button', { name: 'Zamknij poprzednią kasę' }).click();
      await expect(page.getByText(pl.checkout.checkingPayment)).toBeVisible();
      settlePayment();
      await expect(page.locator('#fullName')).toBeVisible({ timeout: 20000 });
    } else {
      await pay(page);
      if (mode === 'processing') {
        await expect(page.getByText(pl.checkout.checkingPaymentNote)).toBeVisible();
        await expect(page.locator('button[type=submit]')).toHaveCount(0);
      } else if (mode === 'changed') {
        await expect(page.getByRole('alert').filter({ hasText: /14 dni.*59/ })).toBeVisible();
        await expect(page.getByRole('button', { name: /Zapłać/ })).toBeVisible();
      } else await expect(page.locator('a[href="/pl/my-products"]').first()).toBeVisible();
      await expect(page).toHaveURL(item.url);
    }
  });
});
