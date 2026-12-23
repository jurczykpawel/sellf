-- Seat holds.
-- Unpaid seats are limited by their number per address and per network: the largest order the seller
-- allows, at least five. No network address counts as one shared network. Order counts stay as well.
DROP FUNCTION public.event_hold_limits(uuid,text,text);
CREATE FUNCTION public.event_hold_limits(p_session_id uuid, p_email text, p_ip text, p_seats integer DEFAULT 1,
  p_exclude_transaction uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH largest AS (
  SELECT greatest(5, coalesce((SELECT (module->>'max')::integer FROM public.product_sessions s
    JOIN public.products p ON p.id=s.product_id
    CROSS JOIN LATERAL jsonb_array_elements(p.checkout_profile->'modules') module
    WHERE s.id=p_session_id AND module->>'id'='quantity'), 1)) AS seats
), held AS (
  SELECT r.quantity, lower(t.customer_email)=lower(p_email) AS same_email,
    coalesce(t.metadata->>'event_ip','')=coalesce(p_ip,'') AS same_network
  FROM public.seat_reservations r JOIN public.payment_transactions t ON t.id=r.transaction_id
  WHERE r.session_id=p_session_id AND r.status='held' AND (r.expires_at IS NULL OR r.expires_at > now())
    AND t.id IS DISTINCT FROM p_exclude_transaction
)
SELECT count(*) FILTER (WHERE same_email AND same_network) < 3
  AND count(*) FILTER (WHERE same_network) < 5
  AND count(*) FILTER (WHERE same_email) < 10
  AND coalesce(sum(quantity) FILTER (WHERE same_email), 0) + p_seats <= (SELECT seats FROM largest)
  AND coalesce(sum(quantity) FILTER (WHERE same_network), 0) + p_seats <= (SELECT seats FROM largest)
FROM held;
$$;
REVOKE EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text,integer,uuid) TO service_role;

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
    v_request_id UUID;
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
           product_type, available_from, available_until, event_mode, custom_checkout_fields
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
        -- Every attempt counts, before the code is looked at.
        IF NOT public.check_rate_limit('free_grant_coupon'::TEXT, 20, 3600) THEN
            RETURN FALSE;
        END IF;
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
              CASE WHEN product_record.allow_custom_price
                THEN coalesce(product_record.custom_price_min, public.currency_minimum_charge(product_record.currency)) ELSE 0 END) THEN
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
        -- TRUE with a coupon means the coupon was used; access already held leaves it unused.
        RETURN coupon_code_param IS NULL;
    END IF;
    -- A form with required fields is answered before the claim: the saved request of this account carries it.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(product_record.custom_checkout_fields, '[]'::jsonb)) f
               WHERE f->>'required' = 'true') THEN
        SELECT c.request_id INTO v_request_id FROM public.free_grant_context(product_record.id,
            nullif(current_setting('sellf.free_grant_context', true), '')::uuid) c;
        IF v_request_id IS NULL THEN
            RETURN FALSE;
        END IF;
        PERFORM set_config('sellf.free_grant_context', v_request_id::text, true);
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
           AND customer_email = v_user_email AND session_id IS NULL;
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


