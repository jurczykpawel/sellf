/** Film and pictures of the post: the owner switches on foreign sales, then a buyer in Germany sees one product in euros. */
import { guestPage, nameShop, download } from './alternatywa-dla-woocommerce.mjs';
import { pion } from '../scripts/tutorial/pion.mjs';
import { maskStripeAccount } from './blik-i-przelewy24-w-sklepie.mjs';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';

export default {
  data: {
    pl: { shop: 'Pracownia Leny', slug: 'akwarela', name: 'Kurs akwareli', currency: 'PLN', price: 120, rates: { EUR: 0.22529, USD: 0.24072, GBP: 0.1965 }, file: 'akwarela.pdf', euro: /28,00\s€/ },
    en: { shop: 'Nora’s Studio', slug: 'watercolor', name: 'Watercolor course', currency: 'USD', price: 32, rates: { EUR: 0.9359, GBP: 0.8163 }, file: 'watercolor.pdf', euro: /€31\.00/ },
  },

  async seed(db, { shop, slug, name, currency, price, rates, file }) {
    await nameShop(db, shop, currency);
    const check = ({ error }) => { if (error) throw error; };
    check(await db.from('shop_config').update({ default_currency: currency, foreign_sales_mode: 'off', fx_margin_bps: 200, fx_rounding_enabled: true }).not('id', 'is', null));
    // Fixed rates keep the film repeatable. The euro, dollar and pound are enabled in every new shop.
    for (const [code, rate] of Object.entries(rates)) check(await db.from('sales_currencies').update({ rate_mode: 'fixed', fixed_rate: rate, fixed_rate_base: currency }).eq('currency', code));
    check(await db.from('products').insert({ name, slug, price, currency, description: shop + ' · ' + file, is_active: true, ...download(file) }));
  },

  steps: [
    {
      say: {
        pl: 'Lena sprzedaje kurs akwareli za sto dwadzieścia złotych. Chce, żeby czytelnicy z Niemiec widzieli cenę w euro. Otwiera Ustawienia, a w nich Płatności.',
        en: 'Nora sells a watercolor course for thirty two dollars. She wants readers in Germany to see the price in euros. She opens Settings and then Payments.',
      },
      async run(r, { locale, data, m }) {
        await maskStripeAccount(r.page, data.shop);
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const title = r.page.getByRole('heading', { name: m('foreignSales.title'), exact: true });
        await title.waitFor({ timeout: 60_000 });
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'W Sprzedaży za granicę wybiera Nasze przeliczanie. Euro jest już zaznaczone, więc klika Zapisz. Dalej ma jeden produkt i jeden link.',
        en: 'Under Foreign sales she picks Sellf conversion. The euro is already ticked, so she clicks Save. She still has one product and one link.',
      },
      shot: { name: 'krok-1-ustawienia', alt: { pl: 'Sprzedaż za granicę z wybranym przeliczaniem i zaznaczonym euro', en: 'Foreign sales with conversion selected and the euro ticked' } },
      async run(r, { locale, m }) {
        const section = r.page.getByRole('region', { name: m('foreignSales.title'), exact: true });
        const convert = section.locator('label').filter({ has: r.page.locator('input[value="convert"]') });
        const euro = section.getByRole('row').filter({ hasText: 'EUR' }).locator('label').first();
        await r.click(convert);
        await r.look(euro);
        const save = section.getByRole('button', { name: m('foreignSales.save'), exact: true });
        await r.click(save, { act: async () => { await save.click(); await section.getByText(m('foreignSales.saved')).waitFor(); }, wide: true });
        if (pion) return; // the pictures come from the wide recording only
        // A fresh narrow page after saving: resizing the open panel reloads it at a moment of its own.
        await r.page.setViewportSize({ width: 440, height: 2400 });
        await r.page.goto(`/${locale}/dashboard/settings?tab=payments`, { timeout: 180_000 });
        await section.locator('input[value="convert"]:checked').waitFor({ timeout: 60_000 });
        await r.shot(this.shot.name, [convert, euro], 6, 440);
      },
    },
    {
      say: {
        pl: 'Czytelniczka z Niemiec otwiera ten sam link na telefonie. Widzi dwadzieścia osiem euro i dokładnie tyle zapłaci.',
        en: 'A reader in Germany opens the same link on her phone. She sees thirty one euros, and that is exactly what she pays.',
      },
      shot: { name: 'krok-2-waluta', alt: { pl: 'Strona kursu na telefonie z ceną 28 € i listą Waluta', en: 'The course page on a phone with the price of €31 and the Currency list' } },
      async run(r, { locale, data, m }) {
        await asPhone(r);
        await guestPage(r.page);
        await r.page.route('**/api/public/products/*/currency', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-ipcountry': 'DE' } }));
        const price = r.page.getByTestId('product-price-display').filter({ hasText: data.euro }).first();
        await r.go(`/${locale}/p/${data.slug}`, price);
        await r.look(price);
        const hint = r.page.getByText(m('buyerCurrency.hint').split('{')[0]);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name, exact: true }).first(), hint], 24, phone.width);
      },
    },
    {
      say: {
        pl: 'Woli zapłacić w złotówkach? Zmienia walutę na liście obok ceny.',
        en: 'Would she rather pay in dollars? She changes the currency in the list next to the price.',
      },
      async run(r, { data, m }) {
        const list = r.page.getByLabel(m('buyerCurrency.label'));
        await r.select(list, data.currency);
        await r.look(r.page.getByTestId('product-price-display').filter({ hasNotText: '€' }).first());
      },
    },
  ],
};
