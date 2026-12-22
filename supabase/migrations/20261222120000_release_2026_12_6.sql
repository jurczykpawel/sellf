-- Seat holds.
-- Seat holds are counted per address and network, per network, and per address across networks,
-- so holds made from one network leave the address free on another.
CREATE OR REPLACE FUNCTION public.event_hold_limits(p_session_id uuid, p_email text, p_ip text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH max_holds AS (SELECT 3 AS per_email_and_network, 5 AS per_network, 10 AS per_email)
SELECT count(*) FILTER (WHERE lower(t.customer_email)=lower(p_email) AND t.metadata->>'event_ip' IS NOT DISTINCT FROM p_ip) < (SELECT per_email_and_network FROM max_holds)
  AND count(*) FILTER (WHERE t.metadata->>'event_ip'=p_ip) < (SELECT per_network FROM max_holds)
  AND count(*) FILTER (WHERE lower(t.customer_email)=lower(p_email)) < (SELECT per_email FROM max_holds)
FROM public.seat_reservations r JOIN public.payment_transactions t ON t.id=r.transaction_id
WHERE r.session_id=p_session_id AND r.status='held' AND (r.expires_at IS NULL OR r.expires_at > now());
$$;
REVOKE ALL ON FUNCTION public.event_hold_limits(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text) TO service_role;

-- Accounts belong to the owner of the mailbox.
-- The first confirmation of an address starts the account without a password set before it. Accounts an
-- administrator creates as confirmed never get a confirmation mail and keep theirs.
CREATE FUNCTION private.clear_account_password() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.encrypted_password := ''; RETURN NEW; END $$;
CREATE TRIGGER clear_password_on_first_confirmation BEFORE UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL AND OLD.confirmation_sent_at IS NOT NULL)
  EXECUTE FUNCTION private.clear_account_password();

-- A changed address ends what signed in under the previous one. Runs as the caller (the Auth service owns these tables).
CREATE FUNCTION private.end_account_sign_ins() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.encrypted_password := '';
  DELETE FROM auth.sessions WHERE user_id = OLD.id;
  DELETE FROM auth.identities WHERE user_id = OLD.id AND provider <> 'email';
  -- Passkeys exist only in newer Auth versions.
  IF to_regclass('auth.webauthn_credentials') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.webauthn_credentials WHERE user_id = $1' USING OLD.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER end_sign_ins_on_address_change BEFORE UPDATE OF email ON auth.users FOR EACH ROW
  WHEN (lower(OLD.email) <> lower(NEW.email)) EXECUTE FUNCTION private.end_account_sign_ins();

-- Buyers sign in by link, so only an administrator sets passwords. Auth ends every session when an administrator
-- sets one and keeps the caller's session when an account changes its own; at commit that tells them apart.
-- A session started in the same transaction (an opened invitation) is not an earlier one.
CREATE FUNCTION private.keep_administrator_password() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id = NEW.id AND s.xmin <> pg_current_xact_id()::xid)
    AND EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.id AND encrypted_password = NEW.encrypted_password) THEN
    RAISE EXCEPTION 'Passwords are set by an administrator' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER keep_administrator_password AFTER UPDATE OF encrypted_password ON auth.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.encrypted_password <> '' AND NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password AND session_user = 'supabase_auth_admin')
  EXECUTE FUNCTION private.keep_administrator_password();

-- Order content of account mails.
-- Auth renders mails from account metadata, which any caller of its public API can send. These keys are the
-- content the shop writes; an account holds them only while the shop is sending a mail to that address.
CREATE FUNCTION private.event_mail_keys() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY['event_date','event_online_url','transfer_text','transfer','purchase_product','purchase_product_subject',
    'purchase_addons','purchase_amount','cancel_reason_text','license_expires_at','license_expires_text','access_on_placement',
    'mail_kind','pay_url','release_text','participants_url','license_keys','license_key','payment_received']
