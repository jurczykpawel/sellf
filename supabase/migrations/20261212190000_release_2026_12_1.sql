-- Sellf 2026.12.1
-- Requires the updater shipped with 2026.11.0 or later.
-- One file per release: fix packages append their area section below (CREATE OR REPLACE for functions).
SELECT 1;

-- ===== W390: one payment page per transfer order across browser tabs =====
-- A second tab whose Stripe replay returns the page the first tab is saving joins that page.
CREATE OR REPLACE FUNCTION public.attach_order_payment_session(p_attempt uuid,p_session_id text,p_url text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.order_payment_attempts SET stripe_session_id=p_session_id,checkout_url=p_url,status='open'
    WHERE id=p_attempt AND (status='opening' OR (status='open' AND stripe_session_id=p_session_id));
  IF NOT FOUND THEN RAISE EXCEPTION 'Attempt not opening' USING ERRCODE='22023'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.attach_order_payment_session(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.attach_order_payment_session(uuid,text,text) TO service_role;

-- ===== W389: a failed refund gives the order back once and reopens its approved request =====
-- Stripe redelivers refund events; the restore ran on every delivery that saw the failure, so access the
-- seller removed by hand after the first restore came back. payment_refunds.restored_at records the restore
-- of each failed refund; a later delivery leaves the order as the seller set it. The delivery whose own
-- full-refund revocation landed after that restore passes p_after_own_revocation to undo it.
-- The refund request whose approval made this failed refund (refund_request_id in the Stripe refund metadata)
-- returns to pending once: the money did not reach the buyer. Other requests of the order keep their state.
ALTER TABLE public.payment_refunds ADD COLUMN restored_at timestamptz;
ALTER TABLE public.payment_refunds ADD COLUMN request_reopened_at timestamptz;
DROP FUNCTION public.restore_order_after_failed_refund(uuid);
CREATE FUNCTION public.restore_order_after_failed_refund(p_transaction_id uuid, p_after_own_revocation boolean DEFAULT false,
  p_refund_id text DEFAULT NULL, p_refund_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.payment_transactions; r public.payment_refunds;
  previous_order text := current_setting('sellf.paid_order', true);
  product_set uuid[]; before jsonb; product uuid; term_end timestamptz; prior jsonb;
  claimant uuid; restored_access integer := 0; restored_licenses integer := 0; guest_restored boolean := false;
  reopened integer := 0;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('restored', false, 'reason', 'not_found'); END IF;
  IF t.status NOT IN ('completed', 'partially_refunded') OR t.amount <= 0 OR coalesce(t.refunded_amount, 0) >= t.amount
    OR t.refund_status IS NULL OR t.refund_status NOT IN ('failed', 'canceled') THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'refund_not_failed');
  END IF;
  SELECT * INTO r FROM public.payment_refunds WHERE stripe_refund_id = t.refund_id AND transaction_id = t.id FOR UPDATE;
  -- The request approved for THIS refund promised the money back; with the refund failed it awaits a new
  -- decision. Once per failed refund, so a later delivery leaves a renewed decision of the seller in place.
  IF FOUND AND r.status IN ('failed', 'canceled') AND r.request_reopened_at IS NULL
    AND p_refund_request_id IS NOT NULL AND p_refund_id IS NOT DISTINCT FROM t.refund_id THEN
    UPDATE public.refund_requests SET status = 'pending', admin_id = NULL, admin_response = NULL, processed_at = NULL,
      updated_at = now() WHERE id = p_refund_request_id AND transaction_id = t.id AND status = 'approved';
    GET DIAGNOSTICS reopened = ROW_COUNT;
    UPDATE public.payment_refunds SET request_reopened_at = now() WHERE stripe_refund_id = r.stripe_refund_id;
  END IF;
  IF r.stripe_refund_id IS NULL OR r.status NOT IN ('failed', 'canceled') OR r.amount + coalesce(t.refunded_amount, 0) < t.amount THEN
    RETURN jsonb_build_object('restored', false, 'reason', 'partial_refund', 'requestsReopened', reopened);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_disputes d WHERE d.transaction_id = t.id AND d.status <> 'won') THEN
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
    FOR product, term_end IN
      SELECT l.product_id, NULL::timestamptz FROM public.payment_line_items l
      WHERE l.transaction_id = t.id AND l.item_type = 'order_bump' AND l.product_id IS NOT NULL
        AND l.product_id IS DISTINCT FROM t.product_id ORDER BY l.product_id
    LOOP
      PERFORM public.grant_product_access_service_role(t.user_id, product, override_duration_days_param => (
        SELECT l.access_duration_override FROM public.payment_line_items l
        WHERE l.transaction_id = t.id AND l.product_id = product AND l.item_type = 'order_bump' LIMIT 1));
    END LOOP;
    -- A grant starts a new period; the order's own term decides how long the access lasts.
    FOREACH product IN ARRAY coalesce(product_set, '{}') LOOP
      term_end := public.order_access_expiry(t.id, t.user_id, product);
      prior := before -> product::text;
      UPDATE public.user_product_access a SET access_expires_at = CASE
          WHEN prior IS NULL THEN term_end
          WHEN prior->>'expiresAt' IS NULL OR term_end IS NULL THEN NULL
          ELSE greatest((prior->>'expiresAt')::timestamptz, term_end) END
        WHERE a.user_id = t.user_id AND a.product_id = product
          AND a.access_expires_at IS DISTINCT FROM CASE
            WHEN prior IS NULL THEN term_end
            WHEN prior->>'expiresAt' IS NULL OR term_end IS NULL THEN NULL
            ELSE greatest((prior->>'expiresAt')::timestamptz, term_end) END;
      IF EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = t.user_id AND a.product_id = product) THEN
        PERFORM public.record_order_access_term(t.user_id, product, NULL);
        IF prior IS NULL THEN restored_access := restored_access + 1; END IF;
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

  RETURN jsonb_build_object('restored', restored_access > 0 OR restored_licenses > 0 OR guest_restored,
    'access', restored_access, 'licenses', restored_licenses, 'guestPurchase', guest_restored, 'requestsReopened', reopened);
