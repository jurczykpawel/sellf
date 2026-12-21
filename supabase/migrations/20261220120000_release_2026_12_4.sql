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
--
-- A bundle granted by hand (W464b): a component ends with the bundle, LEAST(its own period, the bundle term),
-- and remembers the grant in bundle_manual_components. That row is one source of the component's access, read
-- live by access_entitled_end: revoking the bundle access removes it (cascade), changing its end moves it, and
-- a refund of an order never shortens it. Access the buyer has from another source keeps its own term.

CREATE TABLE IF NOT EXISTS public.bundle_manual_components (
    bundle_access_id uuid NOT NULL REFERENCES public.user_product_access(id) ON DELETE CASCADE,
    component_access_id uuid NOT NULL REFERENCES public.user_product_access(id) ON DELETE CASCADE,
    duration_days integer,
    granted_at timestamp with time zone NOT NULL,
    grant_version integer NOT NULL,
    PRIMARY KEY (bundle_access_id, component_access_id)
);
CREATE INDEX IF NOT EXISTS bundle_manual_components_component_idx ON public.bundle_manual_components (component_access_id);
ALTER TABLE public.bundle_manual_components ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bundle_manual_components FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bundle_manual_components TO service_role;
DROP POLICY IF EXISTS bundle_manual_components_service_role ON public.bundle_manual_components;
CREATE POLICY bundle_manual_components_service_role ON public.bundle_manual_components TO service_role USING (true) WITH CHECK (true);

