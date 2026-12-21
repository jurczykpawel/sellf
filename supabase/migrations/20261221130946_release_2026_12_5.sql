-- 2026.12.5: GA4 Measurement ID for GTM Server-Side purchases (#141).
-- The standard server container routes the server purchase by the shop's GA4 stream
-- (its Meta tag fires only for that id), so Sellf has to know it.

ALTER TABLE public.integrations_config
  ADD COLUMN ga4_measurement_id text,
  ADD CONSTRAINT integrations_config_ga4_measurement_id_check CHECK (ga4_measurement_id IS NULL OR ga4_measurement_id ~ '^G-[A-Z0-9]{4,20}$');

COMMENT ON COLUMN public.integrations_config.ga4_measurement_id IS 'GA4 Measurement ID (G-XXXXXXXXXX) of the shop; the server container routes GTM Server-Side purchases by it';

CREATE OR REPLACE FUNCTION public.update_integrations_config(p_values jsonb, p_actor uuid, p_api_key_id uuid DEFAULT NULL::uuid, p_external_consent_allowed boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  editable constant text[] := ARRAY['gtm_container_id','gtm_server_container_url','gtm_ss_enabled','ga4_measurement_id','google_ads_conversion_id',
    'google_ads_conversion_label','facebook_pixel_id','facebook_capi_token','facebook_capi_token_encrypted','facebook_capi_token_iv',
    'facebook_capi_token_tag','facebook_test_event_code','fb_capi_enabled','conversion_tracking_mode','umami_website_id',
    'umami_script_url','cookie_consent_enabled','consent_logging_enabled','sellf_license','consent_provider','external_consent'];
  secret constant text[] := ARRAY['facebook_capi_token','facebook_capi_token_encrypted','facebook_capi_token_iv','facebook_capi_token_tag','sellf_license'];
  owner_id uuid;
  key_record public.api_keys%ROWTYPE;
  cur public.integrations_config%ROWTYPE;
  nxt public.integrations_config%ROWTYPE;
  changed text[];
  saved_at timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN'); END IF;
  SELECT id INTO owner_id FROM public.admin_users WHERE user_id = p_actor;
  IF owner_id IS NULL THEN RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN'); END IF;
  IF p_api_key_id IS NOT NULL THEN
    SELECT * INTO key_record FROM public.api_keys WHERE id = p_api_key_id;
    IF NOT FOUND OR key_record.admin_user_id IS DISTINCT FROM owner_id OR key_record.revoked_at IS NOT NULL OR
      (NOT key_record.is_active AND (key_record.rotation_grace_until IS NULL OR key_record.rotation_grace_until <= clock_timestamp())) OR
      (key_record.expires_at IS NOT NULL AND key_record.expires_at <= clock_timestamp()) OR
      NOT (key_record.scopes @> '["integrations:write"]'::jsonb OR key_record.scopes @> '["*"]'::jsonb) THEN
      RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN');
    END IF;
  END IF;
  IF jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_values) k WHERE k <> ALL (editable)) THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID');
  END IF;

  INSERT INTO public.integrations_config(id) VALUES (1) ON CONFLICT ON CONSTRAINT integrations_config_pkey DO NOTHING;
  SELECT * INTO STRICT cur FROM public.integrations_config WHERE id = 1 FOR UPDATE;
  BEGIN
    nxt := jsonb_populate_record(cur, p_values);
  EXCEPTION WHEN data_exception THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID');
  END;
  IF nxt.consent_provider = 'external' AND NOT p_external_consent_allowed
    AND (cur.consent_provider IS DISTINCT FROM 'external' OR cur.external_consent IS DISTINCT FROM nxt.external_consent) THEN
    RETURN jsonb_build_object('success', false, 'code', 'FEATURE_REQUIRED');
  END IF;

  BEGIN
    UPDATE public.integrations_config SET
      gtm_container_id = nxt.gtm_container_id, gtm_server_container_url = nxt.gtm_server_container_url,
      gtm_ss_enabled = nxt.gtm_ss_enabled, ga4_measurement_id = nxt.ga4_measurement_id, google_ads_conversion_id = nxt.google_ads_conversion_id,
      google_ads_conversion_label = nxt.google_ads_conversion_label, facebook_pixel_id = nxt.facebook_pixel_id,
      facebook_capi_token = nxt.facebook_capi_token, facebook_capi_token_encrypted = nxt.facebook_capi_token_encrypted,
      facebook_capi_token_iv = nxt.facebook_capi_token_iv, facebook_capi_token_tag = nxt.facebook_capi_token_tag,
      facebook_test_event_code = nxt.facebook_test_event_code, fb_capi_enabled = nxt.fb_capi_enabled,
      conversion_tracking_mode = nxt.conversion_tracking_mode, umami_website_id = nxt.umami_website_id,
      umami_script_url = nxt.umami_script_url, cookie_consent_enabled = nxt.cookie_consent_enabled,
      consent_logging_enabled = nxt.consent_logging_enabled, sellf_license = nxt.sellf_license,
      consent_provider = nxt.consent_provider, external_consent = nxt.external_consent, updated_at = now()
    WHERE id = 1
    RETURNING updated_at INTO saved_at;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID');
  END;

  SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO changed FROM jsonb_object_keys(p_values) k
    WHERE to_jsonb(cur)->k IS DISTINCT FROM to_jsonb(nxt)->k;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, old_values, new_values)
  VALUES ('integrations_config', 'UPDATE', p_actor, p_actor,
    (SELECT coalesce(jsonb_object_agg(k, CASE WHEN k = ANY (secret) THEN to_jsonb('[redacted]'::text) ELSE to_jsonb(cur)->k END), '{}'::jsonb) FROM unnest(changed) k),
    jsonb_build_object('action', 'integrations.settings', 'changed_fields', to_jsonb(changed),
      'values', (SELECT coalesce(jsonb_object_agg(k, CASE WHEN k = ANY (secret) THEN to_jsonb('[redacted]'::text) ELSE to_jsonb(nxt)->k END), '{}'::jsonb) FROM unnest(changed) k),
      'actor_method', CASE WHEN p_api_key_id IS NULL THEN 'session' ELSE 'api_key' END, 'api_key_id', p_api_key_id));
  RETURN jsonb_build_object('success', true, 'id', 1, 'updated_at', saved_at, 'changed_fields', to_jsonb(changed));
