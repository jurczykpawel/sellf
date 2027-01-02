import 'server-only';

import { createAdminClient } from '@/lib/supabase/admin';
import { readShopMailSettings } from './buyer-email-policy';
import type { MagicLinkResult } from './types';

/**
 * Supabase Auth renders the subject with Go's html/template, which writes & + ' " < > as HTML
 * entities, and a subject is plain text, so the buyer would read `A&#43;B`. The subject gets the
 * look-alike of each such character instead; the body keeps the original text. A quote becomes the
 * typographic opening one at the start of a word (start, after a space or an opening bracket) and the
 * closing one elsewhere, so `'C'` reads ‘C’ and an apostrophe stays ’.
 * @see supabase/templates/README.md (mailer_subjects_*)
 */
const SUBJECT_LOOKALIKES: Record<string, string> = { '&': '＆', '+': '＋', '<': '‹', '>': '›' };
const SUBJECT_QUOTES: Record<string, { open: string; close: string }> = { "'": { open: '‘', close: '’' }, '"': { open: '“', close: '”' } };
export function toMailSubjectText(value: string): string {
  return value.replace(/[&+'"<>]/g, (char, offset: number) => {
    const quote = SUBJECT_QUOTES[char];
    if (!quote) return SUBJECT_LOOKALIKES[char];
    return offset === 0 || /[\s([{]/.test(value[offset - 1]) ? quote.open : quote.close;
  });
}

/** Cuts a text to the characters the database accepts, counted as Postgres counts them. */
function clip(text: string, max: number, end = ''): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max - end.length).join('') + end : text;
}

export interface DeliverMagicLinkInput {
  transactionalOnly?: boolean;
  email: string;
  redirectTo: string;
  shouldCreateUser: boolean;
  data?: Record<string, string | Record<string, string>>;
}

// Service-role client: Supabase Auth skips its own captcha for admin credentials,
// so every caller MUST have verified a captcha or a paid Stripe session first.
export async function deliverMagicLink(input: DeliverMagicLinkInput): Promise<MagicLinkResult> {
  let deliveryStarted = false;
  let clearContent: (() => Promise<void>) | undefined;
  try {
    const client = createAdminClient();
    const redirect = new URL(input.redirectTo);
    const destination = redirect.searchParams.get('redirect_to') ?? redirect.pathname;
    const { buyerEmails: enabled, shopName } = await readShopMailSettings(client);
    if (enabled === null && input.transactionalOnly) return { ok: false, code: 'send_failed' };
    if (!enabled && input.transactionalOnly) return { ok: true, skipped: true };
    const data: NonNullable<DeliverMagicLinkInput['data']> = { ...(enabled ? input.data : {}),
      // The consent the link confirms reaches the mail with buyer mails off too.
      ...(input.data?.lead_consent ? { lead_consent: input.data.lead_consent } : {}),
      // So does the confirmation of the consent to immediate delivery, with the products it names.
      ...(input.data?.delivery_consent ? { delivery_consent: input.data.delivery_consent, purchase_product: input.data.purchase_product } : {}), locale: input.data?.locale === 'pl' || (!input.data?.locale && destination.startsWith('/pl/')) ? 'pl' : 'en' };
    // Every mail names the shop; the database refuses a name over 200 characters.
    const mailShop = shopName && clip(shopName, 200);
    if (mailShop) data.shop_name = mailShop;
    if (typeof data.purchase_product === 'string') {
      // A purchase or claim names the shop, so a new buyer recognises the mail. Order, license and transfer mails name it already or keep their subject.
      const shop = data.mail_kind || data.license_key || data.payment_received ? undefined : mailShop;
      const product = data.purchase_product = clip(data.purchase_product, 500, '…');
      const named = toMailSubjectText(shop ? `${product} (${shop})` : product);
      // A mail without the shop in its subject beats one the database refuses.
      data.purchase_product_subject = Array.from(named).length > 500 ? clip(toMailSubjectText(product), 500, '…') : named;
    }
    const prepared = await client.rpc('prepare_event_mail', { p_email: input.email, p_data: data });
    if (prepared.error) return { ok: false, code: 'send_failed' };
    clearContent = async () => {
      const cleared = await client.rpc('clear_event_mail', { p_id: prepared.data });
      if (cleared.error) console.error('[magic-link] mail content cleanup failed');
    };
    deliveryStarted = true;
    const { error } = await client.auth.signInWithOtp({
      email: input.email,
      options: {
        shouldCreateUser: input.shouldCreateUser,
        emailRedirectTo: input.redirectTo,
        data,
      },
    });
    if (!error) return { ok: true };
    console.error(`[magic-link] send failed: status=${error.status ?? 'n/a'} code=${error.code ?? 'n/a'}`);
    return { ok: false, code: error.status === 429 ? 'rate_limited' : 'send_failed', ...(!error.status || error.status > 500 ? { deliveryUnknown: true as const } : {}) };
  } catch {
    console.error('[magic-link] send unavailable');
    return { ok: false, code: 'send_failed', ...(deliveryStarted ? { deliveryUnknown: true as const } : {}) };
  } finally {
    // The mail is rendered (or refused): its content must not stay in the account.
    await clearContent?.().catch(() => console.error('[magic-link] mail content cleanup failed'));
  }
}
