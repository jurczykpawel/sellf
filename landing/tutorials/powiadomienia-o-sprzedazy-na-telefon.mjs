import { pion } from '../scripts/tutorial/pion.mjs';
/** Film and pictures of the post: today's sales, a read-only key, and the message the daily report template writes from them. */
import { readFileSync } from 'node:fs';
import { nameShop } from './alternatywa-dla-kajabi.mjs';

let key;

export default {
  data: {
    pl: {
      shop: 'Sklep Zosi', label: 'Raport na telefon', currency: 'PLN', total: '176,00 zł', template: '-PL', clock: '21:00',
      products: [['plan-biegowy', 'Plan treningowy dla biegaczy', 49], ['rozgrzewka', 'Rozgrzewka przed biegiem', 29]],
      buyers: ['kasia', 'tomek', 'ola', 'marek'],
    },
    en: {
      shop: 'Sophie’s Shop', label: 'Phone report', currency: 'USD', total: '$66.00', template: '', clock: '9:00 PM',
      products: [['running-plan', 'Running plan', 19], ['warm-up-guide', 'Warm-up guide', 9]],
      buyers: ['emma', 'jack', 'lucy', 'noah'],
    },
  },

  async seed(db, { shop, currency, products, buyers }) {
    await nameShop(db, shop);
    const { data: added, error } = await db.from('products')
      .insert(products.map(([slug, name, price]) => ({ slug, name, price, currency, description: name, is_active: true })))
      .select('id,slug,price');
    if (error) throw error;
    const [plan, guide] = products.map(([slug]) => added.find((row) => row.slug === slug));
    for (const [i, buyer] of buyers.entries()) {
      const product = i < 3 ? plan : guide;
      const email = `${buyer}-${currency.toLowerCase()}@example.com`;
      // A buyer has an account with access, as after a real purchase; the report counts those.
      const account = await db.auth.admin.createUser({ email, email_confirm: true });
      if (account.error) throw account.error;
      await db.from('user_product_access').insert({ user_id: account.data.user.id, product_id: product.id }).throwOnError();
      await db.from('payment_transactions').insert({
        product_id: product.id, user_id: account.data.user.id, customer_email: email, amount: product.price * 100,
        currency, status: 'completed', session_id: `cs_live_phone_${currency}_${i}`,
      }).throwOnError();
    }
  },

  steps: [
    {
      say: {
        pl: 'Jak dostawać wyniki sprzedaży na telefon bez zaglądania do sklepu? Zosia ma dziś cztery zamówienia: trzy plany treningowe i jeden poradnik, razem sto siedemdziesiąt sześć złotych.',
        en: 'How do you get your sales numbers on your phone without opening your store? Today Sophie has four orders: three running plans and one warm-up guide, sixty-six dollars in all.',
      },
      async run(r, { locale }) {
        const rows = r.page.locator('tbody tr');
        await r.go(`/${locale}/dashboard/payments`, rows);
        await r.look(r.page.locator('tbody'));
      },
      captionsHigh: pion,
    },
    {
      say: {
        pl: 'Otwiera Klucze API i klika Utwórz klucz API. Wpisuje nazwę, a skoro ma Sellf Pro, wybiera Tylko odczyt.',
        en: 'She opens API Keys and clicks Create API Key. She types a name, and because she has Sellf Pro, she picks Read Only.',
      },
      shot: { name: 'klucz', alt: { pl: 'Nowy klucz Raport na telefon z wybranym zestawem Tylko odczyt', en: 'A new Phone report key with Read Only selected' } },
      async run(r, { locale, data, m }) {
        const create = r.page.getByRole('button', { name: m('admin.apiKeys.createKey'), exact: true }).first();
        await r.go(`/${locale}/dashboard/api-keys`, create);
        await r.page.addStyleTag({ content: 'input[readonly] { filter: blur(9px) !important }' });
        await r.click(create, { wide: true });
        const name = r.page.getByPlaceholder(m('admin.apiKeys.keyNamePlaceholder'));
        await r.type(name, data.label);
        const preset = r.page.getByRole('button', { name: m('admin.apiKeys.presets.readOnly'), exact: true });
        await r.click(preset);
        // The click leaves the dialog scrolled, with the field label under its sticky header.
        await preset.evaluate((el) => {
          for (let box = el.parentElement; box; box = box.parentElement) box.scrollTo({ top: 0, behavior: 'instant' });
        });
        await r.shot(this.shot.name, [name, preset.locator('..')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Tworzy klucz i od razu go kopiuje, bo zobaczy go tylko raz. Potem wkleja go w gotowym szablonie n8n i ustawia godzinę dwudziestą pierwszą.',
        en: 'She creates the key and copies it right away, since it shows only once. Then she pastes it into the ready n8n template and sets the time to nine in the evening.',
      },
      async run(r, { m }) {
        const created = r.page.waitForResponse((res) => res.url().endsWith('/api/v1/api-keys') && res.request().method() === 'POST');
        await r.click(r.page.locator('button[form="api-key-form"]'), { wide: true });
        const response = await created;
        if (!response.ok()) throw new Error('Could not create the recording key');
        key = (await response.json()).data.key;
        await r.look(r.page.locator('input[readonly]').first());
      },
    },
    {
      say: {
        pl: 'Wieczorem na telefonie czeka jedna wiadomość: sto siedemdziesiąt sześć złotych i cztery zamówienia. Zosia wie, jak poszło, i nie otwiera sklepu.',
        en: 'In the evening one message waits on her phone: sixty-six dollars and four orders. Sophie knows how the day went without opening the store.',
      },
      shot: { name: 'telefon', alt: { pl: 'Telefon z raportem: przychód 176,00 zł, cztery zamówienia i dwa produkty', en: 'A phone with the report: $66.00 in revenue, four orders and two products' } },
      async run(r, { data }) {
        // The template's own code writes the message from what the shop answers to the new key.
        const template = JSON.parse(readFileSync(new URL(`../../n8n/sellf-daily-sales-report${data.template}.json`, import.meta.url), 'utf8'));
        const node = (name) => template.nodes.find((item) => item.name === name).parameters;
        const code = node('Format Report').jsCode;
        // The address the template asks, without its shop.
        const read = async (name) => {
          const path = node(name).url.slice(node(name).url.indexOf('/api/v1/'));
          const response = await r.page.request.get(path, { headers: { Authorization: `Bearer ${key}` } });
          if (!response.ok()) throw new Error(`${path}: HTTP ${response.status()}`);
          return response.json();
        };
        const answers = { 'Get Dashboard Stats': await read('Get Dashboard Stats'), 'Get Top Products': await read('Get Top Products') };
        const [{ json }] = new Function('$', code)((name) => ({ first: () => ({ json: answers[name] }) }));
        const text = json.message.replace(/<[^>]*>/g, '').replace(/\u00a0/g, ' ');
        if (!text.includes(data.total) || !/(Osoby z dostępem|Users with access): 4\b/.test(text)) throw new Error(`Unexpected report:\n${json.message}`);
        await r.page.goto('about:blank');
        await r.page.setContent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:#e5e7eb;font-family:system-ui">
          <main style="width:330px;padding:14px 12px 18px;border:8px solid #111827;border-radius:38px;background:#f8fafc">
            <div style="text-align:center;font:600 13px system-ui;color:#111827;margin-bottom:10px">${data.clock}</div>
            <div style="white-space:pre-wrap;background:#fff;border-radius:14px;padding:12px 14px;box-shadow:0 1px 4px #0002;font-size:14px;line-height:1.45;color:#111827">${json.message}</div>
          </main></body>`);
        await r.look(r.page.locator('main'));
        await r.shot(this.shot.name, [r.page.locator('main')], 4, 390);
      },
    },
  ],
};
