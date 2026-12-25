-- Seat holds.
-- Unpaid seats of one network are limited by their number: the largest order the seller allows, at
-- least five. No network address counts as one shared network. An address is typed by anyone, so it
-- is limited only by order counts, which stay as they were.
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
  AND coalesce(sum(quantity) FILTER (WHERE same_network), 0) + p_seats <= (SELECT seats FROM largest)
FROM held;
$$;
REVOKE EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text,integer,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text,integer,uuid) TO service_role;

-- Accounts belong to the owner of the mailbox.
-- The first confirmation of an address starts the account without a password set before it, and without a
-- provider sign-in whose address the provider did not confirm. Accounts an administrator creates as confirmed
-- never get a confirmation mail and keep theirs. This runs before Auth marks the identities of the confirmed
-- address as verified, so it cannot wait for the commit.
CREATE FUNCTION private.clear_account_password() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.encrypted_password := '';
  DELETE FROM auth.identities WHERE user_id = OLD.id AND provider <> 'email' AND identity_data->>'email_verified' IS DISTINCT FROM 'true';
  RETURN NEW;
END $$;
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
    -- The term is the seller's; only the server may shorten it.
    IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
        access_duration_days_param := NULL;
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
    -- Concurrent claims of one account wait here, so only the first finds nothing held.
    PERFORM pg_advisory_xact_lock(hashtextextended('free_grant:' || current_user_id::text || ':' || product_record.id::text, 0));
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
            PERFORM set_config('sellf.free_claim', 'on', true);
            PERFORM public.grant_bundle_components(current_user_id, product_record.id, p_missing_only => true);
            PERFORM set_config('sellf.free_claim', '', true);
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
    PERFORM set_config('sellf.free_claim', 'on', true);
    PERFORM public.grant_bundle_components(current_user_id, product_record.id);
    PERFORM set_config('sellf.free_claim', '', true);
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
  session_hold boolean;
BEGIN
    IF coupon_id_param IS NOT NULL THEN
      SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id = transaction_id_var;
      PERFORM 1 FROM public.coupons WHERE id = coupon_id_param FOR UPDATE;
      -- The hold of this session, or the short reservation of this address.
      SELECT id, session_id IS NOT NULL INTO hold_id, session_hold FROM public.coupon_reservations
        WHERE coupon_id = coupon_id_param AND expires_at > now()
          AND (session_id = tx.session_id OR (session_id IS NULL AND customer_email = customer_email_param))
        ORDER BY (session_id IS NULL) LIMIT 1;
      IF hold_id IS NULL THEN
        reservation := public._reserve_coupon(coupon_id_param, tx.product_id, customer_email_param, tx.currency, false);
        IF NOT coalesce((reservation->>'valid')::boolean, false) THEN
          coupon_error := left(coalesce(reservation->>'error', 'Coupon is not available for this order'), 200);
        END IF;
      END IF;
      -- A session held without an address: the limit per person is checked for the address that paid.
      IF session_hold AND tx.payment_provider = 'stripe' AND (SELECT usage_limit_per_user FROM public.coupons WHERE id = coupon_id_param) <=
          (SELECT count(*) FROM public.coupon_redemptions
            WHERE coupon_id = coupon_id_param AND lower(trim(customer_email)) = lower(trim(customer_email_param))) THEN
        coupon_error := 'You have already used this code';
      END IF;
      DELETE FROM public.coupon_reservations WHERE id = hold_id;
      IF coupon_error IS NULL THEN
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
    IF tx.held_coupon_id = coupon_id_param THEN
      -- The per-person limit is counted for the address that paid, also when the hold names another one.
      IF (SELECT count(*) FROM public.coupon_redemptions r WHERE r.coupon_id=code.id AND r.customer_email=lower(btrim(customer_email_param)))
        >= code.usage_limit_per_user THEN reason := 'coupon_not_redeemed';
      ELSIF code.usage_limit_global IS NULL THEN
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

-- ---------------------------------------------------------------------------
-- Access from a subscription: one rule decides when it opens access and what its end takes away.
-- ---------------------------------------------------------------------------
ALTER TABLE public.subscriptions ADD COLUMN IF NOT EXISTS access_revoked_at timestamptz;
COMMENT ON COLUMN public.subscriptions.access_revoked_at IS
  'Set when the access was revoked by hand: this subscription opens no access until a new grant by hand.';

-- Access revoked by hand, or a payment refunded in full, disputed or under a dispute the seller has not won.
CREATE OR REPLACE FUNCTION public.subscription_access_blocked(p_subscription_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id = p_subscription_id AND s.access_revoked_at IS NOT NULL)
    OR EXISTS(SELECT 1 FROM public.payment_transactions x WHERE x.subscription_id = p_subscription_id
      AND (x.status IN ('refunded', 'disputed') OR EXISTS(SELECT 1 FROM public.payment_disputes d
        WHERE d.transaction_id = x.id AND NOT public.dispute_kept_by_seller(d.status))))
$$;

CREATE OR REPLACE FUNCTION public.subscription_can_open_access(p_subscription_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id = p_subscription_id AND s.status IN ('active', 'trialing'))
    AND NOT public.subscription_access_blocked(p_subscription_id)
$$;

-- The subscription stops owning the access: another running one takes it over, else every other source decides
-- how long it lasts, else it ends with the paid period (p_paid_until) or goes away.
CREATE OR REPLACE FUNCTION public.release_subscription_access(
    p_access_id uuid, p_subscription_id uuid, p_paid_until timestamptz DEFAULT NULL) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; e record; successor uuid;
  previous text := current_setting('sellf.access_recompute', true);
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  -- Disputes before access, as recompute_product_access locks them.
  PERFORM 1 FROM public.payment_disputes d WHERE NOT d.closed
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = p_access_id::text)
    ORDER BY d.stripe_dispute_id FOR UPDATE;
  SELECT * INTO a FROM public.user_product_access WHERE id = p_access_id AND subscription_id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT s.id INTO successor FROM public.subscriptions s
    WHERE s.user_id = a.user_id AND s.product_id = a.product_id AND s.id <> p_subscription_id
      AND public.subscription_can_open_access(s.id)
    ORDER BY s.current_period_end DESC NULLS LAST, s.id LIMIT 1;
  IF successor IS NOT NULL THEN
    UPDATE public.user_product_access SET subscription_id = successor, access_expires_at = NULL, expiry_notified_at = NULL
      WHERE id = a.id;
    RETURN;
  END IF;
  SELECT * INTO e FROM public.access_entitled_end(a.user_id, a.product_id, NULL);
  IF (e.live AND (e.ends IS NULL OR p_paid_until IS NULL OR e.ends > p_paid_until))
     OR (NOT e.live AND e.manual_set AND p_paid_until IS NULL) THEN
    PERFORM set_config('sellf.access_recompute', 'on', true);
    -- The end is written with the unlink, so the row is never open without a source. A cancelled
    -- subscription whose paid period is that end owns it, so its refund finds the access.
    UPDATE public.user_product_access SET access_expires_at = e.ends, subscription_id = (
        SELECT s.id FROM public.subscriptions s WHERE s.user_id = a.user_id AND s.product_id = a.product_id
          AND s.id <> p_subscription_id AND s.status = 'canceled' AND s.access_revoked_at IS NULL
          AND s.paid_access_expires_at = e.ends LIMIT 1)
      WHERE id = a.id;
    PERFORM set_config('sellf.access_recompute', coalesce(previous, ''), true);
    PERFORM public.recompute_product_access(a.user_id, a.product_id);
  ELSIF p_paid_until IS NOT NULL THEN
    UPDATE public.user_product_access SET access_expires_at = p_paid_until
      WHERE id = a.id AND (access_expires_at IS NULL OR access_expires_at > p_paid_until);
  ELSE
    DELETE FROM public.user_product_access WHERE id = a.id;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.release_subscription_bundle_component(uuid, uuid);
REVOKE ALL ON FUNCTION public.subscription_access_blocked(uuid), public.subscription_can_open_access(uuid),
  public.release_subscription_access(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_access_blocked(uuid), public.subscription_can_open_access(uuid),
  public.release_subscription_access(uuid, uuid, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.keep_refunded_subscription_access_ended() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NEW.subscription_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.payment_transactions t
    WHERE t.subscription_id=NEW.subscription_id AND t.status='refunded') THEN
    RETURN NULL;
  END IF;
  IF NEW.subscription_id IS NOT NULL THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.subscription_id IS NOT DISTINCT FROM OLD.subscription_id THEN RETURN NEW; END IF;
    END IF;
    IF public.subscription_access_blocked(NEW.subscription_id) THEN RETURN NULL; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.handle_user_email_confirmation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('handle_new_user_registration'));
  PERFORM public.migrate_guest_payment_data_to_profile(NEW.id);
  PERFORM public.claim_guest_purchases_for_user(NEW.id);
  INSERT INTO public.user_product_access(user_id, product_id, subscription_id, access_granted_at)
  SELECT DISTINCT ON (s.product_id) NEW.id, s.product_id, s.id, now()
  FROM public.subscriptions s
  WHERE s.user_id = NEW.id AND public.subscription_can_open_access(s.id)
  ORDER BY s.product_id, s.created_at DESC, s.id DESC
  ON CONFLICT (user_id, product_id) DO UPDATE
    SET subscription_id = EXCLUDED.subscription_id,
        access_granted_at = EXCLUDED.access_granted_at;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_paid_subscription_access(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  -- Serialize claims with changes to the payment ledger.
  PERFORM 1 FROM public.payment_transactions t
  JOIN public.subscriptions s ON s.id=t.subscription_id AND s.paid_access_invoice_id=t.stripe_invoice_id
  WHERE s.user_id=p_user_id AND s.status='canceled'
  ORDER BY t.id FOR UPDATE OF t;

  INSERT INTO public.user_product_access(user_id,product_id,subscription_id,access_granted_at,access_expires_at,grant_source)
  SELECT DISTINCT ON (s.product_id) s.user_id,s.product_id,s.id,now(),s.paid_access_expires_at,'subscription'
  FROM public.subscriptions s
  JOIN auth.users u ON u.id=s.user_id AND u.email_confirmed_at IS NOT NULL
  JOIN public.payment_transactions t ON t.subscription_id=s.id AND t.stripe_invoice_id=s.paid_access_invoice_id
    AND t.product_id=s.product_id AND t.status='completed' AND coalesce(t.refunded_amount,0)=0
  WHERE s.user_id=p_user_id AND s.status='canceled' AND s.paid_access_expires_at>now() AND s.access_revoked_at IS NULL
  ORDER BY s.product_id,s.paid_access_expires_at DESC,s.id
  ON CONFLICT (user_id,product_id) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.access_entitled_end(p_user_id uuid, p_product_id uuid, p_dispute_id text) RETURNS TABLE(live boolean, ends timestamp with time zone, manual_set boolean)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; term_key text := p_user_id::text || ':' || p_product_id::text;
  indep jsonb; is_set boolean; set_version integer; chain_end timestamptz; link record;
  cap_open boolean; cap timestamptz;
  sub_any boolean; sub_open boolean; sub_end timestamptz; bundle_open boolean; bundle_end timestamptz; result timestamptz;
BEGIN
  SELECT * INTO a FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  IF NOT FOUND THEN RETURN QUERY SELECT false, NULL::timestamptz, false; RETURN; END IF;
  indep := a.independent_access;
  is_set := coalesce(indep->>'kind' = 'set', false);
  IF is_set THEN
    IF indep->>'expiresAt' IS NULL THEN RETURN QUERY SELECT true, NULL::timestamptz, true; RETURN; END IF;
    chain_end := (indep->>'expiresAt')::timestamptz;
    set_version := coalesce((indep->>'version')::integer, 0);
  END IF;
  -- A bundle access no order backs never reaches beyond the deadline the access has, or had before its open
  -- (or just decided) disputes.
  SELECT bool_or(c.ends IS NULL), max(c.ends) INTO cap_open, cap FROM (
    SELECT a.access_expires_at AS ends
    UNION ALL
    SELECT (i->>'access_expires_at')::timestamptz FROM public.payment_disputes d, jsonb_array_elements(d.account_access) i
    WHERE ((NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)) OR d.stripe_dispute_id = p_dispute_id) AND i->>'id' = a.id::text
  ) c;
  FOR link IN
    SELECT (o.access_terms->term_key->>'grantedAt')::timestamptz AS starts, (o.access_terms->term_key->>'expiresAt')::timestamptz AS ends, o.id::text AS k,
      NULL::timestamptz AS capped
    FROM public.payment_transactions o
    WHERE o.id IN (SELECT public.standing_access_orders(p_user_id, p_product_id, a.transfer_transaction_id))
      AND coalesce((o.access_terms->term_key->>'own')::boolean, false)
      AND o.access_terms->term_key->>'accessId' = a.id::text
      AND (NOT is_set OR coalesce((o.access_terms->term_key->>'grantVersion')::integer, 0) > set_version)
    UNION ALL
    SELECT (indep->>'grantedAt')::timestamptz, (indep->>'expiresAt')::timestamptz, '', NULL
    WHERE indep->>'kind' = 'add' AND indep->>'grantedAt' IS NOT NULL
    UNION ALL
    -- A bundle granted by hand: the component's own period, never beyond the bundle access as it is now.
    SELECT m.granted_at, m.granted_at + make_interval(days => m.duration_days), m.bundle_access_id::text, b.access_expires_at
    FROM public.bundle_manual_components m JOIN public.user_product_access b ON b.id = m.bundle_access_id
    WHERE m.component_access_id = a.id AND (NOT is_set OR m.grant_version > set_version)
    ORDER BY 1 NULLS FIRST, 3
  LOOP
    IF link.ends IS NULL AND link.capped IS NULL THEN RETURN QUERY SELECT true, NULL::timestamptz, is_set; RETURN; END IF;
    IF link.ends IS NULL THEN chain_end := greatest(chain_end, link.capped);
    ELSIF link.ends > link.starts THEN
      chain_end := greatest(chain_end, least(greatest(chain_end, link.starts) + (link.ends - link.starts), link.capped));
    END IF;
  END LOOP;
  SELECT count(*) > 0, bool_or(s.ends IS NULL), max(s.ends) INTO sub_any, sub_open, sub_end FROM (
    -- An active subscription keeps the access it owns (or that no subscription owns yet) as it is: open, or
    -- its current end, or the end it had before a dispute that paused it. It never extends it: the
    -- subscription handlers set that end (e.g. only after the e-mail is confirmed).
    SELECT CASE WHEN s.status = 'canceled' THEN s.paid_access_expires_at
      WHEN s.unpaid_access_expires_at IS NOT NULL THEN s.unpaid_access_expires_at
      WHEN a.access_expires_at IS NULL THEN NULL
      WHEN a.access_expires_at > now() THEN a.access_expires_at
      ELSE (SELECT CASE WHEN count(*) = 0 THEN a.access_expires_at WHEN bool_or(i->>'access_expires_at' IS NULL) THEN NULL
          ELSE max((i->>'access_expires_at')::timestamptz) END
        FROM public.payment_disputes d, jsonb_array_elements(d.account_access) i
        WHERE ((NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)) OR d.stripe_dispute_id = p_dispute_id) AND i->>'id' = a.id::text
          AND coalesce(i->>'subscription_id', s.id::text) = s.id::text) END AS ends FROM public.subscriptions s
    WHERE s.user_id = p_user_id AND s.product_id = p_product_id
      AND ((s.status IN ('active', 'trialing', 'past_due') AND s.unpaid_access_expires_at IS NULL AND (a.subscription_id = s.id OR a.subscription_id IS NULL)
          AND (s.current_period_end IS NULL OR s.current_period_end > now()))
        OR (s.status IN ('past_due', 'paused') AND s.unpaid_access_expires_at > now())
        OR (s.status = 'canceled' AND s.paid_access_expires_at > now()))
      AND s.access_revoked_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.payment_transactions x WHERE x.subscription_id = s.id
        AND (x.status IN ('refunded', 'disputed') OR coalesce(x.refunded_amount, 0) > 0
          OR EXISTS (SELECT 1 FROM public.payment_disputes d WHERE d.transaction_id = x.id AND NOT public.dispute_kept_by_seller(d.status))))
  ) s;
  IF sub_open THEN RETURN QUERY SELECT true, NULL::timestamptz, is_set; RETURN; END IF;
  IF NOT is_set THEN
    SELECT bool_or(x.ends IS NULL), max(x.ends) INTO bundle_open, bundle_end FROM (
      -- A component given by a bundle access that no order gave (e.g. an administrator's bundle grant).
      SELECT least(other.access_expires_at, CASE WHEN component.auto_grant_duration_days IS NULL THEN NULL
        ELSE coalesce((other.independent_access->>'grantedAt')::timestamptz, other.access_granted_at)
          + make_interval(days => component.auto_grant_duration_days) END) AS ends
      FROM public.user_product_access other
      JOIN public.bundle_items b ON b.bundle_product_id = other.product_id AND b.component_product_id = p_product_id
      JOIN public.products component ON component.id = p_product_id
      WHERE other.user_id = p_user_id
        -- A recorded grant by hand is a link above, with the composition it had.
        AND NOT EXISTS (SELECT 1 FROM public.bundle_manual_components m WHERE m.bundle_access_id = other.id)
        AND (other.independent_access IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.payment_transactions o
          WHERE o.access_terms ? (p_user_id::text || ':' || other.product_id::text)))
        AND NOT EXISTS (
        SELECT 1 FROM public.payment_transactions o WHERE o.product_id = other.product_id
          AND (o.status IN ('completed', 'partially_refunded', 'disputed')
            OR (o.status = 'awaiting_payment' AND coalesce((o.metadata->>'access_on_placement')::boolean, false)))
          AND (o.user_id = p_user_id OR EXISTS (
            SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id = p_user_id
              AND (g.transaction_id = o.id OR (g.transaction_id IS NULL AND g.session_id = o.session_id)))))
    ) x;
    IF bundle_open AND cap_open THEN RETURN QUERY SELECT true, NULL::timestamptz, false; RETURN; END IF;
    IF bundle_open OR bundle_end IS NOT NULL THEN
      bundle_end := CASE WHEN cap_open THEN bundle_end WHEN bundle_open THEN cap ELSE least(bundle_end, cap) END;
    END IF;
  END IF;
  result := greatest(chain_end, sub_end, bundle_end);
  RETURN QUERY SELECT coalesce(result > now(), false), result, is_set;
END $$;

CREATE OR REPLACE FUNCTION public.mutate_access_impl(p_action text, p_user_id uuid, p_product_id uuid DEFAULT NULL::uuid, p_access_id uuid DEFAULT NULL::uuid, p_values jsonb DEFAULT '{}'::jsonb, p_actor jsonb DEFAULT '{}'::jsonb) RETURNS SETOF public.user_product_access
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF coalesce(p_actor->>'type','') NOT IN ('user','api_key') OR p_actor->>'id' IS NULL THEN RAISE EXCEPTION 'Actor required'; END IF;
  PERFORM (p_actor->>'id')::uuid;
  IF (p_values->>'access_duration_days')::integer NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'Invalid access duration'; END IF;
  PERFORM set_config('sellf.event_context',jsonb_build_object('actor',p_actor,'reason','admin_'||p_action)::text,true);
  IF p_action='grant' THEN
    UPDATE public.subscriptions SET access_revoked_at = NULL
      WHERE user_id = p_user_id AND product_id = p_product_id AND access_revoked_at IS NOT NULL;
    RETURN QUERY INSERT INTO public.user_product_access(user_id,product_id,access_duration_days,access_expires_at)
      VALUES(p_user_id,p_product_id,(p_values->>'access_duration_days')::integer,(p_values->>'access_expires_at')::timestamptz) RETURNING *;
  ELSIF p_action='update' THEN
    RETURN QUERY UPDATE public.user_product_access a SET
      access_expires_at=CASE WHEN p_values ? 'access_expires_at' THEN (p_values->>'access_expires_at')::timestamptz ELSE a.access_expires_at END,
      access_duration_days=CASE WHEN p_values ? 'access_duration_days' THEN (p_values->>'access_duration_days')::integer ELSE a.access_duration_days END
      WHERE a.user_id=p_user_id AND a.id=p_access_id RETURNING *;
  ELSIF p_action='revoke' THEN
    -- A running subscription, or a cancelled one with a paid period left, must not give the access back.
    UPDATE public.subscriptions s SET access_revoked_at = now()
      WHERE s.user_id = p_user_id AND s.product_id IN (
          SELECT a.product_id FROM public.user_product_access a WHERE a.user_id = p_user_id
            AND (a.id = p_access_id OR (p_access_id IS NULL AND a.product_id = p_product_id))
          UNION SELECT p_product_id)
        AND (s.status NOT IN ('canceled', 'incomplete_expired') OR s.paid_access_expires_at > now());
    RETURN QUERY DELETE FROM public.user_product_access a WHERE a.user_id=p_user_id AND (a.id=p_access_id OR (p_access_id IS NULL AND a.product_id=p_product_id)) RETURNING *;
  ELSE RAISE EXCEPTION 'Invalid access action'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.grant_manual_bundle_component(p_user_id uuid, p_product_id uuid, p_bundle_access_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  a public.user_product_access;
  days integer;
  term_end timestamptz;
  own_end timestamptz;
  new_end timestamptz;
  operation text;
BEGIN
  SELECT access_expires_at INTO STRICT term_end FROM public.user_product_access WHERE id = p_bundle_access_id;
  SELECT auto_grant_duration_days INTO days FROM public.products WHERE id = p_product_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Component product not found'); END IF;
  SELECT * INTO a FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id FOR UPDATE;
  own_end := CASE WHEN days IS NOT NULL THEN greatest(coalesce(a.access_expires_at, now()), now()) + make_interval(days => days) END;
  new_end := least(own_end, term_end); -- LEAST ignores NULL: no own period = the bundle term, no term = the period
  UPDATE public.subscriptions SET access_revoked_at = NULL
      WHERE user_id = p_user_id AND product_id = p_product_id AND access_revoked_at IS NOT NULL;
  -- The grant is not an independent period of the component: retain_independent_access leaves it alone.
  PERFORM set_config('sellf.manual_bundle', 'on', true);
  IF a.id IS NULL THEN
    INSERT INTO public.user_product_access(user_id, product_id, access_duration_days, access_expires_at, grant_source)
      VALUES (p_user_id, p_product_id, CASE WHEN new_end IS NOT DISTINCT FROM own_end THEN days END, new_end, 'bundle')
      RETURNING * INTO a;
    operation := 'INSERT';
  ELSE
    -- Access with no recorded source would be lost on revoke: record it before the bundle joins it.
    IF a.independent_access IS NULL AND a.subscription_id IS NULL AND a.transfer_transaction_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.access_terms ? (p_user_id::text || ':' || p_product_id::text))
       AND NOT EXISTS (SELECT 1 FROM public.bundle_manual_components m WHERE m.component_access_id = a.id) THEN
      UPDATE public.user_product_access
        SET independent_access = public.access_independent_grant('add', a.access_granted_at, a.access_expires_at, a.version)
        WHERE id = a.id;
    END IF;
    IF a.subscription_id IS NULL AND a.access_expires_at IS NOT NULL AND (new_end IS NULL OR new_end > a.access_expires_at) THEN
      UPDATE public.user_product_access SET access_granted_at = now(), access_expires_at = new_end,
          access_duration_days = CASE WHEN new_end IS NOT DISTINCT FROM own_end THEN days END,
          expiry_notified_at = NULL, version = version + 1
        WHERE id = a.id RETURNING * INTO a;
      operation := 'UPDATE';
    ELSE
      -- A newer version also when nothing changed yet: the link counts after a deadline set before it.
      UPDATE public.user_product_access SET version = version + 1 WHERE id = a.id RETURNING * INTO a;
    END IF;
  END IF;
  PERFORM set_config('sellf.manual_bundle', '', true);
  INSERT INTO public.bundle_manual_components(bundle_access_id, component_access_id, duration_days, granted_at, grant_version)
    VALUES (p_bundle_access_id, a.id, days, now(), a.version);
  IF operation IS NOT NULL THEN
    PERFORM public.audit_bundle_component(operation, 'admin_grant_bundle_component', p_user_id, p_product_id,
      nullif(current_setting('sellf.event_context', true), '')::jsonb->'actor');
  END IF;
  RETURN jsonb_build_object('success', true);
END $$;

