# Database migrations

Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged.

### Database Migrations

#### Release migration policy (MANDATORY)

Sellers update Sellf themselves from the admin panel, so an upgrade must be all-or-nothing and
the migration history must stay reviewable. Rules:

1. **During a cycle** you may add migrations freely on feature/dev branches, one per change.
   Each new migration is appended at the END of `supabase/migration-order.txt` and ships with the
   refreshed `supabase/schema.snapshot.sql` in the same commit (`cd admin-panel && bun run schema:snapshot`).
   The snapshot needs the pinned Supabase CLI (`PINNED_SUPABASE_CLI` in `scripts/schema-snapshot.ts`); point
   `SUPABASE_BIN` at that binary when the one on PATH differs.
2. **Before the release gate** the release branch is tidied: all migrations added since the last
   release tag are consolidated into **as few files as practical, sensibly grouped by area** (2026.12.0: one file,
   with area headings inside; the lint limit of **8** is only a safety net). Fix-ups of a migration from
   the same cycle (e.g. `*_repair`, `*_followup`) are folded into the file they fix. This is the
   only moment a migration may be rewritten — it has not been released yet. The entries after the
   last tag in `supabase/migration-order.txt` are rewritten with them (released entries never).
3. **Never edit a migration that is in a released tag** (`git diff --name-only <last-tag> -- supabase/migrations`
   must show only additions). After a tag, migrations are append-only.
4. **Consolidation is correct when the schema snapshot does not change**: `bun run schema:check`
   (admin-panel) passes with the consolidated files and `supabase/schema.snapshot.sql` is untouched
   in the consolidation commit. The check builds a clean database from all migrations and compares
   with the snapshot: `pg_dump --schema-only --no-privileges` of public and postgrest (only the
   version banner and the random `\restrict` key are dropped; function bodies stay byte for byte),
   privileges as canonical records (object, grantee, privilege, grantor, grant option — the order
   grants were made in does not matter) for public, postgrest and the auth/storage/cron tables,
   triggers outside public with their enabled state, RLS flags of platform tables, policies outside
   public, storage buckets, the full `cron.job` rows (schedule, active, database, user, command),
   extensions and row counts per public table; a difference fails with the diff. Never refresh the
   snapshot to make a consolidation pass. (Replaces the manual two-database proof for the schema;
   the probes for what it must catch are DB tests in `schema-snapshot-probes.integration.test.ts`.)
   **The snapshot and the row counts do NOT prove that configuration or dictionary data is
   equivalent** (a changed default setting or list value keeps the same count): for migrations that
   insert or change such rows, the proof is the upgrade rehearsal on a copy of production data
   (point 9 and the sellf-release skill).
5. **Shared test environments (TEST, demo) never get migrations applied or registered by hand.**
   Never mark migrations as applied in their registry (it hides failures).
   They get a real update with the release runner: a candidate goes there only as a real upgrade,
   and an environment that received unreleased migrations is reset to the released schema and
   upgraded for real.
6. **Upgrade runners apply all pending migrations in ONE transaction** (`admin-panel/scripts/upgrade.sh`,
   Stackpilot `local/setup-supabase-migrations.sh`) so a failure rolls everything back.
7. Enforcement (CI `Migration lint` on every push/PR touching migrations, and the blocking
   `migrations` job of the release build that `build` and `docker` need): `lint:migrations` fails
   when a released migration file was modified or deleted, or `supabase/migration-order.txt` is
   wrong (see below); `schema:check` fails when the snapshot differs. Only the release build runs
   `lint:migrations --release` (against the previous tag), which also fails when more than 8
   migrations were added since that tag, so an unconsolidated release cannot be built.
   `UPDATE` and `DELETE` always carry a `WHERE`: the updater connection refuses them without one, while
   `db reset` and `schema:check` accept them (the gate lane `historical-upgrade` covers this path).
8. **Transport size:** the updater shipped with 2026.11.0 and later streams SQL and JSON from
   files, so it has no per-file size limit. Releases requiring it set `MIN_UPDATER_VERSION=2`;
   CI then publishes only the v2 signed manifest. Installations on **2026.10.6 or earlier must
   first update to 2026.11.0**, then to 2026.12.0. The 11.0 bridge retains SQL ≤120000 bytes and
   complete JSON RPC payload ≤128000 bytes: its first hop still runs the installed 10.6 runner,
   whose `jq --arg` / `curl -d` arguments are limited by Linux `MAX_ARG_STRLEN` (131072 bytes).
9. **Before release, rehearse locally on a disposable copy of the production backup on Linux.**
   Run the installed previous-release bootstrap and candidate stage 2, require all pending SQL
   to apply in one transaction, and compare schema and configuration/dictionary content with the
   original source migrations. Also require the installed 10.6 runner to refuse a release that
   requires updater 2 before changing code or schema (no legacy manifest). A direct 10.6 SQL
   transport probe is diagnostic only; the supported upgrade path goes through 11.0.
