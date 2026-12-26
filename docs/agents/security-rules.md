# Security rules

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

## Critical Security Patterns

**SECURITY IS THE TOP PRIORITY.** Every change must consider security implications.

### Database Security

1. **RLS Policies Required**: Every table MUST have Row Level Security policies
2. **Never Trust Client Input**: All database functions validate and sanitize inputs
3. **Use auth.uid()**: Never pass user IDs as parameters; always use `auth.uid()` in functions
4. **Rate Limiting**: All public functions enforce rate limits via `check_rate_limit()`
5. **Parameterized Queries**: Use prepared statements, never string concatenation
6. **Idempotency**: Payment processing uses unique constraints on `session_id` + `stripe_payment_intent_id`

### Rate Limiting Layers

Before product or origin reads, both embed routes share `embed_request`, CAPTCHA uses `captcha_request` (both include OPTIONS), and sitemap chunks use `sitemap_request`, each allowing 120 requests per minute per source.

Two layers, each responsible for different callers:

- **Application (`src/lib/rate-limiting.ts`, `check_application_rate_limit`)** — the only layer that
  can tell storefront visitors apart. Keys: `user:<id>` for signed-in users, otherwise the client IP
  from `extractTrustedClientIp()` (forwarded headers are trusted only with `TRUSTED_PROXY=true`, which
  production requires). **Where the address comes from:** with `CLIENT_IP_HEADER` set, only that header;
  without it the last `X-Forwarded-For` entry; `X-Real-IP`
  only when there is no `X-Forwarded-For`. A port is cut off. A value that is not an IP address counts
  as no address. `rateLimitSource()` counts IPv6 per /64 and a NAT64 address as its IPv4. With no address
  the key is a header fingerprint (`fp:`), and production also counts all `fp:` requests of an action in
  one shared limit 20 times higher. A timed-out Upstash answer (also when reading a limit) is counted by the database.
  The Stripe webhook verifies the signature even after a network used up its 30 failures a minute (body up to
  512 KB), because that network can be shared with Stripe. Routes that call database functions for anonymous visitors apply their limits
  here and then call the function with the service client.
- **Database (`check_rate_limit()` inside SECURITY DEFINER functions)** — guards direct PostgREST RPC use:
  - no request JWT (triggers fired by the auth server, cron) or `service_role` → not counted
    (the server already applied the application layer);
  - signed-in user → bucket per `auth.uid()`;
  - anonymous → ONE shared bucket per function. The database only sees the PostgREST connection,
    so `inet_client_addr()` cannot identify visitors; this bucket is a ceiling on direct anonymous
    RPC use, not a per-visitor limit. Never route legitimate anonymous traffic through it — call the
    function server-side instead.
  - `identifier_param` → bucket per caller-supplied key (include the caller in the key, e.g.
    `verify_coupon` uses code + user id or e-mail).

When modifying rate limiting, keep each caller in exactly one of these buckets.

### Injection Prevention

Prevent ALL injection attack vectors:
- SQL Injection: Use Supabase client with parameterized queries
- XSS: Sanitize all user inputs and outputs
- Command Injection: Never execute system commands with user data
- Header Injection: Validate HTTP headers
- Log Injection: Sanitize logged data

### API Security

- All admin endpoints check authentication via middleware
- Input validation using `admin-panel/src/lib/validations/`
- CORS configured for cross-domain access with credentials
- Error messages never expose sensitive data

### Supabase Security & Admin Views

**Problem:** Admin views (e.g., `user_access_stats`) were marked as `UNRESTRICTED` in Supabase, exposing sensitive data to public API access because they were defined as `SECURITY DEFINER` without RLS or restricted permissions.

