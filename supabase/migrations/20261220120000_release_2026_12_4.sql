-- Sellf 2026.12.4
-- Requires the updater shipped with 2026.11.0 or later.
-- One file per release: fix packages append their area section below (CREATE OR REPLACE for functions).
SELECT 1;

-- ===== W464: one path grants a bundle's components =====
-- Every grant of a bundle gives its components through grant_bundle_components: a purchase, a bank transfer
-- and a claimed guest order (grant_product_and_bundle_components, with the order's recorded composition),
-- a free claim (grant_free_product_access_impl) and an administrator's grant (mutate_access 'grant': panel and
-- API). Each component gets its own period through grant_bundle_component_access, as on purchase; its audit entry
-- and access.granted event come from the access triggers in the same transaction.

CREATE OR REPLACE FUNCTION public.grant_bundle_components(p_user_id uuid, p_bundle_id uuid, p_transaction_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  order_scoped boolean;
  line_recorded boolean;
  comp_rec record;
  comp_result jsonb;
  granted integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = p_bundle_id AND is_bundle) THEN RETURN 0; END IF;
  order_scoped := p_transaction_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.payment_transactions WHERE id = p_transaction_id AND product_id = p_bundle_id);
  -- A bundle on another line of the order (an order bump) grants what the order recorded when it
  -- completed (snapshot_order_bundle_components); components added to the bundle later are not part of it.
  IF p_transaction_id IS NOT NULL THEN
    PERFORM public.snapshot_order_bundle_components(p_transaction_id);
  END IF;
  line_recorded := NOT order_scoped AND p_transaction_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.payment_transactions WHERE id = p_transaction_id AND bundle_components_recorded_at IS NOT NULL);
  FOR comp_rec IN
    SELECT DISTINCT c.component_product_id FROM (
      SELECT g AS component_product_id FROM public.order_granted_components(p_transaction_id) g WHERE order_scoped
      UNION ALL
      SELECT o.component_product_id FROM public.order_bundle_components o
        WHERE line_recorded AND o.transaction_id = p_transaction_id AND o.bundle_product_id = p_bundle_id
      UNION ALL
      SELECT b.component_product_id FROM public.bundle_items b WHERE NOT order_scoped AND NOT line_recorded AND b.bundle_product_id = p_bundle_id
    ) c
    ORDER BY c.component_product_id
  LOOP
    -- One order grants a component once, also when two of its bundles contain it: the term this order
    -- recorded for the current access stands (the same term a restore after a failed refund gives back).
    CONTINUE WHEN p_transaction_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.payment_transactions t JOIN public.user_product_access a
        ON a.user_id = p_user_id AND a.product_id = comp_rec.component_product_id
      WHERE t.id = p_transaction_id
        AND (t.access_terms->(p_user_id::text || ':' || comp_rec.component_product_id::text)->>'grantVersion')::integer = a.version);
    BEGIN
      -- Grants the component regardless of is_active (an inactive component is a SUCCESS).
      comp_result := public.grant_bundle_component_access(p_user_id, comp_rec.component_product_id);
      IF COALESCE((comp_result->>'success')::boolean, false) THEN
        granted := granted + 1;
      ELSE
        BEGIN
          PERFORM public.log_admin_action(
            'bundle_component_grant_failure', 'bundle_items', p_bundle_id::text,
            jsonb_build_object('severity', 'ERROR', 'user_id', p_user_id,
              'component_product_id', comp_rec.component_product_id,
              'error', comp_result->>'error',
              'function_name', 'grant_bundle_components')
          );
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- One bad component must not block the rest of the bundle; logging can never escape this loop.
      BEGIN
        PERFORM public.log_admin_action(
          'bundle_component_grant_failure', 'bundle_items', p_bundle_id::text,
          jsonb_build_object('severity', 'ERROR', 'user_id', p_user_id,
            'component_product_id', comp_rec.component_product_id,
            'error_code', SQLSTATE, 'error_message', SQLERRM,
            'function_name', 'grant_bundle_components')
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END;
  END LOOP;
  RETURN granted;
END $$;

REVOKE ALL ON FUNCTION public.grant_bundle_components(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_bundle_components(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.grant_product_and_bundle_components(user_id_param uuid, product_id_param uuid, override_duration_days_param integer DEFAULT NULL::integer, transaction_id_param uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  previous_paid_order text := current_setting('sellf.paid_order', true);
  granted integer;
BEGIN
  PERFORM set_config('sellf.paid_order', coalesce(transaction_id_param::text, ''), true);
  PERFORM public.grant_product_access_service_role(
    user_id_param, product_id_param, override_duration_days_param => override_duration_days_param
  );
  granted := 1 + public.grant_bundle_components(user_id_param, product_id_param, transaction_id_param);
  PERFORM set_config('sellf.paid_order', coalesce(previous_paid_order, ''), true);
  RETURN jsonb_build_object('success', true, 'granted', granted);
END $$;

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
           product_type, available_from, available_until
      INTO product_record
      FROM public.products
      WHERE slug = clean_slug;
    IF NOT FOUND OR NOT product_record.is_active THEN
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
        ELSIF v_discount_type = 'fixed' AND v_discount_value >= product_record.price THEN
            eligible := TRUE;
        ELSE
            RETURN FALSE;
        END IF;
    ELSIF product_record.price = 0 THEN
        eligible := TRUE;
    ELSIF product_record.allow_custom_price AND product_record.custom_price_min = 0 THEN
        eligible := TRUE;
    END IF;
    IF NOT eligible THEN
        RETURN FALSE;
    END IF;
    PERFORM 1 FROM public.user_product_access upa
    WHERE upa.user_id = current_user_id
      AND upa.product_id = product_record.id
      AND (upa.access_expires_at IS NULL OR upa.access_expires_at > NOW());
    IF FOUND THEN
        RETURN TRUE;
    END IF;
    IF NOT public.check_rate_limit('grant_free_product_access'::TEXT, 20, 3600) THEN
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

CREATE OR REPLACE FUNCTION public.mutate_access(p_action text, p_user_id uuid, p_product_id uuid DEFAULT NULL::uuid, p_access_id uuid DEFAULT NULL::uuid, p_values jsonb DEFAULT '{}'::jsonb, p_actor jsonb DEFAULT '{}'::jsonb) RETURNS SETOF public.user_product_access
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE previous text := current_setting('sellf.grant_source', true); a public.user_product_access; old public.issued_licenses;
  renewal jsonb := CASE WHEN p_action = 'update' THEN p_values->'grant_license' END;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF renewal IS NOT NULL AND jsonb_typeof(renewal) <> 'object' THEN RAISE EXCEPTION 'Invalid access license' USING ERRCODE='22023'; END IF;
  PERFORM set_config('sellf.grant_source', 'manual', true);
  IF p_action = 'revoke' THEN
    FOR a IN SELECT * FROM public.user_product_access WHERE user_id = p_user_id
      AND (id = p_access_id OR (p_access_id IS NULL AND product_id = p_product_id)) FOR UPDATE LOOP
      IF coalesce((p_values->>'revoke_license')::boolean, false) THEN
        PERFORM public.revoke_order_licenses(a.product_id, ARRAY['access_' || a.id::text]
          || ARRAY(SELECT l.order_id FROM public.issued_licenses l WHERE l.access_grant_id = a.id AND l.revoked_at IS NULL), 'manual');
      END IF;
    END LOOP;
  END IF;
  FOR a IN SELECT * FROM public.mutate_access_impl(p_action, p_user_id, p_product_id, p_access_id, p_values - 'grant_license', p_actor) LOOP
    IF p_action = 'grant' AND coalesce((p_values->>'issue_license')::boolean, false) THEN
      UPDATE public.user_product_access SET license_requested = true WHERE id = a.id RETURNING * INTO a;
    END IF;
    IF p_action = 'grant' THEN PERFORM public.grant_bundle_components(p_user_id, a.product_id); END IF;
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
  PERFORM set_config('sellf.grant_source', coalesce(previous, ''), true);
END $$;

-- W467v-3: the callback asks whose account an unused email-link token belongs to, without spending it,
-- so a browser signed in as ANOTHER account gets the sign-in button instead of a silent redirect.
-- Holding the token already lets its holder sign in as that account, so the answer reveals nothing new.
-- plpgsql resolves auth.one_time_tokens at call time: an auth server without that table makes the call
-- fail (the callback then shows the button) instead of failing the migration.
CREATE OR REPLACE FUNCTION public.email_link_account(p_token_hash text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[A-Za-z0-9_-]{10,200}$' THEN RETURN NULL; END IF;
  RETURN (SELECT t.user_id FROM auth.one_time_tokens t WHERE t.token_hash = p_token_hash LIMIT 1);
END;
$$;

COMMENT ON FUNCTION public.email_link_account(text) IS
  'Account an unused email-link token belongs to (NULL when used, expired or unknown); service_role only. W467v-3.';

REVOKE ALL ON FUNCTION public.email_link_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_link_account(text) TO service_role;