END;
$$;

REVOKE ALL ON FUNCTION public.update_integrations_config(jsonb, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_integrations_config(jsonb, uuid, uuid, boolean) TO service_role;

-- Refresh the decision for every reference the purchase snapshot can read.
CREATE OR REPLACE FUNCTION public.refresh_checkout_consent(p_refs text[], p_consent text)
RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  saved integer;
BEGIN
  IF p_consent IS NULL OR p_consent NOT IN ('none', 'analytics', 'marketing') THEN
    RAISE EXCEPTION 'Invalid consent level' USING ERRCODE = '22023';
  END IF;

  UPDATE public.checkout_attribution
  SET payload = payload || jsonb_build_object('consent', p_consent)
    || CASE WHEN p_consent = 'marketing' THEN '{}'::jsonb ELSE '{"click":null}'::jsonb END
    || CASE WHEN p_consent = 'none' THEN jsonb_build_object(
      'first', NULL, 'sessions_count', NULL, 'first_seen_at', NULL,
      'mode', CASE WHEN jsonb_typeof(payload->'last') = 'object' THEN 'url' ELSE 'none' END
    ) ELSE '{}'::jsonb END
  WHERE ref = ANY(p_refs);
  GET DIAGNOSTICS saved = ROW_COUNT;
  RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_checkout_consent(text[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_checkout_consent(text[], text) TO service_role;
