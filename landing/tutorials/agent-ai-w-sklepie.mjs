import { addItem, editProduct, nameShop, saveProduct, section } from './alternatywa-dla-kajabi.mjs';
import { pion } from '../scripts/tutorial/pion.mjs';

let key;

async function createDraft(page, key, { name, slug, description, price, currency }) {
  const body = { name, slug, description, price, currency, is_active: false, is_listed: false, content_delivery_type: 'content' };
  const response = await page.request.post('/api/mcp', {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_product', arguments: { body } } },
  });
  const rpc = await response.json();
  if (!response.ok() || !rpc.result || rpc.result.isError) throw new Error(`MCP create_product failed (HTTP ${response.status()})`);
}

async function checkProduct(db, slug, published) {
  const { data, error } = await db.from('products').select('is_active,is_listed').eq('slug', slug).single();
  if (error) throw error;
  if (data.is_active !== published || data.is_listed !== published) throw new Error('Unexpected product visibility');
}

export default {
  data: {
    pl: {
      shop: 'Kuchnia Kasi', label: 'Szkice Kasi', name: 'Zupy na zimę', slug: 'zupy-na-zime', price: 35, currency: 'PLN',
      description: '12 przepisów na zimowe zupy. Pobierz zeszyt w PDF.', file: 'Przepisy w PDF',
      note: 'Przygotuj szkic: Zupy na zimę, 35 zł, 12 przepisów w PDF. Dodaj produkt jako nieaktywny szkic, niewidoczny na liście w sklepie. Napisz dwa zdania opisu. Nie publikuj.',
    },
    en: {
      shop: 'Kate’s Kitchen', label: 'Kate’s drafts', name: 'Winter Soups', slug: 'winter-soups', price: 9, currency: 'USD',
      description: '12 winter soup recipes. Download the collection as a PDF.', file: 'Recipe PDF',
      note: 'Prepare a draft: Winter Soups, $9, 12 recipes in a PDF. Create an inactive product and keep it off the storefront list. Write two sentences of description. Don’t publish it.',
    },
  },
  async seed(db, data) {
    await nameShop(db, data.shop);
  },
  steps: [
    {
      say: {
        pl: 'Czy agent może dodać produkt do mojego sklepu, a ja tylko sprawdzę opis i cenę? Kasia otwiera w Sellfie klucze API i tworzy osobny klucz do szkiców.',
        en: 'Can an agent add a product to my shop so I can check the price and description before it goes on sale? Kate opens API Keys in Sellf and makes a separate key for drafts.',
      },
      async run(r, { data, locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.apiKeys.createKey'), exact: true }).first();
        await r.go(`/${locale}/dashboard/api-keys`, create);
        await r.page.addStyleTag({ content: 'input[readonly] { visibility: hidden !important }' });
        await r.click(create, { wide: true });
        await r.type(r.page.getByPlaceholder(m('admin.apiKeys.keyNamePlaceholder')), data.label);
      },
    },
    {
      say: {
        pl: 'Ma wersję Pro, więc wybiera tylko produkty. Taki klucz pozwala też publikować, dlatego Kasia zostawia w programie pytanie o zgodę.',
        en: 'With Pro she can choose Products Only. This key also allows publishing, so Kate keeps approval prompts on.',
      },
      shot: { name: 'key', alt: { pl: 'Klucz Szkice Kasi z wybranym zestawem Tylko produkty', en: 'Kate’s drafts key with Products Only selected' } },
      async run(r, { m }) {
        const preset = r.page.getByRole('button', { name: m('admin.apiKeys.presets.productsOnly'), exact: true });
        await r.click(preset);
        // The click leaves the dialog scrolled, with the field label under its sticky header.
        await preset.evaluate((el) => {
          for (let box = el.parentElement; box; box = box.parentElement) box.scrollTo({ top: 0, behavior: 'instant' });
        });
        await r.shot(this.shot.name, [r.page.getByPlaceholder(m('admin.apiKeys.keyNamePlaceholder')), preset.locator('..')], 34, 440);
        await r.look(r.page.locator('label').filter({ hasText: m('admin.apiKeys.scopes.productsWrite') }));
        const created = r.page.waitForResponse(res => res.url().endsWith('/api/v1/api-keys') && res.request().method() === 'POST');
        await r.click(r.page.locator('button[form="api-key-form"]'));
        const response = await created;
        if (!response.ok()) throw new Error('Could not create recording key');
        key = (await response.json()).data.key;
      },
    },
    {
      say: {
        pl: 'O co prosi? Przygotuj szkic. Zupy na zimę, trzydzieści pięć złotych, dwanaście przepisów w pliku PDF. Nie publikuj.',
        en: 'Here’s her request. Draft a product called Winter Soups. Nine dollars for twelve recipes in a PDF. Don’t publish it.',
      },
      async run(r, { data }) {
        await r.page.goto('about:blank');
        await r.page.setContent(`<body style="background:#ece9df;display:grid;place-items:center;margin:0"><main style="width:${pion ? 360 : 540}px;padding:38px;background:#fffbea;color:#36322d;font:25px/1.5 Georgia;box-shadow:0 6px 25px #47351418">${data.note}</main></body>`);
        await r.look(r.page.locator('main'));
        await createDraft(r.page, key, data);
        await checkProduct(r.db, data.slug, false);
      },
    },
    {
      say: {
        pl: 'Kasia widzi szkic na liście produktów. Otwiera go, sprawdza cenę i opis, dodaje plik z przepisami i sama włącza sprzedaż.',
        en: 'Kate opens the inactive product, checks the price and description, adds the recipe file and puts the book on sale herself.',
      },
      shot: { name: 'draft', alt: { pl: 'Nieaktywny produkt Zupy na zimę na liście produktów Kasi', en: 'Winter Soups marked inactive in Kate’s product list' } },
      async run(r, ctx) {
        const { data, locale, m } = ctx;
        const row = r.page.getByRole('row').filter({ has: r.page.getByText(data.name, { exact: true }) });
        await r.go(`/${locale}/dashboard/products`, row);
        await r.look(row.getByText(m('admin.products.inactive'), { exact: true }));
        await r.shot(this.shot.name, [row.getByText(data.name, { exact: true }), row.getByText(m('admin.products.inactive'), { exact: true })], 16, 800);
        await editProduct(r, ctx);
        await r.look(r.page.locator('#price'));
        await section(r, m, 'delivery');
        await addItem(r, m, data.file, 'https://drive.google.com/file/d/1aB2c3D4e5/view');
        await section(r, m, 'sales');
        await r.click(r.page.locator('#is_active'));
        await r.click(r.page.locator('#is_listed'));
        await saveProduct(r, m);
        await checkProduct(r.db, data.slug, true);
        // Vertical cut: the list comes back scrolled to the right, with the name cut off.
        if (pion) await r.page.locator('table').evaluate((table) => { for (let el = table; el; el = el.parentElement) el.scrollLeft = 0; });
        await r.look(row);
      },
    },
  ],
};
