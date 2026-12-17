import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { QUICK_TUNNEL_URL, tunnelPlan } from '../../scripts/cloudflared-tunnel';

const SECRET = 'c2VjcmV0LXZhbHVlLXRoYXQtbXVzdC1ub3QtbGVhaw==';
const entry = { AccountTag: 'acc123', TunnelID: '0b1c2d3e-0000-4000-8000-000000000001', TunnelSecret: SECRET };
const env = (value: unknown) => ({ RELEASE_GATE_TUNNELS: typeof value === 'string' ? value : JSON.stringify(value) });
const configPath = (args: string[]) => args[args.indexOf('--config') + 1];
const mode = (path: string) => statSync(path).mode & 0o777;

describe('tunnelPlan', () => {
  it('uses a free quick tunnel when the variable is unset, empty or no host is asked for', () => {
    for (const [host, source] of [['gate-1.sellf.app', {}], ['gate-1.sellf.app', env('')], [undefined, env({ 'gate-1.sellf.app': entry })]] as const) {
      const plan = tunnelPlan(host, 'http://127.0.0.1:4000', source);
      expect(plan.url).toBeUndefined();
      expect(plan.args).toContain('--url');
      expect(plan.args).not.toContain('run');
      expect(readFileSync(configPath(plan.args), 'utf8').trim()).toBe('{}');
      plan.dispose();
    }
    expect(QUICK_TUNNEL_URL.test('https://abc-def.trycloudflare.com')).toBe(true);
  });

  it('runs the fixed tunnel of the host with a private config and credentials', () => {
    const plan = tunnelPlan('gate-2.sellf.app', 'http://127.0.0.1:4000', env({ 'gate-1.sellf.app': { ...entry, TunnelID: 'other' }, 'gate-2.sellf.app': entry }));
    expect(plan.url).toBe('https://gate-2.sellf.app');
    expect(plan.args.slice(0, 2)).toEqual(['tunnel', '--no-autoupdate']);
    expect(plan.args).toContain('--protocol');
    expect(plan.args.at(-1)).toBe('run');
    expect(plan.args).not.toContain('--url');
    const config = configPath(plan.args), dir = dirname(config);
    const text = readFileSync(config, 'utf8');
    expect(text).toContain(`tunnel: "${entry.TunnelID}"`);
    expect(text).toContain('service: "http://127.0.0.1:4000"');
    const credentials = /credentials-file: (".*")/.exec(text)![1];
    expect(JSON.parse(readFileSync(JSON.parse(credentials), 'utf8'))).toEqual(entry);
    expect(mode(dir)).toBe(0o700); expect(mode(config)).toBe(0o600); expect(mode(JSON.parse(credentials))).toBe(0o600);
    plan.dispose();
    expect(existsSync(dir)).toBe(false);
    plan.dispose(); // closing twice is harmless
  });

  it('names the host, never the value, when the variable is unusable', () => {
    const failures: Array<[string, unknown, string]> = [
      ['no entry', env({ 'gate-1.sellf.app': entry }), 'RELEASE_GATE_TUNNELS has no entry for gate-2.sellf.app'],
      ['broken JSON', `{"gate-2.sellf.app": ${SECRET}`, 'RELEASE_GATE_TUNNELS is not valid JSON (needed for gate-2.sellf.app)'],
      ['not an object', env([entry]), 'RELEASE_GATE_TUNNELS is not valid JSON (needed for gate-2.sellf.app)'],
      ['missing field', env({ 'gate-2.sellf.app': { AccountTag: 'a', TunnelID: 'b', TunnelSecret: '' } }), 'RELEASE_GATE_TUNNELS entry for gate-2.sellf.app needs AccountTag, TunnelID and TunnelSecret'],
    ];
    for (const [, value, message] of failures) {
      const source = typeof value === 'string' && value.startsWith('{"gate') ? { RELEASE_GATE_TUNNELS: value } : (value as Record<string, string>);
      let error: Error | undefined;
      try { tunnelPlan('gate-2.sellf.app', 'http://127.0.0.1:4000', source); } catch (caught) { error = caught as Error; }
      expect(error?.message).toBe(message);
      expect(error?.message).not.toContain(SECRET);
    }
  });
});
