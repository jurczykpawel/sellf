/**
 * A Managed Payments product on the seller's page (embed loader) and the one-time offer across payment modes (MP6).
 * The link and refusal cases need no Stripe. The payment page cases are opt-in: MANAGED_SANDBOX=1 with sk_test_ keys
 * of an account that has Managed Payments. MANAGED_SHOTS=<dir> also saves screenshots.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { createTestAdmin, supabaseAdmin as db } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';

test.describe.configure({ mode: 'serial' });
const sandbox = process.env.MANAGED_SANDBOX === '1' && !!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_');
const stamp = Date.now();
const ids: string[] = [];
let owner: Awaited<ReturnType<typeof createTestAdmin>>;
let server: Server;
let origin = '', base = '';
let previous: Record<string, unknown>;
type Made = { id: string; slug: string };
let simple: Made, fields: Made, directTarget: Made, managedTarget: Made, directSource: Made;

const shot = async (page: Page, name: string) => {
  if (process.env.MANAGED_SHOTS) await page.screenshot({ path: `${process.env.MANAGED_SHOTS}/${name}.png`, fullPage: true });
};
async function make(name: string, price: number, managed: boolean, extra: object = {}): Promise<Made> {
  const slug = `mp6-${name}-${stamp}`;
  const { data, error } = await db.from('products').insert({ slug, name: `MP6 ${name}`, price, currency: 'PLN', is_active: true,
    embed_enabled: true, seller_id: owner.userId, price_includes_vat: true, vat_exempt: true, ...extra }).select('id').single();
  if (error) throw error;
  ids.push(data.id);
  if (managed) {
    const mode = await db.from('products').update({ sales_mode: 'managed', stripe_tax_code: 'txcd_20060258' }).eq('id', data.id);
    if (mode.error) throw mode.error;
  }
  return { id: data.id, slug };
}
const orders = async (id: string) => (await db.from('payment_transactions').select('sales_mode,status,amount').eq('product_id', id).order('created_at')).data!;
const shopSwitch = async (on: boolean) => {
  const { error } = await db.from('shop_config').update({ managed_payments_enabled: on, checkout_collect_terms: false }).not('id', 'is', null);
  if (error) throw error;
};
/** The seller's page: `?slug=…&lang=…[&modal=1][&coupon=…]` with the loader from the shop. */
const seller = (made: Made, lang: 'pl' | 'en', query = '') => `${origin}/shop?slug=${made.slug}&lang=${lang}${query}`;