END $$;
REVOKE EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) TO service_role;

-- ===== W389: refund of an order paid by bank transfer, recorded by the seller =====
-- The seller sends the money back from the bank and confirms the amount in Sellf. The order becomes
-- partially_refunded/refunded under its row lock; the status triggers end access, guest claims, seats
-- and licenses as for a Stripe refund (release_transfer_access, revoke_terminal_order_licenses).
-- One transfer_refunds row per refund gives it an identity; the audit entry, the approved refund
-- request and the refund.issued outbox event commit in the same transaction.
-- p_request_tag identifies the caller's request: a repeated tag returns the recorded refund instead of
-- a second one (within p_window_seconds, or always when the window is NULL).
CREATE TABLE public.transfer_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.payment_transactions(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  request_tag text NOT NULL CHECK (length(request_tag) BETWEEN 1 AND 128),
  refunded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  refund_request_id uuid REFERENCES public.refund_requests(id) ON DELETE SET NULL,
  reason text CHECK (reason IS NULL OR length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transfer_refunds_transaction_tag_idx ON public.transfer_refunds(transaction_id, request_tag, created_at DESC);
CREATE INDEX transfer_refunds_refunded_by_idx ON public.transfer_refunds(refunded_by);
CREATE INDEX transfer_refunds_refund_request_id_idx ON public.transfer_refunds(refund_request_id);
ALTER TABLE public.transfer_refunds ENABLE ROW LEVEL SECURITY;
CREATE POLICY transfer_refunds_service ON public.transfer_refunds FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.transfer_refunds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.transfer_refunds TO service_role;

DO $$
DECLARE def text; added text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
    WHERE conname='business_events_event_type_check' AND conrelid='public.business_events'::regclass;
  IF def IS NULL OR def NOT LIKE '%])))' THEN RAISE EXCEPTION 'Unexpected business_events constraint'; END IF;
  SELECT string_agg(format(', %L::text', t),'') INTO added FROM unnest(ARRAY['refund.issued']) t
    WHERE position(quote_literal(t) IN def)=0;
  IF added IS NOT NULL THEN
    ALTER TABLE public.business_events DROP CONSTRAINT business_events_event_type_check;
    EXECUTE 'ALTER TABLE public.business_events ADD CONSTRAINT business_events_event_type_check '
      ||left(def,length(def)-4)||added||'])))';
  END IF;
END $$;

CREATE FUNCTION public.record_transfer_refund(
  p_transaction_id uuid, p_admin_id uuid, p_actor jsonb, p_source text, p_request_tag text,
  p_amount integer DEFAULT NULL, p_window_seconds integer DEFAULT NULL, p_reason text DEFAULT NULL, p_refund_request_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.payment_transactions; prior public.transfer_refunds; refund public.transfer_refunds;
  remaining numeric; refundable_before numeric; total numeric; next_status text; v_at timestamptz := now();
  note text := nullif(btrim(p_reason), ''); v_amount integer;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501'; END IF;
  IF p_admin_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RAISE EXCEPTION 'Administrator required' USING ERRCODE = '42501';
  END IF;
  IF (p_amount IS NOT NULL AND p_amount <= 0) OR p_source NOT IN ('admin', 'api', 'refund_request')
     OR p_request_tag IS NULL OR length(p_request_tag) NOT BETWEEN 1 AND 128
     OR (p_window_seconds IS NOT NULL AND p_window_seconds <= 0) OR length(note) > 1000
     OR (p_source = 'refund_request') IS DISTINCT FROM (p_refund_request_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid transfer refund' USING ERRCODE = '22023';
  END IF;
  PERFORM public.set_business_event_actor(p_actor);

  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'not_found'); END IF;
  IF t.payment_provider <> 'bank_transfer' OR t.stripe_payment_intent_id IS NOT NULL THEN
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
        'source', p_source, 'refund_request_id', p_refund_request_id, 'reason', note));
  PERFORM public.record_business_event('refund.issued', t.product_id, jsonb_build_object(
    'transactionId', t.id, 'transferRefundId', refund.id,
    'refund', jsonb_build_object('amount', v_amount, 'currency', refund.currency, 'reason', note,
      'previousRefundedAmount', refundable_before, 'totalRefunded', total, 'isFullRefund', next_status = 'refunded',
      'statusBefore', t.status, 'statusAfter', next_status, 'refundedAt', v_at,
      'initiatedByAdminId', p_admin_id, 'refundRequestId', p_refund_request_id, 'source', p_source)),
    'refund.issued:transfer:' || refund.id);
  RETURN jsonb_build_object('success', true, 'replayed', false, 'refundId', refund.id, 'amount', v_amount,
    'currency', refund.currency, 'status', next_status, 'statusBefore', t.status, 'totalRefunded', total, 'refundedAt', v_at);
END $$;
REVOKE EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid) TO service_role;