$$;
CREATE TABLE private.event_mail_context (
  email text PRIMARY KEY, id uuid NOT NULL DEFAULT gen_random_uuid(), data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE private.event_mail_context ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role full access" ON private.event_mail_context FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON private.event_mail_context FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.with_event_mail(p_email text, p_metadata jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (coalesce(p_metadata, '{}') - private.event_mail_keys()) || coalesce((SELECT c.data FROM private.event_mail_context c
    WHERE c.email = lower(p_email) AND c.created_at > now() - interval '10 minutes'), '{}')
$$;
-- Auth keeps the request's metadata in memory over what a new row stores, and renders the first mail from the request
-- again while it creates the e-mail identity. So content the shop did not write becomes null in the new row (a null
-- replaces the value in memory) and the identity is created here; the nulls go when the mail is sent.
CREATE FUNCTION private.keep_account_mail_content() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE kept jsonb := private.with_event_mail(NEW.email, NEW.raw_user_meta_data);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF kept = NEW.raw_user_meta_data OR NOT NEW.raw_user_meta_data ?| private.event_mail_keys() THEN RETURN NEW; END IF;
    kept := (SELECT jsonb_object_agg(k, NULL::text) FROM unnest(private.event_mail_keys()) k) || kept || jsonb_build_object(
      'sub', NEW.id::text, 'email', NEW.email, 'email_verified', false, 'phone_verified', false);
  END IF;
  NEW.raw_user_meta_data := kept;
  RETURN NEW;
END $$;
CREATE TRIGGER keep_new_account_mail_content BEFORE INSERT ON auth.users FOR EACH ROW
  WHEN (NEW.raw_app_meta_data->>'provider' = 'email' AND NEW.raw_user_meta_data IS NOT NULL) EXECUTE FUNCTION private.keep_account_mail_content();
CREATE TRIGGER keep_account_mail_content BEFORE UPDATE OF raw_user_meta_data, confirmation_sent_at ON auth.users FOR EACH ROW
  WHEN (NEW.raw_user_meta_data IS NOT NULL) EXECUTE FUNCTION private.keep_account_mail_content();
CREATE FUNCTION private.create_email_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(private.event_mail_keys()) k WHERE NEW.raw_user_meta_data->k = 'null') THEN
    INSERT INTO auth.identities(user_id, provider, provider_id, identity_data, last_sign_in_at, created_at, updated_at)
    VALUES (NEW.id, 'email', NEW.id::text, NEW.raw_user_meta_data, now(), now(), now());
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER create_email_identity AFTER INSERT ON auth.users FOR EACH ROW
  WHEN (NEW.raw_app_meta_data->>'provider' = 'email') EXECUTE FUNCTION private.create_email_identity();

CREATE FUNCTION private.drop_identity_mail_content() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.identity_data := NEW.identity_data - private.event_mail_keys();
  IF TG_OP = 'INSERT' AND NEW.provider = 'email' THEN
    -- An account made through the admin API brings its own identity; it replaces the one created above.
    DELETE FROM auth.identities WHERE provider = 'email' AND provider_id = NEW.provider_id AND xmin = pg_current_xact_id()::xid;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER drop_identity_mail_content BEFORE INSERT OR UPDATE OF identity_data ON auth.identities FOR EACH ROW
  EXECUTE FUNCTION private.drop_identity_mail_content();