-- Order add-ons.
-- Without a special price, a pay-what-you-want add-on costs at least its minimum.
CREATE FUNCTION public.order_bump_price(p_bump_price numeric, p_price numeric, p_allow_custom_price boolean, p_custom_price_min numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(p_bump_price, CASE WHEN p_allow_custom_price THEN greatest(p_price, p_custom_price_min) ELSE p_price END);
$$;
REVOKE ALL ON FUNCTION public.order_bump_price(numeric, numeric, boolean, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_bump_price(numeric, numeric, boolean, numeric) TO service_role;

-- An offer is shown when both products are on sale, by the conditions of the products policy.
CREATE FUNCTION public.order_bump_on_sale(p_main_product_id uuid, p_bump_product_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*) = 2 FROM public.products p WHERE p.id IN (p_main_product_id, p_bump_product_id)
    AND p.is_active AND p.archived_at IS NULL
    AND (p.available_from IS NULL OR p.available_from <= now())
    AND (p.available_until IS NULL OR p.available_until >= now());
$$;
REVOKE ALL ON FUNCTION public.order_bump_on_sale(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.order_bump_on_sale(uuid, uuid) TO anon, authenticated, service_role;

DROP POLICY "Public can view active order bumps" ON public.order_bumps;
CREATE POLICY "Public can view active order bumps" ON public.order_bumps FOR SELECT
  USING (is_active AND public.order_bump_on_sale(main_product_id, bump_product_id));

CREATE OR REPLACE FUNCTION public.get_product_order_bumps(product_id_param uuid) RETURNS TABLE(bump_id uuid, bump_product_id uuid, bump_product_name text, bump_product_description text, bump_product_icon text, bump_price numeric, original_price numeric, bump_access_duration integer, bump_currency text, bump_title text, bump_description text, display_order integer, urgency_duration_minutes integer, vat_rate numeric, price_includes_vat boolean, vat_exempt boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    ob.id as bump_id,
    ob.bump_product_id,
    p.name as bump_product_name,
    p.description as bump_product_description,
    p.icon as bump_product_icon,
    public.order_bump_price(ob.bump_price, p.price, p.allow_custom_price, p.custom_price_min) as bump_price,
    p.price as original_price,
    COALESCE(ob.access_duration_days, p.auto_grant_duration_days) as bump_access_duration,
    p.currency as bump_currency,
    ob.bump_title,
    ob.bump_description,
    ob.display_order,
    ob.urgency_duration_minutes,
    p.vat_rate,
    p.price_includes_vat,
    p.vat_exempt
  FROM public.order_bumps ob
  INNER JOIN public.products p ON p.id = ob.bump_product_id
  WHERE ob.main_product_id = product_id_param
    AND ob.is_active = true
    AND public.order_bump_on_sale(ob.main_product_id, ob.bump_product_id)
  ORDER BY ob.display_order ASC, ob.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public._process_stripe_payment_completion_with_bump_impl(session_id_param text, product_id_param uuid, customer_email_param text, amount_total numeric, currency_param text, stripe_payment_intent_id text DEFAULT NULL::text, user_id_param uuid DEFAULT NULL::uuid, bump_product_ids_param uuid[] DEFAULT NULL::uuid[], coupon_id_param uuid DEFAULT NULL::uuid, amount_subtotal_param numeric DEFAULT NULL::numeric, allow_inactive_product_param boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '30s'
    AS $_$
DECLARE
  pi_param TEXT := stripe_payment_intent_id;
  current_user_id UUID;
  product_record RECORD;
  existing_user_id UUID;
  access_expires_at TIMESTAMPTZ := NULL;
  transaction_id_var UUID;
  pending_transaction_id UUID;
  bump_rec RECORD;
  total_bump_price NUMERIC := 0;
  bump_count INTEGER := 0;
  bump_ids_found UUID[] := '{}';
  main_line_item_price NUMERIC := 0;
  effective_unit_price NUMERIC := 0;
  existing_transaction_id UUID;
  caller_email TEXT;
  charge_basis NUMERIC := 0;  -- net for net-priced products, else gross
  minor_factor NUMERIC := public.currency_minor_factor(currency_param);  -- 100, or 1 for zero-decimal currencies
  saved_tx public.payment_transactions%ROWTYPE;
  saved_main public.payment_line_items%ROWTYPE;
  saved_total numeric;
  -- A paid payment of this installation (its Stripe marker) that no longer matches the product or its saved order
  -- is completed at the charged amount and recorded for the administrator (mismatch = the reason); any other
  -- payment is rejected as before. A charge below what the product or saved order requires that no earlier price
  -- explains (underpaid) is never granted automatically: it is returned with its reason, the webhook records it
  -- for the administrator and Stripe keeps retrying.
  own_payment boolean := coalesce(allow_inactive_product_param, false);
  mismatch text;
  underpaid boolean := false;
  missing_bumps uuid[] := '{}';
  free_bumps boolean := false;  -- bump lines at 0 when the charge cannot be split across them
  held_refunded_reason text;

BEGIN
  IF NOT public.check_rate_limit('process_stripe_payment_completion', 100, 3600) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Rate limit exceeded');
  END IF;

  IF session_id_param IS NULL OR length(session_id_param) = 0 OR length(session_id_param) > 255 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid session ID');
  END IF;

  IF NOT (session_id_param ~* '^(cs_|pi_)[a-zA-Z0-9_]+$') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid session ID format');
  END IF;

  IF product_id_param IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Product ID is required');
  END IF;

  IF NOT public.validate_email_format(customer_email_param) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Valid email address is required');
  END IF;

  IF amount_total IS NULL OR amount_total <= 0 OR amount_total > 99999999 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid amount');
  END IF;

  IF user_id_param IS NOT NULL THEN
    IF (select auth.role()) = 'service_role' THEN
      current_user_id := user_id_param;
    ELSIF auth.uid() = user_id_param THEN
      current_user_id := user_id_param;
    ELSE
      RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
    END IF;
  ELSE
    current_user_id := NULL;
  END IF;

  IF current_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = current_user_id AND email_confirmed_at IS NOT NULL
  ) THEN
    current_user_id := NULL;
  END IF;

  -- A held payment fully refunded in Stripe (record resolved as refunded, no order) is never completed later, e.g.
  -- on a manual redelivery or buyer verification after the price was restored: the refund was acknowledged, so no
  -- later refund event would revoke the access. The held reason is returned, so the webhook acknowledges it.
  SELECT details->>'reason' INTO held_refunded_reason FROM public.admin_actions
    WHERE action = 'stripe_payment_needs_reconciliation' AND target_id IN (session_id_param, pi_param)
      AND details->>'resolution' = 'refunded' AND details->>'order_number' IS NULL
      AND details->>'reason' <> 'product_deleted'
    LIMIT 1;
  IF held_refunded_reason IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Payment refunded', 'error_kind', 'data',
      'reconciliation_reason', held_refunded_reason);
  END IF;

  SELECT * INTO saved_tx FROM public.payment_transactions
  WHERE session_id = session_id_param OR (pi_param IS NOT NULL AND payment_transactions.stripe_payment_intent_id = pi_param)
  LIMIT 1 FOR UPDATE;
  IF saved_tx.pricing_snapshot_version IS NOT NULL THEN
    SELECT * INTO saved_main FROM public.payment_line_items
      WHERE transaction_id = saved_tx.id AND item_type = 'main_product';
    IF saved_tx.payment_provider <> 'stripe' OR saved_tx.product_id IS DISTINCT FROM product_id_param
      OR saved_main.product_id IS DISTINCT FROM product_id_param
      OR (SELECT count(*) FROM public.payment_line_items WHERE transaction_id = saved_tx.id AND item_type = 'main_product') <> 1
      OR upper(saved_tx.currency) IS DISTINCT FROM upper(currency_param)
      OR EXISTS (SELECT 1 FROM public.payment_line_items WHERE transaction_id = saved_tx.id
        AND (discounted_total IS NULL OR upper(currency) IS DISTINCT FROM upper(currency_param))) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Saved order details do not match', 'error_kind', 'data');
    END IF;
    -- A different coupon, order bump or amount than the saved order: the saved order (priced by the server) is
    -- what gets completed and granted.
    IF saved_tx.coupon_id IS DISTINCT FROM coupon_id_param
      OR EXISTS (SELECT 1 FROM unnest(bump_product_ids_param) bid WHERE NOT EXISTS (
        SELECT 1 FROM public.payment_line_items li WHERE li.transaction_id = saved_tx.id
          AND li.item_type = 'order_bump' AND li.product_id = bid)) THEN
      IF NOT own_payment THEN
        RETURN jsonb_build_object('success', false, 'error', 'Saved order details do not match', 'error_kind', 'data');
      END IF;
      mismatch := 'order_mismatch';
    END IF;
    SELECT round(sum(discounted_total) * minor_factor) INTO saved_total
      FROM public.payment_line_items WHERE transaction_id = saved_tx.id;
    charge_basis := CASE WHEN saved_main.tax_behavior = 'exclusive' THEN coalesce(amount_subtotal_param, amount_total) ELSE amount_total END;
    IF charge_basis IS DISTINCT FROM saved_total THEN
      IF NOT own_payment THEN
        RETURN jsonb_build_object('success', false, 'error', 'Saved order amount does not match', 'error_kind', 'data');
      END IF;
      mismatch := 'order_mismatch';
      IF charge_basis < saved_total THEN
        RETURN jsonb_build_object('success', false, 'error', 'Paid amount needs review', 'error_kind', 'data',
          'reconciliation_reason', mismatch);
      END IF;
    END IF;
    IF saved_tx.status = 'pending' THEN
      SELECT id INTO existing_user_id FROM auth.users
        WHERE email = customer_email_param AND email_confirmed_at IS NOT NULL;
      current_user_id := coalesce(current_user_id, existing_user_id);
      UPDATE public.payment_transactions SET status = 'completed', fulfillment_pending = true,
        user_id = current_user_id, customer_email = customer_email_param, updated_at = now()
        WHERE id = saved_tx.id;
      IF mismatch IS NOT NULL THEN
        PERFORM public._record_payment_reconciliation(saved_tx.id, mismatch, jsonb_build_object(
          'paid_coupon_id', coupon_id_param, 'paid_bump_product_ids', coalesce(bump_product_ids_param, '{}'::uuid[]),
          'saved_amount', saved_total));
      ELSE
        PERFORM public._attach_order_to_held_payment(saved_tx.id, ARRAY[pi_param, session_id_param]);
      END IF;
      RETURN public._order_grant_and_record(saved_tx.id, current_user_id, existing_user_id,
        user_id_param, saved_tx.coupon_id, 'consume_reservation') || jsonb_build_object('pricing_source', 'snapshot');
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.payment_transactions WHERE session_id = session_id_param AND status != 'pending') THEN
    IF current_user_id IS NOT NULL THEN
      SELECT email INTO caller_email FROM auth.users WHERE id = current_user_id AND email_confirmed_at IS NOT NULL;
      IF caller_email IS NOT NULL AND lower(caller_email) = lower(customer_email_param) THEN
        SELECT id INTO existing_transaction_id
        FROM public.payment_transactions
        WHERE session_id = session_id_param
        LIMIT 1;

        IF EXISTS (
          SELECT 1 FROM public.guest_purchases
          WHERE session_id = session_id_param AND claimed_by_user_id IS NULL
        ) THEN
          PERFORM public.grant_product_and_bundle_components(current_user_id, product_id_param, NULL, existing_transaction_id);
            PERFORM set_config('sellf.paid_order',existing_transaction_id::text,true);

          FOR bump_rec IN
            SELECT pli.product_id, pli.access_duration_override
            FROM public.payment_line_items pli
            WHERE pli.transaction_id = existing_transaction_id
              AND pli.item_type = 'order_bump'
          LOOP
            PERFORM public.grant_product_and_bundle_components(
              current_user_id, bump_rec.product_id, bump_rec.access_duration_override, existing_transaction_id
            );
          END LOOP;

          UPDATE public.guest_purchases
          SET claimed_by_user_id = current_user_id,
              claimed_at = NOW()
          WHERE session_id = session_id_param;

          UPDATE public.payment_transactions
          SET user_id = current_user_id,
              updated_at = NOW()
          WHERE id = existing_transaction_id AND user_id IS NULL;

          RETURN jsonb_build_object(
            'success', true,
            'scenario', 'idempotent_claimed_for_logged_in_user',
            'access_granted', true,
            'is_guest_purchase', false,
            'send_magic_link', false,
            'requires_login', false,
            'customer_email', customer_email_param
          );
        END IF;
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.guest_purchases WHERE session_id = session_id_param AND claimed_by_user_id IS NULL) THEN
      RETURN jsonb_build_object(
        'success', true,
        'scenario', 'guest_purchase_new_user_with_bump',
        'access_granted', false,
        'is_guest_purchase', true,
        'send_magic_link', true,
        'customer_email', customer_email_param,
        'message', 'Payment already processed (idempotent)'
      );
    ELSE
      RETURN jsonb_build_object(
        'success', true,
        'scenario', 'already_processed_idempotent',
        'access_granted', true,
        'already_had_access', true,
        'message', 'Payment already processed (idempotent)'
      );
    END IF;
  END IF;

  SELECT id, name, auto_grant_duration_days, price, currency, allow_custom_price, custom_price_min,
         sale_price, sale_price_until, sale_quantity_limit, sale_quantity_sold, price_includes_vat, is_active INTO product_record
  FROM public.products
  WHERE id = product_id_param;

  -- A paid session of this installation stays payable after the product was deactivated or archived;
  -- the amount and currency checks below still apply.
  IF NOT FOUND OR (NOT product_record.is_active AND NOT coalesce(allow_inactive_product_param, false)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Product not found or inactive');
  END IF;

  IF product_record.currency IS NOT NULL AND upper(currency_param) != upper(product_record.currency) THEN
    IF NOT own_payment THEN
      RAISE EXCEPTION 'Currency mismatch: expected %, got %',
        product_record.currency, currency_param;
    END IF;
    mismatch := 'currency_changed';
    underpaid := true;  -- not comparable with the product price
  END IF;

  effective_unit_price := CASE
    WHEN public.is_sale_price_active(
           product_record.sale_price,
           product_record.sale_price_until,
           product_record.sale_quantity_limit,
           product_record.sale_quantity_sold)
    THEN product_record.sale_price
    ELSE product_record.price
  END;

  IF bump_product_ids_param IS NOT NULL AND array_length(bump_product_ids_param, 1) > 20 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Too many bump products (max 20)');
  END IF;

  IF bump_product_ids_param IS NOT NULL AND array_length(bump_product_ids_param, 1) > 0 THEN
    FOR bump_rec IN
      SELECT
        p.id,
        p.name,
        ob.id as order_bump_id,
        COALESCE(ob.access_duration_days, p.auto_grant_duration_days) as auto_grant_duration_days,
        public.order_bump_price(ob.bump_price, p.price, p.allow_custom_price, p.custom_price_min) as price,
        p.currency
      FROM unnest(bump_product_ids_param) AS bid(id)
      JOIN public.products p ON p.id = bid.id
      JOIN public.order_bumps ob ON ob.bump_product_id = p.id AND ob.main_product_id = product_id_param
      WHERE coalesce(allow_inactive_product_param, false) OR (p.is_active AND ob.is_active)
    LOOP
      total_bump_price := total_bump_price + bump_rec.price;
      bump_count := bump_count + 1;
      bump_ids_found := array_append(bump_ids_found, bump_rec.id);
    END LOOP;
    -- An inactive bump stays payable for this installation; a deleted one cannot be granted.
    SELECT coalesce(array_agg(DISTINCT bid), '{}') INTO missing_bumps
      FROM unnest(bump_product_ids_param) bid WHERE bid <> ALL (bump_ids_found);
    IF own_payment AND cardinality(missing_bumps) > 0 THEN
      mismatch := coalesce(mismatch, 'bump_unavailable');
    END IF;
  END IF;

  charge_basis := CASE
    WHEN COALESCE(product_record.price_includes_vat, false) = false
         AND amount_subtotal_param IS NOT NULL
    THEN amount_subtotal_param
    ELSE amount_total
  END;

  IF product_record.price IS NOT NULL AND mismatch IS DISTINCT FROM 'currency_changed' THEN
    DECLARE
      expected_total NUMERIC;   -- full price + bumps (upper bound)
      effective_total NUMERIC;  -- effective (sale-aware) price + bumps (lower bound)
    BEGIN
      expected_total := product_record.price + total_bump_price;
      effective_total := effective_unit_price + total_bump_price;

      IF product_record.allow_custom_price = true THEN
        IF charge_basis < ((COALESCE(product_record.custom_price_min, 0) + total_bump_price) * minor_factor) THEN
          IF NOT own_payment THEN
            RAISE EXCEPTION 'Amount below minimum: got % (minor units), minimum is % (minor units)',
              charge_basis, ((COALESCE(product_record.custom_price_min, 0) + total_bump_price) * minor_factor);
          END IF;
          mismatch := coalesce(mismatch, 'below_minimum');
          underpaid := true;
        END IF;
      ELSIF coupon_id_param IS NULL THEN
        IF charge_basis < (effective_total * minor_factor) OR charge_basis > (expected_total * minor_factor) THEN
          IF NOT own_payment THEN
            RAISE EXCEPTION 'Amount mismatch: expected between % and % (minor units) (effective % + bumps %), got % (minor units)',
              (effective_total * minor_factor),
              (expected_total * minor_factor),
              (effective_unit_price * minor_factor),
              (total_bump_price * minor_factor),
              charge_basis;
          END IF;
          mismatch := coalesce(mismatch, 'price_changed');
          -- Below the price only when it is exactly the promotional price of a promotion that has ended since.
          underpaid := charge_basis < (effective_total * minor_factor) AND (product_record.sale_price IS NULL
            OR charge_basis IS DISTINCT FROM ((product_record.sale_price + total_bump_price) * minor_factor));
        END IF;
      ELSE
        IF charge_basis <= 0 THEN
          RAISE EXCEPTION 'Invalid amount with coupon: amount cannot be zero or negative';
        END IF;

        IF charge_basis > (expected_total * minor_factor) THEN
          IF NOT own_payment THEN
            RAISE EXCEPTION 'Amount too high with coupon: got % (minor units) but max possible is % (minor units)',
              charge_basis, (expected_total * minor_factor);
          END IF;
          mismatch := coalesce(mismatch, 'price_changed');
        END IF;
      END IF;
    END;
  END IF;

  IF underpaid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Paid amount needs review', 'error_kind', 'data',
      'reconciliation_reason', mismatch);
  END IF;

  IF mismatch IS NOT NULL THEN
    -- The order keeps the charged amount: the main line takes what the granted bumps do not.
    free_bumps := mismatch = 'currency_changed' OR charge_basis < total_bump_price * minor_factor;
    main_line_item_price := (charge_basis / minor_factor) - CASE WHEN free_bumps THEN 0 ELSE total_bump_price END;
  ELSIF product_record.allow_custom_price = true THEN
    main_line_item_price := (charge_basis / minor_factor) - total_bump_price;
    IF main_line_item_price < 0 THEN
      RAISE EXCEPTION 'Invalid PWYW line item amount: amount % (minor units) is lower than bump total %',
        charge_basis, total_bump_price;
    END IF;
  ELSE
    main_line_item_price := effective_unit_price;
  END IF;

  SELECT id INTO existing_user_id FROM auth.users WHERE email = customer_email_param AND email_confirmed_at IS NOT NULL;

  IF product_record.auto_grant_duration_days IS NOT NULL THEN
    access_expires_at := NOW() + (product_record.auto_grant_duration_days || ' days')::INTERVAL;
  END IF;

  BEGIN
    IF current_user_id IS NULL AND existing_user_id IS NOT NULL THEN
      current_user_id := existing_user_id;
    END IF;

    SELECT pt.id INTO pending_transaction_id
    FROM public.payment_transactions pt
    WHERE (pt.stripe_payment_intent_id = pi_param OR pt.session_id = session_id_param)
      AND pt.status = 'pending'
    LIMIT 1;

    IF pending_transaction_id IS NOT NULL THEN
      UPDATE public.payment_transactions
      SET
        status = 'completed',
        fulfillment_pending = true,
        user_id = current_user_id,
        customer_email = customer_email_param,
        metadata = metadata || jsonb_build_object(
          'has_bump', bump_count > 0,
          'bump_product_ids', bump_ids_found,
          'bump_count', bump_count,
          'has_coupon', coupon_id_param IS NOT NULL,
          'coupon_id', coupon_id_param,
          'converted_from_pending', true
        ),
        updated_at = NOW()
      WHERE id = pending_transaction_id
      RETURNING id INTO transaction_id_var;
    ELSE
      INSERT INTO public.payment_transactions (
        session_id, user_id, product_id, customer_email, amount, currency,
        stripe_payment_intent_id, status, fulfillment_pending, metadata
      ) VALUES (
        session_id_param, current_user_id, product_id_param, customer_email_param,
        amount_total, upper(currency_param), stripe_payment_intent_id, 'completed', true,
        jsonb_build_object(
          'has_bump', bump_count > 0,
          'bump_product_ids', bump_ids_found,
          'bump_count', bump_count,
          'has_coupon', coupon_id_param IS NOT NULL,
          'coupon_id', coupon_id_param
        )
      ) RETURNING id INTO transaction_id_var;
    END IF;

    INSERT INTO public.payment_line_items (
      transaction_id, product_id, item_type, quantity, unit_price, total_price,
      currency, product_name
    ) VALUES (
      transaction_id_var, product_id_param, 'main_product', 1,
      main_line_item_price, main_line_item_price,
      upper(currency_param), product_record.name
    );

    IF bump_count > 0 THEN
      FOR bump_rec IN
        SELECT
          p.id,
          p.name,
          ob.id as order_bump_id,
          ob.access_duration_days as access_duration_override,
          public.order_bump_price(ob.bump_price, p.price, p.allow_custom_price, p.custom_price_min) as price,
          p.currency
        FROM unnest(bump_ids_found) AS bid(id)
        JOIN public.products p ON p.id = bid.id
        JOIN public.order_bumps ob ON ob.bump_product_id = p.id AND ob.main_product_id = product_id_param
        WHERE coalesce(allow_inactive_product_param, false) OR (p.is_active AND ob.is_active)
      LOOP
        INSERT INTO public.payment_line_items (
          transaction_id, product_id, item_type, quantity, unit_price, total_price,
          currency, product_name, order_bump_id, access_duration_override
        ) VALUES (
          transaction_id_var, bump_rec.id, 'order_bump', 1,
          CASE WHEN free_bumps THEN 0 ELSE bump_rec.price END, CASE WHEN free_bumps THEN 0 ELSE bump_rec.price END,
          upper(CASE WHEN mismatch IS NULL THEN COALESCE(bump_rec.currency, currency_param) ELSE currency_param END), bump_rec.name,
          bump_rec.order_bump_id, bump_rec.access_duration_override
        );
      END LOOP;
    END IF;

    IF mismatch IS NOT NULL THEN
      PERFORM public._record_payment_reconciliation(transaction_id_var, mismatch, jsonb_build_object(
        'product_price', effective_unit_price, 'product_currency', upper(product_record.currency),
        'missing_bump_product_ids', missing_bumps));
    ELSE
      PERFORM public._attach_order_to_held_payment(transaction_id_var, ARRAY[pi_param, session_id_param]);
    END IF;
    RETURN public._order_grant_and_record(transaction_id_var, current_user_id, existing_user_id,
      user_id_param, coupon_id_param, 'consume_reservation');

  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_process_stripe_payment_completion_with_bump_impl error: % (SQLSTATE: %)', SQLERRM, SQLSTATE;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Payment processing failed. Please try again or contact support.',
      'code', SQLSTATE
    );
  END;
