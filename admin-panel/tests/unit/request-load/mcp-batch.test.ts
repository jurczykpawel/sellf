/** One MCP request: at most 20 JSON-RPC messages and 1 MB. @see src/app/api/mcp/route.ts */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/api/middleware', async () => ({
  ApiAuthError: (await import('@/lib/api/errors')).ApiAuthError,
  authenticateApiKeyPrincipal: vi.fn(async () => ({ method: 'api_key', scopes: ['products:read'] })),
}));
import { POST } from '@/app/api/mcp/route';

const realFetch = globalThis.fetch;
const apiCalls = vi.fn(async () => Response.json({ data: [] }));
beforeEach(() => { apiCalls.mockClear(); globalThis.fetch = apiCalls as typeof fetch; });
afterEach(() => { globalThis.fetch = realFetch; });

const call = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'list_products', arguments: {} } });
const send = (body: BodyInit) => POST(new NextRequest('http://shop.example/api/mcp', {
  method: 'POST', body, duplex: 'half',
  headers: { authorization: 'Bearer sf_test_key', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
} as ConstructorParameters<typeof NextRequest>[1]));
const batch = (size: number) => JSON.stringify(Array.from({ length: size }, (_, i) => call(i + 1)));

describe('POST /api/mcp request size', () => {
  it('serves a single call and a batch of 5', async () => {
    const one = await send(JSON.stringify(call(1)));
    expect(one.status).toBe(200);
    expect((await one.json()).id).toBe(1);
    const five = await send(batch(5));
    expect(five.status).toBe(200);
    expect(await five.json()).toHaveLength(5);
    expect(apiCalls).toHaveBeenCalledTimes(6);
  });

  it('serves a batch of 20, refuses 21 with -32600 before any API call', async () => {
    expect((await send(batch(20))).status).toBe(200);
    apiCalls.mockClear();
    const res = await send(batch(21));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32600);
    expect(apiCalls).not.toHaveBeenCalled();
  });

  it('answers 413 for 1.2 MB sent without Content-Length', async () => {
    const chunk = new TextEncoder().encode(' '.repeat(100_000));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { if (sent++ < 12) c.enqueue(chunk); else { c.enqueue(new TextEncoder().encode(JSON.stringify(call(1)))); c.close(); } } });
    expect((await send(stream)).status).toBe(413);
    expect(apiCalls).not.toHaveBeenCalled();
  });

  it('keeps 400 -32700 for malformed JSON', async () => {
    const res = await send('{"jsonrpc":');
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32700);
  });
});