10. **Migration order file** `supabase/migration-order.txt`: one migration per line in apply order
   (strictly ascending timestamps), only ever appended at the end, so two branches adding a migration
   conflict in git instead of merging in a silently wrong order. `lint:migrations` fails for a file
   missing from the list or an entry without a file, duplicates, malformed or unsorted entries, and
   any change to the entries of the last release tag (they are a fixed prefix; found with
   `git describe`, override `MIGRATION_ORDER_BASE=<tag>`). Resolve an order conflict by keeping both
   lines in timestamp order. The file lives outside `supabase/migrations` so the tarball's
   migrations directory stays `.sql`-only for installed runners.

How the updater applies these migrations (stage 2, one-transaction batch, failure codes,
release lookup) is in [docs/agents/updater.md](updater.md).

When creating new migrations:
```bash
npx supabase migration new descriptive_name
```

Migration checklist:
- [ ] RLS enabled + at least one explicit policy per table (see Security Rules #1)
- [ ] Grants: explicit per-table REVOKE/GRANT, never blanket (see Security Rules #5)
- [ ] Admin checks use `(select public.is_admin())` not inline EXISTS (see Security Rules #2)
- [ ] Service role checks use `(select auth.role())` not current_setting (see Security Rules #3)
- [ ] SECURITY DEFINER functions have `SET search_path = ''` (see Security Rules #4)
- [ ] INSERT policies validate ownership, never `WITH CHECK (true)` (see Security Rules #6)
- [ ] Functions defined BEFORE policies that reference them (see Security Rules #8)
- [ ] Utility functions: REVOKE EXECUTE from anon/authenticated (see Security Rules #7)
- [ ] Every new function: REVOKE, then GRANT the roles that call it (also from a policy, CHECK or trigger; see Security Rules #7)
- [ ] Test policies with different user roles
- [ ] Add indexes for foreign keys and frequently queried columns
- [ ] Validate all constraints and checks
- [ ] Appended to `supabase/migration-order.txt` and `supabase/schema.snapshot.sql` refreshed (`bun run schema:snapshot`) in the same commit
- [ ] Test with `npx supabase db reset`
- [ ] Add realistic sample data to `supabase/seed.sql`
- [ ] Verify new migrations using `docker exec` SQL queries

### TypeScript Type Generation

After schema changes, regenerate types:
```bash
npx supabase gen types typescript --local > admin-panel/src/types/database.ts
```

This ensures type safety between database and TypeScript code.

### Database Management (SQL)

To execute SQL queries directly on the local database, use `docker exec` with the project-specific container name.

1. **Find the container name**: `docker ps` (look for `supabase_db_<project_name>`)
2. **Execute SQL**:
   ```bash
   docker exec -i supabase_db_sellf psql -U postgres -c "SELECT * FROM users;"
   ```
   *Replace `supabase_db_sellf` with your actual container name if different.*

**CRITICAL MANDATES for DB Changes:**
- **Representative Data**: Always add realistic sample data to `supabase/seed.sql` whenever the schema changes.
- **Verification**: Always test new migrations or functions using the `docker exec` method described above before finalizing.

### Release return templates

Generate a template on a clean disposable database at the exact release timestamp
with `bash supabase/upgrade/generate.sh TIMESTAMP supabase_db_PROJECT` from the
repository root. Review the decompressed catalog and schema before packaging.
Keep the previous released template and generate the current one after final
consolidation. The first line is the sorted catalog manifest. The remainder is
pg_dump schema SQL for public and private with a row-loading boundary, auth
triggers and publication membership. The schema check snapshot uses canonical
privileges that cannot be replayed as DDL. The same migration chain supplies both.
The signed archive includes supabase/upgrade separately from migrations. Never
apply the helper SQL through db push. A new release pair needs explicit review
of the registry entry, data loading, grants and external dependencies before
enabling automatic return.

The pair lives in one place, the `RETURN_FROM`, `RETURN_TO` and two
`RETURN_*_MIGRATION` lines of `admin-panel/scripts/upgrade.sh`. At a release
change those lines: the template names, `return.sql`, `export.sql` and the tests
follow them. Delete the template that is no longer named, review every file in
`supabase/upgrade/` for the new schema and run the return tests.

Generate both return manifests from clean migrations. The catalog fingerprints
functions, policies, triggers, constraints, indexes and views and lists dependent
objects from pg_depend, including auth triggers and publication membership.
Compare across supported PostgreSQL majors before release. Pretty-printed
constraints avoid differences in nested AND parentheses. PostgreSQL 17 omits
redundant qualifiers in the two single-table views. Restore maps columns by
name, preserves identity values and lets PostgreSQL recompute generated values.

The catalog also checks column defaults, nullability, RLS flags and relation
options. Comments are excluded from return eligibility. Only schema_migrations
is reloaded in supabase_migrations. During schema:check the clean database
regenerates the latest return template in a temporary directory. If its
uncompressed content differs, regenerate the current timestamp with
`bash supabase/upgrade/generate.sh TIMESTAMP supabase_db_PROJECT` from the
repository root on a clean current local database and commit the gzip file.
