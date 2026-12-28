-- Sellf 2026.12.7
-- Requires the updater shipped with 2026.11.0 or later.
-- One file per release: fix packages append their area section below (CREATE OR REPLACE for functions).
SELECT 1;

-- ===== W481 (#137): one license state per order =====
-- A license token carries the order, not the license, so the revocation list can only name an order. A revoke
-- decided by a person (panel, API v1: p_actor set) therefore revokes every license of that order: each gets
-- revoked_at, its own audit_log entry (same transaction) and, through the status trigger, its license.revoked
-- event. Automatic paths (p_actor NULL: refund, subscription end, renewal of one grant) keep acting on the
-- licenses they name; they already name the whole order or only the license they replace.
CREATE OR REPLACE FUNCTION public.revoke_issued_licenses(p_license_ids uuid[], p_actor uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text) RETURNS TABLE(id uuid, changed boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE item record; why text; targets uuid[];
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF cardinality(p_license_ids)>100 THEN RAISE EXCEPTION 'Too many license identifiers'; END IF;
  why:=coalesce(p_reason,CASE WHEN p_actor IS NOT NULL THEN 'manual' ELSE NULL END);
  IF why IS NOT NULL AND why NOT IN ('refund','manual','subscription_cancelled','expired') THEN
    RAISE EXCEPTION 'Invalid revocation reason' USING ERRCODE='22023';
  END IF;
  targets:=p_license_ids;
  IF p_actor IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT s.id),'{}') INTO targets FROM public.issued_licenses s
      WHERE s.id=ANY(p_license_ids) OR EXISTS(SELECT 1 FROM public.issued_licenses n
        WHERE n.id=ANY(p_license_ids) AND n.order_id=s.order_id AND n.original_seller_id IS NOT DISTINCT FROM s.original_seller_id);
  END IF;
  FOR item IN SELECT l.id,l.product_id,l.email,l.order_id,l.revoked_at,l.revoked_by_dispute_id,l.revocation_reason
    FROM public.issued_licenses l WHERE l.id=ANY(targets) ORDER BY l.id FOR UPDATE
  LOOP
    -- A permanent decision takes over a dispute-owned revocation; an earlier permanent reason stays.
    UPDATE public.issued_licenses l SET revoked_at=coalesce(item.revoked_at,now()),revoked_by_dispute_id=NULL,
      revocation_reason=CASE WHEN item.revoked_at IS NULL OR item.revoked_by_dispute_id IS NOT NULL THEN why
        ELSE coalesce(item.revocation_reason,why) END
      WHERE l.id=item.id;
    -- Only a license this call actually changed gets an entry: a new revoke, or a dispute-owned one made permanent.
    IF p_actor IS NOT NULL AND (item.revoked_at IS NULL OR item.revoked_by_dispute_id IS NOT NULL) THEN
      INSERT INTO public.audit_log(table_name,operation,performed_by,old_values,new_values)
        VALUES('issued_licenses','UPDATE',p_actor,
          jsonb_build_object('license_id',item.id,'product_id',item.product_id,'email',item.email,'order_id',item.order_id,'revoked_at',item.revoked_at),
          jsonb_build_object('action','license_revoked','license_id',item.id,'permanent',true,'reason',why));
    END IF;
    id:=item.id;changed:=item.revoked_at IS NULL;RETURN NEXT;
  END LOOP;
END $$;

