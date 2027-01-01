## Updater and upgrade runner (how a release is applied)

Progress, log and lock files live in `/run/sellf` (root; `/tmp` without a writable `/run`) or in
`~/.sellf-upgrade` (0700, home of the account database) for another user; `upgrade-paths.ts`
resolves the same directory. Downloads are limited by the bytes written (`ulimit -f`): archive
1 GiB, manifests and signatures 64 KB, the latest-release page 1 MiB. The app is started by
`start_app()` (block `app-start`), for the new and the restored code: `HOSTNAME` from `.env.local`,
else `127.0.0.1` when `SITE_URL/api/health` answered 200 before the update and answers after it,
else the previous address (`previous_address()`: `HOSTNAME` of the shell, or `::` when it is empty or the
machine name, which bash fills in on its own) with a warning.

From 2026.12.7 stage 2 appends missing environment defaults after the confirmed stop,
then runs the extracted standalone server as a child with SELLF_STARTUP_PROBE=1
on a separate OS-assigned port on 127.0.0.1 (startup_check, 60%). The child
uses the configured V8 limit and loads .env.local when present. After HTTP 200
on /api/health the runner stops and reaps the child, then checks that the
shop port is free before replacing files.
Failure restarts the installed PM2 entry on a fresh attempt (startup_check_failed, or
startup_check_failed_offline without online confirmation). No migrations run.
Health may increment rate-limit counters. The normal post-migration check still applies.

The version-2 updater verifies and extracts the release, then `exec`s the
`# sellf-upgrade-stage2:1` entry in the downloaded `scripts/upgrade.sh` with the
same token, installation, log/progress paths and inherited flock descriptor 200.
Backup, migrations, swap, health and code rollback therefore use that release's
runner. Stage 2 refreshes only managed artifacts in `.backup`, removes the legacy
`.backup/.env.local` and excludes every `.env.local` before copying code.
The installation's root `.env.local` stays in place, including during rollback.
The runner appends missing defaults and copies the live file beside the restored
`server.js` before starting the application. Manual restores must do the same
and restore only managed code, never overlay the whole backup directory. Packages without that marker use the installed fallback. The stage-2
arguments are an internal protocol for an already-verified private extraction.
`MIN_UPDATER_VERSION=2` in 2026.12.0 requires the bootstrap shipped with 2026.11.0;
11.0 used minimum 1 as the bridge for unversioned 10.6. `UPDATER_VERSION=2` identifies the new bootstrap. Both update APIs
check the signed minimum before launch; the shell checks again before extraction.
A first hop from an already-installed 10.6/4982c3de still uses that old runner:
new release code cannot retrofit delegation or version checks into a running old
script. Update to 2026.11.0 first; 2026.12.0 deliberately has no legacy signed manifest.
Since 2026.12.0 both runners (Sellf stage 2 `migration-batch` block, Stackpilot
`apps/sellf/apply-migrations.sh`) send all pending files in ONE `apply_migration`
call: each file is wrapped in a `DO` block whose exception names the file, the
batch inserts the registry rows of all but the last file and the RPC records the
last one, all in the RPC's single transaction. No new RPC is needed, so 10.6+
databases work unchanged. Pending files are matched by timestamp. A batch reported
as `skipped` (registry changed meanwhile) is a failure. Only a request that never
left the server (curl exit 6/7; refused connection or DNS error in Stackpilot)
counts as a certain rollback without asking the database. Any answer to a sent
request, a database error included, may follow a COMMIT (or come from a gateway)
and is settled by re-reading `get_migration_status`. Only one JSON list of entries
whose `version` starts with a 14-digit timestamp counts as a reading; `{}`, an
object, HTML, an empty body or `success:false` do not. All batch versions present
-> applied, the new version starts; none (read twice) -> rolled back,
old code restored; partial, unreadable or malformed -> `migration_state_unknown`:
the application stays stopped (neither version runs on a database in an unknown
state) and the message says to check `supabase_migrations.schema_migrations`.
Stackpilot exits 4 in that case. In the panel runner, a complete HTTP error
with a five-character SQLSTATE means a 15 s wait before the second read.
Otherwise allow 70 s for a request that may still be running (50 s statement,
10 s pool wait, 10 s margin). Without the export setting, the local authenticator
limit is 8 s. Longer custom timeouts may outlast the wait. Tests override both
intervals with `MIGRATION_RECHECK_SECONDS`.
`migration_rpc` waits at most 70 s for `sellf_export`, 135 s for `sellf_return`,
and 70 s for `apply_migration` only after this run installed the export (which
gives the function its 50 s limit); otherwise it waits without a limit.
`RPC_TIMEOUT_SECONDS` shortens the limits in tests. An empty response is stored
as `null`: jq 1.6 (Debian 12) exits 0 for empty input, which would pass for a
SQLSTATE.
The build archive ships real `public/` and `.next/static` directories inside
`standalone/`; the runner replaces them with links to the installed ones, so files
added to `$INSTALL_DIR/public` are served (the next upgrade replaces that folder).
Before a fresh swap the runner requires `pm2 stop` to succeed and `pm2 jlist` to
report the process stopped; otherwise it ends with `pm2_stop_failed` before any
file or database change and starts the installed version again if the stop
attempt left it down. When PM2 then does not report it online, the code is
`pm2_stop_failed_offline` and the message says files and database are unchanged
but PM2 does not confirm the application runs (never "the shop is still running"). `.env.local` values are read with Node `parseEnv`.
`/api/v1/system/upgrade-status` passes validated `code`/`details`
(`sanitizeUpdateFailure`); message, cause, GitHub message and the panel fallback go
through `sanitizeUpdateText` (control and direction characters and markup removed,
key-like values and configured `*KEY*`/`*SECRET*`/`*TOKEN*`/`*PASSWORD*` values
replaced with `[redacted]`, length bounded; values of URL/`name=value`
parameters named like key, token, secret, password, signature are redacted, while a
base64-like run counts only as a standalone token, so URLs and file names stay). Stackpilot's Management-API fallback
for a database without the RPC still applies files one by one.

