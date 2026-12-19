-- Sellf 2026.12.2
-- Requires the updater shipped with 2026.11.0 or later.
-- One file per release: fix packages append their area section below (CREATE OR REPLACE for functions).
SELECT 1;

-- ===== W412: payment provider registry + import provenance =====
-- Payment providers are rows of a registry instead of a list inside table rules, so a new gateway is one
-- INSERT shipped with its code. kind is the behaviour class the code knows:
--   gateway  = money moves through an integrated gateway (refunds go back through it);
--   offline  = bank transfer with its "awaiting payment" cycle;
--   external = paid outside Sellf, Sellf only records the order (history import).
-- Mirrored in admin-panel/src/lib/payments/providers.ts (parity test).
CREATE TABLE public.payment_providers (
  id text PRIMARY KEY CONSTRAINT payment_providers_id_check CHECK (id ~ '^[a-z][a-z0-9_]{1,31}$'),
  kind text NOT NULL CONSTRAINT payment_providers_kind_check CHECK (kind IN ('gateway', 'offline', 'external')),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.payment_providers(id, kind) VALUES
  ('stripe', 'gateway'), ('bank_transfer', 'offline'), ('import', 'external');

-- Existing rows hold only stripe / bank_transfer (and settled_via NULL or one of them), so the keys below hold
-- for every row; no row is rewritten. The updater applies the release in one transaction, so the table stays
-- locked until COMMIT either way: NOT VALID + VALIDATE only separates adding a key from checking existing rows.
ALTER TABLE public.payment_transactions
  ADD CONSTRAINT payment_transactions_payment_provider_fkey
    FOREIGN KEY (payment_provider) REFERENCES public.payment_providers(id) NOT VALID,
  ADD CONSTRAINT payment_transactions_settled_via_fkey
    FOREIGN KEY (settled_via) REFERENCES public.payment_providers(id) NOT VALID;
ALTER TABLE public.payment_transactions VALIDATE CONSTRAINT payment_transactions_payment_provider_fkey;
ALTER TABLE public.payment_transactions VALIDATE CONSTRAINT payment_transactions_settled_via_fkey;
ALTER TABLE public.payment_transactions
  DROP CONSTRAINT payment_transactions_payment_provider_check,
  DROP CONSTRAINT payment_transactions_settled_via_check,
  -- settled_via names the provider that moved the money in Sellf, so never the import provider (paid outside).
  ADD CONSTRAINT payment_transactions_settled_via_check CHECK (settled_via IS DISTINCT FROM 'import');

-- Stripe columns belong to Stripe; every other provider follows the bank-transfer rule (no Stripe session,
-- a pricing snapshot, a payment intent only when the order was settled through Stripe). For stripe and
-- bank_transfer this accepts exactly the rows the previous rule accepted.
ALTER TABLE public.payment_transactions
  DROP CONSTRAINT payment_transactions_provider_ref_chk,
  ADD CONSTRAINT payment_transactions_provider_ref_chk CHECK (
    ((payment_provider = 'stripe') = (session_id IS NOT NULL))
    AND (session_id IS NULL OR (length(session_id) BETWEEN 1 AND 255 AND session_id ~* '^(cs_|pi_|in_)[a-zA-Z0-9_]+$'))
    AND (payment_provider = 'stripe' OR pricing_snapshot_version IS NOT NULL)
    AND (stripe_payment_intent_id IS NULL OR payment_provider = 'stripe'
         OR (settled_via IS NOT DISTINCT FROM 'stripe' AND stripe_payment_intent_id ~ '^pi_[A-Za-z0-9_]+$')));

-- One history import run. Written only by the service (import RPCs); admins read it.
CREATE TABLE public.import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system text NOT NULL CONSTRAINT import_batches_source_system_check CHECK (source_system ~ '^[a-z][a-z0-9_-]{1,31}$'),
  label text CONSTRAINT import_batches_label_check CHECK (length(label) <= 200),
  status text NOT NULL DEFAULT 'open' CONSTRAINT import_batches_status_check CHECK (status IN ('open', 'completed', 'reverted')),
  created_by uuid NOT NULL,     -- admin auth user; for an API key its api_keys.admin_user_id
  api_key_id uuid,              -- NULL for a panel session
  summary jsonb NOT NULL DEFAULT '{}'::jsonb CONSTRAINT import_batches_summary_check CHECK (jsonb_typeof(summary) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  reverted_at timestamptz
);

-- Where an order came from: source system and its order number (unique per installation = per shop) and the
-- original gateway as a label. Import orders always belong to a batch and carry their source number.
ALTER TABLE public.payment_transactions
  ADD COLUMN source_system text CONSTRAINT payment_transactions_source_system_check CHECK (source_system ~ '^[a-z][a-z0-9_-]{1,31}$'),
  ADD COLUMN source_ref text CONSTRAINT payment_transactions_source_ref_check CHECK (length(source_ref) BETWEEN 1 AND 64),
  ADD COLUMN source_gateway text CONSTRAINT payment_transactions_source_gateway_check CHECK (length(source_gateway) BETWEEN 1 AND 64),
  ADD COLUMN import_batch_id uuid CONSTRAINT payment_transactions_import_batch_id_fkey REFERENCES public.import_batches(id),
  ADD CONSTRAINT payment_transactions_import_source_chk CHECK (
    ((payment_provider = 'import') = (import_batch_id IS NOT NULL))
    AND (import_batch_id IS NULL OR (source_system IS NOT NULL AND source_ref IS NOT NULL))),
  -- A source number is unique within its source system, so neither is stored without the other.
  ADD CONSTRAINT payment_transactions_source_pair_chk CHECK ((source_ref IS NULL) = (source_system IS NULL));
CREATE UNIQUE INDEX payment_transactions_source_ref_key
  ON public.payment_transactions(source_system, source_ref) WHERE source_ref IS NOT NULL;
CREATE INDEX payment_transactions_import_batch_idx
  ON public.payment_transactions(import_batch_id) WHERE import_batch_id IS NOT NULL;

-- Every item an import run handled. A 'created' row is the only record of what the batch created and of
-- an item already imported (idempotency); the other outcomes stay as the report trail.
CREATE TABLE public.import_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL CONSTRAINT import_items_batch_id_fkey REFERENCES public.import_batches(id),
  source_system text NOT NULL CONSTRAINT import_items_source_system_check CHECK (source_system ~ '^[a-z][a-z0-9_-]{1,31}$'),
  kind text NOT NULL CONSTRAINT import_items_kind_check CHECK (kind IN ('customer', 'order', 'access')),
  source_ref text NOT NULL CONSTRAINT import_items_source_ref_check CHECK (length(source_ref) BETWEEN 1 AND 64),
  outcome text NOT NULL CONSTRAINT import_items_outcome_check CHECK (outcome IN ('created', 'unchanged', 'conflict', 'invalid')),
  target_id uuid,               -- auth user / payment_transactions / user_product_access
  target_version integer,       -- user_product_access.version when imported
  content_hash text,            -- sha256 of the item's canonical JSON
  error_code text CONSTRAINT import_items_error_code_check CHECK (length(error_code) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX import_items_ref_key ON public.import_items(source_system, kind, source_ref) WHERE outcome = 'created';
CREATE INDEX import_items_batch_idx ON public.import_items(batch_id, kind);

-- Access imported with its original dates.
ALTER TABLE public.user_product_access
  DROP CONSTRAINT user_product_access_grant_source_chk,
  ADD CONSTRAINT user_product_access_grant_source_chk
    CHECK (grant_source IN ('purchase', 'bundle', 'bank_transfer', 'subscription', 'free', 'manual', 'unknown', 'import'));

-- Row level security and grants: the service writes, admins read, nobody else sees the rows.
ALTER TABLE public.payment_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role full access" ON public.payment_providers
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Admin read" ON public.payment_providers
  FOR SELECT TO authenticated USING ((select public.is_admin()));
CREATE POLICY "Service role full access" ON public.import_batches
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Admin read" ON public.import_batches
  FOR SELECT TO authenticated USING ((select public.is_admin()));
CREATE POLICY "Service role full access" ON public.import_items
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Admin read" ON public.import_items
  FOR SELECT TO authenticated USING ((select public.is_admin()));

REVOKE ALL ON public.payment_providers, public.import_batches, public.import_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_providers, public.import_batches, public.import_items TO authenticated;
GRANT ALL ON public.payment_providers, public.import_batches, public.import_items TO service_role;
REVOKE ALL ON SEQUENCE public.import_items_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.import_items_id_seq TO service_role;

-- ===== W413: outbound webhook signing secret =====
-- Outbound webhook signing secrets are generated and encrypted by the application
-- (APP_ENCRYPTION_KEY, `enc:v1:` format); the database no longer generates a
-- readable default. Existing readable secrets are encrypted in place, value
-- unchanged, by the application at start and in its periodic business-events cycle
-- (admin-panel/src/lib/webhooks/signing-secret.ts).
ALTER TABLE public.webhook_endpoints ALTER COLUMN secret DROP DEFAULT;

COMMENT ON COLUMN public.webhook_endpoints.secret IS
  'Outbound webhook signing secret, AES-256-GCM encrypted by the application (enc:v1: prefix).';

-- ===== W414: import guards =====
-- An order paid outside Sellf (provider kind 'external', e.g. a history import) is only a record: nothing in
-- Sellf mails its buyer, pays partners for it or offers the buyer a refund. A refund the seller made outside
-- Sellf is recorded like a bank transfer refund and ends the access that came with the order. The rules read
-- the provider's behaviour class from the registry, so a new provider of a known class needs no change here.

-- Behaviour class of a payment provider (payment_providers.kind), NULL for an unknown one.
CREATE FUNCTION public.payment_provider_kind(p_provider text) RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT k.kind FROM public.payment_providers k WHERE k.id = p_provider;
$$;
REVOKE ALL ON FUNCTION public.payment_provider_kind(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_provider_kind(text) TO service_role;

-- W442: each recorded refund keeps what it left on the order, so a repeat answers what the first answer said
-- even after later refunds. Existing rows take it from their refund.issued event; a row without one (none is
-- expected) from the refunds before it, never less than itself (an order total edited by hand must not stop the upgrade).
ALTER TABLE public.transfer_refunds ADD COLUMN status_after text, ADD COLUMN total_refunded_after numeric;
UPDATE public.transfer_refunds r
  SET status_after = e.payload->'refund'->>'statusAfter', total_refunded_after = (e.payload->'refund'->>'totalRefunded')::numeric
  FROM public.business_events e WHERE e.deduplication_key = 'refund.issued:transfer:' || r.id::text;
UPDATE public.transfer_refunds r
  SET total_refunded_after = x.total, status_after = CASE WHEN x.total >= x.order_amount THEN 'refunded' ELSE 'partially_refunded' END
  FROM (SELECT q.id, t.amount AS order_amount, greatest(q.amount, coalesce(t.refunded_amount, 0)
          - sum(q.amount) OVER (PARTITION BY q.transaction_id)
          + sum(q.amount) OVER (PARTITION BY q.transaction_id ORDER BY q.created_at, q.id)) AS total
        FROM public.transfer_refunds q JOIN public.payment_transactions t ON t.id = q.transaction_id) x
  WHERE x.id = r.id AND (r.status_after IS NULL OR r.total_refunded_after IS NULL);
ALTER TABLE public.transfer_refunds
  ALTER COLUMN status_after SET NOT NULL, ALTER COLUMN total_refunded_after SET NOT NULL,
  ADD CONSTRAINT transfer_refunds_status_after_check CHECK (status_after IN ('partially_refunded', 'refunded')),
  ADD CONSTRAINT transfer_refunds_total_refunded_after_check CHECK (total_refunded_after >= amount);

-- A refund recorded without moving money: an unpaid-online bank transfer, or an order paid outside Sellf.
CREATE OR REPLACE FUNCTION public.record_transfer_refund(p_transaction_id uuid, p_admin_id uuid, p_actor jsonb, p_source text, p_request_tag text, p_amount integer DEFAULT NULL::integer, p_window_seconds integer DEFAULT NULL::integer, p_note text DEFAULT NULL::text, p_refund_request_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  t public.payment_transactions; prior public.transfer_refunds; refund public.transfer_refunds;
  remaining numeric; refundable_before numeric; total numeric; next_status text; v_at timestamptz := now();
  note text := coalesce(nullif(btrim(p_note), ''), p_reason); v_amount integer; v_kind text;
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
    PERFORM 1 FROM public.refund_requests q
      WHERE q.id = p_refund_request_id AND q.transaction_id = t.id AND q.status IN ('pending', 'rejected') FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'request_not_open'); END IF;
  END IF;

  total := refundable_before + v_amount;
  next_status := CASE WHEN total >= t.amount THEN 'refunded' ELSE 'partially_refunded' END;
  INSERT INTO public.transfer_refunds(transaction_id, amount, currency, request_tag, refunded_by, refund_request_id, reason,
      status_after, total_refunded_after)
    VALUES (t.id, v_amount, upper(t.currency), p_request_tag, p_admin_id, p_refund_request_id, note, next_status, total)
    RETURNING * INTO refund;
  UPDATE public.payment_transactions SET status = next_status, refunded_amount = total, refunded_at = v_at,
    refunded_by = p_admin_id, refund_reason = note, updated_at = now() WHERE id = t.id;
  IF p_refund_request_id IS NOT NULL THEN
    PERFORM public.decide_refund_request(p_refund_request_id, 'approved', p_admin_id, note, p_actor);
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

-- Access of a cancelled unpaid transfer or of a refund recorded in Sellf (offline and external providers) ends
-- here; a gateway refund ends access in its own flow.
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
      FOR product IN
        SELECT NEW.product_id WHERE NEW.product_id IS NOT NULL
        UNION SELECT product_id FROM public.payment_line_items WHERE transaction_id = NEW.id
        UNION SELECT public.order_granted_components(NEW.id)
        UNION SELECT a.product_id FROM public.user_product_access a WHERE a.user_id = buyer
          AND (a.transfer_transaction_id = NEW.id OR OLD.access_terms ? (buyer::text || ':' || a.product_id::text))
        ORDER BY 1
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
-- Same name, so its place among the other status triggers stays; the provider class is checked inside.
DROP TRIGGER bank_transfer_access_release ON public.payment_transactions;
CREATE TRIGGER bank_transfer_access_release AFTER UPDATE OF status ON public.payment_transactions
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status) EXECUTE FUNCTION public.release_transfer_access();

-- The refund policy belonged to the previous shop: an order paid outside Sellf offers the buyer no refund
-- request (the seller records a refund made there).
CREATE OR REPLACE FUNCTION public.snapshot_refund_policy() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE provider text;
BEGIN
  -- to_jsonb: also runs against historical table shapes without payment_provider (order-schema backfill test).
  IF TG_TABLE_NAME = 'payment_transactions' THEN
    provider := to_jsonb(NEW)->>'payment_provider';
  ELSE
    SELECT t.payment_provider INTO provider FROM public.payment_transactions t WHERE t.id = NEW.transaction_id;
  END IF;
  IF public.payment_provider_kind(provider) = 'external' THEN
    NEW.refund_policy_is_refundable := false;
    NEW.refund_policy_period_days := NULL;
    RETURN NEW;
  END IF;
  IF NEW.refund_policy_is_refundable IS NULL AND NEW.product_id IS NOT NULL THEN
    SELECT p.is_refundable, p.refund_period_days INTO NEW.refund_policy_is_refundable, NEW.refund_policy_period_days
    FROM public.products p WHERE p.id = NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_refund_eligibility(transaction_id_param uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '5s'
    AS $$
DECLARE
    transaction_record RECORD;
    days_since_purchase INTEGER;
    existing_request RECORD;
    is_service BOOLEAN;
BEGIN
    is_service := (select auth.role()) = 'service_role';

    IF NOT is_service AND NOT public.check_rate_limit('check_refund_eligibility', 60, 3600) THEN
        RETURN jsonb_build_object('eligible', false, 'reason', 'rate_limited');
    END IF;

    -- Customers only see their own purchases; anything else reads as not found.
    -- The refund policy is the one the order was sold with; orders saved before the snapshot
    -- read the current product setting. An order paid outside Sellf is never refundable here.
    SELECT pt.*, coalesce(pt.refund_policy_is_refundable, p.is_refundable)
          AND public.payment_provider_kind(pt.payment_provider) IS DISTINCT FROM 'external' AS is_refundable,
        CASE WHEN pt.refund_policy_is_refundable IS NULL THEN p.refund_period_days ELSE pt.refund_policy_period_days END AS refund_period_days,
        p.name as product_name
    INTO transaction_record
    FROM public.payment_transactions pt
    JOIN public.products p ON pt.product_id = p.id
    WHERE pt.id = transaction_id_param
      AND (is_service OR (
        (select auth.uid()) IS NOT NULL
        AND pt.user_id IS NOT DISTINCT FROM (select auth.uid())
      ));

    IF NOT FOUND THEN
        RETURN jsonb_build_object('eligible', false, 'reason', 'transaction_not_found');
    END IF;

    IF transaction_record.status = 'refunded' THEN
        RETURN jsonb_build_object('eligible', false, 'reason', 'already_refunded');
    END IF;

    IF transaction_record.status NOT IN ('completed', 'partially_refunded') THEN
        RETURN jsonb_build_object('eligible', false, 'reason', 'payment_not_refundable',
            'payment_status', transaction_record.status);
    END IF;

    IF NOT transaction_record.is_refundable THEN
        RETURN jsonb_build_object('eligible', false, 'reason', 'product_not_refundable');
    END IF;

    SELECT * INTO existing_request
    FROM public.refund_requests rr
    WHERE rr.transaction_id = transaction_id_param
      AND rr.status IN ('pending', 'rejected', 'approved');

    IF FOUND THEN
        RETURN jsonb_build_object(
            'eligible', false,
            'reason', 'request_already_exists',
            'existing_request_id', existing_request.id,
            'existing_request_status', existing_request.status
        );
    END IF;

    days_since_purchase := EXTRACT(DAY FROM NOW() - transaction_record.created_at);

    IF transaction_record.refund_period_days IS NOT NULL AND
       days_since_purchase > transaction_record.refund_period_days THEN
        RETURN jsonb_build_object(
            'eligible', false,
            'reason', 'refund_period_expired',
            'refund_period_days', transaction_record.refund_period_days,
            'days_since_purchase', days_since_purchase
        );
    END IF;

    RETURN jsonb_build_object(
        'eligible', true,
        'transaction_id', transaction_record.id,
        'product_name', transaction_record.product_name,
        'amount', transaction_record.amount,
        'currency', transaction_record.currency,
        'refund_period_days', transaction_record.refund_period_days,
        'days_since_purchase', days_since_purchase,
        'days_remaining', CASE
            WHEN transaction_record.refund_period_days IS NOT NULL
            THEN transaction_record.refund_period_days - days_since_purchase
            ELSE NULL
        END
    );
END;
$$;

-- Partner and co-creator commissions follow money paid in Sellf only.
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
  IF NOT EXISTS(SELECT 1 FROM public.payment_transactions WHERE id=pid AND status IN ('completed','refunded','disputed'))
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

-- Participant details are asked only of buyers who paid in Sellf.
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

-- Purchase attribution describes sales made in Sellf; an order paid outside Sellf was attributed by its shop.
CREATE OR REPLACE FUNCTION public.snapshot_purchase_attribution_row(n public.payment_transactions) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  payload jsonb;
  prior public.purchase_attribution%ROWTYPE;
  sub_stripe text;
  sub_ref text;
  coupon uuid;
BEGIN
  IF n.status NOT IN ('completed','awaiting_payment','partially_refunded','refunded','disputed') THEN RETURN; END IF;
  IF public.payment_provider_kind(n.payment_provider) = 'external' THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_attribution WHERE transaction_id = n.id) THEN RETURN; END IF;
  BEGIN
    IF n.subscription_id IS NOT NULL THEN
      SELECT pa.* INTO prior FROM public.purchase_attribution pa
        JOIN public.payment_transactions pt ON pt.id = pa.transaction_id
        WHERE pt.subscription_id = n.subscription_id AND pt.id <> n.id ORDER BY pa.created_at LIMIT 1;
      IF prior.id IS NOT NULL THEN
        INSERT INTO public.purchase_attribution
          SELECT (jsonb_populate_record(NULL::public.purchase_attribution, to_jsonb(prior) || jsonb_build_object(
            'id', gen_random_uuid(), 'transaction_id', n.id, 'kind', 'renewal',
            'click_id', NULL, 'click_id_expires_at', NULL, 'created_at', now()))).*
          ON CONFLICT DO NOTHING;
        RETURN;
      END IF;
      SELECT s.stripe_subscription_id, s.metadata->>'sf_attr_ref' INTO sub_stripe, sub_ref
        FROM public.subscriptions s WHERE s.id = n.subscription_id;
    END IF;
    SELECT ca.payload INTO payload FROM public.checkout_attribution ca
      WHERE ca.ref IN (n.session_id, n.stripe_payment_intent_id, n.id::text, n.metadata->>'sf_attr_ref', sub_stripe, sub_ref)
      ORDER BY ca.created_at DESC LIMIT 1;
    -- to_jsonb: also runs against historical table shapes without coupon_id (order-schema backfill test).
    coupon := CASE WHEN to_jsonb(n)->>'coupon_id' IS NOT NULL THEN (to_jsonb(n)->>'coupon_id')::uuid END;
    IF coupon IS NULL AND n.metadata->>'coupon_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      coupon := (n.metadata->>'coupon_id')::uuid;
    END IF;
    PERFORM public.insert_purchase_attribution(n.id, n.product_id, n.user_id,
      CASE WHEN n.subscription_id IS NOT NULL THEN 'subscription'
           WHEN n.payment_provider = 'bank_transfer' THEN 'bank_transfer' ELSE 'payment' END,
      payload, coupon);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'purchase attribution snapshot skipped for %: %', n.id, SQLERRM;
  END;
END $_$;

CREATE OR REPLACE FUNCTION public.snapshot_purchase_attribution_inserted() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  r public.payment_transactions;
  plain text;
BEGIN
  -- "Plain": nothing to classify, so the snapshot is the fixed 'unknown' row. coupon_id is checked
  -- only when the column exists (historical table shapes replayed by the order-schema backfill test).
  plain := format($p$t.subscription_id IS NULL AND t.metadata->>'coupon_id' IS NULL %s
    AND NOT EXISTS (SELECT 1 FROM public.checkout_attribution ca
      WHERE ca.ref IN (t.session_id, t.stripe_payment_intent_id, t.id::text, t.metadata->>'sf_attr_ref'))$p$,
    CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = 'public.payment_transactions'::regclass
      AND attname = 'coupon_id' AND NOT attisdropped) THEN 'AND t.coupon_id IS NULL' ELSE '' END);

  FOR r IN EXECUTE format($q$SELECT t.* FROM new_rows t
    WHERE t.status IN ('completed','awaiting_payment','partially_refunded','refunded','disputed') AND NOT (%s)$q$, plain)
  LOOP
    PERFORM public.snapshot_purchase_attribution_row(r);
  END LOOP;

  BEGIN
    EXECUTE format($q$INSERT INTO public.purchase_attribution(transaction_id, product_id, user_id, kind, channel, mode, consent, device_class)
      SELECT t.id, t.product_id, t.user_id,
        CASE WHEN t.payment_provider = 'bank_transfer' THEN 'bank_transfer' ELSE 'payment' END,
        'unknown', 'none', 'none', 'unknown'
      FROM new_rows t
      WHERE t.status IN ('completed','awaiting_payment','partially_refunded','refunded','disputed') AND %s
        AND public.payment_provider_kind(t.payment_provider) IS DISTINCT FROM 'external'
      ON CONFLICT DO NOTHING$q$, plain);
  EXCEPTION WHEN OTHERS THEN
    -- Attribution must never break a payment: retry order by order (each swallows its own error).
    RAISE WARNING 'bulk purchase attribution snapshot failed, retrying per order: %', SQLERRM;
    FOR r IN SELECT t.* FROM new_rows t LOOP
      PERFORM public.snapshot_purchase_attribution_row(r);
    END LOOP;
  END;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'purchase attribution snapshot skipped for this statement: %', SQLERRM;
  RETURN NULL;
END $_$;

-- Access imported with an end already in the past was announced by the previous shop, if at all: it is saved
-- as already notified, so the expiry job never reports it as ending today.
CREATE FUNCTION public.mark_imported_access_expiry_notified() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  NEW.expiry_notified_at := greatest(NEW.expiry_notified_at, NEW.access_expires_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mark_imported_access_expiry_notified() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_imported_access_expiry_notified() TO service_role;
-- Last BEFORE INSERT trigger by name, so it sees the final grant source and end.
CREATE TRIGGER zz_mark_imported_expiry_notified BEFORE INSERT ON public.user_product_access
  FOR EACH ROW WHEN (NEW.grant_source = 'import' AND NEW.access_expires_at <= now())
  EXECUTE FUNCTION public.mark_imported_access_expiry_notified();

-- ===== W415: import RPC =====
-- The number the payment operator (Tpay, Przelewy24, a bank…) gave the payment, shown with the order. Any provider
-- may carry it; a history import brings it from the previous shop.
ALTER TABLE public.payment_transactions
  ADD COLUMN provider_payment_ref text CONSTRAINT payment_transactions_provider_payment_ref_check
    CHECK (length(provider_payment_ref) BETWEEN 1 AND 128 AND provider_payment_ref !~ '[[:cntrl:]]');
COMMENT ON COLUMN public.payment_transactions.provider_payment_ref IS
  'Payment number at the payment operator (e.g. a Tpay transaction id), for the seller''s reference.';

-- Access written by a history import was announced, if at all, by the previous shop: while an import batch writes
-- (sellf.import_batch, set for one transaction by import_history_items) no access event is captured.
DROP TRIGGER access_business_event ON public.user_product_access;
CREATE TRIGGER access_business_event AFTER INSERT OR DELETE OR UPDATE ON public.user_product_access
  FOR EACH ROW WHEN (nullif(current_setting('sellf.import_batch', true), '') IS NULL)
  EXECUTE FUNCTION public.capture_business_event();

-- Same snapshot, dated: an imported order's source counts in the month it was bought (reports read created_at),
-- and a click id from then expires counting from then.
DROP FUNCTION public.insert_purchase_attribution(uuid, uuid, uuid, text, jsonb, uuid);
CREATE FUNCTION public.insert_purchase_attribution(p_tx uuid, p_product uuid, p_user uuid, p_kind text, p_payload jsonb, p_coupon uuid,
    p_created_at timestamp with time zone DEFAULT now()) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  l jsonb := CASE WHEN jsonb_typeof(p_payload->'last') = 'object' THEN p_payload->'last' END;
  f jsonb := CASE WHEN jsonb_typeof(p_payload->'first') = 'object' THEN p_payload->'first' END;
  c jsonb := CASE WHEN jsonb_typeof(p_payload->'click') = 'object' THEN p_payload->'click' END;
  consent text := CASE WHEN p_payload->>'consent' IN ('analytics','marketing') THEN p_payload->>'consent' ELSE 'none' END;
  click_type text;
  click_value text;
  ls text; lm text; lc text; lco text; lt text; lid text; lrh text; llp text; lat timestamptz;
  fs text; fm text; fc text; fco text; ft text; fid text; frh text; flp text; fat timestamptz;
  ch text;
  fch text;
  member uuid;
  retention integer;
  sessions integer;
BEGIN
  IF c IS NOT NULL AND consent = 'marketing' THEN
    click_type := public.attribution_text(c, 'type', 20);
    IF click_type !~ '^[a-z_]{2,20}$' THEN click_type := NULL; END IF;
    click_value := public.attribution_text(c, 'value', 255);
  END IF;
  IF l IS NOT NULL THEN
    ls := lower(public.attribution_text(l,'source',200)); lm := lower(public.attribution_text(l,'medium',200));
    lc := public.attribution_text(l,'campaign',200); lco := public.attribution_text(l,'content',200);
    lt := public.attribution_text(l,'term',200); lid := public.attribution_text(l,'id',200);
    lrh := lower(public.attribution_text(l,'referrer_host',253)); llp := public.attribution_text(l,'landing_path',300);
    lat := public.attribution_time(l,'at');
  END IF;
  IF f IS NOT NULL THEN
    fs := lower(public.attribution_text(f,'source',200)); fm := lower(public.attribution_text(f,'medium',200));
    fc := public.attribution_text(f,'campaign',200); fco := public.attribution_text(f,'content',200);
    ft := public.attribution_text(f,'term',200); fid := public.attribution_text(f,'id',200);
    frh := lower(public.attribution_text(f,'referrer_host',253)); flp := public.attribution_text(f,'landing_path',300);
    fat := public.attribution_time(f,'at');
  END IF;
  IF p_payload IS NULL THEN
    ch := 'unknown';
  ELSE
    ch := public.classify_attribution_channel(ls, lm, lc, lrh, click_type);
    IF f IS NOT NULL THEN
      fch := public.classify_attribution_channel(fs, fm, fc, frh, NULL);
    END IF;
  END IF;
  IF p_coupon IS NOT NULL THEN
    SELECT b.member_id INTO member FROM public.affiliate_coupon_bindings b WHERE b.coupon_id = p_coupon AND b.retired_at IS NULL;
    IF member IS NOT NULL THEN ch := 'affiliate'; END IF;
  END IF;
  IF click_value IS NOT NULL THEN
    SELECT s.click_id_retention_days INTO retention FROM public.attribution_settings s WHERE s.id = 1;
  END IF;
  sessions := CASE WHEN jsonb_typeof(p_payload->'sessions_count') = 'number'
    AND (p_payload->>'sessions_count') ~ '^[0-9]{1,5}$' AND (p_payload->>'sessions_count')::integer BETWEEN 1 AND 10000
    THEN (p_payload->>'sessions_count')::integer END;
  INSERT INTO public.purchase_attribution(
    transaction_id, product_id, user_id, kind, channel, first_channel, affiliate_member_id, mode, consent,
    last_source, last_medium, last_campaign, last_content, last_term, last_utm_id, last_referrer_host, last_landing_path, last_at,
    first_source, first_medium, first_campaign, first_content, first_term, first_utm_id, first_referrer_host, first_landing_path, first_at,
    sessions_count, first_seen_at, click_id_type, click_id, click_id_expires_at, device_class, country, created_at
  ) VALUES (
    p_tx, p_product, p_user, p_kind, ch, fch, member,
    CASE WHEN p_payload->>'mode' IN ('url','stored') THEN p_payload->>'mode' ELSE 'none' END, consent,
    ls, lm, lc, lco, lt, lid, lrh, llp, lat,
    fs, fm, fc, fco, ft, fid, frh, flp, fat,
    sessions, CASE WHEN p_payload IS NOT NULL THEN public.attribution_time(p_payload,'first_seen_at') END,
    click_type, click_value, CASE WHEN click_value IS NOT NULL THEN p_created_at + make_interval(days => coalesce(retention, 30)) END,
    CASE WHEN p_payload->>'device_class' IN ('desktop','mobile','tablet','bot') THEN p_payload->>'device_class' ELSE 'unknown' END,
    CASE WHEN p_payload->>'country' ~ '^[A-Z]{2}$' THEN p_payload->>'country' END,
    p_created_at
  ) ON CONFLICT DO NOTHING;
END $_$;
REVOKE EXECUTE ON FUNCTION public.insert_purchase_attribution(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_purchase_attribution(uuid, uuid, uuid, text, jsonb, uuid, timestamp with time zone) TO service_role;

-- History import values: a time must carry its offset (no 'now'/'yesterday'), an amount is an integer in minor
-- units. A malformed value raises a data exception, which import_history_item reports as invalid_value.
CREATE FUNCTION public.import_time(p_value jsonb) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_value IS NULL OR p_value = 'null'::jsonb THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_value) <> 'string'
    OR p_value #>> '{}' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$' THEN
    RAISE EXCEPTION 'invalid time' USING ERRCODE = '22007';
  END IF;
  RETURN (p_value #>> '{}')::timestamptz;
END $$;

CREATE FUNCTION public.import_amount(p_value jsonb) RETURNS bigint
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_value IS NULL OR p_value = 'null'::jsonb THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_value) <> 'number' OR p_value::text !~ '^\d{1,8}$' THEN
    RAISE EXCEPTION 'invalid amount' USING ERRCODE = '22023';
  END IF;
  RETURN p_value::text::bigint;
END $$;

-- A product named by UUID or slug (archived ones too: their buyers keep access).
CREATE FUNCTION public.import_product(p_ref text) RETURNS public.products
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT p.* FROM public.products p
  WHERE CASE WHEN p_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p.id = p_ref::uuid ELSE p.slug = p_ref END
$$;

-- An imported access row with its source dates, unless the buyer already holds the product: that row is the
-- seller's to merge, so it stays as it is (conflict access_exists). Access granted without an order is an added
-- period (access_independent_grant, W425). The expiry of a past end is marked as announced by
-- zz_mark_imported_expiry_notified.
CREATE FUNCTION public.import_access_row(p_user uuid, p_product uuid, p_granted timestamp with time zone,
    p_expires timestamp with time zone, p_independent boolean) RETURNS public.user_product_access
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  grant_row public.user_product_access;
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = p_user AND a.product_id = p_product) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.user_product_access(user_id, product_id, access_granted_at, access_expires_at, grant_source, version, independent_access)
  VALUES (p_user, p_product, p_granted, p_expires, 'import', 1,
    CASE WHEN p_independent THEN public.access_independent_grant('add', p_granted, p_expires, 1) END)
  RETURNING * INTO grant_row;
  RETURN grant_row;
END $$;

-- One order of the previous shop, stored like a purchase made in Sellf. Amounts arrive in minor units; lines are
-- stored in major units like every order line. Everything is checked before the first write.
CREATE FUNCTION public.import_history_order(p_batch public.import_batches, p_item jsonb, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
  status text := CASE p_item->>'status' WHEN 'paid' THEN 'completed' WHEN 'refunded' THEN 'refunded'
    WHEN 'partially_refunded' THEN 'partially_refunded' END;
  placed timestamptz := public.import_time(p_item->'placed_at');
  paid timestamptz := coalesce(public.import_time(p_item->'paid_at'), placed);
  total bigint := public.import_amount(p_item->'total');
  refunded bigint := public.import_amount(p_item->'refunded_total');
  details jsonb := nullif(p_item->'order_details', 'null'::jsonb);
  answers jsonb := coalesce(nullif(p_item->'custom_field_values', 'null'::jsonb), '{}'::jsonb);
  invoice jsonb := nullif(p_item->'invoice', 'null'::jsonb);
  attribution jsonb := nullif(p_item->'attribution', 'null'::jsonb);
  grants jsonb := coalesce(nullif(p_item->'access', 'null'::jsonb), '[]'::jsonb);
  invalid jsonb := jsonb_build_object('outcome', 'invalid');
  line jsonb; entry jsonb; prod public.products; main public.products; sess public.product_sessions;
  lines jsonb := '[]'; ordered uuid[] := '{}'; planned jsonb := '[]'; sum bigint := 0; qty bigint; unit bigint;
  granted timestamptz; expires timestamptz; grant_row public.user_product_access;
  terms jsonb := '{}'; access_results jsonb := '[]'; tx public.payment_transactions;
BEGIN
  IF status IS NULL THEN RETURN invalid || '{"error_code":"invalid_status"}'; END IF;
  IF placed IS NULL THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
  IF total IS NULL OR total = 0 THEN RETURN invalid || '{"error_code":"invalid_total"}'; END IF;
  refunded := CASE status WHEN 'completed' THEN coalesce(refunded, 0) WHEN 'refunded' THEN coalesce(refunded, total) ELSE refunded END;
  IF (status = 'completed' AND refunded <> 0) OR (status = 'refunded' AND refunded <> total)
    OR (status = 'partially_refunded' AND (refunded IS NULL OR refunded = 0 OR refunded >= total)) THEN
    RETURN invalid || '{"error_code":"invalid_refund"}';
  END IF;
  IF jsonb_typeof(p_item->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_item->'lines') NOT BETWEEN 1 AND 100 THEN
    RETURN invalid || '{"error_code":"invalid_lines"}';
  END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(p_item->'lines') LOOP
    prod := public.import_product(line->>'product');
    IF prod.id IS NULL THEN RETURN invalid || '{"error_code":"product_not_found"}'; END IF;
    IF prod.product_type = 'subscription' THEN RETURN invalid || '{"error_code":"subscription_not_supported"}'; END IF;
    IF prod.id = ANY (ordered) THEN RETURN invalid || '{"error_code":"duplicate_product_line"}'; END IF;
    qty := coalesce(public.import_amount(line->'quantity'), 1);
    unit := public.import_amount(line->'unit_price');
    IF unit IS NULL OR qty NOT BETWEEN 1 AND 100 THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
    sess := NULL;
    IF nullif(line->'session', 'null'::jsonb) IS NOT NULL THEN
      IF line->>'session' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT s.* INTO sess FROM public.product_sessions s WHERE s.product_id = prod.id AND s.id = (line->>'session')::uuid;
      ELSE
        SELECT s.* INTO sess FROM public.product_sessions s WHERE s.product_id = prod.id AND s.starts_at = public.import_time(line->'session');
      END IF;
      -- Dates are the seller's product data: the import links to them and never creates one.
      IF sess.id IS NULL THEN RETURN invalid || '{"error_code":"session_not_found"}'; END IF;
    END IF;
    IF main.id IS NULL THEN main := prod; END IF;
    ordered := ordered || prod.id;
    sum := sum + unit * qty;
    lines := lines || jsonb_build_array(jsonb_build_object('product_id', prod.id,
      'name', coalesce(nullif(btrim(line->>'name'), ''), prod.name), 'quantity', qty, 'unit', unit,
      'session_id', sess.id, 'session_label', sess.title, 'session_starts_at', sess.starts_at));
  END LOOP;
  IF sum <> total THEN RETURN invalid || '{"error_code":"lines_total_mismatch"}'; END IF;

  IF jsonb_typeof(grants) <> 'array' OR jsonb_array_length(grants) > 100 THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(grants) LOOP
    prod := public.import_product(entry->>'product');
    IF prod.id IS NULL THEN RETURN invalid || '{"error_code":"product_not_found"}'; END IF;
    IF status = 'refunded' THEN RETURN invalid || '{"error_code":"access_on_refunded_order"}'; END IF;
    IF NOT (prod.id = ANY (ordered) OR EXISTS (SELECT 1 FROM public.bundle_items b
        WHERE b.bundle_product_id = ANY (ordered) AND b.component_product_id = prod.id)) THEN
      RETURN invalid || '{"error_code":"access_not_in_order"}';
    END IF;
    granted := coalesce(public.import_time(entry->'granted_at'), paid);
    expires := public.import_time(entry->'expires_at');
    IF expires < granted THEN RETURN invalid || '{"error_code":"invalid_access_dates"}'; END IF;
    planned := planned || jsonb_build_array(jsonb_build_object('ref', entry->>'product', 'product_id', prod.id,
      'granted', granted, 'expires', expires));
  END LOOP;

  -- Checkout module details and custom answers are validated by the application with the checkout's own schemas
  -- (lib/imports/order-details.ts); here only what the main product collects is kept.
  IF details IS NOT NULL AND (jsonb_typeof(details) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(details) k
      WHERE k NOT IN (SELECT m->>'id' FROM jsonb_array_elements(coalesce(main.checkout_profile->'modules', '[]'::jsonb)) m))) THEN
    RETURN invalid || '{"error_code":"unknown_order_detail"}';
  END IF;
  IF jsonb_typeof(answers) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(answers) a
      WHERE jsonb_typeof(a.value) <> 'string' OR a.key NOT IN (SELECT f->>'id' FROM jsonb_array_elements(main.custom_checkout_fields) f)) THEN
    RETURN invalid || '{"error_code":"unknown_custom_field"}';
  END IF;
  IF invoice IS NOT NULL THEN
    IF jsonb_typeof(invoice) <> 'object' THEN RETURN invalid || '{"error_code":"invalid_invoice"}'; END IF;
    IF invoice->>'provider' IS DISTINCT FROM 'fakturownia' THEN RETURN invalid || '{"error_code":"invoice_provider_unsupported"}'; END IF;
    IF coalesce(length(btrim(invoice->>'number')), 0) NOT BETWEEN 1 AND 100
      OR coalesce(length(btrim(invoice->>'provider_domain')), 0) NOT BETWEEN 1 AND 253
      OR coalesce(invoice->>'view_url', '') !~ '^https://[^[:space:]]+$' OR length(invoice->>'view_url') > 2000
      OR coalesce(invoice->>'status', 'issued') NOT IN ('issued', 'corrected') THEN
      RETURN invalid || '{"error_code":"invalid_invoice"}';
    END IF;
  END IF;
  IF attribution IS NOT NULL AND jsonb_typeof(attribution) <> 'object' THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;

  -- Access first, so the order is stored with its terms in the shape record_order_access_term writes.
  FOR entry IN SELECT value FROM jsonb_array_elements(planned) LOOP
    grant_row := public.import_access_row(p_user, (entry->>'product_id')::uuid, (entry->>'granted')::timestamptz,
      (entry->>'expires')::timestamptz, false);
    IF grant_row.id IS NULL THEN
      access_results := access_results || jsonb_build_array(jsonb_build_object('product', entry->>'ref', 'outcome', 'conflict', 'error_code', 'access_exists'));
    ELSE
      terms := terms || jsonb_build_object(p_user::text || ':' || grant_row.product_id::text, public.access_order_term(
        grant_row.access_granted_at, grant_row.access_expires_at, grant_row.version, grant_row.access_expires_at, grant_row.id));
      access_results := access_results || jsonb_build_array(jsonb_build_object('product', entry->>'ref', 'outcome', 'created'));
    END IF;
  END LOOP;

  INSERT INTO public.payment_transactions(product_id, user_id, customer_email, amount, currency, status, payment_provider,
    pricing_snapshot_version, paid_at, created_at, fulfillment_pending, refunded_amount, refunded_at,
    source_system, source_ref, source_gateway, provider_payment_ref, import_batch_id, order_details, custom_field_values, access_terms)
  VALUES (main.id, p_user, btrim(p_item->>'email'), total, upper(p_item->>'currency'), status, 'import',
    1, paid, placed, false, refunded, CASE WHEN refunded > 0 THEN coalesce(public.import_time(p_item->'refunded_at'), paid) END,
    p_batch.source_system, p_item->>'ref', nullif(btrim(p_item->>'gateway'), ''), nullif(btrim(p_item->>'provider_payment_ref'), ''),
    p_batch.id, details, answers, terms)
  RETURNING * INTO tx;

  INSERT INTO public.payment_line_items(transaction_id, product_id, item_type, quantity, unit_price, total_price, discounted_total,
    currency, product_name, session_id, session_label, session_starts_at)
  SELECT tx.id, (l.value->>'product_id')::uuid,
    CASE WHEN l.ordinality = 1 THEN 'main_product' ELSE 'order_bump' END::public.line_item_type,
    (l.value->>'quantity')::integer, round((l.value->>'unit')::numeric / 100, 2),
    round((l.value->>'unit')::numeric * (l.value->>'quantity')::integer / 100, 2),
    round((l.value->>'unit')::numeric * (l.value->>'quantity')::integer / 100, 2),
    tx.currency, l.value->>'name', (l.value->>'session_id')::uuid, l.value->>'session_label', (l.value->>'session_starts_at')::timestamptz
  FROM jsonb_array_elements(lines) WITH ORDINALITY AS l(value, ordinality)
  ORDER BY l.ordinality;

  -- An invoice the previous shop issued: kept as issued and paid, so nothing in Sellf issues, retries or syncs it.
  IF invoice IS NOT NULL THEN
    INSERT INTO public.invoices(transaction_id, provider, status, external_key, provider_domain, provider_invoice_id, number, view_url, payment_synced)
    VALUES (tx.id, 'fakturownia', coalesce(invoice->>'status', 'issued'), 'import:' || p_batch.source_system || ':' || tx.source_ref,
      btrim(invoice->>'provider_domain'), nullif(btrim(invoice->>'provider_invoice_id'), ''), btrim(invoice->>'number'), invoice->>'view_url', true);
  END IF;
  -- The source the previous shop saw, written explicitly (the automatic snapshot skips orders paid outside Sellf).
  IF attribution IS NOT NULL THEN
    PERFORM public.insert_purchase_attribution(tx.id, main.id, p_user, 'payment', attribution, NULL, placed);
  END IF;
  RETURN jsonb_build_object('outcome', 'created', 'target_id', tx.id, 'order_number', tx.order_number, 'access', access_results);
