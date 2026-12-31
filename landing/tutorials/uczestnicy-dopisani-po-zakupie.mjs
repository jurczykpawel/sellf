/** Film and pictures of the post: a company pays for eight seats and adds the names a week later. */
const slug = 'sheets';

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: { buyer: 'kadry@example.com', name: 'Szkolenie z arkuszy', price: 400, currency: 'PLN', company: ['Firma Przykładowa', 'Rynek 1', '00-001', 'Przykładowo'], first: 'Ewa', last: 'Kowal', people: [['Anna', 'Nowak'], ['Piotr', 'Lis'], ['Ola', 'Wilk'], ['Jan', 'Kos'], ['Marta', 'Sowa'], ['Adam', 'Baran'], ['Iga', 'Zając'], ['Tomek', 'Wróbel']] },
    en: { buyer: 'hr@example.com', name: 'Spreadsheet training', price: 120, currency: 'USD', company: ['Sample Company', 'Rynek 1', '00-001', 'Sampleton'], first: 'Emma', last: 'Cole', people: [['Anna', 'Novak'], ['Peter', 'Fox'], ['Olivia', 'Wood'], ['John', 'Hawk'], ['Martha', 'Owl'], ['Adam', 'Ramsey'], ['Ivy', 'Hare'], ['Tom', 'Sparrow']] },
  },

  async seed(db, { name, price, currency }) {
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Firma chce kupić osiem miejsc na szkolenie, a nazwisk jeszcze nie zna. Co wtedy? Marek otwiera Dane w koszyku, włącza ilość i uczestników i pozwala uzupełnić ich po zapłacie.',
        en: 'A company wants to buy eight training seats but has no names yet. What then? Mark opens Checkout details, turns on quantity and participants, and lets the buyer add them after payment.',
      },
      shot: { name: 'krok-1-opcja', alt: { pl: 'Uczestnicy z zaznaczonym uzupełnieniem po zapłacie w ustawieniach koszyka', en: 'Participants with adding after payment ticked in the checkout settings' } },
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
        const later = toggle('profile-participants', 'allowLater');
        await r.click(later, { act: () => later.check() });
        await r.shot(this.shot.name, [r.page.locator('[data-tour="profile-quantity"]'), r.page.locator('[data-tour="profile-participants"]')], 10, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Kadrowa wybiera osiem miejsc, podaje dane firmy i zaznacza, że uczestników poda później. Płaci raz, kartą. Marek widzi w Płatnościach, że to zamówienie czeka na nazwiska.',
        en: 'The HR person picks eight seats, enters the company details and ticks that the participants will follow. One card payment. In Payments, Mark sees that this order is waiting for names.',
      },
      async run(r, { locale, data, m, signIn }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        page.setDefaultTimeout(120_000);
        await page.route('**/api/gus/fetch-company-data', (route) => route.fulfill({ status: 404, json: { success: false, code: 'NOT_FOUND' } }));
        const quantity = page.locator('#checkoutQuantity');
        await r.go(`/${locale}/checkout/${slug}`, quantity);
        await r.type(quantity, '8');
        await quantity.blur();
        await page.getByLabel('Email', { exact: true }).fill(data.buyer);
        await page.locator('[id="buyer.first_name"]').fill(data.first);
        await page.locator('[id="buyer.last_name"]').fill(data.last);
        await page.locator('#nip').fill('1234563218');
        for (const [i, id] of ['companyName', 'address', 'postalCode', 'city'].entries()) await page.locator(`#${id}`).fill(data.company[i]);
        await r.look(page.locator('#companyName'));
        const later = page.getByRole('checkbox', { name: m('checkout.profile.later') });
        await r.click(later, { act: () => later.check() });
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        // The checkout visit left an unpaid attempt; the film is about the paid order only.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        await signIn();
        const waiting = page.getByTestId('missing-participants');
        await r.go(`/${locale}/dashboard/payments`, waiting);
        const summary = waiting.locator('summary');
        await r.click(summary, { wide: true });
        await r.look(waiting.getByText(data.buyer));
      },
    },
    {
      say: {
        pl: 'Tydzień później kadrowa otwiera Moje zakupy, wkleja listę z arkusza i zapisuje. Robi to tylko raz, więc warto poczekać na komplet nazwisk.',
        en: 'A week later the HR person opens My Purchases, pastes the list from a spreadsheet and saves. It can be done only once, so it pays to wait for every name.',
      },
      shot: { name: 'krok-2-moje-zakupy', alt: { pl: 'Moje zakupy z przyciskiem Uzupełnij uczestników', en: 'My Purchases with the Add participants button' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signInBuyer(r, data.buyer);
        const link = r.page.getByRole('link', { name: m('participantsLater.addLink') });
        await r.go(`/${locale}/my-purchases`, link);
        await r.look(link);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: m('myPurchases.title') }), link.locator('xpath=ancestor::p[1]/..')], 12, 440);
        await r.click(link, { wide: true });
        const disclosure = r.page.getByText(m('checkout.profile.listDisclosure'));
        await r.arrive(disclosure);
        await r.click(disclosure);
        const list = r.page.locator('textarea');
        const rows = data.people.map(([first, last]) => `${first}, ${last}, ${ascii(first)}.${ascii(last)}@example.com`);
        await r.click(list, { act: () => list.fill(rows.join('\n')) });
        const apply = r.page.getByRole('button', { name: m('checkout.profile.pasteApply') });
        await r.click(apply, { wide: true });
        await r.shot('krok-3-lista', [r.page.locator('form details'), r.page.locator('form ol > li').nth(2)], 8, 440);
        const save = r.page.getByRole('button', { name: m('participantsLater.submit') });
        const saved = r.page.getByText(m('participantsLater.saved'));
        await r.click(save, { act: async () => { await save.click(); await saved.waitFor(); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Nazwiska są już w zamówieniu. Zaproszenia na zajęcia Marek wysyła uczestnikom sam.',
        en: 'The names are now in the order. Mark sends the class invitations to the participants himself.',
      },
      shot: { name: 'krok-4-zamowienie', alt: { pl: 'Zamówienie w panelu z tabelą ośmiu uczestników', en: 'The order in the panel with a table of eight participants' } },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.buyer });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
        const table = r.page.getByRole('table').filter({ has: r.page.getByText(m('admin.payments.orderDetails.participants'), { exact: true }) });
        await r.look(table);
        await r.shot(this.shot.name, [table], 10, 480);
      },
    },
  ],
};

/** E-mail addresses take no Polish letters. */
const ascii = (name) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