-- ===== W393a: a failed refund reopens its own request, whichever refund of the order came last =====
-- The request was looked up through the order's last refund, so a failure reported after a later refund of
-- the same order left the request approved. It is now found by the refund id of the delivery.
CREATE OR REPLACE FUNCTION public.restore_order_after_failed_refund(p_transaction_id uuid, p_after_own_revocation boolean DEFAULT false,
  p_refund_id text DEFAULT NULL, p_refund_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.payment_transactions; r public.payment_refunds; failed_refund public.payment_refunds;
  previous_order text := current_setting('sellf.paid_order', true);
  product_set uuid[]; before jsonb; product uuid; term_end timestamptz; prior jsonb;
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
  IF EXISTS (SELECT 1 FROM public.payment_disputes d WHERE d.transaction_id = t.id AND d.status <> 'won') THEN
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
    FOR product, term_end IN
      SELECT l.product_id, NULL::timestamptz FROM public.payment_line_items l
      WHERE l.transaction_id = t.id AND l.item_type = 'order_bump' AND l.product_id IS NOT NULL
        AND l.product_id IS DISTINCT FROM t.product_id ORDER BY l.product_id
    LOOP
      PERFORM public.grant_product_access_service_role(t.user_id, product, override_duration_days_param => (
        SELECT l.access_duration_override FROM public.payment_line_items l
        WHERE l.transaction_id = t.id AND l.product_id = product AND l.item_type = 'order_bump' LIMIT 1));
    END LOOP;
    -- A grant starts a new period; the order's own term decides how long the access lasts.
    FOREACH product IN ARRAY coalesce(product_set, '{}') LOOP
      term_end := public.order_access_expiry(t.id, t.user_id, product);
      prior := before -> product::text;
      UPDATE public.user_product_access a SET access_expires_at = CASE
          WHEN prior IS NULL THEN term_end
          WHEN prior->>'expiresAt' IS NULL OR term_end IS NULL THEN NULL
          ELSE greatest((prior->>'expiresAt')::timestamptz, term_end) END
        WHERE a.user_id = t.user_id AND a.product_id = product
          AND a.access_expires_at IS DISTINCT FROM CASE
            WHEN prior IS NULL THEN term_end
            WHEN prior->>'expiresAt' IS NULL OR term_end IS NULL THEN NULL
            ELSE greatest((prior->>'expiresAt')::timestamptz, term_end) END;
      IF EXISTS (SELECT 1 FROM public.user_product_access a WHERE a.user_id = t.user_id AND a.product_id = product) THEN
        PERFORM public.record_order_access_term(t.user_id, product, NULL);
        IF prior IS NULL THEN restored_access := restored_access + 1; END IF;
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

  RETURN jsonb_build_object('restored', restored_access > 0 OR restored_licenses > 0 OR guest_restored,
    'access', restored_access, 'licenses', restored_licenses, 'guestPurchase', guest_restored, 'requestsReopened', reopened);
END $$;
REVOKE EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_order_after_failed_refund(uuid, boolean, text, uuid) TO service_role;

-- ===== W393a: marking a transfer as paid names a closed order and a wrong amount by code =====
-- Both fell through to complete_offline_order, whose refusal is a sentence the panel cannot translate.
CREATE OR REPLACE FUNCTION public.admin_bank_transfer_order(p_id uuid,p_action text,p_amount numeric DEFAULT NULL,p_paid_at timestamptz DEFAULT NULL,
  p_reason text DEFAULT NULL,p_actor uuid DEFAULT NULL,p_accept_cancelled boolean DEFAULT false,p_accept_oversold boolean DEFAULT false)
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
        jsonb_build_object('action','order.reopened','transaction_id',p_id,'previous_status','cancelled','amount',tx.amount,'reason',p_reason,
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
      VALUES('payment_transactions','UPDATE',p_actor,p_actor,jsonb_build_object('action',p_action,'transaction_id',p_id));
  END IF;
  RETURN result;
END $$;
REVOKE EXECUTE ON FUNCTION public.admin_bank_transfer_order(uuid,text,numeric,timestamptz,text,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bank_transfer_order(uuid,text,numeric,timestamptz,text,uuid,boolean,boolean) TO service_role;

-- ===== W393a: coupon redemptions record the discount the order received =====
-- The discount is read from the order's saved lines (list total minus discounted total, in major units).
-- Orders without saved discounted totals (completed before saved pricing) keep 0: their lines hold only
-- the price paid, so the discount cannot be reconstructed.
CREATE OR REPLACE FUNCTION public._order_coupon_discount(p_transaction_id uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(sum(greatest(li.total_price - li.discounted_total, 0)), 0)
  FROM public.payment_line_items li
  WHERE li.transaction_id = p_transaction_id AND li.discounted_total IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public._order_coupon_discount(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._order_coupon_discount(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._redeem_coupon_for_order(
  coupon_id_param uuid, current_user_id uuid, existing_user_id uuid,
  customer_email_param text, transaction_id_var uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  tx public.payment_transactions%ROWTYPE;
  reservation jsonb;
  coupon_error text;
BEGIN
    IF coupon_id_param IS NOT NULL THEN
      SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id = transaction_id_var;
      PERFORM 1 FROM public.coupons WHERE id = coupon_id_param FOR UPDATE;
      IF tx.payment_provider = 'stripe' AND NOT EXISTS (
        SELECT 1 FROM public.coupon_reservations
        WHERE coupon_id = coupon_id_param AND customer_email = customer_email_param AND expires_at > now()
      ) THEN
        reservation := public._reserve_coupon(coupon_id_param, tx.product_id, customer_email_param, tx.currency);
        IF NOT coalesce((reservation->>'valid')::boolean, false)
          OR (reservation->>'id')::uuid IS DISTINCT FROM coupon_id_param THEN
          coupon_error := left(coalesce(reservation->>'error', 'Coupon is not available for this order'), 200);
          UPDATE public.payment_transactions
            SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('coupon_not_redeemed', coupon_error)
            WHERE id = tx.id;
          PERFORM public._record_payment_reconciliation(tx.id, 'coupon_not_redeemed',
            jsonb_build_object('coupon_error', coupon_error, 'coupon_id', coupon_id_param));
          RETURN;
        END IF;
      END IF;

      DELETE FROM public.coupon_reservations
      WHERE coupon_id = coupon_id_param
        AND customer_email = customer_email_param
        AND expires_at > NOW();

      IF NOT FOUND THEN
        RAISE EXCEPTION 'No valid coupon reservation found. Coupon may have expired or reached limit.';
      END IF;

      UPDATE public.coupons
      SET current_usage_count = COALESCE(current_usage_count, 0) + 1
      WHERE id = coupon_id_param
        AND (tx.payment_provider = 'stripe' OR is_active = true)
        AND (usage_limit_global IS NULL OR COALESCE(current_usage_count, 0) < usage_limit_global);

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Coupon limit reached despite reservation (system error)';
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
REVOKE ALL ON FUNCTION public._redeem_coupon_for_order(uuid,uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._redeem_coupon_for_order(uuid,uuid,uuid,text,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._reopen_cancelled_transfer(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tx public.payment_transactions%ROWTYPE;
BEGIN
  SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id=p_id;
  IF tx.coupon_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.coupon_redemptions WHERE transaction_id=tx.id) THEN
    INSERT INTO public.coupon_redemptions(coupon_id,user_id,customer_email,transaction_id,discount_amount)
      VALUES(tx.coupon_id,tx.user_id,tx.customer_email,tx.id,public._order_coupon_discount(tx.id));
    UPDATE public.coupons SET current_usage_count=coalesce(current_usage_count,0)+1 WHERE id=tx.coupon_id;
  END IF;
  UPDATE public.payment_transactions SET status='awaiting_payment',cancel_reason=NULL,access_terms='{}'::jsonb,
    metadata=coalesce(metadata,'{}')||'{"access_on_placement":false}'::jsonb WHERE id=tx.id;
END $$;
REVOKE ALL ON FUNCTION public._reopen_cancelled_transfer(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public._reopen_cancelled_transfer(uuid) TO service_role;

-- Redemptions already saved with 0 for orders whose lines carry the discount get the real amount.
UPDATE public.coupon_redemptions r
SET discount_amount = public._order_coupon_discount(r.transaction_id)
WHERE r.discount_amount = 0 AND r.transaction_id IS NOT NULL
  AND public._order_coupon_discount(r.transaction_id) > 0;
