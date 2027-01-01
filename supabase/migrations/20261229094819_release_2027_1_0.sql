-- Sellf 2027.1.0
-- Requires the updater shipped with 2026.11.0 or later.
-- One file per release: fix packages append their area section below (CREATE OR REPLACE for functions).
SELECT 1;

-- ===== Products: version check, courses, paid access renewal =====
-- Product version check: a write of a product gets a later updated_at, and product_data may carry
-- expected_updated_at, the version the caller read. Purchases also write the product row (sale counter,
-- Stripe references); a write of those alone keeps the version.

CREATE FUNCTION public.set_product_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  purchase_columns constant text[] := ARRAY['sale_quantity_sold', 'stripe_price_id', 'stripe_product_id'];
  -- Set by triggers, not by the writer.
  derived constant text[] := ARRAY['updated_at', 'webhook_revision'];
BEGIN
  IF (NEW.sale_quantity_sold, NEW.stripe_price_id, NEW.stripe_product_id)
       IS DISTINCT FROM (OLD.sale_quantity_sold, OLD.stripe_price_id, OLD.stripe_product_id)
     AND to_jsonb(NEW) - purchase_columns - derived = to_jsonb(OLD) - purchase_columns - derived THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.set_product_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_product_updated_at() TO service_role;

DROP TRIGGER update_products_updated_at ON public.products;
CREATE TRIGGER update_products_updated_at BEFORE UPDATE ON public.products
    FOR EACH ROW EXECUTE FUNCTION public.set_product_updated_at();

CREATE OR REPLACE FUNCTION public.mutate_product_with_audit(operation_param text, product_data jsonb, product_id uuid, actor_id uuid) RETURNS SETOF public.products
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
  before_row public.products;
  after_row public.products;
  columns_sql text;
  sessions jsonb := product_data->'sessions';
  session_json jsonb; tier_json jsonb; sid uuid; tid uuid;
  kept_sessions uuid[] := '{}'; kept_tiers uuid[]; before_sessions jsonb;
  expected_version text := product_data->>'expected_updated_at';

BEGIN
  -- Only the server supplies the actor, after session or API-key authentication.
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = actor_id) THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE = '42501';
  END IF;
  IF operation_param NOT IN ('INSERT', 'UPDATE', 'DELETE') OR operation_param IS NULL
     OR product_data IS NULL OR jsonb_typeof(product_data) <> 'object' THEN
    RAISE EXCEPTION 'Invalid product mutation' USING ERRCODE = '22023';
  END IF;
  -- expected_updated_at is a write condition, not a column.
  product_data := product_data - 'sessions' - 'expected_updated_at';
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(product_data) AS k(name)
    WHERE name IN ('id', 'created_at', 'updated_at') OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = 'public.products'::regclass AND attname = k.name
        AND attnum > 0 AND NOT attisdropped
    )
  ) THEN
    RAISE EXCEPTION 'Invalid product fields' USING ERRCODE = '22023';
  END IF;

  IF operation_param IN ('UPDATE', 'DELETE') THEN
    SELECT * INTO before_row FROM public.products WHERE id = product_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002';
    END IF;
    -- Compared under the row lock, before any write. Content of a course (sections) changes only with a version.
    IF expected_version IS NOT NULL THEN
      IF before_row.updated_at IS DISTINCT FROM expected_version::timestamptz THEN
        RAISE EXCEPTION 'Product changed' USING ERRCODE = '55000', DETAIL = 'stale_product';
      END IF;
    ELSIF product_data ?| ARRAY['renewal_enabled','renewal_price','renewal_duration_days','renewal_after_sale']
       OR product_data ? 'content_config'
        AND coalesce(before_row.content_config->'sections', '[]') NOT IN ('[]', 'null')
        AND product_data->'content_config' IS DISTINCT FROM before_row.content_config THEN
      RAISE EXCEPTION 'Product version required' USING ERRCODE = '55000', DETAIL = 'version_required';
    END IF;
  END IF;

  IF sessions IS NOT NULL THEN
    IF jsonb_typeof(sessions) <> 'array' OR jsonb_array_length(sessions) > 50 THEN
      RAISE EXCEPTION 'Invalid sessions' USING ERRCODE = '23514';
    END IF;
    SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]') INTO before_sessions FROM public.product_sessions s WHERE s.product_id = mutate_product_with_audit.product_id;
    FOR sid IN SELECT id FROM public.product_sessions WHERE product_sessions.product_id = mutate_product_with_audit.product_id ORDER BY id LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended(sid::text, 0));
    END LOOP;
  END IF;

  SELECT string_agg(format('%I', name), ', ' ORDER BY name)
    INTO columns_sql FROM jsonb_object_keys(product_data) AS k(name);
  IF operation_param = 'INSERT' THEN
    IF columns_sql IS NULL THEN
      RAISE EXCEPTION 'Product fields required' USING ERRCODE = '22023';
    END IF;
    EXECUTE format(
      'INSERT INTO public.products (%s) SELECT %s FROM jsonb_populate_record(NULL::public.products, $1) RETURNING *',
      columns_sql, columns_sql
    ) INTO after_row USING product_data;
  ELSIF operation_param = 'UPDATE' THEN
    IF columns_sql IS NULL THEN
      UPDATE public.products SET updated_at = now() WHERE id = product_id RETURNING * INTO after_row;
    ELSE
      EXECUTE format(
        'UPDATE public.products SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::public.products, $1)) WHERE id = $2 RETURNING *',
        columns_sql, columns_sql
      ) INTO after_row USING product_data, product_id;
    END IF;
  ELSE
    DELETE FROM public.products WHERE id = product_id;
  END IF;

  IF sessions IS NOT NULL AND operation_param <> 'DELETE' THEN
    FOR session_json IN SELECT value FROM jsonb_array_elements(sessions) LOOP
      sid := coalesce((session_json->>'id')::uuid, gen_random_uuid());
      IF sid = ANY(kept_sessions) THEN RAISE EXCEPTION 'Duplicate session' USING ERRCODE = '23514'; END IF;
      kept_sessions := array_append(kept_sessions, sid);
      IF jsonb_typeof(session_json->'tiers') IS DISTINCT FROM 'array'
        OR jsonb_array_length(session_json->'tiers') NOT BETWEEN 1 AND 50
        OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=coalesce(session_json->>'timezone','Europe/Warsaw')) THEN
        RAISE EXCEPTION 'Invalid session or tiers' USING ERRCODE = '23514';
      END IF;
      INSERT INTO public.product_sessions(id, product_id, starts_at, ends_at, timezone, title, venue, online_url, extra_days, capacity, sales_open, sort)
      VALUES(sid, after_row.id, (session_json->>'starts_at')::timestamptz, (session_json->>'ends_at')::timestamptz,
        coalesce(session_json->>'timezone','Europe/Warsaw'), session_json->>'title', session_json->>'venue', session_json->>'online_url',
        session_json->>'extra_days', (session_json->>'capacity')::integer, coalesce((session_json->>'sales_open')::boolean,true), coalesce((session_json->>'sort')::integer,0))
      ON CONFLICT(id) DO UPDATE SET starts_at=EXCLUDED.starts_at, ends_at=EXCLUDED.ends_at, timezone=EXCLUDED.timezone,
        title=EXCLUDED.title, venue=EXCLUDED.venue, online_url=EXCLUDED.online_url, extra_days=EXCLUDED.extra_days,
        capacity=EXCLUDED.capacity, sales_open=EXCLUDED.sales_open, sort=EXCLUDED.sort
      WHERE product_sessions.product_id=after_row.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid session ID' USING ERRCODE='23514'; END IF;
      UPDATE public.product_price_tiers SET sort=-sort-1 WHERE session_id=sid;
      kept_tiers := '{}';
      FOR tier_json IN SELECT value FROM jsonb_array_elements(session_json->'tiers') LOOP
        tid := coalesce((tier_json->>'id')::uuid,gen_random_uuid());
        IF tid = ANY(kept_tiers) OR (tier_json->>'sort')::integer < 0 THEN RAISE EXCEPTION 'Invalid tier' USING ERRCODE='23514'; END IF;
        kept_tiers := array_append(kept_tiers,tid);
        INSERT INTO public.product_price_tiers(id,session_id,label,price,seats,sale_ends_at,sort)
        VALUES(tid,sid,tier_json->>'label',(tier_json->>'price')::numeric,(tier_json->>'seats')::integer,
          (tier_json->>'sale_ends_at')::timestamptz,(tier_json->>'sort')::integer)
        ON CONFLICT(id) DO UPDATE SET label=EXCLUDED.label,price=EXCLUDED.price,seats=EXCLUDED.seats,sale_ends_at=EXCLUDED.sale_ends_at,sort=EXCLUDED.sort
        WHERE product_price_tiers.session_id=sid;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid tier ID' USING ERRCODE='23514'; END IF;
      END LOOP;
      DELETE FROM public.product_price_tiers WHERE session_id=sid AND NOT(id=ANY(kept_tiers));
    END LOOP;
    DELETE FROM public.product_sessions WHERE product_sessions.product_id=after_row.id AND NOT(id=ANY(kept_sessions));
  END IF;

  INSERT INTO public.audit_log (table_name, operation, old_values, new_values, user_id, performed_by)
  VALUES (
    'products', operation_param,
    CASE WHEN operation_param <> 'INSERT' THEN to_jsonb(before_row) || CASE WHEN sessions IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('sessions',before_sessions) END END,
    CASE WHEN operation_param <> 'DELETE' THEN to_jsonb(after_row) || CASE WHEN sessions IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('sessions',sessions) END END,
    actor_id, actor_id
  );
  RETURN NEXT CASE WHEN operation_param = 'DELETE' THEN before_row ELSE after_row END;
