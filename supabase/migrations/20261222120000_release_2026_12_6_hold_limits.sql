-- Seat holds are counted per address and network, per network, and per address across networks,
-- so holds made from one network leave the address free on another.
CREATE OR REPLACE FUNCTION public.event_hold_limits(p_session_id uuid, p_email text, p_ip text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
WITH max_holds AS (SELECT 3 AS per_email_and_network, 5 AS per_network, 10 AS per_email)
SELECT count(*) FILTER (WHERE lower(t.customer_email)=lower(p_email) AND t.metadata->>'event_ip' IS NOT DISTINCT FROM p_ip) < (SELECT per_email_and_network FROM max_holds)
  AND count(*) FILTER (WHERE t.metadata->>'event_ip'=p_ip) < (SELECT per_network FROM max_holds)
  AND count(*) FILTER (WHERE lower(t.customer_email)=lower(p_email)) < (SELECT per_email FROM max_holds)
FROM public.seat_reservations r JOIN public.payment_transactions t ON t.id=r.transaction_id
WHERE r.session_id=p_session_id AND r.status='held' AND (r.expires_at IS NULL OR r.expires_at > now());
$$;
REVOKE ALL ON FUNCTION public.event_hold_limits(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_hold_limits(uuid,text,text) TO service_role;