END;
$_$;

-- Payment session holds.
-- A use of a limited coupon and units of a limited sale price are held by one payment session, from
-- "Pay" (or from opening, for the embed) until that session ends. Rows without a session are the
-- short per-address reservations of verify_coupon.
ALTER TABLE public.coupon_reservations DROP CONSTRAINT coupon_reservations_coupon_id_customer_email_key,
  ALTER COLUMN coupon_id DROP NOT NULL, ALTER COLUMN customer_email DROP NOT NULL,
  ADD COLUMN product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  ADD COLUMN sale_quantity integer NOT NULL DEFAULT 0, ADD COLUMN source text;
CREATE UNIQUE INDEX coupon_reservations_email_key ON public.coupon_reservations (coupon_id, customer_email) WHERE session_id IS NULL;
CREATE UNIQUE INDEX coupon_reservations_session_key ON public.coupon_reservations (session_id);
CREATE INDEX coupon_reservations_product_idx ON public.coupon_reservations (product_id);
-- What the order's session held, kept after the hold ends.
ALTER TABLE public.payment_transactions ADD COLUMN held_coupon_id uuid, ADD COLUMN held_sale_quantity integer NOT NULL DEFAULT 0;

-- Sale units still free for this session or order: the limit less sold units, units held by other
-- sessions and units in unpaid transfers. NULL = no unit limit applies.
CREATE FUNCTION public.sale_units_left(p_product_id uuid, p_session_id text DEFAULT NULL, p_transaction_id uuid DEFAULT NULL)
RETURNS integer LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
SELECT greatest(0, p.sale_quantity_limit - coalesce(p.sale_quantity_sold, 0)
  - coalesce((SELECT sum(r.sale_quantity) FROM public.coupon_reservations r WHERE r.product_id=p.id AND r.expires_at>now()
      AND (p_session_id IS NULL OR r.session_id IS DISTINCT FROM p_session_id)), 0)
  - coalesce((SELECT sum(li.quantity) FROM public.payment_transactions t JOIN public.payment_line_items li ON li.transaction_id=t.id
      WHERE t.status='awaiting_payment' AND t.id IS DISTINCT FROM p_transaction_id AND li.product_id=p.id
        AND li.item_type='main_product' AND li.unit_price=p.sale_price), 0))::integer