test.beforeAll(async ({ browser }, info) => {
  test.setTimeout(240_000);
  base = info.project.use.baseURL!;
  owner = await createTestAdmin('mp6-embed');
  server = createServer((request, response) => {
    const q = new URL(request.url!, 'http://seller').searchParams;
    const attrs = `data-sellf-embed data-product-slug="${q.get('slug')}" data-locale="${q.get('lang')}"`
      + (q.get('modal') ? ' data-modal="true"' : '') + (q.get('coupon') ? ` data-coupon="${q.get('coupon')}"` : '');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="${q.get('lang')}"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;margin:16px"><h1>Seller page</h1><div ${attrs}></div><script src="${base}/embed/v1/checkout.js"></script></body></html>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const settings = await db.from('seller_embed_settings').upsert({ seller_id: owner.userId, allowed_embed_origins: [origin] });
  if (settings.error) throw settings.error;
  previous = (await db.from('shop_config').select('managed_payments_enabled,checkout_collect_terms').single()).data!;
  await shopSwitch(true);
  simple = await make('course', 500, true);
  fields = await make('fields', 500, true, { custom_checkout_fields: [{ id: 'nick', type: 'text', label: 'Nick', required: true, max_length: 50 }] });
  directTarget = await make('direct-offer', 100, false);
  managedTarget = await make('managed-offer', 100, true);
  directSource = await make('direct-source', 50, false);
  for (const [source, target] of [[simple, directTarget], [directSource, managedTarget]]) {
    const offer = await db.from('oto_offers').insert({ source_product_id: source.id, oto_product_id: target.id,
      discount_type: 'percentage', discount_value: 20, duration_minutes: 60 });
    if (offer.error) throw offer.error;
  }
  // The storefront caches the shop config for 60 s: wait until the product page shows no terms box.
  const probe = await browser.newPage();
  await expect.poll(async () => {
    await probe.goto(`/pl/p/${managedTarget.slug}`);
    await probe.getByRole('button', { name: 'Przejdź do płatności' }).waitFor({ timeout: 20_000 });
    return probe.locator('#terms-checkbox').count();
  }, { timeout: 150_000, intervals: [5000] }).toBe(0);
  await probe.close();
});

test.afterAll(async () => {
  await db.from('shop_config').update(previous).not('id', 'is', null);
  await db.from('oto_offers').delete().in('source_product_id', ids);
  await db.from('coupons').delete().overlaps('allowed_product_ids', ids);
  for (const table of ['user_product_access', 'guest_purchases', 'payment_transactions', 'embed_checkout_log']) {
    await db.from(table).delete().in('product_id', ids);
  }
  await db.from('products').delete().in('id', ids);
  await db.from('seller_embed_settings').delete().eq('seller_id', owner.userId);
  await owner.cleanup();
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
});

const views = [['pl', 390], ['pl', 1280], ['en', 390], ['en', 1280]] as const;
const linkName = { pl: 'Przejdź do strony produktu', en: 'Open the product page' };
const buyLabel = { pl: 'Kup', en: 'Buy' };
const unavailable = { pl: 'Tego produktu nie można teraz kupić. Skontaktuj się ze sprzedawcą.', en: 'This product cannot be purchased right now. Contact the seller.' };

async function openSeller(page: Page, made: Made, lang: 'pl' | 'en', modal: boolean, width: number, query = '') {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(seller(made, lang, `${query}${modal ? '&modal=1' : ''}`));
  if (modal) await page.getByRole('button', { name: new RegExp(`^${buyLabel[lang]}`) }).click();
}

for (const [locale, width] of views) {
  for (const modal of [false, true]) {
    const kind = modal ? 'modal' : 'inline';
    test(`${locale} ${width}px ${kind}: a product with a required field links to its product page`, async ({ page }) => {
      await openSeller(page, fields, locale, modal, width);
      const link = page.getByRole('link', { name: linkName[locale] });
      await expect(link).toHaveAttribute('href', `${base}/${locale}/p/${fields.slug}`);
      await shot(page, `link-${kind}-${locale}-${width}`);
      await acceptAllCookies(page);
      await link.click();
      await expect(page.getByLabel('Nick')).toBeVisible({ timeout: 30_000 });
      expect(await orders(fields.id)).toEqual([]);
    });
  }

  test(`${locale} ${width}px: a refused mode says to contact the seller`, async ({ page }) => {
    await shopSwitch(false);
    try {
      await openSeller(page, simple, locale, width === 390, width);
      await expect(page.getByText(unavailable[locale])).toBeVisible({ timeout: 30_000 });
      await shot(page, `refusal-${locale}-${width}`);
    } finally {
      await shopSwitch(true);
    }
  });
}

/** The close cross of the loader's modal must not cover any line of the message. */
const covered = (page: Page) => page.locator('dialog.sellf-modal').evaluate(modal => {
  const cross = modal.querySelector('button[aria-label]')!.getBoundingClientRect();
  const walker = document.createTreeWalker(modal, NodeFilter.SHOW_TEXT);
  const hits: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement!.tagName === 'BUTTON' || !node.textContent!.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.left < cross.right && r.right > cross.left && r.top < cross.bottom && r.bottom > cross.top) hits.push(node.textContent!);
    }
  }
  return hits;
});

for (const locale of ['pl', 'en'] as const) {
  test(`${locale} 390px modal: the close cross covers no message text`, async ({ page }) => {
    await openSeller(page, fields, locale, true, 390);
    await expect(page.getByRole('link', { name: linkName[locale] })).toBeVisible();
    expect(await covered(page)).toEqual([]);
    await shopSwitch(false);
    try {
      await openSeller(page, simple, locale, true, 390);
      await expect(page.getByText(unavailable[locale])).toBeVisible({ timeout: 30_000 });
      expect(await covered(page)).toEqual([]);
      await shot(page, `cross-${locale}-390`);
    } finally {
      await shopSwitch(true);
    }
  });
}

test('a temporary failure with a coupon asks to retry and never drops the discount', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/embed/checkout-session?*', route => {
    if (route.request().method() !== 'POST') return route.continue();
    calls += 1;
    return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': origin },
      json: { code: 'MANAGED_SESSION_FAILED', error: 'x' } });
  });
  await openSeller(page, simple, 'pl', false, 1280, `&coupon=MP6-${randomUUID().slice(0, 8)}`);
  await expect(page.getByText('Nie udało się rozpocząć płatności. Spróbuj ponownie.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(calls).toBe(1);
});

const stripeFrame = (page: Page) => page.frameLocator('iframe[name*="embedded-checkout"]').first();

for (const [locale, width, modal] of [['pl', 390, false], ['pl', 1280, true], ['en', 390, true], ['en', 1280, false]] as const) {
  test(`${locale} ${width}px ${modal ? 'modal' : 'inline'}: the Stripe page opens on the seller's page`, async ({ page }) => {
    test.skip(!sandbox, 'Needs the Managed Payments sandbox');
    await openSeller(page, simple, locale, modal, width);
    await expect(stripeFrame(page).locator('#email')).toBeVisible({ timeout: 60_000 });
    await shot(page, `frame-${modal ? 'modal' : 'inline'}-${locale}-${width}`);
    await expect.poll(async () => (await orders(simple.id)).every(o => o.sales_mode === 'managed' && o.amount === 50000)).toBe(true);
    expect((await orders(simple.id)).length).toBeGreaterThan(0);
  });
}

