/** Seller changes the license signing key in the panel; a license signed before the change still verifies through the JWKS URL. */
import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { createTestAdmin, setAuthSession, supabaseAdmin as db } from './helpers/admin-auth';
import { parseLicenseClaims } from '@/lib/license-keys/format';
import { verifySellfLicense } from '@/lib/license-keys/sdk';

test.describe.configure({ mode: 'serial' });

const product = randomUUID();
const kids: string[] = [];
let cleanup: (() => Promise<void>) | undefined;

/** The value printed under a label of the signing-key card (Key ID, JWKS URL). */
const field = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=following-sibling::div//code');

async function shownKey(page: Page): Promise<{ kid: string; jwksUrl: string }> {
  await expect(field(page, 'Key ID')).toBeVisible({ timeout: 30000 });
  return { kid: (await field(page, 'Key ID').innerText()).trim(), jwksUrl: (await field(page, 'JWKS URL').innerText()).trim() };
}

/** The card says there is no key only after the page has hydrated and loaded, so a click works from then on. */
const cardReady = (page: Page, noKey = /^No signing key yet/) => expect(page.getByText(noKey)).toBeVisible({ timeout: 30000 });

test.afterAll(async () => {
  await db.from('issued_licenses').delete().eq('product_id', product);
  await db.from('products').delete().eq('id', product);
  if (kids.length) await db.from('seller_license_keys').delete().in('kid', kids);
  await cleanup?.().catch(() => undefined);
});

