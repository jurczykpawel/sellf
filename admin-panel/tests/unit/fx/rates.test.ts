import { createServer } from 'node:http';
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
  [200, 145, 'GBP'],
  [200, 143, 'CAD'],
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

it('shares a silent provider request, aborts within four seconds and remembers the failure', async () => {
  let calls = 0;
  const server = createServer(() => { calls++; });
  server.setTimeout(4500);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing stub port');
    vi.stubEnv('CURRENCY_ECB_BASE_URL', `http://127.0.0.1:${address.port}/v1`);
    const load = () => rateFor('AUD', eur, 200);
    const start = Date.now();
    expect(await Promise.all([load(), load(), load()])).toEqual([null, null, null]);
    expect(Date.now() - start).toBeLessThan(4000);
    expect(await load()).toBeNull();
    expect(calls).toBe(1);
    expect(log).toHaveBeenCalledWith('[providerRates]', expect.any(String));
  } finally {
    log.mockRestore();
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
});

it('asks the provider again at once after the key is corrected', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const config = vi.mocked(getDecryptedCurrencyConfigInternal);
  const rates = { result: 'success', base_code: 'NOK', time_last_update_unix: Math.floor(Date.now() / 1000), conversion_rates: { EUR: 0.085 } };
  const request = vi.fn(async (url: string | URL | Request) =>
    String(url).includes('/right-key/') ? Response.json(rates) : new Response('', { status: 403 }));
  vi.stubGlobal('fetch', request);
  try {
    config.mockResolvedValue({ provider: 'exchangerate-api', apiKey: 'wrong-key' });
    expect(await rateFor('NOK', eur, 0)).toBeNull();
    expect(await rateFor('NOK', eur, 0)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    config.mockResolvedValue({ provider: 'exchangerate-api', apiKey: 'right-key' });
    expect(await rateFor('NOK', eur, 0)).toMatchObject({ fx_rate: 0.085 });
  } finally {
    config.mockResolvedValue({ provider: 'ecb', apiKey: null });
    vi.unstubAllGlobals();
    log.mockRestore();
  }
});
