import { z } from 'zod';

const nullableText = z.string().nullable();
const buyerField = nullableText.describe('Null unless the key has users:read or payments:read.');

// toLicenseApiView before licenseForCaller applies the read scopes.
const licenseView = z.looseObject({
  id: z.string(),
  productId: nullableText,
  product: z.looseObject({ name: nullableText, slug: nullableText }),
  email: nullableText,
  order: z.string(),
  kid: z.string(),
  tier: nullableText,
  domain: nullableText,
  issuanceSource: z.string(),
  issuedAt: z.string(),
  expiresAt: nullableText,
  revokedAt: nullableText,
  revokedByDisputeId: nullableText,
  status: z.enum(['active', 'expired', 'revoked']),
  jwksUrl: z.string(),
  crlUrl: z.string(),
});

export const listedLicenseResponse = licenseView.extend({ email: buyerField, order: buyerField });
export const licenseResponse = listedLicenseResponse.extend({ token: buyerField });
export const issuedLicenseResponse = licenseView.extend({
  token: z.string(),
  emailSent: z.boolean(),
  emailPending: z.boolean(),
  emailRetryAt: nullableText,
  emailPendingReason: z.enum(['address_limit', 'delivery_retry']).nullable(),
});
export const revokedLicenseResponse = z.looseObject({
  id: z.string(),
  revoked: z.literal(true),
  revokedLicenses: z.array(z.string()),
});