The bootstrap finds the latest release through the `github.com/<repo>/releases/latest`
redirect and downloads `releases/download/<tag>/<file>`; it never calls
api.github.com (60 requests/hour per address, exhausted behind shared NAT). Every
failure before backup goes through `fail_unchanged`, which writes `code` +
`details` (`http_status`, `github_message`, `retry_at`, `asset`,
`installed_version`) into the progress file and appends "Nothing was changed; the
shop is still running version X." The panel localizes known codes
(`src/lib/system/update-failure.ts`); unknown codes show the English message.
`src/lib/system/github-release.ts` is the TypeScript counterpart used by
`/api/v1/system/update-check` and the updater compatibility check. The upgrade API
has no time-window rate limit: it refuses only while a request is still checking
the release, within 10 s of a launch whose progress has not failed, or while
`flock` reports the instance lock held (`src/lib/system/upgrade-lock.ts`).

Since 2026.12.0 the runner applies only the files listed in the release's
`supabase/migrations/` and replaces the installed `supabase/` directory as a
whole (`.sellf-supabase.next`, then swap). Before backup, PM2 stop or any RPC write it
stops with a plain error when a timestamp repeats in the release, or when the
database registry records a release timestamp under a different name. The panel
reports success only for the script's `step:"done"`. Stackpilot follows the same
rule.

A failed `pm2 save` logs a retry warning on either start, preserves the original rollback error and adds `code: "pm2_save_failed"` only to `done`, keeping the confirmed success and warning visible until manual reload.

The capability check (`getUpgradeCapability`) runs `pm2 jlist` with asynchronous `execFile`; reads share one run and remember it for 10 s. `POST /api/v1/system/upgrade` always asks again (`{ fresh: true }`).

