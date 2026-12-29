/** Film and pictures of the post: a co-creator's share from the product setting to the earnings on her account. */
import { baseUrl } from '../scripts/tutorial/env.mjs';
import { nameShop } from './alternatywa-dla-woocommerce.mjs';

const password = 'example-password-2';
// The panel reads it at start; the commission job is called by hand in the film.
process.env.CRON_SECRET ??= 'film-cron-secret';

export default {
  data: {
    pl: { shop: 'Pracownia Ewy', slug: 'szycie-toreb', product: 'Kurs szycia toreb', price: 246, currency: 'PLN', vat: 23, partner: 'Ania', email: 'ania@example.com', share: /80,00 PLN/ },
    en: { shop: 'Emma’s Studio', slug: 'bag-sewing', product: 'Bag sewing course', price: 50, currency: 'USD', vat: null, partner: 'Anna', email: 'anna.co@example.com', share: /20\.00 USD/ },
  },

  async seed(db, { shop, slug, product, price, currency, vat, partner, email }) {
    await nameShop(db, shop, currency);
    const insert = async (table, row) => {
      const { data, error } = await db.from(table).insert(row).select().single();
      if (error) throw new Error(`${table}: ${error.message}`);
      return data;
    };
    await insert('products', {
      name: product, slug, price, currency, description: shop + ' · ' + product, is_active: true, content_delivery_type: 'content',
      ...(vat === null ? {} : { vat_rate: vat }),
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: product, config: { markdown: product }, order: 0, is_active: true }] },
    });
    const user = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: partner } });
    if (user.error) throw user.error;
    // Program settings saved, partner sign-ups off: a co-creator share needs nothing more.
    const terms = { pl: 'Prowizja za zakupy z Twoim kodem.', en: 'A commission for purchases with your code.' };
    const program = await insert('affiliate_programs', { enabled: false, terms_version: '1', terms, thresholds: { PLN: '10000', USD: '2500' } });
    const { id, version, enabled, hold_days, buffer_days, terms_version, thresholds } = program;
    await insert('affiliate_program_versions', { program_id: id, version, enabled, hold_days, buffer_days, terms_version, terms, thresholds });
    await insert('affiliate_creator_terms', { terms_version: '1', terms: {
      pl: 'Dostajesz udział w każdej sprzedaży wspólnego kursu. Wypłacamy go przelewem.',
      en: 'You earn a share of every sale of our course. We pay it by bank transfer.',
    } });
  },

  steps: [
    {
      say: {
        pl: 'Ewa i Ania nagrały razem kurs szycia. Jak Ewa ma dzielić przychód bez kodów? Otwiera kurs, w Sprzedaż i rozliczenia wpisuje e-mail Ani, czterdzieści procent i klika Zapisz współtwórcę teraz.',
        en: 'Emma and Anna recorded a sewing course together. How can Emma share the revenue without codes? She opens the course and, under Sales and settlement, enters Anna’s email, forty percent and clicks Save co-creator now.',
      },
      shot: { name: 'krok-1-udzial', alt: { pl: 'Udział współtwórcy 40% zapisany przy kursie', en: 'A 40% co-creator share saved on the course' } },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.product) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        const box = r.page.getByTestId('cocreator-settings');
        await r.type(box.getByLabel(m('affiliateCocreator.email')), data.email);
        await r.type(box.getByLabel(m('affiliateCocreator.bps')), '40');
        const save = box.getByRole('button', { name: m('affiliateCocreator.save') });
        const saved = box.getByText(m('affiliateCocreator.saved'));
        await r.click(save, { act: async () => { await save.click(); await saved.waitFor(); }, wide: true });
        await r.shot(this.shot.name, [box], 8, 440);
      },
    },
    {
      say: {
        pl: 'Klientka kupuje kurs bez żadnego kodu i płaci dwieście czterdzieści sześć złotych. Sklep sam zapisuje udział Ani, więc Ewa niczego nie dolicza ręcznie.',
        en: 'A buyer gets the course without any code and pays fifty dollars. The shop records Anna’s share on its own.',
      },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(data.slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
        await countCommissions(r.db);
      },
    },
    {
      say: {
        pl: 'Ania otwiera Moje prowizje i akceptuje regulamin twórcy. Widzi swoje osiemdziesiąt złotych, czyli czterdzieści procent ceny bez VAT. Po okresie oczekiwania Ewa robi Ani przelew.',
        en: 'Anna opens Partner earnings and accepts the creator terms. She sees her twenty dollars, forty percent of the price. After the waiting period, Emma sends Anna the money.',
      },
      shot: { name: 'krok-2-prowizje', alt: { pl: 'Prowizja 80 zł na koncie drugiej autorki', en: 'A $20 share on the co-creator’s account' } },
      async run(r, { locale, data, m }) {
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        await r.page.context().clearCookies({ name: /^sb-/ });
        await setAuthSession(r.page, data.email, password);
        // The film runs on Stripe test keys: the notice about them is hidden before the page appears, so no frame shows it.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('p[class*="notice"][class*="Notice"], p[class*="notice"] { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const hideTestChips = () => r.page.getByText(m('affiliates.portal.test'), { exact: true }).evaluateAll((all) => all.forEach((el) => (el.style.display = 'none')));
        const terms = r.page.getByTestId('creator-terms-accept');
        await r.go(`/${locale}/my-affiliate`, terms);
        await hideTestChips();
        await r.click(terms.getByRole('checkbox', { name: m('affiliateCocreator.acceptLabel') }));
        const accept = terms.getByRole('button', { name: m('affiliateCocreator.acceptButton') });
        await r.click(accept, { act: async () => { await accept.click(); await terms.waitFor({ state: 'hidden' }); }, wide: true });
        await hideTestChips();
        const summary = r.page.getByRole('heading', { name: m('affiliates.portal.summary') });
        const card = r.page.getByRole('article', { name: data.currency });
        await card.getByText(data.share).first().waitFor();
        await r.look(summary);
        await r.shot(this.shot.name, [summary, card], 12, 390);
        await r.look(r.page.getByRole('heading', { name: m('affiliates.portal.commissions'), exact: true }));
      },
    },
  ],
};

/** A shop runs this job every minute; the film calls it until the share is there. */
async function countCommissions(db) {
  for (let attempt = 1; attempt <= 30; attempt++) {
    const response = await fetch(`${baseUrl}/api/cron?job=affiliate-sync`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
    if (!response.ok) throw new Error(`affiliate-sync answered ${response.status}`);
    const { data, error } = await db.from('affiliate_commissions').select('id').limit(1);
    if (error) throw error;
    if (data.length) return;
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error('No co-creator share after the purchase');
}
