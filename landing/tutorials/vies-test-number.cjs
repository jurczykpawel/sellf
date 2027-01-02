// VIES knows no made-up number, so the film's panel answers "valid" for Stripe's documented test number only.
const real = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input?.url ?? input).includes('/ms/DE/vat/123456789') ? Promise.resolve(Response.json({ isValid: true })) : real(input, init);
