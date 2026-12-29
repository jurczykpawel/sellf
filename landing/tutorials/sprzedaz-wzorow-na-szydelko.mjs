/** Film and pictures of the post: a 100% code for testers, the free pattern on a phone, then the fixed version in My Products. */
import { startPhone } from './sprzedaz-wykrojow-krawieckich.mjs';

const version = (v) => `https://drive.google.com/uc?export=download&id=pattern${v}`;
/** A date at least a week ahead, so the code is valid on the day of the recording. */
const later = () => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

let desktop;
let tester;

export default {
  data: {
    pl: { shop: 'Iga na szydełku', slug: 'wzor-liska', name: 'Wzór: lisek', currency: 'PLN', price: 29, code: 'TESTERKI', email: 'basia@example.com' },
    en: { shop: 'Ivy’s Hook', slug: 'fox-pattern', name: 'Fox pattern', currency: 'USD', price: 8, code: 'TESTERS', email: 'beth@example.com' },
  },

  async seed(db, { shop, slug, name, currency, price }) {
    const config = { default_currency: currency, shop_name: shop };
    const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id').throwOnError();
    if (!named.data.length) await db.from('shop_config').insert(config).throwOnError();
    await db.from('products').insert({
      name, slug, price, currency, description: `${shop} · PDF`, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
      content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'pdf', type: 'download_link', title: `${name} 1.0`, order: 0, is_active: true, config: { download_url: version(10) } }] },
    }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Jak dać wzór testerkom przed sprzedażą? Iga chce sprzedawać wzór liska za dwadzieścia dziewięć złotych. Iga otwiera Kupony i klika Utwórz kupon.',
        en: 'How do testers get your pattern first? Ivy will sell her fox pattern for eight dollars. Ivy opens Coupons and clicks Create Coupon.',
      },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.coupons.create') }).first();
        await r.go(`/${locale}/dashboard/coupons`, create);
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Iga wpisuje kod na sto procent, Globalny limit użycia pięć i datę Ważny do. Zaznacza wzór liska i klika Zapisz kupon.',
        en: 'Ivy makes a hundred percent code, Global Usage Limit five, with a Valid Until date. She ticks the fox pattern and clicks Save Coupon.',
      },
      shot: { name: 'kupon', alt: { pl: 'Kupon z limitem 5 użyć, datą końca i zaznaczonym wzorem liska', en: 'Coupon with a limit of 5 uses, an end date and the fox pattern ticked' } },
      async run(r, { data, m }) {
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.type(r.page.locator('#coupon-code'), data.code);
        await r.type(r.page.locator('#coupon-value'), '100');
        await r.type(r.page.locator('#coupon-usage-limit'), '5');
        const until = r.page.locator('#coupon-valid-until');
        await r.click(until, { act: () => until.fill(later()) });
        const product = r.page.getByRole('checkbox', { name: new RegExp(data.name) });
        await r.click(product);
        await r.shot(this.shot.name, [r.page.locator('#coupon-usage-limit').locator('xpath=..'), until.locator('xpath=..'), product.locator('xpath=ancestor::div[1]')], 16, 440);
        const save = r.page.getByRole('button', { name: m('admin.coupons.form.save') });
        await r.click(save, { wide: true, act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); } });
      },
    },
    {
      say: {
        pl: 'Basia otwiera na telefonie link od Igi. Nie ma tu płatności. Basia wpisuje e-mail i klika Wyślij magiczny link.',
        en: 'Beth opens Ivy’s link on her phone. No payment here. Beth types her email and clicks Send magic link.',
      },
      async run(r, { locale, data, m }) {
        desktop = await startPhone(r, data.shop);
        await r.go(`/${locale}/p/${data.slug}?coupon=${data.code}`, r.page.getByRole('button', { name: m('checkout.sendMagicLink') }));
        const field = r.page.getByPlaceholder(m('checkout.emailAddress'), { exact: true });
        await r.type(field, data.email);
        const send = r.page.getByRole('button', { name: m('checkout.sendMagicLink') });
        // The stack of the film has its own mailbox; the helper reads the address when it is imported.
        process.env.MAILPIT_URL = 'http://127.0.0.1:45624';
        const { waitForEmail } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        await r.click(send, { wide: true, act: async () => { await send.click(); await waitForEmail(data.email, { timeout: 60_000 }); } });
      },
    },
    {
      say: {
        pl: 'Basia otwiera link ze skrzynki i ma wersję jeden zero, bez karty.',
        en: 'Beth opens the emailed link and gets version one point zero, without a card.',
      },
      async run(r, { locale, data, m }) {
        const { waitForEmail, extractMagicLink, openMagicLink } = await import('../../admin-panel/tests/helpers/mailpit.ts');
        const mail = await waitForEmail(data.email, { timeout: 60_000 });
        await openMagicLink(r.page, extractMagicLink(mail.HTML));
        await r.page.getByText(m('paymentStatus.openPurchase'), { exact: true }).waitFor({ timeout: 120_000 });
        await showPattern(r, { locale, data, m }, `${data.name} 1.0`);
        tester = await r.page.context().cookies();
      },
    },
    {
      say: {
        pl: 'Basia pisze, że w rzędzie czternastym brakuje oczka. Iga poprawia plik, wkleja nowy adres i klika Aktualizuj produkt.',
        en: 'Beth reports a missing stitch in row fourteen. Ivy fixes the file, pastes the new link and clicks Update Product.',
      },
      async run(r, { locale, data, m, signIn }) {
        await desktop();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
        const item = r.page.getByTestId('content-item');
        await r.type(item.getByPlaceholder(m('admin.products.form.title'), { exact: true }), `${data.name} 1.1`);
        const url = item.locator('#content_url_0');
        await r.type(url, version(11));
        await url.blur();
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { wide: true, act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); } });
      },
    },
    {
      say: {
        pl: 'Basia otwiera Moje produkty jeszcze raz i widzi wersję jeden jeden. Nie płaci drugi raz.',
        en: 'Beth opens My Products again and sees version one point one. She does not pay again.',
      },
      shot: { name: 'wzor', alt: { pl: 'Wzór liska w wersji 1.1 z przyciskiem Pobierz', en: 'Fox pattern version 1.1 with the Download button' } },
      async run(r, { locale, data, m }) {
        desktop = await startPhone(r, data.shop);
        await r.page.context().addCookies(tester);
        const card = await showPattern(r, { locale, data, m }, `${data.name} 1.1`);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [card], 12, 440);
        await desktop();
      },
    },
  ],
};

/** My Products, then the pattern with the given version in its title. */
async function showPattern(r, { locale, data, m }, title) {
  const product = r.page.getByRole('heading', { name: data.name, exact: true }).first();
  await r.go(`/${locale}/my-products`, product);
  const open = product.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]').locator('a').first();
  const row = r.page.getByText(title, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
  await r.click(open, { wide: true, act: async () => { await open.click(); await row.getByRole('link', { name: m('digitalContent.download'), exact: true }).waitFor({ timeout: 120_000 }); } });
  await r.look(row);
  return row;
}