FROM public.products p WHERE p.id=p_product_id AND p.sale_quantity_limit IS NOT NULL
  AND public.is_sale_price_active(p.sale_price, p.sale_price_until, p.sale_quantity_limit, p.sale_quantity_sold);
$$;

-- With a session id the holds of that session never count against it. It stores or renews the hold
-- only when p_store; otherwise it just checks.
CREATE FUNCTION public.hold_checkout_session(p_session_id text, p_product_id uuid, p_coupon_id uuid, p_quantity integer,
  p_unit_price numeric, p_currency text, p_email text, p_source text, p_expires_at timestamptz, p_store boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE units integer := 0; units_left integer; coupon jsonb; limited boolean := false; clean_email text := nullif(lower(btrim(p_email)), '');
  expires timestamptz := p_expires_at;
BEGIN
  -- Same lock order as the payment completion: the order first, then the sale and the code.
  IF p_store THEN PERFORM 1 FROM public.payment_transactions WHERE session_id=p_session_id FOR UPDATE; END IF;
  IF EXISTS (SELECT 1 FROM public.products WHERE id=p_product_id AND NOT coalesce(event_mode,false)
      AND sale_price=p_unit_price AND sale_quantity_limit IS NOT NULL) THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sale:'||p_product_id::text, 0));
    units_left := public.sale_units_left(p_product_id, p_session_id);
    IF units_left IS NOT NULL THEN
      IF units_left < p_quantity THEN RETURN jsonb_build_object('ok', false, 'reason', 'sale', 'left', units_left); END IF;
      units := p_quantity; limited := true;
    END IF;
  END IF;
  IF p_coupon_id IS NOT NULL THEN
    coupon := public._reserve_coupon(p_coupon_id, p_product_id, clean_email, p_currency, false, p_session_id);
    -- One network holds at most five uses of a code with a total limit.
    IF NOT coalesce((coupon->>'valid')::boolean, false) OR (p_session_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.coupons WHERE id=p_coupon_id AND usage_limit_global IS NOT NULL)
        AND (SELECT count(*) FROM public.coupon_reservations r
          WHERE r.coupon_id=p_coupon_id AND r.source=p_source AND r.expires_at>now() AND r.session_id IS DISTINCT FROM p_session_id) >= 5) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'coupon');
    END IF;
    IF EXISTS (SELECT 1 FROM public.coupons WHERE id=p_coupon_id AND usage_limit_global IS NOT NULL) THEN
      limited := true;
    ELSIF units=0 THEN
      -- A per-person limit alone keeps the session as it is; the hold ends within an hour.
      expires := LEAST(p_expires_at, now() + interval '60 minutes');
    END IF;
  END IF;
  IF p_session_id IS NOT NULL AND p_store THEN
    DELETE FROM public.coupon_reservations WHERE product_id=p_product_id AND expires_at<now();
    IF p_coupon_id IS NULL AND units=0 THEN
      DELETE FROM public.coupon_reservations WHERE session_id=p_session_id;
    ELSE
      INSERT INTO public.coupon_reservations(session_id, coupon_id, product_id, sale_quantity, customer_email, source, expires_at)
      VALUES (p_session_id, p_coupon_id, p_product_id, units, clean_email, p_source, expires)
      ON CONFLICT (session_id) DO UPDATE SET coupon_id=EXCLUDED.coupon_id, product_id=EXCLUDED.product_id,
        sale_quantity=EXCLUDED.sale_quantity, customer_email=EXCLUDED.customer_email, source=EXCLUDED.source,
        expires_at=EXCLUDED.expires_at, reserved_at=now();
    END IF;
    UPDATE public.payment_transactions SET held_coupon_id=p_coupon_id, held_sale_quantity=units WHERE session_id=p_session_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'limited', limited);
