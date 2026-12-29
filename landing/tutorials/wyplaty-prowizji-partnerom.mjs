/** Film and pictures of the post: reserving a partner payout, recording the transfer and the paid commission on her account. */
import { baseUrl } from '../scripts/tutorial/env.mjs';

const password = 'example-password-2';
// The panel reads it at start; the commission job is called by hand in the film.
process.env.CRON_SECRET ??= 'film-cron-secret';
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

export default {
  data: {
    pl: { slug: 'kurs-fotografii-jesien', product: 'Kurs fotografii', price: 200, currency: 'PLN', threshold: '10000', paid: 18000, partners: [['Kasia', 'kasia@example.com', 'KASIA10', 8, 1], ['Monika', 'monika@example.com', 'MONIKA10', 2, 0]], amount: '252', reference: 'PRZELEW-1229', invoice: 'FV-12/2026' },
    en: { slug: 'autumn-photo-course', product: 'Photography course', price: 50, currency: 'USD', threshold: '2500', paid: 4500, partners: [['Kate', 'kate@example.com', 'KATE10', 8, 1], ['Megan', 'megan@example.com', 'MEGAN10', 2, 0]], amount: '63', reference: 'TRANSFER-1229', invoice: 'INV-12-2026' },
  },

  async seed(db, { slug, product, price, currency, threshold, paid, partners }) {
    const insert = async (table, row) => {
      const { data, error } = await db.from(table).insert(row).select().single();
      if (error) throw new Error(`${table}: ${error.message}`);
      return data;
    };
    const long = daysAgo(120);
    const item = await insert('products', {
      name: product, slug, price, currency, description: product, is_active: true, vat_rate: 0, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: product, config: { markdown: product }, order: 0, is_active: true }] },
    });
    const terms = { pl: 'Prowizja za zakupy z Twoim kodem.', en: 'A commission for purchases with your code.' };
    const program = await insert('affiliate_programs', { enabled: true, terms_version: '1', terms, thresholds: { PLN: '10000', [currency]: threshold } });
    const { id, version, enabled, hold_days, buffer_days, terms_version, thresholds } = program;
    await insert('affiliate_program_versions', { program_id: id, version, enabled, hold_days, buffer_days, terms_version, terms, thresholds, created_at: long });
    await insert('affiliate_rules', { product_id: item.id, revision: 1, enabled: true, percentage_bps: 2000, created_at: long });
    for (const [name, email, code, sales, refunds] of partners) {
      const user = await db.auth.admin.createUser({ email, password, email_confirm: true });
      if (user.error) throw user.error;
      const coupon = await insert('coupons', { code, name: code, discount_type: 'percentage', discount_value: 10, is_active: true });
      const member = await insert('affiliate_memberships', { user_id: user.data.user.id, code: name.toLowerCase(), status: 'approved', display_name: name, accepted_terms_version: '1', accepted_at: long, created_at: long });
      await insert('affiliate_membership_events', { member_id: member.id, version: member.version, status: 'approved', created_at: long });
      await insert('affiliate_coupon_bindings', { coupon_id: coupon.id, member_id: member.id, version: 1, created_at: long });
      for (let i = 0; i < sales; i++) {
        const at = daysAgo(55 - i);
        const buyer = `${name.toLowerCase()}-${i}@example.com`;
        const refunded = i < refunds;
        const order = await insert('payment_transactions', {
          customer_email: buyer, amount: paid, currency, status: 'completed', payment_provider: 'bank_transfer', pricing_snapshot_version: 1,
          livemode: false, created_at: at, paid_at: at,
        });
        await insert('payment_line_items', { transaction_id: order.id, product_id: item.id, item_type: 'main_product', quantity: 1, unit_price: paid, total_price: paid, discounted_total: paid, net_amount: paid, currency });
        await insert('coupon_redemptions', { coupon_id: coupon.id, customer_email: buyer, discount_amount: paid / 9, transaction_id: order.id, redeemed_at: at });
        if (refunded) {
          const { error } = await db.from('payment_transactions').update({ status: 'refunded', refunded_amount: paid }).eq('id', order.id);
          if (error) throw error;
        }
      }
    }
  },

  steps: [
    {
      say: {
        pl: 'Koniec miesiąca i czas rozliczyć partnerki. Ola otwiera Wypłaty i wybiera Kasię. Sklep pokazuje dostępne prowizje, potrącenie za jeden zwrot i kwotę do wypłaty: dwieście pięćdziesiąt dwa złote.',
        en: 'It is the end of the month, time to settle with the partners. Olivia opens Payouts, picks Kate and dollars. The shop shows the available earnings, a deduction for one refund and the amount ready to pay: sixty three dollars.',
      },
      shot: { name: 'krok-1-kwota', alt: { pl: 'Wypłaty: dostępne prowizje, potrącenie i kwota do wypłaty dla Kasi', en: 'Payouts: available earnings, the deduction and the amount ready to pay Kate' } },
      async run(r, { locale, data, m }) {
        await countCommissions(r.db);
        const picker = r.page.getByRole('combobox', { name: m('affiliates.payouts.member'), exact: true });
        await r.go(`/${locale}/dashboard/affiliates/payouts`, picker);
        await r.click(picker);
        await r.click(r.page.getByRole('option', { name: new RegExp(data.partners[0][0]) }));
        // A shop keeps its first threshold in PLN, so a dollar seller switches the currency by hand.
        if (data.currency !== 'PLN') await r.select(r.page.locator('label > select').first(), data.currency);
        const debt = r.page.getByText(m('affiliates.payouts.debt'), { exact: true });
        await r.arrive(debt);
        const card = debt.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(card);
        await r.shot(this.shot.name, [card], 8, 440);
      },
    },
    {
      say: {
        pl: 'Klika Zarezerwuj do wypłaty i robi przelew w swoim banku. Potem wpisuje referencję przelewu i numer dokumentu, zaznacza, że przelew rozlicza całą rezerwację, i klika Zapisz wykonany przelew. Sklep sam nie wysyła pieniędzy, tylko pamięta, że poszły.',
        en: 'She clicks Reserve for payout and makes the transfer at her bank. Then she enters the transfer reference and the document number, ticks that it settles the whole reservation and clicks Record completed transfer. The shop sends no money, it only remembers that it left.',
      },
      shot: { name: 'krok-2-przelew', alt: { pl: 'Formularz zapisu przelewu z referencją i numerem dokumentu', en: 'Recording the transfer with its reference and document number' } },
      async run(r, { data, m }) {
        const reserve = r.page.getByRole('button', { name: m('affiliates.payouts.reserve') });
        const bank = r.page.getByLabel(m('affiliates.payouts.bank'));
        await r.click(reserve, { act: async () => { await reserve.click(); await bank.waitFor(); }, wide: true });
        await r.type(bank, data.reference);
        await r.type(r.page.getByLabel(m('affiliates.payouts.invoice')), data.invoice);
        await r.click(r.page.getByRole('checkbox', { name: m('affiliates.payouts.full') }));
        const form = bank.locator('xpath=ancestor::form[1]');
        await r.shot(this.shot.name, [form], 16, 440);
        const save = r.page.getByRole('button', { name: m('affiliates.payouts.paid') });
        await r.click(save, { act: async () => { await save.click(); await r.page.getByText(m('affiliates.payouts.success')).waitFor(); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Kasia loguje się na swoje konto, otwiera prowizje i widzi wypłacone dwieście pięćdziesiąt dwa złote. O nic nie musi dopytywać.',
        en: 'Kate signs in, opens her earnings and sees sixty three dollars paid. She has nothing to ask about.',
      },
      shot: { name: 'krok-3-partnerka', alt: { pl: 'Prowizje partnera z kwotą wypłaconą', en: 'Partner earnings with the paid amount' } },
      async run(r, { locale, data, m }) {
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await r.page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(r.page, data.partners[0][1], password);
        // The film runs on Stripe test keys: the notice about them is hidden before the page appears, so no frame shows it.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('p[class*="notice"] { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const title = r.page.getByRole('heading', { name: m('affiliates.portal.title') });
        await r.go(`/${locale}/my-affiliate`, title);
        await r.page.getByText(m('affiliates.portal.test'), { exact: true }).evaluateAll((all) => all.forEach((el) => (el.style.display = 'none')));
        const card = r.page.getByRole('article', { name: data.currency });
        await r.look(card);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: m('affiliates.portal.summary') }), card], 12, 390);
      },
    },
  ],
};

/** A shop runs this job every minute; the film calls it until every sale has its commission. */
async function countCommissions(db) {
  for (let attempt = 1; attempt <= 30; attempt++) {
    const response = await fetch(`${baseUrl}/api/cron?job=affiliate-sync`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    if (!response.ok) throw new Error(`affiliate-sync answered ${response.status}`);
    const { count, error } = await db.from('affiliate_commissions').select('id', { count: 'exact', head: true });
    if (error) throw error;
    if (count === 10) return;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error('Commissions are missing');
}
