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
-- p_reason is the refund reason from the list (as for a Stripe refund) and goes to refund.issued; the
-- seller's p_note answers the refund request and stays with the order and the audit entry.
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
  p_amount integer DEFAULT NULL, p_window_seconds integer DEFAULT NULL, p_note text DEFAULT NULL, p_refund_request_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  t public.payment_transactions; prior public.transfer_refunds; refund public.transfer_refunds;
  remaining numeric; refundable_before numeric; total numeric; next_status text; v_at timestamptz := now();
  note text := coalesce(nullif(btrim(p_note), ''), p_reason); v_amount integer;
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
REVOKE EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_transfer_refund(uuid, uuid, jsonb, text, text, integer, integer, text, uuid, text) TO service_role;

-- ===== W391: licenses, access and order mails =====
-- access.* of a bundle component names the order through the components that order granted (its
-- saved snapshot), so a refund still reports the refunded order and revocationReason=refund after the
-- bundle's composition changed (E3-B5).
CREATE OR REPLACE FUNCTION public.capture_business_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  previous jsonb := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  context jsonb := coalesce(nullif(current_setting('sellf.event_context',true),'')::jsonb,'{}');
  actor jsonb; payload jsonb; product jsonb; orders jsonb; tx public.payment_transactions;
  pid uuid; uid uuid; email text; event text; reason text; before_status text; after_status text; key text; session public.product_sessions;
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
    SELECT u.email INTO email FROM auth.users u WHERE u.id=uid;
    SELECT jsonb_agg(jsonb_build_object('id',t.id,'orderNumber',t.order_number) ORDER BY t.created_at DESC,t.id) INTO orders FROM public.payment_transactions t
      WHERE t.id=(r->>'transfer_transaction_id')::uuid OR (t.status IN ('completed','partially_refunded','refunded','disputed') AND
        (t.product_id=pid OR pid IN (SELECT public.order_granted_components(t.id))
          OR EXISTS(SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id=t.id AND (l.product_id=pid OR EXISTS(SELECT 1 FROM public.bundle_items b WHERE b.bundle_product_id=l.product_id AND b.component_product_id=pid))))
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
      'sourceOrder',CASE WHEN jsonb_array_length(orders)=1 THEN orders->0 ELSE NULL END,'sourceOrders',coalesce(orders,'[]'),
      'accessGrantedAt',r->'access_granted_at','accessExpiresAt',r->'access_expires_at',
      'access',jsonb_build_object('id',r->'id','grantedAt',r->'access_granted_at','expiresAt',r->'access_expires_at',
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

-- A grant carries at most one active license. After a manual revocation a repeated grant issues the next
-- license under its own order identity (access_<grant>.<n>), so the revocation list keeps the revoked key
-- revoked and leaves the new one valid; the revoked license stays in the history (E3-B4).
ALTER TABLE public.issued_licenses DROP CONSTRAINT issued_licenses_access_grant_id_key;
CREATE UNIQUE INDEX issued_licenses_active_access_grant ON public.issued_licenses(access_grant_id)
  WHERE access_grant_id IS NOT NULL AND revoked_at IS NULL;
CREATE INDEX issued_licenses_access_grant_idx ON public.issued_licenses(access_grant_id)
  WHERE access_grant_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.bind_access_license() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE a public.user_product_access;
BEGIN
  IF NEW.access_grant_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO a FROM public.user_product_access WHERE id = NEW.access_grant_id FOR UPDATE;
  IF NOT FOUND OR NOT a.license_requested OR a.user_id IS DISTINCT FROM NEW.user_id
    OR a.product_id IS DISTINCT FROM NEW.product_id
    OR NEW.order_id !~ ('^access_' || a.id::text || '(\.[1-9][0-9]{0,8})?$') THEN
    RAISE EXCEPTION 'Access grant is not available for license issuance';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bind_access_license() FROM PUBLIC, anon, authenticated;

-- Revoking access revokes every license the grant carried. A changed access end saves the grant's active
-- license re-signed by the caller (p_values.grant_license) in the same transaction as the access change
-- (R-1); capture_license_expiry_updated then emits license.updated. A license changed in the meantime
-- rejects the whole change (40001), so the caller can repeat it with the current key.
CREATE OR REPLACE FUNCTION public.mutate_access(p_action text, p_user_id uuid, p_product_id uuid DEFAULT NULL, p_access_id uuid DEFAULT NULL, p_values jsonb DEFAULT '{}', p_actor jsonb DEFAULT '{}')
RETURNS SETOF public.user_product_access LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE previous text := current_setting('sellf.grant_source', true); a public.user_product_access;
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
    IF renewal IS NOT NULL THEN
      -- license.updated: emitted by capture_license_expiry_updated for the new expires_at.
      UPDATE public.issued_licenses l SET license_key = renewal->>'license_key', kid = renewal->>'kid',
          expires_at = (renewal->>'expires_at')::timestamptz
        WHERE l.id = (renewal->>'id')::uuid AND l.access_grant_id = a.id AND l.revoked_at IS NULL
          AND l.license_key = renewal->>'previous_key';
      IF NOT FOUND THEN RAISE EXCEPTION 'Access license changed meanwhile' USING ERRCODE='40001'; END IF;
    END IF;
    RETURN NEXT a;
  END LOOP;
  PERFORM set_config('sellf.grant_source', coalesce(previous, ''), true);
END $$;
REVOKE ALL ON FUNCTION public.mutate_access(text,uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_access(text,uuid,uuid,uuid,jsonb,jsonb) TO service_role;

-- ===== W391f: license and access follow-ups =====
-- access.* names an order for a component only when that order granted it: through the components the
-- order recorded (order_granted_components), never through a bundle's current composition (P3-3).
-- A bundle bought as an order bump grants its components like the order's own bundle, to a signed-in
-- buyer, a guest claiming later and a transfer buyer alike: every order line goes through
-- grant_product_and_bundle_components, which records the components a bump bundle grants (one record per
-- bundle of the order) and grants them from that record again later, so a refund, dispute or restore acts
-- on the same set (W391fr P3-B).
ALTER TABLE public.order_bundle_components DROP CONSTRAINT order_bundle_components_pkey;
ALTER TABLE public.order_bundle_components ADD CONSTRAINT order_bundle_components_pkey
  PRIMARY KEY (transaction_id, bundle_product_id, component_product_id);
CREATE OR REPLACE FUNCTION public.capture_business_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r jsonb := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  previous jsonb := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  context jsonb := coalesce(nullif(current_setting('sellf.event_context',true),'')::jsonb,'{}');
  actor jsonb; payload jsonb; product jsonb; orders jsonb; tx public.payment_transactions;
  pid uuid; uid uuid; email text; event text; reason text; before_status text; after_status text; key text; session public.product_sessions;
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
      'sourceOrder',CASE WHEN jsonb_array_length(orders)=1 THEN orders->0 ELSE NULL END,'sourceOrders',coalesce(orders,'[]'),
      'accessGrantedAt',r->'access_granted_at','accessExpiresAt',r->'access_expires_at',
      'access',jsonb_build_object('id',r->'id','grantedAt',r->'access_granted_at','expiresAt',r->'access_expires_at',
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

CREATE OR REPLACE FUNCTION public.grant_product_and_bundle_components(user_id_param uuid, product_id_param uuid, override_duration_days_param integer DEFAULT NULL, transaction_id_param uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_paid_order text := current_setting('sellf.paid_order', true);
  is_bundle_var boolean;
  order_scoped boolean;
  line_recorded boolean;
  comp_rec record;
  comp_result jsonb;
  granted integer := 0;
BEGIN
  PERFORM set_config('sellf.paid_order', coalesce(transaction_id_param::text, ''), true);
  PERFORM public.grant_product_access_service_role(
    user_id_param, product_id_param, override_duration_days_param => override_duration_days_param
  );
  granted := granted + 1;

  SELECT is_bundle INTO is_bundle_var FROM public.products WHERE id = product_id_param;
  IF is_bundle_var IS TRUE THEN
    order_scoped := transaction_id_param IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.payment_transactions WHERE id = transaction_id_param AND product_id = product_id_param);
    -- A bundle on another line of the order (an order bump) grants what the order recorded when it
    -- completed (snapshot_order_bundle_components); components added to the bundle later are not part of it.
    IF transaction_id_param IS NOT NULL THEN
      PERFORM public.snapshot_order_bundle_components(transaction_id_param);
    END IF;
    line_recorded := NOT order_scoped AND transaction_id_param IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.payment_transactions WHERE id = transaction_id_param AND bundle_components_recorded_at IS NOT NULL);
    FOR comp_rec IN
      SELECT DISTINCT c.component_product_id FROM (
        SELECT g AS component_product_id FROM public.order_granted_components(transaction_id_param) g WHERE order_scoped
        UNION ALL
        SELECT o.component_product_id FROM public.order_bundle_components o
          WHERE line_recorded AND o.transaction_id = transaction_id_param AND o.bundle_product_id = product_id_param
        UNION ALL
        SELECT b.component_product_id FROM public.bundle_items b WHERE NOT order_scoped AND NOT line_recorded AND b.bundle_product_id = product_id_param
      ) c
      ORDER BY c.component_product_id
    LOOP
      -- One order grants a component once, also when two of its bundles contain it: the term this order
      -- recorded for the current access stands (the same term a restore after a failed refund gives back).
      CONTINUE WHEN transaction_id_param IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.payment_transactions t JOIN public.user_product_access a
          ON a.user_id = user_id_param AND a.product_id = comp_rec.component_product_id
        WHERE t.id = transaction_id_param
          AND (t.access_terms->(user_id_param::text || ':' || comp_rec.component_product_id::text)->>'grantVersion')::integer = a.version);
      BEGIN
        -- Grants the component regardless of is_active (an inactive component is a SUCCESS).
        comp_result := public.grant_bundle_component_access(user_id_param, comp_rec.component_product_id);
        IF COALESCE((comp_result->>'success')::boolean, false) THEN
          granted := granted + 1;
        ELSE
          BEGIN
            PERFORM public.log_admin_action(
              'bundle_component_grant_failure', 'bundle_items', product_id_param::text,
              jsonb_build_object('severity', 'ERROR', 'user_id', user_id_param,
                'component_product_id', comp_rec.component_product_id,
                'error', comp_result->>'error',
                'function_name', 'grant_product_and_bundle_components')
            );
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- One bad component must not block the rest of the bundle; logging can never escape this loop.
        BEGIN
          PERFORM public.log_admin_action(
            'bundle_component_grant_failure', 'bundle_items', product_id_param::text,
            jsonb_build_object('severity', 'ERROR', 'user_id', user_id_param,
              'component_product_id', comp_rec.component_product_id,
              'error_code', SQLSTATE, 'error_message', SQLERRM,
              'function_name', 'grant_product_and_bundle_components')
          );
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
      END;
    END LOOP;
  END IF;

  PERFORM set_config('sellf.paid_order', coalesce(previous_paid_order, ''), true);
  RETURN jsonb_build_object('success', true, 'granted', granted);
END $$;

-- Every order bump line goes through grant_product_and_bundle_components (P3-B).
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
    WHERE gp.customer_email=email AND gp.claimed_by_user_id IS NULL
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
  IF tx.pricing_snapshot_version IS NULL THEN PERFORM public.increment_sale_quantity_sold(tx.product_id);
  ELSE
    FOR line IN SELECT product_id,quantity FROM public.payment_line_items WHERE transaction_id=tx.id ORDER BY product_id LOOP
      PERFORM public.increment_sale_quantity_sold(line.product_id,line.quantity);
    END LOOP;
  END IF;
  IF tx.payment_provider='bank_transfer' AND coalesce((tx.metadata->>'access_on_placement')::boolean,false) THEN
    PERFORM public.settle_transfer_product_access(tx.id); RETURN jsonb_build_object('success',true,'access_granted',true); END IF;
  IF jsonb_typeof(tx.order_details->'participants'->'people')='array' THEN
    INSERT INTO public.guest_purchases(customer_email,product_id,transaction_amount,session_id,transaction_id)
    SELECT DISTINCT lower(btrim(person->>'email')),li.product_id,0,NULL,tx.id
    FROM jsonb_array_elements(tx.order_details->'participants'->'people') person CROSS JOIN public.payment_line_items li
    WHERE li.transaction_id=tx.id AND li.item_type='order_bump' AND public.validate_email_format(lower(btrim(person->>'email')))
      AND lower(btrim(person->>'email'))<>lower(tx.customer_email) ON CONFLICT DO NOTHING;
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
        COALESCE(ob.bump_price, p.price) as price,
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
          COALESCE(ob.bump_price, p.price) as price,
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

-- restore_order_after_failed_refund grants bump bundles with their components (grant_product_and_bundle_components):
-- its single current definition is in the W393a section below.

CREATE OR REPLACE FUNCTION public.settle_transfer_product_access(p_transaction_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE tx public.payment_transactions; recipient record;
  previous_payment text := current_setting('sellf.transfer_payment', true);
  previous_order text := current_setting('sellf.paid_order', true);
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO STRICT tx FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF tx.status <> 'completed' OR tx.payment_provider <> 'bank_transfer' THEN RETURN; END IF;
  PERFORM set_config('sellf.transfer_payment', tx.id::text, true);
  PERFORM set_config('sellf.paid_order', tx.id::text, true);
  FOR recipient IN
    SELECT tx.user_id AS buyer, tx.product_id AS product, NULL::integer AS duration
    UNION
    SELECT tx.user_id, l.product_id, l.access_duration_override FROM public.payment_line_items l
      WHERE l.transaction_id = tx.id AND l.item_type = 'order_bump'
    UNION
    SELECT g.claimed_by_user_id, g.product_id, l.access_duration_override FROM public.guest_purchases g
      LEFT JOIN public.payment_line_items l ON l.transaction_id = tx.id AND l.product_id = g.product_id AND l.item_type = 'order_bump'
      WHERE g.transaction_id = tx.id AND g.claimed_by_user_id IS NOT NULL
    ORDER BY 1, 2, 3
  LOOP
    IF recipient.buyer IS NOT NULL THEN
      PERFORM public.grant_product_and_bundle_components(recipient.buyer, recipient.product, recipient.duration, tx.id);
    END IF;
  END LOOP;
  PERFORM set_config('sellf.transfer_payment', coalesce(previous_payment, ''), true);
  PERFORM set_config('sellf.paid_order', coalesce(previous_order, ''), true);
END $$;

-- A new end date makes an announced expiry pending again, whoever changes it (an extended manual grant,
-- a subscription end): the license announces license.expired once per end date it reaches (P2-2).
CREATE OR REPLACE FUNCTION public.reset_license_expiry_notice() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN NEW.expiry_notified_at := NULL; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reset_license_expiry_notice() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER reset_license_expiry_notice BEFORE UPDATE OF expires_at ON public.issued_licenses
  FOR EACH ROW EXECUTE FUNCTION public.reset_license_expiry_notice();

CREATE OR REPLACE FUNCTION public.capture_expired_licenses() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE count integer;
BEGIN
  WITH lapsed AS (
    UPDATE public.issued_licenses l SET expiry_notified_at=now() WHERE l.id IN (
      SELECT id FROM public.issued_licenses WHERE expires_at<=now() AND revoked_at IS NULL AND expiry_notified_at IS NULL
      ORDER BY expires_at FOR UPDATE SKIP LOCKED LIMIT 100) RETURNING l.*
  ) INSERT INTO public.business_events(event_type,product_id,payload,deduplication_key)
    SELECT 'license.expired',lapsed.product_id,jsonb_build_object('licenseRow',public.license_event_snapshot(lapsed)),
      'license.expired:'||lapsed.id||':'||lapsed.expires_at FROM lapsed
    ON CONFLICT(deduplication_key) DO NOTHING;
  GET DIAGNOSTICS count=ROW_COUNT; RETURN count;
END $$;

-- An earlier access end replaces the grant's license instead of re-signing it (P2-1): the caller signs the
-- new key under the next order identity (p_values.grant_license.order_id); the old license is revoked
-- (license.revoked, its order on the revocation list, since its key verifies offline until its own end) and
-- the new one is saved (license.issued), in the same transaction as the access change. A later end keeps
-- re-signing the same license (license.updated). A license changed in the meantime rejects the whole change
-- with PT409 (HTTP 409, which PostgREST answers at once instead of retrying the same stale key as it does
-- for 40001), so the caller can repeat it with the current key.
CREATE OR REPLACE FUNCTION public.mutate_access(p_action text, p_user_id uuid, p_product_id uuid DEFAULT NULL, p_access_id uuid DEFAULT NULL, p_values jsonb DEFAULT '{}', p_actor jsonb DEFAULT '{}')
RETURNS SETOF public.user_product_access LANGUAGE plpgsql SET search_path = '' AS $$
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

-- A bundle bought as an order bump is part of the order as it was composed when the order completed,
-- like the main bundle: the order records its components then (an empty bundle records none), and every
-- later grant (guest claim, transfer settlement, restore) gives exactly those.
CREATE OR REPLACE FUNCTION public.snapshot_order_bundle_components(p_transaction_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE tx public.payment_transactions;
BEGIN
  SELECT * INTO tx FROM public.payment_transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND OR tx.bundle_components_recorded_at IS NOT NULL OR NOT EXISTS (
    SELECT 1 FROM public.products p WHERE p.is_bundle AND (p.id = tx.product_id OR p.id IN (
      SELECT l.product_id FROM public.payment_line_items l WHERE l.transaction_id = tx.id AND l.item_type = 'order_bump'))) THEN
    RETURN;
  END IF;
  INSERT INTO public.order_bundle_components (transaction_id, component_product_id, bundle_product_id)
  SELECT tx.id, b.component_product_id, b.bundle_product_id
  FROM public.bundle_items b
  WHERE b.bundle_product_id = tx.product_id OR b.bundle_product_id IN (
    SELECT l.product_id FROM public.payment_line_items l WHERE l.transaction_id = tx.id AND l.item_type = 'order_bump')
  ON CONFLICT DO NOTHING;
  UPDATE public.payment_transactions SET bundle_components_recorded_at = now() WHERE id = tx.id;
END $$;

-- An order completed when it was saved gets its add-on lines afterwards: each bundle line is recorded as it arrives.
CREATE OR REPLACE FUNCTION public.record_order_bump_bundle_components() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.item_type = 'order_bump' AND EXISTS (SELECT 1 FROM public.products WHERE id = NEW.product_id AND is_bundle)
    AND EXISTS (SELECT 1 FROM public.payment_transactions t WHERE t.id = NEW.transaction_id AND (t.status = 'completed'
      OR (t.status = 'awaiting_payment' AND coalesce((t.metadata->>'access_on_placement')::boolean, false)))) THEN
    IF EXISTS (SELECT 1 FROM public.payment_transactions WHERE id = NEW.transaction_id AND bundle_components_recorded_at IS NULL) THEN
      PERFORM public.snapshot_order_bundle_components(NEW.transaction_id);
    ELSE
      INSERT INTO public.order_bundle_components (transaction_id, component_product_id, bundle_product_id)
      SELECT NEW.transaction_id, b.component_product_id, b.bundle_product_id
      FROM public.bundle_items b WHERE b.bundle_product_id = NEW.product_id
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.record_order_bump_bundle_components() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER record_order_bump_bundle_components AFTER INSERT ON public.payment_line_items
  FOR EACH ROW EXECUTE FUNCTION public.record_order_bump_bundle_components();

-- Orders completed before this release: their add-on bundles are recorded as composed now. So are orders that
-- 2026.12.0 already marked recorded (main bundle) whatever their status: a cancelled transfer reopened later
-- grants from the record only.
DROP TABLE IF EXISTS w391f_bump_bundle_orders;
CREATE TEMP TABLE w391f_bump_bundle_orders ON COMMIT DROP AS
SELECT DISTINCT t.id FROM public.payment_transactions t
JOIN public.payment_line_items l ON l.transaction_id = t.id AND l.item_type = 'order_bump'
JOIN public.products p ON p.id = l.product_id AND p.is_bundle
WHERE t.status IN ('completed', 'partially_refunded', 'refunded', 'disputed')
  OR (t.status = 'awaiting_payment' AND coalesce((t.metadata->>'access_on_placement')::boolean, false))
  OR t.bundle_components_recorded_at IS NOT NULL;
INSERT INTO public.order_bundle_components (transaction_id, component_product_id, bundle_product_id)
SELECT l.transaction_id, b.component_product_id, b.bundle_product_id
FROM w391f_bump_bundle_orders o
JOIN public.payment_line_items l ON l.transaction_id = o.id AND l.item_type = 'order_bump'
JOIN public.bundle_items b ON b.bundle_product_id = l.product_id
WHERE NOT EXISTS (SELECT 1 FROM public.order_bundle_components r
  WHERE r.transaction_id = l.transaction_id AND r.bundle_product_id = l.product_id)
ON CONFLICT DO NOTHING;
INSERT INTO public.order_bundle_components (transaction_id, component_product_id, bundle_product_id)
SELECT t.id, b.component_product_id, b.bundle_product_id
FROM w391f_bump_bundle_orders o JOIN public.payment_transactions t ON t.id = o.id
JOIN public.bundle_items b ON b.bundle_product_id = t.product_id
WHERE t.bundle_components_recorded_at IS NULL
ON CONFLICT DO NOTHING;
UPDATE public.payment_transactions t SET bundle_components_recorded_at = now()
FROM w391f_bump_bundle_orders o WHERE t.id = o.id AND t.bundle_components_recorded_at IS NULL;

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
      PERFORM public.grant_product_and_bundle_components(t.user_id, product, (
        SELECT l.access_duration_override FROM public.payment_line_items l
        WHERE l.transaction_id = t.id AND l.product_id = product AND l.item_type = 'order_bump' LIMIT 1), t.id);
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

-- ===== W393b: an archived product keeps its bundle shape until it is restored =====
-- Purchases without a snapshot read bundle_items of the archived bundle, so neither the
-- composition nor is_bundle changes while the product is in the archive.
CREATE OR REPLACE FUNCTION public.keep_archived_bundle_shape() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.archived_at IS NOT NULL AND NEW.archived_at IS NOT NULL AND NEW.is_bundle IS DISTINCT FROM OLD.is_bundle THEN
    RAISE EXCEPTION 'Restore the bundle from the archive before editing its contents' USING ERRCODE = '55000', DETAIL = 'bundle_archived';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.keep_archived_bundle_shape() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_archived_bundle_shape() TO service_role;
DROP TRIGGER IF EXISTS keep_archived_bundle_shape ON public.products;
CREATE TRIGGER keep_archived_bundle_shape BEFORE UPDATE OF is_bundle ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.keep_archived_bundle_shape();

-- ===== W393b: the seller resets the count of units sold at the sale price =====
-- The count gates sale_quantity_limit; a reset starts a new sale allowance. The change and its
-- audit entry commit together; the previous value is returned for the panel.
CREATE OR REPLACE FUNCTION public.reset_sale_quantity_sold(p_product_id uuid, p_performed_by uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
  INSERT INTO public.audit_log (table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES ('products', 'UPDATE', p_performed_by, p_performed_by,
    jsonb_build_object('action', 'product.sale_counter.reset', 'product_id', p_product_id, 'sale_quantity_sold', coalesce(v_previous, 0)),
    jsonb_build_object('action', 'product.sale_counter.reset', 'product_id', p_product_id, 'sale_quantity_sold', 0));
  RETURN coalesce(v_previous, 0);
END $$;
REVOKE ALL ON FUNCTION public.reset_sale_quantity_sold(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_sale_quantity_sold(uuid, uuid) TO service_role;

-- ===== W393c: the admin confirms the Supabase Auth mail templates of a release =====
-- The updater cannot change Supabase Auth templates (project configuration, not the database), and
-- Sellf cannot read them without a Management API token. The dashboard shows the templates to paste
-- until the admin confirms them; the confirmed release is stored in shop_config.custom_settings
-- (auth_email_templates_version) with an audit entry in the same transaction, like
-- set_invoice_recipient_enabled: a refused entry saves nothing.
-- @see admin-panel/src/lib/auth/auth-email-templates.ts
CREATE OR REPLACE FUNCTION public.confirm_auth_email_templates(
  p_version TEXT,
  p_performed_by UUID,
  p_details JSONB DEFAULT '{}'::jsonb
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.shop_config;
  v_previous TEXT;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_version IS NULL OR p_version !~ '^[0-9]{4}\.[0-9]{1,2}\.[0-9]+$' OR p_performed_by IS NULL
     OR (p_details IS NOT NULL AND jsonb_typeof(p_details) <> 'object') THEN
    RAISE EXCEPTION 'Invalid confirmation' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.shop_config DEFAULT VALUES ON CONFLICT DO NOTHING;
  SELECT * INTO v_row FROM public.shop_config LIMIT 1 FOR UPDATE;

  v_previous := CASE WHEN jsonb_typeof(v_row.custom_settings -> 'auth_email_templates_version') = 'string'
    THEN v_row.custom_settings ->> 'auth_email_templates_version' END;

  UPDATE public.shop_config
  SET custom_settings = jsonb_set(
        CASE WHEN jsonb_typeof(custom_settings) = 'object' THEN custom_settings ELSE '{}'::jsonb END,
        '{auth_email_templates_version}', to_jsonb(p_version), true),
      updated_at = now()
  WHERE id = v_row.id;

  INSERT INTO public.audit_log (table_name, operation, user_id, performed_by, old_values, new_values)
  VALUES (
    'shop_config', 'UPDATE', p_performed_by, p_performed_by,
    jsonb_build_object('auth_email_templates_version', v_previous),
    coalesce(p_details, '{}'::jsonb) || jsonb_build_object('auth_email_templates_version', p_version)
  );

  RETURN v_previous;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.confirm_auth_email_templates(TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_auth_email_templates(TEXT, UUID, JSONB) TO service_role;

-- ===== W395: a dispute of one of two paid orders suspends only what that payment gave =====
-- The sources that keep a product besides one order (another paid order, a subscription, another
-- bundle, an independent grant) are counted in one place: a refund keeps the product while one of
-- them lasts, and a dispute of the order suspends the access only when none of them does.
CREATE FUNCTION public.access_sources_besides_order(p_transaction_id uuid, p_user_id uuid, p_product_id uuid)
  RETURNS TABLE(remaining integer, permanent boolean, expires timestamptz)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE t public.payment_transactions; current_access public.user_product_access;
BEGIN
  IF (select auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.payment_transactions WHERE id = p_transaction_id;
  SELECT * INTO current_access FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  IF t.id IS NULL OR current_access.id IS NULL THEN
    RETURN QUERY SELECT 0, NULL::boolean, NULL::timestamptz; RETURN;
  END IF;
  RETURN QUERY WITH sources AS (
    SELECT (current_access.independent_access->>'expiresAt')::timestamptz AS ends_at
    WHERE current_access.independent_access IS NOT NULL
    UNION ALL
    SELECT public.order_access_expiry(o.id, p_user_id, p_product_id) AS ends_at
    FROM public.payment_transactions o
    WHERE o.id <> t.id AND o.subscription_id IS NULL
      AND (o.status IN ('completed', 'partially_refunded')
        OR (o.status = 'awaiting_payment' AND coalesce((o.metadata->>'access_on_placement')::boolean, false)
          AND (o.access_terms ? (p_user_id::text || ':' || p_product_id::text) OR current_access.transfer_transaction_id = o.id)))
      AND (o.amount = 0 OR coalesce(o.refunded_amount, 0) < o.amount)
      AND (o.user_id = p_user_id OR EXISTS (
        SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id = p_user_id
          AND (g.transaction_id = o.id OR (g.transaction_id IS NULL AND g.session_id = o.session_id))))
      AND (o.product_id = p_product_id
        OR EXISTS (SELECT 1 FROM public.payment_line_items l WHERE l.transaction_id = o.id AND l.product_id = p_product_id)
        OR p_product_id IN (SELECT public.order_granted_components(o.id))
        OR o.access_terms ? (p_user_id::text || ':' || p_product_id::text)
        OR current_access.transfer_transaction_id = o.id)
    UNION ALL
    SELECT CASE WHEN s.status = 'canceled' THEN s.paid_access_expires_at ELSE NULL END
    FROM public.subscriptions s WHERE s.user_id = p_user_id AND s.product_id = p_product_id
      AND s.id IS DISTINCT FROM t.subscription_id
      AND ((s.status IN ('active', 'trialing', 'past_due') AND (s.current_period_end IS NULL OR s.current_period_end > now()))
        OR (s.status = 'canceled' AND s.paid_access_expires_at > now()))
    UNION ALL
    SELECT least(CASE WHEN t.access_terms ? (p_user_id::text || ':' || other.product_id::text)
      THEN (other.independent_access->>'expiresAt')::timestamptz ELSE other.access_expires_at END,
      CASE WHEN component.auto_grant_duration_days IS NULL THEN NULL
      ELSE coalesce((other.independent_access->>'grantedAt')::timestamptz, other.access_granted_at)
        + make_interval(days => component.auto_grant_duration_days) END)
    FROM public.user_product_access other
    JOIN public.bundle_items b ON b.bundle_product_id = other.product_id
    JOIN public.products component ON component.id = b.component_product_id
    WHERE other.user_id = p_user_id AND other.product_id IS DISTINCT FROM t.product_id
      AND b.component_product_id = p_product_id
      AND (other.independent_access IS NOT NULL
        OR NOT (t.access_terms ? (p_user_id::text || ':' || other.product_id::text)))
      AND NOT EXISTS (
        SELECT 1 FROM public.payment_transactions o WHERE o.product_id = other.product_id
          AND (o.status IN ('completed', 'partially_refunded', 'disputed')
            OR (o.status = 'awaiting_payment' AND coalesce((o.metadata->>'access_on_placement')::boolean, false)))
          AND (o.user_id = p_user_id OR EXISTS (
            SELECT 1 FROM public.guest_purchases g WHERE g.claimed_by_user_id = p_user_id
              AND (g.transaction_id = o.id OR (g.transaction_id IS NULL AND g.session_id = o.session_id)))))
  )
  SELECT count(*)::integer, bool_or(ends_at IS NULL), max(ends_at)
  FROM sources WHERE ends_at IS NULL OR ends_at > now();
END $$;
REVOKE EXECUTE ON FUNCTION public.access_sources_besides_order(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.access_sources_besides_order(uuid, uuid, uuid) TO service_role;

-- Open disputes of other orders whose record of this access still matches it (the test a won dispute applies).
CREATE FUNCTION public.disputes_holding_access(p_access_id uuid, p_except text) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(array_agg(d.stripe_dispute_id ORDER BY d.stripe_dispute_id), '{}')
  FROM public.payment_disputes d JOIN public.user_product_access a ON a.id = p_access_id
  WHERE NOT d.closed AND d.status <> 'won' AND d.stripe_dispute_id IS DISTINCT FROM p_except
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.account_access) i WHERE i->>'id' = p_access_id::text
      AND (a.access_expires_at = d.suspended_at OR ((i->>'retainedVersion')::integer = a.version
        AND a.access_expires_at IS NOT DISTINCT FROM (i->>'retainedExpiresAt')::timestamptz)));
$$;
REVOKE EXECUTE ON FUNCTION public.disputes_holding_access(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- After another dispute of the buyer changed this access, these disputes record its new state, so their
-- own outcome still applies to it; each keeps to restore only what its own order gave.
CREATE FUNCTION public.record_disputed_access_state(p_access_id uuid, p_disputes text[]) RETURNS void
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
      jsonb_set(x.item, '{access_expires_at}', coalesce(to_jsonb(least((x.item->>'access_expires_at')::timestamptz,
        public.order_access_expiry(d.transaction_id, a.user_id, a.product_id))), 'null'::jsonb))
      || jsonb_build_object('retainedVersion', a.version, 'retainedExpiresAt', a.access_expires_at, 'retainedDuration', a.access_duration_days)
      ELSE x.item END ORDER BY x.ord)
    FROM jsonb_array_elements(d.account_access) WITH ORDINALITY x(item, ord))
  WHERE d.stripe_dispute_id = ANY(p_disputes);
END $$;
REVOKE EXECUTE ON FUNCTION public.record_disputed_access_state(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.revoke_order_product_access(p_transaction_id uuid, p_user_id uuid, p_product_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE t public.payment_transactions; current_access public.user_product_access;
  remaining integer; permanent boolean; expires timestamptz; removed integer; suspended boolean; pending_disputes text[]; next_version integer;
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
    RETURN false;
  END IF;
  DELETE FROM public.user_product_access WHERE user_id = p_user_id AND product_id = p_product_id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed > 0;
END $$;
REVOKE EXECUTE ON FUNCTION public.revoke_order_product_access(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_order_product_access(uuid, uuid, uuid) TO service_role;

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
  kept record; access_suspended boolean; holders text[];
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
      FOR original IN SELECT to_jsonb(a) FROM public.user_product_access a
        WHERE a.user_id=ANY(buyer_ids) AND a.product_id=ANY(product_ids)
        AND (a.access_expires_at IS NULL OR a.access_expires_at>stamp)
        AND (a.subscription_id IS NULL OR a.subscription_id=t.subscription_id)
        AND (a.transfer_transaction_id IS NULL OR a.transfer_transaction_id=t.id) FOR UPDATE
      LOOP
        holders := public.disputes_holding_access((original->>'id')::uuid, p_dispute_id);
        SELECT * INTO kept FROM public.access_sources_besides_order(t.id,(original->>'user_id')::uuid,(original->>'product_id')::uuid);
        IF kept.remaining>0 THEN
          -- Another source keeps the product: the access keeps its term, recorded as retained so that a later
          -- refund of that source suspends it and a won dispute gives back what this payment added.
          retained_until := least((original->>'access_expires_at')::timestamptz, CASE WHEN kept.permanent THEN NULL ELSE kept.expires END);
          UPDATE public.user_product_access SET access_expires_at=retained_until,expiry_notified_at=NULL,version=version+1
            WHERE id=(original->>'id')::uuid AND access_expires_at IS DISTINCT FROM retained_until;
          original := original||jsonb_build_object('retainedVersion',(SELECT a.version FROM public.user_product_access a WHERE a.id=(original->>'id')::uuid),
            'retainedExpiresAt',retained_until,'retainedDuration',original->'access_duration_days');
        ELSE
          UPDATE public.user_product_access SET access_expires_at=stamp,expiry_notified_at=stamp WHERE id=(original->>'id')::uuid;
        END IF;
        PERFORM public.record_disputed_access_state((original->>'id')::uuid, holders);
        d.account_access := d.account_access||jsonb_build_array(original);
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
          IF changed>0 THEN PERFORM public.record_disputed_access_state((item->>'id')::uuid, holders); END IF;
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
REVOKE EXECUTE ON FUNCTION public.apply_payment_dispute_before_guest_claim(uuid, text, text, boolean, text, integer, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
