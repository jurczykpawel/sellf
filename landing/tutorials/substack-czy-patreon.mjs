/** Film and pictures of the post: paid weekly notes on your own page, from the monthly price to the sign-up. */
export default {
  data: {
    pl: { name: 'Analizy rynku co tydzień', slug: 'analizy-rynku', price: 33, currency: 'PLN', reader: 'ola@example.com', about: 'Co tydzień analiza jednego rynku, dla czytelników płacących co miesiąc.' },
    en: { name: 'Weekly market notes', slug: 'market-notes', price: 8, currency: 'USD', reader: 'emma@example.com', about: 'One market analysed every week, for readers who pay monthly.' },
  },

  async seed(db, { name, slug, price, currency, about }) {
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: about, is_active: true, vat_rate: 23,
      product_type: 'subscription', recurring_price: price, billing_interval: 'month', billing_interval_count: 1,
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Substack czy Patreon? A może płatny dostęp na własnej stronie? Autorka analiz ma w Sellfie produkt Analizy rynku co tydzień. Cena to trzydzieści trzy złote miesięcznie.',
        en: 'Substack or Patreon? Or paid access on your own page? A market writer has a product in Sellf called Weekly market notes. The price is eight dollars a month.',
      },
      shot: { name: 'krok-1-cena', alt: { pl: 'Cena miesięczna produktu Analizy rynku co tydzień w Sellfie', en: 'The monthly price of the weekly market notes in Sellf' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const price = r.page.locator('#recurring_price');
        await r.look(price);
        await r.shot(this.shot.name, [price.locator('xpath=ancestor::div[2]'), r.page.locator('#billing_interval').locator('xpath=ancestor::div[2]')], 10, 440);
      },
    },
    {
      say: {
        pl: 'Czytelnik otwiera jej stronę i widzi cenę. Wpisuje swój e-mail i dane karty, żeby płacić co miesiąc.',
        en: 'The reader opens her page and sees the price. They type their email and card to pay every month.',
      },
      shot: { name: 'krok-2-strona', alt: { pl: 'Strona zapisu na analizy z ceną miesięczną', en: 'The sign-up page for the notes with a monthly price' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        // The product has no picture; its empty frame would fill half of the screen.
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const email = page.getByPlaceholder('you@example.com').first();
        const title = page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
        await r.type(email, data.reader);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        await r.look(page.locator('form button[type=submit]').last());
      },
    },
    {
      say: {
        pl: 'Sellf nie bierze prowizji, swoją opłatę pobiera Stripe. Newsletter wysyłasz jednak z osobnego programu, a VAT i serwer są po Twojej stronie. To droga dla kogoś, kto ma już swoją listę i sprzedaje też inne rzeczy.',
        en: 'Sellf takes no commission, and Stripe takes its fee. You send the newsletter from a separate tool, though, and the server and taxes are yours. It suits someone who already has a list and sells other things too.',
      },
      async run(r, { locale, data }) {
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        await r.look(title);
      },
    },
  ],
};
