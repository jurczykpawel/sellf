// @vitest-environment happy-dom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const h=vi.hoisted(()=>({t:(key:string)=>key}));
vi.mock('next-intl',()=>({useTranslations:()=>h.t,useLocale:()=> 'en'}));
vi.mock('sonner',()=>({toast:{error:vi.fn(),success:vi.fn()}}));
import { toast } from 'sonner';
import IssuedLicensesSettings from '@/components/settings/IssuedLicensesSettings';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each(['500', 'offline'])('locks only the pending row and allows retry after %s', async failure => {
  const licenses = Array.from({ length: 2 }, () => ({
    id: crypto.randomUUID(), issued_at: new Date().toISOString(), issuance_source: 'purchase',
  }));
  const remove = vi.fn().mockImplementationOnce(() => failure === '500'
    ? Promise.resolve(new Response(null, { status: 500 }))
    : Promise.reject(new TypeError('offline')))
    .mockResolvedValue(new Response());
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => init?.method === 'DELETE'
    ? remove()
    : Response.json({ licenses, products: [], total: 2 }));
  render(createElement(IssuedLicensesSettings, { enabled: true }));
  const [first, second] = await screen.findAllByTitle<HTMLButtonElement>('revoke');
  fireEvent.click(first);
  fireEvent.click(first);
  expect(remove).toHaveBeenCalledTimes(1);
  expect(first.disabled).toBe(true);
  expect(first.getAttribute('aria-busy')).toBe('true');
  expect(second.disabled).toBe(false);
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('revokeError'));
  expect(first.disabled).toBe(false);
  fireEvent.click(first);
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('revoked'));
});
