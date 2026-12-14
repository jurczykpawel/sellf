/**
 * Opens the refund request list narrowed to one product, so a test finds its own rows whatever
 * else the shared database holds (the panel shows only the first page of requests).
 */
import type { Page } from '@playwright/test';

export async function openRefundRequestsForProduct(page: Page, productId: string, locale = 'pl'): Promise<void> {
  await page.route('**/api/v1/refund-requests?*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    url.searchParams.set('product_id', productId);
    await route.continue({ url: url.toString() });
  });
  await page.goto(`/${locale}/dashboard/refund-requests`);
}
