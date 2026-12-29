// Server preload for the tax checkout matrix. Stripe is real, the two VIES answers are deterministic.
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const match = /^https:\/\/ec\.europa\.eu\/taxation_customs\/vies\/rest-api\/ms\/DE\/vat\/(123456789|111111111)$/.exec(input.url ?? String(input));
  if (match) return Response.json(match[1] === '123456789' ? { isValid: true } : { isValid: false, userError: 'INVALID' });
  return original(input, init);
};