END $_$;

-- A customer account exists before its items arrive (the API creates missing ones without mail). It counts as
-- created by the import when the import created it (app_metadata.sellf_import names this source and ref).
-- The customer's language goes where mails (buyer_mail_locale) and the account read it: an account without a language
-- gets the imported one; a language the account already has stays.
CREATE FUNCTION public.import_history_customer(p_batch public.import_batches, p_item jsonb, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF p_item->>'locale' IN ('pl', 'en') THEN
    UPDATE auth.users u SET raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('locale', p_item->>'locale')
    WHERE u.id = p_user AND (u.raw_user_meta_data->>'locale') IS DISTINCT FROM 'pl' AND (u.raw_user_meta_data->>'locale') IS DISTINCT FROM 'en';
  END IF;
  RETURN (SELECT jsonb_build_object('outcome', CASE WHEN u.raw_app_meta_data->'sellf_import'->>'source' = p_batch.source_system
      AND u.raw_app_meta_data->'sellf_import'->>'ref' = p_item->>'ref' THEN 'created' ELSE 'unchanged' END, 'target_id', u.id)
    FROM auth.users u WHERE u.id = p_user);
END $$;

-- Access the previous shop granted without an order: kept as an added period (independent_access 'add'), which
-- a refund or dispute of another order never takes away.
CREATE FUNCTION public.import_history_access(p_item jsonb, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  prod public.products := public.import_product(p_item->>'product');
  granted timestamptz := public.import_time(p_item->'granted_at');
  expires timestamptz := public.import_time(p_item->'expires_at');
  grant_row public.user_product_access;
BEGIN
  IF prod.id IS NULL THEN RETURN '{"outcome":"invalid","error_code":"product_not_found"}'; END IF;
  IF prod.product_type = 'subscription' THEN RETURN '{"outcome":"invalid","error_code":"subscription_not_supported"}'; END IF;
  IF granted IS NULL THEN RETURN '{"outcome":"invalid","error_code":"invalid_value"}'; END IF;
  IF expires < granted THEN RETURN '{"outcome":"invalid","error_code":"invalid_access_dates"}'; END IF;
  grant_row := public.import_access_row(p_user, prod.id, granted, expires, true);
  IF grant_row.id IS NULL THEN RETURN '{"outcome":"conflict","error_code":"access_exists"}'; END IF;
  RETURN jsonb_build_object('outcome', 'created', 'target_id', grant_row.id, 'target_version', grant_row.version);
END $$;

-- One item: idempotent per (source system, kind, ref). An item already imported answers unchanged (same content,
-- also from another batch) or conflict (content_differs) and is never overwritten. A value Sellf cannot store
-- makes only this item invalid.
CREATE FUNCTION public.import_history_item(p_batch public.import_batches, p_item jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  item_kind text := p_item->>'kind';
  item_ref text := p_item->>'ref';
  hash text := encode(extensions.digest(p_item::text, 'sha256'), 'hex');
  prior public.import_items;
  buyer uuid;
  res jsonb;
BEGIN
  IF jsonb_typeof(p_item) IS DISTINCT FROM 'object' OR item_kind IS NULL OR item_kind NOT IN ('customer', 'order', 'access') THEN
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref, 'outcome', 'invalid', 'error_code', 'invalid_kind');
  END IF;
  IF item_ref IS NULL OR length(item_ref) NOT BETWEEN 1 AND 64 THEN
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref, 'outcome', 'invalid', 'error_code', 'invalid_ref');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('import:' || p_batch.source_system || ':' || item_kind || ':' || item_ref, 0));
  SELECT i.* INTO prior FROM public.import_items i
  WHERE i.source_system = p_batch.source_system AND i.kind = item_kind AND i.source_ref = item_ref AND i.outcome = 'created';
  IF prior.id IS NOT NULL THEN
    res := jsonb_build_object('outcome', CASE WHEN prior.content_hash = hash THEN 'unchanged' ELSE 'conflict' END,
      'target_id', prior.target_id)
      || CASE WHEN prior.content_hash = hash THEN '{}'::jsonb ELSE '{"error_code":"content_differs"}'::jsonb END
      || CASE WHEN item_kind = 'order' THEN jsonb_build_object('order_number',
        (SELECT t.order_number FROM public.payment_transactions t WHERE t.id = prior.target_id)) ELSE '{}'::jsonb END;
  ELSIF item_kind = 'order' AND EXISTS (SELECT 1 FROM public.payment_transactions t
      WHERE t.source_system = p_batch.source_system AND t.source_ref = item_ref) THEN
    res := '{"outcome":"conflict","error_code":"order_exists"}';
  ELSE
    SELECT u.id INTO buyer FROM auth.users u WHERE lower(u.email) = lower(btrim(p_item->>'email')) ORDER BY u.created_at LIMIT 1;
    IF buyer IS NULL THEN
      res := '{"outcome":"invalid","error_code":"customer_missing"}';
    ELSE
      BEGIN
        res := CASE item_kind WHEN 'customer' THEN public.import_history_customer(p_batch, p_item, buyer)
          WHEN 'order' THEN public.import_history_order(p_batch, p_item, buyer)
          ELSE public.import_history_access(p_item, buyer) END;
      EXCEPTION WHEN data_exception OR check_violation OR not_null_violation THEN
        res := '{"outcome":"invalid","error_code":"invalid_value"}';
      END;
    END IF;
  END IF;
  INSERT INTO public.import_items(batch_id, source_system, kind, source_ref, outcome, target_id, target_version, content_hash, error_code)
  VALUES (p_batch.id, p_batch.source_system, item_kind, item_ref, res->>'outcome', (res->>'target_id')::uuid,
    (res->>'target_version')::integer, hash, res->>'error_code');
  RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref) || (res - 'target_version');
