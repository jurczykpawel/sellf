\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE seen_audit AS SELECT id FROM public.audit_log;
CREATE FUNCTION pg_temp.assert_true(value boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF value IS DISTINCT FROM true THEN RAISE EXCEPTION 'Assertion failed: %', label; END IF;
  RAISE NOTICE 'PASS: %', label;
END;
$$;
CREATE FUNCTION pg_temp.state() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array((SELECT to_jsonb(c) - 'updated_at' FROM public.integrations_config c WHERE id = 1),
    (SELECT count(*) FROM public.audit_log WHERE table_name = 'integrations_config'));
$$;
CREATE FUNCTION pg_temp.save(vals jsonb, allowed boolean DEFAULT false, actor uuid DEFAULT 'dddddddd-0000-4000-a000-000000000000',
  key uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  INSERT INTO seen_audit SELECT id FROM public.audit_log WHERE id NOT IN (SELECT id FROM seen_audit);
  SELECT public.update_integrations_config(vals, actor, key, allowed);
$$;
CREATE FUNCTION pg_temp.reject(vals jsonb, expected text, allowed boolean DEFAULT false,
  actor uuid DEFAULT 'dddddddd-0000-4000-a000-000000000000', key uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE snapshot jsonb := pg_temp.state(); response jsonb;
BEGIN
  response := pg_temp.save(vals, allowed, actor, key);
  PERFORM pg_temp.assert_true(response->>'code' = expected, format('%s returns %s (got %s)', vals, expected, response));
  PERFORM pg_temp.assert_true(snapshot = pg_temp.state(), 'rejected save keeps config and audit');
END;
$$;
-- The entry the last save wrote: save() marks earlier entries as seen (one transaction shares one now()).
CREATE FUNCTION pg_temp.last_audit() RETURNS public.audit_log LANGUAGE plpgsql AS $$
DECLARE entry public.audit_log;
BEGIN
  SELECT * INTO STRICT entry FROM public.audit_log WHERE table_name = 'integrations_config' AND id NOT IN (SELECT id FROM seen_audit);
  INSERT INTO seen_audit VALUES (entry.id);
  RETURN entry;
END;
$$;

SELECT pg_temp.assert_true(to_regclass('public.custom_scripts') IS NULL, 'custom_scripts table removed');
SELECT pg_temp.assert_true((SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc
  WHERE oid = 'public.update_integrations_config(jsonb,uuid,uuid,boolean)'::regprocedure), 'RPC settings');
SELECT pg_temp.assert_true(NOT has_function_privilege(r, 'public.update_integrations_config(jsonb,uuid,uuid,boolean)', 'EXECUTE'), r || ' denied RPC')
FROM unnest(ARRAY['anon', 'authenticated']) r;

INSERT INTO public.integrations_config(id) VALUES (1) ON CONFLICT (id) DO NOTHING;
UPDATE public.integrations_config SET consent_provider = 'sellf', external_consent = NULL, gtm_container_id = NULL WHERE id = 1;

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"dddddddd-0000-4000-a000-000000000000"}', true);
SELECT pg_temp.reject('{"gtm_container_id":"GTM-AAA111"}', 'FORBIDDEN');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT pg_temp.reject('{"gtm_container_id":"GTM-AAA111"}', 'FORBIDDEN', false, 'aaaaaaaa-1111-4111-a111-111111111111');
SELECT pg_temp.reject('{"gtm_container_id":"GTM-AAA111"}', 'FORBIDDEN', false, NULL);
SELECT pg_temp.reject('{"gtm_container_id":"GTM-AAA111"}', 'FORBIDDEN', false, 'dddddddd-0000-4000-a000-000000000000', 'aaaaaaaa-9999-4999-a999-999999999999');
SELECT pg_temp.reject('{"currency_api_key_encrypted":"x"}', 'INVALID');
SELECT pg_temp.reject('{"id":2}', 'INVALID');
SELECT pg_temp.reject('[]', 'INVALID');
SELECT pg_temp.reject('{"consent_provider":"other"}', 'INVALID', true);
SELECT pg_temp.reject('{"consent_provider":"external"}', 'INVALID', true);

-- A plain save: one row, one audit entry, secrets never in the audit.
SELECT pg_temp.assert_true((pg_temp.save('{"gtm_container_id":"GTM-AAA111","facebook_capi_token_encrypted":"c2VjcmV0","facebook_capi_token_iv":"aXY=","facebook_capi_token_tag":"dGFn","facebook_capi_token":null}'))->>'success' = 'true', 'plain save succeeds');
SELECT pg_temp.assert_true((SELECT gtm_container_id = 'GTM-AAA111' AND facebook_capi_token_encrypted = 'c2VjcmV0' FROM public.integrations_config WHERE id = 1), 'plain save stored');
SELECT pg_temp.assert_true((SELECT performed_by = 'dddddddd-0000-4000-a000-000000000000' AND operation = 'UPDATE'
  AND new_values->>'action' = 'integrations.settings'
  AND new_values->'changed_fields' @> '["gtm_container_id","facebook_capi_token_encrypted"]'
  AND new_values->'values'->>'gtm_container_id' = 'GTM-AAA111'
  AND new_values->'values'->>'facebook_capi_token_encrypted' = '[redacted]'
  AND NOT (new_values::text LIKE '%c2VjcmV0%' OR old_values::text LIKE '%c2VjcmV0%')
  AND NOT (new_values->'changed_fields' ? 'facebook_capi_token')
  FROM pg_temp.last_audit()), 'audit lists changed fields with secrets redacted');
SELECT pg_temp.assert_true((pg_temp.save('{"sellf_license":"payload.sig"}'))->>'success' = 'true'
  AND (SELECT new_values->'values'->>'sellf_license' = '[redacted]' FROM pg_temp.last_audit()), 'license token redacted in audit');

-- External mode needs the external-consent feature to switch to it or to change its settings (P2).
SELECT pg_temp.reject('{"consent_provider":"external","external_consent":{"adapter":"cookiebot","snippet":[]}}', 'FEATURE_REQUIRED');
SELECT pg_temp.assert_true((pg_temp.save('{"consent_provider":"external","external_consent":{"adapter":"cookiebot","snippet":[]}}', true))->>'success' = 'true', 'switch to external with the feature');
SELECT pg_temp.assert_true((SELECT new_values->'values'->>'consent_provider' = 'external' AND old_values->>'consent_provider' = 'sellf' FROM pg_temp.last_audit()), 'mode change audited');
SELECT pg_temp.assert_true((SELECT (public.get_public_integrations_config())->>'consent_provider' = 'external'
  AND (public.get_public_integrations_config())->'external_consent'->>'adapter' = 'cookiebot'), 'public config carries external settings');
SELECT pg_temp.assert_true((pg_temp.save('{"gtm_container_id":"GTM-BBB222","consent_provider":"external","external_consent":{"snippet":[],"adapter":"cookiebot"}}'))->>'success' = 'true', 'unchanged external settings save without the feature');
SELECT pg_temp.reject('{"external_consent":{"adapter":"onetrust","snippet":[]}}', 'FEATURE_REQUIRED');
SELECT pg_temp.reject('{"external_consent":null}', 'INVALID', true);
SELECT pg_temp.assert_true((pg_temp.save('{"consent_provider":"sellf"}'))->>'success' = 'true', 'back to the Sellf banner without the feature');
SELECT pg_temp.assert_true((SELECT (public.get_public_integrations_config())->>'consent_provider' = 'sellf'
  AND (public.get_public_integrations_config())->'external_consent' = 'null'::jsonb), 'public config hides settings of an inactive mode');
SELECT pg_temp.reject('{"consent_provider":"external"}', 'FEATURE_REQUIRED');

-- API key actor: the key must belong to the acting administrator.
INSERT INTO public.api_keys(id, name, key_prefix, key_hash, admin_user_id, scopes)
SELECT 'aaaaaaaa-9999-4999-a999-999999999999', 'Integrations', 'sf_test_int1', 'integrations-config-test', id, '["integrations:write"]'
FROM public.admin_users WHERE user_id = 'dddddddd-0000-4000-a000-000000000000';
SELECT pg_temp.assert_true((pg_temp.save('{"umami_website_id":null}', false, 'dddddddd-0000-4000-a000-000000000000', 'aaaaaaaa-9999-4999-a999-999999999999'))->>'success' = 'true'
  AND (SELECT new_values->>'actor_method' = 'api_key' AND new_values->>'api_key_id' = 'aaaaaaaa-9999-4999-a999-999999999999' FROM pg_temp.last_audit()), 'API key save audited with its key');
UPDATE public.api_keys SET revoked_at = now(), is_active = false WHERE key_hash = 'integrations-config-test';
SELECT pg_temp.reject('{"umami_website_id":null}', 'FORBIDDEN', false, 'dddddddd-0000-4000-a000-000000000000', 'aaaaaaaa-9999-4999-a999-999999999999');
ROLLBACK;
