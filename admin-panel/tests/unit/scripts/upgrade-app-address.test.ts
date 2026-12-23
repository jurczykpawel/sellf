/**
 * The address the updater starts the app on, run from the real upgrade.sh with a fake
 * pm2 (a real HTTP server) and a second HTTP server playing the reverse proxy.
 * @see scripts/upgrade.sh (app-start block)
 */
import { execFile } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import http from 'http';
import { tmpdir } from 'os';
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
    "$NODE_BIN" -e 'require("http").createServer((q,s)=>s.end("ok")).listen(+process.env.PORT, process.env.HOSTNAME)' >/dev/null 2>&1 &
    echo $! > "$DIR/pid"; sleep 1 ;;
  delete) [ -f "$DIR/pid" ] && kill "$(cat "$DIR/pid")" 2>/dev/null; rm -f "$DIR/pid"; sleep 0.3 ;;
esac
exit 0
`;

const listen = (server: http.Server, host: string) =>
  new Promise<number>((done) => server.listen(0, host, () => done((server.address() as { port: number }).port)));

/** upstream: where the fake proxy connects, null when the public address is down. */
async function update(upstream: string | null, envLines: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sellf-bind-'));
  const spare = http.createServer();
  const port = await listen(spare, '::');
  await new Promise((done) => spare.close(done));
  const proxy = http.createServer((_q, res) => {
    if (!upstream) return void res.writeHead(502).end();
    http.get({ host: upstream, port, path: '/api/health', agent: false }, (r) => res.writeHead(r.statusCode!).end())
      .on('error', () => res.writeHead(502).end());
  });
  const proxyPort = await listen(proxy, '127.0.0.1');
  writeFileSync(path.join(dir, '.env.local'), [`SITE_URL=http://127.0.0.1:${proxyPort}`, ...envLines, ''].join('\n'));
  writeFileSync(path.join(dir, 'pm2'), FAKE_PM2, { mode: 0o755 });
  writeFileSync(path.join(dir, 'harness.sh'), `set -euo pipefail
log() { echo "$*" >> "$DIR/log"; }
INSTALL_DIR="$DIR" PM2_BIN="$DIR/pm2" PM2_NAME=shop LOG_FILE="$DIR/log"
${block('read_env_value() {', '# Read Supabase connection info')}
${block('# app-start:start', '# app-start:end')}
HOSTNAME=:: PORT=${port} "$PM2_BIN" start old.js
remember_public_address
"$PM2_BIN" delete shop
status=0; start_app server.js ${port} || status=$?
echo "$status $APP_BIND"
curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${proxyPort}/api/health" || true
`);
  try {
    const { stdout } = await promisify(execFile)('bash', [path.join(dir, 'harness.sh')], {
      cwd: dir,
      env: { PATH: process.env.PATH, DIR: dir, NODE_BIN: process.execPath, HOSTNAME: '::', HEALTH_WAIT_SECONDS: '0' } as unknown as NodeJS.ProcessEnv,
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

  it('starts both the new and the restored code through the same rule', () => {
    expect(source.match(/"\$PM2_BIN" start /g)).toHaveLength(1);
  });
});
