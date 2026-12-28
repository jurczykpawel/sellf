/** One save path for the panel and the API: validation, licence gate, encrypted token, audited RPC. */
import { describe, expect, it, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(), checkFeature: vi.fn(), revalidatePath: vi.fn(), revalidateTag: vi.fn(),
  encrypt: vi.fn(), verify: vi.fn(), demo: vi.fn(() => false),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: m.revalidatePath, revalidateTag: m.revalidateTag }));
vi.mock('@/lib/supabase/admin', () => ({ createPlatformClient: () => ({ rpc: m.rpc }) }));
vi.mock('@/lib/license/resolve', () => ({ checkFeature: m.checkFeature, verifyPlatformLicenseToken: m.verify }));
vi.mock('@/lib/integrations/capi-token', () => ({ capiTokenUpdateColumns: m.encrypt }));
vi.mock('@/lib/demo-guard', () => ({ isDemoMode: m.demo, DEMO_MODE_ERROR: 'demo' }));

import { saveIntegrationsConfig } from '@/lib/integrations/save-config';
import { validateIntegrations } from '@/lib/validations/integrations';

const actor = { userId: 'user-1', apiKeyId: 'key-1' };
const SNIPPET = '<script src="https://consent.cookiebot.com/uc.js" data-cbid="x"></script>';
const external = { consent_provider: 'external' as const, external_consent: { adapter: 'auto', snippet: SNIPPET } };

beforeEach(() => {
  vi.clearAllMocks();
  m.demo.mockReturnValue(false);
  m.encrypt.mockResolvedValue({});
  m.checkFeature.mockResolvedValue(true);
  m.rpc.mockResolvedValue({ data: { success: true, id: 1, updated_at: 't', changed_fields: ['consent_provider'] }, error: null });
});

describe('validateIntegrations consent fields', () => {
  it('checks the provider and the external settings; null settings are allowed', () => {
    expect(validateIntegrations({ consent_provider: 'x' as never }).errors.consent_provider).toBeDefined();
    expect(validateIntegrations({ external_consent: { adapter: 'nope', snippet: [] } }).errors.external_consent).toBeDefined();
    expect(validateIntegrations({ external_consent: { adapter: 'auto', snippet: '<iframe></iframe>' } }).errors.external_consent).toBeDefined();
    expect(validateIntegrations({ consent_provider: 'sellf', external_consent: null }).isValid).toBe(true);
    expect(validateIntegrations(external).isValid).toBe(true);
  });
});

describe('saveIntegrationsConfig', () => {
  it('stores parsed scripts through the audited RPC and reports the detected system', async () => {
    const result = await saveIntegrationsConfig(external, actor);
    expect(result).toEqual({ success: true, data: { id: 1, updated_at: 't', changed_fields: ['consent_provider'], detected_consent_adapter: 'cookiebot' } });
    expect(m.rpc).toHaveBeenCalledWith('update_integrations_config', expect.objectContaining({
      p_actor: 'user-1', p_api_key_id: 'key-1', p_external_consent_allowed: true,
    }));
    const values = m.rpc.mock.calls[0][1].p_values;
    expect(values.external_consent.snippet[0]).toMatchObject({ src: 'https://consent.cookiebot.com/uc.js' });
    expect(m.revalidatePath).toHaveBeenCalledWith('/dashboard/integrations');
    expect(m.revalidateTag).toHaveBeenCalledWith('integrations-config', { expire: 0 });
  });

  it('asks the licence only when the save touches the external banner', async () => {
    await saveIntegrationsConfig({ facebook_pixel_id: '123' }, actor);
    await saveIntegrationsConfig({ consent_provider: 'sellf' }, actor);
    expect(m.checkFeature).not.toHaveBeenCalled();
    expect(m.rpc.mock.calls[0][1].p_external_consent_allowed).toBe(false);
    await saveIntegrationsConfig({ external_consent: null }, actor);
    expect(m.checkFeature).toHaveBeenCalledWith('external-consent-banner', expect.anything());
  });

  it('sends the encrypted token columns, never the plain token', async () => {
    m.encrypt.mockResolvedValue({ facebook_capi_token_encrypted: 'e' });
    await saveIntegrationsConfig({ facebook_capi_token: 'x'.repeat(40) }, actor);
    expect(m.rpc.mock.calls[0][1].p_values).toEqual({ facebook_capi_token_encrypted: 'e' });
  });

  it('turns an emptied or padded GA4 id into null / the trimmed id before validation', async () => {
    await saveIntegrationsConfig({ ga4_measurement_id: '' }, actor);
    expect(m.rpc.mock.calls[0][1].p_values).toEqual({ ga4_measurement_id: null });
    await saveIntegrationsConfig({ ga4_measurement_id: '  G-ABC123XYZ9 ' }, actor);
    expect(m.rpc.mock.calls[1][1].p_values).toEqual({ ga4_measurement_id: 'G-ABC123XYZ9' });
    expect(await saveIntegrationsConfig({ ga4_measurement_id: 'bad id' }, actor)).toMatchObject({ code: 'INVALID_INPUT', details: { ga4_measurement_id: expect.anything() } });
  });

  it('maps failures to safe codes', async () => {
    const save = () => saveIntegrationsConfig({ consent_provider: 'sellf' }, actor);
    for (const [code, expected] of [['FEATURE_REQUIRED', 'FORBIDDEN'], ['INVALID', 'INVALID_INPUT'], ['FORBIDDEN', 'FORBIDDEN']]) {
      m.rpc.mockResolvedValue({ data: { success: false, code }, error: null });
      expect(await save()).toMatchObject({ success: false, code: expected });
    }
    m.rpc.mockResolvedValue({ data: null, error: { message: 'secret detail' } });
    const failed = await save();
    expect(failed).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(failed)).not.toContain('secret detail');
    m.encrypt.mockRejectedValue(new Error('secret detail'));
    expect(await save()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
  });

  it('refuses invalid input, an unverified licence and demo mode without writing', async () => {
    expect(await saveIntegrationsConfig({ gtm_container_id: 'bad' }, actor)).toMatchObject({ code: 'INVALID_INPUT', details: { gtm_container_id: expect.anything() } });
    m.verify.mockResolvedValue({ valid: false });
    expect(await saveIntegrationsConfig({ sellf_license: 'aaa.bbb' }, actor)).toMatchObject({ code: 'INVALID_INPUT', details: { sellf_license: expect.anything() } });
    m.demo.mockReturnValue(true);
    expect(await saveIntegrationsConfig({ consent_provider: 'sellf' }, actor)).toMatchObject({ success: false, code: 'FORBIDDEN' });
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid', 'signature', 'License validation failed'],
    ['revoked', 'revoked', 'This license has been revoked'],
  ])('tells the panel why a licence is %s and keeps the API text', async (licenseError, reason, text) => {
    vi.stubEnv('SITE_URL', 'https://shop.example.com');
    m.verify.mockResolvedValue({ valid: false, reason });
    expect(await saveIntegrationsConfig({ sellf_license: 'aaa.bbb' }, actor)).toMatchObject({ licenseError, details: { sellf_license: [text] } });
  });
});
