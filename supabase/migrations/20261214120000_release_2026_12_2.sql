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
      'currency', prior.currency, 'status', t.status, 'totalRefunded', coalesce(t.refunded_amount, 0), 'refundedAt', prior.created_at);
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
  INSERT INTO public.transfer_refunds(transaction_id, amount, currency, request_tag, refunded_by, refund_request_id, reason)
    VALUES (t.id, v_amount, upper(t.currency), p_request_tag, p_admin_id, p_refund_request_id, note) RETURNING * INTO refund;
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
