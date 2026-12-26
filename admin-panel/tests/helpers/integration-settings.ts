import type { SupabaseClient } from '@supabase/supabase-js';

/** Capture only the columns owned by this suite. Never log the saved credentials. */
export async function saveIntegrationSettings(db: SupabaseClient, currencyOnly = false) {
  const currency = 'currency_api_provider,currency_api_enabled,currency_api_key_encrypted,currency_api_key_iv,currency_api_key_tag';
  const columns = currencyOnly ? currency : [
    currency, 'gtm_container_id,gtm_server_container_url,gtm_ss_enabled,ga4_measurement_id',
    'facebook_pixel_id,facebook_capi_token,facebook_test_event_code,fb_capi_enabled',
    'facebook_capi_token_encrypted,facebook_capi_token_iv,facebook_capi_token_tag',
    'google_ads_conversion_id,google_ads_conversion_label,umami_website_id,umami_script_url',
    'cookie_consent_enabled,consent_logging_enabled,conversion_tracking_mode,consent_provider,external_consent',
  ].join(',');
  const { data } = await db.from('integrations_config').select(columns).eq('id', 1).maybeSingle().throwOnError().overrideTypes<Record<string, unknown> | null, { merge: false }>();
  return async () => {
    if (data) await db.from('integrations_config').upsert({ id: 1, ...data }).throwOnError();
    else await db.from('integrations_config').delete().eq('id', 1).throwOnError();
  };
}
