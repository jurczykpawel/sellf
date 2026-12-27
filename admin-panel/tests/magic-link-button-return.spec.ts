/**
 * The sign-in button (POST) has to reach a destination on another origin: CSP `form-action` covers every
 * redirect of a submitted form. The seller's site is a local HTTPS server behind a CONNECT proxy, so the
 * redirects are real ones (Playwright's `route()` never sees a redirect target).
 * LINK_BROWSER=webkit runs the same flows in WebKit.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/admin-auth';
import { acceptAllCookies } from './helpers/consent';
import { waitForHydration } from './helpers/hydration';

if (process.env.LINK_BROWSER === 'webkit') test.use({ browserName: 'webkit' });
test.describe.configure({ mode: 'serial' });

const RUN = `ml-return-${randomUUID().slice(0, 8)}`;
const SELLER = `https://${RUN}.example`;
const users: string[] = [];
let productId = '';
let loginScript = '';
let proxyUrl = '';
let close = () => {};

async function createUser(email: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, email_confirm: true });
  expect(error).toBeNull();
  users.push(data.user!.id);
  return data.user!.id;
}

/** A buyer with access, and a link as a server mail carries it: unbound, so it shows the button. */
async function buyerLink(baseURL: string, returnPath: string, locale: 'en' | 'pl', guestOrder = false): Promise<string> {
  const email = `${RUN}-${randomUUID().slice(0, 8)}@example.com`;
  if (guestOrder) {
    const session = `cs_test_${randomUUID().replaceAll('-', '')}`;
    expect((await supabaseAdmin.from('payment_transactions').insert({ product_id: productId, customer_email: email, amount: 1000, currency: 'PLN', status: 'completed', session_id: session,
      metadata: { full_name: 'Anna Kowalska', address: 'ul. Wiejska 1', city: 'Warszawa', postal_code: '00-902', country: 'PL' } })).error).toBeNull();
    expect((await supabaseAdmin.from('guest_purchases').insert({ product_id: productId, customer_email: email, session_id: session, transaction_amount: 1000 })).error).toBeNull();
  }
  const userId = await createUser(email);
  await supabaseAdmin.from('user_product_access').upsert({ user_id: userId, product_id: productId }, { onConflict: 'user_id,product_id' });
  const link = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
  expect(link.error).toBeNull();
  const query = new URLSearchParams({ redirect_to: returnPath, locale, type: 'magiclink', token_hash: link.data.properties!.hashed_token });
  return `${baseURL}/auth/callback?${query}`;
}

const buttonName = { en: 'Sign in', pl: 'Zaloguj się' };

async function press(page: Page, link: string, locale: 'en' | 'pl') {
  await acceptAllCookies(page);
  await page.goto(link);
  await page.getByRole('button', { name: buttonName[locale] }).click();
}

test.beforeAll(async ({ request }) => {
  const dir = mkdtempSync(path.join(tmpdir(), `${RUN}-`));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=seller', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
  const seller = createHttpsServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<h1>Seller content</h1><script>${loginScript}</script>`);
  });
  rmSync(dir, { recursive: true, force: true });
  await new Promise<void>(resolve => seller.listen(0, '127.0.0.1', resolve));
  const proxy = createHttpServer().on('connect', (req, client, head) => {
    client.on('error', () => {});
    if (req.url !== `${new URL(SELLER).hostname}:443`) return client.destroy();
    const upstream = connect((seller.address() as AddressInfo).port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client).pipe(upstream);
    }).on('error', () => client.destroy());
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  close = () => { for (const server of [proxy, seller]) { server.close(); } seller.closeAllConnections(); proxy.closeAllConnections(); };

  // The shop's product and its allowed origin belong to a seller of their own: no shared setting changes.
  const sellerId = await createUser(`${RUN}-seller@example.com`);
  expect((await supabaseAdmin.from('seller_embed_settings').upsert({ seller_id: sellerId, allowed_embed_origins: [SELLER] })).error).toBeNull();
  const product = await supabaseAdmin.from('products').insert({ name: RUN, slug: RUN, price: 10, currency: 'PLN', is_active: true, seller_id: sellerId }).select('id').single();
  expect(product.error).toBeNull();
  productId = product.data!.id;
  loginScript = await (await request.get(`/api/loginwall/login.js?id=${productId}`)).text();
});

test.afterAll(async () => {
  close();
  await supabaseAdmin.from('guest_purchases').delete().eq('product_id', productId);
  await supabaseAdmin.from('payment_transactions').delete().eq('product_id', productId);
  await supabaseAdmin.from('user_product_access').delete().eq('product_id', productId);
  await supabaseAdmin.from('products').delete().eq('id', productId);
  for (const id of users) {
    await supabaseAdmin.from('seller_embed_settings').delete().eq('seller_id', id);
    await supabaseAdmin.auth.admin.deleteUser(id);
  }
});

const target = `${SELLER}/page?a=1#frag`;
const wall = (locale: 'en' | 'pl') => `${locale === 'pl' ? '/pl' : ''}/loginwall/protect?id=${productId}&redirect=${encodeURIComponent(target)}`;

// The element gate is not a login return path (getLoginReturnPath), so no email link ends on it.
const outward: Array<[string, 'en' | 'pl', () => string, 'none' | 'later' | 'confirm']> = [
  ['Login Wall', 'en', () => wall('en'), 'none'],
  ['Login Wall', 'pl', () => wall('pl'), 'none'],
  ['guest details, later', 'pl', () => wall('pl'), 'later'],
  ['guest details, confirmed', 'en', () => wall('en'), 'confirm'],
];

for (const [name, locale, returnPath, details] of outward) {
  test(`${name} (${locale}): the button press ends on the seller's page`, async ({ browser, baseURL }) => {
    test.setTimeout(90000);
    const context = await browser.newContext({ baseURL, ignoreHTTPSErrors: true, proxy: { server: proxyUrl, bypass: 'localhost,127.0.0.1' } });
    const violations: string[] = [];
    try {
      const page = await context.newPage();
      page.on('console', message => { if (/form-action/.test(message.text())) violations.push(message.text()); });
      await press(page, await buyerLink(baseURL!, returnPath(), locale, details !== 'none'), locale);
      if (details !== 'none') {
        await expect(page).toHaveURL(/\/auth\/guest-details\?next=/);
        const choice = details === 'later'
          ? page.getByRole('link', { name: 'Zdecyduję później' })
          : page.getByRole('button', { name: 'Confirm details' });
        await waitForHydration(choice);
        await choice.click();
      }
      await expect(page.getByRole('heading', { name: 'Seller content' }), violations.join('\n')).toBeVisible({ timeout: 30000 });
      // The wall's script takes `_sf_token` out of the address and leaves the rest.
      await expect(page).toHaveURL(target);
    } finally {
      await context.close();
    }
  });
}

test('a shop page: signed in after a reload, and Back does not resubmit the form', async ({ page, baseURL }) => {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().includes('/auth/callback')) posts.push(request.url()); });
  const link = await buyerLink(baseURL!, '/my-products', 'en');
  await press(page, link, 'en');
  await expect(page).toHaveURL(`${baseURL}/my-products`);
  await page.reload();
  await expect(page).toHaveURL(`${baseURL}/my-products`);
  await page.goBack();
  // Back reaches the link itself, which sends the signed-in browser on.
  await expect(page).toHaveURL(url => url.pathname === '/my-products' || url.href === link);
  expect(posts).toHaveLength(1);
});