CREATE OR REPLACE FUNCTION public.apply_payment_dispute_before_guest_claim(p_transaction_id uuid, p_dispute_id text, p_status text, p_closed boolean, p_reason text, p_amount integer, p_currency text, p_created timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  t public.payment_transactions;
  d public.payment_disputes;
  original jsonb; item jsonb; result jsonb; product_ids uuid[]; buyer_ids uuid[];
  stamp timestamptz := now();
  restored_access jsonb := '[]'; term record; r record; access_suspended boolean;
  restored boolean := false; changed integer; entitled boolean; can_restore boolean;
  next_status text; stripe_subscription text;
  license record; restored_license public.issued_licenses; restored_licenses jsonb:='[]'; can_restore_license boolean;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_dispute_id IS NULL OR length(p_dispute_id)>255 OR p_status NOT IN
    ('needs_response','under_review','won','lost','warning_needs_response','warning_under_review','warning_closed',
     'prevented','appeal_needs_response','appeal_under_review')
    OR p_amount<0 OR p_currency IS NULL THEN RAISE EXCEPTION 'Invalid dispute'; END IF;
  SELECT * INTO STRICT t FROM public.payment_transactions WHERE id=p_transaction_id FOR UPDATE;
  IF t.status='pending' THEN RAISE EXCEPTION 'Payment awaiting completion' USING ERRCODE='40001'; END IF;
  SELECT * INTO d FROM public.payment_disputes WHERE stripe_dispute_id=p_dispute_id FOR UPDATE;
  IF FOUND THEN
    IF d.transaction_id<>t.id THEN RAISE EXCEPTION 'Dispute binding differs'; END IF;
    IF d.closed AND (NOT p_closed OR d.status<>p_status) THEN RETURN NULL; END IF;
    IF d.status=p_status AND d.closed=p_closed THEN RETURN d.payload; END IF;
  ELSE
    SELECT array_agg(DISTINCT id) INTO product_ids FROM (
      SELECT t.product_id id UNION SELECT product_id FROM public.payment_line_items WHERE transaction_id=t.id
      UNION SELECT public.order_granted_components(t.id)
      UNION SELECT b.component_product_id FROM public.bundle_items b JOIN public.payment_line_items l
        ON l.product_id=b.bundle_product_id WHERE l.transaction_id=t.id AND l.product_id IS DISTINCT FROM t.product_id
    ) products;
    SELECT array_agg(DISTINCT id) INTO buyer_ids FROM (
      SELECT t.user_id id UNION SELECT claimed_by_user_id FROM public.guest_purchases
        WHERE session_id=t.session_id OR transaction_id=t.id
    ) buyers WHERE id IS NOT NULL;
    entitled := t.status NOT IN ('refunded','cancelled') AND coalesce(t.refunded_amount,0)<t.amount;
    INSERT INTO public.payment_disputes(stripe_dispute_id,transaction_id,status,previous_payment_status,suspended_at)
      VALUES(p_dispute_id,t.id,p_status,CASE WHEN t.status='disputed' THEN
        CASE WHEN coalesce(t.refunded_amount,0)>0 THEN 'partially_refunded' ELSE 'completed' END ELSE t.status END,stamp)
      RETURNING * INTO d;
    IF entitled AND NOT public.dispute_kept_by_seller(p_status) THEN
      FOR license IN SELECT l.id FROM public.issued_licenses l WHERE l.order_id=ANY(public.license_order_references(t)) AND l.revoked_at IS NULL ORDER BY l.id FOR UPDATE
      LOOP
        UPDATE public.issued_licenses l SET revoked_at=stamp,revoked_by_dispute_id=p_dispute_id WHERE l.id=license.id;
        d.revoked_license_ids:=array_append(d.revoked_license_ids,license.id);
      END LOOP;
      UPDATE public.payment_disputes SET revoked_license_ids=d.revoked_license_ids WHERE stripe_dispute_id=p_dispute_id;
      PERFORM set_config('sellf.event_context','{"reason":"stripe_dispute"}',true);
      -- Disputes before access, as revoke_order_product_access locks them.
      PERFORM 1 FROM public.payment_disputes o WHERE NOT o.closed AND o.stripe_dispute_id<>p_dispute_id
        AND EXISTS(SELECT 1 FROM jsonb_array_elements(o.account_access) i
          WHERE (i->>'user_id')::uuid=ANY(buyer_ids) AND (i->>'product_id')::uuid=ANY(product_ids))
        ORDER BY o.stripe_dispute_id FOR UPDATE;
      -- The saved state is the access before this dispute; the end itself is recomputed below.
      FOR original IN SELECT to_jsonb(a) FROM public.user_product_access a
        WHERE a.user_id=ANY(buyer_ids) AND a.product_id=ANY(product_ids)
        AND (a.access_expires_at IS NULL OR a.access_expires_at>stamp)
        AND (a.subscription_id IS NULL OR a.subscription_id=t.subscription_id)
        AND (a.transfer_transaction_id IS NULL OR a.transfer_transaction_id=t.id) ORDER BY a.id FOR UPDATE
      LOOP
        d.account_access := d.account_access||jsonb_build_array(original);
      END LOOP;
      UPDATE public.payment_disputes SET account_access=d.account_access WHERE stripe_dispute_id=p_dispute_id;
      WITH removed AS (
        DELETE FROM public.guest_purchases WHERE (session_id=t.session_id OR transaction_id=t.id)
          AND claimed_by_user_id IS NULL RETURNING *
      ) SELECT coalesce(jsonb_agg(jsonb_set(to_jsonb(removed),'{metadata}',coalesce(removed.metadata,'{}')||
        jsonb_build_object('_dispute_access_terms',coalesce(removed.metadata->'_dispute_access_terms',(
          SELECT jsonb_object_agg(p.id::text,jsonb_build_object('grantedAt',removed.created_at,'expiresAt',
            CASE WHEN coalesce((SELECT l.access_duration_override FROM public.payment_line_items l
              WHERE l.transaction_id=t.id AND l.product_id=p.id LIMIT 1),p.auto_grant_duration_days) IS NULL THEN NULL
            ELSE removed.created_at+make_interval(days=>coalesce((SELECT l.access_duration_override FROM public.payment_line_items l
              WHERE l.transaction_id=t.id AND l.product_id=p.id LIMIT 1),p.auto_grant_duration_days)) END))
          FROM public.products p WHERE p.id=ANY(product_ids)
        ))))),'[]') INTO d.guest_access FROM removed;
      UPDATE public.payment_disputes SET account_access=d.account_access,guest_access=d.guest_access WHERE stripe_dispute_id=p_dispute_id;
    END IF;
  END IF;

  next_status := t.status;
  IF public.dispute_kept_by_seller(p_status) THEN
    next_status := CASE WHEN t.status IN ('refunded','cancelled') THEN t.status
      WHEN coalesce(t.refunded_amount,0)>=t.amount THEN 'refunded'
      WHEN coalesce(t.refunded_amount,0)>0 THEN 'partially_refunded'
      ELSE d.previous_payment_status END;
  ELSIF t.status NOT IN ('refunded','cancelled') THEN next_status := 'disputed';
  END IF;
  -- The order and dispute state first: the access below is recomputed from it.
  UPDATE public.payment_transactions SET status=next_status,updated_at=stamp,
    metadata=coalesce(metadata,'{}')||jsonb_build_object('dispute_id',p_dispute_id,'dispute_reason',p_reason,
      'dispute_status',p_status,'dispute_created',p_created)
    WHERE id=t.id;
  UPDATE public.payment_disputes SET status=p_status,closed=p_closed WHERE stripe_dispute_id=p_dispute_id;
  PERFORM set_config('sellf.event_context',CASE WHEN public.dispute_kept_by_seller(p_status) THEN '{"reason":"dispute_won"}' ELSE '{"reason":"stripe_dispute"}' END,true);
  PERFORM 1 FROM public.payment_disputes o WHERE NOT o.closed AND o.stripe_dispute_id<>p_dispute_id
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(o.account_access) i, jsonb_array_elements(d.account_access) mine
      WHERE i->>'id'=mine->>'id')
    ORDER BY o.stripe_dispute_id FOR UPDATE;
  FOR item IN SELECT value FROM jsonb_array_elements(d.account_access) ORDER BY value->>'id' LOOP
    SELECT * INTO r FROM public.recompute_product_access((item->>'user_id')::uuid, (item->>'product_id')::uuid, p_dispute_id);
    IF r.access_id IS NOT NULL AND public.dispute_kept_by_seller(p_status) AND r.live AND (r.expires_before <= stamp OR r.expires_after IS NULL
      OR r.expires_after > r.expires_before) AND r.expires_before IS NOT NULL THEN
      restored := true;
      restored_access:=restored_access||jsonb_build_array(jsonb_build_object(
        'productId',item->'product_id','userId',item->'user_id','grantedAt',item->'access_granted_at','expiresAt',r.expires_after));
    END IF;
  END LOOP;
  IF public.dispute_kept_by_seller(p_status) THEN
    can_restore := next_status IN ('completed','partially_refunded') AND NOT EXISTS(
      SELECT 1 FROM public.payment_disputes other WHERE other.transaction_id=t.id AND other.stripe_dispute_id<>p_dispute_id AND NOT public.dispute_kept_by_seller(other.status));
    can_restore_license:=can_restore;
    IF can_restore_license THEN
      PERFORM l.id FROM public.issued_licenses l WHERE l.order_id=ANY(public.license_order_references(t)) ORDER BY l.id FOR UPDATE;
      FOR license IN SELECT l.id FROM public.issued_licenses l WHERE l.id=ANY(d.revoked_license_ids)
        AND l.revoked_by_dispute_id=p_dispute_id AND l.revoked_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM public.issued_licenses other WHERE other.original_seller_id=l.original_seller_id
          AND other.order_id=l.order_id AND other.revoked_at IS NOT NULL AND other.revoked_by_dispute_id IS DISTINCT FROM p_dispute_id)
        ORDER BY l.id FOR UPDATE
      LOOP
        UPDATE public.issued_licenses l SET revoked_at=NULL,revoked_by_dispute_id=NULL,
          -- A licence of a cancelled subscription comes back no longer than its paid period.
          expires_at=least(l.expires_at,(SELECT s.paid_access_expires_at FROM public.subscriptions s
            WHERE s.id=t.subscription_id AND s.status='canceled'))
          WHERE l.id=license.id RETURNING l.* INTO restored_license;
        restored_licenses:=restored_licenses||jsonb_build_array(public.license_event_snapshot(restored_license));
      END LOOP;
    END IF;
    IF t.subscription_id IS NOT NULL THEN
      can_restore := can_restore AND EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id=t.subscription_id
        AND s.status IN ('active','trialing','past_due') AND (s.current_period_end IS NULL OR s.current_period_end>stamp));
    END IF;
    IF can_restore AND t.subscription_id IS NOT NULL THEN
      -- Access that never opened because of the dispute (confirmation came meanwhile) opens now.
      INSERT INTO public.user_product_access(user_id,product_id,subscription_id,access_granted_at,grant_source)
        SELECT s.user_id,s.product_id,s.id,stamp,'subscription' FROM public.subscriptions s
        WHERE s.id=t.subscription_id AND public.subscription_can_open_access(s.id)
          AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) i
            WHERE i->>'user_id'=s.user_id::text AND i->>'product_id'=s.product_id::text)
        ON CONFLICT (user_id,product_id) DO NOTHING;
    END IF;
    IF can_restore THEN
      FOR item IN SELECT value FROM jsonb_array_elements(d.guest_access) LOOP
        IF EXISTS(SELECT 1 FROM jsonb_each(item->'metadata'->'_dispute_access_terms') saved
          WHERE saved.value->>'expiresAt' IS NULL OR (saved.value->>'expiresAt')::timestamptz>stamp) THEN
          INSERT INTO public.guest_purchases SELECT (jsonb_populate_record(NULL::public.guest_purchases,item)).*
            ON CONFLICT DO NOTHING;
          GET DIAGNOSTICS changed=ROW_COUNT; restored := restored OR changed>0;
          IF changed>0 THEN
            FOR term IN SELECT * FROM jsonb_each(item->'metadata'->'_dispute_access_terms') LOOP
              IF term.value->>'expiresAt' IS NULL OR (term.value->>'expiresAt')::timestamptz>stamp THEN
                restored_access:=restored_access||jsonb_build_array(jsonb_build_object('productId',term.key,'userId',NULL,
                  'guestPurchaseId',item->'id','grantedAt',term.value->'grantedAt','expiresAt',term.value->'expiresAt'));
              END IF;
            END LOOP;
          END IF;
        END IF;
      END LOOP;
    END IF;
  END IF;
  SELECT stripe_subscription_id INTO stripe_subscription FROM public.subscriptions WHERE id=t.subscription_id;
  -- Revoked = an entitlement is suspended by this dispute, not kept by another source of the buyer.
  -- A guest keeps the product only through another guest purchase that registration would still claim
  -- (same order condition as _claim_guest_purchases_before_disputes).
  access_suspended := NOT public.dispute_kept_by_seller(p_status) AND (EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) i
      JOIN public.user_product_access a ON a.id=(i->>'id')::uuid WHERE a.access_expires_at<=stamp)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(d.guest_access) g WHERE NOT EXISTS(SELECT 1 FROM public.guest_purchases o
      LEFT JOIN public.payment_transactions pt ON pt.id=o.transaction_id OR (o.transaction_id IS NULL AND pt.session_id=o.session_id)
      WHERE o.customer_email=g->>'customer_email' AND o.product_id=(g->>'product_id')::uuid AND o.claimed_by_user_id IS NULL
        AND (pt.id IS NULL OR (pt.id<>t.id AND pt.status NOT IN ('refunded','disputed','cancelled')
          AND (pt.amount=0 OR coalesce(pt.refunded_amount,0)<pt.amount))))));
  result := jsonb_build_object(
    'customer',jsonb_build_object('email',t.customer_email,'userId',t.user_id),
    'product',jsonb_build_object('id',t.product_id),
    'payment',jsonb_build_object('id',t.id,'amount',t.amount,'currency',t.currency,'sessionId',t.session_id,
      'paymentIntentId',t.stripe_payment_intent_id,'stripeInvoiceId',t.stripe_invoice_id,'subscriptionId',t.subscription_id,
      'statusBefore',t.status,'statusAfter',next_status),
    'dispute',jsonb_build_object('stripeDisputeId',p_dispute_id,'status',p_status,'reason',p_reason,'amount',p_amount,
      'currency',upper(p_currency),'createdAt',p_created,'accessRevoked',access_suspended,'accessRestored',restored,
      'licenseRestored',jsonb_array_length(restored_licenses)>0,'restoredLicenses',restored_licenses,'restoredAccess',restored_access));
  IF t.subscription_id IS NOT NULL THEN result:=result||jsonb_build_object('subscription',jsonb_build_object(
    'id',t.subscription_id,'stripeSubscriptionId',stripe_subscription)); END IF;
  UPDATE public.payment_disputes SET payload=result WHERE stripe_dispute_id=p_dispute_id;
  PERFORM set_config('sellf.event_context','',true);
  RETURN result;
END $$;

-- Refunds, disputes and decisions about them are checked against what the database holds when they are written.

-- A refund request is decided once.
DROP FUNCTION public.decide_refund_request(uuid, text, uuid, text, jsonb);
CREATE FUNCTION public.decide_refund_request(p_request_id uuid, p_status text, p_admin_id uuid, p_admin_response text, p_actor jsonb, p_expected_status text, p_decided_at timestamp with time zone DEFAULT NULL) RETURNS SETOF public.refund_requests
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM public.set_business_event_actor(p_actor);
  IF p_status NOT IN ('pending','approved','rejected') THEN RAISE EXCEPTION 'Invalid refund request status' USING ERRCODE='22023'; END IF;
  RETURN QUERY UPDATE public.refund_requests SET status=p_status,
    admin_id=CASE WHEN p_status='pending' THEN NULL ELSE p_admin_id END,
    admin_response=CASE WHEN p_status='pending' THEN NULL ELSE p_admin_response END,
    processed_at=CASE WHEN p_status='pending' THEN NULL ELSE now() END, updated_at=now()
    WHERE id=p_request_id AND status=p_expected_status
      -- Only the approval that was made is undone.
      AND (p_status<>'pending' OR (status='approved' AND processed_at=p_decided_at))
    RETURNING *;
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_refund_request(uuid, text, uuid, text, jsonb, text, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_refund_request(uuid, text, uuid, text, jsonb, text, timestamp with time zone) TO service_role;

-- Recorded refunds: the database says when the hourly limit applies.
DROP FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid, text);
CREATE FUNCTION public.record_transfer_refund(p_transaction_id uuid, p_admin_id uuid, p_actor jsonb, p_source text, p_request_tag text, p_amount integer DEFAULT NULL::integer, p_window_seconds integer DEFAULT NULL::integer, p_note text DEFAULT NULL::text, p_refund_request_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_has_slot boolean DEFAULT false, p_request_status text DEFAULT NULL::text, p_response text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  t public.payment_transactions; prior public.transfer_refunds; refund public.transfer_refunds;
  remaining numeric; refundable_before numeric; total numeric; next_status text; v_at timestamptz := now();
  note text := coalesce(nullif(btrim(p_note), ''), p_reason); v_amount integer; v_kind text; request_status text;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501'; END IF;
  IF p_admin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE = '42501';
  END IF;
  IF (p_amount IS NOT NULL AND p_amount <= 0) OR p_source NOT IN ('admin', 'api', 'refund_request')
     OR p_request_tag IS NULL OR length(p_request_tag) NOT BETWEEN 1 AND 128
     OR (p_window_seconds IS NOT NULL AND p_window_seconds <= 0) OR length(note) > 1000
     OR p_reason NOT IN ('duplicate', 'fraudulent', 'requested_by_customer')
     OR (p_source = 'refund_request') IS DISTINCT FROM (p_refund_request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid transfer refund' USING ERRCODE = '22023';
  END IF;
  PERFORM public.set_business_event_actor(p_actor);

  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'not_found'); END IF;
  v_kind := public.payment_provider_kind(t.payment_provider);
  IF v_kind IS DISTINCT FROM 'external' AND (v_kind IS DISTINCT FROM 'offline' OR t.stripe_payment_intent_id IS NOT NULL) THEN
    RETURN jsonb_build_object('success', false, 'error', 'not_transfer');
  END IF;
  SELECT * INTO prior FROM public.transfer_refunds r WHERE r.transaction_id = t.id AND r.request_tag = p_request_tag
    AND (p_window_seconds IS NULL OR r.created_at >= now() - make_interval(secs => p_window_seconds))
    ORDER BY r.created_at DESC LIMIT 1;
  IF FOUND THEN
    -- Without an amount the request is "everything still refundable": a repeat matches any amount.
    IF p_amount IS NOT NULL AND prior.amount <> p_amount THEN RETURN jsonb_build_object('success', false, 'error', 'request_tag_reused'); END IF;
    RETURN jsonb_build_object('success', true, 'replayed', true, 'refundId', prior.id, 'amount', prior.amount,
      'currency', prior.currency, 'status', prior.status_after, 'totalRefunded', prior.total_refunded_after, 'refundedAt', prior.created_at);
  END IF;
  IF t.status NOT IN ('completed', 'partially_refunded') THEN
    RETURN jsonb_build_object('success', false, 'error', 'not_refundable', 'status', t.status);
  END IF;
  refundable_before := coalesce(t.refunded_amount, 0);
  remaining := t.amount - refundable_before;
  v_amount := coalesce(p_amount, remaining::integer);
  IF v_amount <= 0 THEN RETURN jsonb_build_object('success', false, 'error', 'not_refundable', 'status', t.status); END IF;
  IF v_amount > remaining THEN
    RETURN jsonb_build_object('success', false, 'error', 'exceeds_remaining', 'remaining', remaining);
  END IF;
  IF p_refund_request_id IS NOT NULL THEN
    SELECT q.status INTO request_status FROM public.refund_requests q
      WHERE q.id = p_refund_request_id AND q.transaction_id = t.id AND q.status IN ('pending', 'rejected')
        AND q.status = coalesce(p_request_status, q.status) FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'request_not_open'); END IF;
  END IF;

  -- The hourly limit counts new refunds only, so the caller takes its slot after this answer.
  IF p_has_slot IS NOT TRUE THEN RETURN jsonb_build_object('success', false, 'error', 'limit_required'); END IF;

  total := refundable_before + v_amount;
  next_status := CASE WHEN total >= t.amount THEN 'refunded' ELSE 'partially_refunded' END;
  INSERT INTO public.transfer_refunds(transaction_id, amount, currency, request_tag, refunded_by, refund_request_id, reason,
      status_after, total_refunded_after)
    VALUES (t.id, v_amount, upper(t.currency), p_request_tag, p_admin_id, p_refund_request_id, note, next_status, total)
    RETURNING * INTO refund;
  UPDATE public.payment_transactions SET status = next_status, refunded_amount = total, refunded_at = v_at,
    refunded_by = p_admin_id, refund_reason = note, updated_at = now() WHERE id = t.id;
  IF p_refund_request_id IS NOT NULL THEN
    PERFORM public.decide_refund_request(p_refund_request_id, 'approved', p_admin_id,
      coalesce(p_response, note), p_actor, request_status);
  END IF;
  INSERT INTO public.audit_log(table_name, operation, performed_by, old_values, new_values)
    VALUES ('payment_transactions', 'UPDATE', p_admin_id,
      jsonb_build_object('transaction_id', t.id, 'status', t.status, 'refunded_amount', refundable_before),
      jsonb_build_object('action', 'transfer_refund_recorded', 'transaction_id', t.id, 'transfer_refund_id', refund.id,
        'amount', v_amount, 'currency', refund.currency, 'status', next_status, 'refunded_amount', total,
        'source', p_source, 'refund_request_id', p_refund_request_id, 'refund_reason', p_reason, 'note', note));
  PERFORM public.record_business_event('refund.issued', t.product_id, jsonb_build_object(
    'transactionId', t.id, 'transferRefundId', refund.id,
    'refund', jsonb_build_object('amount', v_amount, 'currency', refund.currency, 'reason', p_reason,
      'previousRefundedAmount', refundable_before, 'totalRefunded', total, 'isFullRefund', next_status = 'refunded',
      'statusBefore', t.status, 'statusAfter', next_status, 'refundedAt', v_at,
      'initiatedByAdminId', p_admin_id, 'refundRequestId', p_refund_request_id, 'source', p_source)),
    'refund.issued:transfer:' || refund.id);
  RETURN jsonb_build_object('success', true, 'replayed', false, 'refundId', refund.id, 'amount', v_amount,
    'currency', refund.currency, 'status', next_status, 'statusBefore', t.status, 'totalRefunded', total, 'refundedAt', v_at);
END $$;
REVOKE EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid, text, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid, text, boolean, text, text) TO service_role;