The upgrade POST returns the server log path (`log_file`) alongside the token.
The hook keeps it through restarts. On health polling timeout, `upgrade_status_lost`
points to the log (older servers may omit the path) and recommends checking the
migration registry only if the log reports an unknown outcome.

Manual upgrade instructions show the running version to record, database backup and migrations before deployment, then verification and code rollback. Restoring a database backup loses subsequent orders.

### Database backup and return (2027.1.0)

The verified runner exports before maintenance using a temporary sellf_export_data
schema. A BEFORE INSERT trigger suppresses only 20991231000000_sellf_export in
the same transaction. The finish RPC drops the schema, trigger and endpoint.
The next run removes marked export functions and schemas independently.
Starting an update retires the previous return point when the code backup
is replaced, even if there is no migration or the later data copy fails.
A manual return keeps that point during its own export.
Once the marker exists, `end_change` (the `EXIT` trap) is the only way out:
refusals (`cancel_change()`), HUP/INT/TERM and failed commands all reach it. A
committed migration (`DB_MIGRATED`) calls `return_database` first. An unknown
database result (`DB_UNKNOWN`) leaves the shop stopped in maintenance;
otherwise it calls `rollback_code()`, writes the failure for the panel and removes
the marker. From step 8 on signals are ignored, so the run settles the database
result itself. Functions called there need `return 0`, not a bare `return`,
which in a trap repeats the status from before it.
After tar finishes (or the seller confirms a manual return), the runner saves
the PM2 name in `.backup/.complete` and hard-links it to `.sellf-swap` before
maintenance or PM2 stop. Failure to link leaves the shop online. Both paths
validate the link on retry and reuse the backup and process name. A missing
PM2 entry confirmed by `jlist` after an interrupted delete counts as stopped.
Only a fresh attempt before file replacement can restart the installed entry.
After a swap, a verified database return or an interruption, `rollback_code()`
restores the backup, loading the environment before deleting the PM2 entry
and copying `version.txt` last among the application files (`replace_files`, also
used by the update). `supabase/` is copied aside and renamed, so an interrupted run
leaves it whole or missing; a manual return then reads it from `.backup`. The only managed
script, `scripts/upgrade.sh`, is replaced atomically once the restored server
answers. A matching backup and marker allow a code-only retry even after
`version.txt` changed. Only a confirmed start clears the link, then the maintenance file. The
run's own maintenance file also stays while the installed files are uncertain, so a PM2
resurrect cannot sell on a mismatched pair. A failed health check leaves
the link for another try. Operator files stay, and an earlier unknown migration
marker requires a successful update or verified manual return.
Each `sellf_export` call has a 50 s limit. The copy uses a repeatable read
snapshot and takes ACCESS SHARE locks on all source tables before copying
the first one. Writes can continue while TRUNCATE and table rewrites wait.
A rewrite committed between the snapshot and the locks leaves a changed
`relfilenode`; the copy then fails with 55P03 and is retried.
Other isolation levels and the return point keep SHARE locks.
While the return pair's target migration is pending, installing the export also gives
`apply_migration` 50 s. The batch resets that setting
before the schema guard reads it; an interrupted run leaves it for the next
batch to reset. PostgreSQL
counts each table and hashes each 16-block page. The runner checks free space
against table bytes and rereads the compressed file to verify its SHA-256
before rotating the two .jsonl.gz copies. SQLSTATE failures allow an update
without a file, with a persistent completion warning. Local and transport
errors stop the update. Manual return still requires a verified export.

