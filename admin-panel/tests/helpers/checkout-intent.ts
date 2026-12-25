/** Observe automatic online checkout, or confirm an available method choice. */
import { test as base, expect } from './proxy-test';
import type { Locator, Page, Request, Response } from '@playwright/test';
import { assertStripeTransport } from './stripe-transport';

const captured = new WeakMap<Page, Response[]>();
function observeCheckout(page: Page): void {
  if (captured.has(page)) return;
  if (process.env.STRIPE_LIVE_E2E === '1') assertStripeTransport(page);
  let visit = 0;
  const requests = new WeakMap<Request, number>();
  captured.set(page, []);
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) { visit++; captured.set(page, []); }
    if (new URL(request.url()).pathname === '/api/create-payment-intent' && request.method() === 'POST' && !request.postDataJSON()?.expireOnly) requests.set(request, visit);
  });
  page.on('response', response => {
    if (requests.get(response.request()) === visit) captured.get(page)?.push(response);
  });
}
export const test = base.extend({ context: async ({ context }, runWithContext) => {
  context.pages().forEach(observeCheckout);
  context.on('page', observeCheckout);
  try { await runWithContext(context); } finally { context.off('page', observeCheckout); }
} });

export async function startNativeCheckout(page: Page): Promise<Response> {
  const start = page.getByRole('button', { name: /^(Continue to payment|Przejdź do płatności)$/ });
  const online = page.locator('input[name=payment-method][value=online]');
  await expect.poll(async () => await start.isVisible() || !!captured.get(page)?.length || (await online.isVisible() && !await online.isChecked()), { timeout: 90000 }).toBe(true);
  if (!captured.get(page)?.length && await online.isVisible() && !await online.isChecked()) {
    await online.check();
    await expect.poll(() => captured.get(page)?.length ?? 0, { timeout: 90000 }).toBeGreaterThan(0);
  }
  if (await start.isVisible()) {
    await expect(start).toBeEnabled();
    await start.click();
    await expect.poll(() => captured.get(page)?.length ?? 0, { timeout: 90000 }).toBeGreaterThan(0);
  }
  expect(captured.get(page)!.at(-1)!.status()).toBe(200);
  await expect(page.locator('[data-test-email]')).toBeVisible({ timeout: 90000 });
  const response = captured.get(page)!.at(-1)!;
  captured.set(page, []);
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(typeof body.clientSecret).toBe('string');
  expect(body.clientSecret.length).toBeGreaterThan(0);
  // The page refreshes the old Stripe session before it mounts the new one, and the old card fields stay visible
  // meanwhile: a card typed there is lost and "Pay" stops on empty fields. The id is back only after the swap.
  if (body.checkoutSessionId) await expect(page.locator('[data-checkout-session-id]')).toBeAttached({ timeout: 90000 });
  return response;
}

/** Wait for the current native cart before typing into its Stripe fields. */
export async function waitForNativeCheckoutReady(page: Page): Promise<void> {
  const checkout = page.locator('[data-checkout-session-id]');
  await expect(checkout.locator('[data-test-email]')).toBeVisible({ timeout: 90000 });
  await expect(checkout.locator('button[type="submit"]')).not.toHaveAttribute('data-checkout-pending', 'true', { timeout: 90000 });
  await expect(checkout.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 90000 });
  await expect(checkout).toBeVisible({ timeout: 90000 });
}

export async function clickNativeCheckoutPay(page: Page): Promise<void> {
  await waitForNativeCheckoutReady(page);
  const pay = page.locator('[data-checkout-session-id] button[type="submit"]');
  await expect(pay).toBeEnabled({ timeout: 30000 });
  await clickStripePay(pay);
}

/**
 * Click Stripe's Pay button once it has stopped moving. Centre it (aligning the bottom edge to the viewport snaps the
 * scroll to whole pixels and can leave a fractional clip), let Stripe finish growing, centre the settled button again.
 * Positions are read in the top page's layout, so a button inside the Stripe iframe is measured like any other.
 */
export async function clickStripePay(pay: Locator): Promise<void> {
  await expect(pay).toBeVisible({ timeout: 30000 });
  for (let pass = 0; pass < 2; pass++) {
    await pay.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await waitForSettledPosition(pay);
  }
  const box = (await pay.boundingBox())!, view = pay.page().viewportSize()!;
  expect(box.y >= 0 && box.y + box.height <= view.height && box.x >= 0 && box.x + box.width <= view.width, `Pay button ${JSON.stringify(box)} outside viewport ${JSON.stringify(view)}`).toBe(true);
  await pay.click();
}

/**
 * Wait until Pay keeps its place for three reads in a row. Stripe grows its Payment Element after it scrolls into
 * view (in English the Link "Save my information for faster checkout" form, ~50 px), after Playwright's own
 * two-frame stability check, so the click lands on the blank space above Pay and nothing is submitted
 * (W404: J711 en twice in the release gate, 2 of ~80 local runs with two workers, no /api/validate-email in the trace).
 */
async function waitForSettledPosition(target: Locator): Promise<void> {
  let previous = '';
  let unchanged = 0;
  await expect.poll(async () => {
    const box = JSON.stringify(await target.boundingBox());
    unchanged = box === previous ? unchanged + 1 : 0;
    previous = box;
    return unchanged;
  }, { intervals: [250], timeout: 15000 }).toBeGreaterThanOrEqual(2);
}