DROP FUNCTION public.prepare_event_mail(text, jsonb);
CREATE FUNCTION public.prepare_event_mail(p_email text, p_data jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $_$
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
    OR length(p_data->>'release_text')>500
    OR length(p_data->>'cancel_reason_text')>2000 OR length(p_data->>'license_expires_text')>100
    OR length(p_data->>'license_expires_at')>50
    OR (p_data ? 'license_keys' AND (jsonb_typeof(p_data->'license_keys') <> 'object'
      OR octet_length((p_data->'license_keys')::text)>65536
      OR EXISTS (SELECT 1 FROM jsonb_each_text(p_data->'license_keys') e
        WHERE length(e.key)>500 OR length(e.value)>4096 OR e.value !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')))
    OR length(p_data->>'license_key')>4096 OR (p_data->>'license_key') !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
    OR (p_data ? 'payment_received' AND (p_data->>'payment_received') <> 'true')
    OR (p_data ? 'transfer' AND (jsonb_typeof(p_data->'transfer') <> 'object'
      OR octet_length((p_data->'transfer')::text)>2000
      OR EXISTS (SELECT 1 FROM jsonb_each(p_data->'transfer') e
        WHERE jsonb_typeof(e.value) <> 'string' OR e.key NOT IN ('holder','account','bank','title','amount','due'))))
    THEN RAISE EXCEPTION 'Invalid mail data' USING ERRCODE='22023'; END IF;
  DELETE FROM private.event_mail_context WHERE created_at < now() - interval '10 minutes';
  INSERT INTO private.event_mail_context(email, data) VALUES (lower(p_email), (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}')
    FROM jsonb_each(jsonb_strip_nulls(p_data)) e WHERE e.key = ANY (private.event_mail_keys())))
  ON CONFLICT (email) DO UPDATE SET id = gen_random_uuid(), data = EXCLUDED.data, created_at = now() RETURNING id INTO mail_id;
  UPDATE auth.users SET raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || jsonb_build_object('locale', coalesce(p_data->>'locale', 'en'))
    WHERE lower(email) = lower(p_email);
  RETURN mail_id;
END $_$;
-- After the send: a mail started meanwhile for the same address has its own id and clears itself.
CREATE FUNCTION public.clear_event_mail(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE address text;
BEGIN
  DELETE FROM private.event_mail_context WHERE id = p_id RETURNING email INTO address;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data WHERE lower(email) = address;
END $$;
REVOKE EXECUTE ON FUNCTION public.prepare_event_mail(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.clear_event_mail(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_event_mail(text, jsonb), public.clear_event_mail(uuid) TO service_role;
REVOKE ALL ON FUNCTION private.clear_account_password(), private.end_account_sign_ins(), private.keep_administrator_password(),
  private.event_mail_keys(), private.with_event_mail(text, jsonb), private.keep_account_mail_content(),
  private.create_email_identity(), private.drop_identity_mail_content() FROM PUBLIC, anon, authenticated;

-- Content left by earlier mails.
UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data WHERE raw_user_meta_data ?| private.event_mail_keys();
UPDATE auth.identities SET identity_data = identity_data WHERE identity_data ?| private.event_mail_keys();

-- Buyer details of a guest order.
-- Anyone can place an order without an account for any address, so its buyer details wait here until the
-- signed-in owner of the address confirms them. One proposal per account; a decision keeps only the state.
CREATE TABLE public.guest_detail_proposals (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  details jsonb,
  ordered_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  screen_shown boolean NOT NULL DEFAULT false,
  CHECK ((status = 'pending') = (details IS NOT NULL))
);
ALTER TABLE public.guest_detail_proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role full access" ON public.guest_detail_proposals FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.guest_detail_proposals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.guest_detail_proposals TO service_role;

CREATE OR REPLACE FUNCTION public.migrate_guest_payment_data_to_profile(p_user_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  user_email_var text;
  latest_payment record;
  details jsonb;
BEGIN
  SELECT email INTO user_email_var FROM auth.users WHERE id = p_user_id AND email_confirmed_at IS NOT NULL;
  IF user_email_var IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'User not found');
  END IF;

  SELECT metadata AS m, created_at INTO latest_payment
  FROM public.payment_transactions
  WHERE customer_email = user_email_var
    AND user_id IS NULL  -- Guest purchases only
    AND status = 'completed'
    AND metadata IS NOT NULL
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    details := jsonb_strip_nulls(jsonb_build_object(
      'full_name', nullif(latest_payment.m->>'full_name', ''),
      'first_name', nullif(latest_payment.m->>'first_name', ''),
      'last_name', nullif(latest_payment.m->>'last_name', '')));
    IF latest_payment.m->>'needs_invoice' = 'true' THEN
      details := details || jsonb_strip_nulls(jsonb_build_object(
        'tax_id', nullif(latest_payment.m->>'nip', ''),
        'company_name', nullif(latest_payment.m->>'company_name', ''),
        'address_line1', nullif(latest_payment.m->>'address', ''),
        'city', nullif(latest_payment.m->>'city', ''),
        'zip_code', nullif(latest_payment.m->>'postal_code', ''),
        'country', nullif(latest_payment.m->>'country', '')));
    END IF;
    INSERT INTO public.guest_detail_proposals (user_id, details, ordered_at)
    SELECT p_user_id, details, latest_payment.created_at WHERE details <> '{}'::jsonb
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN json_build_object('success', true, 'email', user_email_var);
END;
$$;

-- The signed-in buyer's own waiting proposal; the account always comes from the session.
CREATE FUNCTION public.get_guest_details() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.check_rate_limit('guest_details', 1000, 3600) THEN RETURN NULL; END IF;
  RETURN (SELECT jsonb_build_object('details', p.details, 'ordered_at', p.ordered_at)
    FROM public.guest_detail_proposals p WHERE p.user_id = auth.uid() AND p.status = 'pending');
END $$;

-- True once: the sign-in that shows the confirmation screen.
CREATE FUNCTION public.take_guest_details_screen() RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.check_rate_limit('guest_details', 1000, 3600) THEN RETURN false; END IF;
  UPDATE public.guest_detail_proposals SET screen_shown = true
  WHERE user_id = auth.uid() AND status = 'pending' AND NOT screen_shown;
  RETURN FOUND;
END $$;

-- Confirms (writes the proposed fields to the profile) or rejects. A second call changes nothing.
CREATE FUNCTION public.decide_guest_details(p_confirm boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d jsonb;
BEGIN
  IF NOT public.check_rate_limit('guest_details', 1000, 3600) THEN RAISE EXCEPTION 'Too many requests'; END IF;
  SELECT p.details INTO d FROM public.guest_detail_proposals p
  WHERE p.user_id = auth.uid() AND p.status = 'pending' AND p_confirm IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_confirm THEN
    UPDATE public.profiles SET
      full_name = coalesce(d->>'full_name', full_name), first_name = coalesce(d->>'first_name', first_name),
      last_name = coalesce(d->>'last_name', last_name), tax_id = coalesce(d->>'tax_id', tax_id),
      company_name = coalesce(d->>'company_name', company_name), address_line1 = coalesce(d->>'address_line1', address_line1),
      city = coalesce(d->>'city', city), zip_code = coalesce(d->>'zip_code', zip_code),
      country = coalesce(d->>'country', country), updated_at = now()
    WHERE id = auth.uid();
  END IF;
  UPDATE public.guest_detail_proposals SET status = CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END, details = NULL
  WHERE user_id = auth.uid();
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.get_guest_details(), public.take_guest_details_screen(), public.decide_guest_details(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_guest_details(), public.take_guest_details_screen(), public.decide_guest_details(boolean) TO authenticated, service_role;

-- First administrator.
-- Registration gives no role. The application asks for it after a sign-in: a shop without an administrator
-- gets the configured address or, without one, the account whose address was confirmed first, within an hour of it.
CREATE OR REPLACE FUNCTION public.handle_new_user_registration() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('handle_new_user_registration'));

  INSERT INTO public.profiles (id, full_name, avatar_url)
  VALUES (NEW.id, NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'avatar_url')
  ON CONFLICT (id) DO NOTHING;

  IF NEW.email_confirmed_at IS NOT NULL THEN
    PERFORM public.migrate_guest_payment_data_to_profile(NEW.id);
    PERFORM public.claim_guest_purchases_for_user(NEW.id);
  END IF;

  PERFORM public.log_audit_entry('auth.users', 'INSERT', NULL, jsonb_build_object('email', NEW.email), NEW.id);
  RETURN NEW;
END $$;

CREATE FUNCTION public.claim_first_admin(p_user_id uuid, p_admin_email text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE configured text := nullif(lower(btrim(p_admin_email)), '');
BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_users) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('handle_new_user_registration'));
  INSERT INTO public.admin_users (user_id)
  SELECT u.id FROM auth.users u
  WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.admin_users)
    AND CASE WHEN configured IS NULL
      THEN u.email_confirmed_at > now() - interval '1 hour'
        AND NOT EXISTS (SELECT 1 FROM auth.users o WHERE (o.email_confirmed_at, o.id) < (u.email_confirmed_at, u.id))
      ELSE lower(btrim(u.email)) = configured END;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.claim_first_admin(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_first_admin(uuid, text) TO service_role;

-- Free products.
-- One rule, used by every database path that gives a product without payment; the application twin is
-- isFreeProduct() in lib/checkout-modules/profile.ts. An event is priced by its session tiers.
CREATE FUNCTION public.is_free_product(p_event_mode boolean, p_price numeric, p_allow_custom_price boolean, p_custom_price_min numeric)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(NOT coalesce(p_event_mode, false)
    AND CASE WHEN p_allow_custom_price THEN p_custom_price_min = 0 ELSE p_price = 0 END, false);
$$;
REVOKE ALL ON FUNCTION public.is_free_product(boolean, numeric, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_free_product(boolean, numeric, boolean, numeric) TO authenticated, service_role;

DROP POLICY "Combined INSERT policy for user_product_access" ON public.user_product_access;
CREATE POLICY "Combined INSERT policy for user_product_access" ON public.user_product_access FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()) OR ((SELECT auth.uid()) = user_id AND EXISTS (
    SELECT 1 FROM public.products p WHERE p.id = user_product_access.product_id
      AND public.is_free_product(p.event_mode, p.price, p.allow_custom_price, p.custom_price_min))));

CREATE OR REPLACE FUNCTION public.grant_free_product_access_impl(product_slug_param text, access_duration_days_param integer DEFAULT NULL::integer, coupon_code_param text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '2s'
    AS $$
DECLARE
    product_record RECORD;
    current_user_id UUID;
    v_access_expires_at TIMESTAMPTZ;
    v_capped_duration INTEGER;
    clean_slug TEXT; clean_coupon TEXT;
    coupon_result JSONB; v_coupon_id UUID;
    v_discount_type TEXT; v_discount_value NUMERIC; v_user_email TEXT;
    eligible BOOLEAN := FALSE;
    held public.user_product_access;
BEGIN
    IF product_slug_param IS NULL OR length(product_slug_param) = 0 OR length(product_slug_param) > 100 THEN
        RETURN FALSE;
    END IF;
    IF access_duration_days_param IS NOT NULL AND (access_duration_days_param < 0 OR access_duration_days_param > 3650) THEN
        RETURN FALSE;
    END IF;
    clean_slug := regexp_replace(product_slug_param, '[^a-zA-Z0-9_-]', '', 'g');
    IF clean_slug IS NULL OR length(clean_slug) = 0 THEN
        RETURN FALSE;
    END IF;
    current_user_id := auth.uid();
    IF current_user_id IS NULL THEN
        RETURN FALSE;
    END IF;
    SELECT email INTO v_user_email FROM auth.users WHERE id = current_user_id;
    SELECT id, price, currency, allow_custom_price, custom_price_min, auto_grant_duration_days, is_active,
           product_type, available_from, available_until, event_mode
      INTO product_record
      FROM public.products
      WHERE slug = clean_slug;
    IF NOT FOUND OR NOT product_record.is_active OR product_record.event_mode THEN
        RETURN FALSE;
    END IF;
    IF NOT public.is_free_grantable_now(product_record.product_type, product_record.available_from, product_record.available_until)
       AND NOT EXISTS (
         SELECT 1 FROM public.user_product_access upa
         WHERE upa.user_id = current_user_id
           AND upa.product_id = product_record.id
           AND (upa.access_expires_at IS NULL OR upa.access_expires_at > NOW())
       ) THEN
        RETURN FALSE;
    END IF;
    IF coupon_code_param IS NOT NULL THEN
        clean_coupon := regexp_replace(upper(coupon_code_param), '[^A-Z0-9_-]', '', 'g');
        IF length(clean_coupon) = 0 THEN
            RETURN FALSE;
        END IF;
        coupon_result := public.verify_coupon(
            code_param := clean_coupon,
            product_id_param := product_record.id,
            customer_email_param := v_user_email,
            currency_param := product_record.currency
        );
        IF (coupon_result ->> 'valid')::BOOLEAN IS DISTINCT FROM TRUE THEN
            RETURN FALSE;
        END IF;
        v_coupon_id := (coupon_result ->> 'id')::UUID;
        v_discount_type := coupon_result ->> 'discount_type';
        v_discount_value := (coupon_result ->> 'discount_value')::NUMERIC;
        IF v_discount_type = 'set_price' AND v_discount_value = 0 THEN
            eligible := TRUE;
        ELSIF v_discount_type = 'percentage' AND v_discount_value >= 100 THEN
            eligible := TRUE;
        ELSIF v_discount_type = 'fixed' AND v_discount_value >= greatest(product_record.price,
              CASE WHEN product_record.allow_custom_price THEN product_record.custom_price_min ELSE 0 END) THEN
            eligible := TRUE;
        ELSE
            RETURN FALSE;
        END IF;
    ELSE
        eligible := public.is_free_product(product_record.event_mode, product_record.price,
            product_record.allow_custom_price, product_record.custom_price_min);
    END IF;
    IF NOT eligible THEN
        RETURN FALSE;
    END IF;
    v_capped_duration := access_duration_days_param;
    IF v_capped_duration IS NOT NULL AND product_record.auto_grant_duration_days IS NOT NULL THEN
        v_capped_duration := LEAST(v_capped_duration, product_record.auto_grant_duration_days);
    END IF;
    IF v_capped_duration IS NOT NULL THEN
        v_access_expires_at := NOW() + INTERVAL '1 day' * v_capped_duration;
    ELSIF product_record.auto_grant_duration_days IS NOT NULL THEN
        v_access_expires_at := NOW() + INTERVAL '1 day' * product_record.auto_grant_duration_days;
    ELSE
        v_access_expires_at := NULL;
    END IF;
    SELECT * INTO held FROM public.user_product_access upa
    WHERE upa.user_id = current_user_id
      AND upa.product_id = product_record.id
      AND (upa.access_expires_at IS NULL OR upa.access_expires_at > NOW())
    FOR UPDATE;
    IF FOUND THEN
        IF held.independent_access IS NULL
           AND v_coupon_id IS NULL
           AND public.is_free_grantable_now(product_record.product_type, product_record.available_from, product_record.available_until)
           AND EXISTS (SELECT 1 FROM public.bundle_manual_components m WHERE m.component_access_id = held.id) THEN
            -- Held only through a bundle granted by hand: the claim is a source of its own, so revoking the
            -- bundle leaves it, with the period this claim gives. Only a claim open to anyone now: a coupon
            -- stays unused and can be redeemed once the bundle no longer gives the product.
            PERFORM set_config('sellf.manual_bundle', 'on', true);
            UPDATE public.user_product_access SET
                independent_access = public.access_independent_grant('add', NOW(), v_access_expires_at, held.version + 1),
                access_expires_at = CASE WHEN held.access_expires_at IS NULL OR v_access_expires_at IS NULL THEN NULL
                    ELSE greatest(held.access_expires_at, v_access_expires_at) END,
                expiry_notified_at = CASE WHEN v_access_expires_at IS NULL OR v_access_expires_at > held.access_expires_at
                    THEN NULL ELSE held.expiry_notified_at END,
                version = held.version + 1
              WHERE id = held.id;
            PERFORM set_config('sellf.manual_bundle', '', true);
        ELSIF held.grant_source = 'free'
           AND EXISTS (SELECT 1 FROM public.bundle_items b WHERE b.bundle_product_id = product_record.id
             AND NOT EXISTS (SELECT 1 FROM public.user_product_access c
               WHERE c.user_id = current_user_id AND c.product_id = b.component_product_id)) THEN
            -- Claiming a free bundle again gives the components an earlier failure left out, and only those,
            -- within a limit of its own: a component that keeps failing cannot fill admin_actions, nor spend
            -- the buyer's claims of other products.
            IF NOT public.check_rate_limit('bundle_component_retry'::TEXT, 20, 3600) THEN
                RETURN FALSE;
            END IF;
            PERFORM public.grant_bundle_components(current_user_id, product_record.id, p_missing_only => true);
        END IF;
        RETURN TRUE;
    END IF;
    IF NOT public.check_rate_limit('grant_free_product_access'::TEXT, 20, 3600) THEN
        RETURN FALSE;
    END IF;
    INSERT INTO public.user_product_access (user_id, product_id, access_expires_at, access_duration_days)
    VALUES (
        current_user_id,
        product_record.id,
        v_access_expires_at,
        COALESCE(v_capped_duration, product_record.auto_grant_duration_days)
    )
    ON CONFLICT (user_id, product_id)
    DO UPDATE SET
        access_expires_at = EXCLUDED.access_expires_at,
        access_duration_days = EXCLUDED.access_duration_days,
        access_granted_at = NOW();
    PERFORM public.grant_bundle_components(current_user_id, product_record.id);
    IF coupon_code_param IS NOT NULL AND v_coupon_id IS NOT NULL THEN
        INSERT INTO public.coupon_redemptions (
            coupon_id, customer_email, user_id, discount_amount, transaction_id
        )
        VALUES (
            v_coupon_id,
            v_user_email,
            current_user_id,
            product_record.price,  -- full-discount path: discount equals list price
            NULL
        );
        UPDATE public.coupons
           SET current_usage_count = current_usage_count + 1
         WHERE id = v_coupon_id;
        DELETE FROM public.coupon_reservations
         WHERE coupon_id = v_coupon_id
           AND customer_email = v_user_email;
    END IF;
    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_free_claimable_product(p_product_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.products p
    WHERE p.id = p_product_id
      AND p.is_active
      AND public.is_free_product(p.event_mode, p.price, p.allow_custom_price, p.custom_price_min)
      AND public.is_free_grantable_now(p.product_type, p.available_from, p.available_until)
  );
$$;


-- Seller minimum.
-- The smallest card payment of a currency; the SQL twin of minimumChargeAmount().
CREATE FUNCTION public.currency_minimum_charge(currency_code text) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE upper(currency_code)
    WHEN 'AED' THEN 2 WHEN 'CZK' THEN 15 WHEN 'DKK' THEN 2.5 WHEN 'GBP' THEN 0.3 WHEN 'HKD' THEN 4 WHEN 'HUF' THEN 175
    WHEN 'JPY' THEN 50 WHEN 'KRW' THEN 50 WHEN 'MXN' THEN 10 WHEN 'MYR' THEN 2 WHEN 'NOK' THEN 3 WHEN 'PLN' THEN 2
    WHEN 'RON' THEN 2 WHEN 'SEK' THEN 3 WHEN 'THB' THEN 10 ELSE 0.5 END::numeric;
$$;
REVOKE ALL ON FUNCTION public.currency_minimum_charge(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.currency_minimum_charge(text) TO service_role;

CREATE OR REPLACE FUNCTION public._price_order_lines(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  li public.payment_line_items%ROWTYPE;
  product public.products%ROWTYPE;
  entry jsonb;
  saved_lines jsonb := '[]'::jsonb;
  provider text := coalesce(p_order->>'payment_provider', 'stripe');
  main_id uuid := (p_order->>'product_id')::uuid;
  currency_code text := upper(p_order->>'currency');
  factor numeric := public.currency_minor_factor(currency_code);
  main_count integer := 0;
  charge numeric := 0;
  net_sum numeric := 0;
  tax_sum numeric := 0;
  basis numeric;
  tax numeric;
BEGIN
  IF jsonb_typeof(p_order) IS DISTINCT FROM 'object' OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array'
    OR octet_length(p_order::text) > 65536 OR octet_length(p_lines::text) > 131072 THEN
    RAISE EXCEPTION 'Invalid order payload' USING ERRCODE = '22023';
  END IF;
  IF provider NOT IN ('stripe','bank_transfer') OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 21 THEN
    RAISE EXCEPTION 'Invalid order provider or line count' USING ERRCODE = '22023';
  END IF;
  -- Validate all bindings and compute the payable amount before storing any rows.
  FOR entry IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid line'; END IF;
    li := jsonb_populate_record(NULL::public.payment_line_items, entry);
    SELECT * INTO product FROM public.products WHERE id = li.product_id AND is_active FOR SHARE;
    IF NOT FOUND OR upper(product.currency) IS DISTINCT FROM currency_code
      OR upper(li.currency) IS DISTINCT FROM currency_code THEN RAISE EXCEPTION 'Invalid line product or currency'; END IF;
    IF li.quantity IS NULL OR li.quantity NOT BETWEEN 1 AND 100
      OR li.unit_price IS NULL OR li.unit_price NOT BETWEEN 0 AND 99999999
      OR li.total_price IS DISTINCT FROM li.unit_price * li.quantity
      OR li.discounted_total IS NULL OR li.discounted_total NOT BETWEEN 0 AND 99999999
      OR li.discounted_total * factor <> round(li.discounted_total * factor)
      OR li.unit_price * factor <> round(li.unit_price * factor)
      OR (li.vat_rate IS NOT NULL AND li.vat_rate NOT BETWEEN 0 AND 100)
      OR (li.tax_behavior IS NOT NULL AND li.tax_behavior NOT IN ('inclusive','exclusive')) THEN
      RAISE EXCEPTION 'Invalid line pricing';
    END IF;
    IF li.item_type = 'main_product' AND li.product_id = main_id AND li.order_bump_id IS NULL THEN
      main_count := main_count + 1;
      IF product.allow_custom_price AND NOT coalesce(product.event_mode, false)
        AND li.unit_price < coalesce(product.custom_price_min, public.currency_minimum_charge(currency_code)) THEN
        RAISE EXCEPTION 'Price below the minimum of this product' USING ERRCODE = '22023';
      END IF;
    ELSIF li.item_type = 'order_bump' AND li.quantity = 1 AND EXISTS (
      SELECT 1 FROM public.order_bumps ob WHERE ob.id = li.order_bump_id
        AND ob.main_product_id = main_id AND ob.bump_product_id = li.product_id AND ob.is_active
    ) THEN NULL;
    ELSE RAISE EXCEPTION 'Invalid order line binding'; END IF;
    basis := round(li.discounted_total * factor);
    tax := CASE WHEN coalesce(li.vat_exempt, false) OR coalesce(li.vat_rate, 0) = 0 OR li.tax_behavior IS NULL THEN 0
      WHEN li.tax_behavior = 'inclusive' THEN round(basis * li.vat_rate / (100 + li.vat_rate))
      ELSE round(basis * li.vat_rate / 100) END;
    charge := charge + basis + CASE WHEN li.tax_behavior = 'exclusive' THEN tax ELSE 0 END;
    net_sum := net_sum + basis - CASE WHEN li.tax_behavior = 'inclusive' THEN tax ELSE 0 END;
    tax_sum := tax_sum + tax;
    li.net_amount := basis - CASE WHEN li.tax_behavior = 'inclusive' THEN tax ELSE 0 END;
    li.tax_amount := tax;
    saved_lines := saved_lines || jsonb_build_array(to_jsonb(li));
  END LOOP;
  IF main_count <> 1 THEN RAISE EXCEPTION 'Exactly one main product is required'; END IF;
  RETURN jsonb_build_object('lines', saved_lines, 'charge', charge, 'net_sum', net_sum, 'tax_sum', tax_sum);
END;
$$;
