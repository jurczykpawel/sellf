---
title: "Updates from the admin UI"
description: "How Sellf selects in-place updates or deployment-specific instructions."
---

Sellf checks releases in every deployment. Settings → System and the dashboard
notification offer an in-place update only for a ready standalone PM2 installation.
Other deployments display the new version and instructions for their deployment.
The upgrade API enforces the same capability as the UI.

## Runtime selection

Set the server environment variable `SELLF_DEPLOYMENT_RUNTIME` to `pm2`, `systemd`,
`docker`, `compose`, `coolify`, `vercel`, `netlify` or `manual`. An unknown value
selects manual instructions. An override selects the instructions; it cannot turn
an incomplete or container installation into an in-place updater.

Without an override Sellf detects Vercel (`VERCEL=1`), Netlify (`NETLIFY=true`),
Coolify (`COOLIFY_RESOURCE_UUID` / `COOLIFY_CONTAINER_NAME`), container markers
(`/.dockerenv` / `/run/.containerenv`), PM2 (`pm_id`), then systemd (`INVOCATION_ID`).
An unrecognised deployment uses manual instructions. Compose uses `compose` by
default in the supplied compose file. Set `SELLF_DEPLOYMENT_RUNTIME=coolify` on
Coolify resources, including Dockerfile and Compose deployments.

In-place mode requires Linux, root, an active systemd installation, an executable
`/usr/bin/systemd-run`, a writable standalone tarball installation, its updater
and `.env.local`, and the matching PM2 process in `/root/.pm2`. The process name
must match the stack directory containing `admin-panel`. The supported working
directory is `<stack>/admin-panel/.next/standalone/admin-panel`. StackPilot's
standard PM2 installation uses this layout. Non-root, source-based, clustered or
systemd-only installs use their existing deployment procedure instead.

## Refresh Auth email templates after an update

**The in-place updater does not upload templates to hosted Supabase Auth.** It updates application files and SQL using the project's service-role key; changing hosted Auth configuration needs a separate Management API access token. Copying the release's HTML files to the server does not update the hosted templates. Stackpilot can upload them only when it has that token, the project reference and the template files; verify the result even after a Stackpilot update.

