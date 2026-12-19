/** Current payment configuration for affiliate accounting. @see server.ts */
import 'server-only';
import { getDecryptedStripeKeyInternal } from '@/lib/stripe/internal-config';
import { getStripeMode, stripeKeyMode } from '@/lib/stripe/server';

export async function getAffiliateLivemode(): Promise<boolean> {
  const key = await getDecryptedStripeKeyInternal(getStripeMode()) ?? process.env.STRIPE_SECRET_KEY;
  const mode = key && stripeKeyMode(key);
  if (!mode) throw new Error('Stripe configuration unavailable');
  return mode === 'live';
}
