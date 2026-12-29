'use server';

import { getLocale } from 'next-intl/server';
import { expiredEntry } from '@/lib/access/expired';
import { readRenewalOffer } from '@/lib/access/renewal';
import { readProductLocalizations } from '@/lib/products/localized-read';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { ExpiredEntry } from '@/lib/access/expired';

export async function getExpiredAccess(): Promise<ExpiredEntry[] | null> {
  try {
    const { data: { user }, error } = await (await createClient()).auth.getUser();
    if (error || !user?.email_confirmed_at) return [];
    const db = createAdminClient();
    const locale = await getLocale();
    const now = new Date().toISOString();
    const entries: ExpiredEntry[] = [];
    for (let offset = 0; ; offset += 20) {
      const { data } = await db.from('user_product_access')
        .select('access_expires_at,product:products!inner(id,slug,name,available_until,price_includes_vat,vat_exempt)')
        .eq('user_id', user.id).lte('access_expires_at', now).neq('product.checkout_template', 'tip-jar')
        .order('access_expires_at', { ascending: false }).order('id').range(offset, offset + 19).throwOnError();
      const names = await readProductLocalizations(data.map(row => row.product.id), locale);
      const batch = await Promise.all(data.map(async ({ product, access_expires_at }) => {
        const decision = await readRenewalOffer(user.id, product.id, db);
        return expiredEntry({ ...product, name: names[product.id]?.name ?? product.name }, access_expires_at!, decision);
      }));
      entries.push(...batch.filter(e => !e.reason || !['active', 'no_access', 'no_source', 'unauthenticated'].includes(e.reason)));
      if (data.length < 20) return entries;
    }
  } catch {
    return null;
  }
}
