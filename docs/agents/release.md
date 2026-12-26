# Creating a release

Releases are manual. CI builds the `sellf-build.tar.gz` artifact automatically.

**Versioning: CalVer `YYYY.M.patch`** (e.g. `2026.3.0`, `2026.3.1`). Year + month of release + patch counter within that month. No semver — Sellf is an end-user product, not a library.

**Bump the version with one command** (repo root or admin-panel): `bun run release:bump 2026.3.0`.
It checks CalVer, that the version is newer than the current one, that a new month starts at `.0`,
that no tag exists and that the files agree, then writes all locations:

| File | Field | Example |
|------|-------|---------|
| `package.json` (root) | `"version"` | `"2026.3.0"` |
| `admin-panel/package.json` | `"version"` | `"2026.3.0"` |
| `docker-compose.yml` | `image` default | `${SELLF_VERSION:-2026.3.0}` |
| `.env.docker.example` | commented `SELLF_VERSION` | `2026.3.0` |
| `README.md` | version badge URL | `version-2026.3.0-blue` |

A new place that carries the version goes into `VERSION_FILES` in `admin-panel/scripts/release-bump.ts`.
The release build fails unless `bun run release:bump --check <tag version>` passes (all files agree,
the version equals the tag and is valid CalVer).

**Release notes** are drafted from Conventional Commit prefixes since the last tag (Sellf merges
local branches without PRs, so there are no PR labels): `bun run release:notes --out /tmp/release-notes.md`.
Sections: Breaking changes (`type!:` or a `BREAKING CHANGE: <what to do>` footer — write one for
every incompatible change; the whole footer is copied, continuation lines and paragraphs included, up
to the next footer such as `Co-Authored-By:`), New features (`feat`), Fixes (`fix`), Performance, Documentation, Tests,
Dependencies (`chore(deps)`), Maintenance. Only the Highlights are written by hand (replace the
marker); `bun run release:notes --check /tmp/release-notes.md` must pass before `gh release create`.

**Refresh the disposable e-mail domain list** before a release: copy `domains.json` of a newer commit of `github.com/unkn0w/disposable-email-domain-list` to `admin-panel/src/lib/services/disposable-email-domains.json`, review the diff and write the commit into the `.LICENSE` file beside it.

**Before creating a release, always run tests:**

- run admin-panel/scripts/run-stripe-live-e2e.sh before every release

```bash
cd admin-panel
bun tt              # vitest unit tests — MUST pass before every release
```

Then commit, push, and create the release:

```bash
git add -A && git commit -m "chore: bump version to 2026.3.0"
git push

# Create release → CI builds tar.gz and attaches to release
gh release create v2026.3.0 --title "Sellf v2026.3.0" --notes-file /tmp/release-notes.md

# Or trigger build without release tag
gh workflow run build-release.yml -f version=v2026.3.0
```

# Dependabot policy

Libraries and Docker images are grouped monthly; Actions quarterly. Version
updates have a 14-day cooldown (30 days for Bun/npm majors where enabled) and
one open PR per ecosystem. Bun tracks the existing
`admin-panel/bun.lock`; the built-in MCP endpoint shares that dependency tree.
`.github/workflows/dependabot-auto-merge.yml` only classifies and labels PRs:
**safe** (non-major docs-site updates), **ci** (Actions), **release-batch** (shipped
dependencies, Docker and majors), and **security** (takes precedence). All
merging is reviewed. Release-owned PRs
are folded into the release branch with Bun 1.3.14 lockfiles and the full gate.
`build-release.yml` blocks a release while a release-batch/security PR is older than
24 hours. Bun version updates do not provide Dependabot security PRs; the blocking
release audit remains required.

# CI pipeline (`.github/workflows/build-release.yml`)

Triggered by: `release created` event or `workflow_dispatch`.

Steps: `dependabot-gate` → `test` (version files agree with the tag, typecheck, lint, audits, key scan of tracked files, secret scan) and
`migrations` (`lint:migrations --release` against the previous tag, `schema:check`) → `build` (archive and unsigned manifests) and `docker` (image and unsigned manifest).
`sign-build` and `sign-image` sign artifacts in the release environment; separate
`publish-build` and `publish-image` jobs verify and publish them. A failing migration
gate stops both artifacts.