END $$;

-- A closed session, or a cart that changed its coupon, holds nothing.
CREATE FUNCTION public._release_checkout_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.coupon_reservations WHERE session_id=NEW.session_id;
  RETURN NEW;
END $$;
CREATE TRIGGER release_checkout_hold AFTER UPDATE OF status, coupon_id ON public.payment_transactions FOR EACH ROW
  WHEN ((NEW.status IN ('abandoned','cancelled') AND OLD.status IS DISTINCT FROM NEW.status) OR OLD.coupon_id IS DISTINCT FROM NEW.coupon_id)
  EXECUTE FUNCTION public._release_checkout_hold();

-- A transfer order takes sale units when it is placed.
CREATE FUNCTION public._check_transfer_sale_units() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE units_left integer;
BEGIN
  IF EXISTS (SELECT 1 FROM public.payment_transactions t JOIN public.products p ON p.id=NEW.product_id
      WHERE t.id=NEW.transaction_id AND t.payment_provider='bank_transfer' AND NOT coalesce(p.event_mode,false)
        AND p.sale_price=NEW.unit_price AND p.sale_quantity_limit IS NOT NULL) THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sale:'||NEW.product_id::text, 0));
    units_left := public.sale_units_left(NEW.product_id, NULL, NEW.transaction_id);
    IF units_left < NEW.quantity THEN
      RAISE EXCEPTION 'sale_units_unavailable' USING ERRCODE='P0409', DETAIL=units_left::text;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_transfer_sale_units AFTER INSERT ON public.payment_line_items FOR EACH ROW
  WHEN (NEW.item_type='main_product') EXECUTE FUNCTION public._check_transfer_sale_units();

