/** Film and pictures of the post: the third way, a brush pack and tips in one shop, both seen in Payments. */
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { slug: 'pedzle-akwarelowe', tip: 'kawa-dla-zosi', currency: 'PLN', price: 59, presets: [10, 20, 50], chosen: 20, min: 5, shop: 'Pracownia Zosi', name: 'Pędzle akwarelowe', note: 'Pracownia Zosi. Paczka pędzli do rysowania, plik ZIP.', tipName: 'Kawa dla Zosi', about: 'Rysuję i dzielę się pędzlami. Kawa pomaga rysować kolejne.', buyer: ['bartek@example.com', 'Bartek Nowak'], message: 'Super pędzle, dzięki!', placeholder: 'Dzięki za pędzle!' },
    en: { slug: 'watercolour-brushes', tip: 'coffee-for-sophie', currency: 'USD', price: 15, presets: [3, 5, 10], chosen: 5, min: 2, shop: 'Sophie’s Studio', name: 'Watercolour brushes', note: 'Sophie’s Studio. A pack of drawing brushes, a ZIP file.', tipName: 'Coffee for Sophie', about: 'I draw and share my brushes. Coffee helps me make the next ones.', buyer: ['ben@example.com', 'Ben Smith'], message: 'Great brushes, thank you!', placeholder: 'Thanks for the brushes!' },
  },

  async seed(db, data) {
    const named = await db.from('shop_config').update({ shop_name: data.shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: data.currency, shop_name: data.shop });
      if (added.error) throw added.error;
    }
    const file = { id: 'file', type: 'download_link', title: 'ZIP', order: 0, is_active: true, config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: 'brushes.zip' } };
    const common = { currency: data.currency, is_active: true, ...(data.currency === 'PLN' && { vat_rate: 23 }) };
    // Two inserts: in one batch the columns missing from a row would be sent as null.
    for (const row of [
      { ...common, name: data.name, slug: data.slug, price: data.price, icon: '🖌️', description: data.note, content_delivery_type: 'content', content_config: { content_items: [file] } },
      {
        ...common, name: data.tipName, slug: data.tip, price: 0, icon: '☕', description: data.tipName, long_description: data.about, checkout_template: 'tip-jar', allow_custom_price: true, custom_price_min: data.min, show_price_presets: true, custom_price_presets: data.presets,
        custom_checkout_fields: [{ id: 'message', type: 'textarea', label: { en: 'Say something nice', pl: 'Powiedz coś miłego' }, required: false, max_length: 200, placeholder: data.placeholder }],
      },
    ]) {
      const { error } = await db.from('products').insert(row);
      if (error) throw error;
    }
    // The panel shows the dollar sales in dollars.
    const { data: users } = await db.auth.admin.listUsers();
    const saved = await db.auth.admin.updateUserById(users.users[0].id, { user_metadata: { preferences: { displayCurrency: data.currency, currencyViewMode: 'grouped' } } });
    if (saved.error) throw saved.error;
  },

  steps: [
    {
      say: {
        pl: 'Gumroad czy Ko-fi na pliki i wpłaty? Jest też trzecia droga: własny sklep. Zosia, ilustratorka, ma w nim pędzle do rysowania i kawę na napiwki.',
        en: 'Gumroad or Ko-fi for files and tips? There is a third way: your own store. Sophie, an illustrator, sells drawing brushes there and takes coffee tips.',
      },
      shot: { name: 'krok-1-sklep', alt: { pl: 'Sklep Zosi z paczką pędzli i kawą na napiwki', en: 'Sophie’s store with the brush pack and coffee tips' } },
      async run(r, { locale, data }) {
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const card = (name) => r.page.getByRole('article').filter({ hasText: name });
        await r.go(`/${locale}`, card(data.name));
        await r.look(card(data.name));
        const group = r.page.getByText(locale === 'pl' ? 'Płatne produkty' : 'Paid products', { exact: true });
        await r.shot(this.shot.name, [group, card(data.name), card(data.tipName)], 16, 440);
      },
    },
    {
      say: {
        pl: 'Bartek kupuje pędzle. Płaci kartą, bez zakładania konta, a na e-mail dostaje link, którym wraca po plik.',
        en: 'Ben buys the brushes. He pays by card without creating an account, and gets an email link to come back for the file.',
      },
      async run(r, { locale, data, m }) {
        const sent = await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Potem chce jeszcze podziękować za pędzle. Wybiera kawę za dwadzieścia złotych i w polu Powiedz coś miłego pisze kilka słów.',
        en: 'Then he wants to say thank you. He picks a five dollar coffee and writes a few words under Say something nice.',
      },
      shot: { name: 'krok-2-napiwek', alt: { pl: 'Napiwek: trzy propozycje kwot i pole na własną, z wybraną kwotą', en: 'A tip: three suggested amounts and an own-amount field, one chosen' } },
      async run(r, { locale, data, m }) {
        await r.page.evaluate(() => localStorage.clear());
        await r.page.context().clearCookies({ name: /^sb-/ });
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/p/${data.tip}`, field);
        const block = r.page.getByRole('heading', { name: m('checkout.customPrice.title') }).locator('..');
        await r.click(block.getByRole('button').filter({ hasText: String(data.chosen) }), { wide: true });
        const message = r.page.getByPlaceholder(data.placeholder);
        await r.type(message, data.message);
        await r.shot(this.shot.name, [block], 10, 440);
        await r.type(field, data.buyer[0]);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), data.buyer[1]);
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Zosia otwiera w panelu Płatności. Widzi obie wpłaty od Bartka: za pędzle i za kawę.',
        en: 'Sophie opens Payments in her panel. She sees both of Ben’s payments: one for the brushes and one for the coffee.',
      },
      shot: { name: 'krok-3-platnosci', alt: { pl: 'Lista płatności z dwiema wpłatami od Bartka', en: 'The payments list with two payments from Ben' } },
      async run(r, { locale, data, signIn }) {
        // The film's purchases are test-mode ones; a shop's own list has no Test badge.
        const { data: rows, error } = await r.db.from('payment_transactions').select('id,session_id').like('session_id', 'cs_test_%');
        if (error) throw error;
        for (const row of rows) {
          const saved = await r.db.from('payment_transactions').update({ session_id: row.session_id.replace('cs_test_', 'cs_live_') }).eq('id', row.id);
          if (saved.error) throw saved.error;
        }
        await signIn();
        await showPayment(r, locale, data.buyer[0]);
        const table = r.page.locator('table');
        await r.look(table);
        // Who, how much and the status: the whole table would be unreadable on a phone.
        const cells = table.locator('tr').locator('th:nth-child(2), th:nth-child(4), td:nth-child(2), td:nth-child(4)');
        await r.shot(this.shot.name, [cells.first(), cells.last()], 8, 800);
      },
    },
    {
      say: {
        pl: 'Sellf nie bierze prowizji. Zosia płaci Stripe za kartę i kilka dolarów miesięcznie za serwer, a VAT rozlicza sama.',
        en: 'Sellf takes no commission. Sophie pays Stripe for cards and a few dollars a month for a server, and handles sales tax herself.',
      },
      async run(r) {
        await r.look(r.page.locator('tbody tr').first());
      },
    },
  ],
};

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
