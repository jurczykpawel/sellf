import { readFileSync } from 'node:fs';

function controls(page, m) {
  const panel = page.getByRole('heading', { name: new RegExp(m('admin.dashboard.revenueGoal'), 'i') }).locator('../../..');
  const button = (key) => panel.getByRole('button', { name: m(key), exact: true });
  return { panel, set: button('admin.dashboard.setGoal'), save: button('common.save'), reset: button('common.reset') };
}

export default {
  data: {
    pl: { shop: 'Ogród Oli', currency: 'PLN', name: 'Pierwszy ogród na balkonie', price: 49, count: 170, goal: '11137.50' },
    en: { shop: 'Olivia’s Garden', currency: 'USD', name: 'Your First Balcony Garden', price: 15, count: 250, goal: '5000' },
  },

  async seed(db, data) {
    const { shop, currency, name, price, count } = data;
    const config = { default_currency: currency, shop_name: shop };
    const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert(config);
      if (added.error) throw added.error;
    }
    // Confirmed the way the panel does it, so the dashboard opens without the notice about mail templates.
    const { data: owner, error: missing } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (missing || !owner) throw missing ?? new Error('Missing shop owner');
    const templates = readFileSync(new URL('../../admin-panel/src/lib/auth/auth-email-templates.ts', import.meta.url), 'utf8');
    const confirmed = await db.rpc('confirm_auth_email_templates', {
      p_version: templates.match(/AUTH_EMAIL_TEMPLATES_VERSION = '([^']+)'/)[1], p_performed_by: owner,
    });
    if (confirmed.error) throw confirmed.error;
    const { data: product, error } = await db.from('products').insert({
      name, slug: 'balcony', price, currency, description: name, is_active: true,
    }).select('id').single();
    if (error) throw error;
    // The dashboard filters by transaction creation time. Insert only after Save succeeds.
    data.sales = Array.from({ length: count }, (_, i) => ({
      product_id: product.id, customer_email: `garden${i}@example.com`, amount: price * 100,
      currency, status: 'completed', session_id: `cs_live_garden_${currency}_${i}`,
    }));
  },

  steps: [
    {
      say: {
        pl: 'Ile e-booków mogę jeszcze sprzedać w tym kwartale? Ola sprzedaje poradnik o ogrodzie na balkonie po czterdzieści dziewięć złotych. Na pulpicie klika Ustaw Cel.',
        en: 'How close am I to five thousand dollars in sales? Olivia sells a balcony gardening guide for fifteen dollars. On her dashboard she clicks Set Goal.',
      },
      async run(r, { locale, m }) {
        const { set } = controls(r.page, m);
        await r.go(`/${locale}/dashboard`, set);
        await r.click(set, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje limit na pierwszy kwartał dwa tysiące dwudziestego siódmego roku. Grosze wpisuje po kropce i zapisuje cel.',
        en: 'She enters five thousand and saves it. That’s when she wants to call her accountant. She picked the amount herself.',
      },
      shot: { name: 'goal', alt: { pl: 'Kwota 11137.50 w polu celu i waluta PLN', en: 'Revenue Goal with 5000 entered in USD' } },
      async run(r, { data, m }) {
        const { panel, save, set } = controls(r.page, m);
        await panel.getByText(data.currency, { exact: true }).waitFor();
        await r.type(panel.getByRole('textbox'), data.goal);
        await r.shot(this.shot.name, [panel]);
        await r.click(save, { act: async () => {
          await save.click();
          await set.waitFor({ timeout: 15000 });
        } });
      },
    },
    {
      say: {
        pl: 'Po stu siedemdziesięciu zakupach ma osiem tysięcy trzysta trzydzieści złotych. Mieści się jeszcze pięćdziesiąt siedem sztuk. Ola sprawdza to w arkuszu, bo pasek zaokrągla kwoty.',
        en: 'After two hundred and fifty sales, the bar shows three thousand seven hundred and fifty dollars. That’s seventy-five percent of her goal. She keeps a separate record of sales outside the shop.',
      },
      shot: { name: 'progress', alt: { pl: 'Sprzedaż Oli na pasku celu, 8330 zł z 11 138 zł', en: 'Olivia’s progress bar showing $3,750 of $5,000' } },
      async run(r, { data, locale, m }) {
        const { error } = await r.db.from('payment_transactions').insert(data.sales);
        if (error) throw error;
        const { panel } = controls(r.page, m);
        await r.go(`/${locale}/dashboard`, panel.getByText(locale === 'pl' ? /8\s?330\s*zł/ : '$3,750'));
        await panel.getByText(locale === 'pl' ? /11\s?138\s*zł/ : '$5,000').waitFor();
        await r.look(panel);
        await r.shot(this.shot.name, [panel]);
      },
    },
    {
      say: {
        pl: 'Pierwszego dnia nowego kwartału, zanim sprzeda kolejny egzemplarz, klika Ustaw Cel i Resetuj. Od tej chwili liczy od zera.',
        en: 'Before the first sale of a new quarter she clicks Set Goal, then Reset. The target stays the same and the count starts over.',
      },
      async run(r, { m, locale }) {
        const { panel, set, reset } = controls(r.page, m);
        await r.click(set);
        await r.click(reset, { wide: true, act: async () => {
          await reset.click();
          await set.waitFor({ timeout: 15000 });
          await panel.getByText(locale === 'pl' ? /^0\s*zł$/ : /^\$0$/).waitFor();
        } });
        await r.look(panel);
      },
    },
  ],
};
