-- The shop's own logo (Settings -> Shop), shown in auth mails and the panel, and the shop name in those mails.
-- The file lives in the database so it survives an image or release swap and is part of the backup.
CREATE TABLE public.shop_logo (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  png_base64 text NOT NULL CHECK (length(png_base64) <= 1398104),
  hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shop_logo ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role full access" ON public.shop_logo FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.shop_logo FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.shop_logo TO service_role;

-- NULL removes the logo. The file, the shop's address of it and the audit entry change together.
CREATE FUNCTION public.set_shop_logo(p_png_base64 text, p_performed_by uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_png bytea := decode(p_png_base64, 'base64');
  v_hash text := encode(sha256(v_png), 'hex');
  v_url text := '/auth-email-logo.png?v=' || left(v_hash, 16);
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_performed_by IS NULL OR octet_length(v_png) > 1048576 THEN
    RAISE EXCEPTION 'Invalid logo' USING ERRCODE = '22023';
  END IF;

  IF v_png IS NULL THEN
    DELETE FROM public.shop_logo WHERE only_row;
  ELSE
    INSERT INTO public.shop_logo (png_base64, hash) VALUES (p_png_base64, v_hash)
    ON CONFLICT (only_row) DO UPDATE SET png_base64 = EXCLUDED.png_base64, hash = EXCLUDED.hash, updated_at = now();
  END IF;
  INSERT INTO public.shop_config DEFAULT VALUES ON CONFLICT DO NOTHING;
  UPDATE public.shop_config SET logo_url = v_url, updated_at = now() WHERE id IS NOT NULL;

  INSERT INTO public.audit_log (table_name, operation, user_id, performed_by, new_values)
  VALUES ('shop_logo', CASE WHEN v_png IS NULL THEN 'DELETE' ELSE 'UPDATE' END, p_performed_by, p_performed_by,
    CASE WHEN v_png IS NOT NULL THEN jsonb_build_object('hash', v_hash, 'bytes', octet_length(v_png)) END);
  RETURN v_url;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_shop_logo(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shop_logo(text, uuid) TO service_role;

-- shop_name is mail content: written by Sellf for one mail, never kept from the account's own metadata.
CREATE OR REPLACE FUNCTION private.event_mail_keys() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT ARRAY['event_date','event_online_url','transfer_text','transfer','purchase_product','purchase_product_subject',
    'purchase_addons','purchase_amount','cancel_reason_text','license_expires_at','license_expires_text','access_on_placement',
    'mail_kind','pay_url','release_text','participants_url','license_keys','license_key','payment_received','lead_consent','license_replaced','delivery_consent','shop_name']
$$;

CREATE OR REPLACE FUNCTION public.prepare_event_mail(p_email text, p_data jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE mail_id uuid;
BEGIN
  IF length(p_data->>'event_date')>500 OR length(p_data->>'event_online_url')>2048
    OR (p_data->>'event_online_url') !~ '^https://[^[:space:]]+$'
    OR length(p_data->>'transfer_text')>2000 OR length(p_data->>'purchase_product')>500
    OR length(p_data->>'purchase_product_subject')>500
    OR length(p_data->>'purchase_addons')>2000
    OR length(p_data->>'purchase_amount')>100 OR (p_data->>'locale') NOT IN ('pl','en')
    OR (p_data->>'mail_kind') NOT IN ('transfer_placed','payment_reminder','order_cancelled','participants_needed')
    OR length(p_data->>'pay_url')>2048
    OR (p_data->>'pay_url') !~ '^https?://[^/[:space:]]+/(pl|en)/order/[0-9a-f-]{36}/transfer\?token=[0-9]{1,12}\.[A-Za-z0-9_-]{43}$'
    OR length(p_data->>'participants_url')>2048
    OR (p_data->>'participants_url') !~ '^https?://[^/[:space:]]+/(pl|en)/order/[0-9a-f-]{36}/participants\?token=[0-9]{1,12}\.[A-Za-z0-9_-]{43}$'
    OR (p_data ? 'access_on_placement' AND p_data->>'access_on_placement' NOT IN ('true','false'))
    OR length(p_data->>'shop_name')>200 OR length(p_data->>'release_text')>500 OR length(p_data->>'lead_consent')>500
    OR length(p_data->>'cancel_reason_text')>2000 OR length(p_data->>'license_expires_text')>100
    OR length(p_data->>'license_expires_at')>50
    OR (p_data ? 'license_keys' AND (jsonb_typeof(p_data->'license_keys') <> 'object'
      OR octet_length((p_data->'license_keys')::text)>65536
      OR EXISTS (SELECT 1 FROM jsonb_each_text(p_data->'license_keys') e
        WHERE length(e.key)>500 OR length(e.value)>4096 OR e.value !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')))
    OR length(p_data->>'license_key')>4096 OR (p_data->>'license_key') !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
    OR (p_data ? 'payment_received' AND (p_data->>'payment_received') <> 'true')
    OR (p_data ? 'license_replaced' AND (p_data->>'license_replaced') <> 'true')
    OR (p_data ? 'transfer' AND (jsonb_typeof(p_data->'transfer') <> 'object'
      OR octet_length((p_data->'transfer')::text)>2000
      OR EXISTS (SELECT 1 FROM jsonb_each(p_data->'transfer') e
        WHERE jsonb_typeof(e.value) <> 'string' OR e.key NOT IN ('holder','account','bank','title','amount','due'))))
    OR (p_data ? 'delivery_consent' AND (jsonb_typeof(p_data->'delivery_consent') <> 'object'
      OR octet_length((p_data->'delivery_consent')::text) > 65536))
    THEN RAISE EXCEPTION 'Invalid mail data' USING ERRCODE='22023'; END IF;
  DELETE FROM private.event_mail_context WHERE created_at < now() - interval '10 minutes';
  INSERT INTO private.event_mail_context(email, data) VALUES (lower(p_email), (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}')
    FROM jsonb_each(jsonb_strip_nulls(p_data)) e WHERE e.key = ANY (private.event_mail_keys())))
  ON CONFLICT (email) DO UPDATE SET id = gen_random_uuid(), data = EXCLUDED.data, created_at = now() RETURNING id INTO mail_id;
  UPDATE auth.users SET raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || jsonb_build_object('locale', coalesce(p_data->>'locale', 'en'))
    WHERE lower(email) = lower(p_email);
  RETURN mail_id;
END $_$;

UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data WHERE raw_user_meta_data ? 'shop_name';
UPDATE auth.identities SET identity_data = identity_data WHERE identity_data ? 'shop_name';
