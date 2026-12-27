import { phone } from './test-zakupu-przed-startem.mjs';
import { showPayment } from './skad-przychodza-kupujacy.mjs';
import { confirmBuyer, download, openShop, pay, shopDefaults, top } from './sprzedaz-zdjec.mjs';

export default {
  data: {
    pl: { shop: 'Grafiki Zuzy', slug: 'jesienny-las', name: 'Jesienny las', currency: 'PLN', price: 90, single: 40,
      buyer: ['ola@example.com', 'Ola Nowak'], packs: ['Leśne zwierzęta', 'Liście', 'Grzyby'] },
    en: { shop: 'Zoe’s Illustrations', slug: 'autumn-forest', name: 'Autumn forest', currency: 'USD', price: 27, single: 12,
      buyer: ['olive@example.com', 'Olive Smith'], packs: ['Forest animals', 'Leaves', 'Mushrooms'] },
  },
  async seed(db, data) {
    const { name, price, slug, packs, single, shop } = data;
    const base = await shopDefaults(db, data);
    const parts = await db.from('products').insert(packs.map((title, i) => ({
      ...base, name: title, slug: slug + '-' + i, price: single, icon: ['🦊', '🍂', '🍄'][i], description: shop,
      content_delivery_type: 'content', content_config: { content_items: [download(title, slug + '-' + i + '.zip', i)] },
    }))).select('id,slug');
    if (parts.error) throw parts.error;
    const bundle = await db.from('products').insert({ ...base, name, price, slug, description: shop, icon: '🌲', is_bundle: true }).select('id').single();
    if (bundle.error) throw bundle.error;
    const items = parts.data.sort((a, b) => a.slug.localeCompare(b.slug)).map((part, i) => ({
      bundle_product_id: bundle.data.id, component_product_id: part.id, display_order: i,
    }));
    const linked = await db.from('bundle_items').insert(items);
    if (linked.error) throw linked.error;
  },
  steps: [
    {
      say: {
        pl: 'Gdzie sprawdzę, kto kupił moje grafiki? Ola robi zaproszenia. Na telefonie otwiera sklep Zuzy i wybiera Jesienny las. W środku ma leśne zwierzęta, liście i grzyby.',
        en: 'Where can I see who bought my illustrations? Olive makes invitations. She opens Zoe’s shop on her phone and picks Autumn forest. It includes forest animals, leaves and mushrooms.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Jesienny las z trzema paczkami grafik i oszczędnością 30 zł', en: 'Autumn forest with three illustration packs and a $9 saving' } },
      async run(r, ctx) {
        await hideEmptyFrame(r.page);
        const title = await openShop(r, ctx);
        const contents = r.page.getByTestId('bundle-contents-preview');
        await r.look(title);
        await r.look(r.page.getByTestId('bundle-savings'));
        await top(r);
        await r.shot(this.shot.name, [title, contents], 36, phone.width);
      },
    },
    {
      say: {
        pl: 'Osobno zapłaciłaby sto dwadzieścia złotych. W zestawie oszczędza trzydzieści. Wpisuje swój adres mailowy i płaci dziewięćdziesiąt złotych kartą.',
        en: 'Bought separately, the packs would cost thirty-six dollars. The bundle saves her nine. She enters her email address and pays twenty-seven dollars by card.',
      },
      async run(r, ctx) {
        await r.look(r.page.getByTestId('bundle-savings'));
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await pay(r, ctx);
      },
    },
    {
      say: {
        pl: 'Po potwierdzeniu adresu Ola otwiera Moje produkty. Ma tu wszystkie trzy paczki i może już pobrać lisa na zaproszenie.',
        en: 'After confirming her email, Olive opens My Products. All three packs are here, so she can download the animals for her invitations.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Leśne zwierzęta, Liście i Grzyby w Moich produktach Oli', en: 'Forest animals, Leaves and Mushrooms in Olive’s My Products' } },
      async run(r, { data, locale }) {
        await confirmBuyer(r, data.buyer[0]);
        const titles = data.packs.map(name => r.page.getByRole('heading', { name, exact: true }));
        await r.go('/' + locale + '/my-products', titles[0]);
        for (const title of titles) await r.look(title);
        await top(r);
        await r.shot(this.shot.name, titles.map(title => title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]')), 8, phone.width);
      },
    },
    {
      say: {
        pl: 'A co widzi Zuza? Na komputerze otwiera Płatności. Tuż obok kwoty dziewięćdziesięciu złotych ma adres mailowy Oli. Do wysyłki newslettera potrzebuje jeszcze jej zgody.',
        en: 'What does Zoe see? She opens Payments on her computer. There’s Olive’s email next to the payment. Zoe still needs permission to send her newsletter.',
      },
      shot: { name: 'krok-3', alt: { pl: 'Wpłata 90 zł i adres ola@example.com w Płatnościach', en: 'A $27 payment and olive@example.com in Payments' } },
      async run(r, { data, locale, signIn }) {
        await data.desktop();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.buyer[0]);
        const email = row.locator('td').filter({ hasText: data.buyer[0] });
        const amount = email.locator('xpath=following-sibling::td[1]');
        await r.look(amount);
        await r.shot(this.shot.name, [email, amount], 12, 1200);
      },
    },
  ],
};

async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
