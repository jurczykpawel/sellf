import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/** What a mail needs from the shop, in one read. `buyerEmails` null: the policy could not be read. */
export async function readShopMailSettings(client = createAdminClient()): Promise<{ buyerEmails: boolean | null; shopName?: string }> {
  try {
    const { data, error } = await client.from('shop_config').select('supabase_buyer_emails, shop_name').maybeSingle();
    if (error) return { buyerEmails: null };
    return { buyerEmails: data?.supabase_buyer_emails === true, shopName: data?.shop_name?.trim() || undefined };
  } catch {
    return { buyerEmails: null };
  }
}

/** Null means the policy could not be read; transactional notifications must remain pending. */
export async function readBuyerEmailPolicy(client = createAdminClient()): Promise<boolean | null> {
  return (await readShopMailSettings(client)).buyerEmails;
}
