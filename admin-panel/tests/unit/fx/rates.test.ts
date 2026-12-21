import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { chooseCurrency, rateFor } from '@/lib/fx/rates';
import { getDecryptedCurrencyConfigInternal } from '@/lib/integrations/internal-secrets';

vi.mock('@/lib/integrations/internal-secrets', () => ({
  getDecryptedCurrencyConfigInternal: vi.fn(async () => ({ provider: 'ecb', apiKey: null })),
}));
const eur = {
  currency: 'EUR',
  enabled: true,
  rate_mode: 'auto',
  fixed_rate: null,
  fixed_rate_base: null,
  margin_bps: null,
  rounding_enabled: null,
};
const fixed = { ...eur, rate_mode: 'fixed', fixed_rate: 0.22531, fixed_rate_base: 'PLN', margin_bps: 0 };
const shop = {
  default_currency: 'PLN',
  foreign_sales_mode: 'convert',
  fx_margin_bps: 200,
  fx_rounding_enabled: true,
  currencies: [fixed, { ...eur, currency: 'USD', enabled: false }],
  countries: [
    { country: 'DE', currency: 'EUR' },
    { country: 'US', currency: 'USD' },
  ],
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('uses cookie, country, then product and skips provider when off', async () => {
  const headers = new Headers({ 'cf-ipcountry': 'DE', 'x-vercel-ip-country': 'US' });
  expect((await chooseCurrency(shop, 'PLN', 'PLN', headers)).currency).toBe('PLN');
  expect((await chooseCurrency(shop, 'PLN', 'XYZ', headers)).currency).toBe('EUR');
  headers.delete('cf-ipcountry');
  expect((await chooseCurrency(shop, 'PLN', null, headers)).currency).toBe('PLN');
  expect(
    (await chooseCurrency({ ...shop, currencies: [eur], foreign_sales_mode: 'off' }, 'PLN', 'EUR', headers))
      .currency,
  ).toBe('PLN');
  expect(getDecryptedCurrencyConfigInternal).not.toHaveBeenCalled();
});

it.each([
  [500, 0, 'USD'],
  [200, 97, 'GBP'],
  [200, 1, 'CAD'],
] as const)('handles HTTP %i with rates aged %i hours', async (status, hours, base) => {
  const stub = spawn(process.execPath, ['scripts/fx-rate-stub-server.mjs'], {
    env: {
      ...process.env,
      FX_STUB_PORT: '0',
      FX_STUB_STATUS: String(status),
      FX_STUB_DATE: new Date(Date.now() - hours * 3600000).toISOString(),
    },
  });
  try {
    const [line] = await once(stub.stdout, 'data');
    const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)![0];
    vi.stubEnv('CURRENCY_ECB_BASE_URL', url + '/v1');
    const before = Date.now();
    const quote = await rateFor('PLN', fixed, 200);
    expect(quote).toMatchObject({ fx_rate: 0.22531, fx_source: 'fixed', fx_margin_bps: 0 });
    expect(Date.parse(quote!.fx_rate_at)).toBeGreaterThanOrEqual(before);
    const auto = await rateFor(base, fixed, 200);
    if (base === 'CAD') {
      expect(auto).toMatchObject({ fx_source: 'ecb', fx_rate_mid: 0.6667, fx_rate: 0.6667 });
      expect(await rateFor(base, eur, 200)).toMatchObject({ fx_rate: 0.680034, fx_margin_bps: 200 });
      expect(await rateFor(base, { ...eur, currency: 'CHF' }, 200)).toBeNull();
    } else expect(auto).toBeNull();
    expect((await (await fetch(url + '/__stats')).json()).requestCount).toBe(1);
  } finally {
    stub.kill();
    await once(stub, 'exit');
  }
});
