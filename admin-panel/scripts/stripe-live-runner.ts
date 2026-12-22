/** Own the Stripe listener, local receiver, tunnel, and Playwright servers. */
import { spawn, spawnSync } from 'node:child_process';
import { promises as dnsPromises } from 'node:dns';
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { fetch as httpFetch } from 'undici';
import config from '../playwright.config';
import type { ChildProcess } from 'node:child_process';
import { waitForLiveServer } from './stripe-live-server';
import { QUICK_TUNNEL_URL, tunnelPlan } from './cloudflared-tunnel';

const appPort = Number(process.env.PW_PORT || 3777);
const fxPort = Number(process.env.FX_STUB_PORT || 3779);
const receiverPort = Number(process.env.STRIPE_LIVE_RECEIVER_PORT || 3778);
const appUrl = `http://localhost:${appPort}`;

const children: ChildProcess[] = [];
const disposers: Array<() => void> = []; // removes the tunnel credentials
const dir = resolve('test-runs', `stripe-live-${new Date().toISOString().replaceAll(':', '-')}`);
let receiver: ReturnType<typeof createServer> | undefined;
let cleaning = false;
function redact(line: string): string {
  return line.replace(/(?:sk|pk|rk)_(?:test|live)_[\w]+|whsec_[\w]+/g, '[redacted]');
}
function start(command: string, args: string[], log: string, env = process.env): ChildProcess {
  const child = spawn(command, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  child.on('error', () => { console.error(`Could not start ${command}`); });
  for (const stream of [child.stdout!, child.stderr!]) {
    createInterface({ input: stream }).on('line', line => {
      appendFileSync(`${dir}/${log}.jsonl`, JSON.stringify({ at: Date.now(), line: redact(line) }) + '\n');
    });
  }
  return child;
}
async function until(check: () => boolean | Promise<boolean>, description: string, timeout = 60000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${description}`);
}
function logText(name: string): string {
  try { return readFileSync(`${dir}/${name}.jsonl`, 'utf8'); } catch { return ''; }
}
/** Last lines of a child log (already redacted when written), for the lane output. */
function logTail(name: string, lines = 5): string {
  return logText(name).trim().split('\n').filter(Boolean).slice(-lines)
    .map(row => { try { return String(JSON.parse(row).line); } catch { return ''; } }).join(' | ');
}
function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}
// The startup step in progress and the child log that explains its failure (GHA 48485726983: the lane
// ended after 62 s with no report and no reason).
let step = { name: 'preflight', log: '' };
async function cleanup(): Promise<void> {
  if (cleaning) return;
  cleaning = true;
  for (const child of children.reverse()) {
    if (child.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* Already exited. */ } }
  }
  await new Promise(resolve => setTimeout(resolve, 1000));
  for (const child of children) {
    if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
  }
  disposers.forEach(dispose => dispose());
  receiver?.closeAllConnections();
  receiver?.close();
  spawnSync('bash', ['scripts/kill-dev-server.sh', String(appPort), String(fxPort)], { stdio: 'ignore' });
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void cleanup().then(() => process.exit(130)); });

let status = 1;
try {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key?.startsWith('sk_test_')) throw new Error('STRIPE_SECRET_KEY must be a Stripe test secret key');
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !['127.0.0.1', 'localhost'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname)) throw new Error('This suite requires local disposable Supabase');
  for (const port of [appPort, receiverPort, fxPort]) {
    if (spawnSync('lsof', ['-tiTCP:' + port, '-sTCP:LISTEN']).stdout.toString().trim()) throw new Error(`Port ${port} is already in use`);
  }
  for (const command of ['stripe', 'cloudflared']) if (spawnSync(command, ['--version']).status !== 0) throw new Error(`${command} is required`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(`${dir}/deliveries.jsonl`, '', { mode: 0o600 });
  process.env.STRIPE_LIVE_E2E = '1';
  process.env.STRIPE_LIVE_ARTIFACTS = dir;
  process.env.APP_ENCRYPTION_KEY ||= randomBytes(32).toString('base64');
  process.env.NEXT_PUBLIC_BASE_URL = appUrl;
  process.env.NEXT_PUBLIC_APP_URL = appUrl;
  process.env.SITE_URL = appUrl;
  // DB configuration takes precedence over env. Refuse an alternate configuration.
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const configs = await db.from('stripe_configurations').select('id').eq('is_active', true);
  if (configs.error) throw new Error(configs.error.message);
  if (configs.data.length) throw new Error('Reset disposable Supabase first: active DB Stripe configuration overrides the listener secret');
  step = { name: 'Stripe signing secret', log: '' };
  const secret = spawnSync('stripe', ['listen', '--api-key', key, '--print-secret'], { encoding: 'utf8', timeout: 30000 });
  const match = secret.stdout?.match(/whsec_[\w]+/);
  if (secret.status !== 0 || !match) {
    const detail = (secret.error?.message ?? secret.stderr ?? '').trim().split('\n').slice(-3).join(' | ');
    throw new Error(`Stripe CLI could not obtain a signing secret (exit ${secret.status ?? secret.signal})${detail ? `: ${detail}` : ''}`);
  }
  process.env.STRIPE_WEBHOOK_SECRET = match[0];
  writeFileSync(`${dir}/gtm.jsonl`, '', { mode: 0o600 });
  const receiverToken = randomUUID(), instanceId = randomUUID();
  receiver = createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/health') { response.end(instanceId); return; }
    if (request.method !== 'POST' || !request.url?.startsWith(`/${receiverToken}/`)) { response.writeHead(404).end(); return; }
    try {
      if (request.url.startsWith(`/${receiverToken}/g/collect?`)) {
        const query = new URL(request.url, appUrl).searchParams;
        appendFileSync(`${dir}/gtm.jsonl`, JSON.stringify({
          session: query.get('ep.transaction_id'), event: query.get('en'), gcs: query.get('gcs'),
          hasEmail: query.has('ep.user_data.email_address'),
        }) + '\n');
        response.writeHead(204).end();
        return;
      }
      let rawBody = '';
      for await (const chunk of request) {
        rawBody += chunk.toString();
        if (rawBody.length > 1048576) { response.writeHead(413).end(); return; }
      }
      appendFileSync(`${dir}/deliveries.jsonl`, JSON.stringify({ at: Date.now(), path: request.url.slice(receiverToken.length + 1), headers: request.headers, rawBody, body: JSON.parse(rawBody) }) + '\n');
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}');
    } catch { response.writeHead(400).end(); }
  });
  step = { name: 'receiver', log: '' };
  await new Promise<void>((resolve, reject) => { receiver!.once('error', reject); receiver!.listen(receiverPort, '127.0.0.1', resolve); });
  // A quick tunnel is a free third-party service that sometimes refuses a request: cloudflared then
  // exits without a URL. Start a fresh process, up to three times. The gate's fixed tunnel (gate-3 in
  // RELEASE_GATE_TUNNELS) has its address in advance and is started once.
  step = { name: 'receiver tunnel', log: 'tunnel' };
  const origin = `http://127.0.0.1:${receiverPort}`;
  let tunnel = '', cloudflared: ChildProcess | undefined;
  for (let attempt = 1; !tunnel; attempt++) {
    const plan = tunnelPlan('gate-3.sellf.app', origin);
    disposers.push(plan.dispose);
    cloudflared = start('cloudflared', plan.args, 'tunnel');
    try {
      await until(() => {
        if (exited(cloudflared!)) throw new Error(`cloudflared exited (${cloudflared!.exitCode ?? cloudflared!.signalCode}) before ${plan.url ? 'it ran' : 'announcing a URL'} (attempt ${attempt}/3)`);
        tunnel = plan.url ?? logText('tunnel').match(QUICK_TUNNEL_URL)?.[0] ?? '';
        return Boolean(tunnel);
      }, `receiver tunnel (attempt ${attempt}/3)`, 45000);
    } catch (error) {
      if (cloudflared.pid) { try { process.kill(-cloudflared.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
      plan.dispose();
      if (attempt === 3 || plan.url) throw error;
      await new Promise(resolve => setTimeout(resolve, 5000 * attempt));
    }
  }
  process.env.STRIPE_LIVE_RECEIVER_URL = `${tunnel}/${receiverToken}`;
  // Check the public URL in the same Node runtime as Next and Playwright. Only this run's receiver answers
  // with its instance id; a fixed host can still answer 530 or through a previous run's link.
  step = { name: 'public receiver', log: 'tunnel' };
  await until(() => new Promise<boolean>(resolve => {
    if (exited(cloudflared!)) throw new Error(`cloudflared exited (${cloudflared!.exitCode ?? cloudflared!.signalCode}) before the receiver was reachable`);
    const probe = spawn('node', ['-e',
    `fetch(${JSON.stringify(tunnel + '/health')}, { signal: AbortSignal.timeout(3000) }).then(r => r.text()).then(t => process.exit(t === ${JSON.stringify(instanceId)} ? 0 : 1)).catch(() => process.exit(1))`,
  ], { timeout: 4000, stdio: 'ignore' });
    probe.once('exit', code => resolve(code === 0));
    probe.once('error', () => resolve(false));
  }), 'public receiver', 300000);
  // The webhook URL guard resolves through dns.resolve4/6, which can still miss a fresh tunnel host
  // after fetch succeeds; wait until that path resolves several times in a row.
  step = { name: 'receiver tunnel DNS', log: 'tunnel' };
  const tunnelHost = new URL(tunnel).hostname;
  let resolvedInARow = 0;
  await until(async () => {
    resolvedInARow = await dnsPromises.resolve4(tunnelHost).then(() => resolvedInARow + 1, () => 0);
    if (resolvedInARow < 5) await new Promise(resolve => setTimeout(resolve, 1000));
    return resolvedInARow >= 5;
  }, 'receiver tunnel DNS', 300000);
  step = { name: 'Stripe listener', log: 'stripe' };
  const listener = start('stripe', ['listen', '--all-snapshot', '--api-key', key, '--forward-to', `${appUrl}/api/webhooks/stripe`], 'stripe');
  await until(() => {
    const log = logText('stripe');
    if (log.includes('must specify') || log.includes('Invalid API Key')) throw new Error('Stripe listener rejected its configuration');
    if (log.includes('Ready!')) return true;
    if (exited(listener)) throw new Error(`stripe listen exited (${listener.exitCode ?? listener.signalCode}) before it was ready`);
    return false;
  }, 'Stripe listener');
  // Reuse the Playwright commands, including FX stub, captcha settings and memory limit.
  step = { name: 'local servers', log: 'server' };
  const servers = Array.isArray(config.webServer) ? config.webServer : [config.webServer!];
  for (const server of servers) {
    await waitForLiveServer({
      start: () => start('/bin/bash', ['-c', server.command], 'server'),
      isReady: async () => { try { return (await httpFetch(server.url!, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } },
      hasUpgradeNotice: () => logText('server').includes('This command stopped to show the upgrade recommendation.'),
    });
  }
  console.log(`Stripe test-mode artifacts: ${dir}`);
  step = { name: 'playwright', log: '' };
  const pw = spawn('bunx', ['playwright', 'test', '--project=stripe-live', '--max-failures=1', ...process.argv.slice(2)], { env: { ...process.env, PW_REUSE_SERVER: '1' }, detached: true, stdio: 'inherit' });
  children.push(pw);
  status = await new Promise<number>(resolve => { pw.once('exit', code => resolve(code ?? 1)); pw.once('error', () => resolve(1)); });
  const summary = logText('summary').split('\n').filter(Boolean).map(line => JSON.parse(line));
  console.log('\n| scenario | runs | pass | event order observed |\n|---|---:|---:|---|');
  for (const name of ['guest', 'signed-in', '3ds', 'declined', 'subscription', 'repeat', 'coupon-bump', 'net-vat']) {
    const rows = summary.filter(row => row.scenario === name);
    console.log(`| ${name} | ${rows.length} | ${rows.filter(row => row.pass).length} | ${[...new Set(rows.map(row => row.order))].join('; ') || 'not run'} |`);
  }
} catch (error) {
  const reason = error instanceof Error ? error.message : 'Stripe live runner failed';
  const tail = step.log ? logTail(step.log) : '';
  console.error(redact(`[stripe-live] failed at ${step.name}: ${reason}${tail ? ` | last ${step.log} log lines: ${tail}` : ''}`));
} finally {
  await cleanup();
}
process.exit(status);
