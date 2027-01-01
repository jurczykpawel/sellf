// @vitest-environment happy-dom
/**
 * Contract: a failure written by upgrade.sh reaches the panel as a localized reason.
 * script (write_failure) -> GET /api/v1/system/upgrade-status -> useUpdateCheck -> UpdateNotificationModal.
 * @see admin-panel/scripts/upgrade.sh @see src/app/api/v1/system/upgrade-status/route.ts
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => ({ progress: '' }));
vi.mock('fs', async (original) => ({
  ...(await original<typeof import('fs')>()),
  openSync: vi.fn(() => 7), closeSync: vi.fn(),
  fstatSync: vi.fn(() => ({ isFile: () => true, uid: 0 })),
  readFileSync: vi.fn(() => files.progress),
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  authenticate: vi.fn().mockResolvedValue({ admin: { userId: 'admin' } }),
}));
vi.mock('@/lib/rate-limiting', () => ({ checkRateLimit: vi.fn().mockResolvedValue(true) }));
vi.mock('@/lib/system/upgrade-paths', () => ({ getUpgradeProgressFilePath: (token: string) => `/run/sellf/sellf-upgrade-${token}.json` }));
vi.mock('next-intl', async (importOriginal) => {
  const { createNextIntlMock } = await import('@/../tests/mocks/next-intl');
  return createNextIntlMock(await importOriginal<typeof import('next-intl')>());
});

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/v1/system/upgrade-status/route';
import { useUpdateCheck } from '@/hooks/useUpdateCheck';
import UpdateNotificationModal from '@/components/UpdateNotificationModal';

const token = randomUUID();
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function scriptFailure(command = '( fail_unchanged release_asset_missing "Release v2026.11.1 on GitHub does not contain the release archive sellf-build.tar.gz (HTTP 404)." http_status 404 asset sellf-build.tar.gz ) || true'): Promise<string> {
  const { mkdtempSync, readFileSync: readRealFile, rmSync, writeFileSync } = await vi.importActual<typeof import('node:fs')>('node:fs');
  const source = readRealFile(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
  const helpers = source.slice(source.indexOf('# ===== HELPERS ====='), source.indexOf('# Stage 2 is this same script'));
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-contract-'));
  try {
    writeFileSync(path.join(dir, 'version.txt'), '2026.11.0\n');
    execFileSync('bash', ['-c', `set -euo pipefail
PROGRESS_FILE="$1/progress.json"; LOG_FILE="$1/log"; INSTALL_DIR="$1"
${helpers}
${command}`, 'contract', dir]);
    return readRealFile(path.join(dir, 'progress.json'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it('shows the localized reason the script wrote', async () => {
  files.progress = await scriptFailure();
  const status = await (await GET(new NextRequest(`http://localhost/api/v1/system/upgrade-status?token=${token}`))).json();
  expect(status.data).toMatchObject({ step: 'failed', code: 'release_asset_missing', details: { http_status: 404, asset: 'sellf-build.tar.gz', installed_version: '2026.11.0' } });

  const fresh = {
    upgrade: { runtime: 'pm2', mode: 'in-place' }, current_version: '2026.11.0', latest_version: '2026.11.1', update_available: true,
    release_notes: null, published_at: null, release_url: null, started_at: '2026-11-01T10:00:00.000Z',
  };
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/v1/system/upgrade-status')) return { ok: true, json: async () => status };
    if (url === '/api/v1/system/upgrade') return { ok: true, json: async () => ({ data: { token } }) };
    return { ok: true, json: async () => ({ data: fresh }) };
  }));
  const hook = renderHook(() => useUpdateCheck(true));
  await act(async () => {});
  await act(async () => hook.result.current.startUpgrade());
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  const progress = hook.result.current.upgradeProgress;
  expect(progress).toMatchObject({ step: 'failed', code: 'release_asset_missing' });

  render(createElement(UpdateNotificationModal, {
    updateInfo: fresh as never, upgradeInProgress: false, upgradeProgress: progress, onUpgrade: () => {}, onDismiss: () => {},
  }));
  expect(screen.getByText('failure.release_asset_missing')).toBeTruthy();
  expect(screen.getByText('failure.unchanged')).toBeTruthy();
  expect(screen.queryByText(/Nothing was changed/)).toBeNull();
});

it('shows a script message for an unlocalized failure without secrets, markup or control characters', async () => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'FAKE_SERVICE_KEY_redaction_only');
  vi.stubEnv('DIRTY', 'rejected FAKE_SERVICE_KEY_redaction_only ' + ['wh', 'sec_FakeFakeFakeFakeFake'].join('') + ' <img src=x onerror=alert(1)> \u0001\u007f\u0085\u202e done');
  files.progress = await scriptFailure('write_failure migration_preflight "Update stopped: $DIRTY" cause "Cause: $DIRTY"');
  const status = await (await GET(new NextRequest(`http://localhost/api/v1/system/upgrade-status?token=${token}`))).json();
  const leaks = /FAKE_SERVICE_KEY|whsec_|<img|[\u007f\u0085\u202e]/;
  expect(status.data.message).toContain('Update stopped: rejected [redacted] [redacted]');
  expect(status.data.message).not.toMatch(leaks);
  expect(status.data.details.cause).not.toMatch(leaks);

  render(createElement(UpdateNotificationModal, {
    updateInfo: { upgrade: { runtime: 'pm2', mode: 'in-place' }, current_version: '2026.11.0', latest_version: '2026.11.1', update_available: true } as never,
    upgradeInProgress: false, upgradeProgress: status.data, onUpgrade: () => {}, onDismiss: () => {},
  }));
  const shown = screen.getByText(/Update stopped:/).textContent ?? '';
  expect(shown).toContain('[redacted]');
  expect(shown).not.toMatch(leaks);
  vi.unstubAllEnvs();
});

const differs = 'the database differs from this release at migration:20260523150000';
it.each([
  [1, '', '', '', ''],
  [0, '', '', '', ''],
  [1, differs, '', '', ` Automatic database return is not available: ${differs}. Backup: /shop/backup.gz`],
  [1, 'this update did not start from 2026.12.7', '', '57014',
    ' Automatic database return is not available: this update did not start from 2026.12.7. No backup file (SQLSTATE 57014).'],
  [1, '', 'true', '', ' Automatic database return was not confirmed. Backup: /shop/backup.gz'],
] as const)('says when an update cannot be undone (pending=%i, %s %s)', async (pending, gap, unconfirmed, state, sentence) => {
  const { readFileSync } = await vi.importActual<typeof import('node:fs')>('node:fs');
  const { spawnSync } = await import('node:child_process');
  const source = readFileSync(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
  const result = spawnSync('bash', ['-c', `set -eu
TAG_NAME=v2 HEALTH_OK=true MIGRATION_PENDING_COUNT=${pending} RETURN_GAP="$1" RETURN_UNCONFIRMED="$2" DB_EXPORT_STATE="$3"
DB_FILE=/shop/backup.gz; [ -z "$3" ] || DB_FILE=
finish_change() { :; }; save_pm2() { :; }; log() { :; }
write_progress() { echo "$3"; }
${source.slice(source.lastIndexOf('if [ "$HEALTH_OK"'), source.indexOf('# firewall-check:start'))}`, 'test', gap, unconfirmed, state]);
  expect(result.status, result.stderr.toString()).toBe(0);
  expect(result.stdout.toString().trim()).toBe('Upgrade to v2 completed successfully!' + sentence);
});

it('keeps the sentence about the database return on the screen after a successful update', async () => {
  const note = 'Automatic database return is not available: the database differs from this release at column:public.products.price. Backup: /opt/stacks/sellf/admin-panel/.database-backups/20270101000000-AbCd1234.jsonl.gz';
  files.progress = await scriptFailure(`write_progress done 100 'Upgrade to v2027.1.0 completed successfully! ${note}'`);
  const status = await (await GET(new NextRequest(`http://localhost/api/v1/system/upgrade-status?token=${token}`))).json();
  const base = {
    upgrade: { runtime: 'pm2', mode: 'in-place' }, current_version: '2026.12.7', latest_version: '2027.1.0', update_available: true,
    release_notes: null, published_at: null, release_url: null, started_at: '2026-11-01T10:00:00.000Z',
  };
  let checks = 0;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/v1/system/upgrade-status')) return { ok: true, json: async () => status };
    if (url === '/api/v1/system/upgrade') return { ok: true, json: async () => ({ data: { token } }) };
    const live = ++checks > 2 ? { ...base, current_version: '2027.1.0' } : base;
    return { ok: true, json: async () => ({ data: live }) };
  }));
  const hook = renderHook(() => useUpdateCheck(true));
  await act(async () => {});
  await act(async () => hook.result.current.startUpgrade());
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  const progress = hook.result.current.upgradeProgress;
  expect(progress).toMatchObject({ step: 'done', message: `Upgrade to v2027.1.0 completed! ${note}` });
  // A reload after three seconds would take the sentence away.
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ['en', false, 1, ''], ['pl', false, 1, '57014'], ['en', false, 0, ''], ['en', true, 1, ''], ['en', false, 0, '57014'],
] as const)('reports PM2 persistence in %s (rollback=%s, save=%i)', async (locale, rollback, save, backup) => {
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  const source = fs.readFileSync(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'sellf-save-'));
  try {
    const { spawnSync } = await import('node:child_process');
    const result = spawnSync('bash', ['-c', `set -eu
INSTALL_DIR="$1/app"; BACKUP_DIR="$1/backup"; TMP_DIR="$1/temp"
LOG_FILE="$1/log"; PROGRESS_FILE="$1/status"; TAG_NAME=v2
mkdir -p "$INSTALL_DIR" "$BACKUP_DIR/.next/standalone"
touch "$BACKUP_DIR/.next/standalone/server.js"
PM2_BIN=pm2; PM2_NAME=test
pm2() { if [ "$1" = save ]; then return ${save}; fi; }
${source.slice(source.indexOf('# ===== HELPERS ====='), source.indexOf('# Stage 2 is this same script'))}
${source.slice(source.indexOf('# app-start:start'), source.indexOf('# app-start:end'))}
${source.slice(source.indexOf('rollback_code() {'), source.indexOf('# ===== STEP 6: STOP PM2'))}
START_ERROR="health check timeout"
RESTORE_CODE=true SWAP_FILE="$INSTALL_DIR/.sellf-swap" MAINTENANCE_FILE="$INSTALL_DIR/MAINTENANCE" MAINTENANCE_EARLIER=""
maintenance_on_exit() { :; }
load_pm2_environment() { :; }
read_env_value() { echo 3333; }
start_app() { :; }
return_database() { DB_MESSAGE=""; }
${source.slice(source.indexOf('PROBE_PID=""'), source.indexOf('CHANGE=Update'))}
drop_partial_backup() { :; }
FAILURE=(update_stopped stopped); DB_UNKNOWN=false DB_MIGRATED=true; touch "$SWAP_FILE"; trap end_change EXIT
DB_EXPORT_STATE="${backup}"
HEALTH_OK=${!rollback}
${source.slice(source.lastIndexOf('if [ "$HEALTH_OK"'), source.indexOf('# firewall-check:start'))}`, 'test', dir]);
    expect(result.status, result.stderr.toString()).toBe(rollback ? 1 : 0);
    files.progress = fs.readFileSync(path.join(dir, 'status'), 'utf8');
    const log = fs.readFileSync(path.join(dir, 'log'), 'utf8');
    expect(/WARNING:.*pm2 save/.test(log)).toBe(Boolean(save));
    if (rollback) {
      expect(JSON.parse(files.progress)).toEqual({ step: 'failed', progress: -1, rollback: true,
        message: 'Upgrade failed: health check timeout. Rolled back to previous version.', timestamp: expect.any(String) });
      return;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const status = await (await GET(new NextRequest(`http://localhost/api/v1/system/upgrade-status?token=${token}`))).json();
  expect(status.data.code).toBe(save ? 'pm2_save_failed' : backup ? 'database_backup_skipped' : undefined);
  const fresh = { upgrade: { runtime: 'pm2', mode: 'in-place' }, started_at: '2026-01-01T00:00:00Z', current_version: '1', latest_version: '2', update_available: true };
  vi.useFakeTimers();
  let restarted = false;
  vi.stubGlobal('localStorage', new (await import('happy-dom')).Storage());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/v1/system/upgrade-status')) return { ok: true, json: async () => status };
    if (url === '/api/health') restarted = true;
    const data = url.endsWith('/upgrade') ? { token } : restarted ? { ...fresh, current_version: '2' } : fresh;
    return { ok: true, json: async () => ({ data }) };
  }));
  const hook = renderHook(() => useUpdateCheck(true));
  await act(async () => {});
  await act(async () => hook.result.current.startUpgrade());
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  const progress = hook.result.current.upgradeProgress;
  expect(progress?.step).toBe('done');
  expect(progress?.code).toBe(status.data.code);
  const intl = await import('next-intl');
  const messages = locale === 'pl' ? await import('@/messages/pl.json') : await import('@/messages/en.json');
  const translator = intl.createTranslator({ locale, messages: messages.default, namespace: 'systemUpdate' });
  const spy = vi.spyOn(intl, 'useTranslations').mockReturnValue(translator as never);
  try {
    render(createElement(UpdateNotificationModal, {
      updateInfo: fresh as never, upgradeInProgress: false, upgradeProgress: progress, onUpgrade: () => {}, onDismiss: () => {},
    }));
    expect(screen.getByRole('heading', { name: translator('progress.done') })).toBeTruthy();
    if (backup) expect(screen.getByText(/57014/).textContent).toMatch(locale === 'pl' ? /pliku kopii/ : /backup file/);
    if (save) expect(screen.getByText(/pm2 save/).textContent).toMatch(locale === 'pl' ? /restarcie serwera/ : /server restarts/);
    else expect(screen.queryByText(/pm2 save/)).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
