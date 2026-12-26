/** The pm2 probe does not block the process and is shared for 10 s. @see lib/system/upgrade-runtime-server.ts */
import { execFile } from 'child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('child_process', () => ({ execFile: vi.fn(), execFileSync: vi.fn() }));
vi.mock('fs', () => ({ constants: { X_OK: 1, W_OK: 2 }, existsSync: (file: unknown) => !['/.dockerenv', '/run/.containerenv'].includes(String(file)), accessSync: vi.fn() }));
import { getUpgradeCapability } from '@/lib/system/upgrade-runtime-server';

const cwd = '/opt/stacks/sellf-load/admin-panel/.next/standalone/admin-panel';
let clock = 1_000_000;
beforeEach(() => {
  vi.mocked(execFile).mockReset().mockImplementation(((...args: unknown[]) => {
    const done = args.at(-1) as (error: null, stdout: string) => void;
    setTimeout(() => done(null, JSON.stringify([{ name: 'sellf-load', pm2_env: { exec_mode: 'fork_mode', pm_cwd: cwd } }])), 5);
  }) as never);
  clock += 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.stubGlobal('process', { ...process, platform: 'linux', cwd: () => cwd, getuid: () => 0, env: { pm_id: '0', PATH: '/usr/bin' } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('upgrade capability probe', () => {
  it('runs pm2 jlist once for 20 simultaneous reads and remembers it for 10 s', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => getUpgradeCapability()));
    expect(new Set(answers.map(a => a.mode))).toEqual(new Set(['in-place']));
    clock += 9_000;
    await getUpgradeCapability();
    expect(execFile).toHaveBeenCalledTimes(1);
    clock += 2_000;
    await getUpgradeCapability();
    expect(execFile).toHaveBeenCalledTimes(2);
  });

  it('asks again when a fresh answer is requested', async () => {
    await getUpgradeCapability();
    await getUpgradeCapability({ fresh: true });
    expect(execFile).toHaveBeenCalledTimes(2);
  });

  it('is manual when pm2 fails', async () => {
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => (args.at(-1) as (error: Error) => void)(new Error('no pm2'))) as never);
    expect((await getUpgradeCapability({ fresh: true })).mode).toBe('manual');
  });
});