END;
$_$;

-- Private product settings for a new period after access expires.
ALTER TABLE public.products
  ADD COLUMN renewal_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN renewal_price numeric,
  ADD COLUMN renewal_duration_days integer,
  ADD COLUMN renewal_after_sale boolean NOT NULL DEFAULT false;

CREATE FUNCTION public.validate_product_renewal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE amount numeric; factor integer;
BEGIN
  IF NOT NEW.renewal_enabled THEN RETURN NEW; END IF;
  IF NEW.product_type <> 'one_time' OR NEW.event_mode OR NEW.allow_custom_price OR NEW.is_bundle
    OR NEW.checkout_template = 'tip-jar'
    OR NEW.checkout_profile @? '$.modules[*] ? (@.id == "participants" || (@.id == "quantity" && (@.min != 1 || @.max != 1)))' THEN
    RAISE EXCEPTION 'renewal_enabled' USING ERRCODE = '23514';
  END IF;
  IF NEW.auto_grant_duration_days IS NULL OR NEW.auto_grant_duration_days NOT BETWEEN 1 AND 3650 THEN
    RAISE EXCEPTION 'renewal_enabled requires auto_grant_duration_days' USING ERRCODE = '23514';
  END IF;
  IF NEW.renewal_duration_days NOT BETWEEN 1 AND 3650 THEN
    RAISE EXCEPTION 'renewal_duration_days' USING ERRCODE = '23514';
  END IF;
  factor := public.currency_minor_factor(NEW.currency);
  -- An inherited sale price must work even while the sale is over: a refund or a counter reset reopens it.
  FOREACH amount IN ARRAY ARRAY[coalesce(NEW.renewal_price, NEW.price),
    CASE WHEN NEW.renewal_price IS NULL AND NEW.sale_price > 0 THEN NEW.sale_price END]
  LOOP
    IF amount NOT BETWEEN public.currency_minimum_charge(NEW.currency) AND 99999999
       OR trunc(amount * factor) <> amount * factor THEN
      RAISE EXCEPTION 'renewal_price' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_product_renewal() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_product_renewal() TO service_role;
-- Settings only: sales, refunds and counter resets must never fail here.
CREATE TRIGGER validate_product_renewal BEFORE INSERT OR UPDATE OF renewal_enabled, renewal_price,
  renewal_duration_days, product_type, event_mode, allow_custom_price, is_bundle, checkout_template, checkout_profile,
  auto_grant_duration_days, currency, price, sale_price ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.validate_product_renewal();

CREATE FUNCTION private.renewal_access(p_user_id uuid, p_product_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.user_product_access; e record;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id AND email_confirmed_at IS NOT NULL) THEN
    RETURN jsonb_build_object('reason','unauthenticated');
  END IF;
  SELECT * INTO a FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('reason','no_access'); END IF;
  IF a.access_expires_at IS NULL OR a.access_expires_at > now() THEN
    RETURN jsonb_build_object('reason','active');
  END IF;
  -- A dispute opened after expiry may only identify the grant in the order term.
  IF EXISTS (
    SELECT 1 FROM public.payment_disputes d JOIN public.payment_transactions t ON t.id = d.transaction_id
    WHERE NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)
      AND (d.account_access @> jsonb_build_array(jsonb_build_object('id',a.id))
        OR t.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'accessId' = a.id::text)
  ) THEN RETURN jsonb_build_object('reason','disputed'); END IF;
  SELECT * INTO e FROM public.access_entitled_end(p_user_id, p_product_id, NULL);
  IF e.live THEN RETURN jsonb_build_object('reason','active'); END IF;
  IF e.live IS DISTINCT FROM false OR e.ends IS NULL OR NOT isfinite(e.ends) OR e.ends > now()
    OR NOT isfinite(a.access_granted_at) OR a.access_granted_at >= now()
    -- A refund can clamp the displayed deadline to the last grant start. Only an earlier
    -- independently entitled period can then qualify, never a zero-length grant alone.
    OR (a.access_expires_at <= a.access_granted_at AND e.ends >= a.access_granted_at) THEN
    RETURN jsonb_build_object('reason','no_source');
  END IF;
  -- A transfer still awaiting payment is no source on its own; a paid order or a grant by hand is.
  IF a.independent_access IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.bundle_manual_components WHERE component_access_id = a.id)
    AND (SELECT bool_and(status = 'awaiting_payment') FROM public.payment_transactions
      WHERE id IN (SELECT public.standing_access_orders(p_user_id, p_product_id, a.transfer_transaction_id))
        AND access_terms->(p_user_id::text || ':' || p_product_id::text)->>'accessId' = a.id::text) THEN
    RETURN jsonb_build_object('reason','payment_pending');
  END IF;
  RETURN jsonb_build_object('access_id',a.id, 'access_version',a.version);
