/** Film and pictures of the post: the third way, a template shop in Sellf, from the product page to the full price in Payments. */
import { asLiveOrders } from './skad-przychodza-kupujacy.mjs';
import { pion } from '../scripts/tutorial/pion.mjs';
export default {
  data: {
    pl: { slug: 'social-media-miesiac', shop: 'Szablony Kuby', name: 'Social media na cały miesiąc', note: '30 grafik do podmiany tekstu' },
    en: { slug: 'social-media-month', shop: 'Jake’s Templates', name: 'A month of social media', note: '30 graphics with editable text' },
  },

  async seed(db, { slug, shop, name, note }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({ name, slug, price: 15, currency: 'USD', description: note, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Gdzie kupię Twoje szablony?” Kuba wysyła link do swojego sklepu w Sellfie. Na stronie produktu widać nazwę, cenę piętnaście dolarów i pole na e-mail.',
        en: '“Where can I buy your templates?” Jake sends a link to his Sellf shop. The product page shows the name, the fifteen dollar price and an email field.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona produktu z szablonami za 15 $', en: 'Product page with templates for $15' } },
      async run(r, { locale, data }) {
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await email.waitFor();
        await r.look(title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Klientka płaci kartą, bez zakładania konta. Pieniądze idą na konto Stripe Kuby, a ona dostaje na e-mail link do logowania.',
        en: 'The buyer pays by card without creating an account. The money goes to Jake’s Stripe account, and she gets a sign-in link by email.',
      },
      async run(r, { locale, data, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(data.slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Kuba otwiera Płatności. Zakup ma status Zakończona i pełne piętnaście dolarów, bo Sellf nie potrąca prowizji.',
        en: 'Jake opens Payments. The purchase is marked Completed with the full fifteen dollars, because Sellf takes no commission.',
      },
      // Vertical cut: the captions would cover the status on the row the voice reads out.
      captionsHigh: pion,
      shot: { name: 'krok-2-platnosc', alt: { pl: 'Płatność 15 $ za szablony w Płatnościach', en: 'A $15 template payment under Payments' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        if (pion) await asLiveOrders(r.db);
        await signIn();
        const search = r.page.locator('#payment-search-filter');
        const row = r.page.locator('tbody tr').filter({ hasText: 'anna@example.com' }).first();
        // Vertical cut: the voice names the status at once, so open on the row, not on the filters.
        await r.go(`/${locale}/dashboard/payments`, pion ? row : search);
        await row.getByText(m('admin.payments.transactions.statuses.completed'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.look(row);
        await r.shot(this.shot.name, [row.locator('td').nth(1), row.locator('td').nth(3)], 16, 1000);
      },
    },
    {
      say: {
        pl: 'Osobno Kuba płaci Stripe za obsługę karty i kilka dolarów za serwer, a VAT rozlicza sam. Sklep i adresy klientów ma u siebie.',
        en: 'Jake pays Stripe for card processing and a few dollars for a server, and handles VAT himself. The shop and the buyers’ emails stay with him.',
      },
      async run(r) {
        await r.look(r.page.locator('tbody tr').filter({ hasText: 'anna@example.com' }).first());
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