for (const [locale, width] of views) {
  test(`${locale} ${width}px: the offer after a direct sale opens in the new mode with its code and deadline`, async ({ page }) => {
    const email = `mp6-offer-${locale}-${width}-${stamp}@example.test`;
    const made = await db.rpc('generate_oto_coupon', { source_product_id_param: directSource.id, customer_email_param: email });
    expect(made.error).toBeNull();
    await page.setViewportSize({ width, height: 900 });
    await acceptAllCookies(page);
    await page.goto(`/${locale}/checkout/${managedTarget.slug}?coupon=${made.data.coupon_code}&oto=1&email=${encodeURIComponent(email)}`);
    await expect(page.getByText(/(Oszczędzasz|save) 20%/i).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(locale === 'pl' ? /80,00\s*zł/ : /PLN\s*80\.00|80\.00\s*PLN/).first()).toBeVisible({ timeout: 30_000 });
    await shot(page, `offer-managed-${locale}-${width}`);
    const proceed = page.getByRole('button', { name: locale === 'pl' ? 'Przejdź do płatności' : 'Proceed to payment' });
    await expect(proceed).toBeEnabled();
    if (!sandbox) return;
    await proceed.click();
    await expect(page.getByTestId('managed-payment').locator('iframe').first()).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await orders(managedTarget.id)).at(-1)).toEqual({ sales_mode: 'managed', status: 'pending', amount: 8000 });
    await expect(page.frameLocator('[data-testid="managed-payment"] iframe').first().locator('input').first()).toBeVisible({ timeout: 60_000 });
    await shot(page, `offer-managed-payment-${locale}-${width}`);
  });
}

test('a purchase from the seller page saves the order, shows the offer in the other mode and grants access', async ({ page }) => {
  test.skip(!sandbox, 'Needs the Managed Payments sandbox');
  test.setTimeout(180_000);
  const email = `mp6-buyer-${stamp}@example.test`;
  await page.context().clearCookies();
  await openSeller(page, simple, 'pl', false, 1280);
  const stripe = stripeFrame(page);
  await stripe.locator('#email').fill(email, { timeout: 60_000 });
  const card = stripe.getByTestId('card-accordion-item-button');
  if (await card.count()) await card.click({ force: true });
  await stripe.locator('#cardNumber').fill('4242424242424242');
  await stripe.locator('#cardExpiry').fill('12 / 34');
  await stripe.locator('#cardCvc').fill('123');
  await stripe.locator('#billingName').fill('Ada Test');
  const link = stripe.locator('#enableStripePass');
  if (await link.count() && await link.isChecked()) await link.uncheck({ force: true });
  await page.waitForTimeout(2000); // Stripe's frame ignores a click while it lays itself out
  await stripe.getByTestId('hosted-payment-submit-button').click();
  // The status page sends the buyer on to the offer, which is a direct sale with its own payment step.
  await page.waitForURL(url => url.pathname.endsWith(`/checkout/${directTarget.slug}`) && url.searchParams.get('oto') === '1', { timeout: 90_000 });
  await acceptAllCookies(page);
  await page.reload();
  await expect(page.getByText(/(Oszczędzasz|save) 20%/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('managed-payment')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Przejdź do płatności' })).toHaveCount(0);
  await expect.poll(async () => (await orders(directTarget.id)).at(-1), { timeout: 60_000 })
    .toEqual({ sales_mode: 'direct', status: 'pending', amount: 8000 });
  await expect(page.getByText('Wczytujemy metody płatności')).toHaveCount(0, { timeout: 60_000 });
  await shot(page, 'offer-direct-after-managed-pl-1280');
  const paid = (await db.from('payment_transactions').select('status,sales_mode,amount,user_id,metadata,order_details').eq('product_id', simple.id).eq('status', 'completed')).data!;
  expect(paid).toEqual([expect.objectContaining({ sales_mode: 'managed', amount: 50000 })]);
  // A guest's access is granted when the account for the buying e-mail is confirmed.
  // The status page may have created the unconfirmed account already, with the sign-in link it sends.
  const account = await db.auth.admin.createUser({ email, email_confirm: true });
  const userId = account.data.user?.id
    ?? (await db.auth.admin.listUsers({ perPage: 1000 })).data.users.find(user => user.email === email)!.id;
  if (!account.data.user) await db.auth.admin.updateUserById(userId, { email_confirm: true });
  await expect.poll(async () => (await db.from('user_product_access').select('product_id').eq('user_id', userId)).data!.map(r => r.product_id))
    .toEqual([simple.id]);
  await db.from('user_product_access').delete().eq('user_id', userId);
  await db.auth.admin.deleteUser(userId);
});
