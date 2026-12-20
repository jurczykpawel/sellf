-- W467v-3: the callback asks whose account an unused email-link token belongs to, without spending it,
-- so a browser signed in as ANOTHER account gets the sign-in button instead of a silent redirect.
-- Holding the token already lets its holder sign in as that account, so the answer reveals nothing new.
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
  'Account an unused email-link token belongs to (NULL when used, expired or unknown); service_role only. W467v-3.';

REVOKE ALL ON FUNCTION public.email_link_account(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_link_account(text) TO service_role;
