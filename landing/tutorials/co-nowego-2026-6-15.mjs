/** Film and pictures of the post: a reader who supported the author in May pays a second time with the same link. */
import { resolve } from 'node:path';
import sharp from 'sharp';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { currency: 'PLN', slug: 'kawa-dla-basi', name: 'Kawa dla Basi', min: 5, presets: [10, 20, 50], amount: 20, email: 'zosia@example.com', reader: 'Zosia Lis', about: 'Co tydzień piszę o gotowaniu z sezonowych warzyw.' },
    en: { currency: 'USD', slug: 'coffee-for-beth', name: 'Coffee for Beth', min: 2, presets: [3, 5, 10], amount: 5, email: 'sophie@example.com', reader: 'Sophie Fox', about: 'Every week I write about cooking with seasonal vegetables.' },
  },

  async seed(db, { currency, slug, name, min, presets, about }) {
    const { error } = await db.from('products').insert({ name, slug, price: presets[1], currency, description: about, long_description: about, icon: '☕', is_active: true,
      checkout_template: 'tip-jar', allow_custom_price: true, custom_price_min: min, custom_price_presets: presets });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Zosia w maju postawiła Basi kawę. Dziś chce to zrobić jeszcze raz, więc otwiera ten sam link co wtedy. Na stronie czekają te same propozycje kwot i pole na adres.',
        en: 'In May, Sophie bought Beth a coffee. Today she wants to do it again, so she opens the same link as before. The same suggested amounts and the email field are waiting there.',
      },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The May tip goes through the real checkout off camera and is then dated back.
        await openTipPage(r, locale, data);
        await pay(r.page, data, m);
        const { error } = await r.db.from('payment_transactions').update({ created_at: '2026-05-14T10:00:00Z' }).eq('customer_email', data.email).eq('status', 'completed');
        if (error) throw error;
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
        await r.look(r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..'));
        await r.look(r.page.getByPlaceholder('you@example.com').first());
      },
    },
    {
      say: {
        pl: 'Zosia wybiera dwadzieścia złotych, wpisuje swój adres i płaci kartą. Nie zakłada konta i nie pisze do Basi z pytaniem, jak to zrobić. Sklep przyjmuje drugą wpłatę tak samo jak pierwszą.',
        en: 'Sophie picks five dollars, types her email and pays by card. She creates no account and does not have to ask Beth how to do it. The shop takes the second tip just like the first.',
      },
      shot: { name: 'druga-wplata', alt: { pl: 'Strona wpłat na telefonie z wybraną kwotą 20 zł i adresem Zosi', en: 'The tip page on a phone with the amount chosen and Sophie’s address' } },
      async run(r, { data, m }) {
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await r.click(block.getByRole('button').filter({ hasText: String(data.amount) }), { wide: true });
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.type(email, data.email);
        await r.shot(this.shot.name, [block, email], 16, 440);
        await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.reader);
        await fillCard(r.page);
        const button = payButton(r.page, m);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(button, { act: async () => { await button.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Basia otwiera Płatności i widzi obie wpłaty Zosi: majową i dzisiejszą. Nie musiała zakładać nowego produktu ani wysyłać nowego linku. Obie kwoty stoją przy tym samym adresie.',
        en: 'Beth opens Payments and sees both of Sophie’s tips, the one from May and today’s. She did not have to make a new product or send a new link. Both amounts stand next to the same address.',
      },
      shot: { name: 'dwie-wplaty', alt: { pl: 'Lista płatności z dwiema wpłatami od Zosi', en: 'The payments list with two tips from Sophie' } },
      async run(r, { locale, data, signIn }) {
        // A test-mode payment carries a badge; a shop sees none.
        const paid = await r.db.from('payment_transactions').select('id, session_id').eq('customer_email', data.email).eq('status', 'completed');
        if (paid.error || paid.data.length !== 2) throw paid.error ?? new Error(`two tips expected, got ${paid.data.length}`);
        for (const { id, session_id } of paid.data) await r.db.from('payment_transactions').update({ session_id: session_id.replace('cs_test_', 'cs_live_') }).eq('id', id);
        await signIn();
        // Without the transaction number and the status the date fits beside the amount.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('th:nth-child(1),td:nth-child(1),th:nth-child(4),td:nth-child(4){display:none!important}table{min-width:0!important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        const row = await showPayment(r, locale, data.email);
        await r.look(row);
        await r.look(r.page.locator('tbody'));
        const tab = await r.page.context().newPage();
        await tab.goto(`/${locale}/dashboard/payments`, { timeout: 180_000 });
        const search = tab.locator('#payment-search-filter');
        await waitForHydration(search);
        await search.fill(data.email);
        const rows = tab.locator('tbody');
        await rows.getByText('pending@').first().waitFor({ state: 'detached', timeout: 60_000 });
        await rows.getByText(data.email).first().waitFor({ timeout: 60_000 });
        await tab.addStyleTag({ content: 'nextjs-portal,[data-sonner-toaster]{display:none!important}table{width:420px!important;min-width:0!important}td:nth-child(1),td:nth-child(4),td:nth-child(n+6),th{display:none!important}td{padding:10px 8px!important;white-space:normal!important}tr:last-child td{padding-bottom:18px!important}' });
        const png = await rows.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/co-nowego-2026-6-15/${locale}/${this.shot.name}.webp`));
        await tab.close();
      },
    },
  ],
};

async function openTipPage(r, locale, data) {
  await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
  await waitForHydration(r.page.getByPlaceholder('you@example.com').first());
}

const payButton = (page, m) => page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });

async function fillCard(page) {
  const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
}

async function pay(page, data, m) {
  await page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..').getByRole('button').filter({ hasText: String(data.amount) }).click();
  await page.getByPlaceholder('you@example.com').first().fill(data.email);
  await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.reader);
  await fillCard(page);
  await payButton(page, m).click();
  await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ timeout: 120_000 });
}
