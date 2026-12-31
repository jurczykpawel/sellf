/** Film and pictures of the post: a paid transfer order, the seller records a partial refund, the buyer keeps the course. */
const password = 'example-password-2';

export default {
  // Vertical cut: the seller clicks in the last column of Payments.
  columns: { payments: [2, 3, 4, 8] },
  data: {
    pl: { locale: 'pl', slug: 'kurs-arkuszy', email: 'kasia@example.com', first: 'Kasia', last: 'Nowak', shop: 'Arkusze Marty', name: 'Kurs obsługi arkuszy', text: 'Lekcja 1: formuły i tabele.', lesson: 'Lekcja 1' },
    en: { locale: 'en', slug: 'spreadsheet-course', email: 'kate@example.com', first: 'Kate', last: 'Nowak', shop: 'Megan’s Sheets', name: 'Spreadsheet course', text: 'Lesson 1: formulas and tables.', lesson: 'Lesson 1' },
  },

  async seed(db, data) {
    const named = await db.from('shop_config').update({ shop_name: data.shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const bank = await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: data.shop, bank_account_number: 'PL61109010140000071219812874', bank_transfer_title_template: '{order_number}' }).eq('id', true);
    if (bank.error) throw bank.error;
    const content_config = { content_items: [{ id: 'lesson', type: 'markdown_text', title: data.lesson, config: { markdown: data.text }, order: 0, is_active: true }] };
    const product = await db.from('products').insert({
      name: data.name, slug: data.slug, price: 480, currency: 'PLN', description: data.text, is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config,
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['person'], bank_transfer_for: ['person'] }] },
    }).select('id').single();
    if (product.error) throw product.error;
    const user = await db.auth.admin.createUser({ email: data.email, password, email_confirm: true });
    if (user.error) throw user.error;
    const order = await db.rpc('bank_transfer_order', {
      p_order: { product_id: product.data.id, currency: 'PLN', user_id: user.data.user.id, customer_email: data.email, order_details: { v: 1, buyer: { type: 'person', first_name: data.first, last_name: data.last, terms_accepted: true } }, metadata: { locale: data.locale } },
      p_lines: [{ product_id: product.data.id, item_type: 'main_product', quantity: 1, unit_price: 480, total_price: 480, discounted_total: 480, currency: 'PLN' }],
    });
    if (order.error) throw order.error;
    const id = order.data.transaction_id;
    const tx = await db.from('payment_transactions').select('amount').eq('id', id).single();
    const admin = await db.from('admin_users').select('user_id').limit(1).single();
    const paid = await db.rpc('admin_bank_transfer_order', { p_id: id, p_action: 'mark-paid', p_amount: tx.data.amount, p_paid_at: new Date(Date.now() - 60_000).toISOString(), p_actor: admin.data.user_id });
    if (paid.error || !paid.data.success) throw paid.error ?? new Error(JSON.stringify(paid.data));
    // Bought a week ago, so the list does not say "just now".
    await db.from('payment_transactions').update({ created_at: new Date(Date.now() - 7 * 864e5).toISOString() }).eq('id', id);
  },

  steps: [
    {
      say: {
        pl: 'Marta sprzedała kurs arkuszy za czterysta osiemdziesiąt złotych. Firma Kasi zapłaciła przelewem, ale bez obiecanego rabatu stu złotych. Marta najpierw odsyła je ze swojego banku.',
        en: 'Megan sold a course for four hundred and eighty złoty. Kate paid by bank transfer but missed a promised discount of one hundred. Megan first sends it back from her bank.',
      },
      async run(r, { locale, data }) {
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.look(row);
      },
    },
    {
      say: {
        pl: 'W Płatnościach klika Zwrot, wybiera Prośba klienta, wpisuje sto, zaznacza Kwota sto złotych została odesłana kupującemu przelewem i klika Zapisz zwrot.',
        en: 'In Payments she clicks Refund, picks Customer Request, types one hundred, ticks I have sent one hundred złoty back to the buyer by bank transfer and clicks Record the refund.',
      },
      shot: { name: 'krok-1-zwrot', alt: { pl: 'Okno zwrotu z kwotą 100 zł i zaznaczonym potwierdzeniem przelewu', en: 'Refund window with 100 zł and the bank transfer confirmation ticked' } },
      async run(r, { data, m }) {
        const open = r.page.getByRole('row').filter({ hasText: data.email }).getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true });
        await r.click(open, { wide: true });
        const dialog = r.page.getByRole('dialog');
        const reason = dialog.locator('#sf-refund-reason');
        await r.look(reason);
        await reason.selectOption('requested_by_customer');
        await r.type(dialog.locator('#sf-refund-amount'), '100');
        const confirm = dialog.getByRole('checkbox');
        await r.click(confirm);
        const save = dialog.getByRole('button', { name: m('admin.payments.refund.transferRecord'), exact: true });
        await r.shot(this.shot.name, [dialog.getByRole('heading', { level: 3 }), reason, dialog.locator('#sf-refund-amount'), confirm.locator('xpath=..'), save], 14, 440);
        await r.click(save, { act: async () => { await save.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Zamówienie ma teraz status Częściowo zwrócona. Zostaje w nim trzysta osiemdziesiąt złotych.',
        en: 'The order now shows Partially refunded. Three hundred and eighty złoty stays in it.',
      },
      shot: { name: 'krok-2-status', alt: { pl: 'Płatności z zamówieniem częściowo zwróconym', en: 'Payments with the partially refunded order' } },
      async run(r, { data, m }) {
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await row.getByText(m('admin.payments.transactions.statuses.partialRefunded'), { exact: true }).waitFor({ timeout: 60_000 });
        // The click on Refund left the table scrolled to its action column.
        await r.page.evaluate(() => document.querySelectorAll('*').forEach((el) => { if (el.scrollLeft) el.scrollLeft = 0; }));
        // Buyer, amount and status only, so the table stays readable on a phone.
        const table = r.page.locator('table').filter({ hasText: data.email }).first();
        await table.evaluate((el) => {
          for (const line of el.querySelectorAll('tr')) [...line.children].forEach((cell, i) => (i < 1 || i > 3) && (cell.style.display = 'none'));
          el.style.cssText = 'width:100%;min-width:0';
          for (const cell of el.querySelectorAll('th,td')) { cell.style.padding = '12px 8px'; cell.style.whiteSpace = 'normal'; }
        });
        await r.look(row);
        await r.shot(this.shot.name, [table], 0, 480);
      },
    },
    {
      say: {
        pl: 'Kasia loguje się. W Moich zakupach ma Częściowo zwrócono i dalej widzi kurs.',
        en: 'Kate signs in. My Purchases says Partially refunded and the course is still there.',
      },
      shot: { name: 'krok-3-kupujacy', alt: { pl: 'Moje zakupy klientki z kursem częściowo zwróconym', en: 'The buyer’s purchases with the partially refunded course' } },
      async run(r, { locale, data, m }) {
        await signInBuyer(r, data.email);
        const status = r.page.getByText(m('myPurchases.statusPartiallyRefunded'), { exact: true }).first();
        await r.go(`/${locale}/my-purchases`, status);
        await r.look(status);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }).first(), r.page.getByText(data.name, { exact: true }).first(), status], 24, 440);
        const lesson = r.page.getByText(data.text).first();
        await r.go(`/${locale}/p/${data.slug}`, lesson);
        await r.look(lesson);
      },
    },
    {
      say: {
        pl: 'Kolejność jest ważna: najpierw bank, potem sklep. Pełny zwrot zapisany w sklepie od razu kończy dostęp.',
        en: 'Bank first, then the shop. A full refund recorded in the shop ends access right away.',
      },
      async run(r) {
        await r.page.waitForTimeout(500);
      },
    },
  ],
};

/** The buyer's account has no password in real life; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}
