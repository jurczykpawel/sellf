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
