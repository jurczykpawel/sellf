/**
 * GET /api/v1/openapi.json — OpenAPI 3.1 description of API v1 for agents and tools.
 *
 * Public on purpose: it describes operations, scopes and schemas, never data or secrets.
 * The server URL is relative (`/api/v1`), so a forged Host header cannot leak into a
 * cached copy. Built once per process from the operation registry. The route sets its own
 * Cache-Control (SELF_CACHED_API_PATHS in lib/security/headers.ts).
 *
 * @see src/lib/api/openapi/operations.ts
 */
import { NextResponse } from 'next/server';
import { openApiJson } from '@/lib/api/openapi/spec';
import { checkRateLimit } from '@/lib/rate-limiting';
import type { NextRequest } from 'next/server';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
const CACHE = { ...CORS, 'Cache-Control': 'public, max-age=300, s-maxage=300', 'X-Content-Type-Options': 'nosniff' };

export function OPTIONS(): NextResponse {
  return new NextResponse(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!(await checkRateLimit('openapi_spec', 60, 1))) {
    return NextResponse.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { status: 429, headers: { ...CORS, 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  }
  const { body, etag } = openApiJson();
  // Weak comparison over a list (RFC 9110): servers and proxies may mark the ETag as W/.
  const known = request.headers.get('if-none-match')?.split(',').map((value) => value.trim().replace(/^W\//, ''));
  if (known?.some((value) => value === etag || value === '*')) {
    return new NextResponse(null, { status: 304, headers: { ...CACHE, ETag: etag } });
  }
  return new NextResponse(body, { status: 200, headers: { ...CACHE, ETag: etag, 'Content-Type': 'application/json; charset=utf-8' } });
}
