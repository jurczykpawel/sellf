/** Film and pictures of the post: a company signs five people up for a course in one order. */
const slug = 'course';

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: { buyer: 'kadry@example.com', name: 'Angielski dla firm', price: 600, currency: 'PLN', company: ['Firma Przykładowa', 'Rynek 1', '00-001', 'Przykładowo'], first: 'Ewa', last: 'Kowal', people: [['Anna', 'Nowak'], ['Piotr', 'Lis'], ['Ola', 'Wilk'], ['Jan', 'Kos'], ['Marta', 'Sowa']] },
    en: { buyer: 'hr@example.com', name: 'Business English course', price: 150, currency: 'USD', company: ['Sample Company', 'Rynek 1', '00-001', 'Sampleton'], first: 'Emma', last: 'Cole', people: [['Anna', 'Novak'], ['Peter', 'Fox'], ['Olivia', 'Wood'], ['John', 'Hawk'], ['Martha', 'Owl']] },
  },

  async seed(db, { name, price, currency }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Firma pisze: chcemy zapisać pięć osób, jedna wpłata. Jak to zrobić? Kasia otwiera kurs, włącza własny koszyk, a w nim ilość i uczestników.',
        en: 'A company writes: we want to sign up five people with one payment. How? Kate edits the course and turns on custom checkout, with quantity and participants.',
      },
      shot: { name: 'krok-1-koszyk', alt: { pl: 'Ustawienia koszyka produktu: ilość i uczestnicy', en: 'Checkout settings of the product: quantity and participants' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.cart.title') }).first(), { wide: true });
        const on = r.page.getByLabel(m('checkoutProfile.enabled'), { exact: true });
        await r.click(on, { act: () => on.check() });
        const toggle = (tour, key) => r.page.locator(`[data-tour="${tour}"]`).getByLabel(m(`checkoutProfile.${key}`), { exact: true }).first();
        const person = toggle('profile-buyer', 'person');
        await r.click(person, { act: () => person.uncheck() });
        for (const id of ['quantity', 'participants']) {
          const box = toggle(`profile-${id}`, id);
          await r.click(box, { act: () => box.check() });
        }
        await r.type(r.page.locator('[data-tour="profile-quantity"]').getByLabel(m('checkoutProfile.max')), '20');
        await r.shot(this.shot.name, [r.page.locator('[data-tour="profile-quantity"]'), r.page.locator('[data-tour="profile-participants"]')], 10, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Kadrowa wybiera pięć miejsc, podaje dane firmy i wpisuje pięć osób. Płaci raz, kartą, za wszystkie. Listę z tabelki może też po prostu wkleić.',
        en: 'The HR person picks five seats, enters the company details and types in five people. One card payment covers them all. A list from a spreadsheet can simply be pasted in.',
      },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        await page.route('**/api/gus/fetch-company-data', (route) => route.fulfill({ status: 404, json: { success: false, code: 'NOT_FOUND' } }));
        const quantity = page.locator('#checkoutQuantity');
        await r.go(`/${locale}/checkout/${slug}`, quantity);
        await r.type(quantity, '5');
        await quantity.blur();
        await page.getByLabel('Email', { exact: true }).fill(data.buyer);
        await page.locator('[id="buyer.first_name"]').fill(data.first);
        await page.locator('[id="buyer.last_name"]').fill(data.last);
        await page.locator('#nip').fill('1234563218');
        for (const [i, id] of ['companyName', 'address', 'postalCode', 'city'].entries()) await page.locator(`#${id}`).fill(data.company[i]);
        await r.look(page.locator('#companyName'));
        for (const [i, [first, last]] of data.people.entries()) {
          const field = (key) => page.locator(`[id="participants.${i}.${key}"]`);
          await field('first_name').fill(first);
          await field('last_name').fill(last);
          await field('email').fill(`${first}.${last}@example.com`.toLowerCase());
        }
        await r.look(page.locator('[id="participants.2.email"]'));
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        const act = async () => {
          await pay.click();
          await sent.waitFor({ timeout: 120_000 });
        };
        await r.click(pay, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'W panelu Kasia otwiera zamówienie i widzi gotową listę pięciu uczestników z adresami. Zaproszenia na zajęcia wysyła im sama.',
        en: 'In the panel Kate opens the order and sees the list of five participants with their addresses. She sends them the class invitations herself.',
      },
      shot: { name: 'krok-2-lista', alt: { pl: 'Zamówienie w panelu: tabela pięciu uczestników z imionami, nazwiskami i adresami', en: 'Order in the panel: a table of five participants with names and email addresses' } },
      async run(r, { locale, data, m, signIn }) {
        // What a participant gets from the purchase itself, checked on every recording.
        const emails = data.people.map(([first, last]) => `${first}.${last}@example.com`.toLowerCase());
        const { data: rows, error } = await r.db.from('guest_purchases').select('customer_email').in('customer_email', emails);
        if (error) throw error;
        console.log(`participant purchases: ${rows.length}`);
        // The checkout visit left an unpaid attempt; the film is about the paid order only.
        const { error: cleanup } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (cleanup) throw cleanup;
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.buyer });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
        const table = r.page.getByRole('table').filter({ has: r.page.getByText(m('admin.payments.orderDetails.participants'), { exact: true }) });
        await r.look(table);
        await r.shot(this.shot.name, [table], 10, 440);
      },
    },
  ],
};
