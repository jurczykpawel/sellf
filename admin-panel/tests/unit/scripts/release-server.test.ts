/** What a seller's server is allowed to run and how: release workflow, install script, instructions and defaults. */
import { execFileSync, spawnSync } from 'child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = path.resolve(__dirname, '../../../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
interface Step { name?: string; id?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }
const workflow = parse(read('.github/workflows/build-release.yml'));
const jobs = workflow.jobs as Record<string, { steps: Step[] }>;
const temp = () => mkdtempSync(path.join(tmpdir(), 'sellf-release-server-'));
const stub = (dir: string, name: string, body: string) => {
  writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`);
  chmodSync(path.join(dir, name), 0o755);
};
const shell = (script: string, env: Record<string, string>, cwd: string) =>
  spawnSync('bash', ['-euo', 'pipefail', '-c', script], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });

describe('release images get a version only after signing', () => {
  const step = (job: string, find: (s: Step) => boolean) => jobs[job].steps.find(find)!;

  it('pushes the image by digest, without tags', () => {
    const build = step('docker', (s) => !!s.uses?.startsWith('docker/build-push-action'));
    expect(build.with?.tags).toBeUndefined();
    expect(String(build.with?.outputs)).toContain('push-by-digest=true');
  });

  it.each([
    ['tag', 'v2026.12.6', 0],
    ['branch', 'main', 1],
    ['tag', 'v2026.12.5', 1],
  ])('accepts only the release tag as ref (%s %s)', (type, name, status) => {
    const dir = temp();
    mkdirSync(path.join(dir, 'admin-panel'));
    writeFileSync(path.join(dir, 'admin-panel/package.json'), '{"version":"2026.12.6"}');
    const gate = step('docker', (s) => s.name === 'Validate release version');
    const result = shell(gate.run!, { RELEASE_VERSION: '2026.12.6', PRERELEASE: 'false', GITHUB_REF_TYPE: type, GITHUB_REF_NAME: name }, dir);
    expect(result.status, result.stdout).toBe(status);
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(['sign-build', 'sign-image'].flatMap((job) => [
    [job, 'v2026.12.6', 'behind', 0],
    [job, 'v2026.12.6', 'diverged', 1],
    [job, 'v2026.12.6-rc.1', 'diverged', 0],
  ] as const))('%s signs %s with a commit that is %s main: exit %i', (job, tag, compare, status) => {
    const dir = temp();
    stub(dir, 'gh', `echo ${compare}`);
    execFileSync('openssl', ['genpkey', '-algorithm', 'ED25519', '-out', path.join(dir, 'key.pem')]);
    const version = tag.slice(1);
    const hash = 'a'.repeat(64);
    writeFileSync(path.join(dir, 'sellf-build.v2.manifest'), `version=${version}\nsha256=${hash}\nmin_updater_version=2\n`);
    writeFileSync(path.join(dir, 'sellf-image.manifest'), `version=${version}\nimage=ghcr.io/o/sellf@sha256:${hash}\n`);
    const sign = step(job, (s) => !!s.env?.RELEASE_SIGNING_KEY);
    const result = shell(sign.run!, {
      PATH: `${dir}:${process.env.PATH}`, RELEASE_SIGNING_KEY: readFileSync(path.join(dir, 'key.pem'), 'utf8'),
      GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: tag, GITHUB_EVENT_NAME: 'release', GITHUB_SHA: 'abc', GITHUB_REPOSITORY: 'o/sellf',
    }, dir);
    expect(result.status, result.stdout + result.stderr).toBe(status);
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['2026.12.6', 'false', 'release', ['2026.12.6', '2026.12', 'latest']],
    ['2026.12.6', 'false', 'workflow_dispatch', ['2026.12.6', '2026.12']],
    ['2026.12.6-rc.1', 'true', 'release', ['2026.12.6-rc.1']],
  ])('publish-image tags the signed digest (%s, prerelease %s, %s)', (version, prerelease, event, tags) => {
    const dir = temp();
    stub(dir, 'docker', 'echo "$@" > "$DIR/docker-args"');
    const image = `ghcr.io/o/sellf@sha256:${'b'.repeat(64)}`;
    writeFileSync(path.join(dir, 'sellf-image.manifest'), `version=${version}\nimage=${image}\n`);
    const tag = step('publish-image', (s) => !!s.run?.includes('imagetools create'));
    const steps = jobs['publish-image'].steps;
    expect(steps.indexOf(tag)).toBeGreaterThan(steps.findIndex((s) => s.run?.includes('sign-manifest.sh verify')));
    const result = shell(tag.run!, { PATH: `${dir}:${process.env.PATH}`, DIR: dir, RELEASE_VERSION: `v${version}`, PRERELEASE: prerelease, GITHUB_EVENT_NAME: event }, dir);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const args = readFileSync(path.join(dir, 'docker-args'), 'utf8').trim().split(' ');
    expect(args.filter((a) => a.startsWith('ghcr.io/o/sellf:'))).toEqual(tags.map((t) => `ghcr.io/o/sellf:${t}`));
    expect(args.at(-1)).toBe(image);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('scripts/verify-image.sh', () => {
  function verify(tamper: boolean) {
    const dir = temp();
    for (const sub of ['scripts', 'admin-panel/scripts', 'release']) mkdirSync(path.join(dir, sub), { recursive: true });
    copyFileSync(path.join(root, 'scripts/verify-image.sh'), path.join(dir, 'scripts/verify-image.sh'));
    const key = path.join(dir, 'key.pem');
    const manifest = path.join(dir, 'release/sellf-image.manifest');
    execFileSync('openssl', ['genpkey', '-algorithm', 'ED25519', '-out', key]);
    execFileSync('openssl', ['pkey', '-in', key, '-pubout', '-out', path.join(dir, 'admin-panel/scripts/release-signing-key.pub.pem')]);
    const image = `ghcr.io/jurczykpawel/sellf@sha256:${'c'.repeat(64)}`;
    writeFileSync(manifest, `version=2026.12.6\nimage=${image}\n`);
    execFileSync('openssl', ['pkeyutl', '-sign', '-inkey', key, '-rawin', '-in', manifest, '-out', `${manifest}.sig`]);
    if (tamper) writeFileSync(manifest, `version=2026.12.6\nimage=${image.replace('c', 'd')}\n`);
    stub(dir, 'curl', 'out=""; url=""; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; https://*) url="$1";; esac; shift; done; cp "$RELEASE/$(basename "$url")" "$out"');
    const result = spawnSync('bash', [path.join(dir, 'scripts/verify-image.sh'), '2026.12.6'], {
      encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, RELEASE: path.join(dir, 'release') },
    });
    rmSync(dir, { recursive: true, force: true });
    return { result, image };
  }

  it('prints the SELLF_IMAGE line of a correctly signed release', () => {
    const { result, image } = verify(false);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe(`SELLF_IMAGE=${image}\n`);
  });

  it('prints no address for a changed manifest', () => {
    const { result } = verify(true);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain('SELLF_IMAGE');
  });
});

describe('install instructions verify before running', () => {
  it('compose takes a full image reference and otherwise works as before', () => {
    expect(read('docker-compose.yml')).toMatch(/image: \$\{SELLF_IMAGE:-ghcr\.io\/jurczykpawel\/sellf:\$\{SELLF_VERSION:-[0-9.]+\}\}/);
    expect(read('docs-site/src/content/docs/docker-simple.md')).toContain('scripts/verify-image.sh');
  });

  it.each(['.github/workflows/build-release.yml', 'docs-site/src/content/docs/pm2-vps.md', 'docs-site/src/content/docs/deployment-mikrus.md'])(
    '%s checks the signature before extracting', (file) => {
      const text = read(file);
      expect(text).not.toMatch(/curl[^\n]*sellf-build\.tar\.gz[^\n]*\|\s*tar/);
      const verified = text.indexOf('openssl pkeyutl -verify -pubin -inkey release-signing-key.pub.pem');
      expect(verified).toBeGreaterThan(-1);
      expect(text.indexOf('tar -xzf sellf-build.tar.gz')).toBeGreaterThan(verified);
    });

  it('docker run publishes on loopback and the build stage is pinned by digest', () => {
    const dockerfile = read('Dockerfile');
    expect(dockerfile).toContain('docker run -p 127.0.0.1:3000:3000');
    expect(dockerfile).toMatch(/^FROM oven\/bun:[\w.-]+@sha256:[0-9a-f]{64} AS deps$/m);
  });

  it('the Mikrus guide requires the proxy, starts on loopback and sets the headers on the health block', () => {
    const guide = read('docs-site/src/content/docs/deployment-mikrus.md');
    expect(guide).not.toContain('Optional but Recommended');
    expect(guide).not.toMatch(/args: 'start',/);
    const health = guide.slice(guide.indexOf('location /api/health'), guide.indexOf('access_log off'));
    for (const header of ['X-Real-IP', 'X-Forwarded-For', 'X-Forwarded-Proto', 'Host']) {
      expect(health).toContain(`proxy_set_header ${header} `);
    }
  });
});

describe('scripts/deploy.sh installs a release', () => {
  function deploy(arg?: string) {
    const dir = temp();
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
    const origin = path.join(dir, 'origin');
    mkdirSync(path.join(origin, 'admin-panel'), { recursive: true });
    mkdirSync(path.join(origin, 'scripts'));
    copyFileSync(path.join(root, 'scripts/deploy.sh'), path.join(origin, 'scripts/deploy.sh'));
    git(dir, 'init', '-q', '-b', 'main', origin);
    for (const version of ['v2026.9.1', 'v2026.10.0', 'v2026.11.0-rc.1', 'unreleased']) {
      writeFileSync(path.join(origin, 'admin-panel/version'), version);
      git(origin, 'add', '-A');
      git(origin, 'commit', '-qm', version);
      if (version.startsWith('v')) git(origin, 'tag', version);
    }
    const clone = path.join(dir, 'clone');
    git(dir, 'clone', '-q', origin, clone);
    stub(dir, 'bun', 'echo "bun $*" >> "$CALLS"');
    stub(dir, 'pm2', 'echo "pm2 $*" >> "$CALLS"; [ "$1" != describe ]');
    const calls = path.join(dir, 'calls');
    const result = spawnSync('bash', ['scripts/deploy.sh', ...(arg ? [arg] : [])], {
      cwd: clone, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CALLS: calls },
    });
    const installed = readFileSync(path.join(clone, 'admin-panel/version'), 'utf8');
    const log = existsSync(calls) ? readFileSync(calls, 'utf8') : '';
    rmSync(dir, { recursive: true, force: true });
    return { result, installed, log };
  }

  it('installs the latest stable release with a frozen lockfile and starts it on loopback', () => {
    const run = deploy();
    expect(run.result.status, run.result.stdout + run.result.stderr).toBe(0);
    expect(run.installed).toBe('v2026.10.0');
    expect(run.log).toContain('bun install --frozen-lockfile');
    expect(run.log).toMatch(/pm2 start .*-H 127\.0\.0\.1/);
  });

  it('installs the tag given as argument', () => {
    expect(deploy('v2026.9.1').installed).toBe('v2026.9.1');
  });

  it('refuses something that is not a release tag', () => {
    const run = deploy('main');
    expect(run.result.status).not.toBe(0);
    expect(run.log).toBe('');
  });
});

describe('hosting and repository defaults', () => {
  it.each(['deploy-preview', 'branch-deploy'])('netlify %s does not build the app and says why', (context) => {
    const command = read('netlify.toml').match(new RegExp(`\\[context\\.${context}\\]\\s*\\n\\s*command = "([^\\n]*)"`))![1];
    const result = spawnSync('bash', ['-c', command], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('production');
    expect(command).not.toContain('build ');
  });

  it('has no legacy static storefront', () => {
    for (const file of ['index.html', 'layouts', 'themes', 'nginx.conf']) expect(existsSync(path.join(root, file)), file).toBe(false);
  });

  it('leaves every empty secret of .env.docker.example empty', () => {
    expect(read('.env.docker.example')).not.toMatch(/^#? ?[A-Z_]+=[ \t]+#/m);
  });

  it('writes .env.local readable by its owner only', () => {
    expect(read('scripts/setup-supabase.ts')).toMatch(/writeFileSync\(envPath, envContent, \{ mode: 0o600 \}\);\s*chmodSync\(envPath, 0o600\);/);
  });

  it('publishes the documentation from main only', () => {
    expect(parse(read('.github/workflows/deploy-docs.yml')).jobs.deploy.if).toBe("github.ref == 'refs/heads/main'");
  });
});
