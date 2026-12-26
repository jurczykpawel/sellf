import { showPayment } from './skad-przychodza-kupujacy.mjs';

export async function nameShop(db, shop) {
  const values = { shop_name: shop };
  const named = await db.from('shop_config').update(values).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const { error } = await db.from('shop_config').insert(values);
    if (error) throw error;
  }
}

export async function phone(page, shop) {
  page.setDefaultTimeout(45000);
  await page.context().clearCookies({ name: /^sb-/ });
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft,iframe[src*="elements-inner-easel"]{display:none!important} body{max-width:440px;margin:auto}');
    if (location.pathname.includes('/p/')) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    new MutationObserver(() => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());)
        if (/ sandbox/i.test(node.data) && !node.parentElement.closest('script,style'))
          node.data = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, '$1' + name);
    }).observe(document, { subtree: true, childList: true });
  }, shop);
}

export default {
  data: {
    pl: { name: 'Plakat z lisem', price: 49, currency: 'PLN', shop: 'Sklep Natalii', question: 'Jakie imię wpisać na plakacie?', answer: 'Zosia', email: 'anna@example.com', buyer: 'Anna Nowak' },
    en: { name: 'Fox poster', price: 12, currency: 'USD', shop: 'Natalie’s Shop', question: 'What name goes on the poster?', answer: 'Sophie', email: 'kate@example.com', buyer: 'Kate Smith' },
  },
  async seed(db, { name, price, currency, shop }) {
    await nameShop(db, shop);
    const { error } = await db.from('products').insert({ name, price, currency, slug: 'poster', description: shop, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }) });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak zapytać o imię dziecka, zanim mama zapłaci za plakat? Natalia otwiera plakat z lisem i wybiera Dane w koszyku.',
        en: 'How can I ask for a child’s name before the buyer pays? Natalie edits the fox poster and opens Checkout details.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.page.addStyleTag({ content: '@media(min-width:700px){.sf-modal-overlay > div > div{zoom:.7;height:128vh!important;max-height:none!important}}' });
        const cart = r.page.getByRole('button', { name: m('admin.products.form.sections.cart.title') }).first();
        await r.click(edit, { wide: true, act: async () => {
          await edit.click();
          await cart.waitFor();
        } });
        await r.click(cart, { wide: true });
      },
    },
    {
      say: {
        pl: 'Klika Dodaj pole. W etykiecie wpisuje pytanie o imię na plakacie. Zaznacza, że odpowiedź jest wymagana, i zapisuje produkt.',
        en: 'She clicks Add field and types the question into the label box. She marks the answer as required and saves the poster.',
      },
      shot: { name: 'pole', alt: { pl: 'Pytanie o imię na plakacie z zaznaczoną opcją wymagane', en: 'Poster name question with required checked' } },
      async run(r, { data, m }) {
        const add = r.page.getByRole('button', { name: m('productForm.customFields.addButton'), exact: true });
        await add.evaluate(el => { if (el.nextElementSibling?.matches('button')) el.nextElementSibling.style.display = 'none'; });
        const label = r.page.getByLabel(m('productForm.customFields.fieldLabel'), { exact: true });
        // Cut past the empty label's temporary validation message.
        await r.click(add, { wide: true, act: async () => {
          await add.click();
          await label.fill(data.question);
        } });
        await r.look(label);
        const row = label.locator('xpath=ancestor::li[1]');
        await r.click(row.getByRole('checkbox'));
        await r.shot(this.shot.name, [row], 5, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await save.click();
        await save.waitFor({ state: 'detached' });
      },
    },
    {
      say: {
        pl: 'Mama otwiera stronę zakupu na telefonie. Przy pytaniu widzi gwiazdkę. Wpisuje Zosia i płaci za plakat czterdzieści dziewięć złotych.',
        en: 'The buyer opens the checkout page on her phone. She sees a star beside the question, types Sophie and pays twelve dollars.',
      },
      shot: { name: 'poster', alt: { pl: 'Pytanie na stronie zakupu plakatu z odpowiedzią Zosia', en: 'Sophie entered at checkout for the fox poster' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await phone(page, data.shop);
        const field = page.getByLabel(data.question).first();
        await page.goto(`/${locale}/p/poster`);
        await field.waitFor();
        await r.arrive(page.getByRole('heading', { name: data.name }).first());
        await page.getByPlaceholder('you@example.com').first().fill(data.email);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.buyer);
        await r.type(field, data.answer);
        await r.look(field);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [field.locator('..')], 12, 440);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        await page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) }).click();
        await page.getByText(m('paymentStatus.magicLinkSent')).waitFor({ timeout: 120_000 });
      },
    },
    {
      say: {
        pl: 'Gdzie Natalia znajdzie imię? W Płatnościach otwiera szczegóły tego zamówienia. Pod pytaniem widzi odpowiedź mamy. Na plakacie z lisem może już wydrukować Zosia.',
        en: 'Where does Natalie find the name? She opens the order details in Payments. Right under the question she sees Sophie. Now she can print the fox poster.',
      },
      shot: { name: 'order', alt: { pl: 'Odpowiedź Zosia w szczegółach zamówienia', en: 'Sophie in the order details' } },
      async run(r, { data, locale, signIn, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.email);
        const details = row.getByRole('button', { name: m('admin.payments.transactions.details'), exact: true });
        const answers = r.page.getByTestId('custom-field-values');
        await r.click(details, { wide: true, act: async () => {
          await details.click();
          await answers.getByText(data.answer).waitFor();
          await answers.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } });
        await r.look(answers);
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [answers], 10, 440);
      },
    },
  ],
};
