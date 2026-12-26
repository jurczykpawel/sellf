import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { ApiPayloadTooLargeError, readJsonBody } from '@/lib/api/body-limit';
import { rateLimitedResponse } from '@/lib/api/rate-limited-response';
import { licenseTokenHash } from '@/lib/license-keys/reissue';
import { takeRateLimitSlot } from '@/lib/rate-limiting';
import { createAdminClient } from '@/lib/supabase/admin';

const MAX_BODY_BYTES = 8192;
const bodySchema = z.object({ license_key: z.string().min(1) });

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

/**
 * Public: an application holding a license key that was replaced after a signing key revocation gets the
 * current one. The whole old token is the credential (its hash is looked up), because whoever holds the
 * revoked signing key can sign the same claims but cannot reproduce the token the buyer was given.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const slot = await takeRateLimitSlot('licenses_exchange', 10, 1);
  if (!slot.allowed) return rateLimitedResponse(slot.retryAfterSeconds);

  let token: string;
  try {
    token = bodySchema.parse(await readJsonBody(request, MAX_BODY_BYTES)).license_key;
  } catch (error) {
    return error instanceof ApiPayloadTooLargeError ? reply({ error: 'Payload too large' }, 413) : reply({ error: 'Bad request' }, 400);
  }

  const { data, error } = await createAdminClient().from('license_reissues')
    .select('issued_licenses!inner(license_key)')
    .eq('old_token_sha256', licenseTokenHash(token))
    .is('issued_licenses.revoked_at', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`, { referencedTable: 'issued_licenses' })
    .maybeSingle();
  if (error) return reply({ error: 'Server error' }, 500);
  // One answer for an unknown, revoked or expired license.
  return data ? reply({ license_key: data.issued_licenses.license_key }) : reply({ error: 'Not found' }, 404);
}
