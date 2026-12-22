// @vitest-environment node
import { createServer, getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import type { AddressInfo } from 'node:net';
import { Agent, fetch } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { allowSlowConnects, CONNECT_ATTEMPT_MS } from '@/lib/network/connect-attempts';

const NODE_22_DEFAULT_MS = 250;
const before = getDefaultAutoSelectFamilyAttemptTimeout();
const server = createServer(socket => socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')));

/** Calls a host with IPv4 and (unreachable) IPv6 addresses while the process is busy for 400 ms. */
async function callWhileBusy(): Promise<number> {
  const dispatcher = new Agent({ connect: { lookup: (_host, _options, callback) => setImmediate(() => {
    const v4 = { address: '127.0.0.1', family: 4 }, v6 = { address: '2001:db8::1', family: 6 };
    (callback as unknown as (error: null, addresses: object[]) => void)(null, [v4, v4, v6, v6]);
    for (const end = Date.now() + 400; Date.now() < end;) { /* busy */ }
  }) } });
  try {
    return (await fetch(`http://dual-stack.example:${(server.address() as AddressInfo).port}/`, { dispatcher })).status;
  } finally { await dispatcher.destroy(); }
}

describe('allowSlowConnects', () => {
  beforeEach(async () => {
    setDefaultAutoSelectFamilyAttemptTimeout(NODE_22_DEFAULT_MS);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(async () => {
    setDefaultAutoSelectFamilyAttemptTimeout(before);
    await new Promise(resolve => server.close(resolve));
  });

  it('a busy process still reaches a host that has IPv4 and IPv6 addresses', async () => {
    allowSlowConnects();
    expect(await callWhileBusy()).toBe(200);
  });

  it('keeps a longer limit that was configured for the process', () => {
    setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_MS * 3);
    allowSlowConnects();
    expect(getDefaultAutoSelectFamilyAttemptTimeout()).toBe(CONNECT_ATTEMPT_MS * 3);
  });
});