-- audit_log entry of one component change made through a bundle, naming the administrator or the API key.
CREATE OR REPLACE FUNCTION public.audit_bundle_component(p_operation text, p_action text, p_user_id uuid, p_product_id uuid, p_actor jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  INSERT INTO public.audit_log(table_name, operation, user_id, performed_by, old_values, new_values)
  SELECT 'user_product_access', p_operation, p_user_id,
    CASE WHEN p_actor->>'type' = 'user' THEN (p_actor->>'id')::uuid END,
    CASE WHEN p_operation = 'DELETE' THEN d.entry END, CASE WHEN p_operation <> 'DELETE' THEN d.entry END
  FROM (SELECT jsonb_build_object('product_id', p_product_id, 'action', p_action, 'actor', p_actor) AS entry) d;
$$;

REVOKE ALL ON FUNCTION public.audit_bundle_component(text, text, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_bundle_component(text, text, uuid, uuid, jsonb) TO service_role;

-- One component of a bundle granted by hand. A subscription-owned access is only linked, not changed.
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

REVOKE ALL ON FUNCTION public.grant_manual_bundle_component(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_manual_bundle_component(uuid, uuid, uuid) TO service_role;

-- After a bundle access granted by hand was revoked or its end changed: its components follow their sources.
-- A revoke removes a component nothing else gives.
CREATE OR REPLACE FUNCTION public.sync_manual_bundle_components(p_user_id uuid, p_access_ids uuid[], p_action text, p_actor jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; e record; after_end timestamptz;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  FOR a IN SELECT * FROM public.user_product_access WHERE user_id = p_user_id AND id = ANY (p_access_ids)
    ORDER BY product_id FOR UPDATE LOOP
    SELECT * INTO e FROM public.access_entitled_end(p_user_id, a.product_id, NULL);
    IF p_action = 'revoke' AND NOT e.live AND NOT e.manual_set AND a.independent_access IS NULL
       AND a.subscription_id IS NULL AND a.transfer_transaction_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.standing_access_orders(p_user_id, a.product_id, NULL))
       AND NOT EXISTS (SELECT 1 FROM public.bundle_manual_components m WHERE m.component_access_id = a.id)
       AND NOT EXISTS (SELECT 1 FROM public.payment_disputes d WHERE NOT d.closed
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = a.id::text)) THEN
      DELETE FROM public.user_product_access WHERE id = a.id;
      PERFORM public.audit_bundle_component('DELETE', 'admin_revoke_bundle_component', p_user_id, a.product_id, p_actor);
    ELSE
      PERFORM public.recompute_product_access(p_user_id, a.product_id);
      SELECT access_expires_at INTO after_end FROM public.user_product_access WHERE id = a.id;
      IF after_end IS DISTINCT FROM a.access_expires_at THEN
        PERFORM public.audit_bundle_component('UPDATE', 'admin_' || p_action || '_bundle_component', p_user_id, a.product_id, p_actor);
      END IF;
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.sync_manual_bundle_components(uuid, uuid[], text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_manual_bundle_components(uuid, uuid[], text, jsonb) TO service_role;

-- A subscription that owned a component of a bundle granted by hand has ended (W468a): the access leaves the
-- subscription and its end is recomputed from its sources, so the bundle term and the subscription's paid period
-- both count. Returns false when no bundle links the access: the webhook handler then ends it as before.
CREATE OR REPLACE FUNCTION public.release_subscription_bundle_component(p_access_id uuid, p_subscription_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; previous text := current_setting('sellf.access_recompute', true);
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  SELECT * INTO a FROM public.user_product_access WHERE id = p_access_id AND subscription_id = p_subscription_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.bundle_manual_components m WHERE m.component_access_id = a.id) THEN
    RETURN false;
  END IF;
  PERFORM set_config('sellf.access_recompute', 'on', true);
  UPDATE public.user_product_access SET subscription_id = NULL WHERE id = a.id;
  PERFORM set_config('sellf.access_recompute', coalesce(previous, ''), true);
  PERFORM public.recompute_product_access(a.user_id, a.product_id);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.release_subscription_bundle_component(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_subscription_bundle_component(uuid, uuid) TO service_role;

-- A database that ran an earlier build of this file has the 3-argument version;
-- next to the 5-argument one every 3-argument call would be ambiguous.
DROP FUNCTION IF EXISTS public.grant_bundle_components(uuid, uuid, uuid);

CREATE OR REPLACE FUNCTION public.grant_bundle_components(p_user_id uuid, p_bundle_id uuid, p_transaction_id uuid DEFAULT NULL::uuid, p_bundle_access_id uuid DEFAULT NULL::uuid, p_missing_only boolean DEFAULT false) RETURNS integer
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
    CONTINUE WHEN p_missing_only AND EXISTS (
      SELECT 1 FROM public.user_product_access a WHERE a.user_id = p_user_id AND a.product_id = comp_rec.component_product_id);
    BEGIN
      -- Grants the component regardless of is_active (an inactive component is a SUCCESS).
      IF p_bundle_access_id IS NULL THEN
        comp_result := public.grant_bundle_component_access(p_user_id, comp_rec.component_product_id);
      ELSE
        comp_result := public.grant_manual_bundle_component(p_user_id, comp_rec.component_product_id, p_bundle_access_id);
      END IF;
      IF COALESCE((comp_result->>'success')::boolean, false) THEN
        granted := granted + 1;
      ELSE
        -- Not log_admin_action: a free claim would spend the buyer's hourly limit.
        INSERT INTO public.admin_actions(admin_id, action, target_type, target_id, details)
          VALUES (auth.uid(), 'bundle_component_grant_failure', 'bundle_items', p_bundle_id::text,
            jsonb_build_object('severity', 'ERROR', 'user_id', p_user_id,
              'component_product_id', comp_rec.component_product_id,
              'error', comp_result->>'error',
              'function_name', 'grant_bundle_components'));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- One bad component must not block the rest of the bundle; logging can never escape this loop.
      BEGIN
        INSERT INTO public.admin_actions(admin_id, action, target_type, target_id, details)
          VALUES (auth.uid(), 'bundle_component_grant_failure', 'bundle_items', p_bundle_id::text,
            jsonb_build_object('severity', 'ERROR', 'user_id', p_user_id,
              'component_product_id', comp_rec.component_product_id,
              'error_code', SQLSTATE, 'error_message', SQLERRM,
              'function_name', 'grant_bundle_components'));
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END;
  END LOOP;
  RETURN granted;
END $$;

REVOKE EXECUTE ON FUNCTION public.grant_bundle_components(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_bundle_components(uuid, uuid, uuid, uuid, boolean) TO service_role;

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
        PERFORM public.revoke_order_licenses(a.product_id, ARRAY['access_' || a.id::text]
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
      WHEN a.access_expires_at IS NULL THEN NULL
      WHEN a.access_expires_at > now() THEN a.access_expires_at
      ELSE (SELECT CASE WHEN count(*) = 0 THEN a.access_expires_at WHEN bool_or(i->>'access_expires_at' IS NULL) THEN NULL
          ELSE max((i->>'access_expires_at')::timestamptz) END
        FROM public.payment_disputes d, jsonb_array_elements(d.account_access) i
        WHERE ((NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)) OR d.stripe_dispute_id = p_dispute_id) AND i->>'id' = a.id::text
          AND coalesce(i->>'subscription_id', s.id::text) = s.id::text) END AS ends FROM public.subscriptions s
    WHERE s.user_id = p_user_id AND s.product_id = p_product_id
      AND ((s.status IN ('active', 'trialing', 'past_due') AND (a.subscription_id = s.id OR a.subscription_id IS NULL)
          AND (s.current_period_end IS NULL OR s.current_period_end > now()))
        OR (s.status = 'canceled' AND s.paid_access_expires_at > now()))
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

CREATE OR REPLACE FUNCTION public.retain_independent_access() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  changed boolean := TG_OP = 'UPDATE' AND (NEW.access_expires_at IS DISTINCT FROM OLD.access_expires_at
    OR NEW.access_duration_days IS DISTINCT FROM OLD.access_duration_days);
  was_set boolean := TG_OP = 'UPDATE' AND OLD.independent_access->>'kind' = 'set';
  manual boolean := TG_OP = 'UPDATE' AND current_setting('sellf.grant_source', true) = 'manual';
  by_order boolean := nullif(current_setting('sellf.paid_order', true), '') IS NOT NULL
    OR nullif(current_setting('sellf.transfer_order', true), '') IS NOT NULL
    OR nullif(current_setting('sellf.transfer_payment', true), '') IS NOT NULL;
BEGIN
  IF current_setting('sellf.access_recompute', true) = 'on' OR current_setting('sellf.manual_bundle', true) = 'on' THEN RETURN NEW; END IF;
  IF manual THEN NEW.grant_source := 'manual'; END IF;
  IF (changed OR manual) AND NEW.version IS NOT DISTINCT FROM OLD.version AND NOT by_order
    AND (manual OR (NEW.subscription_id IS NULL AND OLD.subscription_id IS NULL))
    AND coalesce(current_setting('sellf.grant_source', true), '') NOT IN ('purchase', 'bundle', 'free') THEN
    NEW.independent_access := public.access_independent_grant('set', CASE WHEN OLD.access_expires_at <= now() THEN now()
        ELSE coalesce((OLD.independent_access->>'grantedAt')::timestamptz, OLD.access_granted_at) END,
      NEW.access_expires_at, NEW.version);
  ELSIF NEW.subscription_id IS NULL AND NEW.transfer_transaction_id IS NULL AND NOT by_order
    AND (current_setting('sellf.grant_source', true) IN ('purchase', 'bundle', 'free') OR manual
      OR (TG_OP = 'INSERT' AND NEW.grant_source IN ('free', 'manual')))
    AND (TG_OP = 'INSERT' OR changed OR NOT manual) THEN
    IF TG_OP = 'INSERT' OR OLD.access_expires_at <= now()
      OR (NEW.access_expires_at IS NULL AND (OLD.access_expires_at IS NOT NULL
        OR current_setting('sellf.independent_permanent', true) = 'true')) THEN
      NEW.independent_access := public.access_independent_grant(CASE WHEN was_set THEN 'set' ELSE 'add' END, NEW.access_granted_at,
        NEW.access_expires_at, CASE WHEN was_set THEN (OLD.independent_access->>'version')::integer ELSE NEW.version END);
    ELSIF OLD.access_expires_at IS NOT NULL AND NEW.access_expires_at > OLD.access_expires_at THEN
      NEW.independent_access := public.access_independent_grant(CASE WHEN was_set THEN 'set' ELSE 'add' END,
        CASE WHEN OLD.independent_access IS NULL OR (OLD.independent_access->>'expiresAt')::timestamptz <= now() THEN now()
          ELSE coalesce((OLD.independent_access->>'grantedAt')::timestamptz, OLD.access_granted_at) END,
        CASE WHEN OLD.independent_access IS NOT NULL AND OLD.independent_access->>'expiresAt' IS NULL THEN NULL
          ELSE greatest(now(), (OLD.independent_access->>'expiresAt')::timestamptz)
            + (NEW.access_expires_at - OLD.access_expires_at) END,
        CASE WHEN was_set THEN (OLD.independent_access->>'version')::integer ELSE NEW.version END);
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.grant_source IN ('free', 'manual') AND OLD.independent_access IS NULL THEN
    -- A free or manual grant that is not yet recorded (e.g. before an order changes the row) stays an added period.
    NEW.independent_access := public.access_independent_grant('add', OLD.access_granted_at, OLD.access_expires_at, OLD.version);
  END IF;
  RETURN NEW;
END $$;

-- ===== W465b: consent mode ("Banner from your site") and one audited save of the integrations config =====
-- consent_provider picks who asks the visitor for consent: the Sellf banner or the seller's own consent system,
-- whose settings (adapter, parsed banner code, mapping) live in external_consent. Every save of the config, from the
-- panel or the API, goes through update_integrations_config: one row update and its audit_log entry in one
-- transaction, with secrets redacted. Switching to the external mode or changing its settings needs the
-- external-consent feature (the app passes p_external_consent_allowed); a running external mode keeps working and
-- going back to the Sellf banner is always allowed.

ALTER TABLE public.integrations_config
  ADD COLUMN consent_provider text DEFAULT 'sellf' NOT NULL,
  ADD COLUMN external_consent jsonb,
  ADD CONSTRAINT integrations_config_consent_provider_check CHECK (consent_provider = ANY (ARRAY['sellf'::text, 'external'::text])),
  ADD CONSTRAINT integrations_config_external_consent_check CHECK (
    (consent_provider = 'sellf' OR external_consent IS NOT NULL)
    AND (external_consent IS NULL OR jsonb_typeof(external_consent) = 'object'));

COMMENT ON COLUMN public.integrations_config.consent_provider IS 'Who asks for cookie consent: sellf (built-in banner) or external (the seller''s consent system, settings in external_consent)';
COMMENT ON COLUMN public.integrations_config.external_consent IS 'External consent settings: adapter, parsed banner scripts, category mapping; validated by the app (externalConsentSchema)';

DROP TABLE public.custom_scripts;

CREATE OR REPLACE FUNCTION public.get_public_integrations_config() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  config_record RECORD;
BEGIN
  SELECT * INTO config_record FROM public.integrations_config WHERE id = 1;

  RETURN jsonb_build_object(
    'gtm_container_id', config_record.gtm_container_id,
    'gtm_server_container_url', config_record.gtm_server_container_url,
    'facebook_pixel_id', config_record.facebook_pixel_id,
    'fb_capi_enabled', COALESCE(config_record.fb_capi_enabled, false),
    'conversion_tracking_mode', COALESCE(config_record.conversion_tracking_mode, 'strict'),
    'umami_website_id', config_record.umami_website_id,
    'umami_script_url', config_record.umami_script_url,
    'cookie_consent_enabled', config_record.cookie_consent_enabled,
    'consent_logging_enabled', config_record.consent_logging_enabled,
    'consent_provider', COALESCE(config_record.consent_provider, 'sellf'),
    'external_consent', CASE WHEN config_record.consent_provider = 'external' THEN config_record.external_consent END
  );
END;
$$;

CREATE FUNCTION public.update_integrations_config(p_values jsonb, p_actor uuid, p_api_key_id uuid DEFAULT NULL::uuid, p_external_consent_allowed boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  editable constant text[] := ARRAY['gtm_container_id','gtm_server_container_url','gtm_ss_enabled','google_ads_conversion_id',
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
      gtm_ss_enabled = nxt.gtm_ss_enabled, google_ads_conversion_id = nxt.google_ads_conversion_id,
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

-- API keys: the integrations config can be read with its own scope; existing keys keep their scope snapshot.
ALTER TABLE public.api_keys ALTER COLUMN scopes SET DEFAULT jsonb_build_array('products:read', 'products:write', 'users:read',
  'users:write', 'coupons:read', 'coupons:write', 'analytics:read', 'payments:read', 'payments:write', 'payments:refund',
  'webhooks:read', 'webhooks:write', 'integrations:read', 'integrations:write', 'refund-requests:read', 'refund-requests:write', 'templates:read',
  'templates:write', 'templates:activate', 'system:read', 'system:write', 'licenses:read', 'licenses:write', 'imports:read',
  'imports:write');

-- W467v-3: the callback asks whose account an unused email-link token belongs to, without spending it,
-- so a browser signed in as ANOTHER account gets the sign-in button instead of a silent redirect.
-- Holding the token already lets its holder sign in as that account, so the answer reveals nothing new.
-- NULL when the token was used or replaced by a newer one (or never issued). An expired token keeps its
-- row, so it still answers with the account; only the sign-in itself refuses it.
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
  'Account an unused email-link token belongs to (NULL when used, replaced by a newer one or unknown; an expired token still answers); service_role only. W467v-3.';

REVOKE ALL ON FUNCTION public.email_link_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_link_account(text) TO service_role;
