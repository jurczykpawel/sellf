import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'node:os';
import path from 'path';
import { parse } from 'yaml';
import { PINNED_SUPABASE_CLI } from '@/../scripts/schema-snapshot';

const WORKFLOWS_DIR = path.resolve(__dirname, '../../../../.github/workflows');
const buildRelease = readFileSync(path.join(WORKFLOWS_DIR, 'build-release.yml'), 'utf8');
const syncKsef = readFileSync(path.join(WORKFLOWS_DIR, 'sync-ksef-example.yml'), 'utf8');
const lintMigrations = readFileSync(path.join(WORKFLOWS_DIR, 'lint-migrations.yml'), 'utf8');

function jobSource(name: string): string {
  return buildRelease.match(new RegExp(`\\n  ${name}:\\n[\\s\\S]*?(?=\\n  [\\w-]+:\\n|$)`))?.[0] ?? '';
}

// Every third-party action reference in these workflows must be pinned to a
// full commit SHA ("owner/repo@<40-hex-chars>"), not a mutable tag — a tag
// can be moved to point at different, unreviewed code after the workflow is
// merged. actions/* and docker/* (first-party GitHub/Docker orgs) are lower
// risk but pinned here too for consistency; trufflesecurity is pinned
// pre-existing and covered by the same regex.
function unpinnedThirdPartyActions(source: string): string[] {
  const matches = [...source.matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@([^\s#]+)/g)];
  return matches
    .filter(([, , ref]) => !/^[0-9a-f]{40}$/.test(ref))
    .map(([, action, ref]) => `${action}@${ref}`);
}

describe('build-release.yml hardening', () => {
  it('pins every third-party action to a full commit SHA', () => {
    expect(unpinnedThirdPartyActions(buildRelease)).toEqual([]);
  });

  it('builds releases without a shared build cache', () => {
    expect(buildRelease).not.toMatch(/^\s*cache-(from|to):/m);
    const bunSteps = [...buildRelease.matchAll(/uses: oven-sh\/setup-bun@[^\n]+\n\s+with:\n((?: {10}\S[^\n]*\n)+)/g)];
    expect(bunSteps.length).toBeGreaterThan(0);
    for (const [, inputs] of bunSteps) {
      expect(inputs).toContain('no-cache: true');
    }
  });

  it('publishes the plain sha256 checksum next to the release tarball', () => {
    expect(buildRelease).toContain('sha256sum sellf-build.tar.gz > sellf-build.tar.gz.sha256');
  });

  it('publishes both signed manifest formats with a shared archive checksum', () => {
    expect(buildRelease).toContain('bash admin-panel/scripts/ci/write-release-manifests.sh "$MANIFEST_VERSION" sellf-build.tar.gz .');
    expect(buildRelease).toContain('MANIFEST_VERSION="${RELEASE_VERSION#v}"');
    expect(buildRelease).toContain('for manifest in sellf-build*.manifest; do');
    expect(buildRelease).toContain('-in "$manifest" -out "$manifest.sig"');
    expect(buildRelease).toContain('sign-manifest.sh verify "$manifest" "$manifest.sig"');
    expect(buildRelease).toContain(
      'gh release upload "$RELEASE_VERSION" sellf-build.tar.gz sellf-build.tar.gz.sha256 sellf-build*.manifest sellf-build*.manifest.sig',
    );
    expect(buildRelease).toMatch(
      /files:\s*\|\s*\n\s*sellf-build\.tar\.gz\s*\n\s*sellf-build\.tar\.gz\.sha256\s*\n\s*sellf-build\*\.manifest\s*\n\s*sellf-build\*\.manifest\.sig/,
    );
    expect(buildRelease).not.toContain('sellf-build.tar.gz.sha256.sig');
  });

  it('only signs strict YYYY.M.patch tags that match admin-panel/package.json', () => {
    expect(buildRelease).toContain('if ! [[ "$RELEASE_VERSION" =~ ^v?[0-9]{4}\\.([1-9]|1[0-2])\\.(0|[1-9][0-9]*)(-rc\\.[1-9][0-9]*)?$ ]]; then');
    expect(buildRelease).toContain('PACKAGE_VERSION="$(node -p "require(\'./admin-panel/package.json\').version")"');
    expect(buildRelease).toContain('if [ "$MANIFEST_VERSION" != "$PACKAGE_VERSION" ]; then');
  });

  it('runs a blocking bun audit against the real admin-panel bun.lock, not npm audit on a generated lockfile', () => {
    expect(buildRelease).not.toContain('package-lock-only');
    expect(buildRelease).not.toContain('npm audit');
    expect(buildRelease).toMatch(/Dependency audit \(admin-panel\)[\s\S]*?run: bun audit --audit-level=high/);
  });

  it('does not silently swallow the admin-panel dependency audit result', () => {
    const adminAuditBlock = buildRelease.slice(
      buildRelease.indexOf('Dependency audit (admin-panel)'),
      buildRelease.indexOf('Scan for leaked secrets')
    );
    expect(adminAuditBlock).not.toMatch(/^\s*continue-on-error:/m);
  });
});

describe('build-release.yml docker job hardening', () => {
  // Slice job bodies at their top-level YAML keys.
  const dockerJobStart = buildRelease.indexOf('\n  docker:\n');
  const signImageJobStart = buildRelease.indexOf('\n  sign-image:\n');
  const dockerJob = buildRelease.slice(dockerJobStart, signImageJobStart === -1 ? undefined : signImageJobStart);

  it('exposes the pushed image digest and version as job outputs', () => {
    expect(dockerJob).toContain('id: build');
    expect(dockerJob).toMatch(/outputs:\s*\n\s*digest:\s*\$\{\{\s*steps\.build\.outputs\.digest\s*\}\}/);
    expect(dockerJob).toMatch(/outputs:\s*\n[\s\S]*?version:\s*\$\{\{\s*steps\.version\.outputs\.VERSION\s*\}\}/);
  });

  it('validates the release version before logging in to GHCR or pushing', () => {
    const validateIdx = dockerJob.indexOf('if ! [[ "$RELEASE_VERSION" =~ ^v?[0-9]{4}\\.([1-9]|1[0-2])\\.(0|[1-9][0-9]*)(-rc\\.[1-9][0-9]*)?$ ]]; then');
    const loginIdx = dockerJob.indexOf('Login to GHCR');
    const pushIdx = dockerJob.indexOf('Build and push');
    expect(validateIdx).toBeGreaterThan(-1);
    expect(loginIdx).toBeGreaterThan(-1);
    expect(pushIdx).toBeGreaterThan(-1);
    expect(validateIdx).toBeLessThan(loginIdx);
    expect(validateIdx).toBeLessThan(pushIdx);
    expect(dockerJob).toContain('PACKAGE_VERSION="$(node -p "require(\'./admin-panel/package.json\').version")"');
  });

  it('pins every third-party action to a full commit SHA', () => {
    expect(unpinnedThirdPartyActions(dockerJob)).toEqual([]);
  });
});

describe('build-release.yml sign-image job', () => {
  const signImageJob = jobSource('sign-image');
  const publishImageJob = jobSource('publish-image');

  it('exists and depends on both the build and docker jobs', () => {
    expect(signImageJob).not.toBe('');
    expect(signImageJob).toMatch(/needs:\s*\[\s*build\s*,\s*docker\s*\]/);
  });

  it('refuses to run without the release signing key', () => {
    expect(signImageJob).toContain('RELEASE_SIGNING_KEY');
    expect(signImageJob).toMatch(/if \[ -z "\$\{RELEASE_SIGNING_KEY:-\}" \]; then/);
  });

  it('validates the image digest shape before writing the manifest', () => {
    expect(jobSource('docker')).toMatch(/\^sha256:\[0-9a-f\]\{64\}\$/);
  });

  it('writes a two-line image manifest with version and image digest reference', () => {
    expect(jobSource('docker')).toContain("printf 'version=%s\\nimage=ghcr.io/%s/sellf@%s\\n'");
  });

  it('signs the image manifest and verifies it against the embedded release key before upload', () => {
    expect(signImageJob).toContain('openssl pkeyutl -sign -inkey "$KEY_FILE" -rawin -in "$manifest" -out "$manifest.sig"');
    expect(publishImageJob).toContain('sign-manifest.sh verify sellf-image.manifest sellf-image.manifest.sig');
  });

  it('uploads both the image manifest and its signature to the release', () => {
    expect(publishImageJob).toMatch(/gh release upload[\s\S]*sellf-image\.manifest[\s\S]*sellf-image\.manifest\.sig/);
  });

  it('pins every third-party action to a full commit SHA', () => {
    expect(unpinnedThirdPartyActions(signImageJob)).toEqual([]);
  });
});

describe('lint-migrations.yml hardening', () => {
  it('pins bun to an explicit version instead of "latest"', () => {
    expect(lintMigrations).not.toContain('bun-version: latest');
    expect(lintMigrations).toContain('bun-version: 1.3.14');
  });

  it('pins its actions to full commit SHAs', () => {
    expect(unpinnedThirdPartyActions(lintMigrations)).toEqual([]);
  });

  it('fetches tags for the append-only order check and runs the schema snapshot check', () => {
    expect(lintMigrations).toMatch(/lint:[\s\S]*?fetch-depth: 0[\s\S]*?run: bun run lint:migrations/);
    expect(lintMigrations).toMatch(/schema-snapshot:[\s\S]*?run: bun run schema:check/);
    expect(lintMigrations).toContain('supabase/migration-order.txt');
  });
});

describe('migration gates use the pinned Supabase CLI', () => {
  it('installs exactly PINNED_SUPABASE_CLI wherever schema:check runs', () => {
    for (const workflow of [lintMigrations, buildRelease]) {
      const versions = [...workflow.matchAll(/supabase\/setup-cli@[0-9a-f]{40}[^\n]*\n\s*with:\s*\n\s*version: ([\d.]+)/g)].map(m => m[1]);
      expect(versions.length).toBeGreaterThan(0);
      expect(new Set(versions)).toEqual(new Set([PINNED_SUPABASE_CLI]));
    }
  });
});

describe('build-release.yml migration gate', () => {
  const migrationsJob = buildRelease.slice(buildRelease.indexOf('\n  migrations:\n'), buildRelease.indexOf('\n  verify-playerstack-bundle:\n'));

  it('lints against the previous release tag in release mode and checks the schema snapshot', () => {
    expect(migrationsJob).toContain('fetch-depth: 0');
    expect(migrationsJob).toContain(`git describe --tags --abbrev=0 --match 'v[0-9]*' "\${GITHUB_SHA}^"`);
    expect(migrationsJob).toContain('bun run lint:migrations --release');
    expect(migrationsJob).toContain('bun run schema:check');
  });

  it('blocks the tarball and the Docker image on the migration gate', () => {
    expect(buildRelease).toMatch(/\n  build:\n[\s\S]*?needs: \[test, migrations, verify-playerstack-bundle\]/);
    expect(buildRelease).toMatch(/\n  docker:\n[\s\S]*?needs: \[test, migrations, verify-playerstack-bundle\]/);
  });
});

describe('build-release.yml version consistency', () => {
  it('fails the release unless every version location equals the tag (release:bump --check)', () => {
    const testJob = buildRelease.slice(buildRelease.indexOf('\n  test:\n'), buildRelease.indexOf('\n  migrations:\n'));
    expect(testJob).toContain('run: bun run release:bump --check "${RELEASE_VERSION#v}"');
  });
});

describe('sync-ksef-example.yml hardening', () => {
  it('publishes a patch for review with a read-only token', () => {
    expect(syncKsef).not.toMatch(/\bgit push\b/);
    expect(syncKsef).not.toContain('create-pull-request');
    expect(syncKsef).not.toMatch(/:\s*write\b/);
    expect(syncKsef).toMatch(/permissions:\s*\n\s*contents:\s*read\b/);
    expect(syncKsef).toContain('actions/upload-artifact@');
    expect(syncKsef).toContain('ksef-example.patch');
  });

  it('pins its actions to full commit SHAs', () => {
    expect(unpinnedThirdPartyActions(syncKsef)).toEqual([]);
  });
});

describe('release candidates stay in the explicit channel', () => {
  it('requires an explicit prerelease flag and propagates it to manual releases', () => {
    expect(buildRelease).toContain('prerelease: ${{ inputs.prerelease }}');
    expect(buildRelease).toContain("github.event.release.prerelease == true");
    expect(buildRelease).toContain('"$PRERELEASE" != true');
  });
  // Which names each release gets is run for real in release-server.test.ts (publish-image).
  it('turns off implicit latest aliases of the image metadata', () => {
    expect(buildRelease).toContain('latest=false');
  });
});

describe('release version shell gates', () => {
  const gates = [...buildRelease.matchAll(/          if ! \[\[ "\$RELEASE_VERSION"[\s\S]*?(?=          PACKAGE_VERSION=)/g)].map(m => m[0]);
  it.each([
    ['v2026.11.1', 'false', 0],
    ['v2026.11.1-rc.1', 'true', 0],
    ['v2026.11.1-rc.1', 'false', 1],
    ['v2026.11.1-beta.1', 'true', 1],
    ['v2026.13.1', 'false', 1],
    ['v2026.11.1-rc.0', 'true', 1],
    ['v2026.11.01', 'false', 1],
  ])('validates %s with prerelease=%s', (version, prerelease, status) => {
    expect(gates).toHaveLength(2);
    for (const gate of gates) {
      expect(spawnSync('bash', ['-c', gate], { env: { ...process.env, RELEASE_VERSION: String(version), PRERELEASE: String(prerelease) } }).status).toBe(status);
    }
  });
});

describe('release version inputs', () => {
  const steps = [...buildRelease.matchAll(/      - name: Get version\n[\s\S]*?(?=\n      - name:)/g)].map(m => m[0]);
  it.each(['release', 'workflow_dispatch'])('selects the version literally for %s', (event) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sellf-version-step-'));
    try {
      for (const [index, step] of steps.entries()) {
        const output = path.join(dir, String(index));
        const shell = step.split('run: |')[1];
        const version = 'v2026.11.1-rc.1';
        const result = spawnSync('bash', ['-eu', '-c', shell], { encoding: 'utf8', env: {
          ...process.env, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output,
          RELEASE_TAG: event === 'release' ? version : 'unused',
          INPUT_VERSION: event === 'workflow_dispatch' ? version : 'unused', PRERELEASE: 'true',
        } });
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(output, 'utf8')).toBe(`VERSION=${version}\nPRERELEASE=true\n`);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('passes event and dispatch versions through the environment in both jobs', () => {
    expect(steps).toHaveLength(2);
    for (const step of steps) {
      const shell = step.split('run: |')[1];
      expect(shell).not.toContain('${{');
      expect(step).toContain('RELEASE_TAG: ${{ github.event.release.tag_name }}');
      expect(step).toContain('INPUT_VERSION: ${{ inputs.version }}');
      expect(shell).toContain('$RELEASE_TAG');
      expect(shell).toContain('$INPUT_VERSION');
    }
  });
});

describe('a key is in a job only while it is used', () => {
  const deployDocs = parse(readFileSync(path.join(WORKFLOWS_DIR, 'deploy-docs.yml'), 'utf8'));

  it('clones the public playerstack repository without any key', () => {
    const job = parse(buildRelease).jobs['verify-playerstack-bundle'];
    expect(JSON.stringify(job)).not.toMatch(/secrets\.|ssh/i);
    const clone = job.steps.find((step: { run?: string }) => step.run?.includes('git clone'));
    expect(clone.run).toContain('git clone --no-checkout https://github.com/jurczykpawel/playerstack.git /tmp/playerstack\n');
    expect(clone.env.GIT_TERMINAL_PROMPT).toBe('0');
  });

  it('publishes the docs from their own environment', () => {
    expect(deployDocs.jobs.deploy.environment).toBe('docs');
  });

  it('builds the docs without the Cloudflare token', () => {
    expect(JSON.stringify(deployDocs.jobs.build)).not.toContain('secrets.');
    expect(JSON.stringify(deployDocs.jobs.build)).toContain('npm run build');
  });

  it('publishes the built docs in a job that runs no repository or npm command', () => {
    const { deploy } = deployDocs.jobs;
    expect(deploy.needs).toBe('build');
    expect(deploy.steps.map((step: { uses?: string }) => step.uses?.split('@')[0])).toEqual([
      'actions/download-artifact', 'cloudflare/wrangler-action',
    ]);
    expect(unpinnedThirdPartyActions(readFileSync(path.join(WORKFLOWS_DIR, 'deploy-docs.yml'), 'utf8'))).toEqual([]);
  });
});

describe('build-release.yml scans tracked files for keys', () => {
  it('runs the public text scanner over the repository in the test job', () => {
    expect(jobSource('test')).toContain('run: python3 .github/scripts/scan_tracked_secrets.py');
  });
});

describe('every workflow', () => {
  const files = readdirSync(WORKFLOWS_DIR).filter(file => /\.ya?ml$/.test(file));
  interface Step { uses?: string; with?: Record<string, unknown> }

  it('leaves the security review to a local run, because Actions logs are public', () => {
    expect(existsSync(path.join(WORKFLOWS_DIR, 'security-review.yml'))).toBe(false);
    for (const file of files) {
      expect(readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8')).not.toContain('claude-code-security-review');
    }
  });

  it('checks out without leaving the token in the git config', () => {
    const offenders = files.flatMap(file => Object.entries<{ steps?: Step[] }>(
      parse(readFileSync(path.join(WORKFLOWS_DIR, file), 'utf8')).jobs,
    ).flatMap(([job, { steps = [] }]) => steps
      .filter(step => step.uses?.startsWith('actions/checkout@') && step.with?.['persist-credentials'] !== false)
      .map(() => `${file}: ${job}`)));
    expect(offenders).toEqual([]);
  });
});
