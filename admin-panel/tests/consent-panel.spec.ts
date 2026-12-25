/**
 * The "Consents" tab of the integrations panel: choose "Banner from your site", paste the code, save, check live,
 * allow a blocked address; refused code is not saved. The consent system is a stand-in (fixtures/fake-cmp).
 * The no-Pro case needs a server without E2E_MODE (which unlocks every Pro feature):
 * start it yourself and run with PW_REUSE_SERVER=1 CONSENT_PANEL_FREE=1.
 * @see docs/agents/features/consent-providers.md
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createTestAdmin, setAuthSession, supabaseAdmin } from './helpers/admin-auth';
import { waitForHydration } from './helpers/hydration';

test.describe.configure({ mode: 'serial' });

const CODE = '<script src="https://fake-cmp.test/cookiebot.js" data-cbid="panel"></script>';
const BLOCKED = 'https://blocked.fake-cmp.example';
const FREE = process.env.CONSENT_PANEL_FREE === '1';
const shots = process.env.CONSENT_SHOTS;
let admin: Awaited<ReturnType<typeof createTestAdmin>>;
let original: Record<string, unknown>;

test.beforeAll(async () => {
  admin = await createTestAdmin('consent-panel');
  const { data, error } = await supabaseAdmin.from('integrations_config').select('*').eq('id', 1).single();
  if (error || !data) throw error ?? new Error('integrations_config row 1 is missing');
  original = data;
});
test.afterAll(async () => { await admin.cleanup(); });
test.beforeEach(async ({ page }) => {
  // A release published on GitHub after this build would cover the panel with the update window.
  await page.route('**/api/v1/system/update-check*', route => route.fulfill({ json: { data: { update_available: false } } }));
  const { error } = await supabaseAdmin.from('integrations_config')
    .update({ consent_provider: 'sellf', external_consent: null, cookie_consent_enabled: false }).eq('id', 1);
  if (error) throw error;
});
test.afterEach(async () => {
  const { error } = await supabaseAdmin.from('integrations_config').upsert(original);
  if (error) throw error;
});

const stored = async () => (await supabaseAdmin.from('integrations_config').select('consent_provider, external_consent').eq('id', 1).single()).data!;