END $$;
REVOKE ALL ON FUNCTION private.renewal_access(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.access_renewal_offer(p_user_id uuid, p_product_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.products; grant_ref jsonb; amount numeric;
BEGIN
  grant_ref := private.renewal_access(p_user_id,p_product_id);
  IF grant_ref ? 'reason' THEN RETURN grant_ref; END IF;
  SELECT * INTO p FROM public.products WHERE id = p_product_id;
  IF NOT FOUND OR NOT p.is_active OR p.archived_at IS NOT NULL OR p.available_from > now() THEN
    RETURN jsonb_build_object('reason','unavailable');
  END IF;
  IF NOT p.renewal_enabled THEN RETURN jsonb_build_object('reason','disabled'); END IF;
  IF p.available_until <= now() AND NOT p.renewal_after_sale THEN
    RETURN jsonb_build_object('reason','sale_ended');
  END IF;
  -- While anyone can still claim it for free, nothing is sold.
  IF p.price = 0 AND (p.available_until IS NULL OR p.available_until > now()) AND NOT public.is_sale_price_active(
    p.sale_price, p.sale_price_until, p.sale_quantity_limit, p.sale_quantity_sold) THEN
    RETURN jsonb_build_object('reason','free_available');
  END IF;
  amount := coalesce(p.renewal_price, CASE WHEN public.is_sale_price_active(p.sale_price, p.sale_price_until,
    p.sale_quantity_limit, p.sale_quantity_sold) THEN p.sale_price ELSE p.price END);
  RETURN grant_ref || jsonb_build_object('currency',upper(p.currency),
    'unit_price',amount, 'duration_days',coalesce(p.renewal_duration_days, p.auto_grant_duration_days));
END $$;
REVOKE ALL ON FUNCTION public.access_renewal_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_renewal_offer(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_order_product_access(p_transaction_id uuid, p_user_id uuid, p_product_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE t public.payment_transactions; current_access public.user_product_access; e record; removed integer;
  saved_context text := current_setting('sellf.event_context',true);
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id;
  IF NOT FOUND OR p_user_id IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.payment_disputes d
  WHERE NOT d.closed AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item
    WHERE item->>'user_id' = p_user_id::text AND item->>'product_id' = p_product_id::text)
  ORDER BY d.stripe_dispute_id FOR UPDATE;
  SELECT * INTO current_access FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- The access.updated event names this order and the refund (or the caller's own reason, e.g. a cancellation).
  PERFORM set_config('sellf.event_context',(jsonb_build_object('reason',CASE WHEN t.status='cancelled' THEN 'order_cancelled' ELSE 'payment_refunded' END)
    ||coalesce(nullif(saved_context,'')::jsonb,'{}')
    ||jsonb_build_object('sourceOrder',jsonb_build_object('id',t.id,'orderNumber',t.order_number)))::text,true);
  SELECT * INTO e FROM public.access_entitled_end(p_user_id, p_product_id, NULL);
  -- Keep a valid earlier period on the same row for a later renewal.
  IF NOT e.live AND NOT e.manual_set
    AND NOT (e.ends IS NOT NULL AND isfinite(e.ends) AND EXISTS (
      SELECT 1 FROM public.products WHERE id = p_product_id AND renewal_enabled))
    AND NOT EXISTS (SELECT 1 FROM public.payment_disputes d
    WHERE NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = current_access.id::text)) THEN
    DELETE FROM public.user_product_access WHERE id = current_access.id;
    GET DIAGNOSTICS removed = ROW_COUNT;
  ELSE
    PERFORM public.recompute_product_access(p_user_id, p_product_id, NULL, t.id);
  END IF;
  PERFORM set_config('sellf.event_context',coalesce(saved_context,''),true);
  RETURN coalesce(removed, 0) > 0;
END $$;

-- An end moved to the past is already announced by access.updated, also when an earlier end was notified before.
CREATE OR REPLACE FUNCTION public.recompute_product_access(p_user_id uuid, p_product_id uuid, p_dispute_id text DEFAULT NULL::text, p_release_order uuid DEFAULT NULL::uuid) RETURNS TABLE(access_id uuid, expires_before timestamp with time zone, expires_after timestamp with time zone, live boolean, manual_set boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; e record; target timestamptz; paused timestamptz; released public.payment_transactions;
  previous text := current_setting('sellf.access_recompute', true);
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.payment_disputes d
  WHERE NOT d.closed AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item
    WHERE item->>'user_id' = p_user_id::text AND item->>'product_id' = p_product_id::text)
  ORDER BY d.stripe_dispute_id FOR UPDATE;
  SELECT * INTO a FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO released FROM public.payment_transactions WHERE id = p_release_order;
  SELECT * INTO e FROM public.access_entitled_end(p_user_id, p_product_id, p_dispute_id);
  SELECT max(d.suspended_at) INTO paused FROM public.payment_disputes d
  WHERE NOT d.closed AND NOT public.dispute_kept_by_seller(d.status)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = a.id::text);
  target := CASE WHEN e.live THEN e.ends
    WHEN a.access_expires_at IS NOT NULL AND a.access_expires_at <= now() THEN a.access_expires_at
    WHEN paused IS NOT NULL THEN greatest(paused, a.access_granted_at)
    ELSE greatest(least(coalesce(e.ends, now()), now()), a.access_granted_at) END;
  IF target IS DISTINCT FROM a.access_expires_at OR a.subscription_id = released.subscription_id
    OR a.transfer_transaction_id = released.id THEN
    PERFORM set_config('sellf.access_recompute', 'on', true);
    UPDATE public.user_product_access SET access_expires_at = target,
      expiry_notified_at = CASE WHEN target IS NOT DISTINCT FROM a.access_expires_at THEN expiry_notified_at
        WHEN target IS NULL OR target > now() THEN NULL ELSE now() END,
      subscription_id = CASE WHEN subscription_id = released.subscription_id THEN NULL ELSE subscription_id END,
      transfer_transaction_id = CASE WHEN transfer_transaction_id = released.id THEN NULL ELSE transfer_transaction_id END
    WHERE id = a.id;
    PERFORM set_config('sellf.access_recompute', coalesce(previous, ''), true);
  END IF;
  RETURN QUERY SELECT a.id, a.access_expires_at, target, e.live, e.manual_set;
END $$;

-- Access renewal checkout
CREATE UNIQUE INDEX one_pending_renewal ON public.payment_transactions
  ((metadata->'sellf_renewal'->>'access_id'), (metadata->'sellf_renewal'->>'access_version'))
  WHERE status='pending' AND metadata ? 'sellf_renewal';

CREATE FUNCTION private.lock_renewal_access(uid uuid, pid uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.payment_disputes d JOIN public.payment_transactions t ON t.id=d.transaction_id
    WHERE NOT d.closed AND (EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) item
      WHERE item->>'user_id'=uid::text AND item->>'product_id'=pid::text)
      OR t.access_terms ? (uid::text || ':' || pid::text))
    ORDER BY d.stripe_dispute_id FOR UPDATE OF d;
  PERFORM 1 FROM public.user_product_access WHERE user_id=uid AND product_id=pid FOR UPDATE;
END $$;
REVOKE ALL ON FUNCTION private.lock_renewal_access(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public._place_order_without_event(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  priced jsonb;
  sale_mode text := coalesce(p_order->>'sales_mode', 'direct');
  provider text := coalesce(p_order->>'payment_provider', 'stripe');
  main_id uuid := (p_order->>'product_id')::uuid;
  currency_code text := upper(p_order->>'currency');
  -- A zero event order ('free') is priced, recorded and completed like an offline one.
  offline boolean := provider IN ('bank_transfer','free');
  existing_user uuid;
  fx jsonb;
  shop public.shop_config%ROWTYPE;
  cur public.sales_currencies%ROWTYPE;
BEGIN
  IF sale_mode = 'managed' THEN
    IF p_order->>'fx' IS NOT NULL THEN RAISE EXCEPTION 'managed_fx' USING ERRCODE = '22023'; END IF;
    IF provider <> 'stripe' OR NOT EXISTS (
      SELECT 1 FROM public.shop_config WHERE managed_payments_enabled FOR SHARE
    ) THEN RAISE EXCEPTION 'managed_payments_unavailable' USING ERRCODE = '22023'; END IF;
  END IF;
  priced := public._price_order_lines(p_order, p_lines);
  -- _price_order_lines holds shared locks on all products until commit.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) l
    JOIN public.products p ON p.id = (l->>'product_id')::uuid
    WHERE p.sales_mode <> sale_mode
  ) THEN RAISE EXCEPTION 'sales_mode_mismatch' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(priced->'fx') = 'object' THEN fx := priced->'fx'; END IF;
  -- A converted order needs conversion switched on, the order currency offered (the shop currency always is), and a rate
  -- that agrees with the shop settings: margin, fixed rate and age of the quote.
  IF fx IS NOT NULL THEN
    SELECT * INTO shop FROM public.shop_config LIMIT 1;
    SELECT * INTO cur FROM public.sales_currencies s WHERE s.currency = currency_code;
    IF shop.foreign_sales_mode IS DISTINCT FROM 'convert'
      OR NOT (currency_code = upper(shop.default_currency) OR coalesce(cur.enabled, false)) THEN
      RAISE EXCEPTION 'Currency not available for this shop' USING ERRCODE = '22023';
    END IF;
    IF (fx->>'fx_margin_bps')::integer IS DISTINCT FROM coalesce(cur.margin_bps, shop.fx_margin_bps) THEN
      RAISE EXCEPTION 'Order exchange margin does not match the shop settings' USING ERRCODE = '22023';
    END IF;
    IF fx->>'fx_source' = 'fixed' THEN
      IF cur.rate_mode IS DISTINCT FROM 'fixed' OR (fx->>'fx_rate_mid')::numeric IS DISTINCT FROM cur.fixed_rate
        OR fx->>'base_currency' IS DISTINCT FROM cur.fixed_rate_base THEN
        RAISE EXCEPTION 'Order fixed exchange rate does not match the shop settings' USING ERRCODE = '22023';
      END IF;
    ELSIF (fx->>'fx_rate_at')::timestamptz <= now() - interval '144 hours'
      OR (fx->>'fx_rate_at')::timestamptz > now() + interval '5 minutes' THEN
      RAISE EXCEPTION 'Order exchange rate is out of date' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.payment_transactions (
    sales_mode, payment_provider, pricing_snapshot_version, product_id, customer_email, user_id,
    session_id, stripe_payment_intent_id, coupon_id, livemode, status, amount, currency,
    order_details, metadata, custom_field_values, expires_at, tax_snapshot_status, net_total, tax_total,
    base_currency, base_amount, fx_rate, fx_rate_mid, fx_margin_bps, fx_source, fx_rate_at
  ) VALUES (
    sale_mode, provider, 1, main_id, p_order->>'customer_email', (p_order->>'user_id')::uuid,
    p_order->>'session_id', p_order->>'stripe_payment_intent_id', (p_order->>'coupon_id')::uuid,
    coalesce((p_order->>'livemode')::boolean, false), CASE WHEN offline THEN 'awaiting_payment' ELSE 'pending' END,
    (priced->>'charge')::numeric, currency_code, p_order->'order_details', coalesce(p_order->'metadata','{}'::jsonb),
    coalesce(p_order->'custom_field_values','{}'::jsonb), (p_order->>'expires_at')::timestamptz,
    CASE WHEN offline THEN 'local' ELSE 'none' END,
    CASE WHEN offline THEN (priced->>'net_sum')::numeric END, CASE WHEN offline THEN (priced->>'tax_sum')::numeric END,
    fx->>'base_currency', (fx->>'base_amount')::numeric, (fx->>'fx_rate')::numeric, (fx->>'fx_rate_mid')::numeric,
    (fx->>'fx_margin_bps')::integer, fx->>'fx_source', (fx->>'fx_rate_at')::timestamptz
  ) ON CONFLICT (session_id) DO NOTHING RETURNING * INTO tx;
  IF FOUND THEN
    PERFORM public._insert_order_lines(tx.id, currency_code, priced->'lines', offline);
  ELSE
    -- A retry may recover the same managed session, never replace its original cart.
    SELECT * INTO tx FROM public.payment_transactions t
    WHERE (sale_mode = 'managed' OR t.metadata ? 'sellf_renewal')
      AND t.metadata->'sellf_renewal' IS NOT DISTINCT FROM p_order->'metadata'->'sellf_renewal'
      AND t.sales_mode = sale_mode AND t.session_id = p_order->>'session_id'
      AND t.product_id = main_id AND t.currency = currency_code AND t.amount = (priced->>'charge')::numeric
      AND t.user_id IS NOT DISTINCT FROM (p_order->>'user_id')::uuid
      AND t.customer_email = lower(trim(p_order->>'customer_email'))
      AND t.coupon_id IS NOT DISTINCT FROM (p_order->>'coupon_id')::uuid
      AND t.livemode = coalesce((p_order->>'livemode')::boolean, false)
    FOR UPDATE;
    IF NOT FOUND OR jsonb_array_length(p_lines) <> (SELECT count(*) FROM public.payment_line_items WHERE transaction_id = tx.id)
      OR EXISTS (
        SELECT product_id, order_bump_id, quantity, unit_price, discounted_total, access_duration_override
          FROM jsonb_populate_recordset(NULL::public.payment_line_items, p_lines)
        EXCEPT ALL
        SELECT product_id, order_bump_id, quantity, unit_price, discounted_total, access_duration_override
          FROM public.payment_line_items WHERE transaction_id = tx.id
      ) THEN RAISE EXCEPTION 'Order session already placed' USING ERRCODE = '23505'; END IF;
  END IF;
  IF offline AND tx.coupon_id IS NOT NULL THEN
    SELECT id INTO existing_user FROM auth.users WHERE lower(email) = lower(tx.customer_email) AND email_confirmed_at IS NOT NULL;
    PERFORM public._redeem_coupon_for_order(tx.coupon_id, tx.user_id, existing_user, tx.customer_email, tx.id);
  END IF;
  RETURN jsonb_build_object('success', true, 'transaction_id', tx.id, 'order_number', tx.order_number, 'amount', tx.amount);
END;
$$;


CREATE OR REPLACE FUNCTION public.place_order(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  event boolean; sid uuid; selected jsonb; tier jsonb; main jsonb; result jsonb;
  deadline timestamptz; q integer; txid uuid;
  renewal jsonb := p_order->'metadata'->'sellf_renewal';
  offer jsonb; conflict_name text; sale_kind text;
BEGIN
  PERFORM private.require_checkout_claim((p_order->>'user_id')::uuid, (p_order->>'product_id')::uuid, (p_order->>'checkout_claim')::uuid);
  SELECT event_mode INTO event FROM public.products WHERE id=(p_order->>'product_id')::uuid FOR SHARE;
  IF renewal IS NOT NULL THEN
    main := p_lines->0;
    IF jsonb_array_length(p_lines) IS DISTINCT FROM 1 OR main->>'item_type' IS DISTINCT FROM 'main_product'
      OR (main->>'quantity')::integer IS DISTINCT FROM 1 OR p_order->>'payment_provider' IS DISTINCT FROM 'stripe'
      OR p_order->>'coupon_id' IS NOT NULL OR p_order->>'fx' IS NOT NULL OR p_order->>'session_id' IS NULL
      OR p_order->'metadata'->>'repurchase' = 'true' THEN
      RAISE EXCEPTION 'Invalid renewal order' USING ERRCODE='22023';
    END IF;
    PERFORM private.lock_renewal_access((p_order->>'user_id')::uuid,(p_order->>'product_id')::uuid);
    offer := public.access_renewal_offer((p_order->>'user_id')::uuid,(p_order->>'product_id')::uuid);
    IF offer ? 'reason' THEN
      RETURN jsonb_build_object('success',false,'error','renewal_unavailable','reason',offer->>'reason');
    END IF;
    IF renewal IS DISTINCT FROM (offer - 'currency' - 'unit_price' - 'duration_days')
      OR p_order->>'currency' IS DISTINCT FROM offer->>'currency'
      OR main->'unit_price' IS DISTINCT FROM offer->'unit_price'
      OR main->'discounted_total' IS DISTINCT FROM offer->'unit_price'
      OR main->'access_duration_override' IS DISTINCT FROM offer->'duration_days' THEN
      RETURN jsonb_build_object('success',false,'error','renewal_changed','offer',offer);
    END IF;
    -- Only a price inherited from a running promotion takes a unit; a later promotion cannot claim or block this order.
    SELECT CASE WHEN sale_quantity_limit IS NULL THEN 'open' ELSE 'limited' END INTO sale_kind
      FROM public.products WHERE id=(p_order->>'product_id')::uuid AND renewal_price IS NULL
        AND public.is_sale_price_active(sale_price,sale_price_until,sale_quantity_limit,sale_quantity_sold);
    IF sale_kind IS NOT NULL THEN
      p_order := jsonb_set(p_order,'{metadata,sellf_renewal_sale}',to_jsonb(sale_kind));
    END IF;
    BEGIN
      RETURN public._place_order_without_event(p_order,p_lines);
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS conflict_name = CONSTRAINT_NAME;
      IF conflict_name <> 'one_pending_renewal' THEN RAISE; END IF;
      RETURN jsonb_build_object('success',false,'error','renewal_pending');
    END;
  END IF;
  IF NOT coalesce(event,false) THEN RETURN public._place_order_without_event(p_order,p_lines); END IF;
  -- Event sessions are sold in the product currency only.
  IF jsonb_exists(p_order, 'fx') AND jsonb_typeof(p_order->'fx') <> 'null' THEN
    RAISE EXCEPTION 'Invalid event order' USING ERRCODE='22023';
  END IF;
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
  IF p_order->>'payment_provider' IN ('bank_transfer','free') THEN deadline:=NULL; END IF;
  p_order := jsonb_set(p_order,'{expires_at}',coalesce(to_jsonb(deadline),'null'::jsonb));
  result := public._place_order_without_event(p_order,p_lines); txid := (result->>'transaction_id')::uuid;
  UPDATE public.payment_line_items SET session_id=sid, tier_id=(tier->>'id')::uuid,
    session_label=selected->>'title', session_starts_at=(selected->>'starts_at')::timestamptz
    WHERE transaction_id=txid AND item_type='main_product';
  INSERT INTO public.seat_reservations(session_id,tier_id,transaction_id,quantity,status,expires_at)
    VALUES (sid,(tier->>'id')::uuid,txid,q,'held',deadline);
  RETURN result;
END $$;


CREATE OR REPLACE FUNCTION public.begin_pending_order_update(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  priced jsonb;
  next_version integer;
  base_metadata jsonb;
  fx jsonb;
BEGIN
  IF jsonb_typeof(p_order) IS DISTINCT FROM 'object' OR coalesce(p_order->>'payment_provider', 'stripe') <> 'stripe'
    OR coalesce(p_order->>'session_id', '') = '' THEN
    RAISE EXCEPTION 'Invalid order payload' USING ERRCODE = '22023';
  END IF;
  fx := public._order_fx(p_order);
  SELECT * INTO tx FROM public.payment_transactions WHERE session_id = p_order->>'session_id' FOR UPDATE;
  -- Only an unpaid online order of the same product, buyer and currency; event orders hold seats
  -- for the ordered quantity and get a new session instead.
  IF NOT FOUND OR tx.status <> 'pending' OR tx.payment_provider <> 'stripe' OR tx.sales_mode = 'managed'
    OR tx.metadata ? 'sellf_renewal' OR p_order->'metadata' ? 'sellf_renewal'
    OR tx.product_id IS DISTINCT FROM (p_order->>'product_id')::uuid
    OR tx.user_id IS DISTINCT FROM (p_order->>'user_id')::uuid
    OR lower(tx.customer_email) IS DISTINCT FROM lower(trim(p_order->>'customer_email'))
    OR upper(tx.currency) IS DISTINCT FROM upper(p_order->>'currency')
    -- The rate is frozen at the first session: another rate (or none) means a new session.
    OR (fx - 'base_amount') IS DISTINCT FROM (CASE WHEN tx.fx_rate IS NOT NULL THEN jsonb_build_object(
      'base_currency', tx.base_currency, 'fx_rate', tx.fx_rate, 'fx_rate_mid', tx.fx_rate_mid,
      'fx_margin_bps', tx.fx_margin_bps, 'fx_source', tx.fx_source, 'fx_rate_at', tx.fx_rate_at) END)
    OR EXISTS (SELECT 1 FROM public.products WHERE id = tx.product_id AND event_mode)
    OR EXISTS (SELECT 1 FROM public.seat_reservations WHERE transaction_id = tx.id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'order_not_replaceable');
  END IF;
  IF EXISTS (SELECT 1 FROM public.checkout_cart_versions WHERE transaction_id = tx.id
    AND state = 'updating' AND created_at > now() - interval '60 seconds') THEN
    RETURN jsonb_build_object('success', false, 'error', 'update_in_progress');
  END IF;
  -- An update that never finished: Stripe may or may not carry it, so it stays payable.
  UPDATE public.checkout_cart_versions SET state = 'unconfirmed' WHERE transaction_id = tx.id AND state = 'updating';
  priced := public._price_order_lines(p_order, p_lines);
  IF NOT EXISTS (SELECT 1 FROM public.checkout_cart_versions WHERE transaction_id = tx.id) THEN
    INSERT INTO public.checkout_cart_versions (transaction_id, version, lines, amount, coupon_id, metadata, state, base_amount)
    SELECT tx.id, 1, coalesce(jsonb_agg(to_jsonb(li)), '[]'::jsonb), tx.amount, tx.coupon_id,
      coalesce(tx.metadata, '{}'::jsonb), 'placed', tx.base_amount
    FROM public.payment_line_items li WHERE li.transaction_id = tx.id;
  END IF;
  SELECT max(version) + 1, (array_agg(metadata ORDER BY version))[1] INTO next_version, base_metadata
    FROM public.checkout_cart_versions WHERE transaction_id = tx.id;
  IF next_version > 100 THEN
    RETURN jsonb_build_object('success', false, 'error', 'order_not_replaceable');
  END IF;
  INSERT INTO public.checkout_cart_versions (transaction_id, version, lines, amount, coupon_id, metadata, state, base_amount)
  VALUES (tx.id, next_version, priced->'lines', (priced->>'charge')::numeric, (p_order->>'coupon_id')::uuid,
    base_metadata || coalesce(p_order->'metadata', '{}'::jsonb), 'updating', (fx->>'base_amount')::numeric);
  RETURN jsonb_build_object('success', true, 'transaction_id', tx.id, 'version', next_version, 'amount', (priced->>'charge')::numeric);
END;
$$;


CREATE OR REPLACE FUNCTION public._order_grant_and_record(p_transaction_id uuid, p_user_id uuid, p_existing_user_id uuid, p_requested_user_id uuid, p_coupon_id uuid, p_coupon_mode text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions%ROWTYPE; line record; bumps integer;
BEGIN
  SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id=p_transaction_id;
  PERFORM public.confirm_event_order(tx.id);
  SELECT count(*) INTO bumps FROM public.payment_line_items WHERE transaction_id=tx.id AND item_type='order_bump';
  IF p_coupon_mode IS NULL OR p_coupon_mode NOT IN ('consume_reservation','already_redeemed','none')
    OR (p_coupon_mode='none' AND p_coupon_id IS NOT NULL) THEN RAISE EXCEPTION 'Invalid coupon mode'; END IF;
  IF p_coupon_mode='consume_reservation' THEN
    PERFORM public._redeem_coupon_for_order(p_coupon_id,p_user_id,p_existing_user_id,tx.customer_email,tx.id);
  ELSIF p_coupon_mode='already_redeemed' AND p_coupon_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.coupon_redemptions WHERE transaction_id=tx.id AND coupon_id=p_coupon_id
  ) THEN RAISE EXCEPTION 'Order coupon has not been redeemed'; END IF;
  IF jsonb_typeof(tx.order_details->'participants'->'people')='array'
    AND NOT coalesce(tx.payment_provider='bank_transfer' AND (tx.metadata->>'access_on_placement')::boolean,false) THEN
    INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
    SELECT DISTINCT lower(btrim(person->>'email')),li.product_id,0,NULL,tx.id
    FROM jsonb_array_elements(tx.order_details->'participants'->'people') person CROSS JOIN public.payment_line_items li
    WHERE li.transaction_id=tx.id AND li.item_type='order_bump' AND public.validate_email_format(lower(btrim(person->>'email')))
      AND lower(btrim(person->>'email'))<>lower(tx.customer_email) ON CONFLICT DO NOTHING;
    -- Take the orders that participant claims will lock before touching sale counters.
    PERFORM 1 FROM public.payment_transactions t WHERE EXISTS (
      SELECT 1 FROM public.guest_purchases gp
      JOIN auth.users u ON u.email=gp.customer_email AND u.email_confirmed_at IS NOT NULL
      JOIN public.guest_purchases g ON g.customer_email=u.email
      WHERE gp.transaction_id=tx.id AND gp.claimed_by_user_id IS NULL
        AND g.claimed_by_user_id IS NULL AND g.claimed_at IS NULL
        AND (t.id=g.transaction_id OR (g.transaction_id IS NULL AND t.session_id=g.session_id)))
      ORDER BY t.id FOR UPDATE;
  END IF;
  -- Only units sold at the sale price count, judged by the saved line price in the product currency; a line whose
  -- price cannot be told counts. What is added is recorded, so a full refund returns exactly that.
  FOR line IN SELECT li.product_id,li.quantity FROM public.payment_line_items li JOIN public.products p ON p.id=li.product_id
    WHERE (NOT tx.metadata ? 'sellf_renewal' OR tx.metadata ? 'sellf_renewal_sale' OR tx.held_sale_quantity > 0 OR tx.metadata IS NULL)
      AND li.transaction_id=tx.id AND (tx.pricing_snapshot_version IS NOT NULL OR li.item_type='main_product')
      AND coalesce(CASE WHEN tx.base_currency IS NULL THEN li.unit_price
        WHEN li.item_type='main_product' THEN (tx.metadata->>'base_unit_price')::numeric
        -- The price the add-on was sold at (its countdown may have ended); older orders: today's add-on price.
        ELSE coalesce((tx.metadata->'base_bump_prices'->>(li.product_id::text))::numeric,
          (SELECT public.order_bump_price(b.bump_price,p.price,p.allow_custom_price,p.custom_price_min)
            FROM public.order_bumps b WHERE b.id=li.order_bump_id)) END, p.sale_price)=p.sale_price
    ORDER BY li.product_id LOOP
    IF public.increment_sale_quantity_sold(line.product_id,line.quantity) THEN
      INSERT INTO public.sale_unit_counts AS s(transaction_id,product_id,units) VALUES(tx.id,line.product_id,line.quantity)
        ON CONFLICT (transaction_id,product_id) DO UPDATE SET units=s.units+excluded.units;
    END IF;
  END LOOP;
  IF tx.payment_provider='bank_transfer' AND coalesce((tx.metadata->>'access_on_placement')::boolean,false) THEN
    PERFORM public.settle_transfer_product_access(tx.id); RETURN jsonb_build_object('success',true,'access_granted',true); END IF;
  IF jsonb_typeof(tx.order_details->'participants'->'people')='array' THEN
    PERFORM public.claim_guest_purchases_for_user(u.id) FROM auth.users u WHERE u.email_confirmed_at IS NOT NULL AND EXISTS(
      SELECT 1 FROM public.guest_purchases gp WHERE gp.transaction_id=tx.id AND gp.customer_email=u.email AND gp.claimed_by_user_id IS NULL);
  END IF;
  IF p_user_id IS NOT NULL THEN
    PERFORM public.grant_product_and_bundle_components(p_user_id,tx.product_id,
      CASE WHEN tx.metadata ? 'sellf_renewal' THEN (SELECT access_duration_override
        FROM public.payment_line_items WHERE transaction_id=tx.id AND item_type='main_product') END,tx.id);
    PERFORM set_config('sellf.paid_order',tx.id::text,true);
    FOR line IN SELECT product_id,access_duration_override FROM public.payment_line_items WHERE transaction_id=tx.id AND item_type='order_bump' LOOP
      PERFORM public.grant_product_and_bundle_components(p_user_id,line.product_id,line.access_duration_override,tx.id);
    END LOOP;
    IF p_requested_user_id IS NULL AND p_existing_user_id IS NOT NULL THEN
      RETURN jsonb_build_object('success',true,'scenario','guest_purchase_user_exists_with_bump','access_granted',true,'is_guest_purchase',false,
        'send_magic_link',true,'requires_login',true,'bump_access_granted',bumps>0,'bump_count',bumps,'customer_email',tx.customer_email);
    END IF;
    RETURN jsonb_build_object('success',true,'scenario','logged_in_user_with_bump','access_granted',true,
      'bump_access_granted',bumps>0,'bump_count',bumps,'customer_email',tx.customer_email);
  END IF;
  INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
    VALUES(tx.customer_email,tx.product_id,tx.amount,tx.session_id,tx.id);
  RETURN jsonb_build_object('success',true,'scenario','guest_purchase_new_user_with_bump','access_granted',false,
    'is_guest_purchase',true,'send_magic_link',true,'customer_email',tx.customer_email);
END $$;


CREATE OR REPLACE FUNCTION public._complete_stripe_payment_with_holds(session_id_param text, product_id_param uuid, customer_email_param text, amount_total numeric, currency_param text, stripe_payment_intent_id text DEFAULT NULL::text, user_id_param uuid DEFAULT NULL::uuid, bump_product_ids_param uuid[] DEFAULT NULL::uuid[], coupon_id_param uuid DEFAULT NULL::uuid, amount_subtotal_param numeric DEFAULT NULL::numeric, allow_inactive_product_param boolean DEFAULT false, cart_version_param integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  pi_param text := stripe_payment_intent_id;
  tx public.payment_transactions%ROWTYPE;
  result jsonb;
  full_bumps uuid[];
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(coalesce(pi_param, session_id_param)));
  SELECT pt.* INTO tx FROM public.payment_transactions pt
    WHERE pt.session_id = session_id_param OR (pi_param IS NOT NULL AND pt.stripe_payment_intent_id = pi_param)
    ORDER BY (pt.session_id = session_id_param) DESC LIMIT 1 FOR UPDATE;

  IF tx.id IS NOT NULL THEN
    IF tx.status IN ('refunded', 'partially_refunded', 'disputed') AND tx.payment_provider = 'stripe'
       AND tx.product_id IS NOT DISTINCT FROM product_id_param AND upper(tx.currency) = upper(currency_param)
       AND tx.amount = amount_total AND lower(tx.customer_email) = lower(trim(customer_email_param))
       AND (tx.session_id = session_id_param OR (pi_param IS NOT NULL AND tx.stripe_payment_intent_id = pi_param)) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Order already refunded or disputed', 'error_kind', 'final', 'status', tx.status);
    END IF;
    IF tx.payment_provider <> 'stripe'
       OR tx.product_id IS DISTINCT FROM product_id_param
       OR upper(tx.currency) IS DISTINCT FROM upper(currency_param)
       OR (tx.stripe_payment_intent_id IS NOT NULL AND tx.stripe_payment_intent_id IS DISTINCT FROM pi_param)
       OR (tx.session_id LIKE 'cs_%' AND session_id_param LIKE 'cs_%' AND tx.session_id <> session_id_param)
       OR tx.status NOT IN ('pending', 'abandoned', 'completed')
       OR (tx.status = 'completed' AND (tx.amount IS DISTINCT FROM amount_total OR lower(tx.customer_email) IS DISTINCT FROM lower(trim(customer_email_param))))
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'Order details do not match', 'error_kind', 'data');
    END IF;
    IF EXISTS (SELECT 1 FROM public.payment_transactions pt
      WHERE pt.id <> tx.id AND (pt.session_id = session_id_param OR pt.stripe_payment_intent_id = pi_param)) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Order records need review', 'error_kind', 'data');
    END IF;
    IF tx.metadata ? 'sellf_renewal' AND tx.status IN ('pending','abandoned') THEN
      -- A paid renewal uses its saved price and days. Only the right to this grant can still change.
      PERFORM 1 FROM public.products WHERE id=tx.product_id FOR UPDATE;
      PERFORM private.lock_renewal_access(tx.user_id,tx.product_id);
      IF private.renewal_access(tx.user_id,tx.product_id) IS DISTINCT FROM tx.metadata->'sellf_renewal'
        OR EXISTS (SELECT 1 FROM public.admin_actions WHERE action='stripe_payment_needs_reconciliation'
          AND target_id IN (pi_param,session_id_param) AND details->>'reason'='renewal_access_changed') THEN
        INSERT INTO public.admin_actions(action,target_type,target_id,details)
        VALUES ('stripe_payment_needs_reconciliation','stripe_payment',coalesce(pi_param,session_id_param),
          jsonb_build_object('reason','renewal_access_changed','product_id',tx.product_id,'session_id',tx.session_id,
            'payment_intent_id',pi_param,'amount',amount_total,'currency',upper(currency_param),
            'customer_email',tx.customer_email,'event_type','completion','severity','WARNING','context','payment_reconciliation'))
        ON CONFLICT (target_id) WHERE action='stripe_payment_needs_reconciliation' DO NOTHING;
        RETURN jsonb_build_object('success',false,'error','Paid amount needs review','error_kind','data',
          'reconciliation_reason','renewal_access_changed');
      END IF;
      user_id_param := tx.user_id;
      customer_email_param := tx.customer_email;
    END IF;
    -- The cart Stripe charged (no version in the session metadata = the cart the order was placed with).
    IF tx.status IN ('pending', 'abandoned') AND EXISTS (SELECT 1 FROM public.checkout_cart_versions v
      WHERE v.transaction_id = tx.id AND v.version = coalesce(cart_version_param, 1)) THEN
      PERFORM public._apply_cart_version(tx.id, coalesce(cart_version_param, 1));
      SELECT pt.* INTO tx FROM public.payment_transactions pt WHERE pt.id = tx.id;
    END IF;
    IF tx.session_id LIKE 'cs_%' THEN session_id_param := tx.session_id; END IF;
    IF jsonb_typeof(tx.metadata->'bump_product_ids_full') = 'array' THEN
      SELECT array_agg(value::uuid) INTO full_bumps
        FROM jsonb_array_elements_text(tx.metadata->'bump_product_ids_full');
      IF coalesce(cardinality(full_bumps), 0) > coalesce(cardinality(bump_product_ids_param), 0) THEN
        bump_product_ids_param := full_bumps;
      END IF;
    END IF;
  END IF;

  -- Attach the order and complete it within one savepoint.
  BEGIN
    IF tx.id IS NOT NULL THEN
      UPDATE public.payment_transactions SET
        stripe_payment_intent_id = coalesce(pi_param, tx.stripe_payment_intent_id),
        session_id = session_id_param,
        status = CASE WHEN status = 'abandoned' THEN 'pending' ELSE status END,
        amount = CASE WHEN status IN ('pending', 'abandoned') THEN amount_total ELSE amount END,
        currency = upper(currency_param)
      WHERE id = tx.id;
      IF tx.session_id <> session_id_param THEN
        UPDATE public.guest_purchases SET session_id = session_id_param
        WHERE session_id = tx.session_id AND product_id = tx.product_id;
      END IF;
    END IF;
    result := public._process_stripe_payment_completion_with_bump_impl(
      session_id_param, product_id_param, lower(trim(customer_email_param)), amount_total,
      currency_param, pi_param, user_id_param, bump_product_ids_param, coupon_id_param, amount_subtotal_param,
      allow_inactive_product_param
    );
    IF NOT coalesce((result->>'success')::boolean, false) THEN
      RAISE EXCEPTION USING MESSAGE = 'Completion not accepted', DETAIL = result::text;
    END IF;
    -- Disputes recorded while the payment was held apply in this transaction, after the grant they act on.
    PERFORM public._apply_held_payment_disputes(pt.id, ARRAY[pi_param, session_id_param])
      FROM public.payment_transactions pt WHERE pt.session_id = session_id_param;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Completion not accepted' THEN
      GET STACKED DIAGNOSTICS result = PG_EXCEPTION_DETAIL;
      RETURN result::jsonb || jsonb_build_object('error_kind', CASE WHEN result->>'error' = 'Rate limit exceeded' OR result->>'code' IN ('40001','40P01','57014') THEN 'transient' ELSE 'data' END);
    END IF;
    RAISE;
  END;

  SELECT pt.* INTO tx FROM public.payment_transactions pt WHERE pt.session_id = session_id_param;
  IF result->>'message' = 'Payment already processed (idempotent)'
     OR result->>'scenario' = 'idempotent_claimed_for_logged_in_user' THEN
    result := result || jsonb_build_object('already_had_access', true);
  END IF;
  RETURN result || jsonb_build_object('transaction_id', tx.id, 'session_id', tx.session_id,
    'bump_product_ids', coalesce(bump_product_ids_param, '{}'::uuid[]),
    'pricing_source', CASE WHEN tx.pricing_snapshot_version IS NULL THEN 'legacy' ELSE 'snapshot' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.process_stripe_payment_completion_with_bump(session_id_param text, product_id_param uuid, customer_email_param text, amount_total numeric, currency_param text, stripe_payment_intent_id text DEFAULT NULL::text, user_id_param uuid DEFAULT NULL::uuid, bump_product_ids_param uuid[] DEFAULT NULL::uuid[], coupon_id_param uuid DEFAULT NULL::uuid, amount_subtotal_param numeric DEFAULT NULL::numeric, allow_inactive_product_param boolean DEFAULT false, cart_version_param integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions%ROWTYPE; code public.coupons%ROWTYPE; line public.payment_line_items%ROWTYPE;
  product public.products%ROWTYPE; reason text; result jsonb;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(coalesce(stripe_payment_intent_id, session_id_param)));
  SELECT * INTO tx FROM public.payment_transactions t
    WHERE t.session_id=session_id_param AND t.status IN ('pending','abandoned') AND t.metadata ? 'checkout_holds' FOR UPDATE;
  IF tx.id IS NOT NULL THEN
    SELECT * INTO line FROM public.payment_line_items WHERE transaction_id=tx.id AND item_type='main_product';
    SELECT * INTO product FROM public.products WHERE id=line.product_id;
    IF product.sale_price=(CASE WHEN tx.base_currency IS NOT NULL THEN (tx.metadata->>'base_unit_price')::numeric ELSE line.unit_price END) AND product.sale_quantity_limit IS NOT NULL AND NOT coalesce(product.event_mode,false)
      AND (NOT tx.metadata ? 'sellf_renewal' OR tx.metadata->>'sellf_renewal_sale' = 'limited')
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

-- ===== Shop logo and shop name in mails =====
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

-- ===== One card checkout per account and product =====
-- The newest checkout request of an account for a product. An older request can no longer save its order or
-- take free access, and a newer one waits for an order that is just being saved, so it always sees it.
CREATE TABLE private.checkout_claims (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  token uuid NOT NULL,
  PRIMARY KEY (user_id, product_id)
);
CREATE INDEX checkout_claims_product_id ON private.checkout_claims (product_id);
ALTER TABLE private.checkout_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role full access" ON private.checkout_claims FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON private.checkout_claims FROM PUBLIC, anon, authenticated, service_role;

-- `session_ids`: the card payments of the account saved before this claim, newest first, without renewals.
CREATE FUNCTION public.claim_checkout(p_user_id uuid, p_product_id uuid) RETURNS TABLE(claim uuid, session_ids text[])
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
    AS $$
BEGIN
  INSERT INTO private.checkout_claims AS c (user_id, product_id, token) VALUES (p_user_id, p_product_id, gen_random_uuid())
  ON CONFLICT (user_id, product_id) DO UPDATE SET token = EXCLUDED.token RETURNING c.token INTO claim;
  -- A statement of its own: after waiting for the claim it also sees the order saved meanwhile.
  session_ids := ARRAY(SELECT t.session_id FROM public.payment_transactions t
    WHERE t.user_id = p_user_id AND t.product_id = p_product_id AND t.status = 'pending'
      AND t.session_id LIKE 'cs\_%' AND t.metadata->'sellf_renewal' IS NULL
    ORDER BY t.created_at DESC, t.id DESC);
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION public.claim_checkout(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_checkout(uuid, uuid) TO service_role;

-- Holds the claim until the caller's transaction ends. No claim: guests, renewals, transfers and direct free claims.
CREATE FUNCTION private.require_checkout_claim(p_user_id uuid, p_product_id uuid, p_token uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
    AS $$
BEGIN
  IF p_token IS NULL THEN RETURN; END IF;
  PERFORM 1 FROM private.checkout_claims WHERE user_id = p_user_id AND product_id = p_product_id AND token = p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_session_expired' USING ERRCODE = 'P0409'; END IF;
END $$;
REVOKE ALL ON FUNCTION private.require_checkout_claim(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.hold_checkout_session(p_session_id text, p_product_id uuid, p_coupon_id uuid, p_quantity integer, p_unit_price numeric, p_currency text, p_email text, p_source text, p_expires_at timestamp with time zone, p_store boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE units integer := 0; units_left integer; coupon jsonb; limited boolean := false; clean_email text := nullif(lower(btrim(p_email)), '');
  expires timestamptz := p_expires_at;
BEGIN
  -- Same lock order as the payment completion: the order first, then the sale and the code.
  -- Only an order still waiting for its payment takes a hold; a closed one would keep it from other buyers.
  IF p_store AND p_session_id IS NOT NULL THEN
    PERFORM 1 FROM public.payment_transactions WHERE session_id=p_session_id AND status='pending' FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'closed'); END IF;
  END IF;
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
END $function$;

DROP FUNCTION public.grant_free_for_user(uuid, text, text, uuid);
CREATE FUNCTION public.grant_free_for_user(p_user_id uuid, product_slug_param text, coupon_code_param text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid, p_checkout_claim uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE previous text := current_setting('request.jwt.claims', true); result boolean;
BEGIN
  PERFORM private.require_checkout_claim(p_user_id, (SELECT id FROM public.products WHERE slug = product_slug_param), p_checkout_claim);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', p_user_id,
    'email', (SELECT email FROM auth.users WHERE id = p_user_id))::text, true);
  IF p_request_id IS NULL THEN
    result := public.grant_free_product_access(product_slug_param, NULL, coupon_code_param);
  ELSE
    result := public.grant_free_with_context(product_slug_param, coupon_code_param, p_request_id);
  END IF;
  PERFORM set_config('request.jwt.claims', coalesce(previous, ''), true);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.grant_free_for_user(uuid, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_free_for_user(uuid, text, text, uuid, uuid) TO service_role;
