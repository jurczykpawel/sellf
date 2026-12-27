// @vitest-environment happy-dom
/** A free product embedded with data-email opens with that address in its form. @see app/embed/v1/checkout.js/route.ts */
import { afterEach, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/dom';
import { GET } from '@/app/embed/v1/checkout.js/route';
vi.mock('@/lib/stripe/publishable-key', () => ({ getStripePublishableKey: () => 'pk_test_fixture' }));
vi.mock('@/lib/integrations/public-config', () => ({ getPublicIntegrationsConfig: async () => null }));
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it.each([['data-email="buyer@example.com"', 'buyer@example.com'], ['', '']])('fills the free form from "%s"', async (attribute, expected) => {
  document.body.innerHTML = `<div data-sellf-embed data-product-slug="gift" ${attribute}></div>`;
  const loader = document.createElement('script'); loader.src = 'https://sellf.test/embed/v1/checkout.js';
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(loader);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ kind: 'free' }) }));
  new Function(await (await GET()).text())();
  await waitFor(() => expect(document.querySelector('input[name=email]')).not.toBeNull());
  expect(document.querySelector<HTMLInputElement>('input[name=email]')!.value).toBe(expected);
});
