import { createServer } from 'node:net';

export async function freePort(port = 0) {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => socket.once('error', reject).listen(port, '127.0.0.1', resolve));
  const address = socket.address();
  await new Promise<void>(resolve => socket.close(() => resolve()));
  if (!address || typeof address === 'string') throw new Error('No fixture port');
  return address.port;
}

// The fake PM2 does not bind the port. Route only its localhost check to the fixture API.
export function pm2Health(port: number) {
  return `curl() {
  if [[ "$*" == *"http://localhost:"* ]]; then command curl -sf http://127.0.0.1:${port}/api/health
  else command curl "$@"; fi
}`;
}

export const probeServer = `//new-code
const fs = require('node:fs');
const env = process.env;
fs.writeFileSync(env.FIXTURE_DIR + '/pid', String(process.pid));
fs.writeFileSync(env.FIXTURE_DIR + '/probe-port', env.PORT);
if (env.PROBE_CASE === 'crash') throw Error('fixture crash');
if (env.SELLF_STARTUP_PROBE !== '1' || env.HOSTNAME !== '127.0.0.1') process.exit(2);
if (env.PROBE_CASE === 'no-env') {
  if (fs.existsSync('.env.local')) process.exit(2);
} else if (
    !env.CRON_SECRET || !env.LOGINWALL_SECRET || !env.CHECKOUT_BINDING_SECRET ||
    (fs.statSync('.env.local').mode & 511) !== 384 ||
    !process.execArgv.includes('--max-old-space-size=' + env.SELLF_NODE_MAX_OLD_SPACE)) process.exit(2);
require('node:http').createServer((req, res) => {
  if (env.PROBE_CASE === 'signal') process.kill(process.ppid, 'SIGTERM');
  if (env.PROBE_CASE === 'hang') return;
  fs.writeFileSync(env.FIXTURE_DIR + '/health', req.url);
  if (env.PROBE_CASE === 'isolated') {
    const client = require('node:net').connect(Number(env.SHOP_PORT), '127.0.0.1');
    client.once('connect', () => { client.destroy(); res.end('reachable'); });
    client.once('error', error => {
      fs.writeFileSync(env.FIXTURE_DIR + '/shop-status', error.code);
      res.end('ok');
    });
  } else res.end('ok');
}).listen(Number(env.PORT), env.HOSTNAME);
`;

// The trial server is a real process: wait for its first answer, then skip every other pause.
export const quickSleep = `#!/bin/bash
[ -f "$FIXTURE_DIR/health" ] || exec /bin/sleep 0.5
`;
