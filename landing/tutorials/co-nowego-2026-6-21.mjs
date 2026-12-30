/** Film and pictures of the post: a default VAT rate typed once in the shop settings and already filled in on a new product. */
import { maskStripeAccount } from './blik-i-przelewy24-w-sklepie.mjs';

export default {
  data: {
    pl: { currency: 'PLN', shop: 'Sklep Zosi', rate: '23', old: 'Wzór na czapkę', name: 'Wzór na szalik', price: '29' },
    en: { currency: 'USD', shop: 'Sophie’s Shop', rate: '20', old: 'Hat crochet pattern', name: 'Scarf crochet pattern', price: '8' },
  },

  async seed(db, { currency, shop, old, price }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const { error } = await db.from('products').insert({ slug: currency === 'PLN' ? 'wzor-na-czapke' : 'hat-pattern', name: old, price: Number(price), currency, is_active: true, description: old });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak nie wpisywać stawki VAT przy każdym nowym produkcie? Zosia sprzedaje wzory na szydełko. W Ustawieniach otwiera Płatności i w polu Domyślna stawka VAT wpisuje dwadzieścia trzy procent.',
        en: 'How do you stop typing the VAT rate on every new product? Sophie sells crochet patterns. In Settings she opens Payments and in Default VAT Rate she types twenty percent.',
      },
      shot: { name: 'krok-1-stawka', alt: { pl: 'Ustawienia płatności z polem Domyślna stawka VAT ustawionym na 23', en: 'Payment settings with the Default VAT Rate field set to 20' } },
      async run(r, { locale, data, m }) {
        await maskStripeAccount(r.page, data.shop);
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const rate = r.page.locator('#default-vat-rate');
        // The test Stripe account has Stripe Tax on, which adds a warning a new shop does not show.
        // A style rule survives the re-render the narrow picture window causes.
        await r.page.addStyleTag({ content: 'div.bg-amber-50:has(> svg + p) { display: none !important }' });
        await r.look(rate);
        await rate.fill('');
        await r.type(rate, data.rate);
        await rate.blur();
        await r.page.waitForTimeout(3000);
        await r.shot(this.shot.name, [rate.locator('xpath=ancestor::div[label][1]')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Potem w Produktach klika Dodaj produkt. Wpisuje nazwę nowego wzoru i cenę, dwadzieścia dziewięć złotych.',
        en: 'Then in Products she clicks Add Product and types the name of a new pattern and its price, eight dollars.',
      },
      async run(r, { locale, data, m }) {
        const create = r.page.getByRole('button', { name: m('admin.products.add') }).first();
        // The new product's address preview carries the recording machine; swapped before it is painted.
        await r.page.addInitScript(() => new MutationObserver(() => {
          const dialog = document.querySelector('[role="dialog"]');
          if (!dialog) return;
          const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); )
            if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go(`/${locale}/dashboard/products`, create);
        await r.click(create, { wide: true });
        const group = r.page.getByRole('dialog').getByRole('group', { name: m('admin.products.form.scenario.title') });
        await r.click(group.getByRole('button', { name: new RegExp(`^${m('admin.products.form.scenario.options.download.name')}`) }), { wide: true });
        await r.type(r.page.locator('#name'), data.name);
        await r.type(r.page.locator('#price'), data.price);
      },
    },
    {
      say: {
        pl: 'Stawka dwadzieścia trzy procent już tam jest. Zosia nie wpisuje jej drugi raz. Przy kolejnych wzorach będzie tak samo.',
        en: 'The twenty percent rate is already there. Sophie does not type it again, and the next patterns get it too.',
      },
      shot: { name: 'krok-2-produkt', alt: { pl: 'Formularz nowego produktu ze stawką VAT 23 procent', en: 'New product form with a 20 percent VAT rate' } },
      async run(r, { data, m }) {
        const rate = r.page.locator('#vat_rate');
        await r.look(rate);
        if ((await rate.inputValue()) !== data.rate) throw new Error(`VAT rate on the new product: ${await rate.inputValue()}`);
        const price = r.page.locator('#price');
        await r.shot(this.shot.name, [price, rate, r.page.getByText(m('admin.products.form.vatIncluded'), { exact: true })], 40, 440);
      },
    },
    {
      say: {
        pl: 'Starsze produkty zostają bez zmian, więc ich stawkę sprawdza i uzupełnia osobno. Znajdzie je na liście w Produktach.',
        en: 'Older products stay as they were, so she checks and fills in their rate herself. They are all listed under Products.',
      },
      async run(r, { locale, data }) {
        const old = r.page.getByText(data.old, { exact: true }).first();
        await r.go(`/${locale}/dashboard/products`, old);
        await r.look(old);
      },
    },
  ],
};
