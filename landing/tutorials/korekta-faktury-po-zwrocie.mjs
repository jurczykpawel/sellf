import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: an invoice issued outside Sellf, a paid bank transfer, a full refund and the recorded correction. */
export default {
  // Vertical cut: the invoice and the refund button.
  columns: { payments: [2, 3, 4, 7, 8] },
  data: {
    pl: { locale: 'pl', slug: 'szkolenie-z-obslugi-klienta', email: 'biuro@example.com', first: 'Anna', last: 'Zielińska', company: 'Zakład Przykładowy sp. z o.o.', city: 'Przykładowo', shop: 'Szkolenia Tomka', name: 'Szkolenie z obsługi klienta' },
    en: { locale: 'en', slug: 'customer-service-training', email: 'office@example.com', first: 'Anne', last: 'Green', company: 'Sampleton Works sp. z o.o.', city: 'Sampleton', shop: 'Tom’s Training', name: 'Customer service training' },
  },

  async seed(db, data) {
    const named = await db.from('shop_config').update({ shop_name: data.shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const bank = await db.from('bank_transfer_config').update({ bank_transfer_enabled: true, bank_account_holder: data.shop, bank_account_number: 'PL61109010140000071219812874', bank_transfer_title_template: '{order_number}' }).eq('id', true);
    if (bank.error) throw bank.error;
    const product = await db.from('products').insert({
      name: data.name, slug: data.slug, price: 400, currency: 'PLN', description: data.name, is_active: true, vat_rate: 23,
      checkout_profile: { v: 1, modules: [{ id: 'buyer', types: ['organization'], bank_transfer_for: ['organization'] }] },
    }).select('id').single();
    if (product.error) throw product.error;
    const order = await db.rpc('bank_transfer_order', {
      p_order: { product_id: product.data.id, currency: 'PLN', user_id: null, customer_email: data.email, order_details: { v: 1, buyer: { type: 'organization', needs_invoice: true, company_name: data.company, nip: '1234563218', address: 'Lipowa 5', postal_code: '00-001', city: data.city, country: 'PL', first_name: data.first, last_name: data.last, terms_accepted: true } }, metadata: { locale: data.locale } },
      p_lines: [{ product_id: product.data.id, item_type: 'main_product', quantity: 1, unit_price: 400, total_price: 400, discounted_total: 400, currency: 'PLN' }],
    });
    if (order.error) throw order.error;
  },

  steps: [
    {
      say: {
        pl: 'Tomek sprzedał firmie miejsce na szkoleniu za czterysta złotych, na przelew. Fakturę wystawił w swoim programie, więc klika Faktura wystawiona poza Sellf, trzymaj bez wygasania.',
        en: 'Tom sold a company a training seat for four hundred złoty, by bank transfer. He invoiced it in his own program, so he clicks Invoice issued outside Sellf, hold without expiry.',
      },
      shot: { name: 'krok-1-faktura', alt: { pl: 'Pole „Zaksięgowana kwota” i przycisk „Faktura wystawiona poza Sellf” przy zamówieniu na przelew', en: 'The amount field and the “Invoice issued outside Sellf” button on a bank transfer order' } },
      async run(r, { locale, data, m }) {
        await openDetails(r, locale, data.email);
        const mark = r.page.getByRole('button', { name: m('bankTransfer.markInvoiceIssued'), exact: true });
        await r.look(mark);
        await r.shot(this.shot.name, [r.page.locator('[data-tour="unpaid-mark-paid"]'), mark], 8, 440);
        await r.click(mark, { act: async () => { await mark.click(); await mark.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Gdy pieniądze są na koncie, klika Oznacz jako opłacone. Zamówienie jest teraz zakończone.',
        en: 'When the money arrives, he clicks Mark as paid. The order is now completed.',
      },
      async run(r, { locale, data, m }) {
        const form = r.page.locator('[data-tour="unpaid-mark-paid"]');
        const date = form.locator('input[type=date]');
        await r.click(date, { act: () => date.fill(new Date().toISOString().slice(0, 10)) });
        const pay = form.getByRole('button', { name: m('bankTransfer.markPaid') });
        await r.click(pay, { act: async () => { await pay.click(); await form.waitFor({ state: 'detached' }); }, wide: true });
        // Vertical cut: the dialog shows no status, so the list does.
        if (pion) await r.go(`/${locale}/dashboard/payments`, r.page.getByRole('row').filter({ hasText: data.email }));
      },
    },
    {
      say: {
        pl: 'Firma rezygnuje. Tomek odsyła pieniądze ze swojego banku, klika Zwrot i Zapisz zwrot. Korektę wystawił już w swoim programie do faktur.',
        en: 'The company cancels. Tom sends the money back from his bank, clicks Refund and Record the refund. He has already issued the credit note in his invoicing program.',
      },
      async run(r, { locale, data, m }) {
        const row = r.page.getByRole('row').filter({ hasText: data.email });
        await r.go(`/${locale}/dashboard/payments`, row);
        await r.click(row.getByRole('button', { name: m('admin.payments.transactions.refund'), exact: true }), { wide: true });
        const dialog = r.page.getByRole('dialog');
        await dialog.locator('#sf-refund-reason').selectOption('requested_by_customer');
        await r.click(dialog.getByRole('checkbox'));
        const save = dialog.getByRole('button', { name: m('admin.payments.refund.transferRecord'), exact: true });
        await r.click(save, { act: async () => { await save.click(); await dialog.waitFor({ state: 'detached', timeout: 90_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Otwiera szczegóły płatności i klika Oznacz jako skorygowaną.',
        en: 'He opens the payment details and clicks Mark as corrected.',
      },
      shot: { name: 'krok-2-korekta', alt: { pl: 'Sekcja faktur po pełnym zwrocie z przyciskiem „Oznacz jako skorygowaną”', en: 'The invoicing section after a full refund with the “Mark as corrected” button' } },
      async run(r, { locale, data, m }) {
        await openDetails(r, locale, data.email);
        const invoicing = r.page.getByRole('region', { name: m('invoicing.title'), exact: true });
        const correct = invoicing.getByRole('button', { name: m('invoicing.correct'), exact: true });
        await r.look(correct);
        await r.shot(this.shot.name, [invoicing], 16, 390);
        await r.click(correct, { act: async () => { await correct.click(); await invoicing.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Teraz widzi Korekta odnotowana. Za miesiąc nie musi się zastanawiać: ta korekta jest już zrobiona.',
        en: 'Now it says Correction recorded. Next month he knows this one is done.',
      },
      shot: { name: 'krok-3-odnotowana', alt: { pl: 'Sekcja faktur z napisem „Korekta odnotowana”', en: 'The invoicing section showing “Correction recorded”' } },
      async run(r, { locale, data, m }) {
        await openDetails(r, locale, data.email);
        const invoicing = r.page.getByRole('region', { name: m('invoicing.title'), exact: true });
        const done = invoicing.getByText(m('invoicing.corrected'), { exact: true });
        await r.look(done);
        await r.shot(this.shot.name, [invoicing], 16, 390);
      },
    },
  ],
};

async function openDetails(r, locale, email) {
  const row = r.page.getByRole('row').filter({ hasText: email });
  await r.go(`/${locale}/dashboard/payments`, row);
  await r.click(row.getByRole('button', { name: /szczegóły|details/i }), { wide: true });
}
