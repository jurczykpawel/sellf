-- Outbound webhook signing secrets are generated and encrypted by the application
-- (APP_ENCRYPTION_KEY, `enc:v1:` format); the database no longer generates a
-- readable default. Existing readable secrets are encrypted in place, value
-- unchanged, by the application at start (admin-panel/src/lib/webhooks/signing-secret.ts).
ALTER TABLE public.webhook_endpoints ALTER COLUMN secret DROP DEFAULT;

COMMENT ON COLUMN public.webhook_endpoints.secret IS
  'Outbound webhook signing secret, AES-256-GCM encrypted by the application (enc:v1: prefix).';
