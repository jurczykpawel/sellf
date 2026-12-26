import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

export async function seedShop(db, { shop, currency, slug, name, price, note, file }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ shop_name: shop, default_currency: currency });
    if (added.error) throw added.error;
  }
  const item = file
    ? { type: 'download_link', config: { download_url: 'https://example.com/lesson.pdf', file_name: 'lesson.pdf' } }
    : { type: 'markdown_text', config: { markdown: note } };
  const { error } = await db.from('products').insert({
    slug, name, currency, price, description: note, is_active: true,
    ...(currency === 'PLN' ? { vat_rate: 23 } : {}),
    content_delivery_type: 'content',
    content_config: { content_items: [{ id: 'lesson', title: name, order: 0, is_active: true, ...item }] },
  });
  if (error) throw error;
}

export async function prepareGuest(page, { shop, host }) {
  await page.context().clearCookies({ name: /^sb-/ });
  const agent = await page.evaluate(() => navigator.userAgent);
  await page.setExtraHTTPHeaders({ 'user-agent': agent.replace('HeadlessChrome', 'Chrome') });
  await page.addInitScript(({ shop, host }) => {
    const clean = () => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/ sandbox$/i.test(node.data.trim())) node.data = shop;
        if (/^(sandbox|test mode|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = "hidden";
      }
    };
    new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
    if (window.top !== window || !location.pathname.includes('/p/')) return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display:none!important } body { max-width:440px; margin:auto }');
    if (host) {
      sheet.insertRule('body { padding-top:34px!important }');
      sheet.insertRule(`html::after { content:${JSON.stringify(host + location.pathname)}; position:fixed; top:0; left:50%; transform:translateX(-50%); width:416px; padding:8px 12px; background:#fde68a; color:#1f2937; font:600 14px/18px monospace; z-index:2147483647 }`);
    }
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, { shop, host });
}

const link = (locale, data) => `/${locale}/p/${data.slug}`;

export default {
  data: {
    pl: { shop: 'Sklep Doroty', host: 'lekcjedoroty.pl', slug: 'lekcje', name: 'Scenariusze lekcji', note: 'Sklep Doroty. Zestaw lekcji w PDF.', currency: 'USD', price: 12, file: true, buyer: ['ewa@example.com', 'Ewa Nowak'] },
    en: { shop: 'Dora’s Store', host: 'doraslessons.com', slug: 'lessons', name: 'Lesson plans', note: 'Dora’s Store. Printable PDF lessons.', currency: 'USD', price: 12, file: true, buyer: ['lucy@example.com', 'Lucy Smith'] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Ile zostanie mi z każdej sprzedaży, jeśli przeniosę sklep z Payhip? Dorota sprzedaje scenariusze lekcji w PDF. Nauczycielka otwiera na telefonie stronę Doroty. Spójrz na adres u góry.',
        en: 'How much of each sale do I keep if I leave Payhip? Dora sells lesson plans as PDF files. A teacher opens Dora’s store on her phone. Look at the address at the top.',
      },
      shot: { name: 'shop', alt: { pl: 'Scenariusze lekcji za 12 $ w sklepie Doroty na telefonie', en: 'Lesson plans for $12 in Dora’s shop on a phone' } },
      async run(r, { data, locale }) {
        await prepareGuest(r.page, data);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(link(locale, data), title);
        await email.waitFor();
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.look(title);
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Wybiera zestaw za dwanaście dolarów, wpisuje adres mailowy i płaci kartą. Na ten adres dostaje wiadomość z linkiem.',
        en: 'She picks the twelve dollar pack, enters her email and pays by card. The link goes straight to her inbox.',
      },
      async run(r, { locale, data, m }) {
        await r.look(r.page.getByPlaceholder('you@example.com').first());
        const sent = await buy(r.page, link(locale, data), m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Dorota otwiera Płatności. Obok adresu nauczycielki widzi pełne dwanaście dolarów. Sellf nie pobiera prowizji. Dorota płaci jeszcze za obsługę karty i serwer. Sama też rozlicza VAT. Przy stu pięćdziesięciu takich zamówieniach zostaje jej o pięćdziesiąt dziewięć dolarów więcej niż w Payhip Plus, przed kosztami księgowości.',
        en: 'Dora opens Payments. Next to the teacher’s email she sees all twelve dollars. Sellf takes no cut. Dora still pays for card processing and hosting and handles VAT herself. At a hundred and fifty sales she keeps fifty nine dollars more than on Payhip Plus before bookkeeping.',
      },
      shot: { name: 'payment', alt: { pl: 'Wiersz w Płatnościach z kwotą zakupu 12 $', en: 'One row in Payments showing the $12 purchase' } },
      async run(r, { locale, data, signIn }) {
        await signIn();
        const row = await showPayment(r, locale, data.buyer[0]);
        const buyer = row.locator('td').filter({ hasText: data.buyer[0] });
        const amount = buyer.locator('xpath=following-sibling::td[1]');
        await r.look(buyer);
        await r.look(amount);
        await r.look(row);
        await r.shot(this.shot.name, [buyer, amount], 6);
      },
    },
  ],
};
