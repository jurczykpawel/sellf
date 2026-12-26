/**
 * Stands in for the Sellf license publisher in test server processes (loaded with --import).
 * A production build accepts only the publisher's keys, so a test that needs a paid tier answers
 * the publisher's address with its own key (TEST_LICENSE_ISSUER_JWKS) and an empty revocation list.
 * Without that variable nothing changes.
 * @see src/lib/license/key-source.ts
 */
const original = globalThis.fetch;
const jwks = process.env.TEST_LICENSE_ISSUER_JWKS;

if (jwks) globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input);
  if (url.hostname === 'sellf.techskills.academy') {
    if (url.pathname === '/api/licenses/jwks') return Response.json(JSON.parse(jwks));
    if (url.pathname === '/api/licenses/revoked') return Response.json({ order_hashes: [] });
  }
  return original(input, options);
};
