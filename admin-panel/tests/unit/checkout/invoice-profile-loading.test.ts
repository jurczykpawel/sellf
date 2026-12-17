// @vitest-environment happy-dom
/** Only a signed-in buyer has a saved profile: a guest's name field is never locked while one loads (W456). */
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useInvoiceData } from '@/hooks/useInvoiceData';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('loads nothing for a guest and the saved name once a buyer signs in', async () => {
  const fetch = vi.fn(async () => Response.json({ success: true, data: { full_name: 'Anna Nowak' } }));
  vi.stubGlobal('fetch', fetch);
  const view = renderHook(({ account }: { account?: string }) => useInvoiceData(account), { initialProps: {} });
  expect(fetch).not.toHaveBeenCalled();
  expect(view.result.current.isLoadingProfile).toBe(false);
  view.rerender({ account: 'anna@example.com' });
  expect(view.result.current.isLoadingProfile).toBe(true);
  await waitFor(() => expect(view.result.current.fullName).toBe('Anna Nowak'));
  expect(view.result.current.isLoadingProfile).toBe(false);
});
