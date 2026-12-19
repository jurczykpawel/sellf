/**
 * Temporary public transport for an owned HTTP receiver; closes with the test. With a host that
 * RELEASE_GATE_TUNNELS lists, the gate's fixed tunnel is used (see scripts/cloudflared-tunnel.ts); otherwise a free quick tunnel.
 * A Cloudflare quick tunnel is a free third-party service: when cloudflared exits before it
 * announces a URL, or the host stays unpublished (one did for 10 minutes), a fresh tunnel is
 * started, up to TUNNEL_ATTEMPTS times.
 *
 * Cloudflare publishes the DNS record of a new tunnel late (48-275 s measured on 2026-12-17). Asking
 * the system resolver before that caches "no such host" for another minute, so the helper asks
 * Cloudflare's own name server first, then checks the two paths the app uses (dns.resolve4 and HTTP).
 * The test's timeout grows by the same wait.
 */
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve4, resolveNs, Resolver } from 'node:dns/promises';
import type { ChildProcess } from 'node:child_process';
import { test } from '@playwright/test';
import { QUICK_TUNNEL_URL, tunnelPlan } from '../../scripts/cloudflared-tunnel';

const TUNNEL_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;
const START_TIMEOUT_MS = 45_000;
const REACHABLE_TIMEOUT_MS = 300_000;

interface Tunnel { url: string; close: () => Promise<void>; alive: () => boolean; fixed: boolean }

async function startTunnel(origin: string, host?: string): Promise<Tunnel> {
  const plan = tunnelPlan(host, origin);
  const child: ChildProcess = spawn('cloudflared', plan.args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const alive = () => child.pid !== undefined && child.exitCode === null && !child.signalCode;
  child.on('error', () => { /* reported through alive() and, for a quick tunnel, the start promise */ });
  const close = async () => {
    if (child.pid && alive()) {
      await new Promise<void>(resolve => {
        const force = setTimeout(() => child.kill('SIGKILL'), 5000); force.unref();
        child.once('exit', () => { clearTimeout(force); resolve(); }); child.kill('SIGTERM');
      });
    }
    plan.dispose();
  };
  let log = '';
  const record = (chunk: Buffer) => {
    if (process.env.WEBHOOK_TUNNEL_LOG) appendFileSync(process.env.WEBHOOK_TUNNEL_LOG, chunk);
    log = (log + chunk.toString()).slice(-16000);
  };
  child.stdout?.on('data', record); child.stderr?.on('data', record);
  if (plan.url) return { url: plan.url, close, alive, fixed: true }; // a fixed tunnel's address is known; readiness is checked by the receiver's answer
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Public receiver transport did not start')), START_TIMEOUT_MS);
      const poll = setInterval(() => { const match = log.match(QUICK_TUNNEL_URL); if (match) { clearTimeout(timeout); clearInterval(poll); resolve(match[0]); } }, 100);
      const settle = (message: string) => () => { clearTimeout(timeout); clearInterval(poll); reject(Error(message)); };
      child.once('error', settle('Public receiver transport unavailable'));
      child.once('exit', settle('Public receiver transport stopped'));
    });
    return { url, close, alive, fixed: false };
  } catch (error) {
    await close();
    throw Error(`${(error as Error).message}: ${log.trim().split('\n').slice(-5).join(' | ')}`);
  }
}

/**
 * Resolves once the receiver refuses an unsigned request with 401. A quick tunnel's host must also be
 * published first. A fixed host answers 530 until its link is up and may still answer through the previous
 * test's link; that one points at a closed receiver, so only the receiver that just started gives a 401.
 */
async function waitUntilReachable(tunnel: Tunnel): Promise<void> {
  const host = new URL(tunnel.url).hostname;
  const nameServer = new Resolver();
  if (!tunnel.fixed) nameServer.setServers(await resolve4((await resolveNs(host.split('.').slice(1).join('.')))[0]));
  let published = tunnel.fixed, last = '';
  for (const deadline = Date.now() + REACHABLE_TIMEOUT_MS; Date.now() < deadline; await new Promise(resolve => setTimeout(resolve, 2000))) {
    if (!tunnel.alive()) throw Error('Public receiver transport stopped');
    try {
      if (!published) { await nameServer.resolve4(host); published = true; }
      if (!tunnel.fixed) await resolve4(host);
      const status = (await fetch(tunnel.url, { signal: AbortSignal.timeout(5000) })).status;
      if (status === 401) return;
      last = `status ${status}`;
    } catch (error) { last = `${published ? 'published' : 'not published'}: ${(error as Error).message}`; }
  }
  throw Error(`The public receiver must resolve and answer over HTTP (${last})`);
}

export async function webhookTunnel(origin: string, host?: string): Promise<Tunnel> {
  // One fixed host serves one process at a time: two workers on it would share the traffic.
  if (host && process.env.RELEASE_GATE_TUNNELS && test.info().config.workers > 1) throw Error(`${host} is a fixed tunnel and needs --workers=1`);
  test.info().setTimeout(test.info().timeout + TUNNEL_ATTEMPTS * (START_TIMEOUT_MS + REACHABLE_TIMEOUT_MS + RETRY_DELAY_MS));
  let lastError: unknown;
  for (let attempt = 1; attempt <= TUNNEL_ATTEMPTS; attempt++) {
    let tunnel: Tunnel | undefined;
    try {
      tunnel = await startTunnel(origin, host);
      await waitUntilReachable(tunnel);
      return tunnel;
    } catch (error) {
      lastError = error;
      await tunnel?.close();
      if (attempt < TUNNEL_ATTEMPTS) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
  throw lastError;
}