async function openConsents(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  // The stand-in also talks to an address the CSP does not know, and keeps an earlier "accept" of the visitor.
  const body = `${readFileSync(path.join(__dirname, 'fixtures/fake-cmp/cookiebot.js'), 'utf8')};fetch('${BLOCKED}/log').catch(function () {});`;
  await page.route('https://fake-cmp.test/**', route => route.fulfill({ contentType: 'application/javascript', body }));
  await page.route(`${BLOCKED}/**`, route => route.fulfill({ body: 'ok', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/en/login');
  await setAuthSession(page, admin.email, admin.password);
  await page.evaluate(() => localStorage.setItem('fake-cmp', 'accept'));
  await page.goto('/en/dashboard/integrations');
  const tab = page.getByRole('button', { name: 'Consents', exact: true });
  await waitForHydration(tab);
  await tab.click();
}

/** The button reads "Saving..." until the form has taken in the answer; the next change belongs after that. */
async function save(page: Page) {
  const button = page.getByRole('button', { name: 'Save Config' });
  await button.click();
  await expect(button).toBeEnabled({ timeout: 30000 });
}

test('saves the pasted banner, detects it live and allows a blocked address', async ({ page }) => {
  test.skip(FREE, 'needs a Pro server');
  await openConsents(page);
  await page.getByRole('radio', { name: /Banner from your site/ }).check();
  await page.locator('#consent_code').fill(CODE);
  await save(page);
  await expect.poll(async () => (await stored()).consent_provider).toBe('external');
  expect((await stored()).external_consent).toMatchObject({ adapter: 'auto', snippet: [{ src: 'https://fake-cmp.test/cookiebot.js', attrs: { async: '', 'data-cbid': 'panel' } }] });

  await page.getByRole('button', { name: 'Check live' }).click();
  const found = page.getByTestId('consent-check-ok');
  await expect(found).toContainText('Detected Cookiebot', { timeout: 60000 });
  await expect(found).toContainText('analytics yes, marketing yes');
  await expect(page.locator('[data-detected="cookiebot"]')).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/panel-detected.png`, fullPage: true });
  await expect(page.locator('iframe[data-consent-check]')).toHaveCount(0);

  // A browser that never decided: not detected, and the address the CSP refused can be allowed.
  await page.evaluate(() => localStorage.removeItem('fake-cmp'));
  await page.getByRole('button', { name: 'Check live' }).click();
  const missing = page.getByTestId('consent-check-missing');
  await expect(missing).toContainText(BLOCKED, { timeout: 60000 });
  if (shots) await page.screenshot({ path: `${shots}/panel-missing.png`, fullPage: true });
  await missing.getByRole('button', { name: 'Allow' }).click();
  await save(page);
  await expect.poll(async () => (await stored()).external_consent).toMatchObject({ origins: [BLOCKED] });

  // Back to the Sellf banner: the settings stay stored.
  await page.getByRole('radio', { name: /Sellf banner/ }).check();
  await save(page);
  await expect.poll(async () => (await stored()).consent_provider).toBe('sellf');
  expect((await stored()).external_consent).toMatchObject({ origins: [BLOCKED] });
});

test('refused code shows the reason and nothing is saved', async ({ page }) => {
  test.skip(FREE, 'needs a Pro server');
  await openConsents(page);
  await page.getByRole('radio', { name: /Banner from your site/ }).check();
  await page.locator('#consent_code').fill('<iframe src="https://fake-cmp.test/x"></iframe>');
  await expect(page.getByRole('alert').filter({ hasText: 'Only <script> tags are accepted' })).toContainText('iframe');
  await save(page);
  await expect(page.getByText('Only <script> tags are accepted').nth(1)).toBeVisible();
  expect(await stored()).toEqual({ consent_provider: 'sellf', external_consent: null });
});

test('TrackStack: the live check loads no GTM in its frame, even for a visitor who accepted', async ({ page }) => {
  test.skip(FREE, 'needs a Pro server');
  // The real visitor-prefs.js: it loads the seller's GTM by itself once the visitor has agreed.
  // vanilla-cookieconsent inside it hides its window from automated browsers, so the visitor here is not one.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  const gtm: string[] = [];
  await page.route('https://www.googletagmanager.com/**', route => { gtm.push(route.request().url()); return route.fulfill({ contentType: 'application/javascript', body: '// gtm stand-in' }); });
  const trackstack = { gtmId: 'GTM-PANEL01', tools: ['ga4'], sgtmOrigins: [], policyHref: '/privacy', cookie: { name: 'panel_consent' } };
  const { error } = await supabaseAdmin.from('integrations_config')
    .update({ consent_provider: 'external', cookie_consent_enabled: true, external_consent: { adapter: 'trackstack', snippet: [], trackstack } }).eq('id', 1);
  if (error) throw error;

  // Control: on a shop page TrackStack loads GTM after "accept all".
  await page.goto('/en/store');
  await page.locator('#cc-main [data-role="all"]').click({ timeout: 30000 });
  await expect.poll(() => gtm.length).toBeGreaterThan(0);

  await page.goto('/en/login');
  await setAuthSession(page, admin.email, admin.password);
  await page.goto('/en/dashboard/integrations');
  const tab = page.getByRole('button', { name: 'Consents', exact: true });
  await waitForHydration(tab);
  await tab.click();
  const before = gtm.length;
  const frames: string[] = [];
  page.on('framenavigated', f => { if (f !== page.mainFrame()) frames.push(f.url()); });
  await page.getByRole('button', { name: 'Check live' }).click();
  await expect(page.getByTestId('consent-check-ok')).toContainText('analytics yes', { timeout: 60000 });
  expect(frames.some(url => url.includes('/privacy'))).toBe(true);
  expect(gtm.length).toBe(before);
});

test('without Pro the banner from your site is locked', async ({ page }) => {
  test.skip(!FREE, 'the E2E server unlocks Pro; see the header of this file');
  await openConsents(page);
  await expect(page.getByRole('radio', { name: /Banner from your site/ })).toBeDisabled();
  await expect(page.getByRole('link', { name: /See Sellf Pro/ })).toHaveAttribute('href', 'https://sellf.techskills.academy/checkout/sellf-pro');
  if (shots) await page.screenshot({ path: `${shots}/panel-free.png`, fullPage: true });
});
