/** A receiver on this machine behind a temporary public https address, so a film shows a real webhook delivery. */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { resolve4, resolveNs, Resolver } from 'node:dns/promises';
import { QUICK_TUNNEL_URL, tunnelPlan } from '../../../admin-panel/scripts/cloudflared-tunnel.ts';

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export async function publicReceiver() {
  const server = createServer((request, response) => request.resume().on('end', () => response.end('ok')));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const plan = tunnelPlan(undefined, `http://127.0.0.1:${server.address().port}`);
  const child = spawn('cloudflared', plan.args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const record = (chunk) => (log += chunk);
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  const close = () => {
    child.kill();
    server.close();
    plan.dispose();
  };
  // The DNS record appears minutes late; asking the system resolver before that caches "no such host".
  const authority = new Resolver();
  let published = false;
  for (const deadline = Date.now() + 360_000; Date.now() < deadline && child.exitCode === null; await pause(2000)) {
    const url = log.match(QUICK_TUNNEL_URL)?.[0];
    if (!url) continue;
    const host = new URL(url).hostname;
    try {
      if (!published) {
        authority.setServers(await resolve4((await resolveNs(host.split('.').slice(1).join('.')))[0]));
        await authority.resolve4(host);
        published = true;
      }
      await resolve4(host);
      if ((await fetch(url, { signal: AbortSignal.timeout(5000) })).ok) return { url, close };
    } catch {
      // not published yet
    }
  }
  close();
  throw new Error(`No public address for the webhook receiver: ${log.slice(-600)}`);
}
