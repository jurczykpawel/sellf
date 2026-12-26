/** The code sellers copy from the panel. Plain JavaScript in a string, run by tests/unit/license-revocation. */
export const WEBHOOK_PAYLOAD_EXAMPLE = `{
  "event": "purchase.completed",
  "licenses": [
    {
      "productId": "...",
      "token": "eyJ2IjoxLCJraWQiOiJhYmNkZWYxMjM0NTY3ODkwIn0.abc...",
      "kid": "abcdef0123456789",
      "jwksUrl": "https://yourdomain.com/api/licenses/jwks?seller=uuid",
      "expiresAt": null
    }
  ],
  "product": { "id": "...", "slug": "my-product" },
  "customer": { "email": "customer@example.com" }
}`;

export const VERIFY_CODE = `import { createHash, createVerify } from 'node:crypto';

// token = event.licenses[i].token from the purchase.completed webhook
// expected = { product: 'my-product',            // your product slug
//              domain: 'app.buyer.com',          // host your app runs on, without www.
//              jwksUrl: event.licenses[i].jwksUrl }
async function verifyLicense(token, publicKeyPem, expected) {
  const dot = token.indexOf('.');
  const payload = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');

  // 1. Signature
  const ok = createVerify('SHA256').update(payload).end().verify(publicKeyPem, sig);
  if (!ok) return { valid: false, reason: 'invalid_signature' };
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());

  // 2. Expiry
  if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) {
    return { valid: false, reason: 'expired' };
  }

  // 3. Product and domain (a domain also covers its subdomains)
  if (claims.product !== expected.product) return { valid: false, reason: 'wrong_product' };
  if (claims.domain && claims.domain !== expected.domain && !expected.domain?.endsWith('.' + claims.domain)) {
    return { valid: false, reason: 'wrong_domain' };
  }

  // 4. Revocation list (refunds, disputes): only 4 characters of a hash are sent
  const hash = createHash('sha256').update(claims.order).digest('hex');
  const list = new URL(expected.jwksUrl.replace('/jwks?', '/revoked?'));
  list.searchParams.set('prefix', hash.slice(0, 4));
  const res = await fetch(list);
  // Throws when the list is unreachable; the full guide shows how to keep the last answer.
  if (!res.ok) throw new Error('Revocation list unavailable');
  if ((await res.json()).order_hashes.includes(hash)) return { valid: false, reason: 'revoked' };

  return { valid: true, claims };
}

// claims shape:
// { v, kid, product, email, order, tier, iat, exp, domain? }`;
