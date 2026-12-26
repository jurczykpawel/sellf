export async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

export async function prepareCheckout(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.addInitScript((shop) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft, iframe[src*="elements-inner-easel"] { display:none!important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    if (!location.hostname.includes('stripe')) return;
    new MutationObserver(() => {
      const walker = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()); )
        if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, '$1' + shop);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}

// Keep the current checkout intact. r.buy navigates away from the selected bump.
export async function payByCard(r, { data, m }, next) {
  await r.type(r.page.getByPlaceholder('you@example.com').first(), data.email);
  await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.buyer);
  const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
  const number = card.locator('input[name="number"]');
  await number.waitFor({ timeout: 120_000 });
  await r.type(number, '4242424242424242');
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const pay = r.page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) });
  if (data.bump) await pay.filter({ hasText: /38[.,]00/ }).waitFor();
  await r.click(pay, { wide: true, act: async () => {
    await pay.click();
    await next.waitFor({ timeout: 120_000 });
  } });
}

const slug = 'soy-candles';
const banner = (r, m) => r.page.getByText(m('oto.exclusiveOffer')).locator('xpath=ancestor::div[contains(@class,"rounded")][1]');

export default {
  data: {
    pl: { shop: 'Pracownia Izy', currency: 'USD', course: 'Kurs świec sojowych', bump: 'Lista dostawców', consult: 'Konsultacja z Izą', note: 'Pracownia Izy. Zrób pierwszą świecę sojową.', list: 'Gdzie kupić wosk i knoty?', email: 'ola@example.com', buyer: 'Ola Nowak' },
    en: { shop: 'Isla’s Studio', currency: 'USD', course: 'Soy candle course', bump: 'Supplier list', consult: 'Consultation with Isla', note: 'Isla’s Studio. Make your first soy candle.', list: 'Where to buy wax and wicks', email: 'amy@example.com', buyer: 'Amy Smith' },
  },
  async seed(db, data) {
    await nameShop(db, data);
    const ids = {};
    for (const [key, path, price] of [['course', slug, 29], ['bump', 'suppliers', 9], ['consult', 'candle-review', 50]]) {
      const result = await db.from('products').insert({
        name: data[key], slug: path, price, currency: data.currency, is_active: true,
        description: key === 'course' ? data.note : data[key],
      }).select('id').single();
      if (result.error) throw result.error;
      ids[key] = result.data.id;
    }
    const bump = await db.from('order_bumps').insert({
      main_product_id: ids.course, bump_product_id: ids.bump, bump_price: 9,
      bump_title: data.bump, bump_description: data.list, is_active: true,
    });
    if (bump.error) throw bump.error;
    const offer = await db.from('oto_offers').insert({
      source_product_id: ids.course, oto_product_id: ids.consult, discount_type: 'percentage',
      discount_value: 20, duration_minutes: 15, is_active: true,
    });
    if (offer.error) throw offer.error;
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać kurs, listę dostawców i konsultację w jednym sklepie? Iza uczy robić świece sojowe. Za kurs bierze dwadzieścia dziewięć dolarów.',
        en: 'How can I sell a course, a supplier list and a consultation in one shop? Isla teaches people to make soy candles. Her course costs twenty nine dollars.',
      },
      async run(r, { locale, data }) {
        await prepareCheckout(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.course }).first();
        await r.go('/' + locale + '/p/' + slug, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'Ola chce też wiedzieć, gdzie kupić wosk i knoty. Zaznacza w kasie listę za dziewięć dolarów. Razem wychodzi trzydzieści osiem.',
        en: 'Amy wants to know where to buy wax and wicks. She adds the nine dollar supplier list at checkout. Her total comes to thirty eight dollars.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Kasa kursu z zaznaczoną listą dostawców za 9 $', en: 'Course checkout with the $9 supplier list selected' } },
      async run(r, { data, m }) {
        const section = r.page.getByRole('heading', { name: m('checkout.addToYourOrder') }).locator('..');
        await r.click(section.getByRole('button', { name: data.bump }));
        const total = r.page.getByText(/38[.,]00/).first();
        await total.waitFor();
        await r.shot(this.shot.name, [section]);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
    {
      say: {
        pl: 'Za obie rzeczy płaci raz. Do tej próby używam karty testowej. Spójrz, co pojawia się zaraz po płatności.',
        en: 'She pays for both items together. I’m using a test card here. Watch what happens as soon as the payment goes through.',
      },
      async run(r, ctx) {
        await payByCard(r, ctx, banner(r, ctx.m));
      },
    },
    {
      say: {
        pl: 'Przez piętnaście minut Ola może kupić konsultację z Izą za czterdzieści dolarów zamiast pięćdziesięciu. Jeśli się zdecyduje, jeszcze raz poda dane karty i potwierdzi płatność.',
        en: 'For fifteen minutes Amy can book a session with Isla for forty dollars instead of fifty. To buy it she enters her card again and confirms a separate payment.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Oferta konsultacji po zakupie kursu z licznikiem czasu', en: 'Timed consultation offer after course payment' } },
      async run(r, { m }) {
        const timer = banner(r, m);
        await r.look(timer);
        await r.shot(this.shot.name, [timer, r.page.getByPlaceholder('you@example.com').first()], 12, 440);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await r.look(r.page.getByText(/40[.,]00/).last());
      },
    },
  ],
};