-- A refund of a payment held without an order.
CREATE FUNCTION public.record_held_payment_refund(p_payment_id text, p_refunded integer, p_full boolean) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  -- One statement on the locked row: the order check and the write see the same record.
  UPDATE public.admin_actions
    SET details = details || jsonb_build_object('refunded_amount', p_refunded)
      || CASE WHEN p_full AND details->>'resolution' IS DISTINCT FROM 'refunded'
           THEN jsonb_build_object('resolution', 'refunded', 'resolved_at', now()) ELSE '{}'::jsonb END
    WHERE action = 'stripe_payment_needs_reconciliation' AND target_id = p_payment_id AND details->>'order_number' IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_held_payment_refund(text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_held_payment_refund(text, integer, boolean) TO service_role;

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

  -- A held payment refunded in Stripe, in part or in full (amount on its record, no order) is never completed later, e.g.
  -- on a manual redelivery or buyer verification after the price was restored: the refund was acknowledged, so no
  -- later refund event would revoke the access. The held reason is returned, so the webhook acknowledges it.
  PERFORM 1 FROM public.admin_actions WHERE action = 'stripe_payment_needs_reconciliation'
    AND target_id IN (session_id_param, pi_param) ORDER BY id FOR UPDATE;
  SELECT details->>'reason' INTO held_refunded_reason FROM public.admin_actions
    WHERE action = 'stripe_payment_needs_reconciliation' AND target_id IN (session_id_param, pi_param)
      AND (details->>'resolution' = 'refunded' OR coalesce((details->>'refunded_amount')::numeric, 0) > 0)
      AND details->>'order_number' IS NULL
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
          WHERE session_id = session_id_param AND claimed_by_user_id IS NULL AND claimed_at IS NULL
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

    IF EXISTS (SELECT 1 FROM public.guest_purchases WHERE session_id = session_id_param AND claimed_by_user_id IS NULL AND claimed_at IS NULL) THEN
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

-- A guest purchase is claimed under the lock of its order.
CREATE OR REPLACE FUNCTION public.claim_guest_purchases_for_user(p_user_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  buyer_email text; purchase public.guest_purchases; term record; terms jsonb := '{}';
  saved_context text := current_setting('sellf.event_context',true); result json;
BEGIN
  SELECT email INTO buyer_email FROM auth.users WHERE id=p_user_id AND email_confirmed_at IS NOT NULL;
  -- Orders before guest purchases, as a refund locks them: each status read below is the one stored.
  PERFORM 1 FROM public.payment_transactions t WHERE EXISTS(SELECT 1 FROM public.guest_purchases g
    WHERE g.customer_email=buyer_email AND g.claimed_by_user_id IS NULL AND g.claimed_at IS NULL
      AND (t.id=g.transaction_id OR (g.transaction_id IS NULL AND t.session_id=g.session_id)))
    ORDER BY t.id FOR UPDATE;
  FOR purchase IN SELECT * FROM public.guest_purchases WHERE customer_email=buyer_email AND claimed_by_user_id IS NULL AND claimed_at IS NULL
    AND metadata ? '_dispute_access_terms' FOR UPDATE
  LOOP
    IF NOT EXISTS(SELECT 1 FROM jsonb_each(purchase.metadata->'_dispute_access_terms') saved
      WHERE saved.value->>'expiresAt' IS NULL OR (saved.value->>'expiresAt')::timestamptz>clock_timestamp()) THEN
      UPDATE public.guest_purchases SET claimed_by_user_id=p_user_id,claimed_at=now() WHERE id=purchase.id;
      CONTINUE;
    END IF;
    FOR term IN SELECT * FROM jsonb_each(purchase.metadata->'_dispute_access_terms') LOOP
      IF NOT terms ? term.key OR (terms->term.key->>'expiresAt' IS NOT NULL AND
        (term.value->>'expiresAt' IS NULL OR (term.value->>'expiresAt')::timestamptz>(terms->term.key->>'expiresAt')::timestamptz)) THEN
        terms:=terms||jsonb_build_object(term.key,term.value);
      END IF;
    END LOOP;
  END LOOP;
  -- A separate newly claimable order retains its own normal grant policy.
  FOR term IN SELECT DISTINCT p.id::text key FROM public.guest_purchases g JOIN public.products p ON
    p.id=g.product_id OR EXISTS(SELECT 1 FROM public.payment_transactions o WHERE (o.id=g.transaction_id OR (g.transaction_id IS NULL AND o.session_id=g.session_id))
      AND o.product_id=g.product_id AND p.id IN (SELECT public.order_granted_components(o.id)))
    OR (NOT EXISTS(SELECT 1 FROM public.payment_transactions o WHERE o.id=g.transaction_id OR (g.transaction_id IS NULL AND o.session_id=g.session_id))
      AND EXISTS(SELECT 1 FROM public.bundle_items b WHERE b.bundle_product_id=g.product_id AND b.component_product_id=p.id))
    OR EXISTS(SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id=g.transaction_id AND l.product_id=p.id)
    WHERE g.customer_email=buyer_email AND g.claimed_by_user_id IS NULL AND g.claimed_at IS NULL AND NOT g.metadata ? '_dispute_access_terms'
      AND NOT EXISTS(SELECT 1 FROM public.payment_transactions t
        WHERE (t.id=g.transaction_id OR (g.transaction_id IS NULL AND t.session_id=g.session_id))
          AND (t.status IN ('refunded','disputed','cancelled') OR (t.amount>0 AND coalesce(t.refunded_amount,0)>=t.amount)))
  LOOP terms:=terms-term.key; END LOOP;
  PERFORM set_config('sellf.event_context',(coalesce(nullif(saved_context,'')::jsonb,'{}')||jsonb_build_object('guest_dispute_terms',terms))::text,true);
  result:=public._claim_guest_purchases_before_disputes(p_user_id);
  PERFORM set_config('sellf.event_context',coalesce(saved_context,''),true);
  PERFORM public.claim_paid_subscription_access(p_user_id);
  RETURN result;
END $$;

-- Refunds and disputes of bundles, group orders, event seats and partner commissions.
-- A bundle is recomputed before its components, which ask for its state.
CREATE OR REPLACE FUNCTION public.release_transfer_access() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE buyer uuid; product uuid;
BEGIN
  IF NOT coalesce(public.payment_provider_kind(NEW.payment_provider) IN ('offline', 'external'), false) THEN RETURN NEW; END IF;
  IF (NEW.status = 'cancelled' AND OLD.status = 'awaiting_payment')
    OR (NEW.status = 'refunded' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    IF NEW.status = 'refunded' OR OLD.access_terms <> '{}'::jsonb
      OR EXISTS (SELECT 1 FROM public.user_product_access WHERE transfer_transaction_id = NEW.id) THEN
    FOR buyer IN
      SELECT NEW.user_id WHERE NEW.user_id IS NOT NULL
      UNION SELECT claimed_by_user_id FROM public.guest_purchases
        WHERE transaction_id = NEW.id AND claimed_by_user_id IS NOT NULL
      ORDER BY 1
    LOOP
      FOR product IN SELECT held.id FROM (
        SELECT NEW.product_id WHERE NEW.product_id IS NOT NULL
        UNION SELECT product_id FROM public.payment_line_items WHERE transaction_id = NEW.id
        UNION SELECT public.order_granted_components(NEW.id)
        UNION SELECT a.product_id FROM public.user_product_access a WHERE a.user_id = buyer
          AND (a.transfer_transaction_id = NEW.id OR OLD.access_terms ? (buyer::text || ':' || a.product_id::text))
        ) held(id) LEFT JOIN public.products p ON p.id = held.id ORDER BY p.is_bundle DESC NULLS LAST, held.id
      LOOP
        IF NEW.status = 'refunded' OR OLD.access_terms ? (buyer::text || ':' || product::text)
          OR EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = buyer
            AND a.product_id = product AND a.transfer_transaction_id = NEW.id) THEN
          PERFORM public.revoke_order_product_access(NEW.id, buyer, product);
        END IF;
      END LOOP;
    END LOOP;
    END IF;
    DELETE FROM public.guest_purchases WHERE transaction_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

-- A participant loses what the order gave: the composition it recorded and the terms it saved, not the
-- bundle as it is now. An order without a recorded composition follows the current one.
CREATE OR REPLACE FUNCTION public.release_participant_recordings() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE claim record; product uuid;
BEGIN
  IF NEW.payment_provider='bank_transfer' AND coalesce((NEW.metadata->>'access_on_placement')::boolean,false) THEN RETURN NEW; END IF;
  IF NEW.status IN ('refunded','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    FOR claim IN SELECT product_id,claimed_by_user_id FROM public.guest_purchases
      WHERE transaction_id=NEW.id AND session_id IS NULL AND product_id<>NEW.product_id ORDER BY id FOR UPDATE LOOP
      IF claim.claimed_by_user_id IS NOT NULL THEN
        FOR product IN SELECT held.id FROM (
            SELECT claim.product_id
            UNION SELECT component_product_id FROM public.order_bundle_components
              WHERE transaction_id=NEW.id AND bundle_product_id=claim.product_id
            UNION SELECT component_product_id FROM public.bundle_items
              WHERE bundle_product_id=claim.product_id AND NEW.bundle_components_recorded_at IS NULL
            UNION SELECT split_part(k,':',2)::uuid FROM jsonb_object_keys(NEW.access_terms) k
              WHERE split_part(k,':',1)=claim.claimed_by_user_id::text
          ) held(id) LEFT JOIN public.products p ON p.id=held.id ORDER BY p.is_bundle DESC NULLS LAST, held.id LOOP
          PERFORM public.revoke_order_product_access(NEW.id, claim.claimed_by_user_id, product);
        END LOOP;
      END IF;
    END LOOP;
    DELETE FROM public.guest_purchases WHERE transaction_id=NEW.id AND session_id IS NULL AND product_id<>NEW.product_id;
  END IF;
  RETURN NEW;
END $$;

-- A disputed order keeps its seat until the dispute is decided, without its join link. A dispute the seller
-- does not keep releases the seat like a full refund; one the seller keeps takes the seat again.
CREATE OR REPLACE FUNCTION public.my_event_sessions(p_product_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.check_rate_limit('my_event_sessions',1000,3600) THEN RETURN '[]'::jsonb; END IF;
  RETURN (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id',s.id,'starts_at',s.starts_at,'timezone',s.timezone,'title',s.title,'online_url',s.online_url)), '[]')
    FROM public.product_sessions s JOIN public.seat_reservations r ON r.session_id=s.id
    JOIN public.payment_transactions t ON t.id=r.transaction_id
    WHERE (r.status='confirmed' OR (r.status='held' AND r.expires_at IS NULL AND t.status='awaiting_payment' AND t.metadata->>'access_on_placement'='true'))
    AND t.status<>'disputed' AND s.product_id=p_product_id AND EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.product_id=p_product_id AND a.user_id=auth.uid() AND (a.access_expires_at IS NULL OR a.access_expires_at>now()))
    AND (t.user_id=auth.uid() OR lower(t.customer_email)=(SELECT lower(email) FROM auth.users WHERE id=auth.uid())
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(t.order_details->'participants'->'people','[]')) p WHERE lower(p->>'email')=(SELECT lower(email) FROM auth.users WHERE id=auth.uid()))));
END $$;

CREATE OR REPLACE FUNCTION public.event_session_admin(p_session_id uuid, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
SELECT jsonb_build_object('availability', (SELECT a FROM jsonb_array_elements(public.event_availability(s.product_id)) a WHERE a->>'id'=s.id::text),
  'sold', (SELECT coalesce(sum(quantity),0) FROM public.seat_reservations WHERE session_id=s.id AND status='confirmed'),
  'held', (SELECT coalesce(sum(quantity),0) FROM public.seat_reservations WHERE session_id=s.id AND status='held' AND (expires_at IS NULL OR expires_at>now())),
  'orders', (SELECT coalesce(jsonb_agg(q),'[]') FROM (SELECT r.transaction_id,r.status,t.status AS order_status,t.customer_email,t.order_details
    FROM public.seat_reservations r JOIN public.payment_transactions t ON t.id=r.transaction_id WHERE r.session_id=s.id
    ORDER BY r.created_at,r.id LIMIT 100 OFFSET greatest(0,p_offset)) q)) FROM public.product_sessions s WHERE s.id=p_session_id;
$$;

CREATE OR REPLACE FUNCTION public.apply_payment_dispute(p_transaction_id uuid, p_dispute_id text, p_status text, p_closed boolean, p_reason text, p_amount integer, p_currency text, p_created timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb; claim json; buyer uuid; guest_ids uuid[]; item jsonb; restored jsonb:='[]';
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  result:=public.apply_payment_dispute_before_guest_claim(p_transaction_id,p_dispute_id,p_status,p_closed,p_reason,p_amount,p_currency,p_created);
  IF result IS NOT NULL AND p_closed AND NOT public.dispute_kept_by_seller(p_status) THEN
    UPDATE public.seat_reservations SET status='released',released_at=now()
      WHERE transaction_id=p_transaction_id AND status IN ('held','confirmed');
  END IF;
  IF result IS NULL OR NOT public.dispute_kept_by_seller(p_status) THEN RETURN result; END IF;
  -- A refund that did not go through may have left the seat released; a repeated event reads the order as it is now.
  IF EXISTS(SELECT 1 FROM public.payment_transactions WHERE id=p_transaction_id AND status IN ('completed','partially_refunded')) THEN
    PERFORM public.confirm_event_order(p_transaction_id);
  END IF;
  SELECT array_agg((value->>'guestPurchaseId')::uuid) INTO guest_ids
    FROM jsonb_array_elements(result->'dispute'->'restoredAccess') WHERE value->>'guestPurchaseId' IS NOT NULL;
  IF guest_ids IS NULL THEN RETURN result; END IF;
  SELECT u.id INTO buyer FROM auth.users u JOIN public.payment_transactions t ON lower(u.email)=lower(t.customer_email)
    WHERE t.id=p_transaction_id AND u.email_confirmed_at IS NOT NULL;
  IF buyer IS NULL OR NOT EXISTS(SELECT 1 FROM public.guest_purchases g WHERE g.id=ANY(guest_ids)
    AND g.claimed_by_user_id IS NULL AND g.customer_email=(SELECT email FROM auth.users WHERE id=buyer)) THEN RETURN result; END IF;
  claim:=public.claim_guest_purchases_for_user(buyer);
  IF (claim->>'success')::boolean IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.guest_purchases g
    WHERE g.id=ANY(guest_ids) AND g.claimed_by_user_id IS NULL) THEN
    RAISE EXCEPTION 'Restored purchase claim pending' USING ERRCODE='40001';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(result->'dispute'->'restoredAccess') LOOP
    IF item->>'guestPurchaseId' IS NOT NULL AND EXISTS(SELECT 1 FROM public.guest_purchases g
      WHERE g.id=(item->>'guestPurchaseId')::uuid AND g.claimed_by_user_id=buyer) THEN
      item:=item||jsonb_build_object('userId',buyer);
    END IF;
    restored:=restored||jsonb_build_array(item);
  END LOOP;
  result:=jsonb_set(result,'{dispute,restoredAccess}',restored);
  result:=jsonb_set(result,'{customer,userId}',to_jsonb(buyer));
  UPDATE public.payment_disputes SET payload=result WHERE stripe_dispute_id=p_dispute_id;
  RETURN result;
END $$;

-- A partly refunded order is a paid order for commissions. A refund that grew since the last sync also takes
-- back what manual corrections left above the commission of the money kept.
CREATE OR REPLACE FUNCTION public.affiliate_apply_sync(p_payment uuid, p_token uuid, p_generation bigint, p_session_created_at timestamp with time zone, p_livemode boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE pt public.payment_transactions; w public.affiliate_work; b public.affiliate_coupon_bindings;
 prog public.affiliate_programs; rule public.affiliate_rules; cprog public.affiliate_programs; crule public.affiliate_cocreator_rules;
 c public.affiliate_commissions; li record; red public.coupon_redemptions; member_status text;
 base bigint; earned bigint; target bigint; automatic numeric; loss bigint; delta bigint; paid timestamptz;
 excess bigint; self_match boolean; mature timestamptz; waiting boolean:=false; net_missing boolean:=false; blocked boolean:=false; creator_due boolean;
BEGIN
 SELECT * INTO pt FROM public.payment_transactions WHERE id=p_payment FOR UPDATE;
 SELECT * INTO w FROM public.affiliate_work WHERE payment_id=p_payment FOR UPDATE;
 IF w.payment_id IS NULL OR p_token IS NULL OR p_generation IS NULL OR w.status<>'leased' OR w.lease_token IS DISTINCT FROM p_token OR w.leased_until<=now()
  OR p_generation>w.requested_generation OR p_generation<=w.processed_generation THEN RETURN false; END IF;
 IF p_session_created_at IS NULL OR p_session_created_at>now() OR p_livemode IS NULL THEN
  RAISE EXCEPTION 'Session required' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=p_payment
  AND (session_created_at<>p_session_created_at OR livemode<>p_livemode)) THEN
  RAISE EXCEPTION 'Session differs' USING ERRCODE='23514'; END IF;
 SELECT * INTO red FROM public.coupon_redemptions WHERE transaction_id=p_payment ORDER BY redeemed_at,id LIMIT 1;
 IF red.id IS NOT NULL THEN
  SELECT * INTO b FROM public.affiliate_coupon_bindings WHERE coupon_id=red.coupon_id
   AND created_at<=p_session_created_at AND (retired_at IS NULL OR retired_at>p_session_created_at) ORDER BY version DESC LIMIT 1;
 END IF;
 IF b.id IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(b.member_id::text||upper(pt.currency),0));
  SELECT v.program_id,true,v.enabled,v.version,v.hold_days,v.buffer_days,v.terms_version,v.terms,v.thresholds
   INTO prog FROM public.affiliate_program_versions v WHERE v.created_at<=p_session_created_at
   ORDER BY v.created_at DESC,v.version DESC LIMIT 1;
  SELECT e.status INTO member_status FROM public.affiliate_membership_events e
   WHERE e.member_id=b.member_id AND e.created_at<=p_session_created_at ORDER BY e.created_at DESC,e.version DESC LIMIT 1;
  IF prog.id IS NULL OR member_status IS NULL THEN
   UPDATE public.affiliate_work SET status='needs_review',lease_token=NULL,leased_until=NULL,last_error_code='history_unavailable'
    WHERE payment_id=p_payment;
   RETURN false;
  END IF;
 END IF;
 IF pt.amount<>trunc(pt.amount) OR coalesce(pt.refunded_amount,0)<>trunc(coalesce(pt.refunded_amount,0)) THEN
  RAISE EXCEPTION 'Integer amounts required' USING ERRCODE='23514'; END IF;
 -- Existing corrections remain processable while new lines await fulfillment.
 FOR c IN SELECT * FROM public.affiliate_commissions WHERE payment_id=p_payment ORDER BY member_id,currency,id FOR UPDATE LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(c.member_id::text||c.currency,0));
  blocked:=c.dispute_seen OR w.dispute_seen OR pt.status='disputed';
  loss:=CASE WHEN c.base_minor=0 THEN 0 ELSE round(c.base_minor::numeric*least(pt.amount,greatest(0,coalesce(pt.refunded_amount,0)))/pt.amount)::bigint END;
  target:=CASE WHEN blocked OR c.base_minor=0 THEN 0 ELSE greatest(0,c.accrued_minor-round(c.accrued_minor::numeric*loss/c.base_minor)::bigint) END;
  SELECT coalesce(sum(amount_minor),0) INTO automatic FROM public.affiliate_ledger WHERE commission_id=c.id AND kind<>'manual_adjustment';
  delta:=target-automatic;
  IF delta<>0 THEN
   INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key)
    VALUES(c.member_id,c.id,CASE WHEN delta>0 THEN 'restoration' ELSE 'reversal' END,delta,c.currency,'sync:'||c.id||':'||p_generation);
  END IF;
  IF coalesce(pt.refunded_amount,0)>c.observed_refunded_gross AND c.base_minor>0 THEN
   SELECT coalesce(sum(amount_minor),0)-greatest(0,c.accrued_minor-round(c.accrued_minor::numeric*loss/c.base_minor)::bigint)
    INTO excess FROM public.affiliate_ledger WHERE commission_id=c.id;
   IF excess>0 THEN
    INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key,reason,evidence_reference)
     VALUES(c.member_id,c.id,'manual_adjustment',-excess,c.currency,'refund:'||c.id||':'||p_generation,
      'Refund after a manual correction','order:'||p_payment||':refunded:'||pt.refunded_amount::bigint);
   END IF;
  END IF;
  UPDATE public.affiliate_commissions SET observed_refunded_gross=coalesce(pt.refunded_amount,0)::bigint,observed_status=pt.status,
   dispute_seen=blocked,version=version+1 WHERE id=c.id;
  PERFORM public.affiliate_audit('affiliate_commissions',to_jsonb(c),(SELECT to_jsonb(updated) FROM public.affiliate_commissions updated WHERE id=c.id),NULL);
 END LOOP;
 IF b.id IS NOT NULL AND prog.enabled AND member_status='approved' AND pt.status IN ('completed','partially_refunded','refunded','disputed') THEN
  SELECT EXISTS(SELECT 1 FROM public.affiliate_memberships am JOIN auth.users u ON u.id=am.user_id
   WHERE am.id=b.member_id AND (u.id=pt.user_id OR public.affiliate_email_key(u.email)=public.affiliate_email_key(pt.customer_email))) INTO self_match;
  waiting:=pt.fulfillment_pending;
  net_missing:=NOT waiting AND EXISTS(
   SELECT 1 FROM public.payment_line_items l JOIN public.products p ON p.id=l.product_id
   CROSS JOIN LATERAL (SELECT r.enabled,r.currency FROM public.affiliate_rules r
    WHERE r.product_id=l.product_id AND r.created_at<=p_session_created_at ORDER BY r.created_at DESC,r.revision DESC LIMIT 1) r
   WHERE l.transaction_id=p_payment AND p.product_type='one_time' AND r.enabled
    AND (r.currency IS NULL OR r.currency=upper(l.currency)) AND l.net_amount IS NULL);
  IF NOT waiting AND NOT net_missing THEN
   paid:=coalesce(pt.paid_at,red.redeemed_at);
   -- The hold follows the refund policy the line was bought under (NULL snapshot: saved before 2026.12.0, the product).
   FOR li IN SELECT l.*,coalesce(l.refund_policy_is_refundable,p.is_refundable) AS is_refundable,
    CASE WHEN l.refund_policy_is_refundable IS NULL THEN p.refund_period_days ELSE l.refund_policy_period_days END AS refund_period_days,
    p.product_type FROM public.payment_line_items l
    JOIN public.products p ON p.id=l.product_id WHERE l.transaction_id=p_payment ORDER BY l.id LOOP
    IF li.product_type<>'one_time' THEN CONTINUE; END IF;
    SELECT * INTO rule FROM public.affiliate_rules WHERE product_id=li.product_id AND created_at<=p_session_created_at
     ORDER BY created_at DESC,revision DESC LIMIT 1;
    IF rule.id IS NULL OR NOT rule.enabled OR (rule.currency IS NOT NULL AND rule.currency<>upper(li.currency)) THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=p_payment AND line_item_id=li.id AND livemode=p_livemode AND kind='referral') THEN CONTINUE; END IF;
    base:=li.net_amount;
    earned:=CASE WHEN self_match THEN 0 WHEN rule.percentage_bps IS NOT NULL THEN round(base::numeric*rule.percentage_bps/10000)::bigint ELSE least(base,rule.fixed_minor) END;
    mature:=CASE WHEN li.is_refundable AND li.refund_period_days IS NULL THEN NULL ELSE
     paid+greatest(prog.hold_days,CASE WHEN li.is_refundable THEN li.refund_period_days+prog.buffer_days ELSE 0 END)*interval '1 day' END;
    INSERT INTO public.affiliate_commissions(payment_id,line_item_id,member_id,rule_id,binding_id,livemode,session_created_at,paid_at,
     currency,base_minor,accrued_minor,self_referral,is_refundable,refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen)
    VALUES(p_payment,li.id,b.member_id,rule.id,b.id,p_livemode,p_session_created_at,paid,upper(li.currency),base,earned,self_match,
     li.is_refundable,li.refund_period_days,prog.hold_days,prog.buffer_days,mature,coalesce(pt.refunded_amount,0)::bigint,pt.status,w.dispute_seen OR pt.status='disputed') RETURNING * INTO c;
    PERFORM public.affiliate_audit('affiliate_commissions',NULL,to_jsonb(c),NULL);
    IF earned>0 THEN
     INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key)
     VALUES(c.member_id,c.id,'accrual',earned,c.currency,'accrual:'||c.id);
     loss:=CASE WHEN base=0 THEN 0 ELSE round(base::numeric*least(pt.amount,greatest(0,coalesce(pt.refunded_amount,0)))/pt.amount)::bigint END;
     target:=CASE WHEN c.dispute_seen THEN 0 ELSE greatest(0,earned-round(earned::numeric*loss/base)::bigint) END;
     IF target<earned THEN
      INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key)
      VALUES(c.member_id,c.id,'reversal',target-earned,c.currency,'sync:'||c.id||':'||p_generation);
     END IF;
    END IF;
   END LOOP;
  END IF;
 ELSIF b.id IS NOT NULL AND pt.status NOT IN ('completed','partially_refunded','refunded','disputed') THEN waiting:=true;
 END IF;
 -- Co-creator shares: no coupon; the rule in force when the checkout session started (never retroactive).
 -- Unpaid orders and pending fulfilment are queued again by the payment change itself.
 SELECT EXISTS(SELECT 1 FROM public.payment_line_items l JOIN public.products p ON p.id=l.product_id
  CROSS JOIN LATERAL (SELECT r.member_id,r.currency FROM public.affiliate_cocreator_rules r
   WHERE r.product_id=l.product_id AND r.created_at<=p_session_created_at ORDER BY r.created_at DESC,r.revision DESC LIMIT 1) r
  WHERE l.transaction_id=p_payment AND p.product_type='one_time' AND r.member_id IS NOT NULL
   AND (r.currency IS NULL OR r.currency=upper(l.currency))
   AND NOT EXISTS(SELECT 1 FROM public.affiliate_commissions x WHERE x.payment_id=p_payment AND x.line_item_id=l.id AND x.livemode=p_livemode AND x.kind='cocreator'))
  INTO creator_due;
 IF creator_due AND NOT waiting AND NOT net_missing AND pt.status IN ('completed','partially_refunded','refunded','disputed') AND NOT pt.fulfillment_pending THEN
  net_missing:=EXISTS(SELECT 1 FROM public.payment_line_items l JOIN public.products p ON p.id=l.product_id
   CROSS JOIN LATERAL (SELECT r.member_id,r.currency FROM public.affiliate_cocreator_rules r
    WHERE r.product_id=l.product_id AND r.created_at<=p_session_created_at ORDER BY r.created_at DESC,r.revision DESC LIMIT 1) r
   WHERE l.transaction_id=p_payment AND p.product_type='one_time' AND r.member_id IS NOT NULL
    AND (r.currency IS NULL OR r.currency=upper(l.currency)) AND l.net_amount IS NULL);
  IF NOT net_missing THEN
   SELECT v.program_id,true,v.enabled,v.version,v.hold_days,v.buffer_days,v.terms_version,v.terms,v.thresholds
    INTO cprog FROM public.affiliate_program_versions v WHERE v.created_at<=p_session_created_at
    ORDER BY v.created_at DESC,v.version DESC LIMIT 1;
   IF cprog.id IS NULL THEN
    UPDATE public.affiliate_work SET status='needs_review',lease_token=NULL,leased_until=NULL,last_error_code='history_unavailable'
     WHERE payment_id=p_payment;
    RETURN false;
   END IF;
   paid:=coalesce(pt.paid_at,red.redeemed_at,pt.created_at);
   -- The hold follows the refund policy the line was bought under (NULL snapshot: saved before 2026.12.0, the product).
   FOR li IN SELECT l.*,coalesce(l.refund_policy_is_refundable,p.is_refundable) AS is_refundable,
    CASE WHEN l.refund_policy_is_refundable IS NULL THEN p.refund_period_days ELSE l.refund_policy_period_days END AS refund_period_days,
    p.product_type FROM public.payment_line_items l
    JOIN public.products p ON p.id=l.product_id WHERE l.transaction_id=p_payment ORDER BY l.id LOOP
    IF li.product_type<>'one_time' THEN CONTINUE; END IF;
    crule:=NULL;
    SELECT * INTO crule FROM public.affiliate_cocreator_rules WHERE product_id=li.product_id AND created_at<=p_session_created_at
     ORDER BY created_at DESC,revision DESC LIMIT 1;
    IF crule.id IS NULL OR crule.member_id IS NULL OR (crule.currency IS NOT NULL AND crule.currency<>upper(li.currency)) THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=p_payment AND line_item_id=li.id AND livemode=p_livemode AND kind='cocreator') THEN CONTINUE; END IF;
    member_status:=NULL;
    SELECT e.status INTO member_status FROM public.affiliate_membership_events e
     WHERE e.member_id=crule.member_id AND e.created_at<=p_session_created_at ORDER BY e.created_at DESC,e.version DESC LIMIT 1;
    -- 'pending' here only means a co-creator's own partner application awaits the seller: shares keep accruing.
    IF member_status IS NULL OR member_status NOT IN ('approved','pending') THEN CONTINUE; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(crule.member_id::text||upper(li.currency),0));
    SELECT EXISTS(SELECT 1 FROM public.affiliate_memberships am JOIN auth.users u ON u.id=am.user_id
     WHERE am.id=crule.member_id AND (u.id=pt.user_id OR public.affiliate_email_key(u.email)=public.affiliate_email_key(pt.customer_email))) INTO self_match;
    base:=li.net_amount;
    earned:=CASE WHEN self_match THEN 0 WHEN crule.percentage_bps IS NOT NULL THEN round(base::numeric*crule.percentage_bps/10000)::bigint ELSE least(base,crule.fixed_minor) END;
    mature:=CASE WHEN li.is_refundable AND li.refund_period_days IS NULL THEN NULL ELSE
     paid+greatest(cprog.hold_days,CASE WHEN li.is_refundable THEN li.refund_period_days+cprog.buffer_days ELSE 0 END)*interval '1 day' END;
    INSERT INTO public.affiliate_commissions(payment_id,line_item_id,member_id,kind,cocreator_rule_id,livemode,session_created_at,paid_at,
     currency,base_minor,accrued_minor,self_referral,is_refundable,refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen)
    VALUES(p_payment,li.id,crule.member_id,'cocreator',crule.id,p_livemode,p_session_created_at,paid,upper(li.currency),base,earned,self_match,
     li.is_refundable,li.refund_period_days,cprog.hold_days,cprog.buffer_days,mature,coalesce(pt.refunded_amount,0)::bigint,pt.status,w.dispute_seen OR pt.status='disputed') RETURNING * INTO c;
    PERFORM public.affiliate_audit('affiliate_commissions',NULL,to_jsonb(c),NULL);
    IF earned>0 THEN
     INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key)
     VALUES(c.member_id,c.id,'accrual',earned,c.currency,'accrual:'||c.id);
     loss:=CASE WHEN base=0 THEN 0 ELSE round(base::numeric*least(pt.amount,greatest(0,coalesce(pt.refunded_amount,0)))/pt.amount)::bigint END;
     target:=CASE WHEN c.dispute_seen THEN 0 ELSE greatest(0,earned-round(earned::numeric*loss/base)::bigint) END;
     IF target<earned THEN
      INSERT INTO public.affiliate_ledger(member_id,commission_id,kind,amount_minor,currency,economic_key)
      VALUES(c.member_id,c.id,'reversal',target-earned,c.currency,'sync:'||c.id||':'||p_generation);
     END IF;
    END IF;
   END LOOP;
  END IF;
 END IF;
 UPDATE public.affiliate_work SET processed_generation=CASE WHEN waiting OR net_missing THEN processed_generation ELSE p_generation END,
  status=CASE WHEN net_missing THEN 'needs_review' WHEN waiting OR requested_generation>p_generation THEN 'pending' ELSE 'done' END,
  next_attempt_at=CASE WHEN waiting THEN now()+interval '1 minute' ELSE now() END,
  lease_token=NULL,leased_until=NULL,last_error_code=CASE WHEN net_missing THEN 'net_unavailable' WHEN waiting THEN 'awaiting_fulfillment' ELSE NULL END,
  attempts=CASE WHEN waiting OR net_missing THEN attempts ELSE 0 END
 WHERE payment_id=p_payment;
 RETURN NOT waiting AND NOT net_missing;
