import type { Locator, Page } from '@playwright/test';

/** Click and wait for the payment action's own API response, armed first; a failure names the status and body. */
export async function clickPaymentAction(page: Page, button: Locator, action: 'cancel' | 'mark-paid') {
  const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === 'POST' && new RegExp(`/api/v1/payments/[^/]+/${action}$`).test(new URL(r.url()).pathname)), button.click()]);
  if (response.status() !== 200) throw new Error(`${action} answered ${response.status()}: ${(await response.text()).slice(0, 300)}`);
}
