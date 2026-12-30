/** Film and pictures of the post: a products-read key with an end date, the developer's page that uses it, and the revoke. */
import { createServer } from 'node:http';
import { nameShop } from './alternatywa-dla-kajabi.mjs';

const port = 3957;
const shopUrl = 'http://localhost:3955';
const material = 'https://files.example.com/lessons';
const day = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
let server;
let key;
let page;

export default {
  data: {
    pl: {
      lang: 'pl', shop: 'Sklep Magdy', label: 'Kuba, lista kursów', currency: 'PLN', heading: 'Kursy Magdy', maker: 'Strona Kuby',
      products: [['chleb-na-zakwasie', 'Kurs chleba na zakwasie', 129], ['chleb-zytni', 'Kurs chleba żytniego', 99], ['bulki-pszenne', 'Kurs bułek pszennych', 79]],
    },
    en: {
      lang: 'en', shop: 'Megan’s Shop', label: 'Jake, course list', currency: 'USD', heading: 'Megan’s courses', maker: 'Jake’s page',
      products: [['sourdough-bread', 'Sourdough bread course', 39], ['rye-bread', 'Rye bread course', 29], ['crusty-rolls', 'Crusty rolls course', 19]],
    },
  },

  async seed(db, data) {
    await nameShop(db, data.shop);
    await db.from('products').insert(data.products.map(([slug, name, price]) => ({ slug, name, price, currency: data.currency, description: `${data.shop}. ${name}.`, is_active: true,
      content_delivery_type: 'content', content_config: { content_items: [{ id: 'lesson', type: 'download_link', title: name, is_active: true, config: { download_url: `${material}/${slug}` } }] },
    }))).throwOnError();
    page = data;
    serve();
  },

  close: () => server?.close(),

  steps: [
    {
      say: {
        pl: 'Jak dać programiście dostęp do sklepu bez hasła do panelu? Magda sprzedaje kursy pieczenia chleba, a Kuba ma pokazać je na swojej stronie.',
        en: 'How do you give a developer access to your store without your panel password? Megan sells bread baking courses, and Jake is going to show them on his page.',
      },
      async run(r, { locale, data }) {
        const course = r.page.getByText(data.products[0][1]).first();
        await r.go(`/${locale}/dashboard/products`, course);
        await r.look(r.page.locator('tbody'));
      },
    },
    {
      say: {
        pl: 'Magda otwiera Klucze API i klika Utwórz klucz API. Wpisuje nazwę, odznacza Pełny dostęp i zaznacza tylko Produkty (odczyt).',
        en: 'Megan opens API Keys and clicks Create API Key. She types a name, unticks Full Access and ticks only Products (Read).',
      },
      shot: { name: 'klucz', alt: { pl: 'Nowy klucz Kuba, lista kursów z jednym uprawnieniem Produkty (odczyt)', en: 'A new Jake, course list key with the single Products (Read) permission' } },
      async run(r, { locale, data, m }) {
        const create = r.page.getByRole('button', { name: m('admin.apiKeys.createKey'), exact: true }).first();
        await r.go(`/${locale}/dashboard/api-keys`, create);
        await r.page.addStyleTag({ content: 'input[readonly] { filter: blur(9px) !important }' });
        await r.click(create, { wide: true });
        const name = r.page.getByPlaceholder(m('admin.apiKeys.keyNamePlaceholder'));
        await r.type(name, data.label);
        const scope = (key) => r.page.locator('#api-key-form label').filter({ has: r.page.getByText(m(`admin.apiKeys.scopes.${key}`), { exact: true }) });
        for (const item of [scope('fullAccess'), scope('productsRead')]) await r.click(item, { act: () => item.locator('input').click() });
        await toTop(scope('productsRead'));
        await r.shot(this.shot.name, [name.locator('..'), scope('productsRead')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Klika Pokaż opcje zaawansowane i ustawia Data wygaśnięcia: dwa tygodnie od dziś.',
        en: 'She clicks Show Advanced Options and sets the Expiration Date two weeks from today.',
      },
      shot: { name: 'data', alt: { pl: 'Ustawiona data wygaśnięcia klucza w opcjach zaawansowanych', en: 'The expiration date of the key set under the advanced options' } },
      async run(r, { m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.apiKeys.showAdvanced'), exact: true }));
        const expiry = r.page.locator('input[type="datetime-local"]');
        await r.click(expiry, { act: () => expiry.fill(`${day}T18:00`) });
        await r.shot(this.shot.name, [expiry.locator('..')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Tworzy klucz i od razu go kopiuje, bo zobaczy go tylko raz. Przekazuje go Kubie przez menedżer haseł.',
        en: 'She creates the key and copies it right away, since it shows only once. She sends it to Jake through a password manager.',
      },
      async run(r, { m }) {
        const created = r.page.waitForResponse((res) => res.url().endsWith('/api/v1/api-keys') && res.request().method() === 'POST');
        await r.click(r.page.locator('button[form="api-key-form"]'), { wide: true });
        const response = await created;
        if (!response.ok()) throw new Error('Could not create the recording key');
        key = (await response.json()).data.key;
        // What this one permission shows, on the list and on a single product.
        // Plain fetch: the browser of the film is signed in as the owner, and its session would answer for the key.
        const read = async (path) => (await withKey(path)).text();
        const all = await read('/api/v1/products');
        const one = await read(`/api/v1/products/${JSON.parse(all).data[0].id}`);
        console.log(`products:read shows material links: list ${all.includes(material)}, single ${one.includes(material)}`);
        if (!all.includes(material) || !one.includes(material)) throw new Error('The post says a products key shows material links');
        await r.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await r.click(r.page.getByTitle(m('admin.apiKeys.copy'), { exact: true }));
        await r.click(r.page.getByRole('button', { name: m('admin.apiKeys.done'), exact: true }), { wide: true });
      },
    },
    {
      say: {
        pl: 'Kuba wkleja klucz na serwerze swojej strony. Strona pyta sklep i pokazuje kursy Magdy z cenami.',
        en: 'Jake puts the key on the server of his page. The page asks the store and shows Megan’s courses with prices.',
      },
      shot: { name: 'strona', alt: { pl: 'Strona Kuby z listą kursów Magdy i cenami', en: 'Jake’s page listing Megan’s courses with prices' } },
      async run(r, { data }) {
        await r.page.goto(`http://localhost:${port}/`);
        const list = r.page.locator('main');
        await list.getByText(data.products[0][1]).waitFor({ timeout: 120_000 });
        await r.look(list);
        await r.shot(this.shot.name, [list], 4, 390);
      },
    },
    {
      say: {
        pl: 'Praca skończona. Magda klika Unieważnij klucz i klucz ma status Unieważniony. Hasło do panelu przez cały czas zostało u niej.',
        en: 'The work is done. Megan clicks Revoke Key, and the key now shows Revoked. Her panel password stayed with her all along.',
      },
      shot: { name: 'uniewazniony', alt: { pl: 'Klucz Kuba, lista kursów ze statusem Unieważniony', en: 'The Jake, course list key with the Revoked status' } },
      async run(r, { locale, data, m }) {
        const row = r.page.locator('tbody tr').filter({ hasText: data.label });
        await r.go(`/${locale}/dashboard/api-keys`, row);
        await r.click(row.getByTitle(m('admin.apiKeys.revokeNow'), { exact: true }), { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.apiKeys.revokeKey'), exact: true }), { wide: true });
        const status = row.getByText(m('admin.apiKeys.statusRevoked'), { exact: true });
        await r.look(status);
        const refused = await withKey('/api/v1/products');
        if (refused.status !== 401) throw new Error(`A revoked key still answers HTTP ${refused.status}`);
        // Without the key and permission columns the name and the status stay readable on a phone.
        await r.page.addStyleTag({ content: 'table tr > :nth-child(2), table tr > :nth-child(3) { display: none }' });
        await r.shot(this.shot.name, [row.locator('td').first(), status], 14, 800);
      },
    },
  ],
};

const withKey = (path) => fetch(`${shopUrl}${path}`, { headers: { Authorization: `Bearer ${key}` } });

/** A click leaves the dialog scrolled, with the field label under its sticky header. */
async function toTop(target) {
  await target.evaluate((el) => {
    for (let box = el.parentElement; box; box = box.parentElement) box.scrollTo({ top: 0, behavior: 'instant' });
  });
}

/** The developer's page: its server asks the shop with the key, the browser never sees it. */
function serve() {
  if (server) return;
  server = createServer(async (_, response) => {
    const answer = await withKey('/api/v1/products?status=active&sort_by=price&sort_order=desc');
    const { data = [] } = await answer.json();
    const money = new Intl.NumberFormat(page.lang === 'pl' ? 'pl-PL' : 'en-US', { style: 'currency', currency: page.currency, maximumFractionDigits: 0 });
    const rows = data.map((p) => `<li><span>${p.name}</span><b>${money.format(p.price)}</b></li>`).join('');
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="${page.lang}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${page.maker}</title>
<style>body{margin:0;background:#f7efe4;color:#3b2a1a;font:18px/1.5 Georgia,serif}main{max-width:560px;margin:auto;padding:16px}h1{font-size:28px}ul{list-style:none;padding:0}li{display:flex;justify-content:space-between;gap:16px;background:#fff;border-radius:12px;padding:14px 18px;margin:10px 0}</style></head>
<body><main><h1>${page.heading}</h1><ul>${rows}</ul></main></body></html>`);
  }).listen(port);
}
