/**
 * The address the updater starts the app on, run from the real upgrade.sh with a fake
 * pm2 (a real HTTP server) and a second HTTP server playing the reverse proxy.
 * @see scripts/upgrade.sh (app-start block)
 */
import { execFile } from 'child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { hostname, tmpdir } from 'os';
import path from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';

const source = readFileSync(path.resolve(__dirname, '../../../scripts/upgrade.sh'), 'utf8');
const block = (from: string, to: string) => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  if (start < 0 || end < 0) throw new Error(`upgrade.sh block not found: ${from}`);
  return source.slice(start, end);
};

const FAKE_PM2 = `#!/bin/bash
case "$1" in
  start)
    echo "$HOSTNAME" >> "$DIR/binds"
    "$NODE_BIN" -e 'setTimeout(()=>require("http").createServer((q,s)=>s.end("ok")).listen(+process.env.PORT, process.env.HOSTNAME), +process.env.START_DELAY_MS||0)' >/dev/null 2>&1 &
    echo $! > "$DIR/pid"
    at="$HOSTNAME"; [ "$at" != :: ] || at="[::1]"
    if [ "\${START_DELAY_MS:-0}" != 0 ]; then sleep 1; else
      # Ready means answering, however long a busy machine takes to start the server.
      for _ in $(seq 100); do curl -s -o /dev/null "http://$at:$PORT" && break; sleep 0.1; done
    fi ;;
  delete) [ -f "$DIR/pid" ] && kill "$(cat "$DIR/pid")" 2>/dev/null
    # Gone, so it cannot answer in place of the next server.
    for _ in $(seq 100); do [ -f "$DIR/pid" ] && kill -0 "$(cat "$DIR/pid")" 2>/dev/null || break; sleep 0.1; done
    rm -f "$DIR/pid" ;;
esac
exit 0
`;

const listen = (server: http.Server, host: string) =>
  new Promise<number>((done) => server.listen(0, host, () => done((server.address() as { port: number }).port)));

/** macOS offers a port on :: that another program already holds on 127.0.0.1, so every address is tried. */
async function freePort(): Promise<number> {
  const spare = http.createServer();
  const port = await listen(spare, '::');
  await new Promise((done) => spare.close(done));
  for (const host of ['127.0.0.1', '::1']) {
    const probe = http.createServer();
    const free = await new Promise<boolean>((done) => probe.once('error', () => done(false)).listen(port, host, () => done(true)));
    if (!free) return freePort();
    await new Promise((done) => probe.close(done));
  }
  return port;
}

/**
 * upstream: where the fake proxy connects, null when the public address is down.
 * shell: HOSTNAME the updater inherits; {} is a terminal, where bash fills in the machine name.
 */