END $$;

CREATE OR REPLACE FUNCTION public.affiliate_enqueue() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE pid uuid; disputed boolean;
BEGIN
 IF TG_TABLE_NAME='coupon_redemptions' THEN
  pid:=NEW.transaction_id;
  IF NOT EXISTS(SELECT 1 FROM public.affiliate_coupon_bindings WHERE coupon_id=NEW.coupon_id) THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='payment_line_items' THEN
  pid:=NEW.transaction_id;
  -- Unpaid orders are queued later by the payment status change.
  IF NOT EXISTS(SELECT 1 FROM public.payment_transactions WHERE id=pid AND status IN ('completed','partially_refunded','refunded','disputed'))
   OR NOT EXISTS(SELECT 1 FROM public.products p WHERE p.id=NEW.product_id AND p.product_type='one_time'
    AND EXISTS(SELECT 1 FROM public.affiliate_cocreator_rules r WHERE r.product_id=p.id AND r.member_id IS NOT NULL)) THEN RETURN NEW; END IF;
 ELSE
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.refunded_amount IS NOT DISTINCT FROM OLD.refunded_amount
    AND NEW.fulfillment_pending IS NOT DISTINCT FROM OLD.fulfillment_pending THEN RETURN NEW; END IF;
  pid:=NEW.id;
  IF NOT EXISTS(SELECT 1 FROM public.coupon_redemptions r JOIN public.affiliate_coupon_bindings b ON b.coupon_id=r.coupon_id WHERE r.transaction_id=pid)
   AND NOT EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=pid)
   AND NOT public.affiliate_cocreator_candidate(pid) THEN RETURN NEW; END IF;
 END IF;
 IF pid IS NULL OR public.payment_provider_kind((SELECT t.payment_provider FROM public.payment_transactions t WHERE t.id=pid)) = 'external' THEN
  RETURN NEW;
 END IF;
 SELECT status='disputed' INTO disputed FROM public.payment_transactions WHERE id=pid;
 INSERT INTO public.affiliate_work(payment_id,status,dispute_seen) VALUES(pid,'pending',disputed)
 ON CONFLICT(payment_id) DO UPDATE SET requested_generation=public.affiliate_work.requested_generation+1,
  dispute_seen=public.affiliate_work.dispute_seen OR excluded.dispute_seen,
  status=CASE WHEN public.affiliate_work.status='leased' THEN 'leased' ELSE 'pending' END,next_attempt_at=now();
 UPDATE public.affiliate_payouts p SET needs_review=true,version=version+1
 WHERE p.status='reserved' AND NOT p.needs_review AND EXISTS(
  SELECT 1 FROM public.affiliate_payout_allocations a JOIN public.affiliate_ledger l ON l.id=a.entry_id
  JOIN public.affiliate_commissions c ON c.id=l.commission_id
  WHERE a.payout_id=p.id AND c.payment_id=pid AND a.released_at IS NULL);
 RETURN NEW;
END $$;

-- A full refund that did not go through gives the event seat back with the access.
CREATE OR REPLACE FUNCTION public.restore_order_after_failed_refund(p_transaction_id uuid, p_after_own_revocation boolean DEFAULT false, p_refund_id text DEFAULT NULL::text, p_refund_request_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  t public.payment_transactions; r public.payment_refunds; failed_refund public.payment_refunds;
  previous_order text := current_setting('sellf.paid_order', true);
  product_set uuid[]; before jsonb; product uuid; prior jsonb;
  claimant uuid; restored_access integer := 0; restored_licenses integer := 0; guest_restored boolean := false;
  reopened integer := 0;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('restored', false, 'reason', 'not_found'); END IF;
  -- The request approved for the refund this delivery reports promised the money back; with that refund
  -- failed it awaits a new decision, whichever refund of the order came last. Once per failed refund, so a
  -- later delivery leaves a renewed decision of the seller in place.
  IF p_refund_request_id IS NOT NULL AND p_refund_id IS NOT NULL THEN
    SELECT * INTO failed_refund FROM public.payment_refunds
      WHERE stripe_refund_id = p_refund_id AND transaction_id = t.id FOR UPDATE;
    IF FOUND AND failed_refund.status IN ('failed', 'canceled') AND failed_refund.request_reopened_at IS NULL THEN
      UPDATE public.refund_requests SET status = 'pending', admin_id = NULL, admin_response = NULL, processed_at = NULL,
        updated_at = now() WHERE id = p_refund_request_id AND transaction_id = t.id AND status = 'approved';
      GET DIAGNOSTICS reopened = ROW_COUNT;
      UPDATE public.payment_refunds SET request_reopened_at = now() WHERE stripe_refund_id = failed_refund.stripe_refund_id;
    END IF;
  END IF;
  IF t.status NOT IN ('completed', 'partially_refunded') OR t.amount <= 0 OR coalesce(t.refunded_amount, 0) >= t.amount
    OR t.refund_status IS NULL OR t.refund_status NOT IN ('failed', 'canceled') THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'refund_not_failed', 'requestsReopened', reopened);
  END IF;
  SELECT * INTO r FROM public.payment_refunds WHERE stripe_refund_id = t.refund_id AND transaction_id = t.id FOR UPDATE;
  IF r.stripe_refund_id IS NULL OR r.status NOT IN ('failed', 'canceled') OR r.amount + coalesce(t.refunded_amount, 0) < t.amount THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'partial_refund', 'requestsReopened', reopened);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_disputes d WHERE d.transaction_id = t.id AND NOT public.dispute_kept_by_seller(d.status)) THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'disputed', 'requestsReopened', reopened);
  END IF;
  IF t.subscription_id IS NOT NULL THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'subscription', 'requestsReopened', reopened);
  END IF;
  -- Once per failed refund: what the seller decides after that restore stays. Only the delivery that
  -- revoked the order itself after the restore (a concurrent succeeded read) undoes its own revocation.
  IF r.restored_at IS NOT NULL AND NOT coalesce(p_after_own_revocation, false) THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'already_restored', 'requestsReopened', reopened);
  END IF;
  UPDATE public.payment_refunds SET restored_at = now() WHERE stripe_refund_id = r.stripe_refund_id;

  -- Licenses the refund revoked (a manual or dispute revocation keeps its own reason and stays).
  UPDATE public.issued_licenses l SET revoked_at = NULL
    WHERE l.order_id = ANY(public.license_order_references(t)) AND l.revoked_at IS NOT NULL
      AND l.revocation_reason = 'refund' AND l.revoked_by_dispute_id IS NULL;
  GET DIAGNOSTICS restored_licenses = ROW_COUNT;

  PERFORM set_config('sellf.paid_order', t.id::text, true);
  PERFORM set_config('sellf.restoring_order', t.id::text, true);
  IF t.user_id IS NOT NULL THEN
    SELECT array_agg(DISTINCT id) INTO product_set FROM (
      SELECT t.product_id AS id
      UNION SELECT l.product_id FROM public.payment_line_items l WHERE l.transaction_id = t.id AND l.item_type = 'order_bump'
      UNION SELECT public.order_granted_components(t.id)
    ) products WHERE id IS NOT NULL;
    SELECT coalesce(jsonb_object_agg(a.product_id::text, jsonb_build_object('expiresAt', a.access_expires_at)), '{}')
      INTO before FROM public.user_product_access a WHERE a.user_id = t.user_id AND a.product_id = ANY(product_set);
    IF t.product_id IS NOT NULL THEN
      PERFORM public.grant_product_and_bundle_components(t.user_id, t.product_id, NULL, t.id);
    END IF;
    FOR product IN
      SELECT l.product_id FROM public.payment_line_items l
      WHERE l.transaction_id = t.id AND l.item_type = 'order_bump' AND l.product_id IS NOT NULL
        AND l.product_id IS DISTINCT FROM t.product_id ORDER BY l.product_id
    LOOP
      PERFORM public.grant_product_and_bundle_components(t.user_id, product, (
        SELECT l.access_duration_override FROM public.payment_line_items l
        WHERE l.transaction_id = t.id AND l.product_id = product AND l.item_type = 'order_bump' LIMIT 1), t.id);
    END LOOP;
    -- The grants above recreate removed access rows; the order keeps its saved term and the end is recomputed
    -- from what stands (this order again among them), for every product the order holds a term for.
    FOR product IN SELECT p FROM unnest(coalesce(product_set, '{}')) p
      UNION SELECT split_part(k, ':', 2)::uuid FROM jsonb_object_keys(t.access_terms) k WHERE split_part(k, ':', 1) = t.user_id::text
      ORDER BY 1
    LOOP
      prior := before -> product::text;
      IF EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = t.user_id AND a.product_id = product) THEN
        PERFORM public.record_order_access_term(t.user_id, product, NULL);
        PERFORM public.recompute_product_access(t.user_id, product);
        IF prior IS NULL AND product = ANY(coalesce(product_set, '{}')) THEN restored_access := restored_access + 1; END IF;
      END IF;
    END LOOP;
  ELSIF t.product_id IS NOT NULL AND t.customer_email IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.guest_purchases g WHERE g.transaction_id = t.id
      OR (t.session_id IS NOT NULL AND g.session_id = t.session_id AND g.product_id = t.product_id)) THEN
      INSERT INTO public.guest_purchases(customer_email, product_id, transaction_amount, session_id, transaction_id, created_at)
        VALUES (t.customer_email, t.product_id, t.amount, t.session_id, t.id, coalesce(t.paid_at, t.created_at));
      guest_restored := true;
    END IF;
    SELECT u.id INTO claimant FROM auth.users u
      WHERE lower(u.email) = lower(t.customer_email) AND u.email_confirmed_at IS NOT NULL ORDER BY u.created_at LIMIT 1;
    IF claimant IS NOT NULL THEN PERFORM public.claim_guest_purchases_for_user(claimant); END IF;
  END IF;
  PERFORM set_config('sellf.paid_order', coalesce(previous_order, ''), true);
  PERFORM set_config('sellf.restoring_order', '', true);
  -- The money stays with the seller: the seat the refund released is taken again, or the order is marked oversold.
  PERFORM public.confirm_event_order(t.id);

  RETURN jsonb_build_object('restored', restored_access > 0 OR restored_licenses > 0 OR guest_restored,
    'access', restored_access, 'licenses', restored_licenses, 'guestPurchase', guest_restored, 'requestsReopened', reopened);
END $$;

-- Seats of disputes lost before this release.
-- Only sessions not started yet, since new disputes release their seats when they close.
UPDATE public.seat_reservations r SET status='released', released_at=now()
  FROM public.payment_transactions t, public.product_sessions s
  WHERE t.id=r.transaction_id AND s.id=r.session_id AND s.starts_at>now() AND t.status='disputed'
    AND r.status IN ('held','confirmed')
    AND EXISTS (SELECT 1 FROM public.payment_disputes d
      WHERE d.transaction_id=t.id AND d.closed AND NOT public.dispute_kept_by_seller(d.status));

-- ===== API keys: order notes and the import audit =====

-- The import audit names the administrator and the key that added the items.
DROP FUNCTION public.import_history_items(uuid, jsonb, boolean, jsonb);
CREATE FUNCTION public.import_history_items(p_batch uuid, p_items jsonb, p_dry_run boolean DEFAULT false, p_rejections jsonb DEFAULT NULL::jsonb, p_actor uuid DEFAULT NULL::uuid, p_api_key_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  batch public.import_batches;
  item jsonb;
  pos bigint;
  results jsonb := '[]';
  by_pos jsonb := '{}';
  counts jsonb;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'items_invalid' USING ERRCODE = '22023';
  END IF;
  IF p_rejections IS NOT NULL AND (jsonb_typeof(p_rejections) <> 'array' OR jsonb_array_length(p_rejections) <> jsonb_array_length(p_items)
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rejections) r WHERE jsonb_typeof(r) NOT IN ('string', 'null'))) THEN
    RAISE EXCEPTION 'items_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT b.* INTO batch FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF batch.id IS NULL THEN RAISE EXCEPTION 'batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF batch.status <> 'open' THEN RAISE EXCEPTION 'batch_not_open' USING ERRCODE = '55000'; END IF;
  PERFORM set_config('sellf.import_batch', p_batch::text, true);
  BEGIN
    -- Customers first, so an order in the same batch is stored with the customer's language; results keep the input order.
    FOR item, pos IN SELECT value, ordinality FROM jsonb_array_elements(p_items) WITH ORDINALITY
        ORDER BY (value->>'kind') IS DISTINCT FROM 'customer', ordinality LOOP
      by_pos := by_pos || jsonb_build_object(pos::text, public.import_history_item(batch, item, p_rejections->>(pos::integer - 1)));
    END LOOP;
    results := (SELECT jsonb_agg(by_pos->(n::text) ORDER BY n) FROM generate_series(1, jsonb_array_length(p_items)) n);
    IF p_dry_run THEN RAISE EXCEPTION 'dry run' USING ERRCODE = 'SFDRY'; END IF;
  EXCEPTION WHEN SQLSTATE 'SFDRY' THEN
    -- Nothing created in a dry run exists, so it has no id or number.
    results := (SELECT jsonb_agg(CASE WHEN r->>'outcome' = 'created' THEN r || '{"target_id":null}'::jsonb
        || CASE WHEN r ? 'order_number' THEN '{"order_number":null}'::jsonb ELSE '{}'::jsonb END ELSE r END ORDER BY n)
      FROM jsonb_array_elements(results) WITH ORDINALITY AS x(r, n));
  END;
  PERFORM set_config('sellf.import_batch', '', true);
  SELECT jsonb_build_object('created', count(*) FILTER (WHERE r->>'outcome' = 'created'),
    'unchanged', count(*) FILTER (WHERE r->>'outcome' = 'unchanged'), 'conflict', count(*) FILTER (WHERE r->>'outcome' = 'conflict'),
    'invalid', count(*) FILTER (WHERE r->>'outcome' = 'invalid'))
  INTO counts FROM jsonb_array_elements(results) r;
  IF NOT p_dry_run THEN
    INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
    VALUES ('import_batches', 'UPDATE', coalesce(p_actor, batch.created_by), coalesce(p_actor, batch.created_by),
      jsonb_build_object('action', 'import_batch_items', 'batch_id', batch.id, 'counts', counts, 'api_key_id', p_api_key_id));
  END IF;
  RETURN jsonb_build_object('batch_id', batch.id, 'dry_run', p_dry_run, 'results', results, 'counts', counts);
END $$;

REVOKE EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean, jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean, jsonb, uuid, uuid) TO service_role;

-- Order notes: merged under the row lock, with the audit entry in the same transaction. At most 32 KB,
-- an order already larger takes a change that does not grow it. The caller refuses the shop's own keys.
CREATE FUNCTION public.merge_order_metadata(p_transaction_id uuid, p_patch jsonb, p_actor uuid, p_api_key_id uuid DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  old jsonb;
  merged jsonb;
  stamp timestamp with time zone;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_actor IS NULL OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'metadata_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(t.metadata, '{}'::jsonb) INTO old FROM public.payment_transactions t WHERE t.id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  merged := old || p_patch;
  IF octet_length(merged::text) > greatest(32768, octet_length(old::text)) THEN
    RAISE EXCEPTION 'metadata_too_large' USING ERRCODE = '22023';
  END IF;
  UPDATE public.payment_transactions SET metadata = merged, updated_at = now() WHERE id = p_transaction_id RETURNING updated_at INTO stamp;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('payment_transactions', 'UPDATE', p_actor, p_actor, jsonb_build_object('action', 'order_notes', 'payment_id', p_transaction_id,
    'api_key_id', p_api_key_id, 'keys', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p_patch) k)));
  RETURN jsonb_build_object('id', p_transaction_id, 'metadata', merged, 'updated_at', stamp);
END $$;