END $$;

-- Up to 100 items of an open batch, in one transaction: a technical error changes nothing, an invalid item does not
-- stop the others. A dry run answers the same and keeps nothing (order numbers it drew stay unused).
-- Nothing here mails, invoices, pays partners or raises business events (sellf.import_batch).
CREATE FUNCTION public.import_history_items(p_batch uuid, p_items jsonb, p_dry_run boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  batch public.import_batches;
  item jsonb;
  results jsonb := '[]';
  counts jsonb;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'items_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT b.* INTO batch FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF batch.id IS NULL THEN RAISE EXCEPTION 'batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF batch.status <> 'open' THEN RAISE EXCEPTION 'batch_not_open' USING ERRCODE = '55000'; END IF;
  PERFORM set_config('sellf.import_batch', p_batch::text, true);
  BEGIN
    FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
      results := results || jsonb_build_array(public.import_history_item(batch, item));
    END LOOP;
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
    VALUES ('import_batches', 'UPDATE', batch.created_by, batch.created_by,
      jsonb_build_object('action', 'import_batch_items', 'batch_id', batch.id, 'counts', counts));
  END IF;
  RETURN jsonb_build_object('batch_id', batch.id, 'dry_run', p_dry_run, 'results', results, 'counts', counts);
END $$;

-- Helpers run only inside import_history_items (as its owner).
REVOKE EXECUTE ON FUNCTION public.import_time(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_amount(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_product(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_access_row(uuid, uuid, timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_order(public.import_batches, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_customer(public.import_batches, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_access(jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_item(public.import_batches, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean) TO service_role;

-- ===== W419: API v1 and webhook fixes =====

-- PUT /api/v1/products/{id}/cocreator for the person already assigned saves a new display_name;
-- the rename and its audit entry commit together with the rule revision.
CREATE OR REPLACE FUNCTION public.affiliate_cocreator_set(p_actor uuid, p_product uuid, p_expected_revision integer, p_email text, p_display_name text, p_percentage_bps integer, p_fixed_minor bigint, p_currency text) RETURNS public.affiliate_cocreator_rules
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result public.affiliate_cocreator_rules; revision integer; target uuid; m public.affiliate_memberships;
 renamed public.affiliate_memberships; new_name text := left(nullif(btrim(p_display_name),''),120);
BEGIN
 PERFORM public.affiliate_admin(p_actor);
 PERFORM 1 FROM public.products WHERE id=p_product AND product_type='one_time' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'One-time product required' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.affiliate_programs) THEN RAISE EXCEPTION 'Program settings required' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(r.revision),0) INTO revision FROM public.affiliate_cocreator_rules r WHERE r.product_id=p_product;
 IF revision IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Revision changed' USING ERRCODE='PT409'; END IF;
 IF p_email IS NOT NULL THEN
  SELECT u.id INTO target FROM auth.users u WHERE lower(btrim(u.email))=lower(btrim(p_email)) AND u.deleted_at IS NULL
   ORDER BY u.created_at LIMIT 1;
  IF target IS NULL THEN RAISE EXCEPTION 'Account required' USING ERRCODE='P0002'; END IF;
  SELECT * INTO m FROM public.affiliate_memberships WHERE user_id=target FOR UPDATE;
  IF m.id IS NULL THEN
   INSERT INTO public.affiliate_memberships(user_id,code,status,display_name,is_partner)
    VALUES(target,'creator-'||replace(target::text,'-',''),'approved',
     coalesce(new_name,left(split_part(btrim(p_email),'@',1),120)),false) RETURNING * INTO m;
   INSERT INTO public.affiliate_membership_events(member_id,version,status) VALUES(m.id,m.version,m.status);
   PERFORM public.affiliate_audit('affiliate_memberships',NULL,to_jsonb(m),p_actor);
  -- The seller's own assignment is the approval of the creator role; a partner application still
  -- awaiting review ('pending') does not block it, a rejected/suspended/terminated membership does.
  ELSIF m.status NOT IN ('approved','pending') THEN RAISE EXCEPTION 'Approved member required' USING ERRCODE='22023';
  ELSIF new_name IS NOT NULL AND new_name IS DISTINCT FROM m.display_name THEN
   UPDATE public.affiliate_memberships SET display_name=new_name,version=version+1 WHERE id=m.id RETURNING * INTO renamed;
   INSERT INTO public.affiliate_membership_events(member_id,version,status) VALUES(renamed.id,renamed.version,renamed.status);
   PERFORM public.affiliate_audit('affiliate_memberships',to_jsonb(m),to_jsonb(renamed),p_actor);
  END IF;
 ELSIF p_percentage_bps IS NOT NULL OR p_fixed_minor IS NOT NULL OR p_currency IS NOT NULL THEN
  RAISE EXCEPTION 'Person required' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.affiliate_cocreator_rules(product_id,revision,member_id,percentage_bps,fixed_minor,currency)
  VALUES(p_product,revision+1,m.id,p_percentage_bps,p_fixed_minor,p_currency) RETURNING * INTO result;
 PERFORM public.affiliate_audit('affiliate_cocreator_rules',NULL,to_jsonb(result),p_actor);
 RETURN result;
END $$;


-- access.* payloads: grantedAt is the first grant of the record, access.updated adds updatedAt; an
-- update caused by a refund names the refunded order (sourceOrder), reason and revocationReason.
CREATE OR REPLACE FUNCTION public.capture_business_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  previous jsonb := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  context jsonb := coalesce(nullif(current_setting('sellf.event_context',true),'')::jsonb,'{}');
  actor jsonb; payload jsonb; product jsonb; orders jsonb; tx public.payment_transactions;
  pid uuid; uid uuid; email text; event text; reason text; before_status text; after_status text; key text; session public.product_sessions;
  first_granted jsonb;
BEGIN
  actor := coalesce(context->'actor',jsonb_build_object('type',CASE WHEN auth.uid() IS NULL THEN 'system' ELSE 'user' END,'id',auth.uid()));
  IF TG_TABLE_NAME='user_product_access' THEN
    IF TG_OP='UPDATE' AND NEW.access_expires_at IS NOT DISTINCT FROM OLD.access_expires_at
      AND NEW.custom_field_values IS NOT DISTINCT FROM OLD.custom_field_values AND NEW.access_granted_at=OLD.access_granted_at AND NEW.access_duration_days IS NOT DISTINCT FROM OLD.access_duration_days
      AND NEW.subscription_id IS NOT DISTINCT FROM OLD.subscription_id AND NEW.transfer_transaction_id IS NOT DISTINCT FROM OLD.transfer_transaction_id THEN
      IF NEW.expiry_notified_at IS NOT DISTINCT FROM OLD.expiry_notified_at OR NEW.access_expires_at IS NULL OR NEW.access_expires_at>now() THEN RETURN NEW; END IF;
      event := 'access.expired'; reason := 'expired'; key := event||':'||NEW.id||':'||NEW.access_expires_at;
    ELSE
      event := CASE TG_OP WHEN 'INSERT' THEN 'access.granted' WHEN 'DELETE' THEN 'access.revoked' ELSE 'access.updated' END;
    END IF;
    pid := (r->>'product_id')::uuid; uid := (r->>'user_id')::uuid;
    -- A renewal or re-grant moves access_granted_at to its new period; receivers get the first grant of this record.
    first_granted := to_jsonb(least((r->>'access_granted_at')::timestamptz,(r->>'created_at')::timestamptz));
    SELECT u.email INTO email FROM auth.users u WHERE u.id=uid;
    SELECT jsonb_agg(jsonb_build_object('id',t.id,'orderNumber',t.order_number) ORDER BY t.created_at DESC,t.id) INTO orders FROM public.payment_transactions t
      WHERE t.id=(r->>'transfer_transaction_id')::uuid OR (t.status IN ('completed','partially_refunded','refunded','disputed') AND
        (t.product_id=pid OR pid IN (SELECT public.order_granted_components(t.id))
          OR EXISTS(SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id=t.id AND l.product_id=pid))
        AND (t.user_id=uid OR EXISTS(SELECT 1 FROM public.guest_purchases g WHERE (g.transaction_id=t.id OR (g.transaction_id IS NULL AND g.session_id=t.session_id)) AND g.claimed_by_user_id=uid AND g.claimed_at=transaction_timestamp())));
    reason := coalesce(reason,context->>'reason',CASE
      WHEN EXISTS(SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id=uid AND g.claimed_at=transaction_timestamp() AND (g.product_id=pid OR EXISTS(SELECT 1 FROM public.bundle_items b WHERE b.bundle_product_id=g.product_id AND b.component_product_id=pid) OR EXISTS(SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id=g.transaction_id AND l.product_id=pid))) THEN 'guest_purchase_claimed'
      WHEN r->>'transfer_transaction_id' IS NOT NULL THEN 'bank_transfer'
      WHEN r->>'subscription_id' IS NOT NULL THEN 'subscription'
      WHEN orders IS NOT NULL THEN 'purchase'
      WHEN EXISTS(SELECT 1 FROM public.products p WHERE p.id=pid AND (p.price=0 OR (p.allow_custom_price AND p.custom_price_min=0))) THEN 'free_product' ELSE 'access_change' END);
    before_status := CASE WHEN TG_OP='INSERT' THEN 'none' WHEN event='access.expired' THEN 'active'
      WHEN previous->>'access_expires_at' IS NULL OR (previous->>'access_expires_at')::timestamptz>now() THEN 'active' ELSE 'expired' END;
    after_status := CASE WHEN TG_OP='DELETE' THEN 'revoked' WHEN event='access.expired' THEN 'expired'
      WHEN r->>'access_expires_at' IS NULL OR (r->>'access_expires_at')::timestamptz>now() THEN 'active' ELSE 'expired' END;
    payload := jsonb_build_object('customFieldValues',r->'custom_field_values','customer',jsonb_build_object('userId',uid,'email',email),
      'sourceOrder',CASE WHEN context ? 'sourceOrder' THEN context->'sourceOrder' WHEN jsonb_array_length(orders)=1 THEN orders->0 ELSE NULL END,'sourceOrders',coalesce(orders,'[]'),
      'accessGrantedAt',first_granted,'accessExpiresAt',r->'access_expires_at',
      'access',jsonb_build_object('id',r->'id','grantedAt',first_granted,'expiresAt',r->'access_expires_at',
        'updatedAt',CASE WHEN event='access.updated' THEN to_jsonb(clock_timestamp()) ELSE NULL END,
        'expiredAt',CASE WHEN event='access.expired' THEN r->'access_expires_at' ELSE NULL END,'durationDays',r->'access_duration_days','subscriptionId',r->'subscription_id','statusBefore',before_status,'statusAfter',after_status,
        'revokedAt',CASE WHEN TG_OP='DELETE' THEN to_jsonb(clock_timestamp()) ELSE NULL END));
  ELSIF TG_TABLE_NAME='seat_reservations' THEN
    IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
    SELECT * INTO session FROM public.product_sessions WHERE id=(r->>'session_id')::uuid;
    pid := session.product_id;
    SELECT * INTO tx FROM public.payment_transactions WHERE id=(r->>'transaction_id')::uuid;
    event := 'seats.'||(r->>'status');
    reason := CASE r->>'status' WHEN 'confirmed' THEN 'payment_confirmed' WHEN 'held' THEN 'checkout_started'
      ELSE CASE tx.status WHEN 'abandoned' THEN 'order_abandoned' WHEN 'refunded' THEN 'payment_refunded' WHEN 'cancelled' THEN 'order_cancelled' ELSE CASE WHEN (r->>'expires_at')::timestamptz<=now() THEN 'hold_expired' ELSE 'reservation_released' END END END;
    payload := jsonb_build_object('customer',jsonb_build_object('userId',tx.user_id,'email',tx.customer_email),
      'order',jsonb_build_object('orderId',tx.id,'orderNumber',tx.order_number),
      'reservation',jsonb_build_object('id',r->'id','sessionId',r->'session_id','tierId',r->'tier_id','quantity',r->'quantity',
        'sessionStartsAt',session.starts_at,'sessionLabel',session.title,'statusBefore',previous->'status','statusAfter',r->'status',
        'expiresAt',r->'expires_at','confirmedAt',r->'confirmed_at','releasedAt',r->'released_at'));
  ELSE
    IF TG_OP<>'UPDATE' OR OLD.status=NEW.status OR NEW.status<>'abandoned' THEN RETURN NEW; END IF;
    pid := NEW.product_id; event := 'order.abandoned'; reason := 'checkout_expired';
    payload := jsonb_build_object('amountUnit','minor','customer',jsonb_build_object('userId',NEW.user_id,'email',NEW.customer_email),
      'order',jsonb_build_object('orderId',NEW.id,'orderNumber',NEW.order_number,'paymentProvider',NEW.payment_provider,
        'sessionId',NEW.session_id,'paymentIntentId',NEW.stripe_payment_intent_id,'amount',NEW.amount,'grossTotal',NEW.amount,
        'currency',NEW.currency,'netTotal',NEW.net_total,'taxTotal',NEW.tax_total,'taxSnapshotStatus',NEW.tax_snapshot_status,
        'statusBefore',OLD.status,'statusAfter',NEW.status),
      -- The documented line fields: internal columns (metadata, the refund policy snapshot) stay out.
      'lines',(SELECT coalesce(jsonb_agg(to_jsonb(l)-'metadata'-'refund_policy_is_refundable'-'refund_policy_period_days'),'[]')
        FROM public.payment_line_items l WHERE l.transaction_id=NEW.id));
  END IF;
  SELECT jsonb_build_object('id',p.id,'name',p.name,'slug',p.slug) INTO product FROM public.products p WHERE p.id=pid;
  payload := payload||jsonb_build_object('product',coalesce(product,jsonb_build_object('id',pid)),'reason',reason,'actor',actor,'occurredAt',clock_timestamp());
  INSERT INTO public.business_events(event_type,product_id,payload,deduplication_key) VALUES(event,pid,payload,key) ON CONFLICT(deduplication_key) DO NOTHING;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE OR REPLACE FUNCTION public.add_event_contract_fields() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE why text; sub public.subscriptions; ends timestamptz; uid uuid;
BEGIN
  IF NEW.event_type IN ('access.granted','access.updated','access.revoked','access.expired') THEN
    SELECT * INTO sub FROM public.subscriptions s WHERE s.id::text=NEW.payload->'access'->>'subscriptionId';
    IF NEW.event_type='access.expired' THEN why:='expired';
    -- An update that shortens or suspends access says why, like a revocation.
    ELSIF NEW.event_type='access.updated' THEN
      why:=CASE NEW.payload->>'reason' WHEN 'payment_refunded' THEN 'refund' WHEN 'stripe_dispute' THEN 'dispute' END;
    ELSIF NEW.event_type='access.revoked' THEN
      why:=CASE
        WHEN NEW.payload->>'reason'='admin_revoke' THEN 'manual'
        WHEN NEW.payload->>'reason'='stripe_dispute' THEN 'dispute'
        WHEN sub.id IS NOT NULL THEN CASE WHEN sub.status='canceled' AND EXISTS(SELECT 1 FROM public.payment_transactions t WHERE t.subscription_id=sub.id AND t.refunded_amount>0) THEN 'refund' WHEN sub.status='canceled' THEN 'subscription_cancelled' ELSE 'expired' END
        ELSE (SELECT CASE t.status WHEN 'refunded' THEN 'refund' ELSE 'dispute' END FROM public.payment_transactions t
          WHERE t.id IN (SELECT (o->>'id')::uuid FROM jsonb_array_elements(coalesce(NEW.payload->'sourceOrders','[]')) o)
            AND t.status IN ('refunded','disputed') ORDER BY t.updated_at DESC LIMIT 1)
      END;
      why:=coalesce(why,'manual');
    END IF;
    IF why IS NOT NULL THEN NEW.payload:=NEW.payload||jsonb_build_object('revocationReason',why); END IF;
    IF NEW.event_type IN ('access.granted','access.updated') THEN
      ends:=coalesce((NEW.payload->>'accessExpiresAt')::timestamptz,
        CASE WHEN sub.status IN ('active','trialing','past_due') THEN sub.current_period_end END);
      NEW.payload:=NEW.payload||jsonb_build_object('accessEndsAt',ends);
    END IF;
  ELSIF NEW.event_type LIKE 'seats.%' AND NEW.payload->'customer'->>'userId' IS NULL
    AND NEW.payload->'customer'->>'email' IS NOT NULL THEN
    SELECT u.id INTO uid FROM auth.users u WHERE lower(u.email)=lower(NEW.payload->'customer'->>'email') LIMIT 1;
    IF uid IS NOT NULL THEN NEW.payload:=jsonb_set(NEW.payload,'{customer,userId}',to_jsonb(uid)); END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_order_product_access(p_transaction_id uuid, p_user_id uuid, p_product_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE t public.payment_transactions; current_access public.user_product_access;
  remaining integer; permanent boolean; expires timestamptz; removed integer; suspended boolean; pending_disputes text[]; next_version integer;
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
  SELECT array_agg(d.stripe_dispute_id) INTO pending_disputes FROM public.payment_disputes d
  WHERE NOT d.closed AND d.status <> 'won' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = current_access.id::text
      AND (d.suspended_at = current_access.access_expires_at
        OR ((item->>'retainedVersion')::integer = current_access.version
          AND current_access.access_expires_at IS NOT DISTINCT FROM (item->>'retainedExpiresAt')::timestamptz)
        OR EXISTS (SELECT 1 FROM public.payment_transactions o
          WHERE (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantVersion')::integer = current_access.version
            AND (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantedAt')::timestamptz = current_access.access_granted_at
            AND current_access.access_expires_at IS NOT DISTINCT FROM
              (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantExpiresAt')::timestamptz)));
  suspended := coalesce(cardinality(pending_disputes), 0) > 0;
  SELECT s.remaining, s.permanent, s.expires INTO remaining, permanent, expires
  FROM public.access_sources_besides_order(t.id, p_user_id, p_product_id) s;
  IF remaining > 0 THEN
    expires := CASE WHEN permanent THEN NULL ELSE expires END;
    IF NOT suspended THEN expires := least(current_access.access_expires_at, expires); END IF;
  ELSIF suspended THEN
    SELECT max(greatest(current_access.access_granted_at, d.suspended_at)) INTO expires
    FROM public.payment_disputes d JOIN public.payment_transactions o ON o.id = d.transaction_id
    WHERE d.stripe_dispute_id = ANY(pending_disputes) AND d.transaction_id <> t.id AND o.status = 'disputed';
  END IF;
  IF remaining > 0 OR expires IS NOT NULL THEN
    -- The access.updated event names this order and the refund (or the caller's own reason, e.g. a cancellation).
    PERFORM set_config('sellf.event_context',(jsonb_build_object('reason',CASE WHEN t.status='cancelled' THEN 'order_cancelled' ELSE 'payment_refunded' END)
      ||coalesce(nullif(saved_context,'')::jsonb,'{}')
      ||jsonb_build_object('sourceOrder',jsonb_build_object('id',t.id,'orderNumber',t.order_number)))::text,true);
    next_version := current_access.version + CASE WHEN current_access.access_expires_at IS DISTINCT FROM expires THEN 1 ELSE 0 END;
    UPDATE public.user_product_access SET access_expires_at = expires, expiry_notified_at = NULL, version = next_version,
      subscription_id = CASE WHEN subscription_id = t.subscription_id THEN NULL ELSE subscription_id END,
      transfer_transaction_id = CASE WHEN transfer_transaction_id = t.id THEN NULL ELSE transfer_transaction_id END
    WHERE user_id = p_user_id AND product_id = p_product_id
      AND (access_expires_at IS DISTINCT FROM expires OR subscription_id = t.subscription_id OR transfer_transaction_id = t.id);
    IF suspended THEN
      UPDATE public.payment_disputes d SET account_access = (
        SELECT jsonb_agg(CASE WHEN item->>'id' = current_access.id::text THEN
          jsonb_set(item, '{access_expires_at}', coalesce(to_jsonb(least((item->>'access_expires_at')::timestamptz,
            public.order_access_expiry(d.transaction_id, p_user_id, p_product_id))), 'null'::jsonb))
            || jsonb_build_object('retainedVersion', next_version, 'retainedExpiresAt', expires, 'retainedDuration', current_access.access_duration_days) ELSE item END)
        FROM jsonb_array_elements(d.account_access) item)
      WHERE d.stripe_dispute_id = ANY(pending_disputes);
    END IF;
    PERFORM set_config('sellf.event_context',coalesce(saved_context,''),true);
    RETURN false;
  END IF;
  DELETE FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed > 0;
END $$;

-- ===== W417: import API =====
-- API keys: a history import creates accounts and revenue, so a key gets it only when its owner picks
-- imports:read / imports:write. Existing keys keep their scope snapshot ('*' is expanded when a key is created).
ALTER TABLE public.api_keys ALTER COLUMN scopes SET DEFAULT jsonb_build_array('products:read', 'products:write', 'users:read',
  'users:write', 'coupons:read', 'coupons:write', 'analytics:read', 'payments:read', 'payments:write', 'payments:refund',
  'webhooks:read', 'webhooks:write', 'integrations:write', 'refund-requests:read', 'refund-requests:write', 'templates:read',
  'templates:write', 'templates:activate', 'system:read', 'system:write', 'licenses:read', 'licenses:write', 'imports:read',
  'imports:write');

-- Opens a batch for an admin (an API key acts for its admin), with its audit entry in the same transaction.
CREATE FUNCTION public.create_import_batch(p_source_system text, p_created_by uuid, p_label text DEFAULT NULL,
    p_api_key_id uuid DEFAULT NULL)
    RETURNS public.import_batches
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  batch public.import_batches;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = p_created_by) THEN
    RAISE EXCEPTION 'Admin required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.import_batches(source_system, label, created_by, api_key_id)
  VALUES (p_source_system, nullif(btrim(p_label), ''), p_created_by, p_api_key_id)
  RETURNING * INTO batch;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('import_batches', 'INSERT', p_created_by, p_created_by,
    jsonb_build_object('action', 'import_batch_create', 'batch_id', batch.id, 'source_system', batch.source_system, 'api_key_id', p_api_key_id));
  RETURN batch;
END $$;
REVOKE EXECUTE ON FUNCTION public.create_import_batch(text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_import_batch(text, uuid, text, uuid) TO service_role;

-- What a batch holds so far: item outcomes per kind, orders and their amounts per currency (minor units), and
-- the source date range of its orders.
CREATE FUNCTION public.import_batch_report(p_batch uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  counts jsonb;
  totals jsonb;
  placed record;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_object_agg(c.kind, c.outcomes) INTO counts
  FROM (SELECT k.kind, jsonb_build_object(
      'created', count(i.id) FILTER (WHERE i.outcome = 'created'), 'unchanged', count(i.id) FILTER (WHERE i.outcome = 'unchanged'),
      'conflict', count(i.id) FILTER (WHERE i.outcome = 'conflict'), 'invalid', count(i.id) FILTER (WHERE i.outcome = 'invalid')) AS outcomes
    FROM (VALUES ('customer'), ('order'), ('access')) AS k(kind)
    LEFT JOIN public.import_items i ON i.batch_id = p_batch AND i.kind = k.kind
    GROUP BY k.kind) c;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'orders', t.orders, 'amount', t.amount, 'refunded', t.refunded)
      ORDER BY t.currency), '[]'::jsonb)
  INTO totals
  FROM (SELECT p.currency, count(*) AS orders, sum(p.amount) AS amount, sum(p.refunded_amount) AS refunded
    FROM public.payment_transactions p WHERE p.import_batch_id = p_batch GROUP BY p.currency) t;
  SELECT min(p.created_at) AS placed_from, max(p.created_at) AS placed_to INTO placed
  FROM public.payment_transactions p WHERE p.import_batch_id = p_batch;
  RETURN jsonb_build_object('counts', counts, 'totals', totals, 'placed_from', placed.placed_from, 'placed_to', placed.placed_to);
END $$;
REVOKE EXECUTE ON FUNCTION public.import_batch_report(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_batch_report(uuid) TO service_role;

-- The order lines of a zero-decimal currency (JPY, KRW…) equal their minor amount: lines use the currency's own
-- factor (currency_minor_factor), like every other conversion, instead of a fixed 100. Otherwise as in W415.
CREATE OR REPLACE FUNCTION public.import_history_order(p_batch public.import_batches, p_item jsonb, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
  status text := CASE p_item->>'status' WHEN 'paid' THEN 'completed' WHEN 'refunded' THEN 'refunded'
    WHEN 'partially_refunded' THEN 'partially_refunded' END;
  placed timestamptz := public.import_time(p_item->'placed_at');
  paid timestamptz := coalesce(public.import_time(p_item->'paid_at'), placed);
  total bigint := public.import_amount(p_item->'total');
  refunded bigint := public.import_amount(p_item->'refunded_total');
  details jsonb := nullif(p_item->'order_details', 'null'::jsonb);
  answers jsonb := coalesce(nullif(p_item->'custom_field_values', 'null'::jsonb), '{}'::jsonb);
  invoice jsonb := nullif(p_item->'invoice', 'null'::jsonb);
  attribution jsonb := nullif(p_item->'attribution', 'null'::jsonb);
  grants jsonb := coalesce(nullif(p_item->'access', 'null'::jsonb), '[]'::jsonb);
  invalid jsonb := jsonb_build_object('outcome', 'invalid');
  line jsonb; entry jsonb; prod public.products; main public.products; sess public.product_sessions;
  lines jsonb := '[]'; ordered uuid[] := '{}'; planned jsonb := '[]'; sum bigint := 0; qty bigint; unit bigint;
  granted timestamptz; expires timestamptz; grant_row public.user_product_access;
  terms jsonb := '{}'; access_results jsonb := '[]'; tx public.payment_transactions;
BEGIN
  IF status IS NULL THEN RETURN invalid || '{"error_code":"invalid_status"}'; END IF;
  IF placed IS NULL THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
  IF total IS NULL OR total = 0 THEN RETURN invalid || '{"error_code":"invalid_total"}'; END IF;
  refunded := CASE status WHEN 'completed' THEN coalesce(refunded, 0) WHEN 'refunded' THEN coalesce(refunded, total) ELSE refunded END;
  IF (status = 'completed' AND refunded <> 0) OR (status = 'refunded' AND refunded <> total)
    OR (status = 'partially_refunded' AND (refunded IS NULL OR refunded = 0 OR refunded >= total)) THEN
    RETURN invalid || '{"error_code":"invalid_refund"}';
  END IF;
  IF jsonb_typeof(p_item->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_item->'lines') NOT BETWEEN 1 AND 100 THEN
    RETURN invalid || '{"error_code":"invalid_lines"}';
  END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(p_item->'lines') LOOP
    prod := public.import_product(line->>'product');
    IF prod.id IS NULL THEN RETURN invalid || '{"error_code":"product_not_found"}'; END IF;
    IF prod.product_type = 'subscription' THEN RETURN invalid || '{"error_code":"subscription_not_supported"}'; END IF;
    IF prod.id = ANY (ordered) THEN RETURN invalid || '{"error_code":"duplicate_product_line"}'; END IF;
    qty := coalesce(public.import_amount(line->'quantity'), 1);
    unit := public.import_amount(line->'unit_price');
    IF unit IS NULL OR qty NOT BETWEEN 1 AND 100 THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
    sess := NULL;
    IF nullif(line->'session', 'null'::jsonb) IS NOT NULL THEN
      IF line->>'session' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT s.* INTO sess FROM public.product_sessions s WHERE s.product_id = prod.id AND s.id = (line->>'session')::uuid;
      ELSE
        SELECT s.* INTO sess FROM public.product_sessions s WHERE s.product_id = prod.id AND s.starts_at = public.import_time(line->'session');
      END IF;
      -- Dates are the seller's product data: the import links to them and never creates one.
      IF sess.id IS NULL THEN RETURN invalid || '{"error_code":"session_not_found"}'; END IF;
    END IF;
    IF main.id IS NULL THEN main := prod; END IF;
    ordered := ordered || prod.id;
    sum := sum + unit * qty;
    lines := lines || jsonb_build_array(jsonb_build_object('product_id', prod.id,
      'name', coalesce(nullif(btrim(line->>'name'), ''), prod.name), 'quantity', qty, 'unit', unit,
      'session_id', sess.id, 'session_label', sess.title, 'session_starts_at', sess.starts_at));
  END LOOP;
  IF sum <> total THEN RETURN invalid || '{"error_code":"lines_total_mismatch"}'; END IF;

  IF jsonb_typeof(grants) <> 'array' OR jsonb_array_length(grants) > 100 THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(grants) LOOP
    prod := public.import_product(entry->>'product');
    IF prod.id IS NULL THEN RETURN invalid || '{"error_code":"product_not_found"}'; END IF;
    IF status = 'refunded' THEN RETURN invalid || '{"error_code":"access_on_refunded_order"}'; END IF;
    IF NOT (prod.id = ANY (ordered) OR EXISTS (SELECT 1 FROM public.bundle_items b
        WHERE b.bundle_product_id = ANY (ordered) AND b.component_product_id = prod.id)) THEN
      RETURN invalid || '{"error_code":"access_not_in_order"}';
    END IF;
    granted := coalesce(public.import_time(entry->'granted_at'), paid);
    expires := public.import_time(entry->'expires_at');
    IF expires < granted THEN RETURN invalid || '{"error_code":"invalid_access_dates"}'; END IF;
    planned := planned || jsonb_build_array(jsonb_build_object('ref', entry->>'product', 'product_id', prod.id,
      'granted', granted, 'expires', expires));
  END LOOP;

  -- Checkout module details and custom answers are validated by the application with the checkout's own schemas
  -- (lib/imports/order-details.ts); here only what the main product collects is kept.
  IF details IS NOT NULL AND (jsonb_typeof(details) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(details) k
      WHERE k NOT IN (SELECT m->>'id' FROM jsonb_array_elements(coalesce(main.checkout_profile->'modules', '[]'::jsonb)) m))) THEN
    RETURN invalid || '{"error_code":"unknown_order_detail"}';
  END IF;
  IF jsonb_typeof(answers) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(answers) a
      WHERE jsonb_typeof(a.value) <> 'string' OR a.key NOT IN (SELECT f->>'id' FROM jsonb_array_elements(main.custom_checkout_fields) f)) THEN
    RETURN invalid || '{"error_code":"unknown_custom_field"}';
  END IF;
  IF invoice IS NOT NULL THEN
    IF jsonb_typeof(invoice) <> 'object' THEN RETURN invalid || '{"error_code":"invalid_invoice"}'; END IF;
    IF invoice->>'provider' IS DISTINCT FROM 'fakturownia' THEN RETURN invalid || '{"error_code":"invoice_provider_unsupported"}'; END IF;
    IF coalesce(length(btrim(invoice->>'number')), 0) NOT BETWEEN 1 AND 100
      OR coalesce(length(btrim(invoice->>'provider_domain')), 0) NOT BETWEEN 1 AND 253
      OR coalesce(invoice->>'view_url', '') !~ '^https://[^[:space:]]+$' OR length(invoice->>'view_url') > 2000
      OR coalesce(invoice->>'status', 'issued') NOT IN ('issued', 'corrected') THEN
      RETURN invalid || '{"error_code":"invalid_invoice"}';
    END IF;
  END IF;
  IF attribution IS NOT NULL AND jsonb_typeof(attribution) <> 'object' THEN RETURN invalid || '{"error_code":"invalid_value"}'; END IF;

  -- Access first, so the order is stored with its terms in the shape record_order_access_term writes.
  FOR entry IN SELECT value FROM jsonb_array_elements(planned) LOOP
    grant_row := public.import_access_row(p_user, (entry->>'product_id')::uuid, (entry->>'granted')::timestamptz,
      (entry->>'expires')::timestamptz, false);
    IF grant_row.id IS NULL THEN
      access_results := access_results || jsonb_build_array(jsonb_build_object('product', entry->>'ref', 'outcome', 'conflict', 'error_code', 'access_exists'));
    ELSE
      terms := terms || jsonb_build_object(p_user::text || ':' || grant_row.product_id::text, public.access_order_term(
        grant_row.access_granted_at, grant_row.access_expires_at, grant_row.version, grant_row.access_expires_at, grant_row.id));
      access_results := access_results || jsonb_build_array(jsonb_build_object('product', entry->>'ref', 'outcome', 'created'));
    END IF;
  END LOOP;

  INSERT INTO public.payment_transactions(product_id, user_id, customer_email, amount, currency, status, payment_provider,
    pricing_snapshot_version, paid_at, created_at, fulfillment_pending, refunded_amount, refunded_at,
    source_system, source_ref, source_gateway, provider_payment_ref, import_batch_id, order_details, custom_field_values, access_terms, metadata)
  VALUES (main.id, p_user, btrim(p_item->>'email'), total, upper(p_item->>'currency'), status, 'import',
    1, paid, placed, false, refunded, CASE WHEN refunded > 0 THEN coalesce(public.import_time(p_item->'refunded_at'), paid) END,
    p_batch.source_system, p_item->>'ref', nullif(btrim(p_item->>'gateway'), ''), nullif(btrim(p_item->>'provider_payment_ref'), ''),
    p_batch.id, details, answers, terms,
    -- The buyer's language, as a checkout saves it, so webhooks of this order speak it (else the shop default).
    coalesce((SELECT jsonb_build_object('locale', u.raw_user_meta_data->>'locale') FROM auth.users u
      WHERE u.id = p_user AND u.raw_user_meta_data->>'locale' IN ('pl', 'en')), '{}'::jsonb))
  RETURNING * INTO tx;

  INSERT INTO public.payment_line_items(transaction_id, product_id, item_type, quantity, unit_price, total_price, discounted_total,
    currency, product_name, session_id, session_label, session_starts_at)
  SELECT tx.id, (l.value->>'product_id')::uuid,
    CASE WHEN l.ordinality = 1 THEN 'main_product' ELSE 'order_bump' END::public.line_item_type,
    (l.value->>'quantity')::integer, round((l.value->>'unit')::numeric / public.currency_minor_factor(tx.currency), 2),
    round((l.value->>'unit')::numeric * (l.value->>'quantity')::integer / public.currency_minor_factor(tx.currency), 2),
    round((l.value->>'unit')::numeric * (l.value->>'quantity')::integer / public.currency_minor_factor(tx.currency), 2),
    tx.currency, l.value->>'name', (l.value->>'session_id')::uuid, l.value->>'session_label', (l.value->>'session_starts_at')::timestamptz
  FROM jsonb_array_elements(lines) WITH ORDINALITY AS l(value, ordinality)
  ORDER BY l.ordinality;

  -- An invoice the previous shop issued: kept as issued and paid, so nothing in Sellf issues, retries or syncs it.
  IF invoice IS NOT NULL THEN
    INSERT INTO public.invoices(transaction_id, provider, status, external_key, provider_domain, provider_invoice_id, number, view_url, payment_synced)
    VALUES (tx.id, 'fakturownia', coalesce(invoice->>'status', 'issued'), 'import:' || p_batch.source_system || ':' || tx.source_ref,
      btrim(invoice->>'provider_domain'), nullif(btrim(invoice->>'provider_invoice_id'), ''), btrim(invoice->>'number'), invoice->>'view_url', true);
  END IF;
  -- The source the previous shop saw, written explicitly (the automatic snapshot skips orders paid outside Sellf).
  IF attribution IS NOT NULL THEN
    PERFORM public.insert_purchase_attribution(tx.id, main.id, p_user, 'payment', attribution, NULL, placed);
  END IF;
  RETURN jsonb_build_object('outcome', 'created', 'target_id', tx.id, 'order_number', tx.order_number, 'access', access_results);
END $_$;


-- The API validates checkout module values and custom answers with the checkout's schemas before the database
-- (lib/imports/api.ts). An item it refuses still belongs in the batch report: p_rejections names its error code
-- (one entry per item, null = not refused), and the item is recorded invalid without being stored.
DROP FUNCTION public.import_history_items(uuid, jsonb, boolean);
DROP FUNCTION public.import_history_item(public.import_batches, jsonb);
CREATE FUNCTION public.import_history_item(p_batch public.import_batches, p_item jsonb, p_rejected text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  item_kind text := p_item->>'kind';
  item_ref text := p_item->>'ref';
  hash text := encode(extensions.digest(p_item::text, 'sha256'), 'hex');
  prior public.import_items;
  buyer uuid;
  res jsonb;
BEGIN
  IF jsonb_typeof(p_item) IS DISTINCT FROM 'object' OR item_kind IS NULL OR item_kind NOT IN ('customer', 'order', 'access') THEN
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref, 'outcome', 'invalid', 'error_code', 'invalid_kind');
  END IF;
  IF item_ref IS NULL OR length(item_ref) NOT BETWEEN 1 AND 64 THEN
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref, 'outcome', 'invalid', 'error_code', 'invalid_ref');
  END IF;
  IF p_rejected IS NOT NULL THEN
    -- Refused by the API before the database (e.g. checkout module values that fail the checkout's own schema):
    -- reported like any invalid item, never stored.
    res := jsonb_build_object('outcome', 'invalid', 'error_code', CASE WHEN p_rejected ~ '^[a-z][a-z0-9_]{0,63}$' THEN p_rejected ELSE 'invalid_value' END);
    INSERT INTO public.import_items(batch_id, source_system, kind, source_ref, outcome, content_hash, error_code)
    VALUES (p_batch.id, p_batch.source_system, item_kind, item_ref, 'invalid', hash, res->>'error_code');
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref) || res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('import:' || p_batch.source_system || ':' || item_kind || ':' || item_ref, 0));
  SELECT i.* INTO prior FROM public.import_items i
  WHERE i.source_system = p_batch.source_system AND i.kind = item_kind AND i.source_ref = item_ref AND i.outcome = 'created';
  IF prior.id IS NOT NULL THEN
    res := jsonb_build_object('outcome', CASE WHEN prior.content_hash = hash THEN 'unchanged' ELSE 'conflict' END,
      'target_id', prior.target_id)
      || CASE WHEN prior.content_hash = hash THEN '{}'::jsonb ELSE '{"error_code":"content_differs"}'::jsonb END
      || CASE WHEN item_kind = 'order' THEN jsonb_build_object('order_number',
        (SELECT t.order_number FROM public.payment_transactions t WHERE t.id = prior.target_id)) ELSE '{}'::jsonb END;
  ELSIF item_kind = 'order' AND EXISTS (SELECT 1 FROM public.payment_transactions t
      WHERE t.source_system = p_batch.source_system AND t.source_ref = item_ref) THEN
    res := '{"outcome":"conflict","error_code":"order_exists"}';
  ELSE
    SELECT u.id INTO buyer FROM auth.users u WHERE lower(u.email) = lower(btrim(p_item->>'email')) ORDER BY u.created_at LIMIT 1;
    IF buyer IS NULL THEN
      res := '{"outcome":"invalid","error_code":"customer_missing"}';
    ELSE
      BEGIN
        res := CASE item_kind WHEN 'customer' THEN public.import_history_customer(p_batch, p_item, buyer)
          WHEN 'order' THEN public.import_history_order(p_batch, p_item, buyer)
          ELSE public.import_history_access(p_item, buyer) END;
      EXCEPTION WHEN data_exception OR check_violation OR not_null_violation THEN
        res := '{"outcome":"invalid","error_code":"invalid_value"}';
      END;
    END IF;
  END IF;
  INSERT INTO public.import_items(batch_id, source_system, kind, source_ref, outcome, target_id, target_version, content_hash, error_code)
  VALUES (p_batch.id, p_batch.source_system, item_kind, item_ref, res->>'outcome', (res->>'target_id')::uuid,
    (res->>'target_version')::integer, hash, res->>'error_code');
  RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref) || (res - 'target_version');
END $$;


CREATE FUNCTION public.import_history_items(p_batch uuid, p_items jsonb, p_dry_run boolean DEFAULT false,
    p_rejections jsonb DEFAULT NULL) RETURNS jsonb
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
    VALUES ('import_batches', 'UPDATE', batch.created_by, batch.created_by,
      jsonb_build_object('action', 'import_batch_items', 'batch_id', batch.id, 'counts', counts));
  END IF;
  RETURN jsonb_build_object('batch_id', batch.id, 'dry_run', p_dry_run, 'results', results, 'counts', counts);
END $$;

REVOKE EXECUTE ON FUNCTION public.import_history_item(public.import_batches, jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_history_items(uuid, jsonb, boolean, jsonb) TO service_role;

-- ===== W421: import complete/revert =====
-- A history import batch ends with one call: complete (status completed, its summary, one import.completed event)
-- or revert (everything the batch wrote removed in one transaction, refused while anything was built on it).

-- The item trail keeps refused items even without a usable kind or ref (stored as NULL; only invalid items).
-- target_state is the state of a created order as imported (status, refunded_amount, and the ids of the access rows
-- it created): reverting refuses an order that changed since and removes exactly those access rows.
ALTER TABLE public.import_items
  ALTER COLUMN kind DROP NOT NULL,
  ALTER COLUMN source_ref DROP NOT NULL,
  ADD COLUMN target_state jsonb,
  ADD CONSTRAINT import_items_identified_chk CHECK (outcome = 'invalid' OR (kind IS NOT NULL AND source_ref IS NOT NULL));

ALTER TABLE public.business_events
  DROP CONSTRAINT business_events_event_type_check,
  ADD CONSTRAINT business_events_event_type_check CHECK (event_type = ANY (ARRAY['access.granted', 'access.updated', 'access.revoked',
    'access.expired', 'order.abandoned', 'seats.held', 'seats.confirmed', 'seats.released', 'license.revoked', 'license.restored',
    'invoicing.issued', 'invoicing.failed', 'invoicing.corrected', 'commission.accrued', 'commission.reversed', 'payout.reserved',
    'payout.paid', 'payout.cancelled', 'refund.requested', 'refund.request_approved', 'refund.request_rejected',
    'refund.request_cancelled', 'product.published', 'product.unpublished', 'product.price_changed', 'product.sold_out',
    'license.issued', 'license.expired', 'order.participants_updated', 'subscription.renewal_upcoming', 'license.updated',
    'product.created', 'product.updated', 'product.deleted', 'refund.issued', 'import.completed']));

-- As in W417, and: an item without a usable kind or ref is recorded in the trail too (kind/ref NULL); an item the API
-- refused that was imported before answers with that earlier result (unchanged), like any repeat; a created order
-- records its imported state and the access rows it created (target_state).
CREATE OR REPLACE FUNCTION public.import_history_item(p_batch public.import_batches, p_item jsonb, p_rejected text DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  item_kind text := CASE WHEN jsonb_typeof(p_item) = 'object' THEN p_item->>'kind' END;
  item_ref text := CASE WHEN jsonb_typeof(p_item) = 'object' THEN p_item->>'ref' END;
  hash text := encode(extensions.digest(p_item::text, 'sha256'), 'hex');
  refusal text := CASE WHEN p_rejected IS NULL THEN NULL WHEN p_rejected ~ '^[a-z][a-z0-9_]{0,63}$' THEN p_rejected ELSE 'invalid_value' END;
  prior public.import_items;
  buyer uuid;
  res jsonb;
  state jsonb;
BEGIN
  IF item_kind IS NULL OR item_kind NOT IN ('customer', 'order', 'access') OR item_ref IS NULL OR length(item_ref) NOT BETWEEN 1 AND 64 THEN
    res := jsonb_build_object('outcome', 'invalid', 'error_code', coalesce(refusal,
      CASE WHEN item_kind IS NULL OR item_kind NOT IN ('customer', 'order', 'access') THEN 'invalid_kind' ELSE 'invalid_ref' END));
    INSERT INTO public.import_items(batch_id, source_system, kind, source_ref, outcome, content_hash, error_code)
    VALUES (p_batch.id, p_batch.source_system, CASE WHEN item_kind IN ('customer', 'order', 'access') THEN item_kind END,
      CASE WHEN length(item_ref) BETWEEN 1 AND 64 THEN item_ref END, 'invalid', hash, res->>'error_code');
    RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref) || res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('import:' || p_batch.source_system || ':' || item_kind || ':' || item_ref, 0));
  SELECT i.* INTO prior FROM public.import_items i
  WHERE i.source_system = p_batch.source_system AND i.kind = item_kind AND i.source_ref = item_ref AND i.outcome = 'created';
  IF prior.id IS NOT NULL THEN
    -- A refused item cannot be compared with what was stored (the API changes its shape), so it repeats the earlier result.
    res := jsonb_build_object('outcome', CASE WHEN prior.content_hash = hash OR refusal IS NOT NULL THEN 'unchanged' ELSE 'conflict' END,
      'target_id', prior.target_id)
      || CASE WHEN prior.content_hash = hash OR refusal IS NOT NULL THEN '{}'::jsonb ELSE '{"error_code":"content_differs"}'::jsonb END
      || CASE WHEN item_kind = 'order' THEN jsonb_build_object('order_number',
        (SELECT t.order_number FROM public.payment_transactions t WHERE t.id = prior.target_id)) ELSE '{}'::jsonb END;
  ELSIF refusal IS NOT NULL THEN
    -- Refused by the API before the database (e.g. checkout module values that fail the checkout's own schema):
    -- reported like any invalid item, never stored.
    res := jsonb_build_object('outcome', 'invalid', 'error_code', refusal);
  ELSIF item_kind = 'order' AND EXISTS (SELECT 1 FROM public.payment_transactions t
      WHERE t.source_system = p_batch.source_system AND t.source_ref = item_ref) THEN
    res := '{"outcome":"conflict","error_code":"order_exists"}';
  ELSE
    SELECT u.id INTO buyer FROM auth.users u WHERE lower(u.email) = lower(btrim(p_item->>'email')) ORDER BY u.created_at LIMIT 1;
    IF buyer IS NULL THEN
      res := '{"outcome":"invalid","error_code":"customer_missing"}';
    ELSE
      BEGIN
        res := CASE item_kind WHEN 'customer' THEN public.import_history_customer(p_batch, p_item, buyer)
          WHEN 'order' THEN public.import_history_order(p_batch, p_item, buyer)
          ELSE public.import_history_access(p_item, buyer) END;
      EXCEPTION WHEN data_exception OR check_violation OR not_null_violation THEN
        res := '{"outcome":"invalid","error_code":"invalid_value"}';
      END;
      IF item_kind = 'order' AND res->>'outcome' = 'created' THEN
        SELECT jsonb_build_object('status', t.status, 'refunded_amount', t.refunded_amount, 'access',
            coalesce((SELECT jsonb_agg(a.id ORDER BY a.id) FROM jsonb_each(t.access_terms) AS term
              JOIN public.user_product_access a ON a.user_id::text = split_part(term.key, ':', 1) AND a.product_id::text = split_part(term.key, ':', 2)), '[]'::jsonb))
        INTO state FROM public.payment_transactions t WHERE t.id = (res->>'target_id')::uuid;
      END IF;
    END IF;
  END IF;
  INSERT INTO public.import_items(batch_id, source_system, kind, source_ref, outcome, target_id, target_version, target_state, content_hash, error_code)
  VALUES (p_batch.id, p_batch.source_system, item_kind, item_ref, res->>'outcome', (res->>'target_id')::uuid,
    (res->>'target_version')::integer, state, hash, res->>'error_code');
  RETURN jsonb_build_object('kind', item_kind, 'ref', item_ref) || (res - 'target_version');
END $$;

-- What a batch holds, each item once: an item sent again in the same batch counts with its best result (created, else
-- the latest). Items without a usable kind count apart (unidentified).
CREATE OR REPLACE FUNCTION public.import_batch_report(p_batch uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  counts jsonb;
  unidentified bigint;
  totals jsonb;
  placed record;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  WITH items AS (
    (SELECT DISTINCT ON (i.kind, i.source_ref) i.kind, i.outcome FROM public.import_items i
      WHERE i.batch_id = p_batch AND i.kind IS NOT NULL AND i.source_ref IS NOT NULL
      ORDER BY i.kind, i.source_ref, (i.outcome = 'created') DESC, i.id DESC)
    UNION ALL
    SELECT i.kind, i.outcome FROM public.import_items i WHERE i.batch_id = p_batch AND i.kind IS NOT NULL AND i.source_ref IS NULL
  )
  SELECT jsonb_object_agg(c.kind, c.outcomes) INTO counts
  FROM (SELECT k.kind, jsonb_build_object(
      'created', count(i.kind) FILTER (WHERE i.outcome = 'created'), 'unchanged', count(i.kind) FILTER (WHERE i.outcome = 'unchanged'),
      'conflict', count(i.kind) FILTER (WHERE i.outcome = 'conflict'), 'invalid', count(i.kind) FILTER (WHERE i.outcome = 'invalid')) AS outcomes
    FROM (VALUES ('customer'), ('order'), ('access')) AS k(kind)
    LEFT JOIN items i ON i.kind = k.kind
    GROUP BY k.kind) c;
  SELECT count(*) INTO unidentified FROM public.import_items i WHERE i.batch_id = p_batch AND i.kind IS NULL;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', t.currency, 'orders', t.orders, 'amount', t.amount, 'refunded', t.refunded)
      ORDER BY t.currency), '[]'::jsonb)
  INTO totals
  FROM (SELECT p.currency, count(*) AS orders, sum(p.amount) AS amount, sum(p.refunded_amount) AS refunded
    FROM public.payment_transactions p WHERE p.import_batch_id = p_batch GROUP BY p.currency) t;
  SELECT min(p.created_at) AS placed_from, max(p.created_at) AS placed_to INTO placed
  FROM public.payment_transactions p WHERE p.import_batch_id = p_batch;
  RETURN jsonb_build_object('counts', counts, 'unidentified', unidentified, 'totals', totals,
    'placed_from', placed.placed_from, 'placed_to', placed.placed_to);
END $$;

-- The access rows a batch created, by row id: access items, and the access its orders created (target_state.access),
-- each with the version it had when imported (the order's access_terms). A row another batch or a purchase wrote
-- later for the same buyer and product is never one of them.
CREATE FUNCTION public.import_batch_access(p_batch uuid)
    RETURNS TABLE(id uuid, user_id uuid, product_id uuid, version integer, grant_source text, imported_version integer)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT a.id, a.user_id, a.product_id, a.version, a.grant_source, i.target_version
  FROM public.import_items i JOIN public.user_product_access a ON a.id = i.target_id
  WHERE i.batch_id = p_batch AND i.kind = 'access' AND i.outcome = 'created'
  UNION ALL
  SELECT a.id, a.user_id, a.product_id, a.version, a.grant_source,
    (t.access_terms->(a.user_id::text || ':' || a.product_id::text)->>'grantVersion')::integer
  FROM public.import_items i
  CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(i.target_state->'access', '[]'::jsonb)) AS grant_id
  JOIN public.user_product_access a ON a.id = grant_id::uuid
  JOIN public.payment_transactions t ON t.id = i.target_id
  WHERE i.batch_id = p_batch AND i.kind = 'order' AND i.outcome = 'created'
$$;

-- What was built on a batch since it was imported; reverting refuses while the list is not empty. Each blocker names
-- its kind and row (order number and source number of an order, e-mail of an account).
CREATE FUNCTION public.import_revert_blockers(p_batch uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  result jsonb;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  WITH orders AS (
    SELECT t.* FROM public.payment_transactions t WHERE t.import_batch_id = p_batch
  ), access AS (
    SELECT * FROM public.import_batch_access(p_batch)
  ), found AS (
    SELECT 1 AS rank, 'order_changed' AS kind, o.id, o.order_number, o.source_ref, NULL::text AS email
    FROM orders o JOIN public.import_items i ON i.batch_id = p_batch AND i.kind = 'order' AND i.outcome = 'created' AND i.target_id = o.id
    WHERE (i.target_state - 'access') IS DISTINCT FROM jsonb_build_object('status', o.status, 'refunded_amount', o.refunded_amount)
    UNION ALL
    SELECT 2, 'order_refunded', o.id, o.order_number, o.source_ref, NULL FROM orders o
    WHERE EXISTS (SELECT 1 FROM public.transfer_refunds r WHERE r.transaction_id = o.id)
    UNION ALL
    SELECT 3, 'order_refund_requested', o.id, o.order_number, o.source_ref, NULL FROM orders o
    WHERE EXISTS (SELECT 1 FROM public.refund_requests r WHERE r.transaction_id = o.id)
    UNION ALL
    -- The invoice an order brought from the previous shop belongs to the batch; any other was issued in Sellf.
    SELECT 4, 'order_invoiced', o.id, o.order_number, o.source_ref, NULL FROM orders o
    WHERE EXISTS (SELECT 1 FROM public.invoices v WHERE v.transaction_id = o.id
      AND v.external_key IS DISTINCT FROM 'import:' || o.source_system || ':' || o.source_ref)
    UNION ALL
    SELECT 5, 'order_disputed', o.id, o.order_number, o.source_ref, NULL FROM orders o
    WHERE EXISTS (SELECT 1 FROM public.payment_disputes d WHERE d.transaction_id = o.id)
    UNION ALL
    SELECT 6, 'license_issued', l.id, NULL, NULL, l.email FROM public.issued_licenses l
    WHERE l.order_id IN (SELECT unnest(public.license_order_references(o)) FROM orders o)
      OR l.access_grant_id IN (SELECT a.id FROM access a)
    UNION ALL
    SELECT 7, 'access_changed', a.id, NULL, NULL, NULL FROM access a
    WHERE a.version IS DISTINCT FROM a.imported_version OR a.grant_source IS DISTINCT FROM 'import'
    UNION ALL
    SELECT 8, 'account_signed_in', u.id, NULL, NULL, u.email FROM auth.users u
    WHERE u.raw_app_meta_data->'sellf_import'->>'batch' = p_batch::text AND u.last_sign_in_at IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', f.kind, 'id', f.id, 'order_number', f.order_number,
      'source_ref', f.source_ref, 'email', f.email)) ORDER BY f.rank, f.order_number, f.id), '[]'::jsonb)
  INTO result FROM found f;
  RETURN result;
END $$;

-- Why an account must be kept rather than deleted with a reverted import: it signed in, or it holds anything a
-- deletion would remove or orphan (orders, access, admin rights, a claimed guest purchase such as one claimed when
-- the import created it, refund requests, subscriptions and their checkout answers, a Stripe customer, licenses,
-- coupon redemptions, a partner membership). NULL = nothing, it can go. Checked again right before deleting.
CREATE FUNCTION public.import_account_retention(p_user uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  RETURN CASE
    WHEN EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user AND u.last_sign_in_at IS NOT NULL) THEN 'signed_in'
    WHEN EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.admin_users a WHERE a.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.refund_requests r WHERE r.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.subscription_checkout_fields f WHERE f.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.stripe_customers c WHERE c.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.issued_licenses l WHERE l.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.coupon_redemptions r WHERE r.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.affiliate_memberships m WHERE m.user_id = p_user)
      THEN 'has_data_outside_import'
  END;
END $$;

-- The accounts a batch created (app_metadata.sellf_import.batch, also for items the API refused), each to delete or
-- keep (import_account_retention). The application deletes them (auth.admin.deleteUser).
CREATE FUNCTION public.import_batch_accounts(p_batch uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', u.id, 'email', u.email,
      'action', CASE WHEN c.reason IS NULL THEN 'delete' ELSE 'retain' END, 'reason', c.reason)) ORDER BY u.id), '[]'::jsonb)
  FROM auth.users u
  CROSS JOIN LATERAL (SELECT public.import_account_retention(u.id) AS reason) c
  WHERE u.raw_app_meta_data->'sellf_import'->>'batch' = p_batch::text
$$;

-- Closes an open batch with its summary and records one import.completed (deduplicated per batch). A completed batch
-- answers as it is (completed_now false); a reverted one is refused.
CREATE FUNCTION public.complete_import_batch(p_batch uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  batch public.import_batches;
  report jsonb;
  saved_context text := current_setting('sellf.event_context', true);
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT b.* INTO batch FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF batch.id IS NULL THEN RAISE EXCEPTION 'batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF batch.status = 'reverted' THEN RAISE EXCEPTION 'batch_reverted' USING ERRCODE = '55000'; END IF;
  IF batch.status = 'completed' THEN
    RETURN to_jsonb(batch) || '{"completed_now":false}'::jsonb;
  END IF;
  report := public.import_batch_report(p_batch);
  UPDATE public.import_batches SET status = 'completed', completed_at = now(), summary = report
  WHERE id = p_batch RETURNING * INTO batch;
  PERFORM set_config('sellf.event_context', jsonb_build_object('actor', jsonb_build_object('type', 'user', 'id', p_actor))::text, true);
  PERFORM public.record_business_event('import.completed', NULL, jsonb_build_object('amountUnit', 'minor',
    'import', jsonb_build_object('id', batch.id, 'sourceSystem', batch.source_system, 'label', batch.label, 'status', batch.status,
      'createdAt', batch.created_at, 'completedAt', batch.completed_at, 'counts', report->'counts', 'unidentified', report->'unidentified',
      'totals', report->'totals', 'placedFrom', report->'placed_from', 'placedTo', report->'placed_to')),
    'import.completed:' || batch.id);
  PERFORM set_config('sellf.event_context', coalesce(saved_context, ''), true);
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('import_batches', 'UPDATE', p_actor, p_actor,
    jsonb_build_object('action', 'import_batch_complete', 'batch_id', batch.id, 'counts', report->'counts'));
  RETURN to_jsonb(batch) || '{"completed_now":true}'::jsonb;
END $$;

-- Removes everything a batch wrote, in one transaction, or refuses with the blockers. Locks the batch, then its
-- orders, then its access rows. Access is removed while sellf.import_batch is set, so no access.revoked is sent; an
-- import.completed sent earlier stays sent. A reverted batch answers again with its accounts (the application
-- retries deleting them).
CREATE FUNCTION public.revert_import_batch(p_batch uuid, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  batch public.import_batches;
  found jsonb;
  report jsonb;
  orders uuid[];
  access uuid[];
  removed jsonb;
  invoices_removed bigint;
  items_removed bigint;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT b.* INTO batch FROM public.import_batches b WHERE b.id = p_batch FOR UPDATE;
  IF batch.id IS NULL THEN RAISE EXCEPTION 'batch_not_found' USING ERRCODE = 'P0002'; END IF;
  IF batch.status = 'reverted' THEN
    RETURN jsonb_build_object('batch', to_jsonb(batch), 'reverted', true, 'already_reverted', true, 'blockers', '[]'::jsonb,
      'accounts', public.import_batch_accounts(p_batch));
  END IF;
  SELECT coalesce(array_agg(t.id ORDER BY t.id), '{}') INTO orders
  FROM (SELECT t.id FROM public.payment_transactions t WHERE t.import_batch_id = p_batch ORDER BY t.id FOR UPDATE) t;
  SELECT coalesce(array_agg(a.id ORDER BY a.id), '{}') INTO access
  FROM (SELECT a.id FROM public.user_product_access a WHERE a.id IN (SELECT x.id FROM public.import_batch_access(p_batch) x)
    ORDER BY a.id FOR UPDATE) a;
  found := public.import_revert_blockers(p_batch);
  IF jsonb_array_length(found) > 0 THEN
    RETURN jsonb_build_object('batch', to_jsonb(batch), 'reverted', false, 'already_reverted', false, 'blockers', found);
  END IF;
  report := public.import_batch_report(p_batch);

  PERFORM set_config('sellf.import_batch', p_batch::text, true);
  DELETE FROM public.user_product_access a WHERE a.id = ANY (access);
  -- Invoices block deleting their order (RESTRICT); attribution and the other order rows go with it (CASCADE).
  DELETE FROM public.invoices v WHERE v.transaction_id = ANY (orders);
  GET DIAGNOSTICS invoices_removed = ROW_COUNT;
  DELETE FROM public.payment_line_items l WHERE l.transaction_id = ANY (orders);
  DELETE FROM public.payment_transactions t WHERE t.id = ANY (orders);
  DELETE FROM public.import_items i WHERE i.batch_id = p_batch;
  GET DIAGNOSTICS items_removed = ROW_COUNT;
  PERFORM set_config('sellf.import_batch', '', true);

  removed := jsonb_build_object('orders', cardinality(orders), 'access', cardinality(access), 'invoices', invoices_removed, 'items', items_removed);
  UPDATE public.import_batches SET status = 'reverted', reverted_at = now(),
    summary = summary || jsonb_build_object('reverted', report || jsonb_build_object('removed', removed))
  WHERE id = p_batch RETURNING * INTO batch;
  INSERT INTO public.audit_log(table_name, operation, performed_by, user_id, new_values)
  VALUES ('import_batches', 'UPDATE', p_actor, p_actor,
    jsonb_build_object('action', 'import_batch_revert', 'batch_id', batch.id, 'removed', removed));
  RETURN jsonb_build_object('batch', to_jsonb(batch), 'reverted', true, 'already_reverted', false, 'blockers', '[]'::jsonb,
    'removed', removed, 'accounts', public.import_batch_accounts(p_batch));
END $$;

REVOKE EXECUTE ON FUNCTION public.import_batch_access(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_batch_accounts(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.import_account_retention(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_account_retention(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.import_revert_blockers(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_revert_blockers(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.complete_import_batch(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_import_batch(uuid, uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.revert_import_batch(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revert_import_batch(uuid, uuid) TO service_role;

-- ===== W422: payments/access fixes =====

-- Disputes of several orders of one product: a win gives back the periods of every order that still
-- stands, in any order of the outcomes. A dispute's saved access keeps the term the access had before
-- any of these disputes (undisputedExpiresAt); the term it restores is that less the periods of the
-- orders other open disputes still hold, never less than its own order's term.
CREATE OR REPLACE FUNCTION public.order_access_period(p_transaction_id uuid, p_user_id uuid, p_product_id uuid) RETURNS interval
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN t.access_terms ? (p_user_id::text || ':' || p_product_id::text)
    THEN (t.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'expiresAt')::timestamptz
      - (t.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantedAt')::timestamptz
    ELSE make_interval(days => nullif(coalesce(l.access_duration_override, p.auto_grant_duration_days), 0)) END
  FROM public.payment_transactions t JOIN public.products p ON p.id = p_product_id
  LEFT JOIN LATERAL (SELECT li.access_duration_override FROM public.payment_line_items li
    WHERE li.transaction_id = t.id AND li.product_id = p_product_id AND li.item_type = 'order_bump' LIMIT 1) l ON true
  WHERE t.id = p_transaction_id;
$$;
REVOKE EXECUTE ON FUNCTION public.order_access_period(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- p_standing: a dispute that has just been won and no longer takes its order's period away.
CREATE OR REPLACE FUNCTION public.disputed_access_restore_expiry(p_dispute_id text, p_standing text, p_access_id uuid,
  p_user_id uuid, p_product_id uuid, p_undisputed timestamptz) RETURNS timestamptz
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  WITH own AS (
    SELECT d.transaction_id, public.order_access_expiry(d.transaction_id, p_user_id, p_product_id) AS ends
    FROM public.payment_disputes d WHERE d.stripe_dispute_id = p_dispute_id
  ), others AS (
    SELECT DISTINCT o.transaction_id, public.order_access_period(o.transaction_id, p_user_id, p_product_id) AS period
    FROM public.payment_disputes o, own
    WHERE NOT o.closed AND o.status <> 'won' AND o.stripe_dispute_id <> p_dispute_id
      AND o.stripe_dispute_id IS DISTINCT FROM p_standing AND o.transaction_id <> own.transaction_id
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(o.account_access) i WHERE i->>'id' = p_access_id::text)
  )
  SELECT CASE WHEN p_undisputed IS NULL OR EXISTS (SELECT 1 FROM others WHERE period IS NULL)
    THEN least(p_undisputed, own.ends)
    ELSE greatest(p_undisputed - coalesce((SELECT sum(period) FROM others), interval '0'), least(p_undisputed, own.ends)) END
  FROM own;
$$;
REVOKE EXECUTE ON FUNCTION public.disputed_access_restore_expiry(text, text, uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

DROP FUNCTION public.record_disputed_access_state(uuid, text[]);
CREATE OR REPLACE FUNCTION public.record_disputed_access_state(p_access_id uuid, p_disputes text[], p_standing text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE a public.user_product_access;
BEGIN
  IF coalesce(cardinality(p_disputes), 0) = 0 THEN RETURN; END IF;
  SELECT * INTO a FROM public.user_product_access WHERE id = p_access_id;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.payment_disputes d SET account_access = (
    SELECT jsonb_agg(CASE WHEN x.item->>'id' = a.id::text THEN
      x.item || jsonb_build_object('undisputedExpiresAt', coalesce(x.item->'undisputedExpiresAt', x.item->'access_expires_at'),
        'access_expires_at', public.disputed_access_restore_expiry(d.stripe_dispute_id, p_standing, a.id, a.user_id, a.product_id,
          coalesce(x.item->>'undisputedExpiresAt', x.item->>'access_expires_at')::timestamptz),
        'retainedVersion', a.version, 'retainedExpiresAt', a.access_expires_at, 'retainedDuration', a.access_duration_days)
      ELSE x.item END ORDER BY x.ord)
    FROM jsonb_array_elements(d.account_access) WITH ORDINALITY x(item, ord))
  WHERE d.stripe_dispute_id = ANY(p_disputes);
END $$;
REVOKE EXECUTE ON FUNCTION public.record_disputed_access_state(uuid, text[], text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.apply_payment_dispute_before_guest_claim(p_transaction_id uuid, p_dispute_id text, p_status text, p_closed boolean, p_reason text, p_amount integer, p_currency text, p_created timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  t public.payment_transactions;
  d public.payment_disputes;
  original jsonb; item jsonb; result jsonb; product_ids uuid[]; buyer_ids uuid[];
  stamp timestamptz := now();
  restored_access jsonb := '[]'; term record; restored_until timestamptz; retained_until timestamptz;
  kept record; access_suspended boolean; holders text[]; undisputed text;
  restored boolean := false; changed integer; entitled boolean; can_restore boolean;
  next_status text; stripe_subscription text;
  license record; restored_license public.issued_licenses; restored_licenses jsonb:='[]'; can_restore_license boolean;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_dispute_id IS NULL OR length(p_dispute_id)>255 OR p_status NOT IN
    ('needs_response','under_review','won','lost','warning_needs_response','warning_under_review','warning_closed')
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
    IF entitled AND p_status<>'won' THEN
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
      FOR original IN SELECT to_jsonb(a) FROM public.user_product_access a
        WHERE a.user_id=ANY(buyer_ids) AND a.product_id=ANY(product_ids)
        AND (a.access_expires_at IS NULL OR a.access_expires_at>stamp)
        AND (a.subscription_id IS NULL OR a.subscription_id=t.subscription_id)
        AND (a.transfer_transaction_id IS NULL OR a.transfer_transaction_id=t.id) FOR UPDATE
      LOOP
        holders := public.disputes_holding_access((original->>'id')::uuid, p_dispute_id);
        IF cardinality(holders)>0 THEN
          -- Another open dispute already holds this access: this order's period is what the access had
          -- before any of them, less the periods of the orders still disputed.
          SELECT max(coalesce(i->>'undisputedExpiresAt',i->>'access_expires_at')) INTO undisputed
            FROM public.payment_disputes o, jsonb_array_elements(o.account_access) i
            WHERE o.stripe_dispute_id=ANY(holders) AND i->>'id'=original->>'id';
          original := original||jsonb_build_object('undisputedExpiresAt',undisputed,'access_expires_at',
            public.disputed_access_restore_expiry(p_dispute_id,NULL,(original->>'id')::uuid,(original->>'user_id')::uuid,
              (original->>'product_id')::uuid,undisputed::timestamptz));
        END IF;
        SELECT * INTO kept FROM public.access_sources_besides_order(t.id,(original->>'user_id')::uuid,(original->>'product_id')::uuid);
        IF kept.remaining>0 THEN
          -- Another source keeps the product: the access keeps its term, recorded as retained so that a later
          -- refund of that source suspends it and a won dispute gives back what this payment added.
          retained_until := least((SELECT a.access_expires_at FROM public.user_product_access a WHERE a.id=(original->>'id')::uuid), CASE WHEN kept.permanent THEN NULL ELSE kept.expires END);
          UPDATE public.user_product_access SET access_expires_at=retained_until,expiry_notified_at=NULL,version=version+1
            WHERE id=(original->>'id')::uuid AND access_expires_at IS DISTINCT FROM retained_until;
          original := original||jsonb_build_object('retainedVersion',(SELECT a.version FROM public.user_product_access a WHERE a.id=(original->>'id')::uuid),
            'retainedExpiresAt',retained_until,'retainedDuration',original->'access_duration_days');
        ELSE
          UPDATE public.user_product_access SET access_expires_at=stamp,expiry_notified_at=stamp WHERE id=(original->>'id')::uuid;
        END IF;
        d.account_access := d.account_access||jsonb_build_array(original);
        UPDATE public.payment_disputes SET account_access=d.account_access WHERE stripe_dispute_id=p_dispute_id;
        PERFORM public.record_disputed_access_state((original->>'id')::uuid, holders, NULL);
      END LOOP;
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
  IF p_status='won' THEN
    next_status := CASE WHEN t.status IN ('refunded','cancelled') THEN t.status
      WHEN coalesce(t.refunded_amount,0)>=t.amount THEN 'refunded'
      WHEN coalesce(t.refunded_amount,0)>0 THEN 'partially_refunded'
      ELSE d.previous_payment_status END;
    can_restore := next_status IN ('completed','partially_refunded') AND NOT EXISTS(
      SELECT 1 FROM public.payment_disputes other WHERE other.transaction_id=t.id AND other.stripe_dispute_id<>p_dispute_id AND other.status<>'won');
    can_restore_license:=can_restore;
    IF can_restore_license THEN
      PERFORM l.id FROM public.issued_licenses l WHERE l.order_id=ANY(public.license_order_references(t)) ORDER BY l.id FOR UPDATE;
      FOR license IN SELECT l.id FROM public.issued_licenses l WHERE l.id=ANY(d.revoked_license_ids)
        AND l.revoked_by_dispute_id=p_dispute_id AND l.revoked_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM public.issued_licenses other WHERE other.original_seller_id=l.original_seller_id
          AND other.order_id=l.order_id AND other.revoked_at IS NOT NULL AND other.revoked_by_dispute_id IS DISTINCT FROM p_dispute_id)
        ORDER BY l.id FOR UPDATE
      LOOP
        UPDATE public.issued_licenses l SET revoked_at=NULL,revoked_by_dispute_id=NULL WHERE l.id=license.id RETURNING l.* INTO restored_license;
        restored_licenses:=restored_licenses||jsonb_build_array(public.license_event_snapshot(restored_license));
      END LOOP;
    END IF;
    IF t.subscription_id IS NOT NULL THEN
      can_restore := can_restore AND EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id=t.subscription_id
        AND s.status IN ('active','trialing','past_due') AND (s.current_period_end IS NULL OR s.current_period_end>stamp));
    END IF;
    IF can_restore THEN
      PERFORM set_config('sellf.event_context','{"reason":"dispute_won"}',true);
      PERFORM 1 FROM public.payment_disputes o WHERE NOT o.closed AND o.stripe_dispute_id<>p_dispute_id
        AND EXISTS(SELECT 1 FROM jsonb_array_elements(o.account_access) i, jsonb_array_elements(d.account_access) mine
          WHERE i->>'id'=mine->>'id')
        ORDER BY o.stripe_dispute_id FOR UPDATE;
      FOR item IN SELECT value FROM jsonb_array_elements(d.account_access) LOOP
        IF item->>'access_expires_at' IS NULL OR (item->>'access_expires_at')::timestamptz>stamp THEN
          holders := public.disputes_holding_access((item->>'id')::uuid, p_dispute_id);
          UPDATE public.user_product_access a SET access_expires_at=CASE WHEN item ? 'retainedVersion' THEN
              CASE WHEN a.access_expires_at IS NULL OR item->>'access_expires_at' IS NULL THEN NULL
                ELSE greatest(a.access_expires_at, (item->>'access_expires_at')::timestamptz) END
              ELSE (item->>'access_expires_at')::timestamptz END,
            expiry_notified_at=(item->>'expiry_notified_at')::timestamptz
            WHERE id=(item->>'id')::uuid AND (access_expires_at=d.suspended_at
              OR (version=(item->>'retainedVersion')::integer
                AND access_expires_at IS NOT DISTINCT FROM (item->>'retainedExpiresAt')::timestamptz))
              AND user_id=(item->>'user_id')::uuid AND product_id=(item->>'product_id')::uuid
              AND subscription_id IS NOT DISTINCT FROM (item->>'subscription_id')::uuid
              AND access_duration_days IS NOT DISTINCT FROM CASE WHEN item ? 'retainedVersion'
                THEN (item->>'retainedDuration')::integer ELSE (item->>'access_duration_days')::integer END
            RETURNING a.access_expires_at INTO restored_until;
          GET DIAGNOSTICS changed=ROW_COUNT; restored := restored OR changed>0;
          IF changed>0 THEN PERFORM public.record_disputed_access_state((item->>'id')::uuid, holders, p_dispute_id); END IF;
          IF changed>0 THEN restored_access:=restored_access||jsonb_build_array(jsonb_build_object(
            'productId',item->'product_id','userId',item->'user_id','grantedAt',item->'access_granted_at','expiresAt',restored_until)); END IF;
        END IF;
      END LOOP;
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
  ELSIF t.status NOT IN ('refunded','cancelled') THEN next_status := 'disputed';
  END IF;
  UPDATE public.payment_transactions SET status=next_status,updated_at=stamp,
    metadata=coalesce(metadata,'{}')||jsonb_build_object('dispute_id',p_dispute_id,'dispute_reason',p_reason,
      'dispute_status',p_status,'dispute_created',p_created)
    WHERE id=t.id;
  SELECT stripe_subscription_id INTO stripe_subscription FROM public.subscriptions WHERE id=t.subscription_id;
  -- Revoked = an entitlement is suspended by this dispute, not kept by another source of the buyer.
  -- A guest keeps the product only through another guest purchase that registration would still claim
  -- (same order condition as _claim_guest_purchases_before_disputes).
  access_suspended := p_status<>'won' AND (EXISTS(SELECT 1 FROM jsonb_array_elements(d.account_access) i
      WHERE NOT i ? 'retainedVersion' OR (i->>'retainedExpiresAt')::timestamptz=d.suspended_at)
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
  UPDATE public.payment_disputes SET status=p_status,closed=p_closed,payload=result WHERE stripe_dispute_id=p_dispute_id;
  PERFORM set_config('sellf.event_context','',true);
  RETURN result;
END $$;


CREATE OR REPLACE FUNCTION public.revoke_order_product_access(p_transaction_id uuid, p_user_id uuid, p_product_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE t public.payment_transactions; current_access public.user_product_access;
  remaining integer; permanent boolean; expires timestamptz; removed integer; suspended boolean; pending_disputes text[]; next_version integer;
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
  SELECT array_agg(d.stripe_dispute_id) INTO pending_disputes FROM public.payment_disputes d
  WHERE NOT d.closed AND d.status <> 'won' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(d.account_access) item WHERE item->>'id' = current_access.id::text
      AND (d.suspended_at = current_access.access_expires_at
        OR ((item->>'retainedVersion')::integer = current_access.version
          AND current_access.access_expires_at IS NOT DISTINCT FROM (item->>'retainedExpiresAt')::timestamptz)
        OR EXISTS (SELECT 1 FROM public.payment_transactions o
          WHERE (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantVersion')::integer = current_access.version
            AND (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantedAt')::timestamptz = current_access.access_granted_at
            AND current_access.access_expires_at IS NOT DISTINCT FROM
              (o.access_terms->(p_user_id::text || ':' || p_product_id::text)->>'grantExpiresAt')::timestamptz)));
  suspended := coalesce(cardinality(pending_disputes), 0) > 0;
  SELECT s.remaining, s.permanent, s.expires INTO remaining, permanent, expires
  FROM public.access_sources_besides_order(t.id, p_user_id, p_product_id) s;
  IF remaining > 0 THEN
    expires := CASE WHEN permanent THEN NULL ELSE expires END;
    IF NOT suspended THEN expires := least(current_access.access_expires_at, expires); END IF;
  ELSIF suspended THEN
    SELECT max(greatest(current_access.access_granted_at, d.suspended_at)) INTO expires
    FROM public.payment_disputes d JOIN public.payment_transactions o ON o.id = d.transaction_id
    WHERE d.stripe_dispute_id = ANY(pending_disputes) AND d.transaction_id <> t.id AND o.status = 'disputed';
  END IF;
  IF remaining > 0 OR expires IS NOT NULL THEN
    -- The access.updated event names this order and the refund (or the caller's own reason, e.g. a cancellation).
    PERFORM set_config('sellf.event_context',(jsonb_build_object('reason',CASE WHEN t.status='cancelled' THEN 'order_cancelled' ELSE 'payment_refunded' END)
      ||coalesce(nullif(saved_context,'')::jsonb,'{}')
      ||jsonb_build_object('sourceOrder',jsonb_build_object('id',t.id,'orderNumber',t.order_number)))::text,true);
    next_version := current_access.version + CASE WHEN current_access.access_expires_at IS DISTINCT FROM expires THEN 1 ELSE 0 END;
    UPDATE public.user_product_access SET access_expires_at = expires, expiry_notified_at = NULL, version = next_version,
      subscription_id = CASE WHEN subscription_id = t.subscription_id THEN NULL ELSE subscription_id END,
      transfer_transaction_id = CASE WHEN transfer_transaction_id = t.id THEN NULL ELSE transfer_transaction_id END
    WHERE user_id = p_user_id AND product_id = p_product_id
      AND (access_expires_at IS DISTINCT FROM expires OR subscription_id = t.subscription_id OR transfer_transaction_id = t.id);
    IF suspended THEN
      UPDATE public.payment_disputes d SET account_access = (
        SELECT jsonb_agg(CASE WHEN item->>'id' = current_access.id::text THEN
          jsonb_set(item - 'undisputedExpiresAt', '{access_expires_at}', coalesce(to_jsonb(least((item->>'access_expires_at')::timestamptz,
            public.order_access_expiry(d.transaction_id, p_user_id, p_product_id))), 'null'::jsonb))
            || jsonb_build_object('retainedVersion', next_version, 'retainedExpiresAt', expires, 'retainedDuration', current_access.access_duration_days) ELSE item END)
        FROM jsonb_array_elements(d.account_access) item)
      WHERE d.stripe_dispute_id = ANY(pending_disputes);
    END IF;
    PERFORM set_config('sellf.event_context',coalesce(saved_context,''),true);
    RETURN false;
  END IF;
  DELETE FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed > 0;
END $$;


-- A refunded or cancelled group order ends its participants' add-on access only where no other
-- source (e.g. the participant's own order) still gives it, through the same count a refund uses.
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
        FOR product IN SELECT claim.product_id UNION SELECT component_product_id FROM public.bundle_items
          WHERE bundle_product_id=claim.product_id ORDER BY 1 LOOP
          PERFORM public.revoke_order_product_access(NEW.id, claim.claimed_by_user_id, product);
        END LOOP;
      END IF;
    END LOOP;
    DELETE FROM public.guest_purchases WHERE transaction_id=NEW.id AND session_id IS NULL AND product_id<>NEW.product_id;
  END IF;
  RETURN NEW;
END $$;

-- Guest entitlements a dispute suspended, for their access.updated (a guest purchase stands for the access
-- record a signed-in buyer has): each set-aside unclaimed purchase per product still within its term and not
-- kept by another unclaimed purchase of the same e-mail whose order stands (the condition of accessRevoked).
CREATE OR REPLACE FUNCTION public.dispute_suspended_guest_access(p_dispute_id text)
  RETURNS TABLE(guest_purchase_id uuid, product_id uuid, granted_at timestamptz, expires_at timestamptz)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (g->>'id')::uuid, term.key::uuid, (term.value->>'grantedAt')::timestamptz, (term.value->>'expiresAt')::timestamptz
  FROM public.payment_disputes d, jsonb_array_elements(d.guest_access) g,
    jsonb_each(coalesce(g->'metadata'->'_dispute_access_terms', '{}'::jsonb)) term
  WHERE d.stripe_dispute_id = p_dispute_id AND (select auth.role()) = 'service_role'
    AND (term.value->>'expiresAt' IS NULL OR (term.value->>'expiresAt')::timestamptz > now())
    AND NOT EXISTS (SELECT 1 FROM public.guest_purchases o
      LEFT JOIN public.payment_transactions pt ON pt.id = o.transaction_id OR (o.transaction_id IS NULL AND pt.session_id = o.session_id)
      WHERE o.customer_email = g->>'customer_email' AND o.product_id = term.key::uuid AND o.claimed_by_user_id IS NULL
        AND (pt.id IS NULL OR (pt.id <> d.transaction_id AND pt.status NOT IN ('refunded', 'disputed', 'cancelled')
          AND (pt.amount = 0 OR coalesce(pt.refunded_amount, 0) < pt.amount))))
  ORDER BY 1, 2;
$$;
REVOKE EXECUTE ON FUNCTION public.dispute_suspended_guest_access(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispute_suspended_guest_access(text) TO service_role;

-- ===== W425: access end recomputed from the order state =====

-- After every refund, dispute event and failed-refund restore the access end is computed from scratch from what
-- stands now (access_entitled_end), never from earlier saved terms of a dispute:
-- * a standing order is paid, not (fully) refunded and has no dispute other than a won one;
-- * orders whose term holds their own period ('own', recorded at purchase) follow one another as stacked
--   purchases do (each from its own start when the access had lapsed);
-- * an administrator's deadline ('set' in independent_access, with the access version it was set at) is the
--   base: orders granted before it are part of it, later ones follow it; an added grant ('add') is one more
--   period of the chain; an order counts only on the access it was granted onto, so revoking an access ends the
--   part of every order in it (an access given anew starts without them);
-- * both shapes are built only by access_order_term and access_independent_grant, and the database refuses any
--   other (CHECK), so no write path (purchase, import, grant, manual change) leaves data the rule does not read;
-- * data from before 12.2 is moved into these same shapes by the migration below (an order's term is its own
--   period, an independent grant is an administrator's deadline), so the rule has no branch for it;
-- * subscriptions keep their own open or paid period unless one of their payments was refunded or is
--   disputed, and a bundle access no order backs gives its component
--   that component's period, each next to the rest (the latest end counts).

-- The order's own period: from its grant to its end (NULL = no end), with the access row it was granted onto and
-- the version and end the grant left that row at (grantVersion tells the orders an administrator's deadline
-- covers; accessId ends the order's part in the access when that access is revoked and given anew).
CREATE FUNCTION public.access_order_term(p_granted timestamptz, p_expires timestamptz, p_grant_version integer,
    p_grant_expires timestamptz, p_access_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_granted IS NULL THEN RAISE EXCEPTION 'An order access term needs its start' USING ERRCODE = '22004'; END IF;
  IF p_access_id IS NULL THEN RAISE EXCEPTION 'An order access term needs its access' USING ERRCODE = '22004'; END IF;
  RETURN jsonb_build_object('grantedAt', p_granted, 'expiresAt', p_expires, 'own', true,
    'grantVersion', p_grant_version, 'grantExpiresAt', p_grant_expires, 'accessId', p_access_id);
END $$;
REVOKE ALL ON FUNCTION public.access_order_term(timestamptz, timestamptz, integer, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_order_term(timestamptz, timestamptz, integer, timestamptz, uuid) TO service_role;

-- Access held without an order: 'add' = one more period of the chain (a free or bundle claim, an administrator's
-- grant, an imported access), 'set' = an administrator's deadline, made at access version p_version.
CREATE FUNCTION public.access_independent_grant(p_kind text, p_granted timestamptz, p_expires timestamptz, p_version integer)
    RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('add', 'set') OR p_granted IS NULL OR p_version IS NULL THEN
    RAISE EXCEPTION 'Invalid independent access grant' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('expiresAt', p_expires, 'grantedAt', p_granted, 'kind', p_kind, 'version', p_version);
END $$;
REVOKE ALL ON FUNCTION public.access_independent_grant(text, timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_independent_grant(text, timestamptz, timestamptz, integer) TO service_role;

-- New order terms are the order's own period; an existing term keeps its dates and takes the version of the grant.
CREATE OR REPLACE FUNCTION public.record_order_access_term(p_user_id uuid, p_product_id uuid, p_duration integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  txid uuid;
  term_key text := p_user_id::text || ':' || p_product_id::text;
  restored jsonb := nullif(current_setting('sellf.event_context', true), '')::jsonb->'guest_dispute_terms'->p_product_id::text;
  saved jsonb; access_row public.user_product_access;
BEGIN
  SELECT t.id INTO txid FROM public.payment_transactions t
  WHERE t.id::text = coalesce(nullif(current_setting('sellf.transfer_order', true), ''), nullif(current_setting('sellf.paid_order', true), ''))
    AND (t.user_id = p_user_id OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id AND lower(u.email) = lower(t.customer_email))
      OR EXISTS (SELECT 1 FROM public.guest_purchases g WHERE g.transaction_id = t.id AND g.claimed_by_user_id = p_user_id))
    AND (t.product_id = p_product_id OR EXISTS (SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id = t.id AND l.product_id = p_product_id)
      OR p_product_id IN (SELECT public.order_granted_components(t.id))
      OR EXISTS (SELECT 1 FROM public.payment_line_items l JOIN public.bundle_items b ON b.bundle_product_id = l.product_id
        WHERE l.transaction_id = t.id AND b.component_product_id = p_product_id))
    AND EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = p_user_id AND a.product_id = p_product_id
      AND (t.status <> 'awaiting_payment' OR a.transfer_transaction_id = t.id))
  LIMIT 1;
  IF txid IS NULL THEN RETURN; END IF;
  SELECT CASE WHEN bool_or(duration IS NULL) THEN NULL ELSE max(duration) END INTO p_duration
  FROM (
    SELECT p_duration AS duration
    UNION ALL
    SELECT nullif(l.access_duration_override, 0) FROM public.payment_line_items l
      WHERE l.transaction_id = txid AND l.product_id = p_product_id AND l.access_duration_override IS NOT NULL
    UNION ALL
    SELECT p.auto_grant_duration_days FROM public.products p
      WHERE p.id = p_product_id AND p.id IN (SELECT public.order_granted_components(txid))
  ) periods;
  SELECT t.access_terms->term_key INTO saved FROM public.payment_transactions t WHERE t.id = txid FOR UPDATE;
  SELECT * INTO access_row FROM public.user_product_access x WHERE x.user_id = p_user_id AND x.product_id = p_product_id;
  -- Restoring an order after a failed refund gives back its saved term as it was (also its grantVersion), on the
  -- access it was granted onto; an access given anew (the refund removed the old one) takes it as a new grant.
  IF saved IS NOT NULL AND current_setting('sellf.restoring_order', true) = txid::text
    AND saved->>'accessId' = access_row.id::text THEN RETURN; END IF;
  UPDATE public.payment_transactions SET access_terms = access_terms || jsonb_build_object(term_key, CASE
    WHEN saved IS NOT NULL THEN public.access_order_term((saved->>'grantedAt')::timestamptz, (saved->>'expiresAt')::timestamptz,
      access_row.version, access_row.access_expires_at, access_row.id)
    WHEN restored IS NOT NULL THEN public.access_order_term((restored->>'grantedAt')::timestamptz, (restored->>'expiresAt')::timestamptz,
      access_row.version, access_row.access_expires_at, access_row.id)
    ELSE public.access_order_term(now(), CASE WHEN p_duration IS NULL THEN NULL ELSE now() + make_interval(days => p_duration) END,
      access_row.version, access_row.access_expires_at, access_row.id) END) WHERE id = txid;
END $function$

;

-- Data from before 12.2 gets the shape the rule reads, with no per-case guessing (the shop owner chose the
-- simplest migration over keeping old repeat purchases exact):
-- * every order term not yet marked becomes the order's own period, with its saved dates, on the access row it
--   was granted onto: the row whose audited state (version and end) the term saved, the latest such; with no such
--   record the access the buyer has now (in the buyer's favour), with no access none (it was revoked);
-- * an independent grant without a kind (12.0 backfill, 12.1 grants and deadlines set by hand) becomes, from its
--   start (the access start when the old record has none) to its saved end, at the access version it was made at:
--   an administrator's deadline ('set') when it was the whole access end at that write (a deadline set by hand,
--   the 12.0 backfill, a new access), so the orders bought before it are part of it (their refund or dispute
--   leaves it as it is) and every order bought after it, also on 12.0/12.1, adds its period after it (the owner's
--   decision, W425f/W425g); an added period ('add') when it was shorter than the access end (a free or bundle
--   claim or a grant without an order on a live access added only its period), so it covers no order (W425h).
--   See the statement below for where the write comes from.
-- Dates are not changed and access rows keep their end; no access event is captured for the marking. The CHECKs
-- after each statement refuse every other shape from then on.
WITH states AS MATERIALIZED (
  SELECT DISTINCT ON (1, 2, 3, 4) l.new_values->>'user_id' AS user_id, l.new_values->>'product_id' AS product_id,
    l.new_values->>'version' AS version, coalesce((l.new_values->>'access_expires_at')::timestamptz, 'infinity') AS ends,
    (l.new_values->>'id')::uuid AS access_id
  FROM public.audit_log l
  WHERE l.table_name = 'user_product_access' AND l.operation IN ('INSERT', 'UPDATE')
  ORDER BY 1, 2, 3, 4, l.performed_at DESC, l.id DESC
), marked AS (
  SELECT t.id, jsonb_object_agg(k.key, CASE WHEN k.value ? 'own' THEN k.value ELSE public.access_order_term(
    (k.value->>'grantedAt')::timestamptz, (k.value->>'expiresAt')::timestamptz, (k.value->>'grantVersion')::integer,
    (k.value->>'grantExpiresAt')::timestamptz, coalesce(s.access_id, a.id, '00000000-0000-0000-0000-000000000000')) END) AS terms
  FROM public.payment_transactions t
  CROSS JOIN LATERAL jsonb_each(t.access_terms) k
  LEFT JOIN states s ON s.user_id = split_part(k.key, ':', 1) AND s.product_id = split_part(k.key, ':', 2)
    AND s.version = k.value->>'grantVersion' AND s.ends = coalesce((k.value->>'grantExpiresAt')::timestamptz, 'infinity')
  LEFT JOIN public.user_product_access a ON a.user_id::text = split_part(k.key, ':', 1) AND a.product_id::text = split_part(k.key, ':', 2)
  WHERE EXISTS (SELECT 1 FROM jsonb_each(t.access_terms) x WHERE NOT x.value ? 'own')
  GROUP BY t.id
)
UPDATE public.payment_transactions t SET access_terms = m.terms FROM marked m WHERE t.id = m.id;
-- Whether a saved access record has dates the access rule can read: a start that is a date and an end (and the
-- grant's end) that is empty or a date, each an ISO 8601 date and time with its offset (as every writer saves it,
-- so it reads the same under any DateStyle or TimeZone, and the CHECKs may call it) and finite. In a schema the
-- API does not serve; the CHECKs run as the role that writes the row (authenticated may update orders).
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;
CREATE FUNCTION private.access_date_valid(p jsonb, p_required boolean) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF jsonb_typeof(p) IS NULL OR jsonb_typeof(p) = 'null' THEN RETURN NOT p_required; END IF;
  IF jsonb_typeof(p) <> 'string'
    OR p #>> '{}' !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}(:?\d{2})?)$' THEN
    RETURN false;
  END IF;
  RETURN isfinite((p #>> '{}')::timestamptz);
EXCEPTION WHEN data_exception THEN
  RETURN false;
END $$;
CREATE FUNCTION private.access_record_dates_valid(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT private.access_date_valid(p->'grantedAt', true) AND private.access_date_valid(p->'expiresAt', false)
    AND private.access_date_valid(p->'grantExpiresAt', false);
$$;
CREATE FUNCTION private.access_terms_dates_valid(p_terms jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT jsonb_typeof(p_terms) IS DISTINCT FROM 'object'
    OR coalesce(bool_and(private.access_record_dates_valid(k.value)), true) FROM jsonb_each(CASE WHEN jsonb_typeof(p_terms) = 'object' THEN p_terms ELSE '{}' END) k;
$$;
REVOKE ALL ON FUNCTION private.access_date_valid(jsonb, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.access_record_dates_valid(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.access_terms_dates_valid(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.access_date_valid(jsonb, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.access_record_dates_valid(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.access_terms_dates_valid(jsonb) TO authenticated, service_role;
-- Every order term is the order's own period with its start and the access it was granted onto, with dates the
-- rule can read.
ALTER TABLE public.payment_transactions ADD CONSTRAINT payment_transactions_access_terms_shape CHECK (
  NOT jsonb_path_exists(access_terms, 'strict $.* ? (@.type() != "object")')
  AND NOT jsonb_path_exists(access_terms,
    '$.* ? (!(exists(@.own ? (@ == true)) && @.own.type() == "boolean" && @.grantedAt.type() == "string" && @.accessId.type() == "string"))')
  AND private.access_terms_dates_valid(access_terms));

-- Every change of the access end or duration that the recomputation below did not make records what it is:
-- 'add' for a grant that adds a period (free/bundle claim, administrator grant), 'set' for a deadline set by
-- hand (panel, API, mutate_access even with the same end, or a direct UPDATE), with the access version it was
-- made at. Order grants
-- (they raise the version or name their order), subscription rows and the recomputation leave it as it was.
CREATE OR REPLACE FUNCTION public.retain_independent_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  changed boolean := TG_OP = 'UPDATE' AND (NEW.access_expires_at IS DISTINCT FROM OLD.access_expires_at
    OR NEW.access_duration_days IS DISTINCT FROM OLD.access_duration_days);
  was_set boolean := TG_OP = 'UPDATE' AND OLD.independent_access->>'kind' = 'set';
  manual boolean := TG_OP = 'UPDATE' AND current_setting('sellf.grant_source', true) = 'manual';
  by_order boolean := nullif(current_setting('sellf.paid_order', true), '') IS NOT NULL
    OR nullif(current_setting('sellf.transfer_order', true), '') IS NOT NULL
    OR nullif(current_setting('sellf.transfer_payment', true), '') IS NOT NULL;
BEGIN
  IF current_setting('sellf.access_recompute', true) = 'on' THEN RETURN NEW; END IF;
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
END $function$;

-- Independent grants of older data (see the data migration above), after the trigger that retains them knows the marking.
-- The version a grant was made at is the access version just before the write that gave the access its present
-- grant: every write of an access row is in audit_log (old and new row, kept 365 days, longer than 12.0 exists),
-- and orders bump the version, so the orders bought before that write have a grantVersion up to it and the later
-- ones above it. Several such writes in one transaction: the lowest version. The same write tells the kind: the
-- grant was the whole access end it wrote ('set') or a shorter period added to a live access ('add'). With no
-- such record the time of the grant is not known, so it is a deadline at version 0 and every order adds its
-- period (in the buyer's favour).
SELECT set_config('sellf.access_recompute', 'on', true), set_config('sellf.import_batch', '1', true);
WITH made AS (
  SELECT DISTINCT ON (l.new_values->>'id') (l.new_values->>'id')::uuid AS access_id,
    coalesce(l.old_values->>'version', l.new_values->>'version')::integer AS made_version,
    (l.new_values->>'access_expires_at')::timestamptz IS NOT DISTINCT FROM (l.new_values->'independent_access'->>'expiresAt')::timestamptz AS whole
  FROM public.audit_log l JOIN public.user_product_access a ON a.id::text = l.new_values->>'id'
  WHERE l.table_name = 'user_product_access' AND l.operation IN ('INSERT', 'UPDATE')
    AND a.independent_access IS NOT NULL AND NOT a.independent_access ? 'kind'
    AND l.new_values->'independent_access' = a.independent_access
    AND l.old_values->'independent_access' IS DISTINCT FROM a.independent_access
  ORDER BY l.new_values->>'id', l.performed_at DESC, 2
)
UPDATE public.user_product_access a SET independent_access = public.access_independent_grant(
  CASE WHEN coalesce((SELECT m.whole FROM made m WHERE m.access_id = a.id), true) THEN 'set' ELSE 'add' END,
  coalesce((a.independent_access->>'grantedAt')::timestamptz, a.access_granted_at), (a.independent_access->>'expiresAt')::timestamptz,
  coalesce((SELECT m.made_version FROM made m WHERE m.access_id = a.id), 0))
WHERE a.independent_access IS NOT NULL AND NOT a.independent_access ? 'kind';
SELECT set_config('sellf.access_recompute', '', true), set_config('sellf.import_batch', '', true);
-- Every independent grant is an added period or an administrator's deadline, with its start and version and
-- dates the rule can read.
ALTER TABLE public.user_product_access ADD CONSTRAINT user_product_access_independent_access_shape CHECK (independent_access IS NULL
  OR coalesce(jsonb_typeof(independent_access) = 'object' AND independent_access->>'kind' IN ('add', 'set')
    AND jsonb_typeof(independent_access->'grantedAt') = 'string' AND jsonb_typeof(independent_access->'version') = 'number'
    AND private.access_record_dates_valid(independent_access), false));

-- W450: the dispute ended and the seller keeps the money: won, or a bank inquiry closed without becoming a
-- chargeback (Stripe warning_closed). The only place that decides it; every rule on access, licenses and orders asks here.
CREATE FUNCTION public.dispute_kept_by_seller(p_status text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ SELECT p_status IN ('won', 'warning_closed') $$;
REVOKE ALL ON FUNCTION public.dispute_kept_by_seller(text) FROM PUBLIC, anon, authenticated, service_role;

-- The orders of a buyer that still give a product: paid (or placed with access), not fully refunded, and
-- without a dispute other than a won one.
CREATE FUNCTION public.standing_access_orders(p_user_id uuid, p_product_id uuid, p_transfer uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT o.id FROM public.payment_transactions o
  WHERE o.subscription_id IS NULL
    AND (o.status IN ('completed', 'partially_refunded')
      OR (o.status = 'awaiting_payment' AND coalesce((o.metadata->>'access_on_placement')::boolean, false)
        AND (o.access_terms ? (p_user_id::text || ':' || p_product_id::text) OR p_transfer = o.id)))
    AND (o.amount = 0 OR coalesce(o.refunded_amount, 0) < o.amount)
    AND NOT EXISTS (SELECT 1 FROM public.payment_disputes x WHERE x.transaction_id = o.id AND NOT public.dispute_kept_by_seller(x.status))
    AND (o.user_id = p_user_id OR EXISTS (
      SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id = p_user_id
        AND (g.transaction_id = o.id OR (g.transaction_id IS NULL AND g.session_id = o.session_id))))
    AND (o.product_id = p_product_id
      OR EXISTS (SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id = o.id AND l.product_id = p_product_id)
      OR p_product_id IN (SELECT public.order_granted_components(o.id))
      OR o.access_terms ? (p_user_id::text || ':' || p_product_id::text)
      OR p_transfer = o.id)
  ORDER BY o.id;
$$;
REVOKE EXECUTE ON FUNCTION public.standing_access_orders(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The end of the access as the current state gives it (see the section comment). live: a source gives the
-- product now (an end later than now or none); ends NULL with live = no end. manual_set: an administrator's
-- deadline stands. p_dispute_id: a dispute just decided, whose saved pre-dispute deadline still caps a
-- bundle access.
CREATE FUNCTION public.access_entitled_end(p_user_id uuid, p_product_id uuid, p_dispute_id text)
  RETURNS TABLE(live boolean, ends timestamptz, manual_set boolean)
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
    SELECT (o.access_terms->term_key->>'grantedAt')::timestamptz AS starts, (o.access_terms->term_key->>'expiresAt')::timestamptz AS ends, o.id::text AS k
    FROM public.payment_transactions o
    WHERE o.id IN (SELECT public.standing_access_orders(p_user_id, p_product_id, a.transfer_transaction_id))
      AND coalesce((o.access_terms->term_key->>'own')::boolean, false)
      AND o.access_terms->term_key->>'accessId' = a.id::text
      AND (NOT is_set OR coalesce((o.access_terms->term_key->>'grantVersion')::integer, 0) > set_version)
    UNION ALL
    SELECT (indep->>'grantedAt')::timestamptz, (indep->>'expiresAt')::timestamptz, ''
    WHERE indep->>'kind' = 'add' AND indep->>'grantedAt' IS NOT NULL
    ORDER BY 1 NULLS FIRST, 3
  LOOP
    IF link.ends IS NULL THEN RETURN QUERY SELECT true, NULL::timestamptz, is_set; RETURN; END IF;
    IF link.ends > link.starts THEN chain_end := greatest(chain_end, link.starts) + (link.ends - link.starts); END IF;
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
REVOKE EXECUTE ON FUNCTION public.access_entitled_end(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- The one place that writes a recomputed end (refunds, cancellations, dispute events, a failed refund's
-- restore); grants and manual changes write their own end and are recorded as terms or markers. Disputes are locked before the access row (as everywhere).
-- With no source left the access ends: at the start of an open dispute that holds it (paused), otherwise now;
-- an access that already ended keeps its end. p_release_order: a refunded or cancelled order whose
-- subscription or bank-transfer ownership of the access ends in the same write. Returns the end before and after.
CREATE FUNCTION public.recompute_product_access(p_user_id uuid, p_product_id uuid, p_dispute_id text DEFAULT NULL, p_release_order uuid DEFAULT NULL)
  RETURNS TABLE(access_id uuid, expires_before timestamptz, expires_after timestamptz, live boolean, manual_set boolean)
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
        WHEN target IS NULL OR target > now() THEN NULL ELSE coalesce(a.expiry_notified_at, now()) END,
      subscription_id = CASE WHEN subscription_id = released.subscription_id THEN NULL ELSE subscription_id END,
      transfer_transaction_id = CASE WHEN transfer_transaction_id = released.id THEN NULL ELSE transfer_transaction_id END
    WHERE id = a.id;
    PERFORM set_config('sellf.access_recompute', coalesce(previous, ''), true);
  END IF;
  RETURN QUERY SELECT a.id, a.access_expires_at, target, e.live, e.manual_set;
END $$;
REVOKE EXECUTE ON FUNCTION public.recompute_product_access(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_product_access(uuid, uuid, text, uuid) TO service_role;

-- A failed refund gives the order back through the same recomputation: the grants recreate removed rows,
-- the order keeps its saved term (no new grantVersion) and the end follows from what stands again.
CREATE OR REPLACE FUNCTION public.restore_order_after_failed_refund(p_transaction_id uuid, p_after_own_revocation boolean DEFAULT false,
  p_refund_id text DEFAULT NULL, p_refund_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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

  RETURN jsonb_build_object('restored', restored_access > 0 OR restored_licenses > 0 OR guest_restored,
    'access', restored_access, 'licenses', restored_licenses, 'guestPurchase', guest_restored, 'requestsReopened', reopened);
END $$;
REVOKE EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) TO service_role;

-- A refund or cancellation recomputes the access; with nothing left (no source, no administrator's
-- deadline, no open dispute that holds it) the access is removed instead.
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
  IF NOT e.live AND NOT e.manual_set AND NOT EXISTS (SELECT 1 FROM public.payment_disputes d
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
REVOKE EXECUTE ON FUNCTION public.revoke_order_product_access(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_order_product_access(uuid, uuid, uuid) TO service_role;

-- A dispute saves the access as it was before it and recomputes the access after every event of it.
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
    ('needs_response','under_review','won','lost','warning_needs_response','warning_under_review','warning_closed')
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
        UPDATE public.issued_licenses l SET revoked_at=NULL,revoked_by_dispute_id=NULL WHERE l.id=license.id RETURNING l.* INTO restored_license;
        restored_licenses:=restored_licenses||jsonb_build_array(public.license_event_snapshot(restored_license));
      END LOOP;
    END IF;
    IF t.subscription_id IS NOT NULL THEN
      can_restore := can_restore AND EXISTS(SELECT 1 FROM public.subscriptions s WHERE s.id=t.subscription_id
        AND s.status IN ('active','trialing','past_due') AND (s.current_period_end IS NULL OR s.current_period_end>stamp));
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

-- The dispute bookkeeping of saved terms (W422) is replaced by the recomputation above.
DROP FUNCTION public.disputed_access_restore_expiry(text, text, uuid, uuid, uuid, timestamptz);
DROP FUNCTION public.record_disputed_access_state(uuid, text[], text);
DROP FUNCTION public.disputes_holding_access(uuid, text);
DROP FUNCTION public.access_sources_besides_order(uuid, uuid, uuid);
DROP FUNCTION public.order_access_period(uuid, uuid, uuid);

-- ===== W426: import P6 =====
-- An imported order is found by the number it had in the previous shop (source_ref), typed with or without a
-- leading #, exactly and case-insensitively. Like the Sellf order number it is matched also where identifiers are
-- not searched (the orders list). Otherwise as in 2026.12.0.
CREATE OR REPLACE FUNCTION public.search_payment_transactions(p_search text, p_include_identifiers boolean DEFAULT true)
  RETURNS SETOF public.payment_transactions
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $_$
BEGIN
  IF p_search IS NULL OR length(p_search) > 200 THEN
    RAISE EXCEPTION 'Search must contain at most 200 characters' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT t.* FROM public.payment_transactions t
  WHERE strpos(lower(t.customer_email), lower(p_search)) > 0
    OR (p_include_identifiers AND (strpos(lower(t.session_id), lower(p_search)) > 0
      OR strpos(lower(t.stripe_payment_intent_id), lower(p_search)) > 0
      OR (trim(p_search) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND t.id = trim(p_search)::uuid)))
    OR (trim(p_search) ~ '^#?[0-9]{1,15}$' AND t.order_number::text = ltrim(trim(p_search), '#0'))
    OR lower(t.source_ref) = lower(regexp_replace(trim(p_search), '^#', ''))
    OR EXISTS (SELECT 1 FROM public.products p WHERE p.id = t.product_id
      AND (strpos(lower(p.name), lower(p_search)) > 0 OR strpos(lower(p.slug), lower(p_search)) > 0));
END;
$_$;
REVOKE ALL ON FUNCTION public.search_payment_transactions(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_payment_transactions(text, boolean) TO service_role;

-- The invoice of an order paid outside Sellf (an import brings the one the previous shop issued) is not Sellf's:
-- Sellf does not issue it (invoicing/service.ts) and does not mark it corrected either. Otherwise as in 2026.12.0.
CREATE OR REPLACE FUNCTION public.record_invoice_correction(p_transaction uuid, p_actor uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions%ROWTYPE; existing public.invoices%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id=p_actor) THEN
    RETURN false;
  END IF;
  SELECT * INTO tx FROM public.payment_transactions WHERE id=p_transaction FOR UPDATE;
  IF NOT FOUND OR tx.status NOT IN ('cancelled','refunded') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.payment_providers k WHERE k.id=tx.payment_provider AND k.kind='external') THEN RETURN false; END IF;
  SELECT * INTO existing FROM public.invoices WHERE transaction_id=p_transaction FOR UPDATE;
  IF FOUND THEN
    IF existing.status='corrected' THEN RETURN true; END IF;
    IF existing.status<>'issued' THEN RETURN false; END IF;
    UPDATE public.invoices SET status='corrected',updated_at=now() WHERE id=existing.id;
  ELSE
    IF tx.invoice_hold_at IS NULL THEN RETURN false; END IF;
    INSERT INTO public.invoices(transaction_id,provider,status,external_key,provider_domain)
      VALUES(p_transaction,'manual','corrected','manual:'||p_transaction::text,'');
  END IF;
  INSERT INTO public.audit_log(table_name,operation,performed_by,new_values)
    VALUES('invoices','UPDATE',p_actor,jsonb_build_object('transaction_id',p_transaction,'action','corrected'));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_invoice_correction(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_invoice_correction(uuid,uuid) TO service_role;

-- ===== W429: a cancelled order's licenses say order_cancelled, not manual =====
-- A license ended because its order was cancelled carried revocation_reason 'manual', as if the seller had
-- revoked it by hand. New cancellations record 'order_cancelled'; rows and events already written keep their value.
ALTER TABLE public.issued_licenses DROP CONSTRAINT issued_licenses_revocation_reason_check;
ALTER TABLE public.issued_licenses ADD CONSTRAINT issued_licenses_revocation_reason_check
  CHECK (revocation_reason = ANY (ARRAY['refund','dispute','manual','order_cancelled','subscription_cancelled','expired']));
DO $$ DECLARE fn text; definition text; original text; BEGIN
  FOREACH fn IN ARRAY ARRAY['public.revoke_terminal_order_licenses()','public.revoke_license_for_disputed_order()'] LOOP
    SELECT pg_get_functiondef(fn::regprocedure) INTO definition;
    original := definition;
    definition := replace(definition, 'THEN ''manual'' ELSE ''refund''', 'THEN ''order_cancelled'' ELSE ''refund''');
    IF definition = original THEN RAISE EXCEPTION 'Cancelled-order license reason not updated in %', fn; END IF;
    EXECUTE definition;
  END LOOP;
END $$;

-- ===== W430: Stripe key permission registry version =====
-- Registry version a saved Stripe key was last checked against (STRIPE_KEY_PERMISSIONS_VERSION in
-- admin-panel/src/lib/stripe/key-permissions.ts). NULL for keys saved before 2026.12.2: the panel asks the
-- admin to check a restricted key again; table grants and RLS already cover the new column.
ALTER TABLE public.stripe_configurations ADD COLUMN permissions_registry_version text;
COMMENT ON COLUMN public.stripe_configurations.permissions_registry_version IS
  'Stripe key permission registry version the key was last checked against; NULL = never checked against a versioned registry.';

-- ===== W432: a new Stripe key keeps the webhook of the same Stripe account =====
-- A row's mode is the mode of its key (key_prefix rk_/sk_ + test_/live_), the rule getStripeMode() applies
-- to STRIPE_SECRET_KEY, so a row written by one code path is found by every other. 12.1 wrote the
-- webhook sentinel of an env-key install with the mode of NODE_ENV (an sk_test_ key on a production build
-- got mode=live), which 12.2 would not find. The fix gives every row its key's mode; a stale sentinel
-- whose key mode already has an active configuration is deactivated (that configuration's key is the one
-- in use). The CHECK keeps the rule for every later write.
-- W432b mode follows the key (begin)
UPDATE public.stripe_configurations c SET is_active = false
  WHERE c.is_active AND c.mode <> split_part(c.key_prefix, '_', 2)
    AND EXISTS (SELECT 1 FROM public.stripe_configurations o
      WHERE o.is_active AND o.id <> c.id AND o.mode = split_part(c.key_prefix, '_', 2));
UPDATE public.stripe_configurations SET mode = split_part(key_prefix, '_', 2)
  WHERE mode <> split_part(key_prefix, '_', 2);
ALTER TABLE public.stripe_configurations ADD CONSTRAINT stripe_configurations_mode_matches_key
  CHECK (mode = split_part(key_prefix, '_', 2));
-- W432b mode follows the key (end)

-- Replaces the active configuration of a mode in one transaction with its audit entry: the old row is
-- deactivated and the new one inserted, so a mode is never left without an active key. Of the row's
-- columns only the webhook (endpoint id + encrypted signing secret) is state of the Stripe ACCOUNT rather
-- than of the key; it is carried over when the new key belongs to the same account (same account_id, or
-- the new key sees the old endpoint: p_seen_endpoint_id, for rows saved without account_id) and the app
-- can still decrypt the old signing secret (p_webhook_secret_readable; a secret nobody can decrypt would
-- report "kept" while every webhook fails). Everything else describes the key itself (encrypted key,
-- prefix, last 4, permission check, account, expiry, rotation reminder) and comes from the new key.
-- Returns webhook: kept | setup_required | none, or error: concurrent_save when another save of the same
-- mode committed first (the caller asks the admin to retry; nothing was changed by this call).
CREATE OR REPLACE FUNCTION public.replace_stripe_configuration(
  p_mode text, p_encrypted_key text, p_encryption_iv text, p_encryption_tag text, p_key_last_4 text,
  p_key_prefix text, p_permissions_verified boolean, p_permissions_registry_version text, p_performed_by uuid,
  p_webhook_secret_readable boolean, p_account_id text DEFAULT NULL, p_seen_endpoint_id text DEFAULT NULL)
  RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE old public.stripe_configurations; created public.stripe_configurations; keep boolean; outcome text;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'replace_stripe_configuration: service_role only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO old FROM public.stripe_configurations WHERE mode = p_mode AND is_active FOR UPDATE;
  keep := COALESCE(p_webhook_secret_readable, false) AND (
    (old.account_id IS NOT NULL AND old.account_id = p_account_id)
    OR (old.webhook_endpoint_id IS NOT NULL AND old.webhook_endpoint_id = p_seen_endpoint_id));
  outcome := CASE WHEN old.webhook_endpoint_id IS NULL AND old.webhook_signing_secret_enc IS NULL THEN 'none'
    WHEN keep THEN 'kept' ELSE 'setup_required' END;
  BEGIN
    UPDATE public.stripe_configurations SET is_active = false WHERE id = old.id;
    INSERT INTO public.stripe_configurations(mode, encrypted_key, encryption_iv, encryption_tag, key_last_4, key_prefix,
        permissions_verified, permissions_registry_version, last_validated_at, account_id, expires_at, is_active,
        webhook_endpoint_id, webhook_signing_secret_enc, webhook_signing_iv, webhook_signing_tag)
      VALUES (p_mode, p_encrypted_key, p_encryption_iv, p_encryption_tag, p_key_last_4, p_key_prefix,
        p_permissions_verified, p_permissions_registry_version, now(), p_account_id, now() + interval '90 days', true,
        CASE WHEN keep THEN old.webhook_endpoint_id END, CASE WHEN keep THEN old.webhook_signing_secret_enc END,
        CASE WHEN keep THEN old.webhook_signing_iv END, CASE WHEN keep THEN old.webhook_signing_tag END)
      RETURNING * INTO created;
  EXCEPTION WHEN unique_violation THEN
    -- Another save of this mode committed while this one waited (its row is now the active one).
    RETURN jsonb_build_object('error', 'concurrent_save');
  END;
  INSERT INTO public.audit_log(table_name, operation, performed_by, old_values, new_values)
    VALUES ('stripe_configurations', 'INSERT', p_performed_by,
      CASE WHEN old.id IS NOT NULL THEN jsonb_build_object('id', old.id, 'account_id', old.account_id, 'key_last_4', old.key_last_4) END,
      jsonb_build_object('action', 'stripe_key_replaced', 'id', created.id, 'mode', created.mode,
        'account_id', created.account_id, 'key_last_4', created.key_last_4, 'webhook', outcome));
  RETURN jsonb_build_object('id', created.id, 'mode', created.mode, 'webhook', outcome);
END $$;
REVOKE EXECUTE ON FUNCTION public.replace_stripe_configuration(text, text, text, text, text, text, boolean, text, uuid, boolean, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_stripe_configuration(text, text, text, text, text, text, boolean, text, uuid, boolean, text, text)
  TO service_role;

-- ===== W450: a closed bank inquiry gives back what it suspended =====
-- The earlier definitions with the one rule public.dispute_kept_by_seller (above, W425); nothing else changes.
CREATE OR REPLACE FUNCTION public.apply_payment_dispute(p_transaction_id uuid, p_dispute_id text, p_status text, p_closed boolean, p_reason text, p_amount integer, p_currency text, p_created timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE result jsonb; claim json; buyer uuid; guest_ids uuid[]; item jsonb; restored jsonb:='[]';
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  result:=public.apply_payment_dispute_before_guest_claim(p_transaction_id,p_dispute_id,p_status,p_closed,p_reason,p_amount,p_currency,p_created);
  IF result IS NULL OR NOT public.dispute_kept_by_seller(p_status) THEN RETURN result; END IF;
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

CREATE OR REPLACE FUNCTION public.retain_disputed_access() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE pending public.payment_disputes;
  context jsonb := coalesce(nullif(current_setting('sellf.event_context',true),'')::jsonb,'{}');
  term jsonb := context->'guest_dispute_terms'->NEW.product_id::text;
BEGIN
  IF term IS NOT NULL THEN
    NEW.access_granted_at:=least(NEW.access_granted_at,(term->>'grantedAt')::timestamptz);
    IF TG_OP='UPDATE' AND (OLD.access_expires_at IS NULL OR OLD.access_expires_at>(term->>'expiresAt')::timestamptz) THEN
      NEW.access_expires_at:=OLD.access_expires_at;
    ELSE NEW.access_expires_at:=(term->>'expiresAt')::timestamptz; END IF;
  END IF;
  IF context->'actor' IS NOT NULL OR context->>'reason'='dispute_won' THEN RETURN NEW; END IF;
  FOR pending IN SELECT d.* FROM public.payment_disputes d
    WHERE NOT d.closed AND NOT public.dispute_kept_by_seller(d.status) AND EXISTS(
      SELECT 1 FROM jsonb_array_elements(d.account_access) a
        WHERE a->>'user_id'=NEW.user_id::text AND a->>'product_id'=NEW.product_id::text)
  LOOP
    IF TG_OP='INSERT' THEN RETURN NULL; END IF;
    IF OLD.access_expires_at=pending.suspended_at AND NEW.access_expires_at=OLD.access_expires_at THEN
      NEW.access_expires_at:=OLD.access_expires_at;
      NEW.access_granted_at:=OLD.access_granted_at;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.revoke_license_for_disputed_order() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE tx public.payment_transactions; dispute_id text;
BEGIN
  SELECT t.* INTO tx FROM public.payment_transactions t
    WHERE t.id=CASE WHEN NEW.order_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN NEW.order_id::uuid END
      OR t.session_id=NEW.order_id OR t.stripe_payment_intent_id=NEW.order_id OR t.stripe_invoice_id=NEW.order_id
    ORDER BY (t.product_id=NEW.product_id) DESC,t.created_at LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF tx.status IN ('refunded','cancelled') OR (tx.amount>0 AND tx.refunded_amount>=tx.amount) THEN
    NEW.revoked_at:=coalesce(NEW.revoked_at,now());
    NEW.revoked_by_dispute_id:=NULL;
    NEW.revocation_reason:=CASE WHEN tx.status='cancelled' THEN 'order_cancelled' ELSE 'refund' END;
  ELSIF tx.status='disputed' THEN
    SELECT d.stripe_dispute_id INTO dispute_id FROM public.payment_disputes d
      WHERE d.transaction_id=tx.id AND NOT public.dispute_kept_by_seller(d.status) AND d.suspended_at IS NOT NULL ORDER BY d.suspended_at,d.stripe_dispute_id LIMIT 1 FOR UPDATE;
    IF dispute_id IS NOT NULL THEN
      NEW.revoked_at:=coalesce(NEW.revoked_at,now());
      NEW.revoked_by_dispute_id:=dispute_id;
      UPDATE public.payment_disputes SET revoked_license_ids=array_append(revoked_license_ids,NEW.id)
        WHERE stripe_dispute_id=dispute_id AND NOT NEW.id=ANY(revoked_license_ids);
    END IF;
  END IF;
  RETURN NEW;
END $_$;
