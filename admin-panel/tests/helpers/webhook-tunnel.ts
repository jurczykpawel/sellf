/**
 * Temporary public transport for an owned HTTP receiver; closes with the test.
 * A Cloudflare quick tunnel is a free third-party service: when cloudflared exits before it
 * announces a URL, or the host stays unpublished (one did for 10 minutes), a fresh tunnel is
 * started, up to TUNNEL_ATTEMPTS times.
 *
 * Cloudflare publishes the DNS record of a new tunnel late (48-275 s measured on 2026-12-17). Asking
 * the system resolver before that caches "no such host" for another minute, so the helper asks
 * Cloudflare's own name server first, then checks the two paths the app uses (dns.resolve4 and HTTP).
 * The test's timeout grows by the same wait.
 */
import { appendFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { resolve4, resolveNs, Resolver } from 'node:dns/promises';
import type { ChildProcess } from 'node:child_process';
import { expect, test } from '@playwright/test';

const TUNNEL_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;
const START_TIMEOUT_MS = 45_000;
const REACHABLE_TIMEOUT_MS = 300_000;

interface Tunnel { url: string; close: () => Promise<void> }

async function startTunnel(origin: string): Promise<Tunnel> {
  const directory = mkdtempSync(join(tmpdir(), 'sellf-webhook-'));
  const config = join(directory, 'config.yml'); writeFileSync(config, '{}\n', { mode: 0o600 });
  const child: ChildProcess = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--config', config, '--url', origin, '--protocol', 'http2'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const close = async () => {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      await new Promise<void>(resolve => {
        const force = setTimeout(() => child.kill('SIGKILL'), 5000); force.unref();
        child.once('exit', () => { clearTimeout(force); resolve(); }); child.kill('SIGTERM');
      });
    }
    rmSync(directory, { recursive: true, force: true });
  };
  let log = '';
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Public receiver transport did not start')), START_TIMEOUT_MS);
      const consume = (chunk: Buffer) => {
        if (process.env.WEBHOOK_TUNNEL_LOG) appendFileSync(process.env.WEBHOOK_TUNNEL_LOG, chunk);
        log = (log + chunk.toString()).slice(-16000);
        const match = [...log.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g)].find(item => new URL(item[0]).hostname !== 'api.trycloudflare.com');
        if (match && new URL(match[0]).hostname !== 'api.trycloudflare.com') { clearTimeout(timeout); resolve(match[0]); }
      };
      child.stdout?.on('data', consume); child.stderr?.on('data', consume);
      child.once('error', () => { clearTimeout(timeout); reject(Error('Public receiver transport unavailable')); });
      child.once('exit', () => { clearTimeout(timeout); reject(Error('Public receiver transport stopped')); });
    });
    return { url, close };
  } catch (error) {
    await close();
    throw Error(`${(error as Error).message}: ${log.trim().split('\n').slice(-5).join(' | ')}`);
  }
}

/** Resolves once the tunnel host is published and the receiver refuses an unsigned request with 401. */
async function waitUntilReachable(url: string): Promise<void> {
  const host = new URL(url).hostname;
  const nameServer = new Resolver();
  const [server] = await resolveNs(host.split('.').slice(1).join('.'));
  nameServer.setServers(await resolve4(server));
  let published = false;
  await expect.poll(async () => {
    try {
      if (!published) { await nameServer.resolve4(host); published = true; }
      await resolve4(host);
      return (await fetch(url, { signal: AbortSignal.timeout(5000) })).status;
    } catch (error) { return `${published ? 'published' : 'not published'}: ${(error as Error).message}`; }
  }, { timeout: REACHABLE_TIMEOUT_MS, intervals: [2000], message: 'The public receiver must resolve and answer over HTTP' }).toBe(401);
}

export async function webhookTunnel(origin: string): Promise<Tunnel> {
  test.info().setTimeout(test.info().timeout + TUNNEL_ATTEMPTS * (START_TIMEOUT_MS + REACHABLE_TIMEOUT_MS + RETRY_DELAY_MS));
  let lastError: unknown;
  for (let attempt = 1; attempt <= TUNNEL_ATTEMPTS; attempt++) {
    let tunnel: Tunnel | undefined;
    try {
      tunnel = await startTunnel(origin);
      await waitUntilReachable(tunnel.url);
      return tunnel;
    } catch (error) {
      lastError = error;
      await tunnel?.close();
      if (attempt < TUNNEL_ATTEMPTS) await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
  throw lastError;
}
