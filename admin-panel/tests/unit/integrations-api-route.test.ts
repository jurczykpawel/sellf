import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ALL_SCOPES, API_SCOPES, isValidScope } from '@/lib/api';
import { validateIntegrations } from '@/lib/validations/integrations';

const m = vi.hoisted(() => ({ authenticate: vi.fn(), save: vi.fn(), row: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), authenticate: m.authenticate }));
vi.mock('@/lib/integrations/save-config', () => ({ saveIntegrationsConfig: m.save }));
vi.mock('@/lib/supabase/admin', () => ({
  createPlatformClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: m.row }) }) }) }),
}));

import { GET, PATCH } from '@/app/api/v1/integrations/route';

const req = (method: string, body?: unknown) => new NextRequest('http://localhost/api/v1/integrations', {
  method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
});

beforeEach(() => {
  vi.clearAllMocks();
  m.authenticate.mockResolvedValue({ method: 'api_key', admin: { userId: 'admin-1' }, apiKey: { id: 'key-1' }, scopes: [...ALL_SCOPES] });
  m.save.mockResolvedValue({ success: true, data: { id: 1, updated_at: 't', changed_fields: ['consent_provider'], detected_consent_adapter: null } });
});

describe('GET /api/v1/integrations', () => {
  it('returns the configuration without secrets', async () => {
    m.row.mockResolvedValue({ error: null, data: {
      id: 1, updated_at: 't', consent_provider: 'external', external_consent: { adapter: 'auto', snippet: [] },
      facebook_pixel_id: '1', facebook_capi_token: null, facebook_capi_token_encrypted: 'enc', facebook_capi_token_iv: 'iv',
      facebook_capi_token_tag: 'tag', sellf_license: 'a.b', gtm_container_id: null, currency_api_key_encrypted: 'c',
    } });
    const response = await GET(req('GET'));
    const { data } = await response.json();
    expect(response.status).toBe(200);
    expect(m.authenticate).toHaveBeenCalledWith(expect.anything(), [API_SCOPES.INTEGRATIONS_READ]);
    expect(data).toMatchObject({ facebook_pixel_id: '1', facebook_capi_token_set: true, consent_provider: 'external', updated_at: 't' });
    for (const key of ['facebook_capi_token', 'facebook_capi_token_encrypted', 'facebook_capi_token_iv', 'facebook_capi_token_tag', 'sellf_license', 'currency_api_key_encrypted']) {
      expect(data).not.toHaveProperty(key);
    }
  });
});

