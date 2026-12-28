/** Currency server actions: each export is one the panel calls. */
import { expect, it, vi } from 'vitest';
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

it('exports no conversion action', async () => {
  expect(Object.keys(await import('@/lib/actions/currency')).sort()).toEqual(['getExchangeRates', 'getUsedCurrencies']);
});
