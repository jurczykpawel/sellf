/** Shop that takes the addresses of the sign-up form after a film. Both build settings, or no form. */
export function leadsShop(env) {
  const { PUBLIC_LEADS_SHOP_URL: url, PUBLIC_LEADS_PRODUCT: product } = env;
  if (!url || !product) return;
  const { protocol, hostname, origin } = new URL(url);
  if (protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(hostname)) throw new Error('PUBLIC_LEADS_SHOP_URL requires HTTPS');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(product)) throw new Error('PUBLIC_LEADS_PRODUCT must be a product slug');
  return { shop: origin, product };
}
