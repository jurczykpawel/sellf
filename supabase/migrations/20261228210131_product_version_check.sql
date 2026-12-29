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

CREATE FUNCTION public.access_renewal_offer(p_user_id uuid, p_product_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE p public.products; a public.user_product_access; e record; amount numeric;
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
  RETURN jsonb_build_object('access_id',a.id, 'access_version',a.version, 'currency',upper(p.currency),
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