async function update(
  upstream: string | null,
  envLines: string[] = [],
  restore?: { startsAfterMs: number },
  shell: { HOSTNAME?: string } = { HOSTNAME: '::' },
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-bind-'));
  const port = await freePort();
  const proxy = http.createServer((_q, res) => {
    if (!upstream) return void res.writeHead(502).end();
    http.get({ host: upstream, port, path: '/api/health', agent: false }, (r) => res.writeHead(r.statusCode!).end())
      .on('error', () => res.writeHead(502).end());
  });
  const proxyPort = await listen(proxy, '127.0.0.1');
  writeFileSync(path.join(dir, '.env.local'), [`SITE_URL=http://127.0.0.1:${proxyPort}`, `PORT=${port}`, ...envLines, ''].join('\n'));
  writeFileSync(path.join(dir, 'pm2'), FAKE_PM2, { mode: 0o755 });
  // The failed-update path runs the real rollback_code on a backup of the installed version.
  mkdirSync(path.join(dir, 'backup/.next/standalone'), { recursive: true });
  writeFileSync(path.join(dir, 'backup/.next/standalone/server.js'), '');
  copyFileSync(path.join(dir, '.env.local'), path.join(dir, 'backup/.env.local'));
  const step = restore
    ? `BACKUP_DIR="$DIR/backup" TMP_DIR="$DIR"
RESTORE_CODE=true SWAP_FILE="$DIR/.sellf-swap" MAINTENANCE_FILE="$DIR/MAINTENANCE" MAINTENANCE_EARLIER=""
maintenance_on_exit() { :; }
${block('rollback_code() {', '# ===== STEP 6: STOP PM2')}
export START_DELAY_MS=${restore.startsAfterMs}
status=0; rollback_code || status=$?
sleep ${Math.ceil(restore.startsAfterMs / 1000)}`
    : `status=0; start_app server.js ${port} || status=$?`;
  writeFileSync(path.join(dir, 'harness.sh'), `set -euo pipefail
log() { echo "$*" >> "$DIR/log"; }
INSTALL_DIR="$DIR" NODE_BIN="$NODE_BIN" PM2_BIN="$DIR/pm2" PM2_NAME=shop LOG_FILE="$DIR/log"
${block('read_env_value() {', '# Read Supabase connection info')}
${block('# app-start:start', '# app-start:end')}
HOSTNAME=:: PORT=${port} "$PM2_BIN" start old.js
remember_public_address
"$PM2_BIN" delete shop
${step}
echo "$status $APP_BIND"
curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${proxyPort}/api/health" || true
`);
  try {
    const { stdout } = await promisify(execFile)('bash', [path.join(dir, 'harness.sh')], {
      cwd: dir,
      env: { PATH: process.env.PATH, DIR: dir, NODE_BIN: process.execPath, ...shell, HEALTH_WAIT_SECONDS: '0' } as unknown as NodeJS.ProcessEnv,
    });
    const [result, publicStatus] = stdout.trim().split('\n');
    return { result, publicStatus, log: readFileSync(path.join(dir, 'log'), 'utf8') };
  } finally {
    await promisify(execFile)(path.join(dir, 'pm2'), ['delete'], { env: { DIR: dir } as unknown as NodeJS.ProcessEnv });
    proxy.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('upgrade.sh application address', () => {
  it('listens on loopback behind a proxy on the same server', async () => {
    const run = await update('127.0.0.1');
    expect(run.result).toBe('0 127.0.0.1');
    expect(run.publicStatus).toBe('200');
  });

  it('returns to the previous address when the proxy cannot reach loopback', async () => {
    const run = await update('::1');
    expect(run.result).toBe('0 ::');
    expect(run.publicStatus).toBe('200');
    expect(run.log).toContain('WARNING');
  });

  it('uses HOSTNAME from .env.local', async () => {
    expect((await update('127.0.0.1', ['HOSTNAME=::'])).result).toBe('0 ::');
  });

  it('keeps the previous address when the public address did not answer before', async () => {
    const run = await update(null);
    expect(run.result).toBe('0 ::');
    expect(run.log).toContain('WARNING');
  });

  it('brings a slow restored version back on the previous address', async () => {
    const run = await update('::1', [], { startsAfterMs: 4000 });
    expect(run.result).toBe('1 ::');
    expect(run.publicStatus).toBe('200');
    expect(run.log).toContain('WARNING: The restored version did not answer');
  }, 30_000);

  it('leaves a restored version that answers at once on loopback', async () => {
    expect((await update('127.0.0.1', [], { startsAfterMs: 0 })).result).toBe('0 127.0.0.1');
  });

  it('restores on HOSTNAME from .env.local', async () => {
    expect((await update('127.0.0.1', ['HOSTNAME=::'], { startsAfterMs: 4000 })).result).toBe('1 ::');
  }, 30_000);

  it.each([
    ['started from a terminal', {}],
    ['with the machine name exported', { HOSTNAME: hostname() }],
  ])('never uses the machine name as the previous address: %s', async (_name, shell) => {
    expect((await update('::1', [], undefined, shell)).result).toBe('0 ::');
    expect((await update(null, [], undefined, shell)).result).toBe('0 ::');
    const restored = await update('::1', [], { startsAfterMs: 4000 }, shell);
    expect(restored.result).toBe('1 ::');
    expect(restored.publicStatus).toBe('200');
  }, 60_000);

  it('returns to another address inherited from the shell', async () => {
    expect((await update('::1', [], undefined, { HOSTNAME: '::1' })).result).toBe('0 ::1');
  });

  it('starts both the new and the restored code through the same rule', () => {
    expect(source.match(/"\$PM2_BIN" start /g)).toHaveLength(1);
  });
});
