/** The lead mail names the consent its link confirms. @see lib/leads/server.ts, auth mail templates */
import { db, network, address, product, remember, solved, mailText } from './helpers';
import { form, submit } from './lead-form';
import { beforeAll, describe, expect, it } from 'vitest';
import { requestMagicLink } from '@/lib/auth/magic-link/request';

beforeAll(async () => { form.item = await product(); });
const consent = (locale: 'pl' | 'en') => ({ marketingConsent: true, consentVersion: `1:${locale}` });
const PL = 'Klikając link, potwierdzasz też zgodę:';
const EN = 'By clicking the link you also confirm this consent:';

describe('consent wording in the lead mail', () => {
  it.each([['pl', PL], ['en', EN]] as const)('shows the %s consent text, then not in a later sign-in mail', async (locale, lead) => {
    network();
    const email = remember(address(`lead-consent-${locale}`));
    expect(await submit(email, consent(locale), { locale })).toBe(200);
    const first = await mailText(email);
    expect(first).toContain(lead);
    expect(first).toContain(locale === 'pl' ? 'Chcę otrzymywać wiadomości' : 'I want to receive news');
    await new Promise(resolve => setTimeout(resolve, 1500));
    network();
    expect(await requestMagicLink({ email, captchaToken: await solved(), flow: 'login', locale })).toEqual({ ok: true });
    const second = await mailText(email, 1);
    expect(second).not.toContain(lead);
  });

  it('shows the consent to an existing account with buyer mails off, as plain text', async () => {
    const before = await db.from('shop_config').select('id,supabase_buyer_emails').single();
    await db.from('shop_config').update({ supabase_buyer_emails: false }).eq('id', before.data!.id);
    const own = form.item;
    form.item = await product({ lead_consent_text_en: 'News from <b>us</b> & friends' });
    try {
      network();
      const email = remember(address('lead-existing'));
      await db.auth.admin.createUser({ email, email_confirm: true });
      expect(await submit(email, consent('en'))).toBe(200);
      const text = await mailText(email);
      expect(text).toContain(EN);
      expect(text).toMatch(/News from &lt;b&gt;us&lt;\/b&gt; &amp; friends/);
    } finally {
      await db.from('shop_config').update({ supabase_buyer_emails: before.data!.supabase_buyer_emails }).eq('id', before.data!.id);
      form.item = own;
    }
  });

  it('sends the mail without a consent block when no consent was given', async () => {
    network();
    const email = remember(address('lead-noconsent'));
    expect(await submit(email)).toBe(200);
    expect(await mailText(email)).not.toContain(EN);
  });
});
