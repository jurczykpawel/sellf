import { unstable_cache } from 'next/cache';
import { fromMinorUnits } from '@/lib/currency/minor-units';
import { createAdminClient } from '@/lib/supabase/admin';
import { anonymizeSupporterName, anonymousAlias, supporterFirstName } from './anonymize-supporter';
import { getSupporterActionKey } from './supporter-copy';

const LIMIT = 10;

export interface SupporterEntry {
  displayName: string;
  /** Set when `displayName` is a stand-in name: its number, for the translated text. */
  alias: number | null;
  /** Display amount in major currency units. */
  amount: number;
  currency: string;
  /** Day of the payment, `YYYY-MM-DD` (UTC). */
  when: string;
  actionKey: string;
  isRecurring: boolean;
}

export interface RecentSupporters {
  supporters: SupporterEntry[];
  totalCount: number;
}

interface SupporterProduct {
  is_active: boolean | null;
  archived_at: string | null;
  checkout_template: string | null;
  available_from: string | null;
  available_until: string | null;
}

/** Supporters are public only for a tip jar the shop currently offers. */
function isOfferedTipJar(product: SupporterProduct, now = Date.now()): boolean {
  return product.is_active === true && !product.archived_at && product.checkout_template === 'tip-jar'
    && (!product.available_from || Date.parse(product.available_from) <= now)
    && (!product.available_until || Date.parse(product.available_until) > now);
}

/** People, not payments: one address counts once. */
async function countSupporters(db: ReturnType<typeof createAdminClient>, productId: string): Promise<number> {
  const emails = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('payment_transactions').select('customer_email')
      .eq('product_id', productId).eq('status', 'completed').order('id').range(from, from + 999);
    if (error) throw new Error('Supporter count unavailable');
    for (const row of data) emails.add(row.customer_email.toLowerCase());
    if (data.length < 1000) return emails.size;
  }
}

// Shared loader used by:
//   - GET /api/public/products/[slug]/recent-supporters (public JSON endpoint)
//   - <TipJarSidebar /> (RSC inline render — same cache, single source)
//
// The product is found outside the cache, so only an offered tip jar gets an entry, keyed by id.
// Tag `product:<slug>` is revalidated by the Stripe webhook in Phase 3c, so
// successful purchases bust the list straight away instead of waiting the
// 5-minute revalidate window.
export async function getRecentSupporters(slug: string) {
  const { data: product, error: productError } = await createAdminClient()
    .from('products')
    .select('id, icon, is_active, archived_at, checkout_template, available_from, available_until')
    .eq('slug', slug)
    .single();
  if (productError || !product || !isOfferedTipJar(product)) return null;

  // The error leaves the cached function, so a failed read is not kept for 5 minutes; the payment page
  // (tip jar sidebar) still renders.
  const read = unstable_cache(
    async (): Promise<RecentSupporters> => {
      const supabase = createAdminClient();
      const [{ data: txRows }, people] = await Promise.all([
        supabase
          .from('payment_transactions')
          .select('id, metadata, order_details, amount, currency, created_at')
          .eq('product_id', product.id)
          .eq('status', 'completed')
          .order('created_at', { ascending: false })
          .limit(LIMIT),
        countSupporters(supabase, product.id),
      ]);

      const supporters: SupporterEntry[] = (txRows ?? []).map((row) => {
        const meta = (row.metadata as Record<string, unknown> | null) ?? {};
        // A name is public only when the supporter asked for it at checkout.
        const buyer = (row.order_details as { buyer?: { first_name?: unknown } } | null)?.buyer;
        const rawName = meta.show_supporter_name === 'true'
          ? [meta.first_name, buyer?.first_name, meta.full_name].find((name): name is string => typeof name === 'string' && name !== '')
          : null;
        return {
          displayName: anonymizeSupporterName(rawName, row.id as string),
          alias: supporterFirstName(rawName) ? null : anonymousAlias(row.id as string),
          amount: fromMinorUnits(typeof row.amount === 'number' ? row.amount : 0, row.currency ?? 'USD'),
          currency: (row.currency as string) ?? 'USD',
          when: new Date((row.created_at as string) ?? 0).toISOString().slice(0, 10),
          actionKey: getSupporterActionKey((product.icon as string) ?? null),
          isRecurring: false,
        };
      });

      return { supporters, totalCount: people };
    },
    ['recent-supporters', product.id],
    { revalidate: 300, tags: ['recent-supporters', `product:${slug}`] },
  );
  try {
    return await read();
  } catch (error) {
    console.error('[recent-supporters] read failed', error);
    return { supporters: [], totalCount: 0 };
  }
}
