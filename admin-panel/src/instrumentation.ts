export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertProductionStartupConfig } = await import('@/lib/security/startup-assertions');
    assertProductionStartupConfig();

    const { allowSlowConnects } = await import('@/lib/network/connect-attempts');
    allowSlowConnects();
    if (process.env.SELLF_STARTUP_PROBE === '1') return;

    // Best-effort background starts: a load-time or runtime throw in either must
    // never break register()/boot, so each is wrapped independently.
    try {
      const { startKeepAlive } = await import('@/lib/supabase/keep-alive');
      startKeepAlive();
    } catch (error) {
      console.warn('[keep-alive] failed to start:', error);
    }

    try {
      const { refreshPublicLicenseSnapshot, startPublicLicenseRefresh } = await import('@/lib/license/public-snapshot');
      startPublicLicenseRefresh();
      await Promise.race([
        refreshPublicLicenseSnapshot(),
        new Promise<void>(resolve => setTimeout(resolve, 2_000)),
      ]);
    } catch {
      console.warn('[license] Background refresh unavailable');
    }

    try {
      const { startTemplateLicenseRefresh } = await import('@/lib/storefront-templates/template-license-snapshot');
      startTemplateLicenseRefresh();
    } catch {
      console.warn('[templates] Background refresh unavailable');
    }


    try {
      const { startBusinessEvents } = await import('@/lib/services/business-events');
      startBusinessEvents();
    } catch { console.warn('[business-events] Scheduler unavailable'); }

    try {
      const { startAuthMailRetries } = await import('@/lib/auth/magic-link/retry');
      startAuthMailRetries();
    } catch { console.warn('[auth-mail-retry] Scheduler unavailable'); }

    try {
      const { startLicenseReissue } = await import('@/lib/license-keys/reissue');
      startLicenseReissue();
    } catch { console.warn('[license-reissue] Scheduler unavailable'); }

    // One-time conversion of a Meta CAPI token saved before encryption at rest.
    // Runs in the background; on any failure the stored value stays as it is
    // and is converted on the next server read instead.
    try {
      const { upgradeStoredLegacyCapiToken } = await import('@/lib/integrations/capi-token');
      const { createAdminClient } = await import('@/lib/supabase/admin');
      void upgradeStoredLegacyCapiToken(createAdminClient()).then((converted) => {
        if (converted) console.log('[capi-token] Stored Meta CAPI token converted to encrypted storage.');
      });
    } catch (error) {
      console.warn('[capi-token] legacy token conversion skipped:', error);
    }

    // Outbound webhook signing secrets saved readable by earlier versions are
    // encrypted in place with their value unchanged (no-op once converted).
    try {
      const { encryptStoredWebhookSecrets } = await import('@/lib/webhooks/signing-secret');
      const { createAdminClient } = await import('@/lib/supabase/admin');
      void encryptStoredWebhookSecrets(createAdminClient()).then((converted) => {
        if (converted) console.log(`[webhook-secrets] ${converted} stored signing secret(s) converted to encrypted storage.`);
      });
    } catch (error) {
      console.warn('[webhook-secrets] conversion skipped:', error);
    }

    try {
      const { startTelemetry } = await import('@/lib/telemetry/scheduler');
      if (startTelemetry()) {
        console.log('[telemetry] Sellf sends anonymous, opt-out usage telemetry (no PII, no revenue). Disable with SELLF_TELEMETRY_DISABLED=true.');
      }
    } catch (error) {
      console.warn('[telemetry] failed to start:', error);
    }
  }
}
