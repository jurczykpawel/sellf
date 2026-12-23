import type { Page } from '@playwright/test';

/** The placement answer, read before the page moves on to the order (the browser drops the body after that). */
export async function transferPlacement<T = { orderId: string }>(page: Page, submit: () => Promise<unknown>): Promise<{ status: number; body: T }> {
  const url = '**/api/orders/bank-transfer';
  const answer = new Promise<{ status: number; body: T }>((resolve, reject) => {
    void page.route(url, async route => {
      try {
        const response = await route.fetch();
        resolve({ status: response.status(), body: await response.json() });
        await route.fulfill({ response });
      } catch (error) { reject(error); }
    }, { times: 1 });
  });
  await submit();
  return answer;
}
