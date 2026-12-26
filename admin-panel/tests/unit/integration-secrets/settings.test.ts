/** Integration settings are read and written by the server only; the browser gets the form's fields. */
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { db, keepSettings, settingsRow, signedInAdmin, sql } from './shop';

const { getIntegrationsConfig, updateIntegrationsConfig } = await import('@/lib/actions/integrations');
const currency = await import('@/lib/actions/currency-config');
const gus = await import('@/lib/actions/gus-config');

vi.stubEnv('GUS_API_KEY', '');
vi.stubEnv('CURRENCY_API_KEY', '');
keepSettings();
const admin = await signedInAdmin();

describe('the panel keeps saving every setting', () => {
  it('GUS key: save, read, switch off, delete', async () => {
    expect(await gus.saveGUSAPIKey({ apiKey: 'abcdef1234567890abcd', enabled: true })).toMatchObject({ success: true });
    expect((await gus.getGUSConfig()).data).toEqual({ enabled: true, hasKey: true });
    expect(await gus.saveGUSAPIKey({ apiKey: 'KEEP_EXISTING', enabled: false })).toMatchObject({ success: true });
    expect((await gus.getGUSConfig()).data).toEqual({ enabled: false, hasKey: true });
    expect(await gus.deleteGUSAPIKey()).toMatchObject({ success: true });
    expect((await gus.getGUSConfig()).data).toEqual({ enabled: false, hasKey: false });
  });

  it('currency provider: save, read, delete', async () => {
    expect(await currency.saveCurrencyConfig({ provider: 'fixer', apiKey: 'fixer-key-0123456789', enabled: true })).toMatchObject({ success: true });
    expect((await currency.getCurrencyConfig()).data).toMatchObject({ provider: 'fixer', hasKey: true });
    expect(await currency.deleteCurrencyConfig()).toMatchObject({ success: true });
    expect((await settingsRow())?.currency_api_key_encrypted).toBeNull();
  });

  it('pixel and consent banner, and the storefront reads the pixel', async () => {
    expect(await updateIntegrationsConfig({ facebook_pixel_id: '123456789', cookie_consent_enabled: false })).toEqual({ success: true });
    expect(await settingsRow()).toMatchObject({ facebook_pixel_id: '123456789', cookie_consent_enabled: false });
    const visitor = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const shown = await visitor.rpc('get_public_integrations_config');
    expect(shown.data).toMatchObject({ facebook_pixel_id: '123456789', cookie_consent_enabled: false });
    expect(JSON.stringify(shown.data)).not.toMatch(/_encrypted|sellf_license|capi_token/);
  });
});

describe('the administrator session over REST', () => {
  it('is refused reading, updating, adding and deleting the settings row', async () => {
    const before = await settingsRow();
    const answers = [
      await admin.client.from('integrations_config').select('*'),
      await admin.client.from('integrations_config').update({ facebook_pixel_id: '999' }).eq('id', 1),
      await admin.client.from('integrations_config').insert({ id: 1 }),
      await admin.client.from('integrations_config').delete().eq('id', 1),
    ];
    expect(answers.map(answer => answer.error?.code)).toEqual(['42501', '42501', '42501', '42501']);
    expect(await settingsRow()).toEqual(before);
    expect(sql(`SELECT count(*) FROM pg_publication_tables WHERE tablename='integrations_config';`)).toBe('0');
  });
});

describe('the settings sent to the browser', () => {
  it('carry the form fields and no stored ciphertext', async () => {
    const stored = { facebook_capi_token_encrypted: 'capi-cipher', facebook_capi_token_iv: 'capi-iv', facebook_capi_token_tag: 'capi-tag',
      currency_api_key_encrypted: 'currency-cipher', currency_api_key_iv: 'currency-iv', currency_api_key_tag: 'currency-tag',
      gus_api_key_encrypted: 'gus-cipher', gus_api_key_iv: 'gus-iv', gus_api_key_tag: 'gus-tag' };
    expect((await (await db()).from('integrations_config').update({ ...stored, sellf_license: null }).eq('id', 1)).error).toBeNull();
    const result = await getIntegrationsConfig();
    const sent = (result as { data: Record<string, unknown> }).data;
    expect(Object.keys(sent).filter(key => /(_encrypted|_iv|_tag)$/.test(key))).toEqual([]);
    for (const value of Object.values(stored)) expect(JSON.stringify(sent)).not.toContain(value);
    expect(Object.keys(sent).sort()).toEqual(['consent_logging_enabled', 'consent_provider', 'conversion_tracking_mode', 'cookie_consent_enabled',
      'external_consent', 'facebook_capi_token_set', 'facebook_pixel_id', 'facebook_test_event_code', 'fb_capi_enabled', 'ga4_measurement_id',
      'google_ads_conversion_id', 'google_ads_conversion_label', 'gtm_container_id', 'gtm_server_container_url', 'gtm_ss_enabled', 'sellf_license',
      'sellf_license_env_configured', 'sellf_license_env_status', 'sellf_license_status', 'umami_script_url', 'umami_website_id', 'updated_at']);
    expect(sent.facebook_capi_token_set).toBe(true);
  });
});
