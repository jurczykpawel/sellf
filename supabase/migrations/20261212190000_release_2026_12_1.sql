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