Before opening the release PR, run the security review locally with
`.github/security-scan-instructions.md` and keep its result outside the repository. It does not run
in Actions: the logs of a public repository are public.

`.github/scripts/scan_tracked_secrets.py` reads every tracked file with the rules of the public text guard
(category `secret` only) and fails on a match, naming the file and the rule. A test value goes on its
`ALLOWED` list as (path, rule). `verify-playerstack-bundle` clones the public playerstack repository
over HTTPS, without a key. `deploy-docs.yml` builds in a job without secrets and publishes the artifact
from a second job in the `docs` environment that has the Cloudflare token and runs no repository or docs-site code.

# Public text guard

`public-text-guard.yml` moderates issues, comments, pull request texts, review comments and discussions
as they arrive; `public-text-guard-sweep.yml` reads reviews, review comments and commit comments of the
last hour every 30 minutes. Both run `.github/scripts/public_text_guard_action.py`.

- A redacted thread (pull request, review body, issue or discussion with other people's comments) gets
  `needs-review`: clear its edit history by hand.
- A match of a private pattern as the only finding leaves a private copy and nothing public. A failed
  copy is then silent too: look for it in the moderation repository.
- Three or more different e-mail or public IP addresses in one entry go to review.
- Above 20 runs of one author in an hour (entries per author in a sweep) only the rules apply: keys are
  still removed, a possible secret is labelled, nothing is sent to Jev.
- A commit comment cannot be labelled; a doubtful one is only copied.
- `PUBLIC_GUARD_TOKEN` needs write access to the public repository's issues, pull requests, discussions
  and contents (deleting commit comments).
- `.github/scripts/public_text_guard.py` is a copy of the maintainer's scanner: edit the original, then
  `public-text-guard --sync`.

The tar.gz contains: `.next/` (with `standalone/admin-panel/server.js`), `package.json`, `public/`, `supabase/migrations/`, `supabase/templates/`.

**Important:** The standalone output has a nested `admin-panel/` directory inside `.next/standalone/` because the CI builds from `admin-panel/` with a parent `package.json` at repo root. Next.js file tracing detects the parent and creates this nested structure.

# Upgrade runtime release gate

Run `cd admin-panel && bun run test:upgrade-matrix` before releasing changes to
upgrades, deployment images or migration delivery. The suite builds local images,
uses a disposable Supabase project on ports 55321/55322, checks authenticated
API and real UI states, Compose version persistence and external migrations, and
runs the signed updater with real PM2. See `tests/upgrade-matrix/README.md`.
Never point it at the shared development stack. Raw SQL unit tests use
`SUPABASE_DB_CONTAINER`; set it alongside the Supabase URL for isolated test runs.

`SELLF_DEPLOYMENT_RUNTIME` selects deployment instructions; only preflight-ready
standalone PM2 enables in-place upgrades. `SELLF_UPDATE_CHECK_URL` overrides only
notification metadata. Containers and managed hosts require external migrations.
See `docs-site/src/content/docs/ui-upgrades.md` and its Polish version.

# Release signing

Before packaging and signing, the release build runs
`admin-panel/scripts/check-build-artifact.sh` against `.next/server` and every
standalone `.next/server` tree. No placeholder host/key literals are allowlisted in
server artifacts. `node admin-panel/scripts/run-runtime-url-tests.mjs` builds with
CI placeholders and runs production on port 3777 with runtime `SITE_URL`; it verifies
real Mailpit login/free-access emails, Stripe embed return URLs, sitemap and metadata.
It requires an existing local Supabase, the 3777 Auth redirect allowlist, and a test-mode
Stripe key. It never resets the database; fixtures belong only to that test run.
The production E2E solves real ALTCHA challenges because provider=none is fail-closed
in production. The full test runner includes this release regression.

For the updater-1 bridge, releases carry the four legacy assets: `sellf-build.tar.gz`, `sellf-build.tar.gz.sha256` (plain
`sha256sum` output, unsigned, kept for tools that read it), `sellf-build.manifest` and
`sellf-build.manifest.sig`. The manifest is exactly two LF-terminated lines, in this order, with
nothing after the second newline:

```
version=2026.10.0
sha256=<64 lowercase hex: sha256 of sellf-build.tar.gz>
```

Starting with 2026.11.0, CI also publishes `sellf-build.v2.manifest` and its
Ed25519 `.sig`. Its exact format is the two legacy lines above followed by
`min_updater_version=1` and a final LF. The new bootstrap and API prefer V2;
an incomplete/invalid V2 pair never falls back to legacy. The installed script's
public key verifies both formats. `scripts/ci/write-release-manifests.sh` reads
`MIN_UPDATER_VERSION` from `upgrade.sh`: while it is 1, CI retains the signed
two-line legacy manifest because 10.6 rejects additional fields. When the minimum
increases, legacy assets MUST NOT be published (otherwise updater 1 could bypass
the minimum). Never clobber a published bridge release with a higher minimum;
create a new release. A blocked panel shows the Stackpilot recovery command.

`version` is the release tag without its leading `v` (CalVer `YYYY.M.patch`). The `.sig` is a raw
Ed25519 signature over the exact manifest bytes (`openssl pkeyutl -sign -rawin`).
The build writes manifests and uploads the archive separately. `sign-build` downloads only
manifests on a fresh runner with `environment: release`, signs them with the PEM secret
`RELEASE_SIGNING_KEY`, and returns only signatures. It has no checkout or dependency install.
`publish-build` verifies signatures against the public key embedded in `upgrade.sh` (which
must equal `release-signing-key.pub.pem`) and checks the archive checksum before publishing.
Missing keys, invalid versions, or failed verification stop publication. Stable CalVer tags
and explicit `-rc.N` prereleases use the same manifest contract; RCs publish only V2.

- **Trust anchor:** the PEM between `# release-signing-key:start` / `:end` in `upgrade.sh`. The check
  uses the copy in the **already-installed** script, never anything from the download.
  `admin-panel/scripts/release-signing-key.pub.pem` is an auditable mirror; a unit test keeps it
  byte-identical to the embedded key. Rotating the key = ship a release signed with the OLD key
  that contains the NEW public key, then switch the secret.
- **Order in `upgrade.sh`:** download manifest + `.sig` → verify signature → parse manifest (strict
  legacy two-line or V2 three-line format; version must equal the release tag minus its `v`) → compare with the installed version →
  download tarball → sha256 against the manifest → archive entry validation → extract.
- **Installed version:** first line of `<install dir>/version.txt` (written by CI from
  `package.json`, copied on every install/upgrade), falling back to `version` in
  `<install dir>/package.json`. Unreadable → the upgrade is refused.
- **Version rule:** fields compared as numbers (`2026.10.0` > `2026.9.10`); a `v` on the installed
  version is ignored. Older than installed → refused. Equal → reinstalled through the normal install
  path with every check (the admin UI's "Reinstall" button). Newer → installed.
- **No override:** a missing or invalid signature, a malformed manifest, or an older version is
  always refused; there is no environment switch. OpenSSL ≥ 1.1.1 with Ed25519 is required (not
  LibreSSL).
- **Bootstrap:** delegation starts only once updater 2 is installed. Unmodified 10.6 verifies
  the legacy manifest and applies its own steps, even when the archive contains stage 2.
  Its in-place self-copy can also cause trailing shell errors after `done`; prefer updated
  Stackpilot for this first hop. Updater 2 replaces installed scripts atomically.

Verify a release by hand (only `openssl` + `sha256sum` needed):

```bash
V=v2026.10.0   # release tag
for f in sellf-build.tar.gz sellf-build.manifest sellf-build.manifest.sig; do
  curl -fsSLO "https://github.com/jurczykpawel/sellf/releases/download/$V/$f"; done
curl -fsSLO https://raw.githubusercontent.com/jurczykpawel/sellf/main/admin-panel/scripts/release-signing-key.pub.pem
openssl pkeyutl -verify -pubin -inkey release-signing-key.pub.pem -rawin \
  -in sellf-build.manifest -sigfile sellf-build.manifest.sig          # "Signature Verified Successfully"
grep -qx "sha256=$(sha256sum sellf-build.tar.gz | awk '{print $1}')" sellf-build.manifest \
  && echo "sellf-build.tar.gz: OK"                                    # hash matches the signed manifest
grep -x "version=${V#v}" sellf-build.manifest                        # signed version is the tag you asked for
```

# Docker image signing

The `docker` job runs only on the release tag, pushes `ghcr.io/<owner>/sellf` by digest without
any tag and exposes that digest as a job output. The same strict version gate as the tarball
manifest runs before login/push. `publish-image` names the image after the signature is verified
(`docker buildx imagetools create` on the digest of the signed manifest): the version always,
`<year>.<month>` for a stable release, `latest` only for a stable `release` event. Both sign jobs
refuse a stable version whose commit is not in the history of `main`; `-rc.N` tags come from
release branches and skip that check.

The Docker job writes `sellf-image.manifest` from the verified pushed digest.
`sign-image` (`needs: [build, docker]`) downloads that manifest on a fresh runner with
`environment: release`, signs it without checkout or dependencies, and returns its signature.
`publish-image` waits for `publish-build`, verifies with the updater's embedded key, and
uploads the manifest and signature to the existing release. The image manifest contains
exactly two LF-terminated lines, nothing after the second newline:

```
version=2026.10.0
image=ghcr.io/jurczykpawel/sellf@sha256:<64 lowercase hex>
```

Line 2 is `image=`, never `sha256=` — that keeps this format disjoint from `sellf-build.manifest`
(line 2 `sha256=`), so a signed tarball manifest can never be replayed as an image manifest or vice
versa. Signing uses OpenSSL Ed25519 over the exact manifest bytes, as for the tarball.
Publication uses `admin-panel/scripts/ci/sign-manifest.sh verify` with the public key
embedded in `upgrade.sh`. `RELEASE_SIGNING_KEY` exists only as a secret of the `release`
environment, and only a repository administrator creates, moves or deletes `v*` tags.
No signing job executes repository
scripts or installs dependencies.

If the `docker` job fails, image signing and publication are skipped: the tarball release stays valid for PM2
installs, and a Docker install refuses cleanly for lacking a signed image rather than falling back to
an unsigned one.

Verify a released image by hand:

```bash
V=v2026.10.0
for f in sellf-image.manifest sellf-image.manifest.sig; do
  curl -fsSLO "https://github.com/jurczykpawel/sellf/releases/download/$V/$f"; done
curl -fsSLO https://raw.githubusercontent.com/jurczykpawel/sellf/main/admin-panel/scripts/release-signing-key.pub.pem
openssl pkeyutl -verify -pubin -inkey release-signing-key.pub.pem -rawin \
  -in sellf-image.manifest -sigfile sellf-image.manifest.sig          # "Signature Verified Successfully"
grep -x "version=${V#v}" sellf-image.manifest                        # signed version is the tag you asked for
IMAGE_REF="$(grep '^image=' sellf-image.manifest | cut -d= -f2-)"
docker pull "$IMAGE_REF"                                              # pulls by digest, not by mutable tag
docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$IMAGE_REF"
```

# Deploying to server (stackpilot)

Deploy scripts live in a separate repo: `jurczykpawel/stackpilot`.

```bash
# Fresh install
./local/deploy.sh sellf --ssh=mikrus --domain=example.com

# Update an existing instance (downloads latest GitHub release tarball)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa
./local/deploy.sh sellf --ssh=mikrus --update --instance=demo

# Update with local build file (when no release exists yet)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa --build-file=~/sellf-build.tar.gz

# Restart only (after .env.local changes, no file update)
./local/deploy.sh sellf --ssh=mikrus --update --instance=tsa --restart
```

Multi-instance: pass `--instance=<name>` so the script targets the right
`/opt/stacks/sellf-<name>/` directory and `pm2 restart sellf-<name>`.

# Server instances

| Instance | Directory | PM2 name | Port |
|----------|-----------|----------|------|
| Production (TSA) | `/opt/stacks/sellf-tsa/` | `sellf-tsa` | 3333 |
| Demo | `/opt/stacks/sellf-demo/` | `sellf-demo` | 3334 |

## Demo reset function (after every demo update)

Cron on the demo server runs `scripts/demo-reset.sh`, which calls the RPC `demo_reset_data`. Neither
`upgrade.sh` nor Stackpilot installs that function, so after every demo update load it from the released tag.
The demo database is Supabase Cloud: the SQL goes through the Management API (`SUPABASE_ACCESS_TOKEN` = a token
with database write access to the demo project), and `ssh mikrus` only supplies the project ref.
Run the block in bash.

```bash
(   # subshell: any failed check stops here and nothing is sent
  set -euo pipefail
  : "${VERSION:?}" "${SUPABASE_ACCESS_TOKEN:?}" "${DEMO_PROJECT_REF:?the demo Supabase project ref (sellf-release skill)}"
  REF=$(ssh mikrus "grep -E '^SUPABASE_URL=' /opt/stacks/sellf-demo/admin-panel/.env.local" \
    | sed -nE 's#.*https://([a-z0-9]+)\.supabase\.co.*#\1#p')
  [ -n "$REF" ] && [ "$REF" = "$DEMO_PROJECT_REF" ] \
    || { echo "STOP: project ref '$REF' is not the demo '$DEMO_PROJECT_REF'" >&2; exit 1; }
  SQL=$(git show "v${VERSION}:scripts/demo-reset-function.sql")
  [ -n "$SQL" ] || { echo "STOP: no SQL in tag v$VERSION" >&2; exit 1; }
  printf '%s\n' "$SQL" | jq -Rs '{query: .}' \
    | curl -sS --fail-with-body -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
        -H @<(printf 'Authorization: Bearer %s\n' "$SUPABASE_ACCESS_TOKEN") \
        -H 'Content-Type: application/json' --data-binary @-
)
```

The function itself raises `not a demo database` when the database has users but no demo admin.

Then run one reset by hand, with the command of the cron line (`ssh mikrus "crontab -l | grep demo-reset"`,
including its redirect), and check:

```bash
ssh mikrus "tail -3 /var/log/sellf-demo-reset.log"   # "Demo database reset completed successfully."
curl -fsS https://demo.sellf.app/api/health
```

The release gate tests the function on the release schema, on every RC
(`admin-panel/tests/unit/scripts/demo-reset-database.integration.test.ts`, in `bun run tt`, the gate's `unit` lane).

<!-- Moved from AGENTS.md (Z-0032, 2026-12-14); rules unchanged. -->

## Documentation release gate

[docs/release-docs.json](../release-docs.json) is the persistent documentation ledger.
Every non-merge `feat`, `fix`, or `perf` commit, and every commit with `!` or a
`BREAKING CHANGE:` footer, requires an entry keyed by its **full 40-character SHA**.
Ordinary `chore`, `test`, `docs`, `ci`, `refactor`, and untyped commits are technical;
use `feat`/`fix`/`perf` for behaviour changes, never relabel them to avoid this gate.
Merge commits are excluded; all their constituent commits are checked, including side branches.

After committing a behaviour change, add its entry in a follow-up `docs:` commit in
the same package (no rewriting history). Values are nonempty arrays of English paths
relative to `docs-site/src/content/docs/`, e.g. `["custom-checkout.md", "webhooks.md"]`.
Each path requires an existing EN **and** `pl/` file. A technical `fix` that changes
no documented behaviour may instead use `["none — specific reason"]`; `none` alone
is invalid. Do not delete old entries: stable tags scope validation to each release.

`release:bump` (including `--check`, used by release CI) refuses missing records,
invalid records, or missing pages **before writing versions**. It checks the range
from the latest reachable stable CalVer tag older than the target version to HEAD;
RC tags never replace that baseline. A clone without stable tags must fetch them.
`release:notes` validates the same range and appends links/reasons from the same
ledger to the corresponding change bullets. `--from` changes the notes range only;
it cannot shorten the documentation gate. No docs-skip flag exists.

Definition of done: update the relevant EN+PL documentation together with the
behaviour, add the ledger entry, and have the reviewer check both like tests.
Before **every** stable/RC tag, the release agent must read the full changes and
ledger, open every referenced page, compare its claims with current code
(`file:line` evidence in the private release tracker), fix discrepancies, review
all `none` reasons, and successfully build `docs-site`. A passing ledger proves
coverage and file existence; this mandatory review proves content accuracy.
