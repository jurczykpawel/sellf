/** Product list actions scoped to the test's own row, whatever else the shared database holds. */
import type { Page } from '@playwright/test';

/** Searches the list for the product's unique name and returns its row. */
export async function findProductRow(page: Page, name: string) {
  await page.getByPlaceholder(/Szukaj|Search/i).first().fill(name);
  return page.locator('tr').filter({ has: page.getByText(name, { exact: true }) });
}

/** Opens the row's ⋯ menu and clicks an entry of that menu. */
export async function clickRowMenuItem(page: Page, name: string, item: RegExp) {
  const row = await findProductRow(page, name);
  await row.locator('button[aria-expanded]').click();
  await row.locator('button').filter({ hasText: item }).click();
}