-- Uses held by other sessions count against both limits.
DROP FUNCTION public._reserve_coupon(uuid,uuid,text,text,boolean);
CREATE FUNCTION public._reserve_coupon(coupon_id_param uuid, product_id_param uuid, customer_email_param text, currency_param text, reserve_param boolean DEFAULT true, p_session_id text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = ''
    AS $_$
DECLARE
  coupon_record RECORD;
  user_usage_count INTEGER; reserved_count INTEGER; available_slots INTEGER;
  existing_reservation_id UUID;
  clean_email TEXT;
BEGIN
  IF customer_email_param IS NOT NULL THEN
    clean_email := lower(trim(customer_email_param));
    IF clean_email ~ '[^[:print:]]' THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Invalid email format');
    END IF;
    IF clean_email = '' OR clean_email !~ '^[^@]+@[^@]+\.[^@]+$' THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Invalid email');
    END IF;
  ELSE
    clean_email := NULL;
  END IF;
  SELECT * INTO coupon_record
  FROM public.coupons
  WHERE id = coupon_id_param
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Invalid code');
  END IF;
  DELETE FROM public.coupon_reservations
  WHERE coupon_id = coupon_id_param AND expires_at < NOW();
  IF coupon_record.discount_type IN ('fixed', 'set_price') AND coupon_record.currency IS NOT NULL AND upper(coupon_record.currency) != upper(currency_param) THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Code invalid for this currency');
  END IF;
  IF jsonb_array_length(coupon_record.allowed_product_ids) > 0 THEN
    IF NOT (coupon_record.allowed_product_ids @> to_jsonb(product_id_param)) THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Code not valid for this product');
    END IF;
  END IF;
  IF jsonb_array_length(coupon_record.allowed_emails) > 0 THEN
    IF clean_email IS NULL OR NOT (coupon_record.allowed_emails @> to_jsonb(clean_email)) THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Code not authorized for this email');
    END IF;
  END IF;
  IF clean_email IS NOT NULL THEN
    SELECT COUNT(*) INTO user_usage_count
    FROM public.coupon_redemptions
    WHERE coupon_id = coupon_record.id AND customer_email = clean_email;
    user_usage_count := user_usage_count + (SELECT COUNT(*) FROM public.coupon_reservations
      WHERE coupon_id = coupon_record.id AND customer_email = clean_email AND expires_at > NOW()
        AND session_id IS NOT NULL AND session_id IS DISTINCT FROM p_session_id);
    IF user_usage_count >= coupon_record.usage_limit_per_user THEN
      RETURN jsonb_build_object('valid', false, 'error', 'You have already used this code');
    END IF;
  END IF;
  IF clean_email IS NOT NULL AND p_session_id IS NULL THEN
    SELECT id INTO existing_reservation_id
    FROM public.coupon_reservations
    WHERE coupon_id = coupon_record.id
      AND customer_email = clean_email
      AND session_id IS NULL
      AND expires_at > NOW();
    IF existing_reservation_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'valid', true, 'id', coupon_record.id,
        'code', coupon_record.code, 'discount_type', coupon_record.discount_type,
        'discount_value', coupon_record.discount_value, 'exclude_order_bumps', coupon_record.exclude_order_bumps,
        'allowed_product_ids', coupon_record.allowed_product_ids, 'already_reserved', true,
        'reservation_id', existing_reservation_id
      );
    END IF;
  END IF;
  IF coupon_record.usage_limit_global IS NOT NULL THEN
    SELECT COUNT(*) INTO reserved_count
    FROM public.coupon_reservations
    WHERE coupon_id = coupon_record.id AND expires_at > NOW()
      AND (p_session_id IS NULL OR session_id IS DISTINCT FROM p_session_id);
    available_slots := coupon_record.usage_limit_global
                     - coupon_record.current_usage_count
                     - reserved_count;
    IF available_slots <= 0 THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Code usage limit reached');
    END IF;
  END IF;
  IF clean_email IS NOT NULL AND reserve_param THEN
    INSERT INTO public.coupon_reservations (coupon_id, customer_email, expires_at)
    VALUES (coupon_record.id, clean_email, NOW() + INTERVAL '15 minutes')
    ON CONFLICT (coupon_id, customer_email) WHERE session_id IS NULL DO UPDATE
    SET expires_at = NOW() + INTERVAL '15 minutes',
        reserved_at = NOW();
  END IF;
  RETURN jsonb_build_object(
    'valid', true, 'id', coupon_record.id,
    'code', coupon_record.code, 'discount_type', coupon_record.discount_type,
    'discount_value', coupon_record.discount_value, 'exclude_order_bumps', coupon_record.exclude_order_bumps,
    'allowed_product_ids', coupon_record.allowed_product_ids, 'reserved', reserve_param,
    'expires_in_minutes', CASE WHEN reserve_param THEN 15 END
  );
