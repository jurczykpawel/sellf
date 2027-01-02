/** Film and pictures of the post: a returning buyer leaves the payment page, the seller reads the funnel and finds their address. */
import { pion } from '../scripts/tutorial/pion.mjs';
import { asLiveOrders, showPayment } from './skad-przychodza-kupujacy.mjs';

const password = 'example-password-3';

export default {
  data: {
    pl: {
      currency: 'PLN', shop: 'Szycie u Oli', buyer: 'kasia@example.com',
      course: { slug: 'kurs-szycia', name: 'Kurs szycia', price: 149 }, pattern: { slug: 'wykroj-torby', name: 'Wykrój na torbę', price: 29 },
    },
    en: {
      currency: 'USD', shop: 'Olivia’s Sewing', buyer: 'emma@example.com',
      course: { slug: 'sewing-course', name: 'Sewing course', price: 39 }, pattern: { slug: 'bag-pattern', name: 'Tote bag pattern', price: 7 },
    },
  },

  async seed(db, { currency, shop, buyer, course, pattern }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const ids = {};
    for (const { slug, name, price } of [course, pattern]) {
      const made = await db.from('products').insert({ name, slug, price, currency, description: `${shop}. ${name}.`, is_active: true }).select('id').single();
      if (made.error) throw made.error;
      ids[slug] = made.data.id;
    }
    // The returning buyer already owns the pattern, so the course is a new purchase.
    const user = await db.auth.admin.createUser({ email: buyer, password, email_confirm: true });
    if (user.error) throw user.error;
    const owned = await db.from('user_product_access').insert({ user_id: user.data.user.id, product_id: ids[pattern.slug], grant_source: 'purchase' });
    if (owned.error) throw owned.error;

    // 39 earlier attempts; with one more added before the funnel is shown: 40 = 10 paid, 3 pending, 27 abandoned.
    const groups = [
      [course, 'completed', 5], [course, 'pending', 2], [course, 'abandoned', 18],
      [pattern, 'completed', 5], [pattern, 'pending', 1], [pattern, 'abandoned', 8],
    ];
    const rows = groups.flatMap(([product, status, count]) => Array.from({ length: count }, () => ({ product, status })));
    const added = await db.from('payment_transactions').insert(rows.map(({ product, status }, i) => ({
      product_id: ids[product.slug], status, currency, amount: product.price * 100, session_id: `cs_test_film${i}`,
      customer_email: status === 'completed' ? `buyer${i}@example.com` : 'pending@sellf.app',
      created_at: new Date(Date.now() - (1 + ((i * 7) % 25)) * 86_400_000).toISOString(),
    })));
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Ile osób otworzyło stronę zakupu i nie zapłaciło? Ola sprzedaje kurs szycia. Klientka, która kupiła już u niej wykrój na torbę, otwiera stronę kursu, sprawdza cenę i zamyka ją bez płacenia.',
        en: 'How many people opened your payment page and left without paying? Olivia sells a sewing course. A customer who already bought her tote bag pattern opens the course page, checks the price and closes it without paying.',
      },
      async run(r, { locale, data }) {
        const page = r.page;
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(page, data.buyer, password);
        // A product without a picture would fill the screen with its empty frame.
        await page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        const title = page.getByRole('heading', { name: data.course.name }).first();
        await r.go(`/${locale}/p/${data.course.slug}`, title);
        // The attempt is saved when the card fields load.
        await page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        await r.look(title);
        await r.look(page.locator('form button[type=submit]').last());
        await page.goto('about:blank');
        const attempts = () => r.db.from('payment_transactions').select('status').eq('customer_email', data.buyer);
        for (let i = 0; ; i++) {
          const { data: rows, error } = await attempts();
          if (error) throw error;
          if (rows.length === 1 && rows[0].status === 'abandoned') break;
          if (i === 60) throw new Error(`the buyer's attempt is not one abandoned row: ${JSON.stringify(rows)}`);
          await new Promise((done) => setTimeout(done, 1000));
        }
      },
    },
    {
      say: {
        pl: 'Ola otwiera pulpit, a tam Lejek porzuconych płatności. W trzydzieści dni czterdzieści prób: dziesięć opłaconych, trzy oczekujące, dwadzieścia siedem porzuconych. Podział na produkty pokazuje, że najwięcej odpada przy kursie.',
        en: 'Olivia opens the dashboard and finds the Abandoned checkout funnel. In thirty days there were forty attempts: ten paid, three pending, twenty seven abandoned. The Breakdown by product shows the course loses the most.',
      },
      shot: { name: 'krok-1-lejek', alt: { pl: 'Lejek porzuconych płatności z pięcioma liczbami: nie kliknęli „Zapłać” 1, opłacone 10, oczekujące 3, porzucone 27, inne 0', en: 'The abandoned checkout funnel with five numbers: didn’t click “Pay” 1, paid 10, pending 3, abandoned 27, other 0' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The panel counts no test payments, and every attempt here is one.
        await asLiveOrders(r.db);
        // The funnel counts the attempt made on camera apart, as "did not click Pay"; one more keeps the numbers the narrator says.
        const { data: seeded, error } = await r.db.from('payment_transactions').select('product_id,currency,amount').eq('status', 'abandoned').eq('customer_email', 'pending@sellf.app').limit(1).single();
        if (error) throw error;
        const extra = await r.db.from('payment_transactions').insert({ ...seeded, status: 'abandoned', session_id: 'cs_live_film_extra', customer_email: 'pending@sellf.app', created_at: new Date(Date.now() - 86_400_000).toISOString() });
        if (extra.error) throw extra.error;
        await signIn();
        const funnel = r.page.locator('section[aria-labelledby="checkout-funnel-title"]');
        const numbers = funnel.locator('dl');
        await r.go(`/${locale}/dashboard`, numbers);
        await r.look(funnel);
        await r.shot(this.shot.name, [funnel.locator('h2'), numbers, funnel.locator('dl + p')], 12, 390);
        const split = funnel.locator('summary', { hasText: m('admin.dashboard.checkoutFunnel.byProduct') });
        // On a phone only the product, the paid and the abandoned columns fit.
        if (pion) await r.page.addStyleTag({ content: 'section[aria-labelledby="checkout-funnel-title"] tr>:is(:nth-child(2),:nth-child(3),:nth-child(5),:nth-child(n+7)){display:none}' });
        await r.click(split, { wide: true });
        await r.look(funnel.locator('table'));
      },
    },
    {
      say: {
        pl: 'W Płatnościach Ola szuka tej klientki i wybiera status Porzucona. Widzi jej adres i kwotę, bo klientka była zalogowana.',
        en: 'In Payments Olivia searches for that customer and sets the status to Abandoned. She sees her email and the amount, because the customer was signed in.',
      },
      shot: { name: 'krok-2-porzucona', alt: { pl: 'Porzucona płatność z adresem klientki i kwotą 149 złotych', en: 'An abandoned payment with the customer’s email and the amount of 39 dollars' } },
      async run(r, { locale, data, m }) {
        // Searched first, so that the guests' rows with a placeholder address are never in the frame.
        await showPayment(r, locale, data.buyer);
        await r.select(r.page.locator('select').filter({ has: r.page.locator('option[value="abandoned"]') }), 'abandoned');
        const row = r.page.locator('tbody tr').filter({ hasText: data.buyer }).first();
        await row.getByText(m('admin.payments.transactions.statuses.abandoned'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.look(row);
        await r.shot(this.shot.name, [row.locator('td').nth(1), row.locator('td').nth(3)], 16, 1000);
      },
    },
    {
      say: {
        pl: 'Pisze do niej krótko, czy coś nie zadziałało. Mail wysyła sama ze swojej poczty, bo Sellf przypomnień nie wysyła.',
        en: 'She writes her a short note asking if something did not work. She sends it from her own mailbox, since Sellf sends no reminders.',
      },
      async run(r, { data }) {
        await r.look(r.page.locator('tbody tr').filter({ hasText: data.buyer }).first());
      },
    },
  ],
};
