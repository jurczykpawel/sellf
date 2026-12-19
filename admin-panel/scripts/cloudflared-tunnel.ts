/**
 * The one place that decides how cloudflared reaches a local receiver, for tests/helpers/webhook-tunnel.ts
 * and scripts/stripe-live-runner.ts. It lives in scripts/ because the Docker build typechecks scripts
 * without tests/. The release gate puts one fixed tunnel per receiver in RELEASE_GATE_TUNNELS
 * ({"gate-1.sellf.app": {AccountTag, TunnelID, TunnelSecret}, ...}); without the variable (local work,
 * contributors) a free quick tunnel is used.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const QUICK_TUNNEL_URL = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const VARIABLE = 'RELEASE_GATE_TUNNELS';

export interface TunnelPlan {
  /** Arguments for cloudflared. */
  args: string[];
  /** Public address when it is known before start (fixed tunnel); a quick tunnel announces it in its log. */
  url?: string;
  /** Removes the private directory with the credentials; safe to call twice. */
  dispose: () => void;
}

function fixedEntry(host: string, source: string): Record<string, string> {
  let entries: unknown;
  try { entries = JSON.parse(source); } catch { /* the parser's message can quote the value */ }
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error(`${VARIABLE} is not valid JSON (needed for ${host})`);
  const entry = (entries as Record<string, Record<string, string> | undefined>)[host];
  if (!entry) throw new Error(`${VARIABLE} has no entry for ${host}`);
  if (!['AccountTag', 'TunnelID', 'TunnelSecret'].every(key => typeof entry[key] === 'string' && entry[key])) {
    throw new Error(`${VARIABLE} entry for ${host} needs AccountTag, TunnelID and TunnelSecret`);
  }
  return entry;
}

export function tunnelPlan(host: string | undefined, origin: string, env: NodeJS.ProcessEnv = process.env): TunnelPlan {
  const source = host ? env[VARIABLE] : undefined;
  const entry = host && source ? fixedEntry(host, source) : undefined; // validate before creating files
  const directory = mkdtempSync(join(tmpdir(), 'sellf-tunnel-')); // mode 0700
  const config = join(directory, 'config.yml');
  const dispose = () => rmSync(directory, { recursive: true, force: true });
  if (!entry || !host) {
    writeFileSync(config, '{}\n', { mode: 0o600 }); // an empty config keeps ~/.cloudflared out of it
    return { args: ['tunnel', '--no-autoupdate', '--no-prechecks', '--config', config, '--url', origin, '--protocol', 'http2'], dispose };
  }
  const credentials = join(directory, 'credentials.json');
  writeFileSync(credentials, JSON.stringify({ AccountTag: entry.AccountTag, TunnelSecret: entry.TunnelSecret, TunnelID: entry.TunnelID }), { mode: 0o600 });
  // JSON strings are valid YAML scalars.
  writeFileSync(config, [`tunnel: ${JSON.stringify(entry.TunnelID)}`, `credentials-file: ${JSON.stringify(credentials)}`, 'ingress:', `  - service: ${JSON.stringify(origin)}`, ''].join('\n'), { mode: 0o600 });
  return { args: ['tunnel', '--no-autoupdate', '--config', config, '--protocol', 'http2', 'run'], url: `https://${host}`, dispose };
}
