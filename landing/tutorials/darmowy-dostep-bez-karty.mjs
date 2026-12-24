/** Film and pictures of the post: the same course from a plain link (price and card) and from a 100% code link (email only). */
const slug = 'sewing-course';
const code = 'TEST100';

export default {
  data: {
    pl: { currency: 'PLN', price: 200, email: 'ola@example.com', name: 'Kurs szycia', lead: 'Pierwsza lekcja', text: 'Zacznij od ściegu prostego. Na kawałku lnu uszyj trzy równe linie i sprawdź naprężenie nici.' },
    en: { currency: 'USD', price: 50, email: 'ola@example.com', name: 'Sewing course', lead: 'Lesson one', text: 'Start with a straight stitch. Sew three even lines on a piece of linen and check the thread tension.' },
  },

  async seed(db, { currency, price, name, lead, text }) {
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: lead, config: { markdown: text }, order: 0, is_active: true }] };
    const product = await db.from('products').insert({ name, slug, price, currency, description: lead, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (product.error) throw product.error;
    const coupon = await db.from('coupons').insert({ code, discount_type: 'percentage', discount_value: 100, usage_limit_global: 5 });
    if (coupon.error) throw coupon.error;
  },

  steps: [
    {
      say: {
        pl: 'Czy testerka musi podać kartę, żeby dostać kurs za darmo? Marta sprzedaje go za dwieście złotych. Ze zwykłego linku kasa pokazuje cenę i płatność.',
        en: 'Does a tester have to enter a card to get a course for free? Martha sells it for fifty dollars. From a plain link, checkout shows a price and a payment.',
      },
      shot: { name: 'krok-1-z-platnoscia', alt: { pl: 'Kasa ze zwykłego linku: cena 200 zł i płatność', en: 'Checkout from a plain link: price $50 and payment' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await r.page.goto(`/${locale}/p/${slug}`, { timeout: 180_000 });
        await r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).first().waitFor({ timeout: 120_000 });
        await r.arrive(r.page.getByRole('heading', { name: data.name }));
        const total = r.page.getByText(m('checkout.total'), { exact: true }).last().locator('xpath=ancestor::div[contains(@class,"justify-between")][1]');
        await r.look(total);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), total, r.page.getByPlaceholder('you@example.com').first()], 16, 440);
      },
    },
    {
      say: {
        pl: 'Marta wysyła testerce ten sam kurs z kodem na sto procent. Płatność znika, zostaje pole na e-mail, a pod nim zniżka sto procent.',
        en: 'Martha sends the tester the same course with a code for a hundred percent. The payment is gone, an email field stays, and below it the discount shows.',
      },
      shot: { name: 'krok-2-z-kodem', alt: { pl: 'Kasa z linku z kodem TEST100: zastosowany kod i pole na e-mail', en: 'Checkout from a link with the code TEST100: applied code and email field' } },
      async run(r, { locale, data, m }) {
        await r.page.goto(`/${locale}/p/${slug}?coupon=${code}`, { timeout: 180_000 });
        const send = r.page.getByRole('button', { name: m('checkout.sendMagicLink') });
        await send.waitFor({ timeout: 120_000 });
        await r.arrive(r.page.getByRole('heading', { name: data.name }));
        const box = send.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.look(box);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), box, r.page.getByText(m('checkout.discountApplied').replace('{discount}', '100%'))], 16, 440);
      },
    },
    {
      say: {
        pl: 'Testerka wpisuje swój adres i klika Wyślij magiczny link. O kartę nikt jej nie pyta.',
        en: 'The tester types their address and clicks Send magic link. Nobody asks for a card.',
      },
      async run(r, { data, m }) {
        const field = r.page.getByPlaceholder(m('checkout.emailAddress'), { exact: true });
        await r.type(field, data.email);
        const send = r.page.getByRole('button', { name: m('checkout.sendMagicLink') });
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        await r.click(send, { act: async () => { await send.click(); await waitForEmail(data.email, { timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Potem otwiera link z wiadomości i ogląda kurs. Bez hasła do wymyślania i bez czekania na Martę.',
        en: 'Then they open the link in the message and watch the course. No password to make up and no waiting for Martha.',
      },
      shot: { name: 'krok-3-kurs', alt: { pl: 'Otwarty kurs po kliknięciu linku z wiadomości', en: 'The open course after clicking the link in the message' } },
      async run(r, { data, m }) {
        const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(data.email, { timeout: 60_000 });
        await openMagicLink(r.page, extractMagicLink(mail.HTML));
        const open = r.page.getByText(m('paymentStatus.openPurchase'), { exact: true });
        await r.arrive(open);
        const lesson = r.page.getByText(data.text);
        await r.click(open, { act: async () => { await open.click(); await lesson.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(lesson);
        await r.shot(this.shot.name, [lesson.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 14, 440);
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
