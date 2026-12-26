import { NextRequest } from 'next/server';
import { expect, it } from 'vitest';
import { getSortedRoutes } from 'next/dist/shared/lib/router/utils/sorted-routes';
import * as fallback from '@/app/api/v1/[...path]/route';

it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const)('returns JSON for unknown %s paths', async method => {
  const path = crypto.randomUUID();
  const response = await fallback[method](new NextRequest('http://localhost/api/v1/' + path, { method }));
  expect(response.status).toBe(404);
  expect(response.headers.get('Vary')).toContain('Origin');
  const body = await response.json();
  expect(body.error.code).toBe('NOT_FOUND');
  expect(JSON.stringify(body)).not.toContain(path);
});

it('keeps static and dynamic payments ahead of the fallback in Next routing', () => {
  expect(getSortedRoutes(['/api/v1/[...path]', '/api/v1/payments/[id]', '/api/v1/payments/export']))
    .toEqual(['/api/v1/payments/export', '/api/v1/payments/[id]', '/api/v1/[...path]']);
});