**Solution:**
- **Revoke Public Access:** Explicitly `REVOKE ALL` from `anon` and `authenticated` roles for admin views.
- **Service Role Access:** Grant `SELECT` strictly to `service_role`.
- **Internal Security Checks:** Add `WHERE (SELECT public.is_admin())` inside views as a defense-in-depth measure.
- **Security Invoker:** Prefer `security_invoker = on` where possible, but for admin views aggregating data across users (which normal users can't see), use `service_role` bypassing RLS in the API layer instead.

### API Architecture: Service Role Pattern

**Pattern:** For administrative actions (e.g., granting access, viewing global stats), do NOT rely on the authenticated user's client.

**Implementation:**
- Use a dedicated `createAdminClient()` helper that uses `SUPABASE_SERVICE_ROLE_KEY`.
- **CRITICAL:** Always verify admin privileges (e.g., `requireAdminApi()`) *before* initializing or using the admin client.
- This separates "Authentication" (who is calling?) from "Authorization/Data Access" (using system privileges to fetch data).

## Security Checklist for Code Review

When reviewing or writing code, verify:

- [ ] RLS policies exist for all new tables
- [ ] Database functions use `auth.uid()`, not parameters
- [ ] All user inputs are validated and sanitized
- [ ] API endpoints check authentication where needed
- [ ] Rate limiting is enforced on public endpoints
- [ ] Error messages don't expose sensitive data
- [ ] Parameterized queries used (no string concatenation)
- [ ] CORS configured correctly for cross-domain features
- [ ] Secrets never committed to repository
- [ ] Audit logging for admin actions

## Supabase/PostgreSQL Security Rules

**These rules are mandatory.** Every SQL migration and every TypeScript file touching
Supabase must follow them. They exist because past audits found recurring violations.

### SQL Migrations

#### 1. New tables: RLS + explicit policies + least-privilege grants

Every new table MUST have all three. Zero-policy tables with RLS enabled are a time bomb.

```sql
-- CORRECT pattern for a new table:
CREATE TABLE public.my_table (...);
ALTER TABLE public.my_table ENABLE ROW LEVEL SECURITY;

-- Explicit policies (even if service_role-only)
CREATE POLICY "Service role full access" ON public.my_table
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Admin read" ON public.my_table
  FOR SELECT TO authenticated USING ((select public.is_admin()));

-- Explicit grants (NEVER rely on default privileges)
REVOKE ALL ON public.my_table FROM anon, authenticated;
GRANT SELECT ON public.my_table TO authenticated;
GRANT ALL ON public.my_table TO service_role;
```

Grant `authenticated` columns, not the table, where a row holds more than its owner's pages show
(`payment_transactions`, `api_keys` without `key_hash`, `profiles` UPDATE): a new column then stays
closed until granted. A write that needs a licence, a scope or an audit entry is service-role only.

#### 2. Admin checks in RLS policies: use `(select public.is_admin())`

Read `auth.uid()`/`auth.jwt()` in a policy as `(select …)`; `security-advisor-live.test.ts` enforces it.
NEVER use inline `EXISTS (SELECT 1 FROM admin_users ...)` in CREATE POLICY.
The `is_admin()` function is SECURITY DEFINER — it works for anon without granting
access to `admin_users` table. The `(select ...)` wrapper enables Postgres initPlan
caching (evaluated once per statement, not per row).

```sql
-- WRONG:
USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()))

-- CORRECT:
USING ((select public.is_admin()))
```

#### 3. Service role checks in RLS: use `(select auth.role())`

NEVER use `current_setting('role', true)`. It can be manipulated via `SET role` in
direct DB connections. `auth.role()` reads from the JWT which cannot be forged.

```sql
-- WRONG:
USING (current_setting('role', true) = 'service_role')

-- CORRECT:
USING ((select auth.role()) = 'service_role')
```

#### 4. SECURITY DEFINER functions: always SET search_path = ''

Every PL/pgSQL function with SECURITY DEFINER MUST have `SET search_path = ''`
and qualify all table references as `schema.table`.

```sql
CREATE OR REPLACE FUNCTION my_function()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''      -- MANDATORY
AS $$ ... $$;
```

#### 5. Grants: explicit per-table, never blanket

NEVER use `GRANT ALL ON ALL TABLES IN SCHEMA ... TO anon/authenticated`.
Grant the minimum required per table. Use `ALTER DEFAULT PRIVILEGES` sparingly
and only for `service_role`.

```sql
-- WRONG:
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;

-- CORRECT: explicit per-table
GRANT SELECT ON public.products TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_product_access TO authenticated;
GRANT ALL ON public.products TO service_role;
-- Default privileges only for service_role:
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
```

#### 6. INSERT policies: always validate ownership

NEVER use `WITH CHECK (true)` on public/authenticated INSERT policies.
Always validate that the inserter owns the data they're inserting.

```sql
-- WRONG:
CREATE POLICY "Anyone can insert" ON consent_logs
  FOR INSERT WITH CHECK (true);

-- CORRECT:
CREATE POLICY "Users insert own records" ON consent_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()));
```

#### 7. Third-party functions: REVOKE from anon/authenticated

Any utility function not needed by end users (clone_schema, pg_get_tabledef, etc.)
MUST have execute privileges revoked from anon and authenticated.

```sql
REVOKE EXECUTE ON FUNCTION public.clone_schema FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.clone_schema TO service_role;
```

The database owner's functions get no EXECUTE for PUBLIC, and `anon` gets no UPDATE on new sequences. Give
every new function an explicit GRANT to the roles that call it, including a function used in a policy, CHECK,
column default or invoker trigger (it runs as the writing role). Still write the REVOKE: `lint:migrations`
requires `REVOKE … FROM PUBLIC` (plus `anon`, `authenticated` unless granted) in the file that creates a
function for the first time or drops and creates it.

On the public demo, `demo_reset_data()` adds restrictive policies that refuse the demo administrator's writes
on every table with an administrator policy, and revokes the administrator functions that write. A new
SECURITY DEFINER function that writes for an administrator goes on that REVOKE list.

#### 8. Function/policy ordering in migrations

If a migration defines a function AND policies that reference it, the function
MUST be defined BEFORE the policies. PostgreSQL executes statements sequentially.

### TypeScript / API Routes

#### 9. Admin client: use createAdminClient(), never raw createClient with service key

```typescript
// WRONG:
const supabase = createClient(getSupabaseUrl(), getSupabaseServiceKey());

// CORRECT:
import { createAdminClient } from '@/lib/supabase/admin';
const supabase = createAdminClient();
```

#### 10. Schema validation: validate schema names before creating Supabase clients

Any function that creates a Supabase client with a dynamic schema MUST validate
the schema name with `isValidSellerSchema()`.

#### 11. Rate limiting: use client IP for anonymous users, never shared bucket

```typescript
// WRONG:
const identifier = userId || 'anonymous';

// CORRECT:
const identifier = userId || request.headers.get('x-forwarded-for') || 'unknown';
```

#### 12. External HTTP requests: block redirects for SSRF protection

Any `fetch()` to user-supplied URLs MUST use `redirect: 'error'`.

```typescript
const response = await fetch(webhookUrl, {
  method: 'POST',
  redirect: 'error',  // MANDATORY — prevents redirect-based SSRF
  body: JSON.stringify(payload),
});
```

#### 13. Environment variables: throw on missing, never fallback to dummy values

```typescript
// WRONG:
const key = process.env.SUPABASE_ANON_KEY || 'dummy-key-for-build';

// CORRECT:
const key = process.env.SUPABASE_ANON_KEY;
if (!key) throw new Error('Missing SUPABASE_ANON_KEY');
```
