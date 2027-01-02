/** A throwaway Sellf for one recording: its own Supabase stack and ports, the admin panel from this worktree. */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '../../..');
const project = 'sellf-film';
const appPort = 3955;
export const baseUrl = `http://localhost:${appPort}`;
export const adminPanel = resolve(repo, 'admin-panel');
export const work = resolve(repo, 'landing/artifacts/tutorial');
const supabase = (...args) =>
  execFileSync('npx', ['supabase', ...args, '--workdir', `${work}/stack`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

/** Stripe test keys and app secrets of the local developer setup (this checkout, else the main one). */
function localSecrets() {
  const main = resolve(repo, execFileSync('git', ['-C', repo, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim(), '..');
  const files = [process.env.SELLF_ENV_FILE, `${adminPanel}/.env.local`, `${main}/admin-panel/.env.local`].filter(Boolean);
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const all = Object.fromEntries([...text.matchAll(/^([A-Z0-9_]+)=["']?(.*?)["']?$/gm)].map((m) => [m[1], m[2]]));
    if (!all.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw new Error(`${file}: a Stripe test-mode key (sk_test_) is required`);
    const wanted = /^(STRIPE_|APP_ENCRYPTION_KEY|CHECKOUT_BINDING_SECRET|ALTCHA_HMAC_KEY|LOGINWALL_SECRET)/;
    return Object.fromEntries(Object.entries(all).filter(([name]) => wanted.test(name)));
  }
  throw new Error('No admin-panel/.env.local with Stripe test keys; set SELLF_ENV_FILE');
}

/** Starts the stack (copied, so the repo's config.toml stays untouched) and returns the app's environment. */
export function startStack() {
  const dir = `${work}/stack/supabase`;
  mkdirSync(dir, { recursive: true });
  for (const name of ['migrations', 'templates']) cpSync(`${repo}/supabase/${name}`, `${dir}/${name}`, { recursive: true });
  const config = readFileSync(`${repo}/supabase/config.toml`, 'utf8')
    .replace(/^project_id = .*/m, `project_id = "${project}"`)
    // Below 49152: macOS hands higher ports to outgoing connections, which then blocks the stack at random.
    .replace(/\b543(\d\d)\b/g, '456$1')
    .replace(/:3000\b/g, `:${appPort}`);
  writeFileSync(`${dir}/config.toml`, config);
  writeFileSync(`${dir}/seed.sql`, ''); // the demo seed would put its own products and admin into the film
  supabase('start', '-x', 'studio,imgproxy,logflare,vector,edge-runtime,postgres-meta');
  const status = Object.fromEntries([...supabase('status', '-o', 'env').matchAll(/^(\w+)="(.*)"$/gm)].map((m) => [m[1], m[2]]));
  const anon = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
  const service = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
  return {
    ...localSecrets(),
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
    SUPABASE_ANON_KEY: anon,
    SUPABASE_SERVICE_ROLE_KEY: service,
    NEXT_PUBLIC_BASE_URL: baseUrl,
    NEXT_PUBLIC_SITE_URL: baseUrl,
    SITE_URL: baseUrl,
    NEXT_PUBLIC_TURNSTILE_TEST_MODE: 'true',
    E2E_MODE: 'true',
    PLAYWRIGHT_BASE_URL: baseUrl,
    NEXT_TELEMETRY_DISABLED: '1',
  };
}

export async function resetData() {
  supabase('db', 'reset');
  // The reset restarts the services at once and they can swap addresses; the gateway keeps the old ones and answers 502 until it restarts.
  execFileSync('docker', ['restart', `supabase_kong_${project}`]);
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${process.env.SUPABASE_URL}/auth/v1/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false)) return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error('The auth service did not come back after the database reset');
}

export async function startApp(env) {
  // A panel left on the port would answer the health check and then vanish in the middle of a film.
  if (await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) }).then(() => true, () => false))
    throw new Error(`Port ${appPort} is taken, stop the other panel first`);
  const log = openSync(`${work}/app.log`, 'w');
  const app = spawn('node_modules/.bin/next', ['dev', '--turbopack', '-p', String(appPort)], {
    cwd: adminPanel,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', log, log],
  });
  const stop = () => {
    try {
      process.kill(-app.pid);
    } catch {
      // already gone
    }
  };
  for (let i = 0; i < 180; i++) {
    if (app.exitCode !== null) break;
    if (await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.status < 500, () => false)) return stop;
    await new Promise((done) => setTimeout(done, 1000));
  }
  stop();
  throw new Error(`The admin panel did not start, see ${work}/app.log`);
}

export const stopStack = () => supabase('stop', '--no-backup');
