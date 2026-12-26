import { readFileSync } from 'node:fs';
import { download, guestPage, nameShop } from './alternatywa-dla-woocommerce.mjs';

const slug = 'watercolor-eu';

export default {
  data: {
    pl: { shop: 'Pracownia Leny', name: 'Kurs akwareli', currency: 'PLN', price: 120, file: 'akwarela.pdf' },
    en: { shop: 'Nora’s Studio', name: 'Watercolor course', currency: 'USD', price: 32, file: 'watercolor.pdf' },
  },

  async seed(db, { shop, name, currency, price, file }) {
    await nameShop(db, shop, currency);
    // The recorder creates this owner before seed. Avoid requesting live exchange rates.
    const { data: owner, error } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (error || !owner) throw error ?? new Error('Missing shop owner');
    const saved = await db.auth.admin.updateUserById(owner, {
      user_metadata: { preferences: { displayCurrency: null, currencyViewMode: 'grouped' } },
    });
    if (saved.error) throw saved.error;
    // Confirmed the way the panel does it, so the dashboard opens without the notice about mail templates.
    const templates = readFileSync(new URL('../../admin-panel/src/lib/auth/auth-email-templates.ts', import.meta.url), 'utf8');
    const confirmed = await db.rpc('confirm_auth_email_templates', {
      p_version: templates.match(/AUTH_EMAIL_TEMPLATES_VERSION = '([^']+)'/)[1], p_performed_by: owner,
    });
    if (confirmed.error) throw confirmed.error;

    for (const euro of [false, true]) {
      const code = euro ? 'EUR' : currency;
      const { data: product, error } = await db.from('products').insert({
        name: euro ? name : name + ' (' + currency + ')', slug: euro ? slug : 'watercolor',
        price: euro ? 29 : price, currency: code, description: shop + ' · ' + file, is_active: true, ...download(file),
      }).select('id').single();
      if (error) throw error;
      const sales = Array.from({ length: euro ? 20 : 30 }, (_, i) => ({
        product_id: product.id, customer_email: (currency === 'PLN' ? 'klient' : 'buyer') + code + i + '@example.com',
        amount: (euro ? 29 : price) * 100, currency: code, status: 'completed', session_id: 'cs_test_watercolor_' + code + i,
      }));
      const added = await db.from('payment_transactions').insert(sales);
      if (added.error) throw added.error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać ten sam kurs akwareli za sto dwadzieścia złotych w Polsce i za dwadzieścia dziewięć euro w Niemczech? Lena ma dwa produkty w jednym sklepie.',
        en: 'How can I sell the same watercolor course for thirty two dollars in the States and twenty nine euros in Germany? Nora has two products in one store.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name), exact: true });
        // The address preview carries the recording machine; swapped before it is painted.
        await r.page.addInitScript(() => new MutationObserver(() => {
          if (!document.body) return;
          const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let node; (node = walk.nextNode()); )
            if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/g, 'https://shop.example.com');
        }).observe(document, { subtree: true, childList: true, characterData: true }));
        await r.go('/' + locale + '/dashboard/products', edit);
        await r.look(r.page.getByRole('row').filter({ hasText: data.name + ' (' + data.currency + ')' }));
        await r.click(edit, { act: async () => { await edit.click(); await r.page.locator('#currency').waitFor(); }, wide: true });
        await r.page.addStyleTag({ content: '.sf-modal-overlay > div > div { zoom: .7; height: 128vh !important; max-height: none !important }' });
        // Replay the choice on the existing euro product without changing its sales history.
        await r.page.locator('#currency').selectOption(data.currency);
      },
    },
    {
      say: {
        pl: 'Przy drugim produkcie wybiera euro i wpisuje cenę. Do obu dodaje link do tego samego pliku.',
        en: 'On the second product she selects euros and enters the price. Both products link to the same file.',
      },
      shot: { name: 'krok-1-cena', alt: { pl: 'Cena 29 i wybrana waluta EUR w formularzu kursu', en: 'Course price set to 29 with EUR selected' } },
      async run(r) {
        const currency = r.page.locator('#currency');
        const price = r.page.locator('#price');
        await r.select(currency, 'EUR');
        await r.type(price, '29');
        await price.blur();
        await r.look(price);
        await r.shot(this.shot.name, [r.page.locator('label[for="price"]'), price, currency], 6, 440);
      },
    },
    {
      say: {
        pl: 'Do czytelników w Niemczech wysyła drugi link. Kiedy go otworzą, od razu widzą cenę w euro.',
        en: 'She sends the second checkout link to readers in Germany. When they open it, they see the price in euros.',
      },
      async run(r, { locale, data, signIn }) {
        await guestPage(r.page);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go('/' + locale + '/p/' + slug, title);
        await r.look(r.page.getByTestId('product-price-display').first());
        await signIn();
      },
    },
    {
      say: {
        pl: 'A ile kursów sprzedała? Na pulpicie wybiera Pogrupowane według waluty. Za trzydzieści kursów dostała trzy tysiące sześćset złotych, a za kolejne dwadzieścia, pięćset osiemdziesiąt euro.',
        en: 'How much did she sell? On the dashboard she chooses Grouped by Currency. Thirty sales brought in nine hundred and sixty dollars and twenty more brought in five hundred and eighty euros.',
      },
      shot: { name: 'krok-2-pulpit', alt: { pl: 'Przychód na pulpicie w złotówkach i euro', en: 'Dashboard revenue in dollars and euros' } },
      async run(r, { locale, m }) {
        const grouped = r.page.getByRole('button', { name: m('common.currency.grouped'), exact: true });
        await r.go('/' + locale + '/dashboard', grouped.first());
        await r.click(grouped.first());
        await r.click(grouped.nth(1));
        const card = r.page.getByText(m('admin.dashboard.stats.totalRevenue'), { exact: true }).first()
          .locator('xpath=ancestor::div[contains(@class,"sm:p-8")][1]');
        await card.getByText(/580.*\+/).first().waitFor();
        await r.look(card);
        await r.shot(this.shot.name, [card], 10, 390);
      },
    },
  ],
};
