/** Film and pictures of the post: a workshop seat cancelled for a missed transfer, accepted late by the organiser. */

// The panel starts with this secret when the recording machine has none; the film runs the cancelling job with it.
process.env.CRON_SECRET ||= 'film-cron-secret';
// Always ahead of the day of recording.
const starts = `${new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10)}T16:00:00Z`;
let order;

export default {
  // Vertical cut: the due date of the transfer, and the last column the organiser clicks in.
  columns: { payments: [2, 3, 4, 6, 8] },
  data: {
    pl: {
      slug: 'warsztaty-ceramiki', locale: 'pl', name: 'Warsztaty ceramiki', shop: 'Pracownia Hani', venue: 'Pracownia Hani, Kraków',
      email: 'ola@example.com', first: 'Ola', last: 'Zielińska', title: 'Zamówienie {order_number}', content: 'Przed warsztatami',
      text: 'Przyjdź w ubraniu, które można pobrudzić. Glinę i szkliwa mamy na miejscu.', reason: 'Wpłata doszła po terminie',
    },
    en: {
      slug: 'pottery-class', locale: 'en', name: 'Pottery class', shop: 'Helen’s Pottery', venue: 'Helen’s Pottery, Krakow',
      email: 'olivia@example.com', first: 'Olivia', last: 'Green', title: 'Order {order_number}', content: 'Before the class',
      text: 'Wear clothes that can get dirty. Clay and glazes are waiting for you.', reason: 'The money arrived late',
    },
  },

  async seed(db, data) {
    const check = async (query) => {
      const { data: row, error } = await query;
      if (error) throw error;
      return row;
    };
    const named = await check(db.from('shop_config').update({ shop_name: data.shop }).not('id', 'is', null).select('id'));
    if (!named.length) await check(db.from('shop_config').insert({ default_currency: 'PLN', shop_name: data.shop }));
    await check(db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: data.shop, bank_account_number: 'PL61109010140000071219812874', bank_transfer_title_template: data.title }).eq('id', true).select());
    const product = await check(db.from('products').insert({
      name: data.name, slug: data.slug, price: 180, currency: 'PLN', description: `${data.shop}. ${data.name}.`, is_active: true, vat_exempt: true, event_mode: true,
      content_delivery_type: 'content', content_config: { content_items: [{ id: 'info', type: 'markdown_text', title: data.content, order: 0, is_active: true, config: { markdown: data.text } }] },
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] },
    }).select('id').single());
    const session = await check(db.from('product_sessions').insert({ product_id: product.id, starts_at: starts, venue: data.venue, capacity: 8 }).select('id').single());
    await check(db.from('product_price_tiers').insert({ session_id: session.id, price: 180, sort: 0 }).select());
    const admin = await check(db.from('admin_users').select('user_id').limit(1).single());
    const place = (email, first, last) => check(db.rpc('bank_transfer_order', {
      p_order: { product_id: product.id, currency: 'PLN', customer_email: email, order_details: { v: 1, buyer: { type: 'person', first_name: first, last_name: last, terms_accepted: true } }, metadata: { locale: data.locale } },
      p_lines: [{ product_id: product.id, item_type: 'main_product', quantity: 1, unit_price: 180, total_price: 180, discounted_total: 180, currency: 'PLN', session_id: session.id }],
    }));
    // Five seats are already paid for, so three stay free for the late one.
    for (let i = 1; i <= 5; i++) {
      const paid = await place(`guest${i}@example.com`, 'Anna', `Nowak ${i}`);
      await check(db.rpc('admin_bank_transfer_order', { p_id: paid.transaction_id, p_actor: admin.user_id, p_action: 'mark-paid', p_amount: 18000, p_paid_at: new Date().toISOString() }));
    }
    order = (await place(data.email, data.first, data.last)).transaction_id;
  },

  steps: [
    {
      say: {
        pl: 'Ola zamówiła miejsce na warsztatach przelewem i nie zapłaciła w terminie. Zamówienie anulowało się samo, a strona mówi, żeby go nie opłacać.',
        en: 'Olivia ordered a seat in a pottery class by bank transfer and missed the deadline. The order cancelled itself, and the page says not to pay it.',
      },
      shot: { name: 'krok-1-anulowane', alt: { pl: 'Strona anulowanego zamówienia z informacją, żeby nie wysyłać przelewu', en: 'The cancelled order page telling the buyer not to send a transfer' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        r.page.setDefaultTimeout(120_000);
        // The deadline passes off camera and the real job cancels the order.
        const past = new Date(Date.now() - 3_600_000).toISOString();
        const moved = await r.db.from('payment_transactions').update({ reminder_at: past, release_at: past }).eq('id', order);
        if (moved.error) throw moved.error;
        const job = await r.page.request.get('/api/cron?job=transfer-reservations', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
        if (!job.ok()) throw new Error(`transfer-reservations ${job.status()}: ${await job.text()}`);
        const { signTransferToken } = await import('../../admin-panel/src/lib/orders/transfer-token.ts');
        const note = r.page.getByText(m('bankTransfer.cancelledHelp'));
        await r.go(`/${locale}/order/${order}/transfer?token=${signTransferToken(order)}`, note);
        await r.look(note);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }), note], 20, 390);
      },
    },
    {
      say: {
        pl: 'Przelew dotarł po terminie. Organizatorka Hania otwiera zamówienie w Płatnościach i widzi, że w terminie zostały trzy wolne miejsca.',
        en: 'The money arrived after the deadline. Helen, who runs the class, opens the order in Payments and sees that three seats are still free.',
      },
      shot: { name: 'krok-2-podglad', alt: { pl: 'Podgląd przed przyjęciem: cena z zamówienia i trzy wolne miejsca', en: 'Preview before accepting: the order price and three free seats' } },
      async run(r, { locale, data, m, signIn }) {
        await signIn();
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.details') }), { wide: true });
        const preview = r.page.getByRole('region', { name: m('bankTransfer.latePreview') });
        await preview.getByRole('listitem').first().waitFor();
        await r.look(preview);
        await r.shot(this.shot.name, [preview], 10, 440);
      },
    },
    {
      say: {
        pl: 'Wpisuje datę wpływu i powód, a potem klika Przyjmij spóźniony przelew po cenie z zamówienia.',
        en: 'She enters the date the money arrived and the reason, then clicks Accept late transfer at order price.',
      },
      async run(r, { data, m }) {
        const form = r.page.getByRole('form', { name: m('bankTransfer.acceptLate') });
        const date = form.getByLabel(m('bankTransfer.paidAt'));
        await r.click(date, { act: () => date.fill(new Date().toISOString().slice(0, 10)) });
        await r.type(form.getByLabel(m('bankTransfer.lateReason')), data.reason);
        const accept = form.getByRole('button', { name: m('bankTransfer.acceptLate') });
        await r.click(accept, { act: async () => { await accept.click(); await form.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola loguje się i ma swoje miejsce oraz informacje dla uczestników. Nie musi zamawiać drugi raz.',
        en: 'Olivia signs in and finds her seat and the notes for the class. She does not have to order again.',
      },
      shot: { name: 'krok-3-dostep', alt: { pl: 'Strona dla uczestniczki z informacjami przed warsztatami', en: 'The participant’s page with the notes for the class' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.email);
        const first = r.page.getByRole('heading', { name: data.content });
        await r.go(`/${locale}/p/${data.slug}`, first);
        const box = first.locator('xpath=..');
        await r.look(box);
        await r.shot(this.shot.name, [box], 12, 390);
      },
    },
  ],
};

/** The buyer's account comes with the accepted order; the film gives it a password instead of opening the mail. */
async function signInBuyer(r, email) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const password = 'example-password-2';
  let { data: id } = await r.db.rpc('find_user_id_by_email', { p_email: email });
  if (!id) id = (await r.db.auth.admin.createUser({ email })).data.user.id;
  await r.db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
