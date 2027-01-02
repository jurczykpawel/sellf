/** Film and pictures of the post: the seller turns refunds on, the buyer asks for one, the seller approves it. */
const buyer = 'anna@example.com';

export default {
  data: {
    pl: { slug: 'kurs-akwareli', currency: 'PLN', price: 99, shop: 'Akwarele Igi', name: 'Kurs akwareli', text: 'Lekcja 1: woda, pigment i papier.', reason: 'Zmieniły mi się plany.' },
    en: { slug: 'watercolor-course', currency: 'USD', price: 49, shop: 'Ivy’s Watercolors', name: 'Watercolor course', text: 'Lesson 1: water, pigment and paper.', reason: 'My plans changed.' },
  },

  async seed(db, { slug, currency, price, shop, name, text }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: name, config: { markdown: text }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Czy mogę dostać zwrot za kurs?” Iga sprzedaje kurs akwareli i obiecuje zwrot w czternaście dni. Otwiera kurs, a w nim Sprzedaż i rozliczenia.',
        en: '“Can I get a refund for the course?” Ivy sells a watercolor course and promises refunds within fourteen days. She edits the course and opens Sales and settlement.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; max-height: 128vh !important } }' });
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'W grupie Zwroty zaznacza Pozwól klientom wnioskować o zwrot, wpisuje czternaście dni i zapisuje.',
        en: 'In the Refunds group she ticks Allow customers to request refunds, types fourteen days and saves.',
      },
      shot: { name: 'krok-1-ustawienie', alt: { pl: 'Grupa Zwroty z zaznaczoną prośbą o zwrot i okresem 14 dni', en: 'Refunds group with refund requests allowed and a 14 day period' } },
      async run(r, { m }) {
        const allow = r.page.locator('#is_refundable');
        await r.click(allow);
        const days = r.page.locator('#refund_period_days');
        await r.type(days, '14');
        const group = r.page.getByText(m('admin.products.form.sections.groups.refunds'), { exact: true });
        await r.shot(this.shot.name, [group, allow.locator('xpath=..'), days.locator('xpath=..')], 14, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Anna kupiła kurs. Po tygodniu loguje się, otwiera Moje zakupy i klika Poproś o zwrot.',
        en: 'Anna bought the course. A week later she signs in, opens My Purchases and clicks Request Refund.',
      },
      async run(r, { locale, data, m }) {
        // Bought off camera, after the refund rule is saved: the order keeps the rule it was bought with.
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.buy(data.slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: r.page.getByText(m('paymentStatus.magicLinkSent')) });
        await signInBuyer(r, buyer);
        const ask = r.page.getByRole('button', { name: m('myPurchases.requestRefund'), exact: true }).first();
        await r.go(`/${locale}/my-purchases`, ask);
        await r.click(ask, { wide: true });
      },
    },
    {
      say: {
        pl: 'Dopisuje powód i wysyła prośbę. Zakup ma teraz status Oczekuje na zwrot.',
        en: 'She adds a reason and sends the request. The purchase now shows Refund Pending.',
      },
      shot: { name: 'krok-2-prosba', alt: { pl: 'Okno prośby o zwrot z wpisanym powodem', en: 'Refund request window with a reason typed in' } },
      async run(r, { data, m }) {
        const reason = r.page.locator('#buyer-refund-reason');
        await r.type(reason, data.reason);
        const dialog = r.page.getByRole('dialog');
        const send = dialog.getByRole('button', { name: m('myPurchases.submitRequest'), exact: true });
        await r.shot(this.shot.name, [dialog.getByRole('heading', { name: m('myPurchases.refundRequestTitle') }), reason, send], 24, 440);
        const pending = r.page.getByText(m('myPurchases.statusPendingRefund'), { exact: true }).first();
        await r.click(send, { act: async () => { await send.click(); await pending.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.look(pending);
      },
    },
    {
      say: {
        pl: 'Iga otwiera Wnioski o zwrot i klika Zatwierdź. Sprawdza kwotę i klika Zatwierdź i zwróć.',
        en: 'Ivy opens Refund Requests and clicks Approve. She checks the amount and clicks Approve & Refund.',
      },
      shot: { name: 'krok-3-zatwierdzenie', alt: { pl: 'Kwota zwrotu i przycisk Zatwierdź i zwróć', en: 'Refund amount and the Approve & Refund button' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const approve = r.page.getByRole('button', { name: m('refundRequests.approve'), exact: true }).first();
        await r.go(`/${locale}/dashboard/refund-requests`, approve);
        await r.click(approve, { wide: true });
        const dialog = r.page.getByRole('dialog');
        const amount = dialog.locator('#sf-request-refund-amount');
        const confirm = dialog.getByRole('button', { name: m('refundRequests.confirmApprove'), exact: true });
        await r.look(amount);
        const warning = dialog.getByText(m('refundRequests.approveStripeAmountWarning').split('{amount}')[0]);
        await r.shot(this.shot.name, [warning.locator('xpath=ancestor::div[contains(@class,"mb-4")][1]'), amount, confirm], 14, 440);
        await r.click(confirm, { act: async () => { await confirm.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Pieniądze wracają na kartę, a dostęp do kursu się kończy. Anna widzi Zwrócono. O decyzji Iga pisze jej sama.',
        en: 'The money goes back to the card and access to the course ends. Anna sees Refunded. Ivy writes to her about the decision herself.',
      },
      async run(r, { locale, m }) {
        await signInBuyer(r, buyer);
        const done = r.page.getByText(m('myPurchases.statusRefunded'), { exact: true }).first();
        await r.go(`/${locale}/my-purchases`, done);
        await r.look(done);
      },
    },
  ],
};

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