test('seller changes the signing key; the old key stays published as retired and earlier licenses verify @J630', async ({ page, request }) => {
  const admin = await createTestAdmin('license-rotation-admin');
  cleanup = admin.cleanup;
  await setAuthSession(page, admin.email, admin.password);
  await page.goto('/en/dashboard/settings?tab=license');

  await expect(page.getByText(/The current key is retired, not cancelled/)).toBeVisible({ timeout: 30000 });
  await cardReady(page);
  await page.getByRole('button', { name: 'Generate key' }).click();
  const first = await shownKey(page);
  kids.push(first.kid);
  const seller = new URL(first.jwksUrl).searchParams.get('seller')!;

  expect((await db.from('products').insert({ id: product, slug: `rotation-${product.slice(0, 8)}`, name: 'Rotation E2E', price: 10, currency: 'PLN', seller_id: seller, issue_license_on_purchase: true, license_tier: 'pro' })).error).toBeNull();
  const issued = await page.request.post('/api/admin/licenses', { data: { productId: product, email: 'buyer@example.com' }, headers: { origin: new URL(page.url()).origin } });
  expect(issued.status()).toBe(201);
  const before = (await issued.json()).license as { token: string };
  expect(parseLicenseClaims(before.token)?.kid).toBe(first.kid);

  // Replacing an existing key asks first (REG-B U4); the seller confirms.
  const confirmed = new Promise<string>(resolve => page.once('dialog', dialog => { resolve(dialog.message()); void dialog.accept(); }));
  await page.getByRole('button', { name: 'Generate key' }).click();
  expect(await confirmed).toContain('Generate a new signing key?');
  await expect(field(page, 'Key ID')).not.toHaveText(first.kid, { timeout: 30000 });
  const second = await shownKey(page);
  kids.push(second.kid);

  const res = await request.get(`/api/licenses/jwks?seller=${seller}`);
  expect(res.status()).toBe(200);
  const { keys } = await res.json();
  expect(keys.map((k: { kid: string; status: string }) => [k.kid, k.status])).toEqual([[second.kid, 'active'], [first.kid, 'retired']]);
  expect(verifySellfLicense(before.token, { keys })).toMatchObject({ valid: true });
  for (const key of keys) {
    expect(key).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig' });
    expect(createPublicKey({ key, format: 'jwk' }).export({ type: 'spki', format: 'pem' })).toBe(key.pem);
  }

  await page.getByRole('button', { name: 'How to use' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/purchase\.completed webhook payload in licenses\[\]/)).toBeVisible();
  await expect(dialog.getByText(/Mailstack/)).toBeVisible();
  await expect(dialog.getByText(/keeps publishing it with status "retired"/)).toBeVisible();
  await expect(dialog.getByText(/license\.token|does not email/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('license-how-to-use-en.png') });
  await page.keyboard.press('Escape');

  // The retired key is revoked: it leaves the public list and its license stops verifying.
  for (const [locale, revoke, cancel, count] of [['pl', 'Unieważnij', 'Anuluj', '1 ważna licencja'], ['en', 'Revoke', 'Cancel', '1 valid license']]) {
    await page.goto(`/${locale}/dashboard/settings?tab=license`);
    const row = page.getByTestId('retired-license-keys').locator(`li[data-kid="${first.kid}"]`);
    await expect(row).toContainText(count, { timeout: 30000 });
    // The key card above the list has loaded, so the list no longer moves.
    await expect(page.getByText(second.kid, { exact: true })).toBeVisible({ timeout: 30000 });
    await page.getByTestId('retired-license-keys').screenshot({ path: test.info().outputPath(`retired-keys-${locale}.png`), animations: 'disabled' });
    await row.getByRole('button', { name: revoke, exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText(first.kid);
    await page.screenshot({ path: test.info().outputPath(`revoke-confirm-${locale}.png`), animations: 'disabled' });
    if (locale === 'pl') await page.getByRole('dialog').getByRole('button', { name: cancel }).click();
  }
  // Sending the buyers new licenses is preselected; the revoked key stays listed with its progress.
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Send buyers new licenses (1)' })).toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke key' }).click();
  await expect(page.locator(`li[data-kid="${first.kid}"]`)).toContainText('Revoked · New licenses: 0 of 1', { timeout: 30000 });
  await page.getByTestId('retired-license-keys').screenshot({ path: test.info().outputPath('reissue-progress-en.png'), animations: 'disabled' });
  const after = await (await request.get(`/api/licenses/jwks?seller=${seller}&after=revoke`)).json();
  expect(after.keys.map((k: { kid: string }) => k.kid)).toEqual([second.kid]);
  expect(verifySellfLicense(before.token, { keys: after.keys })).toMatchObject({ valid: false, reason: 'signature' });

  // Revoked with the box cleared: the new licenses can be sent later.
  expect((await page.request.post('/api/admin/licenses', { data: { productId: product, email: 'buyer2@example.com' }, headers: { origin: new URL(page.url()).origin } })).status()).toBe(201);
  const replaced = new Promise<void>(resolve => page.once('dialog', dialog => { void dialog.accept().then(resolve); }));
  await page.getByRole('button', { name: 'Generate key' }).click();
  await replaced;
  await expect(field(page, 'Key ID')).not.toHaveText(second.kid, { timeout: 30000 });
  kids.push((await shownKey(page)).kid);
  const row = page.locator(`li[data-kid="${second.kid}"]`);
  await row.getByRole('button', { name: 'Revoke', exact: true }).click();
  await page.getByRole('dialog').getByRole('checkbox').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke key' }).click();
  await expect(row.getByRole('button', { name: 'Send new licenses' })).toBeVisible({ timeout: 30000 });
  await page.goto('/pl/dashboard/settings?tab=license');
  await expect(row.getByRole('button', { name: 'Wyślij nowe licencje' })).toBeVisible({ timeout: 30000 });
  await expect(page.locator(`li[data-kid="${first.kid}"]`)).toContainText('Unieważniony · Nowe licencje: 0 z 1');
  await expect(page.getByText(kids.at(-1)!, { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByTestId('retired-license-keys').screenshot({ path: test.info().outputPath('reissue-progress-pl.png'), animations: 'disabled' });
  await row.getByRole('button', { name: 'Wyślij nowe licencje' }).click();
  await expect(row).toContainText('Nowe licencje: 0 z 1', { timeout: 30000 });
});

test('a public key pasted as the own key is refused at the field and the current key keeps signing (W363)', async ({ page, request }) => {
  const admin = await createTestAdmin('license-public-key-admin');
  try {
    await setAuthSession(page, admin.email, admin.password);
    await page.goto('/en/dashboard/settings?tab=license');
    await cardReady(page);
    await page.getByRole('button', { name: 'Generate key' }).click();
    const current = await shownKey(page);
    kids.push(current.kid);

    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    await page.getByRole('button', { name: 'Upload key' }).click();
    await page.getByLabel('Paste a PEM-encoded EC P-256 private key').fill(publicKey);
    await page.getByRole('button', { name: 'Save key' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Paste an EC P-256 private key in PEM format/ })).toBeVisible({ timeout: 30000 });
    await expect(page.getByLabel('Paste a PEM-encoded EC P-256 private key')).toHaveAttribute('aria-invalid', 'true');

    await page.reload();
    expect((await shownKey(page)).kid).toBe(current.kid);
    const seller = new URL(current.jwksUrl).searchParams.get('seller')!;
    const { keys } = await (await request.get(`/api/licenses/jwks?seller=${seller}`)).json();
    expect(keys.map((k: { kid: string; status: string }) => [k.kid, k.status])).toEqual([[current.kid, 'active']]);
  } finally {
    await admin.cleanup();
  }
});

test('Polish panel explains the planned key change @J630', async ({ page }) => {
  const admin = await createTestAdmin('license-rotation-admin-pl');
  try {
    await setAuthSession(page, admin.email, admin.password);
    await page.goto('/pl/dashboard/settings?tab=license');
    await expect(page.getByText(/Obecny klucz zostanie wycofany, nie unieważniony/)).toBeVisible({ timeout: 30000 });
    await cardReady(page, /^Brak klucza podpisującego/);
    await page.getByRole('button', { name: 'Jak używać' }).click();
    await expect(page.getByRole('dialog').getByText(/ze statusem "retired"/)).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('license-how-to-use-pl.png') });
  } finally {
    await admin.cleanup();
  }
});
