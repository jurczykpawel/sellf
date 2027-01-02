import { asPhone } from './test-zakupu-przed-startem.mjs';
import access from './klient-zaplacil-i-nie-ma-dostepu.mjs';

export async function seedFiles(db, { shop, currency, name, slug, price, files }) {
  const config = { shop_name: shop, default_currency: currency };
  const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id').throwOnError();
  if (!named.data.length) await db.from('shop_config').insert(config).throwOnError();
  const items = files.map((title, order) => ({
    id: 'pdf' + order, type: 'download_link', title, order, is_active: true,
    config: { download_url: 'https://drive.google.com/file/d/' + slug + order + '/view', file_name: title + '.pdf' },
  }));
  const { data } = await db.from('products').insert({
    name, slug, currency, price, is_active: true, description: shop + ' · PDF',
    ...(currency === 'PLN' && { vat_rate: 23 }),
    content_delivery_type: 'content', content_config: { content_items: items },
  }).select('id').single().throwOnError();
  return data.id;
}

export async function startPhone(r, shop) {
  const restore = await asPhone(r);
  await r.page.context().clearCookies({ name: /^sb-/ });
  await r.page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display:none !important }');
    document.adoptedStyleSheets = [sheet];
    new MutationObserver(() => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()); ) {
        if (/ sandbox$/i.test(node.data.trim())) node.data = name;
        if (/^(test mode|sandbox|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) {
          node.parentElement.style.visibility = 'hidden';
        }
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
  return restore;
}

// Keep the checkout that the viewer opened. The mailbox steps use Anna’s address.
export async function payOnPhone(r, { locale, m }) {
  await r.type(r.page.getByPlaceholder('you@example.com').first(), 'anna@example.com');
  await r.page.getByPlaceholder(m('checkout.fullNamePlaceholder')).fill(locale === 'pl' ? 'Anna Nowak' : 'Anna Smith');
  const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
  const number = card.locator('input[name="number"]');
  await number.waitFor({ timeout: 120_000 });
  await r.type(number, '4242424242424242');
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  await r.look(number);
  const pay = r.page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) });
  const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
  await r.click(pay, { wide: true, act: async () => {
    await pay.click();
    await sent.waitFor({ timeout: 120_000 });
  } });
}

let desktop;
const fileRows = (r, data) => data.files.map(name => r.page.getByText(name, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
export default {
  data: {
    pl: { shop: 'Tola szyje', name: 'Spódnica z koła', slug: 'spodnica', price: 39, currency: 'PLN', files: ['Spódnica A4', 'Spódnica A0', 'Instrukcja szycia'] },
    en: { shop: 'Tilly sews', name: 'Circle skirt', slug: 'skirt', price: 10, currency: 'USD', files: ['Circle skirt A4', 'Circle skirt A0', 'Sewing guide'] },
  },
  seed: seedFiles,
  steps: [
    {
      say: {
        pl: 'Czy muszę wysłać wykrój jeszcze raz, jeśli klientka kupiła go na telefonie, a drukuje z komputera? Anna wybiera u Toli spódnicę z koła za trzydzieści dziewięć złotych.',
        en: 'Do I need to send the pattern again if someone buys on a phone and prints from a computer? Anna picks a ten dollar circle skirt pattern from Tilly’s shop.',
      },
      async run(r, { locale, data }) {
        desktop = await startPhone(r, data.shop);
        await r.go('/' + locale + '/p/' + data.slug, r.page.getByRole('heading', { name: data.name }).first());
        await r.look(r.page.getByTestId('product-price-display').first());
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
    {
      say: {
        pl: 'Podaje adres mailowy i płaci. Tutaj używam karty testowej.',
        en: 'She enters her email address and pays. I’m using a test card here.',
      },
      run: payOnPhone,
    },
    {
      say: {
        pl: 'Wieczorem otwiera sklep na komputerze. Wpisuje ten sam adres, który podała przy zakupie.',
        en: 'That evening she opens the shop on her computer and enters the same email address.',
      },
      async run(r, context) {
        await desktop();
        await access.steps[1].run(r, context);
      },
    },
    {
      say: {
        pl: 'W poczcie otwiera wiadomość ze sklepu i klika przycisk logowania.',
        en: 'She opens the email from the shop and clicks the sign-in button.',
      },
      run: access.steps[2].run,
    },
    {
      say: {
        pl: 'W zakładce Moje produkty czeka już spódnica. Anna ma w domu drukarkę, więc wybiera A cztery. Obok ma też arkusz do punktu ksero i instrukcję szycia.',
        en: 'There’s the skirt under My Products. Anna picks A four for her home printer. The copy shop sheet and sewing guide are here too.',
      },
      shot: { name: 'lista', alt: { pl: 'Spódnica z koła w zakładce Moje produkty', en: 'Circle skirt in Anna’s My Products list' } },
      async run(r, { locale, data, m }) {
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go('/' + locale + '/my-products', title);
        const card = title.locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [card], 10, 440);
        const open = card.locator('a').first();
        await r.click(open, { wide: true, act: async () => {
          await open.click();
          await r.page.getByRole('link', { name: m('digitalContent.download'), exact: true }).nth(2).waitFor({ timeout: 120_000 });
        } });
        for (const row of fileRows(r, data)) await r.look(row);
      },
    },
    {
      say: {
        pl: 'Kliknie Pobierz i wydrukuje pierwszą stronę, żeby zmierzyć kwadrat.',
        en: 'She can download it and check the square on page one.',
      },
      shot: { name: 'pliki', alt: { pl: 'Wykrój A4, arkusz A0 i instrukcja szycia z osobnymi przyciskami Pobierz', en: 'Separate Download buttons for the A4 pattern, A0 sheet and sewing guide' } },
      async run(r, { data, m }) {
        const rows = fileRows(r, data);
        await r.look(rows[0].getByRole('link', { name: m('digitalContent.download'), exact: true }));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, rows, 12, 800);
      },
    },
  ],
};