REVOKE EXECUTE ON FUNCTION public.merge_order_metadata(uuid, jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.merge_order_metadata(uuid, jsonb, uuid, uuid) TO service_role;

-- An operation on a transfer order run with an API key names the key in the audit log.
DROP FUNCTION public.admin_bank_transfer_order(uuid,text,numeric,timestamptz,text,uuid,boolean,boolean);
CREATE FUNCTION public.admin_bank_transfer_order(p_id uuid,p_action text,p_amount numeric DEFAULT NULL,p_paid_at timestamptz DEFAULT NULL,
  p_reason text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_accept_cancelled boolean DEFAULT false,p_accept_oversold boolean DEFAULT false,p_api_key_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; tx public.payment_transactions%ROWTYPE; invoice_status text; reopen boolean:=false; seats jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.admin_users WHERE user_id=p_actor) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
  SELECT * INTO tx FROM public.payment_transactions WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR tx.payment_provider<>'bank_transfer' THEN RETURN jsonb_build_object('success',false,'error','not_found'); END IF;
  SELECT status INTO invoice_status FROM public.invoices WHERE transaction_id=p_id;
  IF p_action='mark-paid' THEN
    -- The order's state decides first; a refused amount is named on its own.
    IF tx.status NOT IN ('awaiting_payment','completed','cancelled') THEN
      RETURN jsonb_build_object('success',false,'error','order_not_awaiting_payment');
    END IF;
    IF p_paid_at IS NULL THEN RAISE EXCEPTION 'Invalid payment date' USING ERRCODE='22023'; END IF;
    IF p_paid_at>now() THEN RETURN jsonb_build_object('success',false,'error','paid_at_future'); END IF;
    IF p_paid_at<(date_trunc('day',tx.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') THEN
      RETURN jsonb_build_object('success',false,'error','paid_at_before_order');
    END IF;
    IF tx.status<>'cancelled' AND p_amount IS DISTINCT FROM tx.amount THEN
      RETURN jsonb_build_object('success',false,'error','amount_mismatch');
    END IF;
    IF tx.status='cancelled' THEN
      IF NOT coalesce(p_accept_cancelled,false) THEN RETURN jsonb_build_object('success',false,'error','order_cancelled'); END IF;
      IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Acceptance reason required' USING ERRCODE='22023'; END IF;
      IF invoice_status='corrected' THEN RETURN jsonb_build_object('success',false,'error','invoice_corrected'); END IF;
      IF p_amount IS DISTINCT FROM tx.amount THEN RETURN jsonb_build_object('success',false,'error','amount_mismatch'); END IF;
      -- Same session lock as confirm_event_order, so the checked seats cannot change before completion takes them.
      PERFORM pg_advisory_xact_lock(hashtextextended(li.session_id::text,0))
        FROM public.payment_line_items li WHERE li.transaction_id=tx.id AND li.session_id IS NOT NULL ORDER BY li.session_id;
      seats:=public.event_order_seats(tx.id,now());
      IF coalesce((seats->>'oversold')::boolean,false) AND NOT coalesce(p_accept_oversold,false) THEN
        RETURN jsonb_build_object('success',false,'error','oversold_confirmation_required','seats',seats);
      END IF;
      PERFORM public._reopen_cancelled_transfer(tx.id);
      reopen:=true;
    END IF;
    result:=public.complete_offline_order(p_id,p_amount);
    IF (result->>'success')::boolean THEN
      result:=result||jsonb_build_object('expire_sessions',public._supersede_order_payment_attempts(p_id));
    END IF;
    IF (result->>'success')::boolean AND tx.status<>'completed' THEN
      UPDATE public.payment_transactions SET paid_at=p_paid_at,reopened_at=CASE WHEN reopen THEN now() ELSE reopened_at END WHERE id=p_id;
    END IF;
    IF reopen AND (result->>'success')::boolean THEN
      INSERT INTO public.audit_log(table_name,operation,performed_by,user_id,new_values) VALUES('payment_transactions','UPDATE',p_actor,p_actor,
        jsonb_build_object('action','order.reopened','transaction_id',p_id,'api_key_id',p_api_key_id,'previous_status','cancelled','amount',tx.amount,'reason',p_reason,
          'oversold',coalesce((SELECT (metadata->>'oversold')::boolean FROM public.payment_transactions WHERE id=p_id),false),
          'oversold_confirmed',coalesce((seats->>'oversold')::boolean,false)));
      result:=result||jsonb_build_object('reopened',true,'previous_status','cancelled');
    ELSIF reopen THEN RAISE EXCEPTION 'Late acceptance failed' USING ERRCODE='P0001';
    END IF;
  ELSIF p_action='cancel' THEN
    result:=public.cancel_unpaid_order(p_id,p_reason);
    IF (result->>'success')::boolean AND tx.status='awaiting_payment' THEN
      UPDATE public.payment_transactions SET cancel_reason='admin' WHERE id=p_id;
    END IF;
    result:=result||jsonb_build_object('invoice_correction_required',invoice_status IN ('issued','issuing'));
  ELSIF p_action='invoice-issued' THEN
    result:=public.hold_transfer_for_invoice(p_id,now());
  ELSE RAISE EXCEPTION 'Invalid action' USING ERRCODE='22023'; END IF;
  IF (result->>'success')::boolean AND tx.status='awaiting_payment' THEN
    INSERT INTO public.audit_log(table_name,operation,performed_by,user_id,new_values)
      VALUES('payment_transactions','UPDATE',p_actor,p_actor,jsonb_build_object('action',p_action,'transaction_id',p_id,'api_key_id',p_api_key_id));
  END IF;
  RETURN result;
END $$;
REVOKE EXECUTE ON FUNCTION public.admin_bank_transfer_order(uuid,text,numeric,timestamptz,text,uuid,boolean,boolean,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bank_transfer_order(uuid,text,numeric,timestamptz,text,uuid,boolean,boolean,uuid) TO service_role;

-- The tracking log keeps 90 days.
CREATE FUNCTION public.purge_tracking_logs() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM public.tracking_logs WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END $$;

REVOKE EXECUTE ON FUNCTION public.purge_tracking_logs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_tracking_logs() TO service_role;

SELECT cron.schedule('tracking-logs-retention', '41 3 * * *', $$SELECT public.purge_tracking_logs()$$);

-- Forms and mailboxes.
-- The lead mail shows the consent its link confirms.
CREATE OR REPLACE FUNCTION private.event_mail_keys() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT ARRAY['event_date','event_online_url','transfer_text','transfer','purchase_product','purchase_product_subject',
    'purchase_addons','purchase_amount','cancel_reason_text','license_expires_at','license_expires_text','access_on_placement',
    'mail_kind','pay_url','release_text','participants_url','license_keys','license_key','payment_received','lead_consent','license_replaced']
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
    OR length(p_data->>'release_text')>500 OR length(p_data->>'lead_consent')>500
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
    THEN RAISE EXCEPTION 'Invalid mail data' USING ERRCODE='22023'; END IF;
  DELETE FROM private.event_mail_context WHERE created_at < now() - interval '10 minutes';
  INSERT INTO private.event_mail_context(email, data) VALUES (lower(p_email), (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}')
    FROM jsonb_each(jsonb_strip_nulls(p_data)) e WHERE e.key = ANY (private.event_mail_keys())))
  ON CONFLICT (email) DO UPDATE SET id = gen_random_uuid(), data = EXCLUDED.data, created_at = now() RETURNING id INTO mail_id;
  UPDATE auth.users SET raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || jsonb_build_object('locale', coalesce(p_data->>'locale', 'en'))
    WHERE lower(email) = lower(p_email);
  RETURN mail_id;
END $_$;

-- A new free-product request is always recorded.
CREATE OR REPLACE FUNCTION public.prepare_free_grant(p_email text, p_product_id uuid, p_values jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result uuid;
BEGIN
 IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.products WHERE id=p_product_id AND is_active) THEN RAISE EXCEPTION 'Product unavailable'; END IF;
 -- Requests of one address are written one at a time, so the limit holds under concurrent calls.
 PERFORM pg_advisory_xact_lock(hashtextextended('free_grant:'||lower(trim(p_email)), 0));
 DELETE FROM public.free_grant_contexts WHERE email=lower(trim(p_email)) AND expires_at<now();
 -- At most twenty products wait: beside the one asked for now, the nineteen asked for most recently stay.
 DELETE FROM public.free_grant_contexts WHERE email=lower(trim(p_email)) AND claimed_at IS NULL AND product_id IN (
   SELECT product_id FROM public.free_grant_contexts WHERE email=lower(trim(p_email)) AND claimed_at IS NULL AND product_id<>p_product_id
   GROUP BY product_id ORDER BY max(created_at) DESC, product_id OFFSET 19);
 INSERT INTO public.free_grant_contexts(email,product_id,custom_field_values) VALUES(lower(trim(p_email)),p_product_id,p_values) RETURNING id INTO result;
 RETURN result;
END $$;

-- =============================================================================
-- Video and tutorial progress: bounded rows
-- =============================================================================

-- 600 saves a minute per user (a player saving every second in five tabs uses half) and at most
-- 1000 different videos per user and product.
CREATE OR REPLACE FUNCTION public.update_video_progress(product_id_param uuid, video_id_param text, position_param integer, duration_param integer DEFAULT NULL::integer, completed_param boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  current_user_id UUID := auth.uid();
  progress_record RECORD;
BEGIN
  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT public.check_rate_limit('update_video_progress', 600, 60) THEN
    RAISE EXCEPTION 'Rate limit exceeded';
  END IF;

  IF video_id_param IS NULL OR length(video_id_param) = 0 OR length(video_id_param) > 200 THEN
    RAISE EXCEPTION 'Invalid video id';
  END IF;

  IF NOT (select public.is_admin()) AND NOT EXISTS (
    SELECT 1 FROM public.user_product_access upa
    WHERE upa.user_id = current_user_id
      AND upa.product_id = product_id_param
      AND (upa.access_expires_at IS NULL OR upa.access_expires_at > NOW())
  ) THEN
    RAISE EXCEPTION 'No access to this product';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.video_progress vp
    WHERE vp.user_id = current_user_id AND vp.product_id = product_id_param AND vp.video_id = video_id_param
  ) AND (
    SELECT count(*) FROM public.video_progress vp
    WHERE vp.user_id = current_user_id AND vp.product_id = product_id_param
  ) >= 1000 THEN
    RAISE EXCEPTION 'Too many videos for this product';
  END IF;

  INSERT INTO public.video_progress (
    user_id, product_id, video_id, last_position_seconds,
    max_position_seconds, video_duration_seconds, is_completed
  ) VALUES (
    current_user_id, product_id_param, video_id_param, position_param,
    position_param, duration_param, completed_param
  )
  ON CONFLICT (user_id, product_id, video_id) DO UPDATE SET
    last_position_seconds = position_param,
    max_position_seconds = GREATEST(video_progress.max_position_seconds, position_param),
    video_duration_seconds = COALESCE(duration_param, video_progress.video_duration_seconds),
    is_completed = video_progress.is_completed OR completed_param,
    view_count = video_progress.view_count + CASE WHEN position_param = 0 THEN 1 ELSE 0 END,
    updated_at = NOW()
  RETURNING * INTO progress_record;

  RETURN jsonb_build_object(
    'success', true,
    'id', progress_record.id,
    'last_position', progress_record.last_position_seconds,
    'is_completed', progress_record.is_completed
  );
END;
$$;

-- Tutorial progress is written by the server action, which knows the tutorial ids.
REVOKE INSERT ON public.tutorial_progress FROM authenticated;
DROP POLICY IF EXISTS "Users record own tutorial progress" ON public.tutorial_progress;

-- Replacing a working template key takes templates:activate.
CREATE OR REPLACE FUNCTION public.save_template_credential(template_id text, encrypted_key text, encryption_iv text, encryption_tag text, actor_user_id uuid DEFAULT NULL::uuid, actor_method text DEFAULT NULL::text, actor_api_key_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE owner_id uuid; key_record public.api_keys%ROWTYPE; may_replace boolean := true;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RETURN jsonb_build_object('success',false,'code','FORBIDDEN'); END IF;
  SELECT id INTO owner_id FROM public.admin_users WHERE user_id=actor_user_id FOR SHARE;
  IF owner_id IS NULL OR actor_method IS NULL OR actor_method NOT IN ('session','api_key') OR
    (actor_method='session' AND actor_api_key_id IS NOT NULL) THEN
    RETURN jsonb_build_object('success',false,'code','FORBIDDEN');
  END IF;
  IF actor_method='api_key' THEN
    SELECT * INTO key_record FROM public.api_keys WHERE id=actor_api_key_id FOR SHARE;
    IF NOT FOUND OR key_record.admin_user_id IS DISTINCT FROM owner_id OR key_record.revoked_at IS NOT NULL OR
      (NOT key_record.is_active AND (key_record.rotation_grace_until IS NULL OR key_record.rotation_grace_until<=clock_timestamp())) OR
      (key_record.expires_at IS NOT NULL AND key_record.expires_at<=clock_timestamp()) OR
      NOT (key_record.scopes @> '["templates:write"]'::jsonb) THEN
      RETURN jsonb_build_object('success',false,'code','FORBIDDEN');
    END IF;
    may_replace := key_record.scopes @> '["templates:activate"]'::jsonb;
  END IF;
  IF template_id IS NULL OR template_id NOT IN ('storefront-a','storefront-b','storefront-c') OR
    encrypted_key IS NULL OR encryption_iv IS NULL OR encryption_tag IS NULL THEN
    RETURN jsonb_build_object('success',false,'code','INVALID');
  END IF;
  INSERT INTO public.template_credentials AS stored(template_id,encrypted_key,encryption_iv,encryption_tag,state,verified_at)
    VALUES(template_id,encrypted_key,encryption_iv,encryption_tag,'unknown',NULL)
    ON CONFLICT ON CONSTRAINT template_credentials_pkey DO UPDATE SET encrypted_key=EXCLUDED.encrypted_key,
      encryption_iv=EXCLUDED.encryption_iv,encryption_tag=EXCLUDED.encryption_tag,state='unknown',verified_at=NULL,updated_at=clock_timestamp()
    -- A working key feeds the public shop: the row is locked here, so its state cannot change underneath.
    WHERE stored.state IS DISTINCT FROM 'valid' OR may_replace;
  IF NOT FOUND THEN RETURN jsonb_build_object('success',false,'code','ACTIVATE_REQUIRED'); END IF;
  INSERT INTO public.audit_log(table_name,operation,user_id,performed_by,new_values)
    VALUES('template_credentials','UPDATE',actor_user_id,actor_user_id,jsonb_build_object(
      'templateId',template_id,'state','unknown','scope','templates:write','actor_method',actor_method,'actor_api_key_id',actor_api_key_id));
  RETURN jsonb_build_object('success',true,'status',jsonb_build_object('templateId',template_id,'state','unknown','verifiedAt',NULL));
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success',false,'code','UNAVAILABLE');
END;
$$;

-- Removing access with its license also takes the license of a free claim.
CREATE OR REPLACE FUNCTION public.mutate_access(p_action text, p_user_id uuid, p_product_id uuid DEFAULT NULL::uuid, p_access_id uuid DEFAULT NULL::uuid, p_values jsonb DEFAULT '{}'::jsonb, p_actor jsonb DEFAULT '{}'::jsonb) RETURNS SETOF public.user_product_access
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE previous text := current_setting('sellf.grant_source', true); a public.user_product_access; old public.issued_licenses;
  renewal jsonb := CASE WHEN p_action = 'update' THEN p_values->'grant_license' END;
  bundled uuid[];
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF renewal IS NOT NULL AND jsonb_typeof(renewal) <> 'object' THEN RAISE EXCEPTION 'Invalid access license' USING ERRCODE='22023'; END IF;
  PERFORM set_config('sellf.grant_source', 'manual', true);
  IF p_action = 'revoke' THEN
    FOR a IN SELECT * FROM public.user_product_access WHERE user_id = p_user_id
      AND (id = p_access_id OR (p_access_id IS NULL AND product_id = p_product_id)) FOR UPDATE LOOP
      IF coalesce((p_values->>'revoke_license')::boolean, false) THEN
        -- A free claim issues under its own order id, without a link to the access row.
        PERFORM public.revoke_order_licenses(a.product_id, ARRAY['access_' || a.id::text, 'free_' || a.user_id::text || '_' || a.product_id::text]
          || ARRAY(SELECT l.order_id FROM public.issued_licenses l WHERE l.access_grant_id = a.id AND l.revoked_at IS NULL), 'manual');
      END IF;
    END LOOP;
  END IF;
  -- Read before the change: revoking the bundle access removes its links.
  IF p_action = 'revoke' OR (p_action = 'update' AND p_values ? 'access_expires_at') THEN
    SELECT array_agg(DISTINCT m.component_access_id) INTO bundled
      FROM public.bundle_manual_components m JOIN public.user_product_access b ON b.id = m.bundle_access_id
      WHERE b.user_id = p_user_id AND (b.id = p_access_id OR (p_access_id IS NULL AND b.product_id = p_product_id));
  END IF;
  FOR a IN SELECT * FROM public.mutate_access_impl(p_action, p_user_id, p_product_id, p_access_id, p_values - 'grant_license', p_actor) LOOP
    IF p_action = 'grant' AND coalesce((p_values->>'issue_license')::boolean, false) THEN
      UPDATE public.user_product_access SET license_requested = true WHERE id = a.id RETURNING * INTO a;
    END IF;
    IF p_action = 'grant' THEN PERFORM public.grant_bundle_components(p_user_id, a.product_id, p_bundle_access_id => a.id); END IF;
    IF renewal IS NOT NULL THEN
      SELECT * INTO old FROM public.issued_licenses l
        WHERE l.id = (renewal->>'id')::uuid AND l.access_grant_id = a.id AND l.revoked_at IS NULL
          AND l.license_key = renewal->>'previous_key' FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Access license changed meanwhile' USING ERRCODE='PT409'; END IF;
      IF renewal ? 'order_id' THEN
        PERFORM public.revoke_issued_licenses(ARRAY[old.id], NULL, 'manual');
        -- bind_access_license accepts only this grant's own numbered order identity.
        INSERT INTO public.issued_licenses(seller_id, original_seller_id, product_id, email, user_id, order_id, access_grant_id,
            customer_locale, kid, license_key, expires_at, issuance_source, license_domain)
          VALUES(old.seller_id, old.original_seller_id, old.product_id, old.email, old.user_id, renewal->>'order_id', a.id,
            old.customer_locale, renewal->>'kid', renewal->>'license_key', (renewal->>'expires_at')::timestamptz, old.issuance_source, old.license_domain);
      ELSE
        -- license.updated: emitted by capture_license_expiry_updated for the new expires_at.
        UPDATE public.issued_licenses l SET license_key = renewal->>'license_key', kid = renewal->>'kid',
            expires_at = (renewal->>'expires_at')::timestamptz
          WHERE l.id = old.id;
      END IF;
    END IF;
    RETURN NEXT a;
  END LOOP;
  IF bundled IS NOT NULL THEN PERFORM public.sync_manual_bundle_components(p_user_id, bundled, p_action, p_actor); END IF;
  PERFORM set_config('sellf.grant_source', coalesce(previous, ''), true);
END $$;

-- An ended subscription stays listed after its product is deleted.
CREATE OR REPLACE FUNCTION public.seller_revoked_orders(seller uuid, hash_prefix text) RETURNS TABLE(order_hash text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  SELECT h.order_hash FROM public.issued_licenses l
  CROSS JOIN LATERAL (
    SELECT encode(extensions.digest(convert_to(l.order_id,'UTF8'),'sha256'),'hex') AS order_hash
  ) h WHERE l.original_seller_id=seller
    AND (l.revoked_at IS NOT NULL OR (l.expires_at<=now() AND EXISTS(
      SELECT 1 FROM public.payment_transactions t JOIN public.subscriptions s ON s.id=t.subscription_id
      WHERE t.product_id IS NOT DISTINCT FROM l.product_id AND t.stripe_invoice_id=l.order_id AND s.status='canceled')))
    AND hash_prefix ~ '^[0-9a-f]{1,64}$' AND h.order_hash LIKE hash_prefix||'%';
$_$;

-- ===========================================================================
-- Database defaults: closed until granted.
-- ===========================================================================
-- A new function has no EXECUTE for PUBLIC. A per-schema revoke cannot remove the built-in default, so this
-- one is global. Every later function needs a GRANT for the roles that call it, also from a CHECK or a trigger.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- coupons_set_price_whole and the whole-amount triggers run as the writing role.
GRANT EXECUTE ON FUNCTION public.currency_minor_factor(text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.currency_minor_factor(text) FROM PUBLIC;
-- A trigger function needs no EXECUTE to fire.
REVOKE EXECUTE ON FUNCTION public.purchase_attribution_immutable() FROM PUBLIC;

-- ===========================================================================
-- Unused privileges.
-- ===========================================================================
-- The cached administrator check outlived its request on a pooled connection and has no caller.
DROP FUNCTION public.is_admin_cached();

REVOKE UPDATE ON SEQUENCE public.affiliate_creator_terms_id_seq FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE UPDATE ON SEQUENCES FROM anon;

-- A switched-off variant group is for administrators only (their own policies stay).
ALTER POLICY "Public read access for variant_groups" ON public.variant_groups USING (is_active);
ALTER POLICY "Public read access for product_variant_groups" ON public.product_variant_groups
  USING (EXISTS (SELECT 1 FROM public.variant_groups g WHERE g.id = group_id AND g.is_active)
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id));

-- ===========================================================================
-- Ownership repair.
-- ===========================================================================
-- Product owners.
-- An earlier backfill took the seller from account metadata, which the account itself writes. Only that case
-- is repaired: not an administrator, self-declared, and without a license key (a former administrator keeps
-- the products its issued licenses are signed for).
WITH first_admin AS (
  SELECT user_id FROM public.admin_users ORDER BY created_at, user_id LIMIT 1
), planted AS (
  SELECT u.id FROM auth.users u
  WHERE lower(u.raw_user_meta_data->>'is_admin') IN ('true', 't', 'yes', 'y', 'on', '1')
    AND NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.seller_license_keys k WHERE u.id IN (k.seller_id, k.original_seller_id))
    AND EXISTS (SELECT 1 FROM public.products p WHERE p.seller_id = u.id)
    AND EXISTS (SELECT 1 FROM first_admin)
), moved AS (
  UPDATE public.products p SET seller_id = f.user_id FROM first_admin f, planted x WHERE p.seller_id = x.id
)
DELETE FROM public.seller_embed_settings s USING planted x WHERE s.seller_id = x.id;
-- End of product owners.

-- Subscriptions: who scheduled the end, and how long an unpaid renewal keeps access.
ALTER TABLE public.products ADD COLUMN payment_grace_days integer NOT NULL DEFAULT 14
  CONSTRAINT products_payment_grace_days_check CHECK (payment_grace_days BETWEEN 0 AND 90);
COMMENT ON COLUMN public.products.payment_grace_days IS
  'Days of access after the last paid period while a renewal stays unpaid; 0 ends it when the payment fails.';
ALTER TABLE public.subscriptions ADD COLUMN cancel_scheduled_by_buyer boolean NOT NULL DEFAULT false,
  ADD COLUMN unpaid_access_expires_at timestamptz;
-- Ends already scheduled keep the buyer's Resume button.
UPDATE public.subscriptions SET cancel_scheduled_by_buyer = true
  WHERE cancel_at_period_end AND status NOT IN ('canceled', 'incomplete_expired');

-- A renewing subscription has no scheduled end; a paid one has no unpaid deadline.
CREATE FUNCTION public.settle_subscription_state() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE previous text := current_setting('sellf.access_recompute', true);
BEGIN
  IF NOT NEW.cancel_at_period_end THEN NEW.cancel_scheduled_by_buyer := false; END IF;
  IF NEW.status IN ('active', 'trialing') AND OLD.unpaid_access_expires_at IS NOT NULL THEN
    NEW.unpaid_access_expires_at := NULL;
    IF NOT public.subscription_access_blocked(NEW.id) THEN
      PERFORM set_config('sellf.access_recompute', 'on', true);
      UPDATE public.user_product_access a SET expiry_notified_at = NULL,
          access_expires_at = CASE WHEN a.independent_access->>'kind' = 'set' THEN (a.independent_access->>'expiresAt')::timestamptz END
        WHERE a.subscription_id = NEW.id AND a.access_expires_at IS NOT NULL;
      PERFORM set_config('sellf.access_recompute', coalesce(previous, ''), true);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER settle_subscription_state BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.settle_subscription_state();

-- p_paid_until is the end of the last paid period; the product's current setting counts from it.
CREATE FUNCTION public.apply_subscription_payment_grace(p_subscription_id uuid, p_paid_until timestamptz) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE s record; successor uuid;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  UPDATE public.subscriptions x SET unpaid_access_expires_at = p_paid_until + make_interval(days => p.payment_grace_days)
    FROM public.products p WHERE p.id = x.product_id AND x.id = p_subscription_id AND x.status IN ('past_due', 'paused')
    RETURNING x.user_id, x.product_id INTO s;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.user_product_access
    WHERE user_id = s.user_id AND product_id = s.product_id AND subscription_id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT o.id INTO successor FROM public.subscriptions o
    WHERE o.user_id = s.user_id AND o.product_id = s.product_id AND o.id <> p_subscription_id
      AND public.subscription_can_open_access(o.id)
    ORDER BY o.current_period_end DESC NULLS LAST, o.id LIMIT 1;
  IF successor IS NOT NULL THEN
    UPDATE public.user_product_access SET subscription_id = successor, access_expires_at = NULL, expiry_notified_at = NULL
      WHERE user_id = s.user_id AND product_id = s.product_id;
  ELSE
    PERFORM public.recompute_product_access(s.user_id, s.product_id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.settle_subscription_state(), public.apply_subscription_payment_grace(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_subscription_payment_grace(uuid, timestamptz) TO service_role;

-- A guest purchase is claimed once: deleting the account does not make it claimable again.
CREATE OR REPLACE FUNCTION public._claim_guest_purchases_before_disputes(p_user_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '30s'
    AS $$
DECLARE email text; claim record; bump record; result jsonb; claimed integer:=0;
BEGIN
  IF NOT public.check_rate_limit('claim_guest_purchases_for_user',10,3600) THEN
    RETURN json_build_object('success',false,'error','Rate limit exceeded. Please wait before trying again.'); END IF;
  SELECT u.email INTO email FROM auth.users u WHERE u.id=p_user_id AND email_confirmed_at IS NOT NULL;
  IF email IS NULL OR NOT public.validate_email_format(email) THEN RETURN json_build_object('success',false,'error','User not found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(email));
  FOR claim IN SELECT gp.id, gp.product_id, gp.session_id, pt.id as transaction_id,pt.product_id main_product_id
    FROM public.guest_purchases gp LEFT JOIN public.payment_transactions pt ON pt.id=gp.transaction_id
      OR (gp.transaction_id IS NULL AND pt.session_id=gp.session_id)
    WHERE gp.customer_email=email AND gp.claimed_by_user_id IS NULL AND gp.claimed_at IS NULL
      AND (pt.id IS NULL OR (pt.status NOT IN ('refunded','disputed','cancelled')
        AND (pt.amount=0 OR coalesce(pt.refunded_amount,0)<pt.amount))) ORDER BY gp.transaction_id, (gp.product_id = pt.product_id) DESC, gp.id FOR UPDATE OF gp SKIP LOCKED LOOP
    BEGIN
      PERFORM set_config('sellf.transfer_order',coalesce(claim.transaction_id::text,''),true);
      UPDATE public.guest_purchases SET claimed_by_user_id=p_user_id,claimed_at=now() WHERE id=claim.id;
      result:=public.grant_product_and_bundle_components(p_user_id,claim.product_id,NULL,claim.transaction_id);
      IF (result->>'success')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access grant failed'; END IF;
      claimed:=claimed+1;
      UPDATE public.payment_transactions SET user_id=p_user_id,updated_at=now()
        WHERE id=claim.transaction_id AND user_id IS NULL AND lower(customer_email)=lower(email);
      IF claim.product_id=claim.main_product_id THEN
        FOR bump IN SELECT product_id,access_duration_override FROM public.payment_line_items
          WHERE transaction_id=claim.transaction_id AND item_type='order_bump' LOOP
          PERFORM public.grant_product_and_bundle_components(p_user_id,bump.product_id,bump.access_duration_override,claim.transaction_id);
          claimed:=claimed+1;
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_admin_action('guest_claim_grant_failure','guest_purchases',claim.id::text,
        jsonb_build_object('user_id',p_user_id,'product_id',claim.product_id,'transaction_id',claim.transaction_id));
    END;
    PERFORM set_config('sellf.transfer_order','',true);
  END LOOP;
  RETURN json_build_object('success',true,'claimed_count',claimed,'user_email',email);
END $$;

-- ===== Unpaid bank-transfer orders =====
-- Records the order's coupon use when it is not recorded: the order price was promised, so no limit applies.
CREATE FUNCTION public._restore_coupon_redemption(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id=p_id;
  IF tx.coupon_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.coupon_redemptions WHERE transaction_id=tx.id) THEN
    INSERT INTO public.coupon_redemptions(coupon_id,user_id,customer_email,transaction_id,discount_amount)
      VALUES(tx.coupon_id,tx.user_id,tx.customer_email,tx.id,public._order_coupon_discount(tx.id));
    UPDATE public.coupons SET current_usage_count=coalesce(current_usage_count,0)+1 WHERE id=tx.coupon_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public._restore_coupon_redemption(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public._restore_coupon_redemption(uuid) TO service_role;

-- After the payment term the coupon use goes back to the pool; the order stays open at its amount.
CREATE FUNCTION public.release_overdue_transfer_coupons(p_now timestamptz) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx record; returned integer:=0;
BEGIN
  IF p_now IS NULL THEN RAISE EXCEPTION 'Time required' USING ERRCODE='22023'; END IF;
  FOR tx IN SELECT t.id,t.coupon_id FROM public.payment_transactions t
    WHERE t.payment_provider='bank_transfer' AND t.status='awaiting_payment' AND t.payment_due_at<=p_now
      AND EXISTS(SELECT 1 FROM public.coupon_redemptions r WHERE r.transaction_id=t.id)
    ORDER BY t.id FOR UPDATE OF t SKIP LOCKED LOOP
    DELETE FROM public.coupon_redemptions WHERE transaction_id=tx.id;
    CONTINUE WHEN NOT FOUND;
    UPDATE public.coupons SET current_usage_count=greatest(0,current_usage_count-1) WHERE id=tx.coupon_id;
    INSERT INTO public.audit_log(table_name,operation,new_values) VALUES('payment_transactions','UPDATE',
      jsonb_build_object('action','order.coupon_returned','transaction_id',tx.id,'coupon_id',tx.coupon_id));
    returned:=returned+1;
  END LOOP;
  RETURN returned;
END $$;
REVOKE ALL ON FUNCTION public.release_overdue_transfer_coupons(timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_overdue_transfer_coupons(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public._reopen_cancelled_transfer(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM public._restore_coupon_redemption(p_id);
  UPDATE public.payment_transactions SET status='awaiting_payment',cancel_reason=NULL,access_terms='{}'::jsonb,
    metadata=coalesce(metadata,'{}')||'{"access_on_placement":false}'::jsonb WHERE id=p_id;
END $$;

CREATE OR REPLACE FUNCTION public.complete_offline_order(p_transaction_id uuid, p_paid_minor numeric) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  buyer uuid;
  existing_buyer uuid;
  result jsonb;
BEGIN
  SELECT * INTO tx FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF tx.id IS NULL OR tx.payment_provider = 'stripe' OR tx.pricing_snapshot_version IS NULL
    OR tx.status NOT IN ('awaiting_payment','completed') OR p_paid_minor IS DISTINCT FROM tx.amount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order details do not match', 'error_kind', 'data');
  END IF;
  IF tx.status = 'completed' THEN
    RETURN jsonb_build_object('success', true, 'transaction_id', tx.id, 'already_had_access', true,
      'pricing_source', 'snapshot', 'message', 'Payment already processed (idempotent)');
  END IF;
  PERFORM public._restore_coupon_redemption(tx.id);
  SELECT id INTO existing_buyer FROM auth.users
    WHERE email = tx.customer_email AND email_confirmed_at IS NOT NULL;
  SELECT id INTO buyer FROM auth.users WHERE id = tx.user_id AND email_confirmed_at IS NOT NULL;
  buyer := coalesce(buyer, existing_buyer);
  UPDATE public.payment_transactions SET status = 'completed', fulfillment_pending = true,
    user_id = buyer, updated_at = now() WHERE id = tx.id;
  result := public._order_grant_and_record(tx.id, buyer, existing_buyer, tx.user_id,
    tx.coupon_id, 'already_redeemed');
  RETURN result || jsonb_build_object('transaction_id', tx.id, 'pricing_source', 'snapshot');
END;
$$;

CREATE OR REPLACE FUNCTION public.invoice_holds_transfer() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  -- A timed seat reservation lasts until the payment term once the invoice is issued.
  UPDATE public.payment_transactions SET invoice_hold_at=now(),release_at=greatest(release_at,payment_due_at),reminder_at=NULL,updated_at=now()
    WHERE id=NEW.transaction_id AND payment_provider='bank_transfer' AND status='awaiting_payment' AND invoice_hold_at IS NULL
      AND release_at IS NOT NULL;
  PERFORM public.hold_transfer_for_invoice(NEW.transaction_id,now());
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.release_unpaid_transfer(p_id uuid, p_now timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions%ROWTYPE; redeemed uuid; sessions jsonb;
BEGIN
  IF p_now IS NULL THEN RAISE EXCEPTION 'Time required' USING ERRCODE='22023'; END IF;
  SELECT * INTO tx FROM public.payment_transactions WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR tx.payment_provider<>'bank_transfer' OR tx.status<>'awaiting_payment' OR tx.release_at IS NULL
    OR tx.release_at>p_now
    OR (p_now<tx.release_at+interval '30 minutes'
      AND EXISTS(SELECT 1 FROM public.order_payment_attempts a WHERE a.transaction_id=tx.id AND a.status IN ('opening','open') AND a.expires_at>p_now))
    OR EXISTS(SELECT 1 FROM public.invoices i WHERE i.transaction_id=tx.id AND i.status='issuing') THEN
    RETURN jsonb_build_object('success',true,'released',false);
  END IF;
  FOR redeemed IN DELETE FROM public.coupon_redemptions WHERE transaction_id=tx.id RETURNING coupon_id LOOP
    UPDATE public.coupons SET current_usage_count=greatest(0,current_usage_count-1) WHERE id=redeemed;
  END LOOP;
  PERFORM set_config('sellf.event_context',jsonb_build_object('actor',jsonb_build_object('type','system','id',NULL),'reason','payment_window_expired')::text,true);
  UPDATE public.payment_transactions SET status='cancelled',cancel_reason='payment_window_expired',updated_at=now() WHERE id=tx.id;
  PERFORM set_config('sellf.event_context','',true);
  sessions:=public._supersede_order_payment_attempts(tx.id);
  INSERT INTO public.audit_log(table_name,operation,new_values) VALUES('payment_transactions','UPDATE',
    jsonb_build_object('action','order.released','transaction_id',tx.id,'release_at',tx.release_at,'coupon_id',tx.coupon_id,'expire_sessions',sessions));
  RETURN jsonb_build_object('success',true,'released',true,'transaction_id',tx.id,'expire_sessions',sessions,
    'invoice_correction_required',EXISTS(SELECT 1 FROM public.invoices i WHERE i.transaction_id=tx.id AND i.status='issued'));
END $$;

CREATE OR REPLACE FUNCTION public.bank_transfer_order(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE cfg public.bank_transfer_config%ROWTYPE; result jsonb; txid uuid; buyer_type text;
  email text:=lower(btrim(p_order->>'customer_email')); profile jsonb; transfer jsonb; person record;
  is_event boolean; net text:=coalesce(p_order->'metadata'->>'event_ip',''); member uuid; open record; starts timestamptz; remind timestamptz; release timestamptz; due timestamptz;
BEGIN
  SELECT * INTO STRICT cfg FROM public.bank_transfer_config WHERE id;
  SELECT checkout_profile,event_mode INTO profile,is_event FROM public.products WHERE id=(p_order->>'product_id')::uuid AND is_active
    AND product_type='one_time' AND NOT is_bundle AND NOT allow_custom_price FOR SHARE;
  buyer_type:=p_order->'order_details'->'buyer'->>'type';
  IF NOT cfg.bank_transfer_enabled OR profile IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(profile->'modules') m
    WHERE m->>'id'='buyer' AND m->'bank_transfer_for' ? buyer_type AND m->'types' ? buyer_type)
    OR NOT public.validate_email_format(email) OR (p_order->'terms_required' IS DISTINCT FROM 'false'::jsonb
      AND (p_order->'order_details'->'buyer'->>'terms_accepted') IS DISTINCT FROM 'true') THEN
    RAISE EXCEPTION 'Transfer unavailable' USING ERRCODE='22023';
  END IF;
  IF coalesce(is_event,false) AND cfg.reservation_enabled THEN
    remind:=now()+make_interval(hours=>cfg.reservation_reminder_hours);
    release:=now()+make_interval(hours=>cfg.reservation_release_hours);
    SELECT s.starts_at INTO starts FROM jsonb_array_elements(p_lines) l
      JOIN public.product_sessions s ON s.id=(l->>'session_id')::uuid WHERE l->>'item_type'='main_product';
    -- A transfer cannot hold a seat past the start of the session; the buyer pays online instead.
    IF starts IS NOT NULL AND starts<=release THEN RAISE EXCEPTION 'Transfer unavailable' USING ERRCODE='22023'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(email,1));
  -- Anyone can type an address: a guest is limited per address and network, a confirmed account by its own orders.
  -- An order past its payment term no longer counts.
  SELECT u.id INTO member FROM auth.users u WHERE u.id=(p_order->>'user_id')::uuid AND u.email_confirmed_at IS NOT NULL
    AND lower(u.email)=lower(btrim(p_order->>'customer_email'));
  SELECT count(*) FILTER (WHERE t.user_id=member) AS own,
      count(*) FILTER (WHERE lower(t.customer_email)=email AND coalesce(t.metadata->>'event_ip','')=net) AS near,
      count(*) FILTER (WHERE lower(t.customer_email)=email) AS total INTO open
    FROM public.payment_transactions t WHERE t.payment_provider='bank_transfer' AND t.status='awaiting_payment'
      AND (t.payment_due_at IS NULL OR t.payment_due_at>now()) AND (lower(t.customer_email)=email OR t.user_id=member);
  IF (CASE WHEN member IS NOT NULL THEN open.own>=cfg.bank_transfer_max_unpaid_per_email
      ELSE open.near>=cfg.bank_transfer_max_unpaid_per_email OR open.total>=greatest(3*cfg.bank_transfer_max_unpaid_per_email,10) END) THEN
    RAISE EXCEPTION 'unpaid_limit' USING ERRCODE='P0429';
  END IF;
  p_order:=p_order||jsonb_build_object('payment_provider','bank_transfer','customer_email',email,'session_id',NULL,'stripe_payment_intent_id',NULL,
    'metadata',coalesce(p_order->'metadata','{}')||jsonb_build_object('access_on_placement',cfg.bank_transfer_grant_access_on_placement));
  result:=public.place_order(p_order,p_lines); txid:=(result->>'transaction_id')::uuid;
  transfer:=jsonb_build_object('holder',cfg.bank_account_holder,'account',cfg.bank_account_number,'bank',cfg.bank_name,
    'title',replace(cfg.bank_transfer_title_template,'{order_number}',result->>'order_number'));
  -- The payment term (invoice deadline) stays the seller's due days; the timed reservation is separate.
  due:=now()+make_interval(days=>cfg.bank_transfer_due_days);
  UPDATE public.payment_transactions SET payment_due_at=due,reminder_at=remind,release_at=release,transfer_details=transfer WHERE id=txid;
  IF cfg.bank_transfer_grant_access_on_placement THEN
    INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,transaction_id)
      SELECT email,product_id,0,txid FROM public.payment_line_items WHERE transaction_id=txid ON CONFLICT DO NOTHING;
    INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,transaction_id)
      SELECT DISTINCT lower(btrim(p->>'email')),li.product_id,0,txid
      FROM jsonb_array_elements(coalesce(p_order->'order_details'->'participants'->'people','[]')) p
      CROSS JOIN public.payment_line_items li WHERE li.transaction_id=txid AND li.item_type='order_bump'
      AND public.validate_email_format(lower(btrim(p->>'email'))) ON CONFLICT DO NOTHING;
    FOR person IN SELECT DISTINCT u.id FROM auth.users u JOIN public.guest_purchases gp ON gp.customer_email=lower(u.email)
      WHERE gp.transaction_id=txid AND u.email_confirmed_at IS NOT NULL LOOP
      PERFORM public.claim_guest_purchases_for_user(person.id);
    END LOOP;
  END IF;
  RETURN result||jsonb_build_object('currency',p_order->>'currency','dueAt',due,'reminderAt',remind,'releaseAt',release,'transfer',transfer);
END $$;

-- Access comes after the payment unless the seller turns immediate access on; placed orders keep their promise.
ALTER TABLE public.bank_transfer_config ALTER COLUMN bank_transfer_grant_access_on_placement SET DEFAULT false;
UPDATE public.bank_transfer_config SET bank_transfer_grant_access_on_placement=false WHERE bank_transfer_grant_access_on_placement;
INSERT INTO public.audit_log(table_name,operation,new_values) SELECT 'bank_transfer_config','UPDATE',
  jsonb_build_object('action','bank_transfer.access_after_payment') FROM public.bank_transfer_config WHERE bank_transfer_enabled;

-- ---------------------------------------------------------------------------
-- Webhooks: what the database keeps
-- ---------------------------------------------------------------------------

-- Stored custom headers belong to the address they were given for. A new address keeps only headers
-- written in the same statement (a new ciphertext always differs from the previous one).
CREATE OR REPLACE FUNCTION public.stamp_webhook_url() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.url_changed_at := clock_timestamp();
  ELSIF NEW.url IS DISTINCT FROM OLD.url THEN
    NEW.url_changed_at := clock_timestamp();
    IF NEW.custom_headers_encrypted IS NOT DISTINCT FROM OLD.custom_headers_encrypted THEN
      NEW.custom_headers_encrypted := NULL;
    END IF;
  ELSE NEW.url_changed_at := OLD.url_changed_at;
  END IF;
  RETURN NEW;
END $$;

-- The number of webhook endpoints has a limit, held also under simultaneous inserts.
CREATE FUNCTION public.enforce_webhook_endpoint_quota() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE quota constant int := 50;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('webhook_endpoints_quota'));
  IF (SELECT count(*) FROM public.webhook_endpoints) >= quota THEN
    RAISE EXCEPTION 'Webhook endpoint quota reached' USING ERRCODE = 'PT409', DETAIL = quota::text;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_webhook_endpoint_quota() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_webhook_endpoint_quota() TO service_role;
CREATE TRIGGER enforce_webhook_endpoint_quota BEFORE INSERT ON public.webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION public.enforce_webhook_endpoint_quota();

-- Tables that hold secrets are read and written by the server only.
REVOKE ALL ON public.webhook_endpoints, public.webhook_logs, public.webhook_endpoint_products,
  public.stripe_configurations FROM anon, authenticated;
DROP POLICY "Admins can manage webhook endpoints" ON public.webhook_endpoints;
DROP POLICY "Admins can manage webhook endpoint products" ON public.webhook_endpoint_products;
DROP POLICY "Admins can view webhook logs" ON public.webhook_logs;
DROP POLICY "Admins can update webhook logs" ON public.webhook_logs;
DROP POLICY "Admins full access to stripe_configurations" ON public.stripe_configurations;
CREATE POLICY "Service role full access" ON public.webhook_endpoints FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service role full access" ON public.webhook_endpoint_products FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service role can update webhook logs" ON public.webhook_logs FOR UPDATE TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Service role can view webhook logs" ON public.webhook_logs FOR SELECT TO service_role USING (true);
CREATE POLICY "Service role full access" ON public.stripe_configurations FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ===== Integration settings are server-only =====
REVOKE ALL ON public.integrations_config FROM anon, authenticated;
DROP POLICY "Admins manage config" ON public.integrations_config;
CREATE POLICY "Service role full access" ON public.integrations_config FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ===== Revoking a license signing key =====
ALTER TABLE public.seller_license_keys ADD COLUMN revoked_at timestamptz,
  ADD COLUMN reissue_requested_at timestamptz,
  ADD CONSTRAINT seller_license_keys_revoked_not_active CHECK (revoked_at IS NULL OR NOT is_active),
  ADD CONSTRAINT seller_license_keys_reissue_after_revoke CHECK (reissue_requested_at IS NULL OR revoked_at IS NOT NULL);

CREATE FUNCTION public.revoke_seller_license_key(p_seller_id uuid, p_kid text, p_reissue boolean DEFAULT false) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target public.seller_license_keys%ROWTYPE;
  affected integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('seller_license_keys:' || p_seller_id::text, 0));
  SELECT * INTO target FROM public.seller_license_keys WHERE seller_id = p_seller_id AND kid = p_kid AND revoked_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'code', 'NOT_FOUND'); END IF;
  -- The signing key is replaced first, so the shop is never left without one.
  IF target.is_active THEN RETURN jsonb_build_object('success', false, 'code', 'ACTIVE'); END IF;
  SELECT count(*) INTO affected FROM public.issued_licenses
    WHERE original_seller_id = p_seller_id AND kid = p_kid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now());
  UPDATE public.seller_license_keys SET revoked_at = now(), reissue_requested_at = CASE WHEN p_reissue THEN now() END
    WHERE id = target.id;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('seller_license_keys', 'UPDATE', p_seller_id, p_seller_id,
    jsonb_build_object('action', 'license_key.revoked', 'kid', p_kid, 'licenses', affected, 'reissue', p_reissue));
  RETURN jsonb_build_object('success', true, 'licenses', affected);
END $$;
REVOKE ALL ON FUNCTION public.revoke_seller_license_key(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_seller_license_key(uuid, text, boolean) TO service_role;

-- "Send new licenses" for a key revoked without it.
CREATE FUNCTION public.request_license_reissue(p_seller_id uuid, p_kid text) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.seller_license_keys SET reissue_requested_at = now()
    WHERE seller_id = p_seller_id AND kid = p_kid AND revoked_at IS NOT NULL AND reissue_requested_at IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('seller_license_keys', 'UPDATE', p_seller_id, p_seller_id,
    jsonb_build_object('action', 'license_key.reissue_requested', 'kid', p_kid));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.request_license_reissue(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_license_reissue(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.seller_license_public_keys(seller uuid) RETURNS TABLE(kid text, public_key text, alg text, status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT k.kid, k.public_key, k.alg,
         CASE WHEN k.is_active THEN 'active' ELSE 'retired' END
  FROM public.seller_license_keys k
  WHERE k.original_seller_id = seller AND k.revoked_at IS NULL
  ORDER BY k.is_active DESC, k.created_at DESC, k.kid;
$$;

CREATE OR REPLACE FUNCTION public.replace_seller_license_key(p_seller_id uuid, p_kid text, p_public_key text, p_encrypted_key text, p_encryption_iv text, p_encryption_tag text, p_custody text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF p_seller_id IS NULL OR coalesce(p_kid, '') = '' OR coalesce(p_public_key, '') = ''
     OR coalesce(p_encrypted_key, '') = '' OR coalesce(p_encryption_iv, '') = ''
     OR coalesce(p_encryption_tag, '') = '' THEN
    RAISE EXCEPTION 'replace_seller_license_key: missing key data' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('seller_license_keys:' || p_seller_id::text, 0));

  IF EXISTS (SELECT 1 FROM public.seller_license_keys WHERE seller_id = p_seller_id AND kid = p_kid AND revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'replace_seller_license_key: this key was revoked' USING ERRCODE = 'PT410';
  END IF;

  UPDATE public.seller_license_keys
     SET is_active = false
   WHERE seller_id = p_seller_id
     AND is_active = true
     AND kid <> p_kid;

  INSERT INTO public.seller_license_keys
    (seller_id, original_seller_id, kid, public_key, encrypted_key, encryption_iv, encryption_tag, custody, is_active)
  VALUES
    (p_seller_id, p_seller_id, p_kid, p_public_key, p_encrypted_key, p_encryption_iv, p_encryption_tag, p_custody, true)
  ON CONFLICT (seller_id, kid) DO UPDATE
    SET public_key = EXCLUDED.public_key,
        encrypted_key = EXCLUDED.encrypted_key,
        encryption_iv = EXCLUDED.encryption_iv,
        encryption_tag = EXCLUDED.encryption_tag,
        custody = EXCLUDED.custody,
        is_active = true;

  RETURN p_kid;
END $$;

-- ===== New licenses after a revoked signing key =====
-- The list of licenses to sign again is this query, not a queue: the work goes on after a restart and a license
-- restored later (a won dispute) joins it. A seller without a signing key waits.
CREATE FUNCTION public.licenses_due_reissue(p_limit integer) RETURNS SETOF public.issued_licenses
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT l.* FROM public.issued_licenses l
    JOIN public.seller_license_keys k ON k.original_seller_id = l.original_seller_id AND k.kid = l.kid
  WHERE k.reissue_requested_at IS NOT NULL AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())
    AND EXISTS (SELECT 1 FROM public.seller_license_keys a WHERE a.seller_id = l.original_seller_id AND a.is_active)
  -- Random, so a license that cannot be signed does not hold back the others.
  ORDER BY random() LIMIT p_limit;
$$;
REVOKE ALL ON FUNCTION public.licenses_due_reissue(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.licenses_due_reissue(integer) TO service_role;

-- The tokens a license had before, as hashes: an application holding one gets the current key in exchange.
CREATE TABLE public.license_reissues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id uuid NOT NULL REFERENCES public.issued_licenses(id) ON DELETE CASCADE,
  previous_kid text NOT NULL,
  old_token_sha256 text NOT NULL UNIQUE CHECK (old_token_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set when the mail with the new key is taken over by the mail channel.
  mailed_at timestamptz
);
CREATE INDEX license_reissues_license_idx ON public.license_reissues (license_id);
CREATE INDEX license_reissues_unmailed_idx ON public.license_reissues (created_at) WHERE mailed_at IS NULL;
ALTER TABLE public.license_reissues ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role full access" ON public.license_reissues FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.license_reissues FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.license_reissues TO service_role;

ALTER TABLE public.business_events
  DROP CONSTRAINT business_events_event_type_check,
  ADD CONSTRAINT business_events_event_type_check CHECK (event_type = ANY (ARRAY[
    'access.granted', 'access.updated', 'access.revoked', 'access.expired', 'order.abandoned', 'seats.held',
    'seats.confirmed', 'seats.released', 'license.revoked', 'license.restored', 'invoicing.issued', 'invoicing.failed',
    'invoicing.corrected', 'commission.accrued', 'commission.reversed', 'payout.reserved', 'payout.paid',
    'payout.cancelled', 'refund.requested', 'refund.request_approved', 'refund.request_rejected',
    'refund.request_cancelled', 'product.published', 'product.unpublished', 'product.price_changed',
    'product.sold_out', 'license.issued', 'license.expired', 'order.participants_updated',
    'subscription.renewal_upcoming', 'license.updated', 'product.created', 'product.updated', 'product.deleted',
    'refund.issued', 'import.completed', 'license.reissued']));

-- Saves the newly signed token of one license, only while the license still holds the previous one and is valid.
CREATE FUNCTION public.reissue_license(p_license_id uuid, p_previous_token text, p_license_key text, p_kid text, p_token_sha256 text)
  RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  seller uuid;
  previous_kid text;
  saved public.issued_licenses%ROWTYPE;
BEGIN
  SELECT original_seller_id INTO seller FROM public.issued_licenses WHERE id = p_license_id;
  -- The lock of key changes and revocations, so the signing key cannot be revoked meanwhile.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('seller_license_keys:' || seller::text, 0));
  SELECT kid INTO previous_kid FROM public.issued_licenses
    WHERE id = p_license_id AND license_key = p_previous_token AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
    FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.seller_license_keys
      WHERE original_seller_id = seller AND kid = p_kid AND revoked_at IS NULL) THEN
    RETURN false;
  END IF;
  UPDATE public.issued_licenses SET license_key = p_license_key, kid = p_kid WHERE id = p_license_id RETURNING * INTO saved;
  INSERT INTO public.license_reissues (license_id, previous_kid, old_token_sha256) VALUES (p_license_id, previous_kid, p_token_sha256);
  INSERT INTO public.business_events (event_type, product_id, payload)
    VALUES ('license.reissued', saved.product_id,
      jsonb_build_object('licenseRow', public.license_event_snapshot(saved), 'previousKid', previous_kid));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reissue_license(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reissue_license(uuid, text, text, text, text) TO service_role;

-- Public data.
-- The after-purchase address belongs to the buyer: the server reads it with the service role.
REVOKE SELECT (success_redirect_url, pass_params_to_redirect) ON public.products FROM anon, authenticated;

-- Offer terms are read by the server; a browser learns only which product follows which.
REVOKE SELECT ON public.oto_offers FROM anon, authenticated;
GRANT SELECT (id, source_product_id, oto_product_id, is_active) ON public.oto_offers TO anon, authenticated;

-- One visibility rule, the one of the products policy: active, not archived, inside the sale window.
CREATE OR REPLACE FUNCTION public.get_variant_group(p_group_id uuid) RETURNS TABLE(id uuid, name text, slug text, variant_name character varying, display_order integer, is_featured boolean, price numeric, currency text, description text, image_url text, icon text, is_active boolean, allow_custom_price boolean, custom_price_min numeric, sale_price numeric, sale_price_until timestamp with time zone, sale_quantity_limit integer, sale_quantity_sold integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT
    p.id,
    p.name,
    p.slug,
    pvg.variant_name,
    pvg.display_order,
    pvg.is_featured,
    p.price,
    p.currency,
    p.description,
    p.image_url,
    p.icon,
    p.is_active,
    p.allow_custom_price,
    p.custom_price_min,
    p.sale_price,
    p.sale_price_until,
    p.sale_quantity_limit,
    p.sale_quantity_sold
  FROM public.products p
  INNER JOIN public.product_variant_groups pvg ON pvg.product_id = p.id
  INNER JOIN public.variant_groups vg ON vg.id = pvg.group_id
  WHERE pvg.group_id = p_group_id
    AND p.is_active = true
    AND vg.is_active = true
    AND p.archived_at IS NULL AND (p.available_from IS NULL OR p.available_from <= now()) AND (p.available_until IS NULL OR p.available_until >= now())
  ORDER BY pvg.display_order ASC, p.price ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_variant_group_by_slug(p_slug text) RETURNS TABLE(id uuid, name text, slug text, variant_name character varying, display_order integer, is_featured boolean, price numeric, currency text, description text, image_url text, icon text, is_active boolean, allow_custom_price boolean, custom_price_min numeric, sale_price numeric, sale_price_until timestamp with time zone, sale_quantity_limit integer, sale_quantity_sold integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT
    p.id,
    p.name,
    p.slug,
    pvg.variant_name,
    pvg.display_order,
    pvg.is_featured,
    p.price,
    p.currency,
    p.description,
    p.image_url,
    p.icon,
    p.is_active,
    p.allow_custom_price,
    p.custom_price_min,
    p.sale_price,
    p.sale_price_until,
    p.sale_quantity_limit,
    p.sale_quantity_sold
  FROM public.products p
  INNER JOIN public.product_variant_groups pvg ON pvg.product_id = p.id
  INNER JOIN public.variant_groups vg ON vg.id = pvg.group_id
  WHERE vg.slug = p_slug
    AND p.is_active = true
    AND vg.is_active = true
    AND p.archived_at IS NULL AND (p.available_from IS NULL OR p.available_from <= now()) AND (p.available_until IS NULL OR p.available_until >= now())
  ORDER BY pvg.display_order ASC, p.price ASC;
$$;

CREATE OR REPLACE FUNCTION public.affiliate_portal_summary(p_member uuid, p_as_of timestamp with time zone, p_livemode boolean DEFAULT true) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
 WITH balances AS (
  SELECT c.currency,v.* FROM (SELECT DISTINCT currency FROM public.affiliate_commissions WHERE member_id=p_member AND livemode=p_livemode) c
  CROSS JOIN LATERAL public.affiliate_preview(p_member,c.currency,p_as_of,p_livemode) v
 ), bindings AS MATERIALIZED (
  SELECT b.coupon_id,c.code,c.is_active,c.allowed_product_ids FROM public.affiliate_coupon_bindings b
  JOIN public.coupons c ON c.id=b.coupon_id WHERE b.member_id=p_member AND b.retired_at IS NULL
 ), rules AS (
  SELECT DISTINCT ON (r.product_id) r.*,p.name FROM public.affiliate_rules r JOIN public.products p ON p.id=r.product_id
  WHERE p.is_active AND p.archived_at IS NULL AND (p.available_from IS NULL OR p.available_from <= now()) AND (p.available_until IS NULL OR p.available_until >= now())
   AND p.product_type='one_time' AND EXISTS(SELECT 1 FROM bindings b WHERE b.is_active
   AND (coalesce(jsonb_array_length(b.allowed_product_ids),0)=0 OR b.allowed_product_ids ? r.product_id::text))
  ORDER BY r.product_id,r.revision DESC
 ), creator_rules AS (
  SELECT cr.*,p.name FROM (SELECT DISTINCT ON (r.product_id) r.* FROM public.affiliate_cocreator_rules r
   WHERE r.product_id IN (SELECT product_id FROM public.affiliate_cocreator_rules WHERE member_id=p_member)
   ORDER BY r.product_id,r.revision DESC) cr JOIN public.products p ON p.id=cr.product_id WHERE cr.member_id=p_member
 ), member AS (SELECT * FROM public.affiliate_memberships WHERE id=p_member),
 terms AS (SELECT * FROM public.affiliate_creator_terms ORDER BY id DESC LIMIT 1)
 SELECT jsonb_build_object(
  'is_partner',coalesce((SELECT is_partner FROM member),true),
  'balances',coalesce((SELECT jsonb_agg(jsonb_build_object('currency',currency,'accrued',accrued,'reversed',reversed,'paid',paid,'reserved',reserved,
   'held',held_minor,'eligible',greatest(payable_minor::numeric,0)::text,'debt',greatest(-payable_minor::numeric,0)::text,'balance',balance) ORDER BY currency) FROM balances),'[]'::jsonb),
  'codes',coalesce((SELECT jsonb_agg(jsonb_build_object('code',code,'active',is_active) ORDER BY code) FROM bindings),'[]'::jsonb),
  'rules',coalesce((SELECT jsonb_agg(jsonb_build_object('product',name,'percentage_bps',percentage_bps,'fixed_minor',fixed_minor::text,'currency',currency,'enabled',enabled) ORDER BY name) FROM rules),'[]'::jsonb),
  'creator',jsonb_build_object(
   'active',EXISTS(SELECT 1 FROM public.affiliate_cocreator_rules WHERE member_id=p_member),
   'rules',coalesce((SELECT jsonb_agg(jsonb_build_object('product',name,'percentage_bps',percentage_bps,'fixed_minor',fixed_minor::text,'currency',currency) ORDER BY name) FROM creator_rules),'[]'::jsonb),
   'accepted_version',(SELECT creator_terms_version FROM member),'accepted_at',(SELECT creator_accepted_at FROM member),
   'terms',(SELECT jsonb_build_object('version',terms_version,'en',terms->>'en','pl',terms->>'pl') FROM terms)),
  'sync_pending',EXISTS(SELECT 1 FROM balances WHERE sync_required),
  'needs_review',EXISTS(SELECT 1 FROM public.affiliate_payouts WHERE member_id=p_member AND livemode=p_livemode AND needs_review)
   OR EXISTS(SELECT 1 FROM public.affiliate_commissions c LEFT JOIN public.affiliate_work w ON w.payment_id=c.payment_id
    WHERE c.member_id=p_member AND c.livemode=p_livemode AND (w.status='needs_review' OR (c.dispute_seen AND c.dispute_reviewed_at IS NULL))))
$$;

CREATE OR REPLACE VIEW public.omnibus_price_history AS
 SELECT pph.product_id, pph.price, pph.sale_price, pph.currency, pph.effective_from
   FROM public.product_price_history pph
     JOIN public.products p ON p.id = pph.product_id
  WHERE p.is_active = true AND p.is_listed = true AND p.archived_at IS NULL AND (p.available_from IS NULL OR p.available_from <= now()) AND (p.available_until IS NULL OR p.available_until >= now());

-- Profile data.
-- A value copied into a profile, cut to what the profile holds.
CREATE FUNCTION private.profile_text(p_value text, p_max integer) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT left(regexp_replace(p_value, '[[:cntrl:]]', '', 'g'), p_max)
$$;
REVOKE ALL ON FUNCTION private.profile_text(text, integer) FROM PUBLIC, anon, authenticated;

-- A name set before the first confirmation goes with the password. Auth writes the metadata it holds in memory
-- after confirming, so this runs at commit, on the same condition as clear_password_on_first_confirmation.
CREATE FUNCTION private.drop_sign_up_name() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data - ARRAY['full_name', 'name', 'avatar_url'] WHERE id = NEW.id;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER drop_sign_up_name AFTER UPDATE OF email_confirmed_at ON auth.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL AND OLD.confirmation_sent_at IS NOT NULL)
  EXECUTE FUNCTION private.drop_sign_up_name();
REVOKE ALL ON FUNCTION private.drop_sign_up_name() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user_registration() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('handle_new_user_registration'));

  -- Anyone can sign up with any address and name, so an unconfirmed account starts with an empty profile.
  INSERT INTO public.profiles (id, full_name, avatar_url)
  SELECT NEW.id, private.profile_text(m->>'full_name', 201), private.profile_text(m->>'avatar_url', 2048)
  FROM (SELECT CASE WHEN NEW.email_confirmed_at IS NOT NULL THEN NEW.raw_user_meta_data END AS m) confirmed
  ON CONFLICT (id) DO NOTHING;

  IF NEW.email_confirmed_at IS NOT NULL THEN
    PERFORM public.migrate_guest_payment_data_to_profile(NEW.id);
    PERFORM public.claim_guest_purchases_for_user(NEW.id);
  END IF;

  PERFORM public.log_audit_entry('auth.users', 'INSERT', NULL, jsonb_build_object('email', NEW.email), NEW.id);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.handle_user_email_confirmation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('handle_new_user_registration'));
  -- Never sent a confirmation mail: an administrator or Google/GitHub confirmed it, and the name is theirs.
  IF NEW.confirmation_sent_at IS NULL THEN
    UPDATE public.profiles SET
      full_name = coalesce(full_name, private.profile_text(NEW.raw_user_meta_data->>'full_name', 201)),
      avatar_url = coalesce(avatar_url, private.profile_text(NEW.raw_user_meta_data->>'avatar_url', 2048))
    WHERE id = NEW.id;
  END IF;
  PERFORM public.migrate_guest_payment_data_to_profile(NEW.id);
  PERFORM public.claim_guest_purchases_for_user(NEW.id);
  INSERT INTO public.user_product_access(user_id, product_id, subscription_id, access_granted_at)
  SELECT DISTINCT ON (s.product_id) NEW.id, s.product_id, s.id, now()
  FROM public.subscriptions s
  WHERE s.user_id = NEW.id AND public.subscription_can_open_access(s.id)
  ORDER BY s.product_id, s.created_at DESC, s.id DESC
  ON CONFLICT (user_id, product_id) DO UPDATE
    SET subscription_id = EXCLUDED.subscription_id,
        access_granted_at = EXCLUDED.access_granted_at;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_guest_details(p_confirm boolean) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE d jsonb;
BEGIN
  IF NOT public.check_rate_limit('guest_details', 1000, 3600) THEN RAISE EXCEPTION 'Too many requests'; END IF;
  SELECT p.details INTO d FROM public.guest_detail_proposals p
  WHERE p.user_id = auth.uid() AND p.status = 'pending' AND p_confirm IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_confirm THEN
    UPDATE public.profiles SET
      full_name = coalesce(private.profile_text(d->>'full_name', 201), full_name), first_name = coalesce(private.profile_text(d->>'first_name', 100), first_name),
      last_name = coalesce(private.profile_text(d->>'last_name', 100), last_name), tax_id = coalesce(private.profile_text(d->>'tax_id', 200), tax_id),
      company_name = coalesce(private.profile_text(d->>'company_name', 200), company_name), address_line1 = coalesce(private.profile_text(d->>'address_line1', 300), address_line1),
      city = coalesce(private.profile_text(d->>'city', 200), city), zip_code = coalesce(private.profile_text(d->>'zip_code', 20), zip_code),
      country = coalesce(private.profile_text(d->>'country', 200), country), updated_at = now()
    WHERE id = auth.uid();
  END IF;
  UPDATE public.guest_detail_proposals SET status = CASE WHEN p_confirm THEN 'confirmed' ELSE 'rejected' END, details = NULL
  WHERE user_id = auth.uid();
  RETURN true;
END $$;

-- The account can write its own row through the Data API. NOT VALID: rows stored earlier do not stop an upgrade.
ALTER TABLE public.profiles ADD CONSTRAINT profiles_field_limits CHECK (
  greatest(length(first_name), length(last_name), length(full_name), length(display_name), length(company_name), length(tax_id), length(address_line1), length(address_line2), length(city), length(state), length(zip_code), length(country), length(preferred_language), length(timezone)) <= 500
  AND concat_ws('', first_name, last_name, full_name, display_name, company_name, tax_id, address_line1, address_line2, city, state, zip_code, country, preferred_language, timezone) !~ '[[:cntrl:]]'
  AND length(avatar_url) <= 2048 AND avatar_url !~ '[[:cntrl:]]'
) NOT VALID;

-- Paid cart: the participant list and the number of seats follow the lines that are paid.
CREATE OR REPLACE FUNCTION public._apply_cart_version(p_transaction_id uuid, p_version integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  ver public.checkout_cart_versions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT ver FROM public.checkout_cart_versions
    WHERE transaction_id = p_transaction_id AND version = p_version;
  DELETE FROM public.payment_line_items WHERE transaction_id = p_transaction_id;
  PERFORM public._insert_order_lines(p_transaction_id,
    (SELECT upper(currency) FROM public.payment_transactions WHERE id = p_transaction_id), ver.lines, false);
  UPDATE public.payment_transactions SET
    amount = ver.amount,
    coupon_id = ver.coupon_id,
    metadata = coalesce(metadata, '{}'::jsonb) || ver.metadata,
    updated_at = now()
  WHERE id = p_transaction_id;
  UPDATE public.payment_transactions t
  SET order_details = (t.order_details - 'participants') || jsonb_build_object('quantity', jsonb_build_object('v', 1, 'value', l.quantity))
  FROM public.payment_line_items l
  WHERE t.id = p_transaction_id AND l.transaction_id = t.id AND l.item_type = 'main_product'
    AND (t.order_details->'quantity'->>'value')::integer IS DISTINCT FROM l.quantity
    AND t.order_details ? 'quantity';
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_order_participants(p_order_id uuid, p_people jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions; prod public.products; qty integer; person jsonb;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO tx FROM public.payment_transactions WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'not_found'); END IF;
  SELECT * INTO prod FROM public.products WHERE id = tx.product_id;
  IF tx.status <> 'completed' THEN RETURN jsonb_build_object('ok', false, 'code', 'not_paid'); END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(prod.checkout_profile->'modules', '[]')) m
      WHERE m->>'id' = 'participants' AND m->'allow_later' = 'true'::jsonb) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_allowed');
  END IF;
  IF coalesce(jsonb_array_length(tx.order_details->'participants'->'people'), 0) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_complete');
  END IF;
  qty := coalesce((SELECT quantity FROM public.payment_line_items WHERE transaction_id = tx.id AND item_type = 'main_product'),
    (tx.order_details->'quantity'->>'value')::integer, 1);
  IF p_people IS NULL OR jsonb_typeof(p_people) <> 'array' OR jsonb_array_length(p_people) <> qty THEN
    RETURN jsonb_build_object('ok', false, 'code', 'participant_count');
  END IF;
  FOR person IN SELECT * FROM jsonb_array_elements(p_people) LOOP
    IF jsonb_typeof(person) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(person)) <> 3
       OR jsonb_typeof(person->'first_name') <> 'string' OR jsonb_typeof(person->'last_name') <> 'string'
       OR jsonb_typeof(person->'email') <> 'string' OR length(person->>'email') > 254 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid');
    END IF;
  END LOOP;
  UPDATE public.payment_transactions SET
    order_details = coalesce(order_details, '{}'::jsonb) || jsonb_build_object('participants', jsonb_build_object('v', 1, 'people', p_people)),
    participants_completed_at = now(), updated_at = now()
  WHERE id = tx.id;
  INSERT INTO public.business_events(event_type, product_id, payload, deduplication_key)
  VALUES ('order.participants_updated', tx.product_id, jsonb_build_object(
    'customer', jsonb_build_object('userId', tx.user_id, 'email', tx.customer_email),
    'order', jsonb_build_object('orderId', tx.id, 'orderNumber', tx.order_number, 'status', tx.status),
    'product', jsonb_build_object('id', prod.id, 'name', prod.name, 'slug', prod.slug),
    'orderDetails', jsonb_build_object('quantity', tx.order_details->'quantity', 'participants', jsonb_build_object('v', 1, 'people', p_people)),
    'reason', 'participants_added_after_payment',
    'actor', jsonb_build_object('type', 'customer', 'id', NULL),
    'occurredAt', clock_timestamp()), 'order.participants_updated:' || tx.id)
  ON CONFLICT (deduplication_key) DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Paid cart: a claimed order bump keeps the period it was sold for.
CREATE OR REPLACE FUNCTION public._claim_guest_purchases_before_disputes(p_user_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '30s'
    AS $$
DECLARE email text; claim record; bump record; result jsonb; claimed integer:=0;
BEGIN
  IF NOT public.check_rate_limit('claim_guest_purchases_for_user',10,3600) THEN
    RETURN json_build_object('success',false,'error','Rate limit exceeded. Please wait before trying again.'); END IF;
  SELECT u.email INTO email FROM auth.users u WHERE u.id=p_user_id AND email_confirmed_at IS NOT NULL;
  IF email IS NULL OR NOT public.validate_email_format(email) THEN RETURN json_build_object('success',false,'error','User not found'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(email));
  FOR claim IN SELECT gp.id, gp.product_id, gp.session_id, pt.id as transaction_id,pt.product_id main_product_id
    FROM public.guest_purchases gp LEFT JOIN public.payment_transactions pt ON pt.id=gp.transaction_id
      OR (gp.transaction_id IS NULL AND pt.session_id=gp.session_id)
    WHERE gp.customer_email=email AND gp.claimed_by_user_id IS NULL AND gp.claimed_at IS NULL
      AND (pt.id IS NULL OR (pt.status NOT IN ('refunded','disputed','cancelled')
        AND (pt.amount=0 OR coalesce(pt.refunded_amount,0)<pt.amount))) ORDER BY gp.transaction_id, (gp.product_id = pt.product_id) DESC, gp.id FOR UPDATE OF gp SKIP LOCKED LOOP
    BEGIN
      PERFORM set_config('sellf.transfer_order',coalesce(claim.transaction_id::text,''),true);
      UPDATE public.guest_purchases SET claimed_by_user_id=p_user_id,claimed_at=now() WHERE id=claim.id;
      result:=public.grant_product_and_bundle_components(p_user_id,claim.product_id,
        (SELECT l.access_duration_override FROM public.payment_line_items l WHERE l.transaction_id=claim.transaction_id
          AND l.product_id=claim.product_id AND l.item_type='order_bump' AND claim.product_id<>claim.main_product_id LIMIT 1),claim.transaction_id);
      IF (result->>'success')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access grant failed'; END IF;
      claimed:=claimed+1;
      UPDATE public.payment_transactions SET user_id=p_user_id,updated_at=now()
        WHERE id=claim.transaction_id AND user_id IS NULL AND lower(customer_email)=lower(email);
      IF claim.product_id=claim.main_product_id THEN
        FOR bump IN SELECT product_id,access_duration_override FROM public.payment_line_items
          WHERE transaction_id=claim.transaction_id AND item_type='order_bump' LOOP
          PERFORM public.grant_product_and_bundle_components(p_user_id,bump.product_id,bump.access_duration_override,claim.transaction_id);
          claimed:=claimed+1;
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_admin_action('guest_claim_grant_failure','guest_purchases',claim.id::text,
        jsonb_build_object('user_id',p_user_id,'product_id',claim.product_id,'transaction_id',claim.transaction_id));
    END;
    PERFORM set_config('sellf.transfer_order','',true);
  END LOOP;
  RETURN json_build_object('success',true,'claimed_count',claimed,'user_email',email);
END $$;

-- Paid cart: the form leaves its mark on the order; a paid order without it is flagged for the seller.
CREATE OR REPLACE FUNCTION public.set_payment_order_details(p_details jsonb, p_product_id uuid, p_quantity integer, p_session_id text DEFAULT NULL::text, p_payment_intent_id text DEFAULT NULL::text, p_custom_field_values jsonb DEFAULT NULL::jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions; v_quantity integer; v_merged jsonb;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501'; END IF;
  IF p_details IS NULL OR jsonb_typeof(p_details) <> 'object'
     OR p_product_id IS NULL OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 100
     OR (p_session_id IS NULL) = (p_payment_intent_id IS NULL)
     OR (p_custom_field_values IS NOT NULL AND jsonb_typeof(p_custom_field_values) <> 'object') THEN
    RAISE EXCEPTION 'Invalid order details' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO tx FROM public.payment_transactions
    WHERE (session_id = p_session_id OR stripe_payment_intent_id = p_payment_intent_id)
      AND product_id = p_product_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT quantity INTO v_quantity FROM public.payment_line_items
    WHERE transaction_id = tx.id AND product_id = p_product_id AND item_type = 'main_product';
  IF v_quantity IS DISTINCT FROM p_quantity THEN RETURN -1; END IF;
  v_merged := coalesce(tx.order_details, '{}'::jsonb) || p_details;
  -- Same measure as the payment_transactions_order_details_check constraint.
  IF octet_length(v_merged::text) > 65536 THEN
    RAISE EXCEPTION 'details_too_large' USING ERRCODE = '54000';
  END IF;
  UPDATE public.payment_transactions
  SET order_details = v_merged,
      custom_field_values = coalesce(p_custom_field_values, custom_field_values),
      metadata = coalesce(metadata, '{}'::jsonb) || '{"form_confirmed": true}'::jsonb,
      updated_at = now()
  WHERE id = tx.id;
  RETURN 1;
END $$;

CREATE OR REPLACE FUNCTION public.set_payment_order_buyer(p_buyer jsonb, p_session_id text DEFAULT NULL::text, p_payment_intent_id text DEFAULT NULL::text, p_only_if_missing boolean DEFAULT false) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_buyer IS NULL OR jsonb_typeof(p_buyer) <> 'object' THEN
    RAISE EXCEPTION 'buyer must be a JSON object' USING ERRCODE = '22023';
  END IF;
  IF p_session_id IS NULL AND p_payment_intent_id IS NULL THEN
    RAISE EXCEPTION 'session or payment intent id is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.payment_transactions
  SET order_details = coalesce(order_details, '{}'::jsonb) || jsonb_build_object('buyer', p_buyer),
      metadata = CASE WHEN p_only_if_missing THEN metadata ELSE coalesce(metadata, '{}'::jsonb) || '{"form_confirmed": true}'::jsonb END,
      updated_at = now()
  WHERE (session_id = p_session_id OR stripe_payment_intent_id = p_payment_intent_id)
    AND CASE
          WHEN p_only_if_missing THEN order_details -> 'buyer' IS NULL
          ELSE status = 'pending'
        END;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_checkout_details_missing() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  profile jsonb;
  module jsonb;
  details jsonb := coalesce(NEW.order_details, '{}'::jsonb);
  missing boolean := false;
  missing_modules jsonb := '[]'::jsonb;
  -- Only the shop's own checkout sets checkout_holds: there, Pay saves the form before the payment.
  no_form boolean := coalesce(NEW.metadata ? 'checkout_holds' AND NOT NEW.metadata ? 'form_confirmed', false);
BEGIN
  SELECT checkout_profile INTO profile FROM public.products WHERE id = NEW.product_id;
  IF profile IS NULL AND NOT no_form THEN
    IF NEW.order_details ? 'details_missing' OR NEW.order_details ? 'missing_modules' THEN
      NEW.order_details := NEW.order_details - 'details_missing' - 'missing_modules';
    END IF;
    RETURN NEW;
  END IF;
  FOR module IN SELECT value FROM jsonb_array_elements(coalesce(profile->'modules', '[]'::jsonb)) LOOP
    missing := false;
    CASE module->>'id'
      WHEN 'buyer' THEN
        missing := missing OR coalesce(jsonb_typeof(details->'buyer') <> 'object'
          OR details->'buyer'->>'type' NOT IN ('person', 'organization'), true);
      WHEN 'recipient' THEN
        IF details->'buyer'->>'type' = 'organization' THEN
          missing := missing OR coalesce(jsonb_typeof(details->'recipient'->'differs') <> 'boolean', true);
        END IF;
      WHEN 'quantity' THEN
        missing := missing OR coalesce(jsonb_typeof(details->'quantity'->'value') <> 'number', true);
      WHEN 'phone' THEN
        IF (module->>'required')::boolean THEN
          missing := missing OR coalesce(length(details->'phone'->>'value'), 0) = 0;
        END IF;
      WHEN 'participants' THEN
        IF (module->>'required')::boolean THEN
          missing := missing OR coalesce(jsonb_typeof(details->'participants'->'people') <> 'array', true);
          IF jsonb_typeof(details->'participants'->'people') = 'array' THEN
            missing := missing OR jsonb_array_length(details->'participants'->'people') = 0;
          END IF;
        END IF;
      ELSE NULL;
    END CASE;
    IF missing THEN missing_modules := missing_modules || jsonb_build_array(module->>'id'); END IF;
  END LOOP;
  IF no_form THEN missing_modules := missing_modules || '["form"]'::jsonb; END IF;
  NEW.order_details := details - 'details_missing' - 'missing_modules';
  IF jsonb_array_length(missing_modules) > 0 THEN
    NEW.order_details := NEW.order_details || jsonb_build_object('details_missing', true, 'missing_modules', missing_modules);
  END IF;
  RETURN NEW;
END;
$$;

-- Paid cart: a participant reminder that failed waits for its retry time, so it cannot hold back the others.
ALTER TABLE public.payment_transactions ADD COLUMN participants_mail_retry_at timestamp with time zone;

CREATE OR REPLACE FUNCTION public.list_participants_reminders_due(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 50) RETURNS TABLE(id uuid, stage integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  WITH waiting AS (
    SELECT t.id, t.participants_mail_sent_at AS first_sent, t.participants_reminder2_sent_at AS second_sent,
      coalesce(t.paid_at, t.created_at) AS bought_at,
      (SELECT min(s.starts_at) FROM public.payment_line_items l JOIN public.product_sessions s ON s.id = l.session_id
        WHERE l.transaction_id = t.id) AS event_at
    FROM public.payment_transactions t JOIN public.products p ON p.id = t.product_id
    WHERE public.order_awaits_participants(t.order_details, p.checkout_profile, t.status)
      AND public.payment_provider_kind(t.payment_provider) IS DISTINCT FROM 'external'
      AND (t.participants_mail_retry_at IS NULL OR t.participants_mail_retry_at <= p_now)
  )
  SELECT w.id, CASE
      WHEN w.event_at IS NOT NULL AND w.second_sent IS NULL AND p_now >= w.event_at - interval '2 days' AND p_now < w.event_at THEN 2
      WHEN w.first_sent IS NULL AND p_now >= w.bought_at + interval '24 hours' AND (w.event_at IS NULL OR p_now < w.event_at) THEN 1
    END
  FROM waiting w
  WHERE (w.event_at IS NOT NULL AND w.second_sent IS NULL AND p_now >= w.event_at - interval '2 days' AND p_now < w.event_at)
     OR (w.first_sent IS NULL AND p_now >= w.bought_at + interval '24 hours' AND (w.event_at IS NULL OR p_now < w.event_at))
  ORDER BY w.bought_at, w.id LIMIT greatest(1, least(p_limit, 500));
END $$;

-- Paid cart: without a purchase, the newest offer already issued to the address counts, also a purchase one.
CREATE OR REPLACE FUNCTION public.generate_oto_coupon(source_product_id_param uuid, customer_email_param text, transaction_id_param uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  oto_config RECORD;
  downsell_product RECORD;

  upsell_existing RECORD;
  downsell_existing RECORD;

  upsell_code TEXT;
  upsell_id UUID;
  upsell_expires TIMESTAMPTZ;

  downsell_code TEXT;
  downsell_id UUID;
  downsell_expires TIMESTAMPTZ;
  -- Scalar copies for JSONB return: avoid the "record not assigned yet" trap
  -- when the downsell branch is unconfigured. (PL/pgSQL CASE evaluates every
  -- arm before the predicate, so reading downsell_product.<field> in an
  -- unmatched arm still raises.)
  downsell_product_slug TEXT;
  downsell_product_name TEXT;
  downsell_product_price NUMERIC;
  downsell_product_currency TEXT;

  email_array JSONB;
BEGIN
  -- Same form as normalize_purchase_contact keeps on orders; the offer page looks the coupon up by it.
  customer_email_param := lower(btrim(customer_email_param));
  email_array := jsonb_build_array(customer_email_param);

  -- ---------------------------------------------------------------------------
  -- IDEMPOTENCY: locate any existing upsell/downsell coupon for this caller.
  -- Strategy mirrors 20260305 (transaction → source_transaction_id; free →
  -- offer+email+role).
  -- ---------------------------------------------------------------------------
  IF transaction_id_param IS NOT NULL THEN
    SELECT c.id, c.code, c.discount_type, c.discount_value, c.expires_at,
           c.is_active, c.current_usage_count, c.usage_limit_global,
           o.oto_product_id, o.duration_minutes, o.downsell_product_id,
           o.downsell_discount_type, o.downsell_discount_value, o.downsell_duration_minutes,
           p.slug AS oto_product_slug, p.name AS oto_product_name,
           p.price AS oto_product_price, p.currency AS oto_product_currency
      INTO upsell_existing
      FROM public.coupons c
      INNER JOIN public.oto_offers o ON c.oto_offer_id = o.id
      INNER JOIN public.products p ON o.oto_product_id = p.id
     WHERE c.source_transaction_id = transaction_id_param
       AND c.is_oto_coupon = true
       AND c.coupon_role = 'upsell'
     LIMIT 1;

    SELECT c.id, c.code, c.discount_type, c.discount_value, c.expires_at,
           c.is_active, c.current_usage_count, c.usage_limit_global,
           dp.id AS downsell_product_id, dp.slug AS downsell_product_slug,
           dp.name AS downsell_product_name, dp.price AS downsell_product_price,
           dp.currency AS downsell_product_currency,
           o.downsell_duration_minutes
      INTO downsell_existing
      FROM public.coupons c
      INNER JOIN public.oto_offers o ON c.oto_offer_id = o.id
      INNER JOIN public.products dp ON o.downsell_product_id = dp.id
     WHERE c.source_transaction_id = transaction_id_param
       AND c.is_oto_coupon = true
       AND c.coupon_role = 'downsell'
     LIMIT 1;
  ELSE
    SELECT c.id, c.code, c.discount_type, c.discount_value, c.expires_at,
           c.is_active, c.current_usage_count, c.usage_limit_global,
           o.oto_product_id, o.duration_minutes, o.downsell_product_id,
           o.downsell_discount_type, o.downsell_discount_value, o.downsell_duration_minutes,
           p.slug AS oto_product_slug, p.name AS oto_product_name,
           p.price AS oto_product_price, p.currency AS oto_product_currency
      INTO upsell_existing
      FROM public.coupons c
      INNER JOIN public.oto_offers o ON c.oto_offer_id = o.id
      INNER JOIN public.products p ON o.oto_product_id = p.id
     WHERE o.source_product_id = source_product_id_param
       AND c.is_oto_coupon = true
       AND c.allowed_emails = email_array
       AND c.coupon_role = 'upsell'
       AND o.is_active = true
     ORDER BY c.created_at DESC
     LIMIT 1;

    SELECT c.id, c.code, c.discount_type, c.discount_value, c.expires_at,
           c.is_active, c.current_usage_count, c.usage_limit_global,
           dp.id AS downsell_product_id, dp.slug AS downsell_product_slug,
           dp.name AS downsell_product_name, dp.price AS downsell_product_price,
           dp.currency AS downsell_product_currency,
           o.downsell_duration_minutes
      INTO downsell_existing
      FROM public.coupons c
      INNER JOIN public.oto_offers o ON c.oto_offer_id = o.id
      INNER JOIN public.products dp ON o.downsell_product_id = dp.id
     WHERE o.source_product_id = source_product_id_param
       AND c.is_oto_coupon = true
       AND c.allowed_emails = email_array
       AND c.coupon_role = 'downsell'
       AND o.is_active = true
     ORDER BY c.created_at DESC
     LIMIT 1;
  END IF;

  -- PL/pgSQL gotcha: `record IS NOT NULL` is FALSE when ANY column is NULL.
  -- Since our SELECT pulls nullable downsell_* cols from oto_offers, we can't
  -- use that idiom — fall back to the primary key, which is non-null iff a
  -- row was actually found.
  IF upsell_existing.id IS NOT NULL THEN
    -- Already generated. If the coupon is no longer usable, surface that.
    IF upsell_existing.is_active IS DISTINCT FROM true
      OR upsell_existing.expires_at <= NOW()
      OR upsell_existing.current_usage_count >= COALESCE(upsell_existing.usage_limit_global, 999999)
    THEN
      RETURN jsonb_build_object(
        'has_oto', false,
        'reason', 'existing_oto_coupon_unavailable',
        'coupon_code', upsell_existing.code,
        'coupon_id', upsell_existing.id
      );
    END IF;

    RETURN jsonb_build_object(
      'has_oto', true,
      'coupon_code', upsell_existing.code,
      'coupon_id', upsell_existing.id,
      'upsell_code', upsell_existing.code,
      'upsell_coupon_id', upsell_existing.id,
      'oto_product_id', upsell_existing.oto_product_id,
      'oto_product_slug', upsell_existing.oto_product_slug,
      'oto_product_name', upsell_existing.oto_product_name,
      'oto_product_price', upsell_existing.oto_product_price,
      'oto_product_currency', upsell_existing.oto_product_currency,
      'discount_type', upsell_existing.discount_type,
      'discount_value', upsell_existing.discount_value,
      'expires_at', upsell_existing.expires_at,
      'duration_minutes', upsell_existing.duration_minutes,
      'downsell_code', downsell_existing.code,
      'downsell_coupon_id', downsell_existing.id,
      'downsell_product_id', downsell_existing.downsell_product_id,
      'downsell_product_slug', downsell_existing.downsell_product_slug,
      'downsell_product_name', downsell_existing.downsell_product_name,
      'downsell_product_price', downsell_existing.downsell_product_price,
      'downsell_product_currency', downsell_existing.downsell_product_currency,
      'downsell_discount_type', downsell_existing.discount_type,
      'downsell_discount_value', downsell_existing.discount_value,
      'downsell_expires_at', downsell_existing.expires_at,
      'downsell_duration_minutes', downsell_existing.downsell_duration_minutes
    );
  END IF;

  -- ---------------------------------------------------------------------------
  -- Resolve active OTO offer (no existing coupon yet)
  -- ---------------------------------------------------------------------------
  SELECT o.*, p.slug AS oto_product_slug, p.name AS oto_product_name,
         p.price AS oto_product_price, p.currency AS oto_product_currency
    INTO oto_config
    FROM public.oto_offers o
    INNER JOIN public.products p ON p.id = o.oto_product_id AND p.is_active = true
   WHERE o.source_product_id = source_product_id_param
     AND o.is_active = true
   ORDER BY o.display_order ASC, o.created_at ASC
   LIMIT 1;

  IF oto_config IS NULL THEN
    RETURN jsonb_build_object('has_oto', false);
  END IF;

  -- Customer already owns the upsell product → suppress entire funnel
  IF EXISTS (
    SELECT 1
      FROM public.user_product_access upa
      INNER JOIN auth.users au ON au.id = upa.user_id
     WHERE au.email = customer_email_param
       AND upa.product_id = oto_config.oto_product_id
       AND (upa.access_expires_at IS NULL OR upa.access_expires_at > NOW())
  ) OR EXISTS (
    SELECT 1
      FROM public.guest_purchases gp
     WHERE gp.customer_email = customer_email_param
       AND gp.product_id = oto_config.oto_product_id
  ) THEN
    RETURN jsonb_build_object(
      'has_oto', false,
      'reason', 'already_owns_oto_product',
      'skipped_oto_product_id', oto_config.oto_product_id,
      'skipped_oto_product_slug', oto_config.oto_product_slug
    );
  END IF;

  -- Check 3: customer bought the OTO product as an order bump (covers guests; line_items by email)
  IF EXISTS (
    SELECT 1
    FROM public.payment_line_items pli
    INNER JOIN public.payment_transactions pt ON pt.id = pli.transaction_id
    WHERE pt.customer_email = customer_email_param
      AND pt.status = 'completed'
      AND pli.item_type = 'order_bump'
      AND pli.product_id = oto_config.oto_product_id
  ) THEN
    RETURN jsonb_build_object(
      'has_oto', false,
      'reason', 'already_owns_oto_product',
      'skipped_oto_product_id', oto_config.oto_product_id,
      'skipped_oto_product_slug', oto_config.oto_product_slug
    );
  END IF;

  -- ---------------------------------------------------------------------------
  -- Generate UPSELL coupon
  -- ---------------------------------------------------------------------------
  upsell_code := 'OTO-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));
  upsell_expires := NOW() + (oto_config.duration_minutes || ' minutes')::INTERVAL;

  BEGIN
    INSERT INTO public.coupons (
      code, name, discount_type, discount_value, currency,
      allowed_emails, allowed_product_ids,
      usage_limit_global, usage_limit_per_user,
      expires_at, is_active,
      is_oto_coupon, oto_offer_id, source_transaction_id, coupon_role
    ) VALUES (
      upsell_code,
      'OTO upsell: ' || customer_email_param,
      oto_config.discount_type, oto_config.discount_value,
      CASE WHEN oto_config.discount_type = 'fixed' THEN oto_config.oto_product_currency ELSE NULL END,
      email_array,
      jsonb_build_array(oto_config.oto_product_id),
      1, 1,
      upsell_expires, true,
      true, oto_config.id, transaction_id_param, 'upsell'
    )
    RETURNING id INTO upsell_id;
  EXCEPTION
    WHEN unique_violation THEN
      IF transaction_id_param IS NOT NULL THEN
        SELECT id, code, expires_at INTO upsell_id, upsell_code, upsell_expires
          FROM public.coupons
         WHERE source_transaction_id = transaction_id_param
           AND is_oto_coupon = true
           AND coupon_role = 'upsell'
         LIMIT 1;
      ELSE
        SELECT id, code, expires_at INTO upsell_id, upsell_code, upsell_expires
          FROM public.coupons
         WHERE oto_offer_id = oto_config.id
           AND allowed_emails = email_array
           AND is_oto_coupon = true
           AND source_transaction_id IS NULL
           AND coupon_role = 'upsell'
         LIMIT 1;
      END IF;
  END;

  -- ---------------------------------------------------------------------------
  -- Generate DOWNSELL coupon if configured. We DO NOT short-circuit on the
  -- customer already owning the downsell product — that's handled at decline
  -- time. Here we just pre-mint the coupon for the decline URL.
  -- ---------------------------------------------------------------------------
  IF oto_config.downsell_product_id IS NOT NULL THEN
    SELECT id, slug, name, price, currency, is_active
      INTO downsell_product
      FROM public.products
     WHERE id = oto_config.downsell_product_id;

    IF downsell_product IS NOT NULL AND downsell_product.is_active THEN
      downsell_product_slug := downsell_product.slug;
      downsell_product_name := downsell_product.name;
      downsell_product_price := downsell_product.price;
      downsell_product_currency := downsell_product.currency;

      downsell_code := 'OTO-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));
      downsell_expires := NOW() + (oto_config.downsell_duration_minutes || ' minutes')::INTERVAL;

      BEGIN
        INSERT INTO public.coupons (
          code, name, discount_type, discount_value, currency,
          allowed_emails, allowed_product_ids,
          usage_limit_global, usage_limit_per_user,
          expires_at, is_active,
          is_oto_coupon, oto_offer_id, source_transaction_id, coupon_role
        ) VALUES (
          downsell_code,
          'OTO downsell: ' || customer_email_param,
          oto_config.downsell_discount_type, oto_config.downsell_discount_value,
          CASE WHEN oto_config.downsell_discount_type = 'fixed' THEN downsell_product.currency ELSE NULL END,
          email_array,
          jsonb_build_array(oto_config.downsell_product_id),
          1, 1,
          downsell_expires, true,
          true, oto_config.id, transaction_id_param, 'downsell'
        )
        RETURNING id INTO downsell_id;
      EXCEPTION
        WHEN unique_violation THEN
          IF transaction_id_param IS NOT NULL THEN
            SELECT id, code, expires_at INTO downsell_id, downsell_code, downsell_expires
              FROM public.coupons
             WHERE source_transaction_id = transaction_id_param
               AND is_oto_coupon = true
               AND coupon_role = 'downsell'
             LIMIT 1;
          ELSE
            SELECT id, code, expires_at INTO downsell_id, downsell_code, downsell_expires
              FROM public.coupons
             WHERE oto_offer_id = oto_config.id
               AND allowed_emails = email_array
               AND is_oto_coupon = true
               AND source_transaction_id IS NULL
               AND coupon_role = 'downsell'
             LIMIT 1;
          END IF;
      END;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'has_oto', true,
    'coupon_code', upsell_code,
    'coupon_id', upsell_id,
    'upsell_code', upsell_code,
    'upsell_coupon_id', upsell_id,
    'oto_product_id', oto_config.oto_product_id,
    'oto_product_slug', oto_config.oto_product_slug,
    'oto_product_name', oto_config.oto_product_name,
    'oto_product_price', oto_config.oto_product_price,
    'oto_product_currency', oto_config.oto_product_currency,
    'discount_type', oto_config.discount_type,
    'discount_value', oto_config.discount_value,
    'expires_at', upsell_expires,
    'duration_minutes', oto_config.duration_minutes,
    'downsell_code', downsell_code,
    'downsell_coupon_id', downsell_id,
    'downsell_product_id', CASE WHEN downsell_id IS NOT NULL THEN oto_config.downsell_product_id END,
    'downsell_product_slug', downsell_product_slug,
    'downsell_product_name', downsell_product_name,
    'downsell_product_price', downsell_product_price,
    'downsell_product_currency', downsell_product_currency,
    'downsell_discount_type', CASE WHEN downsell_id IS NOT NULL THEN oto_config.downsell_discount_type END,
    'downsell_discount_value', CASE WHEN downsell_id IS NOT NULL THEN oto_config.downsell_discount_value END,
    'downsell_expires_at', downsell_expires,
    'downsell_duration_minutes', CASE WHEN downsell_id IS NOT NULL THEN oto_config.downsell_duration_minutes END
  );
END;
$$;

-- ============================================================================
-- What a signed-in account reads and writes without the application
-- ============================================================================

-- "My purchases" reads the coupon discount of an order here.
DROP FUNCTION public.get_user_purchases_with_refund_status(uuid);
CREATE FUNCTION public.get_user_purchases_with_refund_status(user_id_param uuid DEFAULT NULL::uuid)
 RETURNS TABLE(transaction_id uuid, product_id uuid, product_name text, product_slug text, product_icon text, amount numeric,
   currency text, purchase_date timestamp with time zone, status text, refunded_amount numeric, is_refundable boolean,
   refund_period_days integer, days_since_purchase integer, refund_eligible boolean, refund_request_status text, refund_request_id uuid,
   coupon_discount text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
 SET statement_timeout TO '10s'
AS $$
DECLARE
    target_user_id UUID;
BEGIN
    target_user_id := COALESCE(user_id_param, auth.uid());

    IF target_user_id IS NULL THEN
        RETURN;
    END IF;

    -- Only allow users to view their own purchases (or admins to view any)
    IF target_user_id != auth.uid() THEN
        IF NOT ( select public.is_admin() ) THEN
            RETURN;
        END IF;
    END IF;

    RETURN QUERY
    SELECT
        pt.id as transaction_id,
        p.id as product_id,
        p.name as product_name,
        p.slug as product_slug,
        p.icon as product_icon,
        pt.amount,
        pt.currency,
        pt.created_at as purchase_date,
        pt.status,
        pt.refunded_amount,
        pol.is_refundable,
        pol.refund_period_days,
        EXTRACT(DAY FROM NOW() - pt.created_at)::INTEGER as days_since_purchase,
        CASE
            WHEN pt.status NOT IN ('completed', 'partially_refunded') THEN false
            WHEN NOT pol.is_refundable THEN false
            WHEN pol.refund_period_days IS NOT NULL AND
                 EXTRACT(DAY FROM NOW() - pt.created_at) > pol.refund_period_days THEN false
            ELSE true
        END as refund_eligible,
        rr.status as refund_request_status,
        rr.id as refund_request_id,
        pt.metadata->>'coupon_discount' as coupon_discount
    FROM public.payment_transactions pt
    JOIN public.products p ON pt.product_id = p.id
    -- The policy the order was sold with; the current product setting for older orders.
    CROSS JOIN LATERAL (SELECT coalesce(pt.refund_policy_is_refundable, p.is_refundable) AS is_refundable,
        CASE WHEN pt.refund_policy_is_refundable IS NULL THEN p.refund_period_days ELSE pt.refund_policy_period_days END AS refund_period_days) pol
    LEFT JOIN public.refund_requests rr ON pt.id = rr.transaction_id AND rr.status IN ('pending', 'approved', 'rejected')
    WHERE pt.user_id = target_user_id
    ORDER BY pt.created_at DESC;
END;
$$;
COMMENT ON FUNCTION public.get_user_purchases_with_refund_status(uuid) IS '@graphql({"include": false})';
REVOKE ALL ON FUNCTION public.get_user_purchases_with_refund_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_purchases_with_refund_status(uuid) TO authenticated, service_role;

-- A buyer reads of an order only what their pages show; every other column, also a future one, stays with the server.
REVOKE SELECT ON public.payment_transactions FROM authenticated;
GRANT SELECT (id, user_id, product_id, status, amount, currency, created_at, order_details, refunded_at,
  session_id, stripe_payment_intent_id) ON public.payment_transactions TO authenticated;

-- API keys are written by the server only (licence, scopes and audit live there); the hash is never read back.
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.api_keys FROM authenticated;
GRANT SELECT (id, name, key_prefix, admin_user_id, scopes, rate_limit_per_minute, is_active, expires_at, last_used_at,
  last_used_ip, usage_count, rotated_from_id, rotation_grace_until, created_at, revoked_at, revoked_reason)
  ON public.api_keys TO authenticated;
DROP POLICY "Admin users can insert their own API keys" ON public.api_keys;
DROP POLICY "Admin users can update their own API keys" ON public.api_keys;
DROP POLICY "Admin users can delete their own API keys" ON public.api_keys;

-- An account changes its profile in the fields of the profile form only.
REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (first_name, last_name, full_name, display_name, company_name, tax_id, address_line1, address_line2, city,
  state, zip_code, country, preferred_language, timezone, updated_at) ON public.profiles TO authenticated;

-- Row security does not filter Realtime deletes, and the panel listens to new orders only. A publication the seller
-- added own tables to stays as it is.
DO $$
BEGIN
  IF (SELECT array_agg(schemaname || '.' || tablename) FROM pg_publication_tables WHERE pubname = 'supabase_realtime')
     = ARRAY['public.payment_transactions'] THEN
    ALTER PUBLICATION supabase_realtime SET (publish = 'insert');
  END IF;
END $$;

-- Template and offer history keeps the latest 50 drafts and resets (offers: per product), in the saving
-- transaction. Published versions and every revision something was restored from stay.
CREATE FUNCTION public.trim_template_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'storefront_config_history' THEN
    DELETE FROM public.storefront_config_history h WHERE h.operation IN ('draft','reset')
      AND h.revision < (SELECT x.revision FROM public.storefront_config_history x WHERE x.operation IN ('draft','reset')
        ORDER BY x.revision DESC OFFSET 49 LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.storefront_config_history r WHERE r.restored_from = h.revision);
  ELSE
    DELETE FROM public.product_offer_history h WHERE h.product_id = NEW.product_id AND h.operation IN ('draft','reset')
      AND h.revision < (SELECT x.revision FROM public.product_offer_history x
        WHERE x.product_id = NEW.product_id AND x.operation IN ('draft','reset') ORDER BY x.revision DESC OFFSET 49 LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM public.product_offer_history r
        WHERE r.product_id = h.product_id AND r.restored_from = h.revision);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trim_template_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trim_template_history() TO service_role;
CREATE TRIGGER trim_template_history AFTER INSERT ON public.storefront_config_history
  FOR EACH ROW EXECUTE FUNCTION public.trim_template_history();
CREATE TRIGGER trim_template_history AFTER INSERT ON public.product_offer_history
  FOR EACH ROW EXECUTE FUNCTION public.trim_template_history();

-- A free claim of a bundle does not stack periods: a running component ends at the later of its end and
-- now + its period. Purchases and renewals add as before.
CREATE FUNCTION public.keep_free_claim_term() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_setting('sellf.free_claim', true) = 'on' AND OLD.access_expires_at > now()
     AND NEW.access_expires_at > OLD.access_expires_at THEN
    NEW.access_expires_at := greatest(OLD.access_expires_at, now() + (NEW.access_expires_at - OLD.access_expires_at));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.keep_free_claim_term() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_free_claim_term() TO service_role;
CREATE TRIGGER a_keep_free_claim_term BEFORE UPDATE ON public.user_product_access
  FOR EACH ROW EXECUTE FUNCTION public.keep_free_claim_term();

-- Free claims go through the server, which checks its maintenance switch first: it names the signed-in
-- account, and the claim runs as that account (ownership, limits and the database switch unchanged).
CREATE FUNCTION public.grant_free_for_user(p_user_id uuid, product_slug_param text, coupon_code_param text DEFAULT NULL,
  p_request_id uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous text := current_setting('request.jwt.claims', true); result boolean;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_user_id,
    'email', (SELECT email FROM auth.users WHERE id = p_user_id))::text, true);
  IF p_request_id IS NULL THEN
    result := public.grant_free_product_access(product_slug_param, NULL, coupon_code_param);
  ELSE
    result := public.grant_free_with_context(product_slug_param, coupon_code_param, p_request_id);
  END IF;
  PERFORM set_config('request.jwt.claims', coalesce(previous, ''), true);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.grant_free_for_user(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_free_for_user(uuid, text, text, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.grant_free_product_access(text, integer, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.grant_free_with_context(text, text, uuid) FROM authenticated;

-- The newest coupon of each transaction, and of each offer and address, is kept switched off: it is the only
-- record that the offer was already made. Older ones go as before.
CREATE OR REPLACE FUNCTION public.cleanup_expired_oto_coupons() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE deleted_count integer;
BEGIN
  WITH newest AS (
    (SELECT DISTINCT ON (source_transaction_id, coupon_role) id FROM public.coupons
      WHERE is_oto_coupon AND source_transaction_id IS NOT NULL
      ORDER BY source_transaction_id, coupon_role, created_at DESC, id)
    UNION
    (SELECT DISTINCT ON (oto_offer_id, allowed_emails, coupon_role) id FROM public.coupons
      WHERE is_oto_coupon AND oto_offer_id IS NOT NULL ORDER BY oto_offer_id, allowed_emails, coupon_role, created_at DESC, id)
  ), expired AS (
    SELECT id, id IN (SELECT id FROM newest) AS kept FROM public.coupons
    WHERE is_oto_coupon AND expires_at < now() - interval '1 hour' AND current_usage_count = 0
  ), switched_off AS (
    UPDATE public.coupons c SET is_active = false FROM expired e WHERE c.id = e.id AND e.kept AND c.is_active
  )
  DELETE FROM public.coupons c USING expired e WHERE c.id = e.id AND NOT e.kept;
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END $$;
REVOKE ALL ON FUNCTION public.cleanup_expired_oto_coupons() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_oto_coupons() TO service_role;

-- A partner's own address, however it is spelled: case, spaces, "+part", and the dots Gmail ignores.
CREATE FUNCTION public.affiliate_email_key(p_email text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN domain IN ('gmail.com','googlemail.com') THEN replace(name,'.','') || '@gmail.com' ELSE name || '@' || domain END
  FROM (SELECT split_part(split_part(email,'@',1),'+',1) AS name, split_part(email,'@',2) AS domain
    FROM (SELECT lower(regexp_replace(p_email,'\s','','g')) AS email) a) b
$$;
REVOKE ALL ON FUNCTION public.affiliate_email_key(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.affiliate_email_key(text) TO service_role;

-- "creator-" codes are generated for co-creators, and creator terms need a confirmed address.
CREATE OR REPLACE FUNCTION public.affiliate_apply(p_user uuid,p_code text,p_display_name text,p_channel text,p_terms_version text)
RETURNS public.affiliate_memberships LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE result public.affiliate_memberships; prog public.affiliate_programs; old public.affiliate_memberships;
BEGIN
 IF (select auth.role()) IS DISTINCT FROM 'service_role' OR p_user IS NULL
  OR ((select auth.uid()) IS NOT NULL AND (select auth.uid())<>p_user)
  OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user AND email_confirmed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'Verified account required' USING ERRCODE='42501'; END IF;
 IF p_code LIKE 'creator-%' THEN RAISE EXCEPTION 'Reserved code' USING ERRCODE='22023'; END IF;
 SELECT * INTO prog FROM public.affiliate_programs FOR SHARE;
 IF NOT prog.enabled OR prog.terms_version IS DISTINCT FROM p_terms_version THEN RAISE EXCEPTION 'Terms changed' USING ERRCODE='PT409'; END IF;
 SELECT * INTO old FROM public.affiliate_memberships WHERE user_id=p_user FOR UPDATE;
 IF old.id IS NOT NULL AND NOT old.is_partner THEN
  UPDATE public.affiliate_memberships SET is_partner=true,status=CASE WHEN old.status='approved' THEN 'pending' ELSE old.status END,
   code=p_code,display_name=p_display_name,channel=p_channel,
   accepted_terms_version=p_terms_version,accepted_at=now(),version=version+1 WHERE id=old.id RETURNING * INTO result;
  INSERT INTO public.affiliate_membership_events(member_id,version,status) VALUES(result.id,result.version,result.status);
  PERFORM public.affiliate_audit('affiliate_memberships',to_jsonb(old),to_jsonb(result),p_user);
  RETURN result;
 END IF;
 INSERT INTO public.affiliate_memberships(user_id,code,display_name,channel,accepted_terms_version,accepted_at)
 VALUES(p_user,p_code,p_display_name,p_channel,p_terms_version,now()) RETURNING * INTO result;
 INSERT INTO public.affiliate_membership_events(member_id,version,status) VALUES(result.id,result.version,result.status);
 PERFORM public.affiliate_audit('affiliate_memberships',NULL,to_jsonb(result),p_user);
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION public.affiliate_creator_accept(p_user uuid,p_terms_version text)
RETURNS public.affiliate_memberships LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE old public.affiliate_memberships; result public.affiliate_memberships; t public.affiliate_creator_terms;
BEGIN
 IF (select auth.role()) IS DISTINCT FROM 'service_role' OR p_user IS NULL
  OR ((select auth.uid()) IS NOT NULL AND (select auth.uid())<>p_user)
  OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user AND email_confirmed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'Account required' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM public.affiliate_memberships WHERE user_id=p_user FOR UPDATE;
 IF old.id IS NULL OR NOT EXISTS(SELECT 1 FROM public.affiliate_cocreator_rules WHERE member_id=old.id) THEN
  RAISE EXCEPTION 'Co-creator required' USING ERRCODE='P0002'; END IF;
 SELECT * INTO t FROM public.affiliate_creator_terms ORDER BY id DESC LIMIT 1;
 IF t.id IS NULL OR t.terms_version IS DISTINCT FROM p_terms_version THEN RAISE EXCEPTION 'Terms changed' USING ERRCODE='PT409'; END IF;
 IF old.creator_terms_version=p_terms_version THEN RETURN old; END IF;
 UPDATE public.affiliate_memberships SET creator_terms_version=p_terms_version,creator_accepted_at=now(),version=version+1
  WHERE id=old.id RETURNING * INTO result;
 INSERT INTO public.affiliate_membership_events(member_id,version,status) VALUES(result.id,result.version,result.status);
 PERFORM public.affiliate_audit('affiliate_memberships',to_jsonb(old),to_jsonb(result),p_user);
 RETURN result;
END $$;

-- auth.<function>() is read once per statement, not once per row. Same rules as before.
ALTER POLICY "Admin users can view their own API keys" ON public.api_keys
  USING (admin_user_id IN (SELECT id FROM public.admin_users WHERE user_id = (select auth.uid())));
ALTER POLICY "Admin users can view audit logs for their own keys" ON public.api_key_audit_log
  USING (api_key_id IN (SELECT ak.id FROM public.api_keys ak JOIN public.admin_users au ON ak.admin_user_id = au.id
    WHERE au.user_id = (select auth.uid())));
ALTER POLICY "Users can view own line items" ON public.payment_line_items
  USING (EXISTS (SELECT 1 FROM public.payment_transactions pt
    WHERE pt.id = payment_line_items.transaction_id AND pt.user_id = (select auth.uid())));
ALTER POLICY "Users can view own refund requests" ON public.refund_requests
  USING (user_id = (select auth.uid()) OR customer_email = ((select auth.jwt()) ->> 'email') OR (select public.is_admin()));
ALTER POLICY "Users can view own video events" ON public.video_events
  USING (EXISTS (SELECT 1 FROM public.video_progress
    WHERE video_progress.id = video_events.progress_id AND video_progress.user_id = (select auth.uid())));
ALTER POLICY "Users can insert own video events" ON public.video_events
  WITH CHECK (EXISTS (SELECT 1 FROM public.video_progress
    WHERE video_progress.id = video_events.progress_id AND video_progress.user_id = (select auth.uid())));

-- A refused notice about a transfer order (placed, reminder, cancelled) is counted and waits for its
-- next try, like the payment confirmation. A change of the order's state starts the count over.
ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS notice_mail_attempts integer DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS notice_mail_retry_at timestamptz;
CREATE OR REPLACE FUNCTION public.clear_outdated_order_notice_state() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ''
    AS $$
BEGIN
  IF NEW.status NOT IN ('awaiting_payment', 'completed') THEN NEW.transfer_mail_delivery_unknown := false; END IF;
  IF NEW.status <> 'awaiting_payment' THEN NEW.reminder_mail_delivery_unknown := false; END IF;
  IF NEW.status <> 'cancelled' THEN NEW.cancelled_mail_delivery_unknown := false; END IF;
  IF NEW.status <> 'completed' THEN
    NEW.transfer_paid_mail_delivery_unknown := false;
    NEW.transfer_paid_mail_retry_at := NULL;
    NEW.transfer_paid_mail_attempts := 0;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.notice_mail_attempts := 0;
      NEW.notice_mail_retry_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- The refund row is locked first, as in observe_payment_refund: Stripe deliveries and the refund
-- request of the seller handle the same refund at the same time and must not deadlock.
CREATE OR REPLACE FUNCTION public.confirm_refund_notification(p_refund_id text, p_version integer) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path = ''
    AS $$
  UPDATE public.payment_refunds SET notified_version=greatest(notified_version,p_version)
  WHERE stripe_refund_id=p_refund_id AND p_version BETWEEN 1 AND version;
  UPDATE public.payment_refund_events SET notified=true WHERE stripe_refund_id=p_refund_id AND version=p_version;
$$;