describe('PATCH /api/v1/integrations', () => {
  it('passes the key id to the shared save and returns its result', async () => {
    const response = await PATCH(req('PATCH', { consent_provider: 'external', external_consent: { adapter: 'auto', snippet: ' <script></script> ' }, facebook_pixel_id: ' 12 ' }));
    expect(response.status).toBe(200);
    expect(m.authenticate).toHaveBeenCalledWith(expect.anything(), [API_SCOPES.INTEGRATIONS_WRITE]);
    expect(m.save).toHaveBeenCalledWith(
      { consent_provider: 'external', external_consent: { adapter: 'auto', snippet: ' <script></script> ' }, facebook_pixel_id: '12' },
      { userId: 'admin-1', apiKeyId: 'key-1' },
    );
  });

  describe('fields that choose which code runs on shop pages or where purchase data goes', () => {
    const narrowKey = { method: 'api_key', admin: { userId: 'admin-1' }, apiKey: { id: 'key-1' }, scopes: [API_SCOPES.INTEGRATIONS_WRITE] };
    const codeFields = [
      { umami_script_url: 'https://stats.example.com/script.js' },
      { gtm_container_id: 'GTM-ABC123' },
      { gtm_server_container_url: 'https://gtm.example.com' },
      { umami_website_id: '7a0c1f52-3f0a-4c36-9d55-0d6a1b1f2c3d' },
      { facebook_pixel_id: '123456789012345' },
      { ga4_measurement_id: 'G-ABC123XYZ9' },
      { google_ads_conversion_id: 'AW-123456789' },
      { external_consent: { adapter: 'auto', snippet: '<script src="https://cmp.example.com/a.js"></script>' } },
    ];

    it.each(codeFields)('refuses %j from a key without full access', async (body) => {
      m.authenticate.mockResolvedValue(narrowKey);
      const response = await PATCH(req('PATCH', { ...body, gtm_ss_enabled: true }));
      expect(response.status).toBe(403);
      expect((await response.json()).error.message).toContain(Object.keys(body)[0]);
      expect(m.save).not.toHaveBeenCalled();
    });

    it.each(codeFields)('saves %j from a key with full access and from the panel session', async (body) => {
      expect((await PATCH(req('PATCH', body))).status).toBe(200);
      m.authenticate.mockResolvedValue({ method: 'session', admin: { userId: 'admin-1' }, scopes: [...ALL_SCOPES] });
      expect((await PATCH(req('PATCH', body))).status).toBe(200);
    });

    it('lets a narrow key clear them and change the other fields', async () => {
      m.authenticate.mockResolvedValue(narrowKey);
      expect((await PATCH(req('PATCH', { umami_script_url: null, gtm_container_id: ' ', external_consent: null, facebook_pixel_id: null, gtm_ss_enabled: false, conversion_tracking_mode: 'strict' }))).status).toBe(200);
    });

    it('accepts a full-access key made before newer scopes existed', async () => {
      const newer = ['imports:read', 'imports:write', 'licenses:read', 'licenses:write'];
      m.authenticate.mockResolvedValue({ ...narrowKey, scopes: ALL_SCOPES.filter((scope) => !newer.includes(scope)) });
      expect((await PATCH(req('PATCH', codeFields[0]))).status).toBe(200);
    });

    it.each(['users:write', 'system:write', 'payments:refund'])('refuses a key that lacks only %s', async (missing) => {
      m.authenticate.mockResolvedValue({ ...narrowKey, scopes: ALL_SCOPES.filter((scope) => scope !== missing) });
      expect((await PATCH(req('PATCH', codeFields[0]))).status).toBe(403);
    });
  });

  it('answers 403 when the save is refused for the licence', async () => {
    m.save.mockResolvedValue({ success: false, code: 'FORBIDDEN', error: 'Banner from your site requires a Pro license' });
    const response = await PATCH(req('PATCH', { consent_provider: 'external' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error.message).toBe('Banner from your site requires a Pro license');
  });

  it.each([
    [{ nope: 1 }],
    [{}],
    [{ consent_provider: 5 }],
    [{ external_consent: 'text' }],
    [{ fb_capi_enabled: 'yes' }],
  ])('answers 400 without saving: %j', async (body) => {
    expect((await PATCH(req('PATCH', body))).status).toBe(400);
    expect(m.save).not.toHaveBeenCalled();
  });

  it('defines the read scope and validates tracking formats', () => {
    expect(isValidScope('integrations:read')).toBe(true);
    expect(isValidScope('integrations:write')).toBe(true);
    expect(validateIntegrations({ gtm_container_id: 'GTM-ABC123', facebook_pixel_id: '1', facebook_capi_token: 'x'.repeat(40) }).isValid).toBe(true);
    const bad = validateIntegrations({ gtm_container_id: 'BAD', facebook_pixel_id: 'x', facebook_capi_token: 'short' });
    expect(Object.keys(bad.errors).sort()).toEqual(['facebook_capi_token', 'facebook_pixel_id', 'gtm_container_id']);
  });

  it('validates the GA4 measurement id (G-XXXXXXXX)', () => {
    expect(validateIntegrations({ ga4_measurement_id: 'G-ABC123XYZ9' }).isValid).toBe(true);
    expect(validateIntegrations({ ga4_measurement_id: null }).isValid).toBe(true);
    for (const bad of ['GTM-ABC123', 'g-abc123', 'UA-12345-1', 'G-', 'G-ABC 123', '<script>']) {
      expect(validateIntegrations({ ga4_measurement_id: bad }).errors).toHaveProperty('ga4_measurement_id');
    }
  });

  it('accepts and passes on ga4_measurement_id through PATCH', async () => {
    const response = await PATCH(req('PATCH', { ga4_measurement_id: ' G-ABC123XYZ9 ' }));
    expect(response.status).toBe(200);
    expect(m.save).toHaveBeenCalledWith({ ga4_measurement_id: 'G-ABC123XYZ9' }, { userId: 'admin-1', apiKeyId: 'key-1' });
  });
});
