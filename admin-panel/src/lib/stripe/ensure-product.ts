import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

// Loose typing: this helper only touches the `products` table and is used
// from both the public-scoped admin client and the public-scoped client
// in different code paths. We keep the generic open and validate at runtime
// via the .update() error path.
type AnyClient = SupabaseClient<any, any, any, any, any>;

export interface EnsureStripeProductInput {
  stripe: Stripe;
  dataClient: AnyClient;
  product: {
    id: string;
    name: string;
    stripe_product_id?: string | null;
  };
}

// Returns the persisted Stripe Product ID for a Sellf product, creating it on first use. A
// "pay what you want" price is described inline on it, and the webhook binds the subscription by it,
// so two checkouts opened together must end with the one stored id. The id stays stable across
// price changes and chosen amounts.
export async function ensureStripeProduct(
  input: EnsureStripeProductInput,
): Promise<string> {
  if (input.product.stripe_product_id) return input.product.stripe_product_id;

  const created = await input.stripe.products.create({
    name: input.product.name,
    metadata: { sellf_product_id: input.product.id },
  });

  const { data: claimed, error } = await input.dataClient
    .from('products')
    .update({ stripe_product_id: created.id })
    .eq('id', input.product.id)
    .is('stripe_product_id', null)
    .select('id');
  if (!error && claimed?.length) return created.id;

  const { data: stored, error: readError } = await input.dataClient
    .from('products')
    .select('stripe_product_id')
    .eq('id', input.product.id)
    .single();
  if (stored?.stripe_product_id) return stored.stripe_product_id;
  throw new Error('Stripe product could not be saved', { cause: error ?? readError });
}
