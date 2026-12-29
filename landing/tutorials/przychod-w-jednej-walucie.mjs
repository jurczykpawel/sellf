/** Film and pictures of the post: two amounts in two currencies on the dashboard become one total and split again. */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { nameShop } from './alternatywa-dla-woocommerce.mjs';

// The rates the post counts with (NBP table of 2026-12-28; ECB reference rate of the same day), served in place of
// the public rate service so that the sum in the frame matches the sum in the text.
const rates = { PLN: { EUR: 1 / 4.4261 }, USD: { EUR: 1 / 1.0677 }, EUR: { PLN: 4.4261, USD: 1.0677 } };
const port = 3956;
http.createServer((request, response) => {
  const base = new URL(request.url, 'http://localhost').searchParams.get('from') ?? 'EUR';
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ base, date: '2026-12-28', rates: rates[base] ?? {} }));
}).listen(port).unref();
process.env.CURRENCY_ECB_BASE_URL = `http://localhost:${port}`;
process.env.NEXT_PUBLIC_CURRENCY_PROVIDER = 'ecb';

export default {
  data: {
    pl: {
      shop: 'Gitara z Markiem', currency: 'PLN', total: /6\s?149\s*zł/, exact: /6\s?148,79\s*zł/,
      courses: [{ slug: 'gitara', name: 'Kurs gitary', price: 199, currency: 'PLN', count: 20 }, { slug: 'gitara-en', name: 'Guitar course', price: 49, currency: 'EUR', count: 10 }],
    },
    en: {
      shop: 'Guitar with Mark', currency: 'USD', total: /\$1,396/, exact: /\$1,396\.40/,
      courses: [{ slug: 'guitar', name: 'Guitar course', price: 49, currency: 'USD', count: 20 }, { slug: 'guitar-europe', name: 'Guitar course for Europe', price: 39, currency: 'EUR', count: 10 }],
    },
  },

  async seed(db, { shop, currency, courses }) {
    await nameShop(db, shop, currency);
    // Confirmed the way the panel does it, so the dashboard opens without the notice about mail templates.
    const { data: owner, error: missing } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (missing || !owner) throw missing ?? new Error('Missing shop owner');
    const templates = readFileSync(new URL('../../admin-panel/src/lib/auth/auth-email-templates.ts', import.meta.url), 'utf8');
    const confirmed = await db.rpc('confirm_auth_email_templates', { p_version: templates.match(/AUTH_EMAIL_TEMPLATES_VERSION = '([^']+)'/)[1], p_performed_by: owner });
    if (confirmed.error) throw confirmed.error;
    // A new account sees one converted total; the film's teacher has switched to the split by currency.
    const split = await db.auth.admin.updateUserById(owner, { user_metadata: { preferences: { currencyViewMode: 'grouped' } } });
    if (split.error) throw split.error;
    for (const { slug, name, price, currency: paidIn, count } of courses) {
      const { data: product, error } = await db.from('products').insert({ name, slug, price, currency: paidIn, description: name, is_active: true }).select('id').single();
      if (error) throw error;
      const sales = Array.from({ length: count }, (_, i) => ({
        product_id: product.id, customer_email: `${slug.replace('-', '')}${i}@example.com`, amount: price * 100, currency: paidIn, status: 'completed',
        session_id: `cs_live_${slug.replace('-', '')}_${i}`, created_at: new Date(Date.now() - (1 + (i % 9)) * 86_400_000).toISOString(),
      }));
      const added = await db.from('payment_transactions').insert(sales);
      if (added.error) throw added.error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Marek sprzedaje dwa kursy gitary: jeden za sto dziewięćdziesiąt dziewięć złotych, drugi za czterdzieści dziewięć euro. Na pulpicie widzi przychód w dwóch walutach.',
        en: 'Mark sells two guitar courses, one for forty nine dollars and one for thirty nine euros. The dashboard shows revenue in two currencies.',
      },
      shot: { name: 'krok-1-osobno', alt: { pl: 'Przychód w euro i złotówkach pokazany osobno', en: 'Revenue in euros and dollars shown separately' } },
      async run(r, { locale }) {
        const card = r.page.getByTestId('stat-card-total-revenue');
        await r.go(`/${locale}/dashboard`, card.getByText('€'));
        await r.look(card);
        await r.shot(this.shot.name, [card], 4, 440);
      },
    },
    {
      say: {
        pl: 'Żeby zobaczyć jedną sumę, Marek klika Pogrupowane według waluty i pod Przelicz na wybiera złotówki. Razem to sześć tysięcy sto czterdzieści dziewięć złotych, szacunkowo.',
        en: 'To see one total, Mark clicks Grouped by Currency and picks dollars under Convert to. Together that is about one thousand three hundred and ninety six dollars.',
      },
      shot: { name: 'krok-2-razem', alt: { pl: 'Jedna suma w złotówkach po przeliczeniu', en: 'One total in dollars after conversion' } },
      async run(r, { data, m }) {
        const card = r.page.getByTestId('stat-card-total-revenue');
        await r.click(r.page.getByRole('button', { name: m('common.currency.grouped'), exact: true }));
        const option = r.page.getByRole('button', { name: new RegExp(`${data.currency}$`) });
        await r.click(option, { act: async () => { await option.click(); await card.getByText(data.total).first().waitFor(); }, wide: true });
        await r.look(card);
        await r.shot(this.shot.name, [card], 4, 440);
      },
    },
    {
      say: {
        pl: 'W Płatnościach ten sam wybór już działa, bo sklep pamięta go na koncie. Do księgowej Marek bierze jednak kwoty w walucie zapłaty.',
        en: 'Payments already shows the same choice, because the shop remembers it on his account. For his accountant, Mark still takes the amounts in the currency buyers paid.',
      },
      async run(r, { locale, data }) {
        const total = r.page.getByText(data.exact);
        await r.go(`/${locale}/dashboard/payments`, total);
        await r.look(total);
      },
    },
    {
      say: {
        pl: 'Jednym kliknięciem Marek wraca do podziału: osobno złotówki, osobno euro.',
        en: 'One click brings back the split: dollars and euros, side by side.',
      },
      async run(r, { m, data }) {
        await r.click(r.page.getByRole('button', { name: `${m('common.currency.convertTo')} ${data.currency}`, exact: true }));
        const grouped = r.page.getByRole('button', { name: m('common.currency.grouped'), exact: true });
        await r.click(grouped, { act: async () => { await grouped.click(); await r.page.getByText(data.exact).first().waitFor({ state: 'hidden' }); }, wide: true });
      },
    },
  ],
};
