/** GET /api/v1/openapi.json: public, cacheable, the generated document. @see src/app/api/v1/openapi.json/route.ts */
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, OPTIONS } from '@/app/api/v1/openapi.json/route';

const url = 'http://localhost/api/v1/openapi.json';

describe('GET /api/v1/openapi.json', () => {
  it('serves the OpenAPI 3.1 document without credentials', async () => {
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    const spec = await response.json();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/products'].post.operationId).toBe('create_product');
    expect(spec.servers).toEqual([{ url: '/api/v1', description: 'This Sellf instance' }]);
  });

  it('answers 304 to a matching If-None-Match', async () => {
    const first = await GET(new NextRequest(url));
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const second = await GET(new NextRequest(url, { headers: { 'if-none-match': etag! } }));
    expect(second.status).toBe(304);
    expect(await second.text()).toBe('');
  });

  it.each([
    ['weak form', (etag: string) => `W/${etag}`],
    ['list', (etag: string) => `"other", ${etag}`],
    ['any', () => '*'],
  ])('answers 304 to If-None-Match in %s', async (_name, header) => {
    const etag = (await GET(new NextRequest(url))).headers.get('etag')!;
    const response = await GET(new NextRequest(url, { headers: { 'if-none-match': header(etag) } }));
    expect(response.status).toBe(304);
  });

  it('sends the document for another ETag', async () => {
    const response = await GET(new NextRequest(url, { headers: { 'if-none-match': 'W/"other", "else"' } }));
    expect(response.status).toBe(200);
    expect((await response.json()).openapi).toBe('3.1.0');
  });

  it('ignores a forged Host header (relative server URL)', async () => {
    const response = await GET(new NextRequest(url, { headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example' } }));
    expect(await response.text()).not.toContain('evil.example');
  });

  it('allows a cross-origin preflight', async () => {
    const response = OPTIONS();
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
  });

  it('describes the bundle components a grant could not give @W468a', async () => {
    const spec = await (await GET(new NextRequest(url))).json();
    const success = spec.paths['/users/{id}/access'].post.responses['201'].content['application/json'].schema;
    const resolve = (schema: { $ref?: string }) => schema.$ref ? spec.components.schemas[schema.$ref.split('/').pop()!] : schema;
    const granted = resolve(success.properties.data);
    const failed = granted.properties.failed_components;
    expect(failed.type).toBe('array');
    expect(Object.keys(resolve(failed.items).properties).sort()).toEqual(['name', 'product_id']);
    expect(failed.description).toMatch(/bundle/i);
  });
});
