/** Film and pictures of the post: a partner's code from the commission setting to the commission on the partner's account. */
import { baseUrl } from '../scripts/tutorial/env.mjs';
import { pion } from '../scripts/tutorial/pion.mjs';

const slug = 'photo-course';
const password = 'example-password-2';
// The panel reads it at start; the commission job is called by hand in the film.
process.env.CRON_SECRET ??= 'film-cron-secret';

export default {
  data: {
    pl: { product: 'Kurs fotografii', price: 200, currency: 'PLN', partner: 'Kasia', email: 'kasia@example.com', code: 'KASIA10' },
    en: { product: 'Photography course', price: 50, currency: 'USD', partner: 'Kate', email: 'kate@example.com', code: 'KATE10' },
  },

  async seed(db, { product, price, currency, partner, email, code }) {
    const insert = async (table, row) => {
      const { data, error } = await db.from(table).insert(row).select().single();
      if (error) throw new Error(`${table}: ${error.message}`);
      return data;
    };
    await insert('products', {
      name: product, slug, price, currency, description: product, is_active: true, vat_rate: 0, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: product, config: { markdown: product }, order: 0, is_active: true }] },
    });
    await insert('coupons', { code, name: code, discount_type: 'percentage', discount_value: 10, is_active: true });
    const user = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (user.error) throw user.error;
    const terms = { pl: 'Prowizja za zakupy z Twoim kodem.', en: 'A commission for purchases with your code.' };
    const program = await insert('affiliate_programs', { enabled: true, terms_version: '1', terms, thresholds: { PLN: '10000', USD: '2500' } });
    const { id, version, enabled, hold_days, buffer_days, terms_version, thresholds } = program;
    await insert('affiliate_program_versions', { program_id: id, version, enabled, hold_days, buffer_days, terms_version, terms, thresholds });
    const member = await insert('affiliate_memberships', {
      user_id: user.data.user.id, code: partner.toLowerCase(), status: 'pending', display_name: partner,
      accepted_terms_version: '1', accepted_at: new Date().toISOString(),
    });
    await insert('affiliate_membership_events', { member_id: member.id, version: member.version, status: member.status });
  },

  steps: [
    {
      say: {
        pl: 'Uczennica poleca Twój kurs i pyta, czy coś z tego ma. Jak dać jej prowizję? Przy kursie włącz prowizję partnerską, wpisz dwadzieścia procent i zapisz.',
        en: 'A student recommends your course and asks what’s in it for her. How do you pay her a commission? Turn on affiliate commission on the course, enter twenty percent and save.',
      },
      shot: { name: 'krok-1-prowizja', alt: { pl: 'Prowizja partnerska 20% włączona przy produkcie', en: 'Affiliate commission of 20% enabled on the product' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.product) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const box = r.page.getByRole('region', { name: m('affiliates.products.title') });
        await r.click(box.getByRole('checkbox', { name: m('affiliates.products.enabled') }));
        const save = box.getByRole('button', { name: m('affiliates.products.ruleSave') });
        const saved = box.getByText(m('affiliates.products.ruleSaved'));
        await r.click(save, { act: async () => { await save.click(); await saved.waitFor(); }, wide: true });
        await r.shot(this.shot.name, [box], 8, 440);
      },
    },
    {
      say: {
        pl: 'Kasia wysłała zgłoszenie do programu. Klikasz: Akceptuj.',
        en: 'Kate has applied to your program. You click Approve.',
      },
      async run(r, { locale, data, m }) {
        const member = r.page.getByRole('article', { name: data.partner });
        await r.go(`/${locale}/dashboard/affiliates`, member);
        const approve = member.getByRole('button', { name: m('affiliates.admin.approved') });
        await r.click(approve, { act: async () => { await approve.click(); await member.getByText(m('affiliates.admin.stateApproved'), { exact: true }).waitFor(); } });
      },
    },
    {
      say: {
        pl: 'Przy kuponie z rabatem dziesięć procent przypisujesz Kasię i wysyłasz jej link z tym kodem.',
        en: 'On the ten percent discount coupon you assign Kate, then send her a link with that code.',
      },
      shot: { name: 'krok-2-kupon', alt: { pl: 'Kupon KASIA10 przypisany do partnerki', en: 'The KATE10 coupon assigned to the partner' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.coupons.editNamed').replace('{code}', data.code) });
        await r.go(`/${locale}/dashboard/coupons`, edit);
        await r.click(edit, { wide: true });
        const picker = r.page.getByRole('combobox', { name: m('affiliates.products.partner') });
        await r.click(picker);
        await r.click(r.page.getByRole('option', { name: new RegExp(data.partner) }));
        const assign = r.page.getByRole('button', { name: m('affiliates.products.assign') });
        const done = r.page.getByText(m('affiliates.products.couponAssigned'));
        await r.click(assign, { act: async () => { await assign.click(); await done.waitFor(); }, wide: true });
        await r.shot(this.shot.name, [r.page.locator('section').filter({ has: picker }).last()], 8, 440);
      },
    },
    {
      say: {
        pl: 'Znajomy klika ten link i płaci sto osiemdziesiąt złotych zamiast dwustu.',
        en: 'Her friend clicks that link and pays forty five dollars by card, instead of the full fifty.',
      },
      shot: { name: 'krok-3-kasa', alt: { pl: 'Kasa z kodem partnerki i niższą ceną', en: 'Checkout with the partner’s code and the lower price' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const path = `${slug}?coupon=${data.code}`;
        const applied = r.page.getByText(m('checkout.discountApplied').replace('{discount}', '10%'));
        await r.go(`/${locale}/p/${path}`, applied);
        // Vertical cut: the amount the voice names, clear of the captions.
        const total = r.page.getByText(locale === 'pl' ? 'Razem' : 'Total', { exact: true }).last().locator('xpath=..');
        await r.look(pion ? total : applied.locator('xpath=..'));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.product }).first(), applied.locator('xpath=..'), r.page.getByText(locale === 'pl' ? 'Razem' : 'Total', { exact: true }).last().locator('xpath=..')], 16, 440);
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(path, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await countCommissions(r.db);
      },
    },
    {
      say: {
        pl: 'Kasia otwiera Moje prowizje i widzi swoje trzydzieści sześć złotych. Po okresie oczekiwania robisz jej przelew.',
        en: 'Kate opens Partner earnings and sees her nine dollars there. After the waiting period, you send her the money by bank transfer.',
      },
      shot: { name: 'krok-4-prowizje', alt: { pl: 'Moje prowizje na koncie partnerki', en: 'Partner earnings on the partner’s account' } },
      async run(r, { locale, data, m }) {
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await r.page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(r.page, data.email, password);
        // The film runs on Stripe test keys: the notice about them is hidden before the page appears, so no frame shows it.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('p[class*="notice"] { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const title = r.page.getByRole('heading', { name: m('affiliates.portal.title') });
        await r.go(`/${locale}/my-affiliate`, title);
        await r.page.getByText(m('affiliates.portal.test'), { exact: true }).evaluateAll((all) => all.forEach((el) => (el.style.display = 'none')));
        const summary = r.page.getByRole('heading', { name: m('affiliates.portal.summary') });
        await r.look(summary);
        await r.shot(this.shot.name, [summary, r.page.getByText(m('affiliates.portal.help'), { exact: true })], 12, 390);
        const list = r.page.getByRole('heading', { name: m('affiliates.portal.commissions'), exact: true }).locator('xpath=..');
        await r.look(list);
      },
    },
  ],
};

/** A shop runs this job every minute; the film calls it until the commission is there. */
async function countCommissions(db) {
  for (let attempt = 1; attempt <= 30; attempt++) {
    const response = await fetch(`${baseUrl}/api/cron?job=affiliate-sync`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    if (!response.ok) throw new Error(`affiliate-sync answered ${response.status}`);
    const { data, error } = await db.from('affiliate_commissions').select('id').limit(1);
    if (error) throw error;
    if (data.length) return;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error('No commission after the purchase');
}
