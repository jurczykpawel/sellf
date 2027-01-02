/** Film and pictures of the post: one checkout from a plain link (no code box) and from a link with a code, then a purchase. */
const slug = 'gardening-course';

export default {
  data: {
    pl: { currency: 'PLN', price: 150, code: 'WIOSNA20', name: 'Kurs o ogrodzie', text: 'Jak zaplanować ogród na cały rok.' },
    en: { currency: 'USD', price: 40, code: 'SPRING20', name: 'Gardening course', text: 'How to plan your garden for the whole year.' },
  },

  async seed(db, { currency, price, code, name, text }) {
    const content_config = { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const product = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (product.error) throw product.error;
    const coupon = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 20 });
    if (coupon.error) throw coupon.error;
  },

  steps: [
    {
      say: {
        pl: 'Czy puste pole na kod rabatowy może zniechęcić do zakupu? Może, gdy ktoś nie ma kodu i zaczyna go szukać. Tak wygląda kasa ze zwykłego linku. Jest cena i płatność, a pola na kod nie ma.',
        en: 'Can an empty promo code box put a buyer off? It can, when someone has no code and starts looking for one. This is checkout from a plain link. There is a price and a payment, and no code box.',
      },
      shot: { name: 'krok-1-bez-pola', alt: { pl: 'Kasa ze zwykłego linku, cena 150 zł i brak pola na kod', en: 'Checkout from a plain link, price $40 and no code box' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await openCheckout(r, `/${locale}/p/${slug}`, data, m);
        await frameTotal(r, data, m, this.shot.name);
      },
    },
    {
      say: {
        pl: 'Teraz ten sam kurs z linku z kodem WIOSNA20. Rabat jest już wpisany, więc kupujący niczego nie przepisuje. Płaci sto dwadzieścia złotych zamiast stu pięćdziesięciu.',
        en: 'Now the same course from a link with the code SPRING20. The discount is already filled in, so the buyer types nothing. They pay thirty-two dollars instead of forty.',
      },
      shot: { name: 'krok-2-z-kodem', alt: { pl: 'Kasa z linku z kodem WIOSNA20 i ceną 120 zł', en: 'Checkout from a link with the code SPRING20 and a price of $32' } },
      async run(r, { locale, data, m }) {
        await openCheckout(r, `/${locale}/p/${slug}?coupon=${data.code}`, data, m, r.page.getByText(m('checkout.discountApplied').replace('{discount}', '20%')));
        await frameTotal(r, data, m, this.shot.name);
      },
    },
    {
      say: {
        pl: 'Płaci kartą i dostaje na e-mail link do kursu. Kto kodu nie dostał, nie ma czego szukać. A kto ma go dostać, niech dostanie od Ciebie gotowy link.',
        en: 'They pay by card and get a link to the course by email. Someone without a code has nothing to hunt for. And if a person should get one, send them the ready link.',
      },
      async run(r, { locale, data, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(`${slug}?coupon=${data.code}`, { locale, pay: payButton(m), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
  ],
};

const payButton = (m) => new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);

async function openCheckout(r, path, data, m, ready) {
  await r.page.goto(path, { timeout: 180_000 });
  await r.page.getByRole('button', { name: payButton(m) }).first().waitFor({ timeout: 120_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
  // The first frame shows the name and the price, the same for both links.
  await r.arrive(r.page.getByRole('heading', { name: data.name }));
}

/** Both checkouts are framed on the same line of the summary, so the difference is what changes on screen. */
async function frameTotal(r, data, m, shot) {
  const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
  await r.look(total);
  // The email field below the total gives the picture the full width of the form.
  await r.shot(shot, [r.page.getByRole('heading', { name: data.name }).first(), total, r.page.getByPlaceholder('you@example.com').first()], 16, 440);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