END;
$_$;
REVOKE EXECUTE ON FUNCTION public._reserve_coupon(uuid,uuid,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reserve_coupon(uuid,uuid,text,text,boolean,text) TO service_role;
REVOKE ALL ON FUNCTION public.sale_units_left(uuid,text,uuid), public.hold_checkout_session(text,uuid,uuid,integer,numeric,text,text,text,timestamptz,boolean),
  public._release_checkout_hold(), public._check_transfer_sale_units() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sale_units_left(uuid,text,uuid), public.hold_checkout_session(text,uuid,uuid,integer,numeric,text,text,text,timestamptz,boolean) TO service_role;

-- A check for a checkout that already has a session does not count that session's own hold.
DROP FUNCTION public.verify_coupon(text,uuid,text,text,boolean);
CREATE FUNCTION public.verify_coupon(code_param text, product_id_param uuid, customer_email_param text DEFAULT NULL::text, currency_param text DEFAULT 'USD'::text, reserve_param boolean DEFAULT true, p_session_id text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  coupon_record public.coupons%ROWTYPE;
  clean_email text := lower(trim(customer_email_param));
BEGIN
  IF code_param IS NOT NULL AND length(code_param) > 0 THEN
    IF NOT public.check_rate_limit(
      'verify_coupon', 5, 60,
      'code:' || lower(left(code_param, 80)) || ':' ||
        COALESCE((select auth.uid())::text, clean_email, 'anonymous')
    ) THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Too many attempts. Please try again later.');
    END IF;
  END IF;
  IF NOT public.check_rate_limit('verify_coupon', 100, 60) THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Too many attempts. Please try again later.');
  END IF;
  SELECT * INTO coupon_record
  FROM public.coupons
  WHERE code = code_param AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Invalid code');
  END IF;
  IF coupon_record.expires_at IS NOT NULL AND coupon_record.expires_at < NOW() THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Code expired');
  END IF;
  IF coupon_record.starts_at > NOW() THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Code not active yet');
  END IF;
  RETURN public._reserve_coupon(coupon_record.id, product_id_param, customer_email_param, currency_param, reserve_param, p_session_id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.verify_coupon(text,uuid,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_coupon(text,uuid,text,text,boolean,text) TO service_role;

CREATE OR REPLACE FUNCTION public._redeem_coupon_for_order(coupon_id_param uuid, current_user_id uuid, existing_user_id uuid, customer_email_param text, transaction_id_var uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = ''
    AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  reservation jsonb;
  coupon_error text;
  hold_id uuid;
BEGIN
    IF coupon_id_param IS NOT NULL THEN
      SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id = transaction_id_var;
      PERFORM 1 FROM public.coupons WHERE id = coupon_id_param FOR UPDATE;
      -- The hold of this session, or the short reservation of this address.
      SELECT id INTO hold_id FROM public.coupon_reservations
        WHERE coupon_id = coupon_id_param AND expires_at > now()
          AND (session_id = tx.session_id OR (session_id IS NULL AND customer_email = customer_email_param))
        ORDER BY (session_id IS NULL) LIMIT 1;
      IF hold_id IS NULL THEN
        reservation := public._reserve_coupon(coupon_id_param, tx.product_id, customer_email_param, tx.currency, false);
        IF NOT coalesce((reservation->>'valid')::boolean, false) THEN
          coupon_error := left(coalesce(reservation->>'error', 'Coupon is not available for this order'), 200);
        END IF;
      END IF;
      IF coupon_error IS NULL THEN
        DELETE FROM public.coupon_reservations WHERE id = hold_id;
        UPDATE public.coupons
        SET current_usage_count = COALESCE(current_usage_count, 0) + 1
        WHERE id = coupon_id_param
          AND (tx.payment_provider = 'stripe' OR is_active = true)
          AND (usage_limit_global IS NULL OR COALESCE(current_usage_count, 0) < usage_limit_global);
        IF NOT FOUND THEN coupon_error := 'Code usage limit reached'; END IF;
      END IF;
      IF coupon_error IS NOT NULL THEN
        IF tx.payment_provider <> 'stripe' THEN RAISE EXCEPTION 'Coupon is not available: %', coupon_error; END IF;
        UPDATE public.payment_transactions
          SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('coupon_not_redeemed', coupon_error)
          WHERE id = tx.id;
        PERFORM public._record_payment_reconciliation(tx.id, 'coupon_not_redeemed',
          jsonb_build_object('coupon_error', coupon_error, 'coupon_id', coupon_id_param));
        RETURN;
      END IF;

      INSERT INTO public.coupon_redemptions (
        coupon_id, user_id, customer_email, transaction_id, discount_amount
      ) VALUES (
        coupon_id_param,
        COALESCE(current_user_id, existing_user_id),
        customer_email_param,
        transaction_id_var,
        public._order_coupon_discount(transaction_id_var)
      );
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.place_order(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = ''
    AS $$
DECLARE
  event boolean; sid uuid; selected jsonb; tier jsonb; main jsonb; result jsonb;
  deadline timestamptz; q integer; txid uuid;
BEGIN
  SELECT event_mode INTO event FROM public.products WHERE id=(p_order->>'product_id')::uuid FOR SHARE;
  IF NOT coalesce(event,false) THEN RETURN public._place_order_without_event(p_order,p_lines); END IF;
  SELECT value INTO main FROM jsonb_array_elements(p_lines) WHERE value->>'item_type'='main_product';
  sid := (main->>'session_id')::uuid; q := (main->>'quantity')::integer;
  IF sid IS NULL OR q IS NULL OR q NOT BETWEEN 1 AND 100 OR coalesce(p_order->>'customer_email','')='' THEN
    RAISE EXCEPTION 'Invalid event order' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(sid::text, 0));
  IF NOT public.event_hold_limits(sid,p_order->>'customer_email',p_order->'metadata'->>'event_ip',q) THEN
    RAISE EXCEPTION 'event_hold_limit' USING ERRCODE='P0429';
  END IF;
  SELECT value INTO selected FROM jsonb_array_elements(public.event_availability((p_order->>'product_id')::uuid))
    WHERE value->>'id'=sid::text;
  tier := selected->'current_tier';
  IF tier IS NULL OR tier='null'::jsonb OR (selected->>'remaining')::integer < q
    OR (tier->>'seats_left')::integer < q THEN RAISE EXCEPTION 'sold_out' USING ERRCODE='P0409'; END IF;
  IF (main->>'unit_price')::numeric IS DISTINCT FROM (tier->>'price')::numeric THEN
    RAISE EXCEPTION 'event_price_changed' USING ERRCODE='P0409';
  END IF;
  deadline := coalesce((p_order->>'expires_at')::timestamptz, now()+interval '30 minutes');
  IF deadline <= now() OR deadline > now()+interval '31 minutes' THEN RAISE EXCEPTION 'Invalid event expiry'; END IF;
  IF p_order->>'payment_provider'='bank_transfer' THEN deadline:=NULL; END IF;
  p_order := jsonb_set(p_order,'{expires_at}',coalesce(to_jsonb(deadline),'null'::jsonb));
  result := public._place_order_without_event(p_order,p_lines); txid := (result->>'transaction_id')::uuid;
  UPDATE public.payment_line_items SET session_id=sid, tier_id=(tier->>'id')::uuid,
    session_label=selected->>'title', session_starts_at=(selected->>'starts_at')::timestamptz
    WHERE transaction_id=txid AND item_type='main_product';
  INSERT INTO public.seat_reservations(session_id,tier_id,transaction_id,quantity,status,expires_at)
    VALUES (sid,(tier->>'id')::uuid,txid,q,'held',deadline);
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.finish_pending_order_update(p_session_id text, p_version integer, p_confirmed boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path = ''
    AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  ver public.checkout_cart_versions%ROWTYPE;
BEGIN
  SELECT * INTO tx FROM public.payment_transactions WHERE session_id = p_session_id FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO ver FROM public.checkout_cart_versions WHERE transaction_id = tx.id AND version = p_version;
  END IF;
  IF ver.transaction_id IS NULL OR ver.state <> 'updating' THEN
    RETURN jsonb_build_object('success', false, 'error', 'update_not_in_progress');
  END IF;
  IF NOT coalesce(p_confirmed, false) OR tx.status <> 'pending' THEN
    UPDATE public.checkout_cart_versions SET state = 'unconfirmed' WHERE transaction_id = tx.id AND version = p_version;
    RETURN jsonb_build_object('success', false, 'error', 'update_not_confirmed');
  END IF;
  PERFORM public._apply_cart_version(tx.id, p_version);
  UPDATE public.checkout_cart_versions SET state = 'applied' WHERE transaction_id = tx.id AND version = p_version;
  RETURN jsonb_build_object('success', true, 'transaction_id', tx.id, 'version', p_version);
END;
$$;

-- An order of a checkout that holds at "Pay", paid without a hold after the limit ran out, waits for
-- the seller: nothing is granted and the webhook records the payment.
ALTER FUNCTION public.process_stripe_payment_completion_with_bump(text,uuid,text,numeric,text,text,uuid,uuid[],uuid,numeric,boolean,integer) RENAME TO _complete_stripe_payment_with_holds;
CREATE FUNCTION public.process_stripe_payment_completion_with_bump(session_id_param text, product_id_param uuid, customer_email_param text, amount_total numeric, currency_param text,
  stripe_payment_intent_id text DEFAULT NULL, user_id_param uuid DEFAULT NULL, bump_product_ids_param uuid[] DEFAULT NULL,
  coupon_id_param uuid DEFAULT NULL, amount_subtotal_param numeric DEFAULT NULL, allow_inactive_product_param boolean DEFAULT false,
  cart_version_param integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE tx public.payment_transactions%ROWTYPE; code public.coupons%ROWTYPE; line public.payment_line_items%ROWTYPE;
  product public.products%ROWTYPE; reason text; result jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(coalesce(stripe_payment_intent_id, session_id_param)));
  SELECT * INTO tx FROM public.payment_transactions t
    WHERE t.session_id=session_id_param AND t.status IN ('pending','abandoned') AND t.metadata ? 'checkout_holds' FOR UPDATE;
  IF tx.id IS NOT NULL THEN
    SELECT * INTO line FROM public.payment_line_items WHERE transaction_id=tx.id AND item_type='main_product';
    SELECT * INTO product FROM public.products WHERE id=line.product_id;
    IF product.sale_price=line.unit_price AND product.sale_quantity_limit IS NOT NULL AND NOT coalesce(product.event_mode,false)
      AND tx.held_sale_quantity < line.quantity THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('sale:'||product.id::text, 0));
      -- Sold out leaves no active sale price, so sold units are compared here as well.
      IF coalesce(product.sale_quantity_sold,0) + line.quantity > product.sale_quantity_limit
        OR public.sale_units_left(product.id, tx.session_id) < line.quantity THEN reason := 'price_changed'; END IF;
    END IF;
    IF coupon_id_param IS NOT NULL THEN SELECT * INTO code FROM public.coupons WHERE id=coupon_id_param FOR UPDATE; END IF;
    -- A hold under a per-person limit alone can end before its session does, so real uses are counted again.
    IF tx.held_coupon_id = coupon_id_param AND code.usage_limit_global IS NULL THEN
      IF (SELECT count(*) FROM public.coupon_redemptions r WHERE r.coupon_id=code.id AND r.customer_email=lower(btrim(customer_email_param)))
        >= code.usage_limit_per_user THEN reason := 'coupon_not_redeemed';
      ELSE
        -- Within the limit: the use is recorded as this session's, also past the end of its hold.
        INSERT INTO public.coupon_reservations(session_id, coupon_id, product_id, expires_at)
        VALUES (tx.session_id, code.id, line.product_id, now() + interval '1 minute')
        ON CONFLICT (session_id) DO UPDATE SET expires_at=EXCLUDED.expires_at;
      END IF;
    ELSIF coupon_id_param IS NOT NULL AND tx.held_coupon_id IS DISTINCT FROM coupon_id_param THEN
      IF code.current_usage_count + (SELECT count(*) FROM public.coupon_reservations r WHERE r.coupon_id=code.id AND r.expires_at>now()
            AND r.session_id IS DISTINCT FROM tx.session_id) >= code.usage_limit_global
        OR (SELECT count(*) FROM public.coupon_redemptions r WHERE r.coupon_id=code.id AND r.customer_email=lower(btrim(customer_email_param)))
          + (SELECT count(*) FROM public.coupon_reservations r WHERE r.coupon_id=code.id AND r.expires_at>now()
            AND r.customer_email=lower(btrim(customer_email_param)) AND r.session_id IS DISTINCT FROM tx.session_id) >= code.usage_limit_per_user
      THEN reason := 'coupon_not_redeemed'; END IF;
    END IF;
    IF reason IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Paid amount needs review', 'error_kind', 'data', 'reconciliation_reason', reason);
    END IF;
  END IF;
  result := public._complete_stripe_payment_with_holds(session_id_param, product_id_param, customer_email_param, amount_total, currency_param, stripe_payment_intent_id,
    user_id_param, bump_product_ids_param, coupon_id_param, amount_subtotal_param, allow_inactive_product_param, cart_version_param);
  -- The paid units and use are counted as sold now, so the hold ends in the same transaction.
  IF (result->>'success')::boolean THEN DELETE FROM public.coupon_reservations WHERE session_id=session_id_param; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.process_stripe_payment_completion_with_bump(text,uuid,text,numeric,text,text,uuid,uuid[],uuid,numeric,boolean,integer),
  public._complete_stripe_payment_with_holds(text,uuid,text,numeric,text,text,uuid,uuid[],uuid,numeric,boolean,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_stripe_payment_completion_with_bump(text,uuid,text,numeric,text,text,uuid,uuid[],uuid,numeric,boolean,integer) TO service_role;
