import { expect, type Page } from '@playwright/test';
import { waitForHydration } from './hydration';

/**
 * Ends the sign-in of a guest buyer on the product page. An order that carries buyer details stops at
 * /auth/guest-details first, where the buyer confirms them.
 */
export async function arriveAtProduct(page: Page, slug: string): Promise<void> {
  const product = new RegExp(`/p/${slug}(?:[/?]|$)`);
  await expect(page).toHaveURL(new RegExp(`/auth/guest-details\\?|${product.source}`), { timeout: 90000 });
  if (new URL(page.url()).pathname.endsWith('/auth/guest-details')) {
    const confirm = page.getByRole('button', { name: /^(Confirm details|Potwierdzam dane)$/ });
    await waitForHydration(confirm);
    await confirm.click();
  }
  await expect(page).toHaveURL(product, { timeout: 90000 });
}
