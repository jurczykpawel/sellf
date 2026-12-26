/** @see src/lib/system/upgrade-runtime-server.ts */
import { execFile } from 'child_process';
import { existsSync, accessSync } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('child_process', () => ({ execFile: vi.fn() }));
/** The next `pm2 jlist` answers with this output, or fails. */
let jlist: string | Error = '';
vi.mock('fs', () => ({ constants: { X_OK: 1, W_OK: 2 }, existsSync: vi.fn(), accessSync: vi.fn() }));
import { getUpgradeCapability } from '@/lib/system/upgrade-runtime-server';
const ask = () => getUpgradeCapability({ fresh: true });
beforeEach(() => {
  vi.clearAllMocks();
  jlist = JSON.stringify([{ name: 'sellf-matrix', pm2_env: { exec_mode: 'fork_mode', pm_cwd: '/opt/stacks/sellf-matrix/admin-panel/.next/standalone/admin-panel' } }]);
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const done = args.at(-1) as (error: Error | null, stdout: string) => void;
    if (jlist instanceof Error) done(jlist, ''); else done(null, jlist);
  }) as never);
  vi.stubGlobal('process', { ...process, platform: 'linux', cwd: () => '/opt/stacks/sellf-matrix/admin-panel/.next/standalone/admin-panel', getuid: () => 0, env: { pm_id: '0', PATH: '/usr/bin' } });
  vi.mocked(existsSync).mockImplementation(file => !['/.dockerenv', '/run/.containerenv'].includes(String(file)));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('installed upgrade preflight', () => {
  it('confirms the instance PM2 process in the expected daemon', async () => {
    expect(await ask()).toEqual({ runtime: 'pm2', mode: 'in-place' });
    expect(execFile).toHaveBeenCalledWith('/usr/bin/pm2', ['jlist'], expect.objectContaining({ timeout: 3000, env: expect.objectContaining({ HOME: '/root', PM2_HOME: '/root/.pm2' }) }), expect.any(Function));
  });
  it('uses manual instructions when the named PM2 process is absent', async () => {
    jlist = new Error('Not found');
    expect((await ask()).mode).toBe('manual');
  });
  it('requires a writable installation', async () => {
    vi.mocked(accessSync).mockImplementationOnce(() => { throw new Error('Read only'); });
    expect((await ask()).mode).toBe('manual');
  });
  it('does not probe the host PM2 daemon from a container', async () => {
    vi.mocked(existsSync).mockReturnValue(true);
    expect(await ask()).toEqual({ runtime: 'docker', mode: 'manual' });
    expect(execFile).not.toHaveBeenCalled();
  });
});

it('uses deployment instructions for cluster mode', async () => {
  jlist = JSON.stringify([{ name: 'sellf-matrix', pm2_env: { exec_mode: 'cluster_mode', pm_cwd: process.cwd() } }]);
  expect((await ask()).mode).toBe('manual');
});