**2027.1.0** changes all five templates and their subjects. Replace all five, set the subjects listed in [email setup](/email-setup/#5-upload-sellfs-templates), then confirm on the admin **Dashboard**.

After updating to **2026.12.0 or later**:

1. In Supabase **Authentication → Emails → Templates**, save a private copy of the current body and subject of all five templates before changing anything. Keep the copy outside your repository, accessible only to the operator. Compare any shop-specific wording with the new files.
2. From the **same release you installed**, replace the complete bodies using the file-to-template table in [email setup](/email-setup/#5-upload-sellfs-templates). Use `supabase/templates/` in the release package or tagged source. Update both **Confirm sign up** (`confirmation.html`) and **Magic link** (`magic-link.html`); a new recipient and an existing recipient use different templates. Preserve the supplied authentication links and the `access_on_placement` conditions. Reapplying identical bodies is safe. Leave SMTP, transport and unrelated Auth settings unchanged.
3. Read back both saved bodies and confirm they contain `access_on_placement`. For self-hosted Auth, follow the template-URL instructions on the same page and verify the files served by those URLs are from the installed release.
4. Place test transfers with immediate access on and off, for a new and an existing confirmed recipient, in Polish and English. Read the first actual email in each case: immediate access must be described as already active for a confirmed recipient, or available after email confirmation for a new one; deferred access must say it starts after payment. Check the login link as well. An application update succeeding does not prove that hosted email templates were refreshed.

## Deployment steps

Record the running version’s tag, image address or commit. To roll back, redeploy the recorded version the same way. This reverts only the code. The database keeps its changes. Restore the backup only if the previous version cannot run with the updated database. Restoring it deletes orders placed since the backup.

Back up the database, check out the target release, and apply its migrations
**before starting the new app**:

```bash
bunx supabase db push --db-url '<your-database-connection-url>'
```

Containers, Coolify, Vercel and Netlify do **not** apply migrations on startup.
The image contains SQL files for reference, but its startup command only starts
Node. Supabase is a separate service, including in the full-stack deployment.

| Runtime | Application update |
| --- | --- |
| StackPilot standalone PM2 | Use the UI when it offers the update action. The signed updater applies migrations through the service-role RPC, replaces the persisted build, restarts PM2 and saves its configuration. |
| Plain PM2 from source | `scripts/deploy.sh` (latest stable release, or pass a tag): frozen lockfile, build, PM2 reload with your `ecosystem.config.js`. |
| systemd only | Build the release as above, then `sudo systemctl restart <your-sellf-service>` using your unit's working directory and service name. |
| `docker run` | Pull `ghcr.io/jurczykpawel/sellf:<version>` and recreate the container with the new image, preserving environment, ports and networks. Restart alone retains the old image. |
| Compose: docker-simple / full-stack | If `.env` contains `SELLF_IMAGE`, run `scripts/verify-image.sh <version>` from the `v<version>` release directory and replace the old `SELLF_IMAGE` line with the printed line. Set `SELLF_VERSION=<version>` only if `SELLF_IMAGE` is absent (this way skips the signature check). In the directory with `docker-compose.yml`, check that `docker compose config --images` shows the new image address. Then run `docker compose pull sellf` and `docker compose up -d --force-recreate sellf`. |
| Coolify | Set the image tag, or the release commit for a Dockerfile build, and Redeploy. If the Compose resource defines `SELLF_IMAGE`, run `scripts/verify-image.sh <version>` from the `v<version>` release directory and replace the old `SELLF_IMAGE` line with the printed line. Set `SELLF_VERSION=<version>` only if `SELLF_IMAGE` is absent (this way skips the signature check). Redeploy the resource, then check the running version in Settings → System. |
| Vercel | Deploy the release source with the existing project environment; wait for Ready and promote to production. |
| Netlify | Deploy the release source with the existing site environment; wait for Published. |

After deploying, use Check for updates to verify the running version. The UI
verifies the live version after an in-place restart and retains script failures.
An unavailable launcher is returned as a failed API request, not an accepted
update. Inspect the instance upgrade log when an in-place update fails.

If the update warns that PM2 could not save its process list, the shop may not start when the server restarts — run `pm2 save` again as the user running PM2.

## Which address the application listens on

From the update to 2026.12.6 on, the updater starts the app on `127.0.0.1`,
behind your reverse proxy. A `HOSTNAME` line in `.env.local` always wins. When `SITE_URL` answered
before the update but not with the app on `127.0.0.1` (a proxy that connects from outside, for
example over IPv6 or from a Docker network), the updater uses the previous address again, writes a
warning to the update log and finishes successfully. It does the same when `SITE_URL` did not
answer before the update. An update started in a terminal does not know the previous address, so the
app then listens on all addresses (`::`). A restored previous version that does not answer on `127.0.0.1` within a
minute after a failed update is also started on the previous address. When the updater goes back to
the previous address, limit access to the application port with your firewall (see
[Firewall](/pm2-vps/#3-firewall)).

## Two-stage standalone updater

Updater 2 authenticates the manifest with the installed release key, checks the
signed `min_updater_version`, validates the archive and extracts into a private
temporary directory. It then executes the downloaded release's `scripts/upgrade.sh`
(stage 2) with the same token, installation, progress/log paths and instance lock.
The panel shows the same steps. Packages without stage 2 use the installed fallback.

Files you add to `public/` in the installation directory (logo, verification files) are served by
the running shop. An update replaces that folder with the one of the new release, so add them again
afterwards (the previous folder is in `.backup/public` until the next update).

Starting with the update to 2026.12.7, the standalone updater briefly runs the
new version on a separate local port before replacing files or applying migrations.
The shop is offline during the check. Stripe retries webhook deliveries later.
If the trial fails or the shop port is busy, the updater restarts the installed version.
On a retry after an interruption, it restores the previous version from the backup.
Missing defaults added to `.env.local` stay in place. If PM2 cannot confirm the
restart, check the shop and run `pm2 status` on the server.

Since 2026.12.0 the runner sends all pending migrations of a release in one RPC
call, so PostgreSQL applies them in one transaction. If any file fails, none of
them and none of their registry entries remain; the panel names the failing file
and the database error, and the previous code is restored before it starts.
The updater checks every answer to a migration request it sent, an error message
included, against the migration registry (`supabase_migrations.schema_migrations`).
The answer may have been lost, or may have come from a proxy after the changes were
committed. Without asking the database, the previous code is restored only when the
request never left the server.

| What the registry shows | What the updater does |
|---|---|
| every migration of the release | starts the new version |
| none of them on two consecutive checks | restores the previous code |
| only some of them, or an answer that cannot be read as a list of entries | leaves the application stopped with the code `migration_state_unknown` |

In the last case nobody knows whether the migrations went in, so neither the old
nor the new version starts. If the stopped application cannot report status, the panel
says it cannot confirm completion and directs you to the server log, showing its
path when available. If the log reports an unknown migration outcome, check
`supabase_migrations.schema_migrations` before retrying. The exact range of versions and the
folder with the previous code are in the update log. An empty or unreadable registry answer does not prove
that the database is unchanged.

The updater enables maintenance mode before stopping the application and removes
its own `<stack>/admin-panel/MAINTENANCE` file when the attempt ends.
It keeps the file if the migration outcome is unknown (`migration_state_unknown`)
or if it could not finish restoring the previous version.
In the second case, repeat the update or the database return.
It also leaves any file created by the seller in place.
See [Maintenance mode](/maintenance/).

If the registry shows none of the pending migrations, the panel updater checks
again. It waits 15 seconds after a database error with a SQLSTATE code. If the
connection drops or the reply lacks that code, it waits 70 seconds because
the database may still commit the changes. With longer custom timeouts the
migration may finish after the second check.

Before replacing files, the updater checks with PM2 that the application has stopped.
If the stop fails, the updater tries to bring the shop back.
If you interrupt the update before the migration, or the disk fills up while files
are being replaced, the updater restores the previous version and the panel shows
the error. Once the migration has started, an interrupt has no effect and the
update runs to the end.
If the process was killed or the server lost power, retry the update or the database
return.
Leave `.sellf-swap` and `.backup` in place. If the updater cannot confirm startup,
check `pm2 status` and the update log.

The latest release is found through the `github.com/<repo>/releases/latest`
redirect and release files are downloaded from `releases/download/<tag>/`. Neither
counts towards the GitHub API limit of 60 requests per hour per address, which
servers behind a shared NAT exhaust. When GitHub refuses or cannot be reached, the
panel shows GitHub's message, the HTTP status, that nothing was changed and the
version still running, and when to retry (from `Retry-After` or the rate-limit
reset time when GitHub sends them). A missing release file and an invalid
signature are reported separately.

You can retry immediately after a failed attempt. The panel refuses a new attempt
only while an update holds the instance lock, or within a few seconds of a launch
(double click), unless that launch has already failed.

These changes take effect from the update that follows installing 2026.12.0: the
first hop still runs the previously installed updater.

## Updating from 2026.10.6 or earlier

2026.12.0 requires updater 2, installed by 2026.11.0. For an existing PM2
installation on 2026.10.6 or earlier, first install the **2026.11.0 package**
from an up-to-date local Stackpilot checkout. Replace `<server>` with your SSH
alias; for multiple shops, add `--instance=<instance>` to select the shop:

```bash
curl -fL -o ./sellf-build-2026.11.0.tar.gz \
  https://github.com/jurczykpawel/sellf/releases/download/v2026.11.0/sellf-build.tar.gz
./local/deploy.sh sellf --ssh=<server> --update --build-file=./sellf-build-2026.11.0.tar.gz
```

After 2026.11.0 is running, use the normal update in the admin panel to install
2026.12.0. Pin the first package as above: `--update` without `--build-file`
downloads the latest release, which may already be 2026.12.0.

On 2026.10.6, “No sellf-build.manifest asset found in latest release…” is expected
when the latest release requires updater 2. The old updater stops before changing
code or the database. Use the pinned 2026.11.0 package above rather than retrying
the same panel update.

## Release metadata source

`SELLF_UPDATE_CHECK_URL` optionally points the **server** to a release metadata
mirror or local test fixture, using the GitHub release JSON format. By default the
version comes from the github.com latest-release redirect; release notes are added
when the GitHub API answers and are omitted otherwise. The requests have a
five-second timeout. This setting only changes notification metadata: `upgrade.sh`
still fetches official release assets and verifies the installed signing key.
Do not configure a mirror advertising a release absent from GitHub.

## Regression checks

Run `cd admin-panel && bun run test:upgrade-matrix`. See
[the suite README](https://github.com/jurczykpawel/sellf/blob/main/admin-panel/tests/upgrade-matrix/README.md)
for prerequisites, disposable ports, evidence and remaining platform limits.

## Backup scope

The panel updater saves the previous code in `.backup`. It removes the old `.backup/.env.local` and excludes `.env.local` throughout the backup. Automatic rollback uses the current installation’s `.env.local`.

For a manual rollback, stop the app and restore only the application files. Leave the installation’s `.env.local` in place. Copy it next to `server.js` in `.next/standalone/admin-panel` (or `.next/standalone` for older layouts), then restart the app with the current environment.

From 2026.12.7 the panel attempts a database backup before maintenance. If the database rejects the export, the update continues and the panel and log warn that no file was created. During the one update from 2026.12.6 to 2026.12.7 the open panel is still the old one and does not show this warning: check the update log or the `.database-backups/` directory. The panel warning works from the next update on. The in-database return point is independent. A local error, failed checksum or lost connection stops the update while the shop stays online. The two latest verified gzip files (`.jsonl.gz`) stay in `.database-backups/` under the installation directory. They contain customer data, orders, settings, account records, password hashes, identities and MFA factors. Restrict server access and encrypt any copies you move elsewhere. The files are unencrypted and omit Storage files and live sessions. Keep a separate, tested Supabase backup.

When upgrading from 2026.12.7 to 2027.1.0, the updater also copies the data inside the migration transaction. If the new app fails to start, it tries to restore the previous database before restarting the old app. A new order, refund, account or other data change blocks that return. Rate-limit counters are exempt. A different schema, missing template, older starting version or timeout can also leave the upgraded database in place. When a shop on 2026.12.6 or older updates straight to 2027.1.0, the updater only tries to save the backup file. If the database rejects the export, the update continues without any database copy, so make a Supabase backup first. Check the log for the result and file path. If the registry cannot confirm the outcome, the shop stays stopped. When the database cannot go back, the message after a successful update, or after a failed start, names the reason and the backup file. The panel open during the update from 2026.12.7 is still the old one and does not show this after a success, so check the update log.

**If 2026.12.7 is running and the database stayed on 2027.1.0**, run the update again. The updater skips the migration that already ran and keeps the orders placed since then. Starting the app leaves the seller’s maintenance settings in effect. The shop cannot take orders during maintenance. You cannot use `--restore-database` from the restored 2026.12.7 code.

**Manual return discards later shop changes.** In the installation directory run `bash scripts/upgrade.sh --restore-database "$PWD"`. Review new order and account counts and the changed tables. Enter `RESTORE` only if you accept losing those changes.

The updater enables maintenance mode and stops the app. It then saves and verifies a fresh backup and prints its path before restoring the database. If the backup fails, or you interrupt the command (Ctrl+C, closed terminal) before the database return starts, the updater cancels the return, tries to bring the shop back and removes its maintenance marker. Once the database return has started, interrupting has no effect and the command runs to the end. If startup is unconfirmed, check `pm2 status` and the update log.

New orders will be available only in that file. Their order numbers will not be reused. New accounts can still sign in, but their new profiles, purchases and access disappear.

Run the command again for a new preview and backup if the number of new orders or accounts changes, or if another shop table changes. Once the backup starts, even a change in a table you already reviewed stops the return. Session refreshes do not block it.

The updater also checks the schema, external dependencies and migration history. Automatic return always checks for data changes. If the command reports an unknown outcome, leave the shop stopped and run it again once the registry is readable. If the registry and schema both match 2026.12.7, it restores only the matching code.

You need the previous code in `.backup` and the matching database copy. JSONL alone cannot restore the shop. The database copy contains customer data and stays in `sellf_backup` until the next update replaces the code backup, even if there are no new migrations. To remove it earlier and give up database return, run this in the Supabase SQL Editor while no update is running.

```sql
BEGIN;
DROP FUNCTION IF EXISTS public.sellf_return(boolean,jsonb);
DROP SCHEMA IF EXISTS sellf_backup CASCADE;
COMMIT;
```

2026.12.0 ships one consolidated migration after the 2026.11.0 migrations. Use the files from the target release; do not copy historical development migrations into an installation.

## Release candidates

Release candidates use `2026.12.0-rc.1` (Git tag `v2026.12.0-rc.1`) and are published as prereleases. The normal panel updater follows the stable channel and refuses an RC target. For a test installation, select the exact RC package through Stackpilot's `--build-file`, or the exact RC container tag. RC images do not move `latest` or the monthly image alias. After testing, update to the corresponding stable release through your normal deployment procedure.

## For contributors

Dependency maintenance groups library and Docker updates monthly, and GitHub Actions updates quarterly, with a 14-day cooldown and one open update PR per ecosystem entry. Product-library minor and patch updates are grouped; major changes need a separate release decision. PR classification and labels do not merge anything automatically. Review changes and run the relevant checks before merging.

Release archives and image manifests are signed in separate jobs using the protected `release` environment. Signing jobs validate the manifest and release tag without checking out or running repository code. For self-hosters, the signing key, asset names and signature-verification procedure stay the same; see [release verification](/deployment/#verifying-a-release-build).
