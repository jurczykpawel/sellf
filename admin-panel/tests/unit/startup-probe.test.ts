import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { register } from '@/instrumentation';

const { check, connect, background } = vi.hoisted(() => ({
  check: vi.fn(), connect: vi.fn(), background: vi.fn(),
}));
vi.mock('@/lib/security/startup-assertions', () => ({ assertProductionStartupConfig: check }));
vi.mock('@/lib/network/connect-attempts', () => ({ allowSlowConnects: connect }));
vi.mock('@/lib/supabase/keep-alive', () => ({ startKeepAlive: background }));
vi.mock('@/lib/license/public-snapshot', () => ({ startPublicLicenseRefresh: background, refreshPublicLicenseSnapshot: background }));
vi.mock('@/lib/storefront-templates/template-license-snapshot', () => ({ startTemplateLicenseRefresh: background }));
vi.mock('@/lib/services/business-events', () => ({ startBusinessEvents: background }));
vi.mock('@/lib/auth/magic-link/retry', () => ({ startAuthMailRetries: background }));
vi.mock('@/lib/license-keys/reissue', () => ({ startLicenseReissue: background }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: background }));
vi.mock('@/lib/integrations/capi-token', () => ({ upgradeStoredLegacyCapiToken: async () => background() }));
vi.mock('@/lib/webhooks/signing-secret', () => ({ encryptStoredWebhookSecrets: async () => background() }));
vi.mock('@/lib/telemetry/scheduler', () => ({ startTelemetry: background }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', background);
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('SELLF_STARTUP_PROBE', '1');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('checks startup without running jobs or conversions', async () => {
  await register();
  expect(check).toHaveBeenCalledOnce();
  expect(connect).toHaveBeenCalledOnce();
  expect(background).not.toHaveBeenCalled();
  vi.stubEnv('SELLF_STARTUP_PROBE', undefined);
  await register();
  expect(background).toHaveBeenCalled();
});