-- ===== W481 (B#3): a bundle component stays a one-time product =====
-- validate_bundle_item refuses a subscription or a bundle as a component when the link is created; the same rule
-- now holds when the product changes afterwards. Panel, API v1 and MCP all save through mutate_product_as, so this
-- one trigger is the single place of the rule. Same SQLSTATE and detail family as validate_bundle_item.
CREATE OR REPLACE FUNCTION public.guard_bundle_component_shape() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF (NEW.product_type IS DISTINCT FROM 'one_time' OR NEW.is_bundle IS TRUE)
    AND EXISTS(SELECT 1 FROM public.bundle_items b WHERE b.component_product_id = NEW.id) THEN
    RAISE EXCEPTION 'A product that is a bundle component must stay a one-time product, not a subscription or a bundle'
      USING ERRCODE = '23514', DETAIL = 'bundle_component_in_use';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_bundle_component_shape_trigger ON public.products;
CREATE TRIGGER guard_bundle_component_shape_trigger BEFORE UPDATE OF product_type, is_bundle ON public.products
    FOR EACH ROW WHEN ((NEW.product_type IS DISTINCT FROM 'one_time' OR NEW.is_bundle IS TRUE)
      AND (OLD.product_type IS DISTINCT FROM NEW.product_type OR OLD.is_bundle IS DISTINCT FROM NEW.is_bundle))
    EXECUTE FUNCTION public.guard_bundle_component_shape();

REVOKE ALL ON FUNCTION public.guard_bundle_component_shape() FROM PUBLIC, anon, authenticated;

-- ===== W481: the shop and the API claim a free bundle the same way =====
-- A repeated claim of a free bundle gives the components an earlier failure left out only while the bundle is
-- open to a free claim now (window and one-time type, as a first claim). A TRUE that left the buyer no source of
-- their own does not use up the saved request that came with it.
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
           AND public.is_free_grantable_now(product_record.product_type, product_record.available_from, product_record.available_until)
           AND EXISTS (SELECT 1 FROM public.bundle_items b WHERE b.bundle_product_id = product_record.id
             AND NOT EXISTS (SELECT 1 FROM public.user_product_access c
               WHERE c.user_id = current_user_id AND c.product_id = b.component_product_id)) THEN
            -- Claiming a free bundle again gives the components an earlier failure left out, and only those,
            -- while the bundle is open to a free claim (the same gate as a first claim), within a limit of its own: a component that keeps failing cannot fill admin_actions, nor spend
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

CREATE OR REPLACE FUNCTION public.grant_free_with_context(product_slug_param text, coupon_code_param text DEFAULT NULL::text, p_request_id uuid DEFAULT NULL::uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE pid uuid; context_id uuid; result boolean;
BEGIN
 SELECT id INTO pid FROM public.products WHERE slug=product_slug_param;
 SELECT c.request_id INTO context_id FROM public.free_grant_context(pid,p_request_id)c;
 IF p_request_id IS NOT NULL AND context_id IS NULL THEN RETURN false; END IF;
 PERFORM set_config('sellf.free_grant_context',coalesce(context_id::text,''),true);
 SELECT public.grant_free_product_access(product_slug_param,NULL,coupon_code_param) INTO result;
 -- The saved request is used up only by a claim that left the buyer a source of access of their own: a TRUE that
 -- changed nothing (full-discount coupon left unused, claim outside the window while a bundle gives the product)
 -- keeps it for the claim that works.
 IF result AND context_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.user_product_access a
     WHERE a.user_id=(select auth.uid()) AND a.product_id=pid AND (a.access_expires_at IS NULL OR a.access_expires_at>now())
       AND (a.independent_access IS NOT NULL OR NOT EXISTS(SELECT 1 FROM public.bundle_manual_components m WHERE m.component_access_id=a.id))) THEN
  UPDATE public.free_grant_contexts SET claimed_at=now() WHERE email=(SELECT lower(email) FROM auth.users WHERE id=(select auth.uid())) AND product_id=pid AND claimed_at IS NULL;
 END IF;
 RETURN result;
END $$;

-- ===== C1: sales currencies =====
-- The shop's own currency conversion: settings, the currencies and countries it sells in, the exchange fields of an
-- order and their checks in place_order. A shop with foreign_sales_mode = 'off' places orders exactly as before.

-- The currencies the shop can convert into: the list of payment_transactions_currency_check without BGN, HRK and RUB
-- (no longer exchangeable). Strict comparison: callers pass upper-case codes.
CREATE OR REPLACE FUNCTION public.is_convertible_currency(p_code text) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO ''
    AS $$
  SELECT p_code = ANY (ARRAY['USD','EUR','GBP','CAD','AUD','JPY','CHF','CNY','SEK','NOK','DKK','PLN','CZK','HUF','RON',
    'TRY','BRL','MXN','INR','KRW','SGD','HKD','NZD','ZAR','ILS','THB','MYR','PHP','IDR','VND']);
$$;
REVOKE ALL ON FUNCTION public.is_convertible_currency(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_convertible_currency(text) TO service_role;

-- Global settings (shop_config has column-level grants).
ALTER TABLE public.shop_config ADD COLUMN IF NOT EXISTS foreign_sales_mode text NOT NULL DEFAULT 'off';
ALTER TABLE public.shop_config ADD COLUMN IF NOT EXISTS fx_margin_bps integer NOT NULL DEFAULT 200;
ALTER TABLE public.shop_config ADD COLUMN IF NOT EXISTS fx_rounding_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.shop_config DROP CONSTRAINT IF EXISTS shop_config_foreign_sales_mode_check;
ALTER TABLE public.shop_config ADD CONSTRAINT shop_config_foreign_sales_mode_check CHECK (foreign_sales_mode IN ('off', 'convert'));
ALTER TABLE public.shop_config DROP CONSTRAINT IF EXISTS shop_config_fx_margin_bps_check;
ALTER TABLE public.shop_config ADD CONSTRAINT shop_config_fx_margin_bps_check CHECK (fx_margin_bps BETWEEN 0 AND 1000);
COMMENT ON COLUMN public.shop_config.foreign_sales_mode IS 'off = every price is charged in the product currency; convert = the shop converts prices into the buyer currency at its own rate (sales_currencies).';
COMMENT ON COLUMN public.shop_config.fx_margin_bps IS 'Default margin added to the mid-market rate when converting, in basis points (200 = 2%). A currency may override it in sales_currencies.margin_bps.';
GRANT SELECT (foreign_sales_mode) ON public.shop_config TO anon, authenticated;
GRANT SELECT (fx_margin_bps, fx_rounding_enabled) ON public.shop_config TO authenticated;

CREATE TABLE IF NOT EXISTS public.sales_currencies (
    currency text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    rate_mode text NOT NULL DEFAULT 'auto',
    fixed_rate numeric(18,8),
    fixed_rate_base text,
    margin_bps integer,
    rounding_enabled boolean,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid,
    CONSTRAINT sales_currencies_currency_check CHECK (public.is_convertible_currency(currency)),
    CONSTRAINT sales_currencies_rate_mode_check CHECK (rate_mode IN ('auto', 'fixed')),
    CONSTRAINT sales_currencies_fixed_rate_check CHECK (fixed_rate > 0),
    CONSTRAINT sales_currencies_fixed_rate_base_check CHECK (public.is_convertible_currency(fixed_rate_base) AND fixed_rate_base <> currency),
    CONSTRAINT sales_currencies_margin_bps_check CHECK (margin_bps BETWEEN 0 AND 1000),
    CONSTRAINT sales_currencies_fixed_rate_complete CHECK (rate_mode <> 'fixed' OR (fixed_rate IS NOT NULL AND fixed_rate_base IS NOT NULL))
);
COMMENT ON TABLE public.sales_currencies IS 'Currencies the shop can charge in when foreign_sales_mode = convert. NULL margin_bps / rounding_enabled follow the global setting; updated_by is the admin who saved the row (no FK, like audit_log).';

CREATE TABLE IF NOT EXISTS public.sales_currency_countries (
    country text PRIMARY KEY,
    currency text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid,
    CONSTRAINT sales_currency_countries_country_check CHECK (country ~ '^[A-Z]{2}$'),
    CONSTRAINT sales_currency_countries_currency_check CHECK (public.is_convertible_currency(currency))
);
COMMENT ON TABLE public.sales_currency_countries IS 'The currency a buyer from a country sees by default (one currency per country). A country without a row sees the product currency.';

ALTER TABLE public.sales_currencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_currency_countries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin read access to sales_currencies" ON public.sales_currencies;
CREATE POLICY "Admin read access to sales_currencies" ON public.sales_currencies FOR SELECT TO authenticated USING ((select public.is_admin()));
DROP POLICY IF EXISTS "Service role full access to sales_currencies" ON public.sales_currencies;
CREATE POLICY "Service role full access to sales_currencies" ON public.sales_currencies TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Public read access to sales_currency_countries" ON public.sales_currency_countries;
CREATE POLICY "Public read access to sales_currency_countries" ON public.sales_currency_countries FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Service role full access to sales_currency_countries" ON public.sales_currency_countries;
CREATE POLICY "Service role full access to sales_currency_countries" ON public.sales_currency_countries TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.sales_currencies FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sales_currency_countries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sales_currencies TO authenticated;
GRANT SELECT ON public.sales_currency_countries TO anon, authenticated;
GRANT ALL ON public.sales_currencies TO service_role;
GRANT ALL ON public.sales_currency_countries TO service_role;

-- Starting data, in one function so the demo reset can restore it. A repeat run never overrides what an admin changed or removed.
CREATE OR REPLACE FUNCTION public._seed_sales_currencies() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
INSERT INTO public.sales_currencies (currency, enabled)
SELECT c, c IN ('EUR', 'USD', 'GBP')
FROM unnest(ARRAY['AUD','BRL','CAD','CHF','CNY','CZK','DKK','EUR','GBP','HKD','HUF','IDR','ILS','INR','JPY','KRW','MXN','MYR',
  'NOK','NZD','PHP','RON','SEK','SGD','THB','TRY','USD','ZAR']) AS c
ON CONFLICT (currency) DO NOTHING;

INSERT INTO public.sales_currency_countries (country, currency)
SELECT m.country, m.currency FROM (
  SELECT unnest(string_to_array('AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK AD MC SM VA ME XK', ' ')) AS country, 'EUR' AS currency
  UNION ALL SELECT unnest(string_to_array('GB GG JE IM', ' ')), 'GBP'
  UNION ALL SELECT unnest(string_to_array('US PR GU VI AS MP EC SV', ' ')), 'USD'
  UNION ALL SELECT unnest(string_to_array('CH LI', ' ')), 'CHF'
  UNION ALL SELECT unnest(string_to_array('DK FO GL', ' ')), 'DKK'
  UNION ALL SELECT * FROM (VALUES ('CZ', 'CZK'), ('SE', 'SEK'), ('NO', 'NOK'), ('HU', 'HUF'), ('RO', 'RON'),
    ('CA', 'CAD'), ('AU', 'AUD'), ('NZ', 'NZD'), ('JP', 'JPY')) AS v(country, currency)
) m
WHERE NOT EXISTS (SELECT 1 FROM public.sales_currency_countries)
ON CONFLICT (country) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public._seed_sales_currencies() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._seed_sales_currencies() TO service_role;
SELECT public._seed_sales_currencies();

-- Exchange fields of an order: the charged currency stays in amount/currency, the product (base) side is kept for refunds,
-- invoices and reports. All seven are set together or not at all.
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS base_currency text;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS base_amount numeric;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fx_rate numeric(18,8);
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fx_rate_mid numeric(18,8);
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fx_margin_bps integer;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fx_source text;
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fx_rate_at timestamptz;
ALTER TABLE public.payment_transactions DROP CONSTRAINT IF EXISTS payment_transactions_fx_check;
ALTER TABLE public.payment_transactions ADD CONSTRAINT payment_transactions_fx_check CHECK (
    (base_currency IS NULL AND base_amount IS NULL AND fx_rate IS NULL AND fx_rate_mid IS NULL AND fx_margin_bps IS NULL
      AND fx_source IS NULL AND fx_rate_at IS NULL)
    OR (base_currency IS NOT NULL AND base_amount IS NOT NULL AND fx_rate IS NOT NULL AND fx_rate_mid IS NOT NULL
      AND fx_margin_bps IS NOT NULL AND fx_source IS NOT NULL AND fx_rate_at IS NOT NULL
      AND base_currency ~ '^[A-Z]{3}$' AND base_currency <> upper(currency)
      AND base_amount >= 0 AND base_amount = trunc(base_amount) AND (base_amount > 0 OR amount = 0)
      AND fx_rate > 0 AND fx_rate_mid > 0 AND fx_margin_bps BETWEEN 0 AND 1000
      AND fx_source IN ('ecb', 'exchangerate-api', 'fixer', 'fixed')));
COMMENT ON COLUMN public.payment_transactions.fx_rate IS '1 unit of base_currency = fx_rate units of currency, margin included';
COMMENT ON COLUMN public.payment_transactions.base_amount IS 'The order total in base_currency, in the smallest unit (like amount).';

ALTER TABLE public.payment_line_items ADD COLUMN IF NOT EXISTS base_discounted_total numeric;
ALTER TABLE public.payment_line_items ADD COLUMN IF NOT EXISTS base_net_amount bigint;
ALTER TABLE public.payment_line_items DROP CONSTRAINT IF EXISTS payment_line_items_base_check;
ALTER TABLE public.payment_line_items ADD CONSTRAINT payment_line_items_base_check CHECK (
    (base_discounted_total IS NULL OR base_discounted_total >= 0)
    AND (base_net_amount IS NULL OR base_discounted_total IS NOT NULL));

ALTER TABLE public.checkout_cart_versions ADD COLUMN IF NOT EXISTS base_amount numeric;

-- Validates and normalizes p_order->'fx'. NULL when the order is not converted.
-- Contract for the application: round the mid-market rate to 8 decimals, then compute the rate with the margin by the same
-- formula as here, fx_rate = round(fx_rate_mid * (10000 + fx_margin_bps) / 10000, 8). The database accepts no other rate.
CREATE OR REPLACE FUNCTION public._order_fx(p_order jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE
  f jsonb := p_order->'fx';
  base text;
  rate numeric(18,8);
  mid numeric(18,8);
  margin integer;
  base_amount numeric;
  source text;
  rate_at timestamptz;
BEGIN
  IF f IS NULL OR jsonb_typeof(f) = 'null' THEN RETURN NULL; END IF;
  BEGIN
    IF jsonb_typeof(f) <> 'object'
      OR NOT jsonb_exists_all(f, ARRAY['base_amount','base_currency','fx_margin_bps','fx_rate','fx_rate_at','fx_rate_mid','fx_source'])
      OR (SELECT count(*) FROM jsonb_object_keys(f)) <> 7
      OR jsonb_typeof(f->'base_currency') <> 'string' OR jsonb_typeof(f->'fx_source') <> 'string'
      OR jsonb_typeof(f->'fx_rate_at') <> 'string'
      OR jsonb_typeof(f->'fx_rate') <> 'number' OR jsonb_typeof(f->'fx_rate_mid') <> 'number'
      OR jsonb_typeof(f->'fx_margin_bps') <> 'number' OR jsonb_typeof(f->'base_amount') <> 'number' THEN
      RAISE EXCEPTION 'Invalid order exchange rate' USING ERRCODE = '22023';
    END IF;
    base := upper(f->>'base_currency');
    rate := (f->>'fx_rate')::numeric(18,8);
    mid := (f->>'fx_rate_mid')::numeric(18,8);
    margin := (f->>'fx_margin_bps')::integer;
    base_amount := (f->>'base_amount')::numeric;
    source := f->>'fx_source';
    rate_at := (f->>'fx_rate_at')::timestamptz;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'Invalid order exchange rate' USING ERRCODE = '22023';
  END;
  IF base !~ '^[A-Z]{3}$' OR base = upper(p_order->>'currency')
    OR rate <= 0 OR mid <= 0 OR margin NOT BETWEEN 0 AND 1000
    -- The rate is the mid-market rate plus the margin, rounded to the 8 decimals it is stored with (exactly).
    OR rate <> round(mid * (10000 + margin) / 10000, 8)
    OR source NOT IN ('ecb', 'exchangerate-api', 'fixer', 'fixed')
    OR base_amount < 0 OR base_amount <> trunc(base_amount) THEN
    RAISE EXCEPTION 'Invalid order exchange rate' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('base_currency', base, 'base_amount', base_amount, 'fx_rate', rate, 'fx_rate_mid', mid,
    'fx_margin_bps', margin, 'fx_source', source, 'fx_rate_at', rate_at);
END;
$$;
REVOKE ALL ON FUNCTION public._order_fx(jsonb) FROM PUBLIC, anon, authenticated;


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
  fx jsonb;
  fx_rate numeric;
  product_currency text;
  base_factor numeric;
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
  IF provider NOT IN ('stripe','bank_transfer','free') OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 21 THEN
    RAISE EXCEPTION 'Invalid order provider or line count' USING ERRCODE = '22023';
  END IF;
  -- Optional exchange fields: the product keeps its own (base) currency, the buyer is charged in the order currency.
  fx := public._order_fx(p_order);
  IF fx IS NOT NULL AND provider <> 'stripe' THEN
    RAISE EXCEPTION 'Invalid order exchange rate' USING ERRCODE = '22023';
  END IF;
  product_currency := coalesce(fx->>'base_currency', currency_code);
  base_factor := public.currency_minor_factor(product_currency);
  fx_rate := (fx->>'fx_rate')::numeric;
  -- Validate all bindings and compute the payable amount before storing any rows.
  FOR entry IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid line'; END IF;
    li := jsonb_populate_record(NULL::public.payment_line_items, entry);
    SELECT * INTO product FROM public.products WHERE id = li.product_id AND is_active FOR SHARE;
    IF NOT FOUND OR upper(product.currency) IS DISTINCT FROM product_currency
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
    -- The base total of a line exists exactly when the order is converted, and agrees with the charged total within one base minor unit.
    IF (fx IS NULL) <> (li.base_discounted_total IS NULL)
      OR (fx IS NOT NULL AND (li.base_discounted_total NOT BETWEEN 0 AND 99999999
        OR li.base_discounted_total * base_factor <> round(li.base_discounted_total * base_factor)
        OR abs(li.base_discounted_total - li.discounted_total / fx_rate) * base_factor > 1)) THEN
      RAISE EXCEPTION 'Invalid line base total';
    END IF;
    IF li.item_type = 'main_product' AND li.product_id = main_id AND li.order_bump_id IS NULL THEN
      main_count := main_count + 1;
      IF product.allow_custom_price AND NOT coalesce(product.event_mode, false)
        -- The seller's minimum is in the product currency; a converted order compares it at its own rate.
        AND li.unit_price < (CASE WHEN fx IS NULL OR product.custom_price_min IS NULL
          THEN coalesce(product.custom_price_min, public.currency_minimum_charge(currency_code))
          ELSE round(product.custom_price_min * fx_rate * factor) / factor END) THEN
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
  IF fx IS NOT NULL AND (abs((fx->>'base_amount')::numeric - charge / factor / fx_rate * base_factor) > 1
    OR ((fx->>'base_amount')::numeric = 0) <> (charge = 0)) THEN
    RAISE EXCEPTION 'Invalid order base amount' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('lines', saved_lines, 'charge', charge, 'net_sum', net_sum, 'tax_sum', tax_sum, 'fx', fx);
END;
$$;

CREATE OR REPLACE FUNCTION public._insert_order_lines(p_transaction_id uuid, p_currency text, p_lines jsonb, p_offline boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  li public.payment_line_items%ROWTYPE;
  entry jsonb;
BEGIN
  FOR entry IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    li := jsonb_populate_record(NULL::public.payment_line_items, entry);
    INSERT INTO public.payment_line_items (
      transaction_id, product_id, item_type, quantity, unit_price, total_price, discounted_total,
      currency, product_name, order_bump_id, access_duration_override, vat_rate, tax_behavior, vat_exempt, net_amount, tax_amount,
      base_discounted_total
    ) VALUES (
      p_transaction_id, li.product_id, li.item_type, li.quantity, li.unit_price, li.total_price, li.discounted_total,
      p_currency, li.product_name, li.order_bump_id, li.access_duration_override, li.vat_rate,
      li.tax_behavior, coalesce(li.vat_exempt, false),
      CASE WHEN p_offline THEN li.net_amount END, CASE WHEN p_offline THEN li.tax_amount END,
      li.base_discounted_total
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.place_order(p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  event boolean; sid uuid; selected jsonb; tier jsonb; main jsonb; result jsonb;
  deadline timestamptz; q integer; txid uuid;
BEGIN
  SELECT event_mode INTO event FROM public.products WHERE id=(p_order->>'product_id')::uuid FOR SHARE;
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

GRANT EXECUTE ON FUNCTION public.place_order(jsonb, jsonb) TO service_role;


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
    base_amount = ver.base_amount,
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

DROP FUNCTION IF EXISTS public._reserve_coupon(uuid, uuid, text, text, boolean);
-- 2026.12.6 added p_session_id; the base currency follows it.
DROP FUNCTION IF EXISTS public._reserve_coupon(uuid, uuid, text, text, boolean, text);

CREATE OR REPLACE FUNCTION public._reserve_coupon(coupon_id_param uuid, product_id_param uuid, customer_email_param text, currency_param text, reserve_param boolean DEFAULT true, p_session_id text DEFAULT NULL::text, base_currency_param text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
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
  IF coupon_record.discount_type IN ('fixed', 'set_price') AND coupon_record.currency IS NOT NULL AND upper(coupon_record.currency) != upper(currency_param)
    -- An amount coupon in the product (base) currency of a converted order is converted at the order's rate.
    AND (base_currency_param IS NULL OR upper(coupon_record.currency) != upper(base_currency_param)) THEN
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

REVOKE EXECUTE ON FUNCTION public._reserve_coupon(uuid, uuid, text, text, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._reserve_coupon(uuid, uuid, text, text, boolean, text, text) TO service_role;


CREATE OR REPLACE FUNCTION public._redeem_coupon_for_order(coupon_id_param uuid, current_user_id uuid, existing_user_id uuid, customer_email_param text, transaction_id_var uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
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
        reservation := public._reserve_coupon(coupon_id_param, tx.product_id, customer_email_param, tx.currency, false, NULL, tx.base_currency);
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

GRANT EXECUTE ON FUNCTION public._redeem_coupon_for_order(uuid, uuid, uuid, text, uuid) TO service_role;


-- Saves the whole foreign sales configuration in one transaction (admin only); the tables have no write grants.
CREATE OR REPLACE FUNCTION public.admin_update_foreign_sales_settings(p_settings jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  actor uuid := (select auth.uid());
  v_row public.shop_config;
  cur jsonb;
  cty jsonb;
  old_vals jsonb;
BEGIN
  IF actor IS NULL OR NOT (select public.is_admin()) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE = '42501';
  END IF;
  -- Validate the whole input before writing; value ranges are checked by the table constraints.
  IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' OR octet_length(p_settings::text) > 65536
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings) k
      WHERE k NOT IN ('foreign_sales_mode', 'fx_margin_bps', 'fx_rounding_enabled', 'currencies', 'countries'))
    OR jsonb_typeof(p_settings->'foreign_sales_mode') IS DISTINCT FROM 'string'
    OR jsonb_typeof(p_settings->'fx_margin_bps') IS DISTINCT FROM 'number'
    OR coalesce(p_settings->>'fx_margin_bps' !~ '^[0-9]+$', true)
    OR jsonb_typeof(p_settings->'fx_rounding_enabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid foreign sales settings' USING ERRCODE = '22023';
  END IF;
  cur := coalesce(p_settings->'currencies', '[]'::jsonb);
  cty := coalesce(p_settings->'countries', '[]'::jsonb);
  IF jsonb_typeof(cur) IS DISTINCT FROM 'array' OR jsonb_typeof(cty) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid foreign sales settings' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(cur) > 40 OR jsonb_array_length(cty) > 300 THEN
    RAISE EXCEPTION 'Invalid foreign sales settings' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(cur) c WHERE CASE WHEN jsonb_typeof(c) = 'object' THEN
        NOT jsonb_exists_all(c, ARRAY['currency','enabled','fixed_rate','fixed_rate_base','margin_bps','rate_mode','rounding_enabled'])
        OR (SELECT count(*) FROM jsonb_object_keys(c)) <> 7
        OR jsonb_typeof(c->'currency') IS DISTINCT FROM 'string'
        OR jsonb_typeof(c->'enabled') IS DISTINCT FROM 'boolean'
        OR jsonb_typeof(c->'fixed_rate') NOT IN ('number', 'null')
        OR jsonb_typeof(c->'fixed_rate_base') NOT IN ('string', 'null')
        OR jsonb_typeof(c->'margin_bps') NOT IN ('number', 'null')
        OR (jsonb_typeof(c->'margin_bps') = 'number' AND c->>'margin_bps' !~ '^[0-9]+$')
        OR jsonb_typeof(c->'rate_mode') IS DISTINCT FROM 'string'
        OR jsonb_typeof(c->'rounding_enabled') NOT IN ('boolean', 'null')
      ELSE true END)
    OR (SELECT count(DISTINCT c->>'currency') FROM jsonb_array_elements(cur) c) < jsonb_array_length(cur)
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(cty) c WHERE CASE WHEN jsonb_typeof(c) = 'object' THEN
        NOT jsonb_exists_all(c, ARRAY['country','currency'])
        OR (SELECT count(*) FROM jsonb_object_keys(c)) <> 2
        OR jsonb_typeof(c->'country') IS DISTINCT FROM 'string'
        OR jsonb_typeof(c->'currency') NOT IN ('string', 'null')
        OR c->>'country' !~ '^[A-Z]{2}$'
      ELSE true END)
    OR (SELECT count(DISTINCT c->>'country') FROM jsonb_array_elements(cty) c) < jsonb_array_length(cty) THEN
    RAISE EXCEPTION 'Invalid foreign sales settings' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.shop_config DEFAULT VALUES ON CONFLICT DO NOTHING;
  SELECT * INTO v_row FROM public.shop_config LIMIT 1 FOR UPDATE;

  old_vals := jsonb_build_object(
    'foreign_sales_mode', v_row.foreign_sales_mode, 'fx_margin_bps', v_row.fx_margin_bps,
    'fx_rounding_enabled', v_row.fx_rounding_enabled,
    'currencies', (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'updated_at' - 'updated_by' ORDER BY s.currency), '[]'::jsonb)
      FROM public.sales_currencies s WHERE s.currency IN (SELECT c->>'currency' FROM jsonb_array_elements(cur) c)),
    'countries', (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'updated_at' - 'updated_by' ORDER BY s.country), '[]'::jsonb)
      FROM public.sales_currency_countries s WHERE s.country IN (SELECT c->>'country' FROM jsonb_array_elements(cty) c)));

  UPDATE public.shop_config
  SET foreign_sales_mode = p_settings->>'foreign_sales_mode',
      fx_margin_bps = (p_settings->>'fx_margin_bps')::integer,
      fx_rounding_enabled = (p_settings->>'fx_rounding_enabled')::boolean,
      updated_at = now()
  WHERE id = v_row.id;

  INSERT INTO public.sales_currencies (currency, enabled, rate_mode, fixed_rate, fixed_rate_base, margin_bps, rounding_enabled, updated_at, updated_by)
  SELECT r.currency, r.enabled, r.rate_mode, r.fixed_rate, r.fixed_rate_base, r.margin_bps, r.rounding_enabled, now(), actor
  FROM jsonb_populate_recordset(NULL::public.sales_currencies, cur) r
  ON CONFLICT (currency) DO UPDATE SET
    enabled = EXCLUDED.enabled, rate_mode = EXCLUDED.rate_mode, fixed_rate = EXCLUDED.fixed_rate,
    fixed_rate_base = EXCLUDED.fixed_rate_base, margin_bps = EXCLUDED.margin_bps,
    rounding_enabled = EXCLUDED.rounding_enabled, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;

  -- A country with currency null is removed (the buyer then sees the product currency).
  DELETE FROM public.sales_currency_countries
  WHERE country IN (SELECT c->>'country' FROM jsonb_array_elements(cty) c WHERE jsonb_typeof(c->'currency') = 'null');
  INSERT INTO public.sales_currency_countries (country, currency, updated_at, updated_by)
  SELECT c->>'country', c->>'currency', now(), actor FROM jsonb_array_elements(cty) c WHERE jsonb_typeof(c->'currency') = 'string'
  ON CONFLICT (country) DO UPDATE SET currency = EXCLUDED.currency, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;

  INSERT INTO public.audit_log (table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES ('shop_config', 'UPDATE', actor, actor, old_vals,
    jsonb_build_object('action', 'foreign_sales_settings_updated') || p_settings);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_foreign_sales_settings(jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_foreign_sales_settings(jsonb) TO authenticated;

-- ===== C6: affiliate commission in the base currency =====
-- A converted order (exchange fields set) pays partners and co-creators in the shop's base currency: the rule, the
-- commission, the ledger and the member lock use base_currency, the base is the line net converted with the order's
-- own rate. The partner keeps one balance and one payout threshold. Orders without conversion work exactly as before;
-- commissions already saved keep their currency (the correction loop reads c.currency).

-- bigint: a base with many minor units (HUF, IDR) exceeds integer for a large line (70 000 EUR is about 2.26e9 fillér);
-- place_order allows base line totals up to 99 999 999 units. A stack that ran C1 with an integer column is widened here;
-- the trigger below depends on the column, so it is dropped first (also on a repeat run).
DROP TRIGGER IF EXISTS payment_line_base_net ON public.payment_line_items;
ALTER TABLE public.payment_line_items ALTER COLUMN base_net_amount TYPE bigint;

-- The line net in the base currency is derived whenever the net becomes known: at payment completion (tax snapshot)
-- or at once for a line saved with its net. NULL without conversion or before the net is known. A written value that
-- differs from the derived one is refused.
CREATE OR REPLACE FUNCTION public.payment_line_base_net() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE pt public.payment_transactions; derived bigint;
BEGIN
 IF NEW.net_amount IS NOT NULL AND NEW.base_discounted_total IS NOT NULL THEN
  SELECT * INTO pt FROM public.payment_transactions WHERE id=NEW.transaction_id;
  IF pt.fx_rate IS NOT NULL THEN
   derived:=round(NEW.net_amount/public.currency_minor_factor(NEW.currency)/pt.fx_rate
    *public.currency_minor_factor(pt.base_currency));
  END IF;
 END IF;
 IF NEW.base_net_amount IS NOT NULL AND NEW.base_net_amount IS DISTINCT FROM derived
  AND (TG_OP='INSERT' OR NEW.base_net_amount IS DISTINCT FROM OLD.base_net_amount) THEN
  RAISE EXCEPTION 'Base net amount is derived from the line net' USING ERRCODE='23514';
 END IF;
 NEW.base_net_amount:=derived;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.payment_line_base_net() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER payment_line_base_net BEFORE INSERT OR UPDATE OF net_amount, base_discounted_total, base_net_amount
  ON public.payment_line_items FOR EACH ROW EXECUTE FUNCTION public.payment_line_base_net();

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
  PERFORM pg_advisory_xact_lock(hashtextextended(b.member_id::text||coalesce(pt.base_currency,upper(pt.currency)),0));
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
    AND (r.currency IS NULL OR r.currency=coalesce(pt.base_currency,upper(l.currency))) AND (CASE WHEN pt.base_currency IS NOT NULL THEN l.base_net_amount ELSE l.net_amount END) IS NULL);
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
    IF rule.id IS NULL OR NOT rule.enabled OR (rule.currency IS NOT NULL AND rule.currency<>coalesce(pt.base_currency,upper(li.currency))) THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=p_payment AND line_item_id=li.id AND livemode=p_livemode AND kind='referral') THEN CONTINUE; END IF;
    base:=CASE WHEN pt.base_currency IS NOT NULL THEN li.base_net_amount ELSE li.net_amount END;
    earned:=CASE WHEN self_match THEN 0 WHEN rule.percentage_bps IS NOT NULL THEN round(base::numeric*rule.percentage_bps/10000)::bigint ELSE least(base,rule.fixed_minor) END;
    mature:=CASE WHEN li.is_refundable AND li.refund_period_days IS NULL THEN NULL ELSE
     paid+greatest(prog.hold_days,CASE WHEN li.is_refundable THEN li.refund_period_days+prog.buffer_days ELSE 0 END)*interval '1 day' END;
    INSERT INTO public.affiliate_commissions(payment_id,line_item_id,member_id,rule_id,binding_id,livemode,session_created_at,paid_at,
     currency,base_minor,accrued_minor,self_referral,is_refundable,refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen)
    VALUES(p_payment,li.id,b.member_id,rule.id,b.id,p_livemode,p_session_created_at,paid,coalesce(pt.base_currency,upper(li.currency)),base,earned,self_match,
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
   AND (r.currency IS NULL OR r.currency=coalesce(pt.base_currency,upper(l.currency)))
   AND NOT EXISTS(SELECT 1 FROM public.affiliate_commissions x WHERE x.payment_id=p_payment AND x.line_item_id=l.id AND x.livemode=p_livemode AND x.kind='cocreator'))
  INTO creator_due;
 IF creator_due AND NOT waiting AND NOT net_missing AND pt.status IN ('completed','partially_refunded','refunded','disputed') AND NOT pt.fulfillment_pending THEN
  net_missing:=EXISTS(SELECT 1 FROM public.payment_line_items l JOIN public.products p ON p.id=l.product_id
   CROSS JOIN LATERAL (SELECT r.member_id,r.currency FROM public.affiliate_cocreator_rules r
    WHERE r.product_id=l.product_id AND r.created_at<=p_session_created_at ORDER BY r.created_at DESC,r.revision DESC LIMIT 1) r
   WHERE l.transaction_id=p_payment AND p.product_type='one_time' AND r.member_id IS NOT NULL
    AND (r.currency IS NULL OR r.currency=coalesce(pt.base_currency,upper(l.currency))) AND (CASE WHEN pt.base_currency IS NOT NULL THEN l.base_net_amount ELSE l.net_amount END) IS NULL);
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
    IF crule.id IS NULL OR crule.member_id IS NULL OR (crule.currency IS NOT NULL AND crule.currency<>coalesce(pt.base_currency,upper(li.currency))) THEN CONTINUE; END IF;
    IF EXISTS(SELECT 1 FROM public.affiliate_commissions WHERE payment_id=p_payment AND line_item_id=li.id AND livemode=p_livemode AND kind='cocreator') THEN CONTINUE; END IF;
    member_status:=NULL;
    SELECT e.status INTO member_status FROM public.affiliate_membership_events e
     WHERE e.member_id=crule.member_id AND e.created_at<=p_session_created_at ORDER BY e.created_at DESC,e.version DESC LIMIT 1;
    -- 'pending' here only means a co-creator's own partner application awaits the seller: shares keep accruing.
    IF member_status IS NULL OR member_status NOT IN ('approved','pending') THEN CONTINUE; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(crule.member_id::text||coalesce(pt.base_currency,upper(li.currency)),0));
    SELECT EXISTS(SELECT 1 FROM public.affiliate_memberships am JOIN auth.users u ON u.id=am.user_id
     WHERE am.id=crule.member_id AND (u.id=pt.user_id OR public.affiliate_email_key(u.email)=public.affiliate_email_key(pt.customer_email))) INTO self_match;
    base:=CASE WHEN pt.base_currency IS NOT NULL THEN li.base_net_amount ELSE li.net_amount END;
    earned:=CASE WHEN self_match THEN 0 WHEN crule.percentage_bps IS NOT NULL THEN round(base::numeric*crule.percentage_bps/10000)::bigint ELSE least(base,crule.fixed_minor) END;
    mature:=CASE WHEN li.is_refundable AND li.refund_period_days IS NULL THEN NULL ELSE
     paid+greatest(cprog.hold_days,CASE WHEN li.is_refundable THEN li.refund_period_days+cprog.buffer_days ELSE 0 END)*interval '1 day' END;
    INSERT INTO public.affiliate_commissions(payment_id,line_item_id,member_id,kind,cocreator_rule_id,livemode,session_created_at,paid_at,
     currency,base_minor,accrued_minor,self_referral,is_refundable,refund_period_days,hold_days,buffer_days,eligible_at,observed_refunded_gross,observed_status,dispute_seen)
    VALUES(p_payment,li.id,crule.member_id,'cocreator',crule.id,p_livemode,p_session_created_at,paid,coalesce(pt.base_currency,upper(li.currency)),base,earned,self_match,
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


CREATE OR REPLACE FUNCTION public.affiliate_check_relations() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE c public.affiliate_commissions; p public.affiliate_payouts; l public.affiliate_ledger; total numeric;
BEGIN
 IF TG_TABLE_NAME='affiliate_commissions' THEN
  SELECT * INTO c FROM public.affiliate_commissions WHERE id=NEW.id;
  IF c.kind='cocreator' THEN
   IF NOT EXISTS(SELECT 1 FROM public.payment_line_items li JOIN public.affiliate_cocreator_rules r ON r.id=c.cocreator_rule_id
    JOIN public.payment_transactions pt ON pt.id=c.payment_id
    WHERE li.id=c.line_item_id AND li.transaction_id=c.payment_id AND li.product_id=r.product_id
     AND upper(li.currency)=upper(pt.currency) AND coalesce(pt.base_currency,upper(pt.currency))=c.currency AND r.member_id=c.member_id) THEN
    RAISE EXCEPTION 'Commission references differ' USING ERRCODE='23514'; END IF;
  ELSIF NOT EXISTS(SELECT 1 FROM public.payment_line_items li JOIN public.affiliate_rules r ON r.id=c.rule_id
   JOIN public.affiliate_coupon_bindings b ON b.id=c.binding_id
   JOIN public.payment_transactions pt ON pt.id=c.payment_id
   WHERE li.id=c.line_item_id AND li.transaction_id=c.payment_id AND li.product_id=r.product_id
    AND upper(li.currency)=upper(pt.currency) AND coalesce(pt.base_currency,upper(pt.currency))=c.currency AND b.member_id=c.member_id) THEN
   RAISE EXCEPTION 'Commission references differ' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='affiliate_ledger' THEN
  SELECT * INTO l FROM public.affiliate_ledger WHERE id=NEW.id;
  IF l.commission_id IS NOT NULL THEN
   SELECT * INTO c FROM public.affiliate_commissions WHERE id=l.commission_id;
   IF l.member_id<>c.member_id OR l.currency<>c.currency OR (l.kind='accrual' AND l.amount_minor<>c.accrued_minor) THEN RAISE EXCEPTION 'Entry references differ' USING ERRCODE='23514'; END IF;
   SELECT coalesce(sum(amount_minor),0) INTO total FROM public.affiliate_ledger WHERE commission_id=c.id AND kind<>'manual_adjustment';
   IF total<0 OR total>c.accrued_minor THEN RAISE EXCEPTION 'Automatic total outside commission' USING ERRCODE='23514'; END IF;
   IF c.dispute_seen AND (SELECT coalesce(sum(amount_minor),0) FROM public.affiliate_ledger WHERE commission_id=c.id AND kind='manual_adjustment')>c.accrued_minor THEN
    RAISE EXCEPTION 'Adjustment outside commission' USING ERRCODE='23514'; END IF;
  ELSE
   SELECT * INTO p FROM public.affiliate_payouts WHERE id=l.payout_id;
   IF l.member_id<>p.member_id OR l.currency<>p.currency OR l.amount_minor<>-p.earnings_minor OR p.status<>'paid' THEN
    RAISE EXCEPTION 'Settlement differs' USING ERRCODE='23514'; END IF;
  END IF;
 ELSIF TG_TABLE_NAME='affiliate_payouts' THEN
  SELECT * INTO p FROM public.affiliate_payouts WHERE id=NEW.id;
 ELSE
  SELECT * INTO p FROM public.affiliate_payouts WHERE id=NEW.payout_id;
 END IF;
 IF p.id IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM public.affiliate_payout_allocations a JOIN public.affiliate_ledger e ON e.id=a.entry_id
    WHERE a.payout_id=p.id AND (e.member_id<>p.member_id OR e.currency<>p.currency OR e.kind='settlement' OR NOT EXISTS(SELECT 1 FROM public.affiliate_commissions comm WHERE comm.id=e.commission_id AND comm.livemode=p.livemode)))
   OR (SELECT coalesce(sum(e.amount_minor),0) FROM public.affiliate_payout_allocations a JOIN public.affiliate_ledger e ON e.id=a.entry_id
    WHERE a.payout_id=p.id AND a.released_at IS NULL)<>(CASE WHEN p.status='cancelled' THEN 0 ELSE p.earnings_minor END)
   OR (p.status='paid' AND NOT EXISTS(SELECT 1 FROM public.affiliate_ledger WHERE payout_id=p.id)) THEN
   RAISE EXCEPTION 'Payout allocation differs' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NULL;
END $$;

-- MP1: product payment mode. Keep existing product writes column-scoped before adding the new fields.
DO $$
DECLARE
  existing_columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO existing_columns
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.products'::regclass AND attnum > 0 AND NOT attisdropped
    AND attname NOT IN ('sales_mode', 'stripe_tax_code');
  IF has_table_privilege('authenticated', 'public.products', 'INSERT') THEN
    REVOKE INSERT ON public.products FROM authenticated;
    EXECUTE format('GRANT INSERT (%s) ON public.products TO authenticated', existing_columns);
  END IF;
  IF has_table_privilege('authenticated', 'public.products', 'UPDATE') THEN
    REVOKE UPDATE ON public.products FROM authenticated;
    EXECUTE format('GRANT UPDATE (%s) ON public.products TO authenticated', existing_columns);
  END IF;
END $$;

ALTER TABLE public.shop_config
  ADD COLUMN IF NOT EXISTS default_sales_mode text NOT NULL DEFAULT 'direct' CHECK (default_sales_mode IN ('direct','managed')),
  ADD COLUMN IF NOT EXISTS managed_payments_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sales_mode text NOT NULL DEFAULT 'direct' CHECK (sales_mode IN ('direct','managed')),
  ADD COLUMN IF NOT EXISTS stripe_tax_code text CHECK (stripe_tax_code ~ '^txcd_[0-9]{8}$');
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_managed_tax_code,
  DROP CONSTRAINT IF EXISTS products_managed_event,
  DROP CONSTRAINT IF EXISTS products_managed_custom_price,
  DROP CONSTRAINT IF EXISTS products_managed_subscription,
  DROP CONSTRAINT IF EXISTS products_managed_bank_transfer;
ALTER TABLE public.products
  ADD CONSTRAINT products_managed_tax_code CHECK (sales_mode <> 'managed' OR stripe_tax_code IS NOT NULL),
  ADD CONSTRAINT products_managed_event CHECK (sales_mode <> 'managed' OR NOT event_mode),
  ADD CONSTRAINT products_managed_custom_price CHECK (sales_mode <> 'managed' OR NOT allow_custom_price),
  ADD CONSTRAINT products_managed_subscription CHECK (sales_mode <> 'managed' OR product_type = 'one_time'),
  ADD CONSTRAINT products_managed_bank_transfer CHECK (sales_mode <> 'managed' OR NOT
    (checkout_profile @? '$.modules[*] ? (@.id == "buyer").bank_transfer_for[*]'));

ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS sales_mode text CHECK (sales_mode IN ('direct','managed')),
  ADD COLUMN IF NOT EXISTS presentment_amount bigint,
  ADD COLUMN IF NOT EXISTS presentment_currency text,
  ADD COLUMN IF NOT EXISTS tax_liability text CHECK (tax_liability IN ('stripe','shop','review'));
ALTER TABLE public.payment_transactions
  DROP CONSTRAINT IF EXISTS payment_transactions_presentment_pair,
  DROP CONSTRAINT IF EXISTS payment_transactions_managed_fx;
ALTER TABLE public.payment_transactions
  ADD CONSTRAINT payment_transactions_presentment_pair CHECK ((presentment_amount IS NULL) = (presentment_currency IS NULL)),
  ADD CONSTRAINT payment_transactions_managed_fx CHECK (sales_mode IS DISTINCT FROM 'managed' OR fx_rate IS NULL);

-- Keep the existing admin edits, reserving the order's payment mode and settlement for the server.
DO $$
DECLARE
  editable_columns text;
BEGIN
  IF has_table_privilege('authenticated', 'public.payment_transactions', 'UPDATE') THEN
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO editable_columns
    FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.payment_transactions'::regclass AND attnum > 0 AND NOT attisdropped
      AND attname NOT IN ('sales_mode', 'tax_liability', 'presentment_amount', 'presentment_currency');
    REVOKE UPDATE ON public.payment_transactions FROM authenticated;
    EXECUTE format('GRANT UPDATE (%s) ON public.payment_transactions TO authenticated', editable_columns);
  END IF;
END $$;


-- A mode change holds the product row. A bump write takes shared locks on both products in id order.
CREATE OR REPLACE FUNCTION public.guard_product_sales_mode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.sales_mode = OLD.sales_mode THEN RETURN NEW; END IF;
  IF NEW.sales_mode = 'managed' AND NOT EXISTS (
    SELECT 1 FROM public.shop_config WHERE managed_payments_enabled FOR SHARE
  ) THEN
    RAISE EXCEPTION 'managed_payments_disabled' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND EXISTS (
    SELECT 1 FROM public.order_bumps b
    JOIN public.products p ON p.id = CASE WHEN b.main_product_id = NEW.id THEN b.bump_product_id ELSE b.main_product_id END
    WHERE (b.main_product_id = NEW.id OR b.bump_product_id = NEW.id) AND p.sales_mode <> NEW.sales_mode
  ) THEN
    RAISE EXCEPTION 'bump_sales_mode_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_product_sales_mode() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER guard_product_sales_mode AFTER INSERT OR UPDATE OF sales_mode ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.guard_product_sales_mode();

CREATE OR REPLACE FUNCTION public.guard_bump_sales_mode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT count(DISTINCT sales_mode) FROM (
    SELECT sales_mode FROM public.products WHERE id IN (NEW.main_product_id, NEW.bump_product_id)
    ORDER BY id FOR SHARE
  ) AS pair) > 1 THEN
    RAISE EXCEPTION 'bump_sales_mode_mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_bump_sales_mode() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER guard_bump_sales_mode AFTER INSERT OR UPDATE OF main_product_id, bump_product_id ON public.order_bumps
  FOR EACH ROW EXECUTE FUNCTION public.guard_bump_sales_mode();

CREATE OR REPLACE FUNCTION public.admin_update_sales_mode_settings(p_default_sales_mode text, p_managed_payments_enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (select auth.uid());
  previous record;
BEGIN
  IF actor IS NULL OR NOT (select public.is_admin()) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.shop_config DEFAULT VALUES ON CONFLICT DO NOTHING;
  SELECT id, default_sales_mode, managed_payments_enabled INTO STRICT previous FROM public.shop_config FOR UPDATE;
  UPDATE public.shop_config SET default_sales_mode = p_default_sales_mode, managed_payments_enabled = p_managed_payments_enabled
  WHERE id = previous.id;
  INSERT INTO public.audit_log(table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES ('shop_config', 'UPDATE', actor, actor, to_jsonb(previous),
    jsonb_build_object('id', previous.id, 'default_sales_mode', p_default_sales_mode, 'managed_payments_enabled', p_managed_payments_enabled));
END $$;
REVOKE ALL ON FUNCTION public.admin_update_sales_mode_settings(text,boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_sales_mode_settings(text,boolean) TO authenticated;

-- API v1 and MCP already audit the entire product via mutate_product_as.
CREATE OR REPLACE FUNCTION public.admin_update_product_sales_mode(p_product_id uuid, p_sales_mode text, p_stripe_tax_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (select auth.uid());
  previous record;
BEGIN
  IF actor IS NULL OR NOT (select public.is_admin()) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE = '42501';
  END IF;
  SELECT id, sales_mode, stripe_tax_code INTO STRICT previous FROM public.products WHERE id = p_product_id FOR UPDATE;
  UPDATE public.products SET sales_mode = p_sales_mode, stripe_tax_code = p_stripe_tax_code WHERE id = p_product_id;
  INSERT INTO public.audit_log(table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES ('products', 'UPDATE', actor, actor, to_jsonb(previous),
    jsonb_build_object('id', p_product_id, 'sales_mode', p_sales_mode, 'stripe_tax_code', p_stripe_tax_code));
END $$;
REVOKE ALL ON FUNCTION public.admin_update_product_sales_mode(uuid,text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_product_sales_mode(uuid,text,text) TO authenticated;

-- MP2: persist the payment mode with the server quote, including the order's add-ons.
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
    WHERE sale_mode = 'managed' AND t.sales_mode = sale_mode AND t.session_id = p_order->>'session_id'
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

-- Managed Payments: the order, provider observations and audit entries commit together.
-- Keep the same optimistic comparison as the Stripe webhook. Only new versions are audited,
-- including the original status when the first delivery already sees a later one.
CREATE OR REPLACE FUNCTION public.apply_managed_external_refund(
  p_transaction_id uuid, p_refund_id text, p_amount integer, p_currency text, p_status text,
  p_initial_status text, p_total integer, p_payment_status text, p_refunded_at timestamptz,
  p_previous_total integer, p_previous_id text DEFAULT NULL, p_previous_status text DEFAULT NULL,
  p_previous_payment_status text DEFAULT NULL
) RETURNS TABLE(refund_version integer, previous_status text, notified_version integer, refund_status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE number bigint; prior_version integer;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  UPDATE public.payment_transactions
     SET status=p_payment_status, refund_id=p_refund_id, refund_status=p_status,
         refunded_amount=p_total, refunded_at=p_refunded_at, updated_at=now()
   WHERE id=p_transaction_id AND sales_mode='managed' AND refunded_amount=p_previous_total
     -- A dispute recorded meanwhile is not overwritten.
     AND (p_previous_payment_status IS NULL OR status=p_previous_payment_status)
     AND refund_id IS NOT DISTINCT FROM p_previous_id AND payment_transactions.refund_status IS NOT DISTINCT FROM p_previous_status
   RETURNING order_number INTO number;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT version INTO prior_version FROM public.payment_refunds WHERE stripe_refund_id=p_refund_id FOR UPDATE;
  RETURN QUERY SELECT * FROM public.observe_payment_refund(
    p_transaction_id,p_refund_id,p_amount,p_currency,p_status,p_initial_status);
  INSERT INTO public.audit_log(table_name,operation,new_values)
    SELECT 'payment_refunds',CASE WHEN e.version=1 THEN 'INSERT' ELSE 'UPDATE' END,
      jsonb_build_object('action','managed_refund_external','order_number',number,
        'stripe_id',p_refund_id,'amount',p_amount,'currency',upper(p_currency),'status',e.status)
    FROM public.payment_refund_events e
    WHERE e.stripe_refund_id=p_refund_id AND e.version>coalesce(prior_version,0) ORDER BY e.version;
END $$;
REVOKE ALL ON FUNCTION public.apply_managed_external_refund FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_managed_external_refund TO service_role;

CREATE OR REPLACE FUNCTION public.apply_payment_dispute(p_transaction_id uuid, p_dispute_id text, p_status text, p_closed boolean, p_reason text, p_amount integer, p_currency text, p_created timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx record; previous_status text;
  result jsonb; claim json; buyer uuid; guest_ids uuid[]; item jsonb; restored jsonb:='[]';
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  SELECT sales_mode, order_number INTO STRICT tx FROM public.payment_transactions WHERE id=p_transaction_id FOR UPDATE;
  IF tx.sales_mode='managed' THEN
    SELECT status INTO previous_status FROM public.payment_disputes WHERE stripe_dispute_id=p_dispute_id;
  END IF;
  result:=public.apply_payment_dispute_before_guest_claim(p_transaction_id,p_dispute_id,p_status,p_closed,p_reason,p_amount,p_currency,p_created);
  IF result IS NOT NULL AND p_closed AND NOT public.dispute_kept_by_seller(p_status) THEN
    UPDATE public.seat_reservations SET status='released',released_at=now()
      WHERE transaction_id=p_transaction_id AND status IN ('held','confirmed');
  END IF;
  IF tx.sales_mode='managed' AND result IS NOT NULL AND previous_status IS DISTINCT FROM p_status THEN
    INSERT INTO public.audit_log(table_name,operation,new_values)
    VALUES('payment_disputes',CASE WHEN previous_status IS NULL THEN 'INSERT' ELSE 'UPDATE' END,
      jsonb_build_object('action','managed_dispute_external','order_number',tx.order_number,
        'stripe_id',p_dispute_id,'amount',p_amount,'currency',upper(p_currency),'status',p_status));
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

-- A card order has one guest purchase, including its paid lines and granted components.
DO $mail$
DECLARE fn text := pg_get_functiondef('public.license_mail_is_current(text,jsonb)'::regprocedure);
  old_clause text := 'AND g.product_id=l.product_id';
  new_clause text := 'AND (g.product_id=l.product_id OR l.product_id IN (
            SELECT li.product_id FROM public.payment_line_items li WHERE li.transaction_id=t.id
            UNION SELECT public.order_granted_components(t.id)))';
BEGIN
  IF strpos(fn,old_clause)>0 THEN EXECUTE replace(fn,old_clause,new_clause);
  ELSIF strpos(fn,new_clause)=0 THEN RAISE EXCEPTION 'Unexpected guest license check'; END IF;
END $mail$;

CREATE OR REPLACE FUNCTION public.finish_license_mail(p_retry_id uuid, p_completed boolean, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF p_completed THEN
    WITH removed AS (DELETE FROM public.auth_mail_retries WHERE id=p_retry_id RETURNING license_mail_key)
    DELETE FROM public.license_mail_receipts WHERE p_error='stale' AND mail_key IN (SELECT license_mail_key FROM removed);
  ELSE
    UPDATE public.auth_mail_retries SET next_attempt_at=now()+interval '2 minutes',last_error=left(p_error,40) WHERE id=p_retry_id;
  END IF;
END $$;

-- Paid orders stay pending until delivery is durable. The timestamp identifies the current attempt.
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS fulfillment_claimed_at timestamptz;
CREATE OR REPLACE FUNCTION public.claim_order_fulfillment(p_id uuid)
RETURNS timestamptz LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE claimed timestamptz;
BEGIN
  UPDATE public.payment_transactions SET fulfillment_claimed_at = clock_timestamp()
  WHERE id = p_id AND fulfillment_pending
    AND (fulfillment_claimed_at IS NULL OR fulfillment_claimed_at < now() - interval '2 minutes')
  RETURNING fulfillment_claimed_at INTO claimed;
  IF NOT FOUND AND EXISTS (SELECT FROM public.payment_transactions WHERE id = p_id AND fulfillment_pending) THEN
    RAISE EXCEPTION 'Order fulfillment in progress' USING ERRCODE = '55P03';
  END IF;
  RETURN claimed;
END $$;
REVOKE ALL ON FUNCTION public.claim_order_fulfillment(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_fulfillment(uuid) TO service_role;

-- C5: after payment. The base value of a converted order follows the amount really paid (Stripe Tax may add VAT to
-- a net price), at the rate frozen on the order, and is written once, by the completion.
CREATE OR REPLACE FUNCTION public.payment_base_amount_paid() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  NEW.base_amount := greatest(sign(NEW.amount), round(NEW.amount / public.currency_minor_factor(NEW.currency)
    / NEW.fx_rate * public.currency_minor_factor(NEW.base_currency)));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.payment_base_amount_paid() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS payment_base_amount_paid ON public.payment_transactions;
CREATE TRIGGER payment_base_amount_paid BEFORE UPDATE OF status ON public.payment_transactions FOR EACH ROW
  WHEN (NEW.status = 'completed' AND OLD.status IN ('pending', 'abandoned') AND NEW.fx_rate IS NOT NULL)
  EXECUTE FUNCTION public.payment_base_amount_paid();

-- What reports count, in the product currency: a converted order by its base value (a refund takes the same share of
-- it, rounded on the running total, so partial refunds add up), every other order by its own amounts.
CREATE OR REPLACE FUNCTION public.report_returned(tx public.payment_transactions) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN tx.base_amount IS NULL THEN coalesce(tx.refunded_amount, 0)
    ELSE coalesce(round(tx.base_amount * coalesce(tx.refunded_amount, 0) / nullif(tx.amount, 0)), 0) END
$$;
CREATE OR REPLACE FUNCTION public.report_kept(tx public.payment_transactions) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT greatest(coalesce(tx.base_amount, tx.amount) - public.report_returned(tx), 0)
$$;
REVOKE ALL ON FUNCTION public.report_returned(public.payment_transactions) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.report_kept(public.payment_transactions) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_returned(public.payment_transactions) TO service_role;
GRANT EXECUTE ON FUNCTION public.report_kept(public.payment_transactions) TO service_role;

CREATE OR REPLACE FUNCTION public.get_dashboard_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  total_users INTEGER;
  total_products INTEGER;
  total_revenue NUMERIC;
  active_users_7d INTEGER;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COUNT(*) INTO total_users FROM auth.users;
  SELECT COUNT(*) INTO total_products FROM public.products WHERE is_active = true;
  SELECT COALESCE(SUM(public.report_kept(pt)), 0) INTO total_revenue
  FROM public.payment_transactions pt WHERE pt.status IN ('completed', 'partially_refunded');

  SELECT COUNT(DISTINCT user_id) INTO active_users_7d
  FROM public.user_product_access
  WHERE created_at > NOW() - INTERVAL '7 days';

  RETURN jsonb_build_object(
    'totalProducts', total_products,
    'totalUsers', total_users,
    'totalAccess', (SELECT COUNT(*) FROM public.user_product_access),
    'activeUsers', active_users_7d,
    'totalRevenue', total_revenue
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_detailed_revenue_stats(p_product_id uuid DEFAULT NULL::uuid, p_goal_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_total_revenue_by_currency JSONB;
  v_today_revenue_by_currency JSONB;
  v_today_orders INTEGER;
  v_last_order_at TIMESTAMPTZ;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(jsonb_object_agg(currency, total), '{}'::jsonb)
  INTO v_total_revenue_by_currency
  FROM (
    SELECT coalesce(pt.base_currency, pt.currency) AS currency, SUM(public.report_kept(pt)) as total
    FROM public.payment_transactions pt
    WHERE pt.status IN ('completed', 'partially_refunded')
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
      AND (p_goal_start_date IS NULL OR pt.created_at >= p_goal_start_date)
    GROUP BY 1
  ) sub;

  SELECT
    COALESCE(jsonb_object_agg(currency, total), '{}'::jsonb),
    COALESCE(SUM(order_count), 0)::INTEGER
  INTO v_today_revenue_by_currency, v_today_orders
  FROM (
    SELECT coalesce(pt.base_currency, pt.currency) AS currency, SUM(public.report_kept(pt)) as total, COUNT(*) as order_count
    FROM public.payment_transactions pt
    WHERE pt.status IN ('completed', 'partially_refunded')
      AND pt.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1
  ) sub;

  SELECT pt.created_at INTO v_last_order_at
  FROM public.payment_transactions pt
  WHERE pt.status IN ('completed', 'partially_refunded')
    AND (p_product_id IS NULL OR pt.product_id = p_product_id)
  ORDER BY pt.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'totalRevenue', v_total_revenue_by_currency,
    'todayRevenue', v_today_revenue_by_currency,
    'todayOrders', v_today_orders,
    'lastOrderAt', v_last_order_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_hourly_revenue_stats(p_target_date date DEFAULT CURRENT_DATE, p_product_id uuid DEFAULT NULL::uuid, p_timezone text DEFAULT 'UTC'::text) RETURNS TABLE(hour integer, amount_by_currency jsonb, orders integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_timezone TEXT;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(
    (SELECT tz.name FROM pg_catalog.pg_timezone_names tz WHERE tz.name = p_timezone),
    'UTC'
  ) INTO v_timezone;

  RETURN QUERY
  WITH hours AS (
    SELECT generate_series(0, 23) AS h
  ),
  sales AS (
    SELECT
      EXTRACT(HOUR FROM pt.created_at AT TIME ZONE v_timezone)::INTEGER AS sale_hour,
      coalesce(pt.base_currency, pt.currency) AS currency,
      SUM(public.report_kept(pt)) AS total_amount,
      COUNT(*) AS total_orders
    FROM public.payment_transactions pt
    WHERE pt.status IN ('completed', 'partially_refunded')
      AND (pt.created_at AT TIME ZONE v_timezone)::DATE = p_target_date
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1, 2
  ),
  aggregated_sales AS (
    SELECT
      sale_hour,
      jsonb_object_agg(currency, total_amount) AS amount_by_currency,
      SUM(total_orders)::INTEGER AS total_orders
    FROM sales
    GROUP BY sale_hour
  )
  SELECT
    hours.h,
    COALESCE(aggregated_sales.amount_by_currency, '{}'::jsonb),
    COALESCE(aggregated_sales.total_orders, 0)::INTEGER
  FROM hours
  LEFT JOIN aggregated_sales ON hours.h = aggregated_sales.sale_hour
  ORDER BY hours.h ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid DEFAULT NULL::uuid, p_timezone text DEFAULT 'UTC'::text) RETURNS TABLE(date text, amount_by_currency jsonb, orders integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_timezone TEXT;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(
    (SELECT tz.name FROM pg_catalog.pg_timezone_names tz WHERE tz.name = p_timezone),
    'UTC'
  ) INTO v_timezone;

  RETURN QUERY
  SELECT
    per_currency.day,
    COALESCE(jsonb_object_agg(per_currency.currency, per_currency.total), '{}'::jsonb),
    SUM(per_currency.orders)::INTEGER
  FROM (
    SELECT
      TO_CHAR(pt.created_at AT TIME ZONE v_timezone, 'YYYY-MM-DD') AS day,
      coalesce(pt.base_currency, pt.currency) AS currency,
      SUM(public.report_kept(pt)) AS total,
      COUNT(*) AS orders
    FROM public.payment_transactions pt
    WHERE pt.status IN ('completed', 'partially_refunded')
      AND pt.created_at >= p_start_date
      AND pt.created_at <= p_end_date
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1, 2
  ) per_currency
  GROUP BY per_currency.day
  ORDER BY per_currency.day ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb;
BEGIN
  IF NOT (SELECT public.is_admin()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF p_today_start IS NULL OR p_month_start IS NULL THEN RAISE EXCEPTION 'Date boundaries are required'; END IF;
  WITH amounts AS (
    SELECT upper(coalesce(base_currency, currency)) AS currency, status, created_at, public.report_returned(pt) AS refunded,
      CASE WHEN status IN ('completed', 'partially_refunded') THEN public.report_kept(pt) ELSE 0 END AS retained,
      status IN ('completed', 'partially_refunded') AS paid
    FROM public.payment_transactions pt
  ), currencies AS (
    SELECT currency,
      count(*) FILTER (WHERE paid) AS transactions,
      count(*) FILTER (WHERE paid AND created_at >= p_today_start) AS today_transactions,
      count(*) FILTER (WHERE paid AND created_at >= p_month_start) AS month_transactions,
      coalesce(sum(retained), 0) AS revenue,
      coalesce(sum(retained) FILTER (WHERE created_at >= p_today_start), 0) AS today,
      coalesce(sum(retained) FILTER (WHERE created_at >= p_month_start), 0) AS month,
      coalesce(sum(refunded) FILTER (WHERE refunded > 0), 0) AS refunds,
      count(*) FILTER (WHERE status = 'pending') AS pending
    FROM amounts GROUP BY currency
  )
  SELECT jsonb_build_object(
    'total_transactions', coalesce(sum(transactions), 0),
    'total_revenue', coalesce(sum(revenue), 0),
    'today_revenue', coalesce(sum(today), 0),
    'this_month_revenue', coalesce(sum(month), 0),
    'refunded_amount', coalesce(sum(refunds), 0),
    'pending_count', coalesce(sum(pending), 0),
    'total_revenue_by_currency', coalesce(jsonb_object_agg(currency, revenue) FILTER (WHERE transactions > 0), '{}'::jsonb),
    'today_revenue_by_currency', coalesce(jsonb_object_agg(currency, today) FILTER (WHERE today_transactions > 0), '{}'::jsonb),
    'this_month_revenue_by_currency', coalesce(jsonb_object_agg(currency, month) FILTER (WHERE month_transactions > 0), '{}'::jsonb),
    'refunded_amount_by_currency', coalesce(jsonb_object_agg(currency, refunds) FILTER (WHERE refunds > 0), '{}'::jsonb),
    'by_currency', coalesce(jsonb_object_agg(currency, jsonb_build_object('total_revenue', revenue, 'transaction_count', transactions)) FILTER (WHERE transactions > 0), '{}'::jsonb)
  ) INTO result FROM currencies;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_revenue_groups(p_start timestamptz DEFAULT NULL, p_end timestamptz DEFAULT NULL, p_product_id uuid DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb;
BEGIN
  IF NOT (SELECT public.is_admin()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(groups)), '[]'::jsonb) INTO result FROM (
    SELECT product_id, upper(coalesce(base_currency, currency)) AS currency, status,
      date_trunc('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS created_at,
      sum(CASE WHEN status = 'refunded' THEN 0 ELSE public.report_kept(pt) END) AS amount,
      sum(public.report_returned(pt)) AS refunded_amount, count(*) AS transaction_count
    FROM public.payment_transactions pt
    WHERE status IN ('completed', 'partially_refunded', 'refunded')
      AND (p_start IS NULL OR created_at >= p_start)
      AND (p_end IS NULL OR created_at <= p_end)
      AND (p_product_id IS NULL OR product_id = p_product_id)
    GROUP BY product_id, upper(coalesce(base_currency, currency)), status, date_trunc('day', created_at AT TIME ZONE 'UTC')
  ) groups;
  RETURN result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_revenue_groups(timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_revenue_groups(timestamptz, timestamptz, uuid) TO authenticated, service_role;

-- ===== Sale units of a converted order =====
-- A converted line holds the buyer-currency price; the checkout saves the product-currency one beside it.
CREATE OR REPLACE FUNCTION public.process_stripe_payment_completion_with_bump(session_id_param text, product_id_param uuid, customer_email_param text, amount_total numeric, currency_param text,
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
    IF product.sale_price=(CASE WHEN tx.base_currency IS NOT NULL THEN (tx.metadata->>'base_unit_price')::numeric ELSE line.unit_price END) AND product.sale_quantity_limit IS NOT NULL AND NOT coalesce(product.event_mode,false)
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

-- ===== #153: a key that became valid again stays queued =====
-- The retry worker judged the key before this call. The entry is removed first and the key checked again after:
-- a won dispute either sees the removal (and registers the mail anew) or restored the key before the check.
CREATE OR REPLACE FUNCTION public.finish_license_mail(p_retry_id uuid, p_completed boolean, p_error text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE item public.auth_mail_retries;
BEGIN
  IF NOT p_completed THEN
    UPDATE public.auth_mail_retries SET next_attempt_at=now()+interval '2 minutes',last_error=left(p_error,40) WHERE id=p_retry_id;
    RETURN;
  END IF;
  BEGIN
    DELETE FROM public.auth_mail_retries WHERE id=p_retry_id RETURNING * INTO item;
    IF p_error='stale' THEN
      DELETE FROM public.license_mail_receipts WHERE mail_key=item.license_mail_key;
      IF public.license_mail_is_current(item.email, CASE WHEN jsonb_typeof(item.data->'license_keys')='object'
          THEN (SELECT jsonb_agg(k.value) FROM jsonb_each(item.data->'license_keys') k)
          ELSE jsonb_build_array(item.data->>'license_key') END) THEN
        RAISE EXCEPTION 'license mail is current' USING ERRCODE='P0453';
      END IF;
    END IF;
  EXCEPTION WHEN SQLSTATE 'P0453' THEN
    -- Due again at once, and the refused pass costs no attempt.
    UPDATE public.auth_mail_retries SET next_attempt_at=now(),attempts=greatest(attempts-1,0) WHERE id=p_retry_id;
  END;
END $$;

-- ===== #174: a full refund returns the sale units to the limit =====
-- One row per order and product with the units the order added to products.sale_quantity_sold. The status
-- trigger is the single place that returns them (Stripe webhook, panel, API, refund request, transfer) and takes
-- them again when a failed refund restores the order, also to an open or lost dispute. Orders paid before this release have no row.
-- A key of its own: (transaction_id, product_id) as the primary key would make PostgREST read this table as a
-- second relationship between orders and products and refuse their embeds.
CREATE TABLE IF NOT EXISTS public.sale_unit_counts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES public.payment_transactions(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  units integer NOT NULL CHECK (units > 0),
  returned_at timestamptz,
  UNIQUE (transaction_id, product_id)
);
CREATE INDEX IF NOT EXISTS sale_unit_counts_product_idx ON public.sale_unit_counts(product_id);
ALTER TABLE public.sale_unit_counts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role full access to sale_unit_counts" ON public.sale_unit_counts;
CREATE POLICY "Service role full access to sale_unit_counts" ON public.sale_unit_counts TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON TABLE public.sale_unit_counts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.sale_unit_counts_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sale_unit_counts TO service_role;

CREATE OR REPLACE FUNCTION public.move_sale_units() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE item record; refunded boolean := NEW.status = 'refunded';
BEGIN
  FOR item IN SELECT product_id FROM public.sale_unit_counts WHERE transaction_id = NEW.id ORDER BY product_id LOOP
    -- The product first, as reset_sale_quantity_sold locks it.
    PERFORM 1 FROM public.products WHERE id = item.product_id FOR NO KEY UPDATE;
    WITH moved AS (
      UPDATE public.sale_unit_counts SET returned_at = CASE WHEN refunded THEN now() END
        WHERE transaction_id = NEW.id AND product_id = item.product_id AND (returned_at IS NULL) = refunded
        RETURNING units
    )
    UPDATE public.products p SET sale_quantity_sold =
        greatest(0, coalesce(p.sale_quantity_sold, 0) + CASE WHEN refunded THEN -moved.units ELSE moved.units END)
      FROM moved WHERE p.id = item.product_id;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.move_sale_units() FROM PUBLIC, anon, authenticated;

-- Triggers fire in name order: this one runs before those that release access, so a refund locks the product
-- before the access row, as a purchase does.
DROP TRIGGER IF EXISTS adjust_sale_units ON public.payment_transactions;
CREATE TRIGGER adjust_sale_units AFTER UPDATE OF status ON public.payment_transactions FOR EACH ROW
    WHEN (NEW.status IS DISTINCT FROM OLD.status AND (NEW.status IN ('refunded', 'completed', 'partially_refunded')
      OR (OLD.status = 'refunded' AND NEW.status = 'disputed')))
    EXECUTE FUNCTION public.move_sale_units();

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
    WHERE li.transaction_id=tx.id AND (tx.pricing_snapshot_version IS NOT NULL OR li.item_type='main_product')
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
    PERFORM public.grant_product_and_bundle_components(p_user_id,tx.product_id,NULL,tx.id);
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

CREATE OR REPLACE FUNCTION public.reset_sale_quantity_sold(p_product_id uuid, p_performed_by uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_previous integer;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_product_id IS NULL OR p_performed_by IS NULL THEN
    RAISE EXCEPTION 'Invalid counter reset' USING ERRCODE = '22023';
  END IF;
  SELECT sale_quantity_sold INTO v_previous FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.products SET sale_quantity_sold = 0 WHERE id = p_product_id;
  -- Units sold before the reset never return to the new pool.
  DELETE FROM public.sale_unit_counts WHERE product_id = p_product_id;
  INSERT INTO public.audit_log (table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES ('products', 'UPDATE', p_performed_by, p_performed_by,
    jsonb_build_object('action', 'product.sale_counter.reset', 'product_id', p_product_id, 'sale_quantity_sold', coalesce(v_previous, 0)),
    jsonb_build_object('action', 'product.sale_counter.reset', 'product_id', p_product_id, 'sale_quantity_sold', 0));
  RETURN coalesce(v_previous, 0);
END $$;

-- ===== Licenses of free bundle claims =====
-- The bundle whose free claim issued a component license, under the component's own claim number.
ALTER TABLE public.issued_licenses ADD COLUMN IF NOT EXISTS claimed_bundle_id uuid;
ALTER TABLE public.issued_licenses ADD COLUMN IF NOT EXISTS bundle_mail_batch text;

-- Removing a free bundle with its license also takes the component licenses its claims issued.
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
        -- A free bundle numbers each component license separately. Where the bundle's own license is revoked,
        -- the component keys its claims issued go too, unless another bundle still held by a free claim has them.
        IF EXISTS (SELECT 1 FROM public.issued_licenses l WHERE l.product_id = a.product_id AND l.revoked_at IS NOT NULL
            AND l.order_id IN ('access_' || a.id::text, 'free_' || a.user_id::text || '_' || a.product_id::text)) THEN
          PERFORM public.revoke_issued_licenses(ARRAY(
            SELECT l.id FROM public.issued_licenses l
            WHERE l.user_id = a.user_id AND l.claimed_bundle_id IS NOT NULL AND l.revoked_at IS NULL
              AND (l.claimed_bundle_id = a.product_id
                OR l.product_id IN (SELECT i.component_product_id FROM public.bundle_items i WHERE i.bundle_product_id = a.product_id))
              AND NOT EXISTS (SELECT 1 FROM public.user_product_access held
                JOIN public.bundle_items i ON i.bundle_product_id = held.product_id
                WHERE held.user_id = a.user_id AND held.id <> a.id AND held.grant_source = 'free' AND i.component_product_id = l.product_id)
            ORDER BY l.id), NULL, 'manual');
        END IF;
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

-- =============================================================================
-- Refund decisions: the seller's answer is shown to the buyer
-- =============================================================================
-- Only decisions taken from now on write it; older notes (admin_response) may have been
-- written for the seller alone, so the buyer can no longer read that column.
ALTER TABLE public.refund_requests ADD COLUMN IF NOT EXISTS buyer_message text
  CONSTRAINT refund_requests_buyer_message_check CHECK (buyer_message IS NULL OR length(buyer_message) <= 2000);

REVOKE SELECT ON public.refund_requests FROM authenticated;
GRANT SELECT (id, transaction_id, user_id, customer_email, product_id, reason, status, requested_amount, currency,
  buyer_message, admin_id, processed_at, created_at, updated_at) ON public.refund_requests TO authenticated;

CREATE OR REPLACE FUNCTION public.decide_refund_request(p_request_id uuid, p_status text, p_admin_id uuid, p_admin_response text, p_actor jsonb, p_expected_status text, p_decided_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS SETOF public.refund_requests
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM public.set_business_event_actor(p_actor);
  IF p_status NOT IN ('pending','approved','rejected') THEN RAISE EXCEPTION 'Invalid refund request status' USING ERRCODE='22023'; END IF;
  RETURN QUERY UPDATE public.refund_requests SET status=p_status,
    admin_id=CASE WHEN p_status='pending' THEN NULL ELSE p_admin_id END,
    admin_response=CASE WHEN p_status='pending' THEN NULL ELSE p_admin_response END,
    buyer_message=CASE WHEN p_status='pending' THEN NULL ELSE nullif(btrim(p_admin_response), '') END,
    processed_at=CASE WHEN p_status='pending' THEN NULL ELSE now() END, updated_at=now()
    WHERE id=p_request_id AND status=p_expected_status
      -- Only the approval that was made is undone.
      AND (p_status<>'pending' OR (status='approved' AND processed_at=p_decided_at))
    RETURNING *;
END $$;

-- ===== D1: a failed grant leaves the guest purchase unclaimed =====
CREATE OR REPLACE FUNCTION public.grant_product_and_bundle_components(user_id_param uuid, product_id_param uuid, override_duration_days_param integer DEFAULT NULL::integer, transaction_id_param uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  previous_paid_order text := current_setting('sellf.paid_order', true);
  granted integer;
  main jsonb;
BEGIN
  PERFORM set_config('sellf.paid_order', coalesce(transaction_id_param::text, ''), true);
  main := public.grant_product_access_service_role(
    user_id_param, product_id_param, override_duration_days_param => override_duration_days_param
  );
  granted := 1 + public.grant_bundle_components(user_id_param, product_id_param, transaction_id_param);
  PERFORM set_config('sellf.paid_order', coalesce(previous_paid_order, ''), true);
  -- A disabled product keeps answering success; any other failed main grant is reported, so a claim is retried.
  IF NOT (main->>'success')::boolean AND main->>'error' IS DISTINCT FROM 'Product not found or inactive' THEN
    RETURN jsonb_build_object('success', false, 'error', main->>'error');
  END IF;
  RETURN jsonb_build_object('success', true, 'granted', granted);
END $$;

CREATE OR REPLACE FUNCTION public._claim_guest_purchases_before_disputes(p_user_id uuid) RETURNS json
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '30s'
    AS $$
DECLARE email text; claim record; bump record; result jsonb; claimed integer:=0; done integer;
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
      done:=1;
      UPDATE public.payment_transactions SET user_id=p_user_id,updated_at=now()
        WHERE id=claim.transaction_id AND user_id IS NULL AND lower(customer_email)=lower(email);
      IF claim.product_id=claim.main_product_id THEN
        FOR bump IN SELECT product_id,access_duration_override FROM public.payment_line_items
          WHERE transaction_id=claim.transaction_id AND item_type='order_bump' LOOP
          result:=public.grant_product_and_bundle_components(p_user_id,bump.product_id,bump.access_duration_override,claim.transaction_id);
          IF (result->>'success')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access grant failed'; END IF;
          done:=done+1;
        END LOOP;
      END IF;
      claimed:=claimed+done;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_admin_action('guest_claim_grant_failure','guest_purchases',claim.id::text,
        jsonb_build_object('user_id',p_user_id,'product_id',claim.product_id,'transaction_id',claim.transaction_id));
    END;
    PERFORM set_config('sellf.transfer_order','',true);
  END LOOP;
  RETURN json_build_object('success',true,'claimed_count',claimed,'user_email',email);
END $$;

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
          -- A failed grant undoes the others and leaves the purchase for the next claim.
          BEGIN
          IF (public.grant_product_and_bundle_components(current_user_id, product_id_param, NULL, existing_transaction_id)->>'success')::boolean
            IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access grant failed' USING ERRCODE = 'SF001'; END IF;
            PERFORM set_config('sellf.paid_order',existing_transaction_id::text,true);

          FOR bump_rec IN
            SELECT pli.product_id, pli.access_duration_override
            FROM public.payment_line_items pli
            WHERE pli.transaction_id = existing_transaction_id
              AND pli.item_type = 'order_bump'
          LOOP
            IF (public.grant_product_and_bundle_components(
              current_user_id, bump_rec.product_id, bump_rec.access_duration_override, existing_transaction_id
            )->>'success')::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'Access grant failed' USING ERRCODE = 'SF001'; END IF;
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
          EXCEPTION WHEN SQLSTATE 'SF001' THEN NULL;
          END;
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

-- ===== D1: a closed inquiry that becomes a chargeback; an add-on disputed beside a subscription =====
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
  reopen boolean := false; reopened jsonb; saved_access jsonb; saved_guests jsonb;
  license record; restored_license public.issued_licenses; restored_licenses jsonb:='[]'; restorable_ids uuid[];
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
    -- A bank inquiry that came back as a chargeback suspends like a new dispute; a late inquiry event is skipped.
    IF p_status LIKE 'warning\_%' AND d.status NOT LIKE 'warning\_%' THEN RETURN NULL; END IF;
    reopen := d.status='warning_closed' AND p_status NOT LIKE 'warning\_%';
    IF d.closed AND (NOT p_closed OR d.status<>p_status) AND NOT reopen THEN RETURN NULL; END IF;
    IF d.status=p_status AND d.closed=p_closed THEN RETURN d.payload; END IF;
    reopened := CASE WHEN reopen THEN to_jsonb(stamp) ELSE d.payload#>'{dispute,reopenedAt}' END;
  END IF;
  IF d.stripe_dispute_id IS NULL OR reopen THEN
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
    IF reopen THEN
      saved_access := d.account_access; saved_guests := d.guest_access;
      UPDATE public.payment_disputes SET closed=false, suspended_at=stamp, account_access='[]',
          previous_payment_status=CASE WHEN t.status='disputed' THEN d.previous_payment_status ELSE t.status END
        WHERE stripe_dispute_id=p_dispute_id RETURNING * INTO d;
    ELSE
      INSERT INTO public.payment_disputes(stripe_dispute_id,transaction_id,status,previous_payment_status,suspended_at)
        VALUES(p_dispute_id,t.id,p_status,CASE WHEN t.status='disputed' THEN
          CASE WHEN coalesce(t.refunded_amount,0)>0 THEN 'partially_refunded' ELSE 'completed' END ELSE t.status END,stamp)
        RETURNING * INTO d;
    END IF;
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
        -- Also an access a subscription holds, when this order added its own period to it.
        AND (a.subscription_id IS NULL OR a.subscription_id=t.subscription_id
          OR t.access_terms ? (a.user_id::text||':'||a.product_id::text))
        AND (a.transfer_transaction_id IS NULL OR a.transfer_transaction_id=t.id) ORDER BY a.id FOR UPDATE
      LOOP
        d.account_access := d.account_access||jsonb_build_array(original);
      END LOOP;
      -- What the closed inquiry had saved and could not give back stays with the dispute.
      SELECT d.account_access||coalesce(jsonb_agg(o),'[]') INTO d.account_access FROM jsonb_array_elements(saved_access) o
        WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) n WHERE n->>'id'=o->>'id');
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
      SELECT d.guest_access||coalesce(jsonb_agg(o),'[]') INTO d.guest_access FROM jsonb_array_elements(saved_guests) o
        WHERE NOT EXISTS(SELECT 1 FROM public.guest_purchases g WHERE g.id=(o->>'id')::uuid)
          AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d.guest_access) n WHERE n->>'id'=o->>'id');
      UPDATE public.payment_disputes SET account_access=d.account_access,guest_access=d.guest_access WHERE stripe_dispute_id=p_dispute_id;
    END IF;
  END IF;

  next_status := CASE
    WHEN t.status IN ('refunded','cancelled') THEN t.status
    WHEN NOT public.dispute_kept_by_seller(p_status) OR EXISTS(
      SELECT 1 FROM public.payment_disputes other WHERE other.transaction_id=t.id
        AND other.stripe_dispute_id<>p_dispute_id AND NOT public.dispute_kept_by_seller(other.status)
    ) THEN 'disputed'
    WHEN coalesce(t.refunded_amount,0)>=t.amount THEN 'refunded'
    WHEN coalesce(t.refunded_amount,0)>0 THEN 'partially_refunded'
    ELSE 'completed' END;
  IF public.dispute_kept_by_seller(p_status) AND next_status IN ('completed','partially_refunded') THEN
    -- The last win also gives back what the order's other disputes had suspended.
    SELECT d.account_access||coalesce(jsonb_agg(o.item),'[]') INTO d.account_access FROM (
      SELECT DISTINCT ON (i->>'id') i AS item FROM public.payment_disputes other, jsonb_array_elements(other.account_access) i
      WHERE other.transaction_id=t.id AND other.stripe_dispute_id<>p_dispute_id ORDER BY i->>'id', other.suspended_at DESC
    ) o WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) n WHERE n->>'id'=o.item->>'id');
    SELECT d.guest_access||coalesce(jsonb_agg(o.item),'[]') INTO d.guest_access FROM (
      SELECT DISTINCT ON (i->>'id') i AS item FROM public.payment_disputes other, jsonb_array_elements(other.guest_access) i
      WHERE other.transaction_id=t.id AND other.stripe_dispute_id<>p_dispute_id ORDER BY i->>'id', other.suspended_at DESC
    ) o WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(d.guest_access) n WHERE n->>'id'=o.item->>'id');
    UPDATE public.payment_disputes SET account_access=d.account_access,guest_access=d.guest_access WHERE stripe_dispute_id=p_dispute_id;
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
    can_restore := next_status IN ('completed','partially_refunded');
    IF can_restore THEN
      PERFORM l.id FROM public.issued_licenses l WHERE l.order_id=ANY(public.license_order_references(t)) ORDER BY l.id FOR UPDATE;
      -- Each key must still belong to the dispute that recorded its suspension.
      restorable_ids := ARRAY(
        SELECT l.id FROM public.payment_disputes owner_dispute
        JOIN public.issued_licenses l ON l.revoked_by_dispute_id=owner_dispute.stripe_dispute_id
          AND l.id=ANY(owner_dispute.revoked_license_ids)
        WHERE owner_dispute.transaction_id=t.id AND public.dispute_kept_by_seller(owner_dispute.status)
          AND l.revoked_at IS NOT NULL
      );
      FOR license IN SELECT l.id FROM public.issued_licenses l WHERE l.id=ANY(restorable_ids)
        AND NOT EXISTS(SELECT 1 FROM public.issued_licenses other WHERE other.original_seller_id=l.original_seller_id
          AND other.order_id=l.order_id AND other.revoked_at IS NOT NULL AND NOT other.id=ANY(restorable_ids))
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
      'licenseRestored',jsonb_array_length(restored_licenses)>0,'restoredLicenses',restored_licenses,'restoredAccess',restored_access)
      ||jsonb_strip_nulls(jsonb_build_object('reopenedAt',reopened)));
  IF t.subscription_id IS NOT NULL THEN result:=result||jsonb_build_object('subscription',jsonb_build_object(
    'id',t.subscription_id,'stripeSubscriptionId',stripe_subscription)); END IF;
  UPDATE public.payment_disputes SET payload=result WHERE stripe_dispute_id=p_dispute_id;
  PERFORM set_config('sellf.event_context','',true);
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.access_entitled_end(p_user_id uuid, p_product_id uuid, p_dispute_id text) RETURNS TABLE(live boolean, ends timestamp with time zone, manual_set boolean)
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access; term_key text := p_user_id::text || ':' || p_product_id::text;
  indep jsonb; is_set boolean; set_version integer; chain_end timestamptz; link record;
  cap_open boolean; cap timestamptz;
  sub_any boolean; sub_open boolean; sub_end timestamptz; bundle_open boolean; bundle_end timestamptz; result timestamptz;
  paid_base timestamptz;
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
  SELECT count(*) > 0, bool_or(s.ends IS NULL), max(s.ends), max(s.ends) FILTER (WHERE s.ended)
  INTO sub_any, sub_open, sub_end, paid_base FROM (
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
          AND coalesce(i->>'subscription_id', s.id::text) = s.id::text) END AS ends, s.status = 'canceled' AS ended
    FROM public.subscriptions s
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
  FOR link IN
    SELECT (o.access_terms->term_key->>'grantedAt')::timestamptz AS starts, (o.access_terms->term_key->>'expiresAt')::timestamptz AS ends, o.id::text AS k,
      NULL::timestamptz AS capped, (o.access_terms->term_key->>'grantExpiresAt')::timestamptz AS granted_end
    FROM public.payment_transactions o
    WHERE o.id IN (SELECT public.standing_access_orders(p_user_id, p_product_id, a.transfer_transaction_id))
      AND coalesce((o.access_terms->term_key->>'own')::boolean, false)
      AND o.access_terms->term_key->>'accessId' = a.id::text
      AND (NOT is_set OR coalesce((o.access_terms->term_key->>'grantVersion')::integer, 0) > set_version)
    UNION ALL
    SELECT (indep->>'grantedAt')::timestamptz, (indep->>'expiresAt')::timestamptz, '', NULL, NULL
    WHERE indep->>'kind' = 'add' AND indep->>'grantedAt' IS NOT NULL
    UNION ALL
    -- A bundle granted by hand: the component's own period, never beyond the bundle access as it is now.
    SELECT m.granted_at, m.granted_at + make_interval(days => m.duration_days), m.bundle_access_id::text, b.access_expires_at, NULL
    FROM public.bundle_manual_components m JOIN public.user_product_access b ON b.id = m.bundle_access_id
    WHERE m.component_access_id = a.id AND (NOT is_set OR m.grant_version > set_version)
    ORDER BY 1 NULLS FIRST, 3
  LOOP
    IF link.ends IS NULL AND link.capped IS NULL THEN RETURN QUERY SELECT true, NULL::timestamptz, is_set; RETURN; END IF;
    IF link.ends IS NULL THEN chain_end := greatest(chain_end, link.capped);
    ELSIF link.ends > link.starts THEN
      -- A period bought on top of the paid time of an ended subscription still follows that time.
      IF link.granted_end >= paid_base + (link.ends - link.starts) THEN chain_end := greatest(chain_end, paid_base); END IF;
      chain_end := greatest(chain_end, least(greatest(chain_end, link.starts) + (link.ends - link.starts), link.capped));
    END IF;
  END LOOP;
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

-- ===== D1: the buyer never reads the answer to an earlier decision =====
CREATE OR REPLACE FUNCTION public.create_refund_request(transaction_id_param uuid, reason_param text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '10s'
    AS $$
DECLARE
    current_user_id UUID;
    transaction_record RECORD;
    eligibility JSONB;
    new_request_id UUID;
BEGIN
    IF NOT public.check_rate_limit('create_refund_request', 10, 3600) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Rate limit exceeded. Please try again later.');
    END IF;

    current_user_id := auth.uid();

    IF current_user_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
    END IF;

    eligibility := public.check_refund_eligibility(transaction_id_param);

    IF NOT (eligibility->>'eligible')::boolean THEN
        RETURN jsonb_build_object('success', false, 'error', eligibility->>'reason', 'details', eligibility);
    END IF;

    SELECT pt.*
    INTO transaction_record
    FROM public.payment_transactions pt
    WHERE pt.id = transaction_id_param;

    IF NOT FOUND OR transaction_record.user_id IS DISTINCT FROM current_user_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'You can only request refunds for your own purchases');
    END IF;

    -- A cancelled request is reopened as the new one (one row per order).
    UPDATE public.refund_requests SET
        status = 'pending', reason = reason_param,
        requested_amount = transaction_record.amount - COALESCE(transaction_record.refunded_amount, 0),
        currency = transaction_record.currency,
        admin_id = NULL, admin_response = NULL, buyer_message = NULL, processed_at = NULL,
        created_at = NOW(), updated_at = NOW()
    WHERE transaction_id = transaction_id_param AND status = 'cancelled'
    RETURNING id INTO new_request_id;

    IF new_request_id IS NULL THEN
        -- unique_pending_request is deferred; checking it now turns a lost race into the friendly error below.
        SET CONSTRAINTS public.unique_pending_request IMMEDIATE;
        INSERT INTO public.refund_requests (
            transaction_id, user_id, customer_email, product_id, reason,
            requested_amount, currency, status
        ) VALUES (
            transaction_id_param, current_user_id, transaction_record.customer_email,
            transaction_record.product_id, reason_param,
            transaction_record.amount - COALESCE(transaction_record.refunded_amount, 0),
            transaction_record.currency, 'pending'
        )
        RETURNING id INTO new_request_id;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'request_id', new_request_id,
        'status', 'pending',
        'message', 'Refund request submitted successfully'
    );

EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('success', false, 'error', 'A refund request already exists for this transaction');
END;
$$;

CREATE OR REPLACE FUNCTION public.process_refund_request(request_id_param uuid, action_param text, admin_response_param text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '10s'
    AS $$
DECLARE
    current_admin_id UUID;
    request_record RECORD;
BEGIN
    current_admin_id := auth.uid();

    IF NOT (select public.is_admin()) THEN
        RETURN jsonb_build_object('success', false, 'error', 'Admin privileges required');
    END IF;

    IF action_param NOT IN ('approve', 'reject') THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid action. Must be "approve" or "reject"');
    END IF;

    SELECT rr.*, pt.stripe_payment_intent_id, pt.status AS payment_status
    INTO request_record
    FROM public.refund_requests rr
    JOIN public.payment_transactions pt ON rr.transaction_id = pt.id
    WHERE rr.id = request_id_param
    FOR UPDATE OF rr;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Refund request not found');
    END IF;

    IF request_record.status != 'pending' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Request already processed', 'current_status', request_record.status);
    END IF;

    -- An approval has to be able to return money; otherwise it would block a later real refund.
    IF action_param = 'approve' AND request_record.payment_status NOT IN ('completed', 'partially_refunded') THEN
        RETURN jsonb_build_object('success', false, 'error', 'payment_not_refundable',
            'payment_status', request_record.payment_status);
    END IF;

    UPDATE public.refund_requests
    SET
        status = CASE WHEN action_param = 'approve' THEN 'approved' ELSE 'rejected' END,
        admin_id = current_admin_id,
        admin_response = admin_response_param,
        buyer_message = nullif(btrim(admin_response_param), ''),
        processed_at = NOW(),
        updated_at = NOW()
    WHERE id = request_id_param;

    IF action_param = 'approve' THEN
        RETURN jsonb_build_object(
            'success', true,
            'status', 'approved',
            'message', 'Refund request approved. Process refund via Stripe.',
            'transaction_id', request_record.transaction_id,
            'stripe_payment_intent_id', request_record.stripe_payment_intent_id,
            'amount', request_record.requested_amount,
            'currency', request_record.currency
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'status', 'rejected',
        'message', 'Refund request rejected',
        'admin_response', admin_response_param
    );
END;
$$;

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
      UPDATE public.refund_requests SET status = 'pending', admin_id = NULL, admin_response = NULL, buyer_message = NULL,
        processed_at = NULL,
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

-- ===== D1: the coupon limit per person ignores the case of the address =====
CREATE OR REPLACE FUNCTION public.normalize_coupon_redemption_email() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  NEW.customer_email := lower(btrim(NEW.customer_email));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.normalize_coupon_redemption_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_coupon_redemption_email() TO service_role;
CREATE OR REPLACE TRIGGER normalize_coupon_redemption_email BEFORE INSERT OR UPDATE OF customer_email ON public.coupon_redemptions
  FOR EACH ROW EXECUTE FUNCTION public.normalize_coupon_redemption_email();
UPDATE public.coupon_redemptions SET customer_email = lower(btrim(customer_email))
  WHERE customer_email IS DISTINCT FROM lower(btrim(customer_email));

-- ===== F2: registration for a free event date =====
-- An event order whose total is zero (a 0 price tier or a full-discount code) is a completed order of provider 'free':
-- no gateway, no refund, no invoice. Every other order keeps an amount above zero.
INSERT INTO public.payment_providers(id, kind) VALUES ('free', 'external') ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.payment_transactions DROP CONSTRAINT IF EXISTS payment_transactions_amount_check;
ALTER TABLE public.payment_transactions ADD CONSTRAINT payment_transactions_amount_check CHECK (
  amount <= 99999999 AND (
    (amount > 0 AND payment_provider <> 'free')
    OR (amount = 0 AND (payment_provider = 'free' OR (subscription_id IS NOT NULL AND stripe_invoice_id IS NOT NULL)))
  )
);

-- What the registration asked for (date, quantity, participants, add-ons, code), kept until the address is confirmed.
ALTER TABLE public.free_grant_contexts ADD COLUMN IF NOT EXISTS event_order jsonb
  CONSTRAINT free_grant_contexts_event_order_check CHECK (event_order IS NULL OR
    (jsonb_typeof(event_order) = 'object' AND octet_length(event_order::text) <= 65536));

DROP FUNCTION IF EXISTS public.prepare_free_grant(text, uuid, jsonb);
CREATE OR REPLACE FUNCTION public.prepare_free_grant(p_email text, p_product_id uuid, p_values jsonb, p_event_order jsonb DEFAULT NULL::jsonb) RETURNS uuid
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
 INSERT INTO public.free_grant_contexts(email,product_id,custom_field_values,event_order) VALUES(lower(trim(p_email)),p_product_id,p_values,p_event_order) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.prepare_free_grant(text, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_free_grant(text, uuid, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.pending_free_grant_products() RETURNS TABLE(product_id uuid, slug text, request_id uuid, custom_field_values jsonb)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
 WITH owner AS (SELECT lower(email) AS email FROM auth.users WHERE id=(select auth.uid()) AND email_confirmed_at IS NOT NULL),
 intents AS (SELECT l.product_id FROM public.legacy_pending_free_grant_products() l
  UNION SELECT c.product_id FROM public.free_grant_contexts c,owner u WHERE c.email=u.email AND c.claimed_at IS NULL AND c.expires_at>now())
 SELECT p.id,p.slug,c.id,c.custom_field_values FROM intents i JOIN public.products p ON p.id=i.product_id CROSS JOIN owner u
 LEFT JOIN LATERAL(SELECT * FROM public.free_grant_contexts c WHERE c.email=u.email AND c.product_id=p.id AND c.claimed_at IS NULL AND c.expires_at>now() ORDER BY created_at DESC LIMIT 1)c ON true
 -- A saved event registration waits also for a buyer who already holds another date of the product.
 WHERE (c.event_order IS NOT NULL AND p.is_active) OR (public.is_free_claimable_product(p.id) AND NOT EXISTS(SELECT 1 FROM public.user_product_access a WHERE a.user_id=(select auth.uid()) AND a.product_id=p.id AND (a.access_expires_at IS NULL OR a.access_expires_at>now())));
$$;

-- Order, seat and access in one transaction; the saved request is used up once, so a second click returns the same order.
CREATE OR REPLACE FUNCTION public.place_free_event_order(p_context_id uuid, p_user_id uuid, p_order jsonb, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE context public.free_grant_contexts%ROWTYPE; buyer text; result jsonb; txid uuid;
BEGIN
  SELECT lower(email) INTO buyer FROM auth.users WHERE id = p_user_id AND email_confirmed_at IS NOT NULL;
  SELECT * INTO context FROM public.free_grant_contexts
    WHERE id = p_context_id AND email = buyer AND product_id = (p_order->>'product_id')::uuid AND event_order IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request_unavailable' USING ERRCODE = 'P0002'; END IF;
  IF context.claimed_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'already', true, 'transaction_id', context.event_order->>'transaction_id');
  END IF;
  IF context.expires_at <= now() THEN RAISE EXCEPTION 'request_unavailable' USING ERRCODE = 'P0002'; END IF;
  result := public.place_order(p_order || jsonb_build_object('payment_provider', 'free', 'session_id', NULL,
    'stripe_payment_intent_id', NULL, 'user_id', p_user_id, 'customer_email', buyer), p_lines);
  txid := (result->>'transaction_id')::uuid;
  -- The amount check refuses a 'free' order with a price; completion grants access and confirms the seat.
  result := public.complete_offline_order(txid, 0);
  IF NOT coalesce((result->>'success')::boolean, false) THEN RAISE EXCEPTION 'Free order not completed'; END IF;
  UPDATE public.payment_transactions SET paid_at = now() WHERE id = txid;
  UPDATE public.free_grant_contexts SET claimed_at = now(),
    event_order = event_order || jsonb_build_object('transaction_id', txid) WHERE id = context.id;
  RETURN jsonb_build_object('success', true, 'already', false, 'transaction_id', txid);
END;
$$;
REVOKE ALL ON FUNCTION public.place_free_event_order(uuid, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_free_event_order(uuid, uuid, jsonb, jsonb) TO service_role;

-- The seller withdraws a free registration: the status change releases the seat and the access of the order.
CREATE OR REPLACE FUNCTION public.cancel_free_order(p_transaction_id uuid, p_admin_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.payment_transactions SET status = 'cancelled', cancel_reason = 'admin', updated_at = now()
    WHERE id = p_transaction_id AND payment_provider = 'free' AND status = 'completed';
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.audit_log(table_name, operation, performed_by, new_values) VALUES ('payment_transactions', 'UPDATE', p_admin_id,
    jsonb_build_object('action', 'order.free_cancelled', 'transaction_id', p_transaction_id));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.cancel_free_order(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_free_order(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.release_transfer_access() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE buyer uuid; product uuid;
BEGIN
  IF NOT coalesce(public.payment_provider_kind(NEW.payment_provider) IN ('offline', 'external'), false) THEN RETURN NEW; END IF;
  IF (NEW.status = 'cancelled' AND OLD.status = 'awaiting_payment')
    OR (NEW.status = 'refunded' AND NEW.status IS DISTINCT FROM OLD.status)
    OR (NEW.status = 'cancelled' AND OLD.status = 'completed' AND NEW.payment_provider = 'free') THEN
    IF NEW.status = 'refunded' OR NEW.payment_provider = 'free' OR OLD.access_terms <> '{}'::jsonb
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
        IF NEW.status = 'refunded' OR NEW.payment_provider = 'free' OR OLD.access_terms ? (buyer::text || ':' || product::text)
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
      AND (t.payment_provider = 'free' OR public.payment_provider_kind(t.payment_provider) IS DISTINCT FROM 'external')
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

-- Consent to immediate delivery: a product setting, a snapshot on the order and its mail confirmation.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS delivery_consent_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_consent_text_pl text,
  ADD COLUMN IF NOT EXISTS delivery_consent_text_en text;
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_delivery_consent_check;
ALTER TABLE public.products ADD CONSTRAINT products_delivery_consent_check CHECK (
  coalesce(length(delivery_consent_text_pl), 0) <= 1000 AND coalesce(length(delivery_consent_text_en), 0) <= 1000
  AND (NOT delivery_consent_required
    OR (coalesce(btrim(delivery_consent_text_pl), '') <> '' AND coalesce(btrim(delivery_consent_text_en), '') <> '')));
GRANT INSERT (delivery_consent_required, delivery_consent_text_pl, delivery_consent_text_en),
  UPDATE (delivery_consent_required, delivery_consent_text_pl, delivery_consent_text_en) ON public.products TO authenticated;

ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS delivery_consent jsonb,
  ADD COLUMN IF NOT EXISTS delivery_consent_mailed_at timestamptz;
COMMENT ON COLUMN public.payment_transactions.delivery_consent IS 'What the buyer accepted at Pay: {required:false} or {required:true, acceptedAt, locale, items:[{text, version, productIds, productNames}]}. NULL: no record.';
ALTER TABLE public.subscription_checkout_fields ADD COLUMN IF NOT EXISTS delivery_consent jsonb;

-- place_order and bank_transfer_order carry the snapshot in the order metadata, so it is stored in the same insert.
CREATE OR REPLACE FUNCTION public.take_order_delivery_consent() RETURNS trigger
    LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.metadata ? 'delivery_consent' THEN
    NEW.delivery_consent := NEW.metadata->'delivery_consent';
    NEW.metadata := NEW.metadata - 'delivery_consent';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.take_order_delivery_consent() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS take_order_delivery_consent ON public.payment_transactions;
CREATE TRIGGER take_order_delivery_consent BEFORE INSERT ON public.payment_transactions
  FOR EACH ROW EXECUTE FUNCTION public.take_order_delivery_consent();

-- The purchase mail carries the confirmation of that consent.
CREATE OR REPLACE FUNCTION private.event_mail_keys() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT ARRAY['event_date','event_online_url','transfer_text','transfer','purchase_product','purchase_product_subject',
    'purchase_addons','purchase_amount','cancel_reason_text','license_expires_at','license_expires_text','access_on_placement',
    'mail_kind','pay_url','release_text','participants_url','license_keys','license_key','payment_received','lead_consent','license_replaced','delivery_consent']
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

-- BEGIN coupon emails
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS legacy_oto_duplicate boolean NOT NULL DEFAULT false;
DROP INDEX IF EXISTS public.idx_coupons_oto_free_unique;

CREATE OR REPLACE FUNCTION public.normalize_coupon_emails() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.legacy_oto_duplicate := false;
  END IF;
  IF jsonb_typeof(NEW.allowed_emails) = 'array' THEN
    SELECT coalesce(jsonb_agg(address ORDER BY first_position), '[]'::jsonb)
      INTO NEW.allowed_emails
      FROM (
        SELECT lower(regexp_replace(value, '^[[:space:]]+|[[:space:]]+$', '', 'g')) AS address,
               min(position_no) AS first_position
          FROM jsonb_array_elements_text(NEW.allowed_emails) WITH ORDINALITY AS emails(value, position_no)
         GROUP BY 1
      ) AS distinct_emails;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.normalize_coupon_emails() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS normalize_coupon_emails ON public.coupons;
CREATE TRIGGER normalize_coupon_emails BEFORE INSERT OR UPDATE OF allowed_emails ON public.coupons
FOR EACH ROW EXECUTE FUNCTION public.normalize_coupon_emails();

UPDATE public.coupons SET allowed_emails = allowed_emails
 WHERE allowed_emails <> '[]'::jsonb;

-- Keep every issued code usable. The newest free code guards the key against concurrent inserts.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY oto_offer_id, allowed_emails, coupon_role ORDER BY created_at DESC, id
  ) AS ordinal
  FROM public.coupons
  WHERE source_transaction_id IS NULL AND is_oto_coupon AND oto_offer_id IS NOT NULL AND coupon_role IS NOT NULL
    AND NOT legacy_oto_duplicate
)
UPDATE public.coupons c SET legacy_oto_duplicate = true
FROM ranked r WHERE c.id = r.id AND r.ordinal > 1;

CREATE UNIQUE INDEX idx_coupons_oto_free_unique ON public.coupons (oto_offer_id, allowed_emails, coupon_role)
WHERE source_transaction_id IS NULL AND is_oto_coupon = true AND NOT legacy_oto_duplicate;
-- END coupon emails

-- Keep legacy goals in the shop currency until explicitly saved.
ALTER TABLE public.revenue_goals ADD COLUMN IF NOT EXISTS currency text
  CONSTRAINT revenue_goals_currency_check CHECK (currency ~ '^[A-Z]{3}$');

DROP FUNCTION IF EXISTS public.get_revenue_goal(uuid);
DROP FUNCTION IF EXISTS public.set_revenue_goal(bigint, timestamptz, uuid);

CREATE FUNCTION public.get_revenue_goal(p_product_id uuid DEFAULT NULL::uuid) RETURNS TABLE(goal_amount bigint, start_date timestamp with time zone, currency text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  RETURN QUERY
  SELECT rg.goal_amount, rg.start_date, rg.currency
  FROM public.revenue_goals rg
  WHERE (p_product_id IS NULL AND rg.product_id IS NULL)
     OR (p_product_id IS NOT NULL AND rg.product_id = p_product_id);
END;
$$;


ALTER FUNCTION public.get_revenue_goal(p_product_id uuid) OWNER TO postgres;

COMMENT ON FUNCTION public.get_revenue_goal(p_product_id uuid) IS '@graphql({"include": false})';
REVOKE ALL ON FUNCTION public.get_revenue_goal(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_revenue_goal(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_revenue_goal(p_goal_amount bigint, p_start_date timestamp with time zone, p_currency text, p_product_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  IF p_product_id IS NULL THEN
    INSERT INTO public.revenue_goals (product_id, goal_amount, start_date, currency, updated_at)
    VALUES (NULL, p_goal_amount, p_start_date, p_currency, NOW())
    ON CONFLICT ((1)) WHERE product_id IS NULL
    DO UPDATE SET
      goal_amount = EXCLUDED.goal_amount,
      currency = EXCLUDED.currency,
      start_date = EXCLUDED.start_date,
      updated_at = NOW();
  ELSE
    INSERT INTO public.revenue_goals (product_id, goal_amount, start_date, currency, updated_at)
    VALUES (p_product_id, p_goal_amount, p_start_date, p_currency, NOW())
    ON CONFLICT (product_id) WHERE product_id IS NOT NULL
    DO UPDATE SET
      goal_amount = EXCLUDED.goal_amount,
      currency = EXCLUDED.currency,
      start_date = EXCLUDED.start_date,
      updated_at = NOW();
  END IF;
END;
$$;


ALTER FUNCTION public.set_revenue_goal(p_goal_amount bigint, p_start_date timestamp with time zone, p_currency text, p_product_id uuid) OWNER TO postgres;

COMMENT ON FUNCTION public.set_revenue_goal(p_goal_amount bigint, p_start_date timestamp with time zone, p_currency text, p_product_id uuid) IS '@graphql({"include": false})';
REVOKE ALL ON FUNCTION public.set_revenue_goal(bigint, timestamptz, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_revenue_goal(bigint, timestamptz, text, uuid) TO authenticated, service_role;

-- N25: List each imported order once after later grants.
CREATE OR REPLACE FUNCTION public.search_order_accesses(p_search text) RETURNS SETOF public.user_product_access
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_search IS NULL OR length(p_search) > 200 THEN
    RAISE EXCEPTION 'Search must contain at most 200 characters' USING ERRCODE = '22023';
  END IF;
  -- A manual extension can change grant_source. Keep the original import identity on the list only.
  RETURN QUERY
  WITH standalone AS (
    SELECT DISTINCT i.target_id FROM public.import_items i WHERE i.kind = 'access' AND i.outcome = 'created'
  ), ordered AS (
    SELECT jsonb_array_elements_text(i.target_state->'access')::uuid AS id
    FROM public.import_items i WHERE i.kind = 'order' AND i.outcome = 'created'
  )
  SELECT (CASE WHEN a.grant_source = 'manual' AND s.target_id IS NOT NULL
    THEN jsonb_populate_record(a, '{"grant_source":"import"}') ELSE a END).*
  FROM public.user_product_access a
  LEFT JOIN standalone s ON s.target_id = a.id
  WHERE (a.grant_source <> 'import' OR s.target_id IS NOT NULL)
    AND (a.grant_source <> 'manual' OR NOT EXISTS (SELECT 1 FROM ordered o WHERE o.id = a.id))
    AND (p_search = ''
      OR EXISTS (SELECT 1 FROM public.user_access_stats u WHERE u.user_id = a.user_id AND strpos(lower(u.email), lower(p_search)) > 0)
      OR EXISTS (SELECT 1 FROM public.products p WHERE p.id = a.product_id
        AND (strpos(lower(p.name), lower(p_search)) > 0 OR strpos(lower(p.slug), lower(p_search)) > 0)));
END;
$$;
REVOKE ALL ON FUNCTION public.search_order_accesses(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_order_accesses(text) TO service_role;


-- NULL means no verified invoice mode. Historical livemode defaults to false.
ALTER TABLE public.payment_transactions ADD COLUMN IF NOT EXISTS invoice_livemode boolean;

CREATE OR REPLACE FUNCTION public.is_test_payment(pt public.payment_transactions) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE
    WHEN starts_with(pt.session_id, 'cs_test_') THEN true
    WHEN pt.invoice_livemode IS NOT NULL THEN NOT pt.invoice_livemode
    WHEN pt.subscription_id IS NOT NULL AND starts_with(pt.session_id, 'in_') THEN EXISTS (
      SELECT 1 FROM public.payment_transactions first_order
      WHERE first_order.subscription_id = pt.subscription_id
        AND starts_with(first_order.session_id, 'cs_test_'))
    WHEN pt.settled_via = 'stripe' THEN EXISTS (
      SELECT 1 FROM public.order_payment_attempts a WHERE a.transaction_id = pt.id
        AND a.status = 'completed' AND starts_with(a.stripe_session_id, 'cs_test_'))
    ELSE false END
$$;
REVOKE ALL ON FUNCTION public.is_test_payment(public.payment_transactions) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_test_payment(public.payment_transactions) TO service_role;

DROP FUNCTION IF EXISTS public.get_checkout_funnel(p_days integer, p_product_id uuid);
CREATE OR REPLACE FUNCTION public.get_checkout_funnel(p_days integer DEFAULT 30, p_product_id uuid DEFAULT NULL::uuid, p_include_test boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  result jsonb;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role'
     AND NOT COALESCE((SELECT public.is_admin()), false) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'Invalid funnel period' USING ERRCODE = '22023';
  END IF;

  WITH buckets AS (
    SELECT pt.product_id,
      CASE
        WHEN pt.status IN ('completed', 'refunded', 'partially_refunded', 'disputed') THEN 'paid'
        WHEN pt.status IN ('pending', 'abandoned') AND pt.metadata ? 'checkout_holds'
          AND NOT pt.metadata ? 'form_confirmed' THEN 'opened'
        WHEN pt.status IN ('pending', 'abandoned') THEN pt.status
        ELSE 'other'
      END AS bucket,
      count(*) AS attempts
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.created_at >= now() - make_interval(days => p_days)
      AND pt.created_at <= now()
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY pt.product_id, bucket
  ), per_product AS (
    SELECT product_id,
      COALESCE(sum(attempts) FILTER (WHERE bucket = 'opened'), 0) AS opened,
      COALESCE(sum(attempts) FILTER (WHERE bucket <> 'opened'), 0) AS started,
      COALESCE(sum(attempts) FILTER (WHERE bucket = 'paid'), 0) AS paid,
      COALESCE(sum(attempts) FILTER (WHERE bucket = 'pending'), 0) AS pending,
      COALESCE(sum(attempts) FILTER (WHERE bucket = 'abandoned'), 0) AS abandoned,
      COALESCE(sum(attempts) FILTER (WHERE bucket = 'other'), 0) AS other
    FROM buckets
    GROUP BY product_id
  ), top_products AS (
    SELECT * FROM per_product ORDER BY started DESC, product_id LIMIT 100
  )
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
      'opened', COALESCE(sum(opened), 0),
      'started', COALESCE(sum(started), 0), 'paid', COALESCE(sum(paid), 0),
      'pending', COALESCE(sum(pending), 0), 'abandoned', COALESCE(sum(abandoned), 0),
      'other', COALESCE(sum(other), 0)
    ) FROM per_product),
    'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'productId', t.product_id, 'name', p.name,
      'opened', t.opened, 'started', t.started, 'paid', t.paid, 'pending', t.pending, 'abandoned', t.abandoned, 'other', t.other
    ) ORDER BY t.started DESC, t.product_id), '[]'::jsonb)
    FROM top_products t LEFT JOIN public.products p ON p.id = t.product_id)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_checkout_funnel(p_days integer, p_product_id uuid, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_checkout_funnel(p_days integer, p_product_id uuid, p_include_test boolean) TO service_role;

DROP FUNCTION IF EXISTS public.get_dashboard_stats();
CREATE OR REPLACE FUNCTION public.get_dashboard_stats(p_include_test boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  total_users INTEGER;
  total_products INTEGER;
  total_revenue NUMERIC;
  active_users_7d INTEGER;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COUNT(*) INTO total_users FROM auth.users;
  SELECT COUNT(*) INTO total_products FROM public.products WHERE is_active = true;
  SELECT COALESCE(SUM(public.report_kept(pt)), 0) INTO total_revenue
  FROM public.payment_transactions pt WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded');

  SELECT COUNT(DISTINCT user_id) INTO active_users_7d
  FROM public.user_product_access
  WHERE created_at > NOW() - INTERVAL '7 days';

  RETURN jsonb_build_object(
    'totalProducts', total_products,
    'totalUsers', total_users,
    'totalAccess', (SELECT COUNT(*) FROM public.user_product_access),
    'activeUsers', active_users_7d,
    'testCount', (SELECT count(*) FROM public.payment_transactions t WHERE public.is_test_payment(t)),
    'totalRevenue', total_revenue
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_dashboard_stats(p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats(p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_dashboard_stats(p_include_test boolean) IS '@graphql({"include": false})';

DROP FUNCTION IF EXISTS public.get_detailed_revenue_stats(p_product_id uuid, p_goal_start_date timestamp with time zone);
CREATE OR REPLACE FUNCTION public.get_detailed_revenue_stats(p_product_id uuid DEFAULT NULL::uuid, p_goal_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone, p_include_test boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_total_revenue_by_currency JSONB;
  v_today_revenue_by_currency JSONB;
  v_today_orders INTEGER;
  v_last_order_at TIMESTAMPTZ;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(jsonb_object_agg(currency, total), '{}'::jsonb)
  INTO v_total_revenue_by_currency
  FROM (
    SELECT coalesce(pt.base_currency, pt.currency) AS currency, SUM(public.report_kept(pt)) as total
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded')
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
      AND (p_goal_start_date IS NULL OR pt.created_at >= p_goal_start_date)
    GROUP BY 1
  ) sub;

  SELECT
    COALESCE(jsonb_object_agg(currency, total), '{}'::jsonb),
    COALESCE(SUM(order_count), 0)::INTEGER
  INTO v_today_revenue_by_currency, v_today_orders
  FROM (
    SELECT coalesce(pt.base_currency, pt.currency) AS currency, SUM(public.report_kept(pt)) as total, COUNT(*) as order_count
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded')
      AND pt.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1
  ) sub;

  SELECT pt.created_at INTO v_last_order_at
  FROM public.payment_transactions pt
  WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded')
    AND (p_product_id IS NULL OR pt.product_id = p_product_id)
  ORDER BY pt.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'totalRevenue', v_total_revenue_by_currency,
    'todayRevenue', v_today_revenue_by_currency,
    'todayOrders', v_today_orders,
    'lastOrderAt', v_last_order_at
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_detailed_revenue_stats(p_product_id uuid, p_goal_start_date timestamp with time zone, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_detailed_revenue_stats(p_product_id uuid, p_goal_start_date timestamp with time zone, p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_detailed_revenue_stats(p_product_id uuid, p_goal_start_date timestamp with time zone, p_include_test boolean) IS '@graphql({"include": false})';

DROP FUNCTION IF EXISTS public.get_hourly_revenue_stats(p_target_date date, p_product_id uuid, p_timezone text);
CREATE OR REPLACE FUNCTION public.get_hourly_revenue_stats(p_target_date date DEFAULT CURRENT_DATE, p_product_id uuid DEFAULT NULL::uuid, p_timezone text DEFAULT 'UTC'::text, p_include_test boolean DEFAULT false) RETURNS TABLE(hour integer, amount_by_currency jsonb, orders integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_timezone TEXT;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(
    (SELECT tz.name FROM pg_catalog.pg_timezone_names tz WHERE tz.name = p_timezone),
    'UTC'
  ) INTO v_timezone;

  RETURN QUERY
  WITH hours AS (
    SELECT generate_series(0, 23) AS h
  ),
  sales AS (
    SELECT
      EXTRACT(HOUR FROM pt.created_at AT TIME ZONE v_timezone)::INTEGER AS sale_hour,
      coalesce(pt.base_currency, pt.currency) AS currency,
      SUM(public.report_kept(pt)) AS total_amount,
      COUNT(*) AS total_orders
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded')
      AND (pt.created_at AT TIME ZONE v_timezone)::DATE = p_target_date
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1, 2
  ),
  aggregated_sales AS (
    SELECT
      sale_hour,
      jsonb_object_agg(currency, total_amount) AS amount_by_currency,
      SUM(total_orders)::INTEGER AS total_orders
    FROM sales
    GROUP BY sale_hour
  )
  SELECT
    hours.h,
    COALESCE(aggregated_sales.amount_by_currency, '{}'::jsonb),
    COALESCE(aggregated_sales.total_orders, 0)::INTEGER
  FROM hours
  LEFT JOIN aggregated_sales ON hours.h = aggregated_sales.sale_hour
  ORDER BY hours.h ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_hourly_revenue_stats(p_target_date date, p_product_id uuid, p_timezone text, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_hourly_revenue_stats(p_target_date date, p_product_id uuid, p_timezone text, p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_hourly_revenue_stats(p_target_date date, p_product_id uuid, p_timezone text, p_include_test boolean) IS '@graphql({"include": false})';

DROP FUNCTION IF EXISTS public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone);
CREATE OR REPLACE FUNCTION public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone, p_include_test boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb;
BEGIN
  IF NOT (SELECT public.is_admin()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  IF p_today_start IS NULL OR p_month_start IS NULL THEN RAISE EXCEPTION 'Date boundaries are required'; END IF;
  WITH amounts AS (
    SELECT upper(coalesce(base_currency, currency)) AS currency, status, created_at, public.report_returned(pt) AS refunded,
      CASE WHEN status IN ('completed', 'partially_refunded') THEN public.report_kept(pt) ELSE 0 END AS retained,
      status IN ('completed', 'partially_refunded') AS paid
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt))
  ), currencies AS (
    SELECT currency,
      count(*) FILTER (WHERE paid) AS transactions,
      count(*) FILTER (WHERE paid AND created_at >= p_today_start) AS today_transactions,
      count(*) FILTER (WHERE paid AND created_at >= p_month_start) AS month_transactions,
      coalesce(sum(retained), 0) AS revenue,
      coalesce(sum(retained) FILTER (WHERE created_at >= p_today_start), 0) AS today,
      coalesce(sum(retained) FILTER (WHERE created_at >= p_month_start), 0) AS month,
      coalesce(sum(refunded) FILTER (WHERE refunded > 0), 0) AS refunds,
      count(*) FILTER (WHERE status = 'pending') AS pending
    FROM amounts GROUP BY currency
  )
  SELECT jsonb_build_object(
    'total_transactions', coalesce(sum(transactions), 0),
    'total_revenue', coalesce(sum(revenue), 0),
    'today_revenue', coalesce(sum(today), 0),
    'this_month_revenue', coalesce(sum(month), 0),
    'refunded_amount', coalesce(sum(refunds), 0),
    'pending_count', coalesce(sum(pending), 0),
    'total_revenue_by_currency', coalesce(jsonb_object_agg(currency, revenue) FILTER (WHERE transactions > 0), '{}'::jsonb),
    'today_revenue_by_currency', coalesce(jsonb_object_agg(currency, today) FILTER (WHERE today_transactions > 0), '{}'::jsonb),
    'this_month_revenue_by_currency', coalesce(jsonb_object_agg(currency, month) FILTER (WHERE month_transactions > 0), '{}'::jsonb),
    'refunded_amount_by_currency', coalesce(jsonb_object_agg(currency, refunds) FILTER (WHERE refunds > 0), '{}'::jsonb),
    'by_currency', coalesce(jsonb_object_agg(currency, jsonb_build_object('total_revenue', revenue, 'transaction_count', transactions)) FILTER (WHERE transactions > 0), '{}'::jsonb)
  ) INTO result FROM currencies;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone, p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_payment_summary(p_today_start timestamp with time zone, p_month_start timestamp with time zone, p_include_test boolean) IS '@graphql({"include": false})';

DROP FUNCTION IF EXISTS public.get_revenue_groups(p_start timestamp with time zone, p_end timestamp with time zone, p_product_id uuid);
CREATE OR REPLACE FUNCTION public.get_revenue_groups(p_start timestamp with time zone DEFAULT NULL::timestamp with time zone, p_end timestamp with time zone DEFAULT NULL::timestamp with time zone, p_product_id uuid DEFAULT NULL::uuid, p_include_test boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb;
BEGIN
  IF NOT (SELECT public.is_admin()) THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(groups)), '[]'::jsonb) INTO result FROM (
    SELECT product_id, upper(coalesce(base_currency, currency)) AS currency, status,
      date_trunc('day', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS created_at,
      sum(CASE WHEN status = 'refunded' THEN 0 ELSE public.report_kept(pt) END) AS amount,
      sum(public.report_returned(pt)) AS refunded_amount, count(*) AS transaction_count
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND status IN ('completed', 'partially_refunded', 'refunded')
      AND (p_start IS NULL OR created_at >= p_start)
      AND (p_end IS NULL OR created_at <= p_end)
      AND (p_product_id IS NULL OR product_id = p_product_id)
    GROUP BY product_id, upper(coalesce(base_currency, currency)), status, date_trunc('day', created_at AT TIME ZONE 'UTC')
  ) groups;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_revenue_groups(p_start timestamp with time zone, p_end timestamp with time zone, p_product_id uuid, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_revenue_groups(p_start timestamp with time zone, p_end timestamp with time zone, p_product_id uuid, p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_revenue_groups(p_start timestamp with time zone, p_end timestamp with time zone, p_product_id uuid, p_include_test boolean) IS '@graphql({"include": false})';

DROP FUNCTION IF EXISTS public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid, p_timezone text);
CREATE OR REPLACE FUNCTION public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid DEFAULT NULL::uuid, p_timezone text DEFAULT 'UTC'::text, p_include_test boolean DEFAULT false) RETURNS TABLE(date text, amount_by_currency jsonb, orders integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_timezone TEXT;
BEGIN
  IF NOT ( select public.is_admin() ) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  SELECT COALESCE(
    (SELECT tz.name FROM pg_catalog.pg_timezone_names tz WHERE tz.name = p_timezone),
    'UTC'
  ) INTO v_timezone;

  RETURN QUERY
  SELECT
    per_currency.day,
    COALESCE(jsonb_object_agg(per_currency.currency, per_currency.total), '{}'::jsonb),
    SUM(per_currency.orders)::INTEGER
  FROM (
    SELECT
      TO_CHAR(pt.created_at AT TIME ZONE v_timezone, 'YYYY-MM-DD') AS day,
      coalesce(pt.base_currency, pt.currency) AS currency,
      SUM(public.report_kept(pt)) AS total,
      COUNT(*) AS orders
    FROM public.payment_transactions pt
    WHERE (p_include_test OR NOT public.is_test_payment(pt)) AND pt.status IN ('completed', 'partially_refunded')
      AND pt.created_at >= p_start_date
      AND pt.created_at <= p_end_date
      AND (p_product_id IS NULL OR pt.product_id = p_product_id)
    GROUP BY 1, 2
  ) per_currency
  GROUP BY per_currency.day
  ORDER BY per_currency.day ASC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid, p_timezone text, p_include_test boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid, p_timezone text, p_include_test boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_sales_chart_data(p_start_date timestamp with time zone, p_end_date timestamp with time zone, p_product_id uuid, p_timezone text, p_include_test boolean) IS '@graphql({"include": false})';

-- An opened or abandoned checkout is not an order, but still keeps the product from a plain delete.
CREATE OR REPLACE FUNCTION public.product_deletion_impact(p_product_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH attempts AS (
    SELECT id FROM public.payment_transactions WHERE product_id = p_product_id
    UNION SELECT transaction_id FROM public.payment_line_items WHERE product_id = p_product_id
  ), counts AS (
    SELECT (SELECT count(*) FROM attempts) AS attempts,
      (SELECT count(*) FROM public.payment_transactions WHERE id IN (SELECT id FROM attempts)
        AND status NOT IN ('pending', 'abandoned')) AS orders,
      (SELECT count(*) FROM public.invoices WHERE transaction_id IN (SELECT id FROM attempts)) AS invoices,
      (SELECT count(*) FROM public.issued_licenses WHERE product_id = p_product_id) AS licenses,
      (SELECT count(*) FROM public.user_product_access WHERE product_id = p_product_id)
        + (SELECT count(*) FROM public.guest_purchases WHERE product_id = p_product_id AND claimed_by_user_id IS NULL) AS accesses,
      (SELECT count(*) FROM public.subscriptions WHERE product_id = p_product_id) AS subscriptions,
      (SELECT count(*) FROM public.subscriptions WHERE product_id = p_product_id
        AND status IN ('trialing', 'active', 'past_due', 'incomplete')) AS active_subscriptions,
      (SELECT count(*) FROM public.seat_reservations r JOIN public.product_sessions s ON s.id = r.session_id
        WHERE s.product_id = p_product_id AND coalesce(s.ends_at, s.starts_at) > now()
          AND (r.status = 'confirmed' OR (r.status = 'held' AND (r.expires_at IS NULL OR r.expires_at > now())))) AS future_reservations,
      (SELECT count(*) FROM public.affiliate_rules WHERE product_id = p_product_id)
        + (SELECT count(*) FROM public.affiliate_cocreator_rules WHERE product_id = p_product_id) AS affiliate_rules,
      (SELECT count(*) FROM public.affiliate_commissions c JOIN public.payment_line_items li ON li.id = c.line_item_id
        WHERE li.product_id = p_product_id) AS affiliate_commissions,
      (SELECT count(*) FROM public.bundle_items WHERE component_product_id = p_product_id) AS bundles
  )
  SELECT jsonb_build_object('orders', orders, 'invoices', invoices, 'licenses', licenses, 'accesses', accesses,
    'subscriptions', subscriptions, 'activeSubscriptions', active_subscriptions, 'futureReservations', future_reservations,
    'affiliateRules', affiliate_rules, 'affiliateCommissions', affiliate_commissions, 'bundles', bundles,
    'bundleReferences', (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'archived',p.archived_at IS NOT NULL) ORDER BY p.name,p.id),'[]'::jsonb)
      FROM public.bundle_items bi JOIN public.products p ON p.id=bi.bundle_product_id WHERE bi.component_product_id=p_product_id),
    'hasHistory', attempts > 0 OR licenses > 0 OR accesses > 0 OR subscriptions > 0 OR affiliate_rules > 0)
  FROM counts;
$$;
REVOKE EXECUTE ON FUNCTION public.product_deletion_impact(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.product_deletion_impact(uuid) TO service_role;