Only one release pair can create a return point, today 12.7 to 12.8: the single
12.8 migration with a backed-up 12.7 version.txt and server.js. The `RETURN_*`
block in `upgrade.sh` names both versions and migrations. A shop on 12.6 or older
applies both migrations with the file backup only. Its transaction
takes fresh copies in sellf_backup and records the post-migration catalog and
row versions. On a SQLSTATE error and a confirmed empty pending set, retry the
plain batch. On failed startup stop and confirm PM2 before calling sellf_return.
The function checks service_role, serializes with migrations, locks tables and
compares schema, registry, sequence state and hashes of ordered ctid/xmin pairs.
Only rate_limits and application_rate_limits are disposable. Supabase owns the
separate auth.schema_migrations registry. Accounts stay in place.
The return does not restore `shop_name` in account metadata because 12.7 reads the name from `shop_config`.
The return transaction restores the shop’s saved object, column and postgres
default privileges,
including PUBLIC and grant options, and aborts on any mismatch. A refusal
preserves the upgraded database. If the restored 12.7 app starts on 12.8,
sales still depend on the seller’s maintenance settings. Retry the upgrade to skip the applied migration
and retain those orders. An unreadable outcome keeps maintenance on.
After a lost response, a registry ending at 12.7 also requires a catalog check
against the 12.7 manifest before the runner restores just the code. The probe
uses the migration lock and always rolls back. Within it `copy.sql` in the manual stage
and the limit reset first remove what an interrupted export left. Creating sellf_backup requires
that the schema be absent, and the catalog must exclude sellf_return.
Only a match returns PT200 through PostgREST. On a mismatch the command
leaves the installed code in place and asks the operator to check the database.

When the registry still shows 12.8, the manual command displays new orders,
accounts and changed tables.
After RESTORE, enable maintenance and confirm the PM2 stop before exporting.
If verification fails, recover the shop through `rollback_code()` and remove
this run's maintenance marker without calling the restore RPC. Send the original
counts and table list with the public/private row version digest taken after
PM2 stopped, just before export. The return checks the digest under the same
table locks as the automatic return. A mismatch requires a new export.
Session refreshes in auth do not change the digest. `sellf_return` keeps its 120 s limit and the runner
waits 121 s after a lost response before checking the registry.
Only that manual call accepts changed shop data. It requires unchanged new
order and account counts and no additional changed tables outside auth.
From just before the PM2 stop until `sellf_return` is sent, HUP, INT and TERM
cancel the return like a failed copy: restart, check PM2, remove the marker and
the unfinished copy. From then on they are ignored, as they are for the whole
run when only the code is left to restore; SIGPIPE is ignored throughout. An
interrupted ordinary update also removes its unfinished copy.
Changes to the registry, backup or schema still block return. New orders remain only in
the file. New auth accounts can log in but lose their new public rows.
Manual return keeps the higher order number sequence state including is_called.
The runner logs the RPC error code and message, never DETAIL or a response body;
for sellf_export it logs the code alone.
The completion message and the log say why the database cannot go back
(`RETURN_GAP`): the update did not start from the pair's version, the release
has no return point for the change, no database copy was made, the return point
could not be prepared, or the database rejected it (SQLSTATE). When a return
point exists, `check_return_point()` asks `sellf_return` for a preview while the
shop is still stopped; its `reason` field is the `guard` table's object. An
unreadable preview keeps the success and says the return was not confirmed. A
failed start adds the reason of the refusal. Only an object name or an SQLSTATE
of the database answer is shown. The panel keeps the text after "completed
successfully!" on screen and does not reload by itself then.
The database copy contains customer data until replaced. To discard it early
run `DROP FUNCTION IF EXISTS public.sellf_return(boolean,jsonb); DROP SCHEMA IF EXISTS sellf_backup CASCADE;`
together outside an update. Export locks time out after 150 ms and transient
failures get six attempts. Export skips when database size plus three times
table bytes (copy and WAL estimate) exceeds 1.65 GB. The persistent copy is skipped for a database
below 500 MB projected to exceed 450 MB with copied tables.

The integration tests for return require a disposable sellf-kb2 stack reset to
the previous release's migration (20261225090000) without seeds and
SELLF_RETURN_TEST=sellf-kb2. Some reset that stack again through the Supabase
CLI, so its `config.toml` must say `project_id = "sellf-kb2"`; one builds the
previous update from the previous release's git tag. They exercise
the real stage 2 with a PM2 fixture, both sides of COMMIT and independent
writes inside transactions. Never enable this option against a shared stack.
