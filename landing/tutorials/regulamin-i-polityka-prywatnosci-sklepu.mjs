/** Film and pictures of the terms post: in PL the shop generates the documents, in EN the seller links her own; then the consent box. */
import { createServer } from 'node:http';
import { editProduct, saveProduct, section } from './alternatywa-dla-kajabi.mjs';
import { prepareGuest } from './alternatywa-dla-payhip.mjs';

// The document generator refuses a shop on localhost, so the film's shop asks it through this relay as example.com.
const relay = createServer(async (request, response) => {
  const body = JSON.parse(Buffer.concat(await Array.fromAsync(request)));
  body.company.website = 'example.com';
  const answer = await fetch('https://legal.sellf.app/api/render', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  response.writeHead(answer.status).end(await answer.text());
}).listen(0, '127.0.0.1').unref();
// The panel the recording starts inherits this.
process.env.LEGAL_ENGINE_URL = `http://127.0.0.1:${await new Promise((done) => relay.on('listening', () => done(relay.address().port)))}`;

// The settings reload around the switch after saving, so the film comes back to it once it is on.
async function switchOn(r, toggle) {
  await r.click(toggle);
  await toggle.and(r.page.locator('[aria-checked="true"]')).waitFor();
  await r.look(toggle);
}

const link = (locale, data) => `/${locale}/p/${data.slug}`;
const settings = (locale, tab) => `/${locale}/dashboard/settings?tab=${tab}`;

export default {
  data: {
    pl: { shop: 'Pracownia Alicji', slug: 'ebook-o-ziolach', name: 'E-book o ziołach', currency: 'PLN', price: 39, buyer: 'ola@example.com', company: 'Alicja Przykład Studio', street: 'Przykładowa', city: 'Poznań', postal: '60-001', contact: 'kontakt@example.com' },
    en: { shop: 'Alice’s Studio', slug: 'herb-ebook', name: 'Herb e-book', currency: 'USD', price: 12, buyer: 'olivia@example.com', company: 'Alice Example Studio', street: 'Sample Street', city: 'Austin', postal: '73301', contact: 'contact@example.com' },
  },

  async seed(db, data) {
    const { shop, slug, name, currency, price, company, street, city, postal, contact } = data;
    const config = {
      shop_name: shop, default_currency: currency, country: currency === 'USD' ? 'US' : 'PL', contact_email: contact,
      legal_form: 'jdg', company_legal_name: company, company_street: street, company_building_no: '5', company_city: city, company_postal: postal,
    };
    const { data: rows } = await db.from('shop_config').update(config).not('id', 'is', null).select('id').throwOnError();
    if (!rows.length) await db.from('shop_config').insert(config).throwOnError();
    await db.from('products').insert({
      slug, name, currency, price, description: `${shop}. PDF.`, is_active: true, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'lesson', title: name, order: 0, is_active: true, type: 'download_link', config: { download_url: 'https://herbs.b-cdn.net/book.pdf', file_name: 'book.pdf' } }] },
    }).throwOnError();
  },

  steps: [
    {
      say: {
        pl: 'Alicja jutro zaczyna sprzedawać e-booka i nie ma regulaminu. Dane firmy ma już wpisane, więc klika Wygeneruj i opublikuj.',
        en: 'Alice starts selling her e-book tomorrow. Her lawyer wrote the terms, and they live on her own website. She pastes the links into Terms of Service URL and Privacy Policy URL and clicks Save Documents.',
      },
      shot: { name: 'dokumenty', alt: { pl: 'Ustawienia, sekcja Wygeneruj i opublikuj: przycisk Wygeneruj ponownie i adresy opublikowanych dokumentów', en: 'Legal Documents with the terms and privacy addresses filled in' } },
      async run(r, { locale, m }) {
        if (locale === 'pl') {
          const generate = r.page.getByRole('button', { name: m('settings.legal.generateButton'), exact: true });
          await r.go(settings(locale, 'legal'), generate);
          // The published addresses would show the recording's own host.
          await r.page.evaluate(() => new MutationObserver(() => {
            const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let node; (node = walk.nextNode()); ) if (node.data.includes(location.origin)) node.data = node.data.replaceAll(location.origin, 'https://shop.example.com');
          }).observe(document.body, { subtree: true, childList: true, characterData: true }));
          await r.click(generate, { wide: true, act: async () => {
            await generate.click();
            await r.page.getByText(m('settings.legal.generatedDocsTitle')).waitFor({ timeout: 60_000 });
          } });
          const panel = r.page.getByRole('heading', { name: m('settings.legal.generateSection') }).locator('..');
          await r.look(panel);
          // From the top the sticky bar does not cover the panel in the picture.
          await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await r.shot(this.shot.name, [panel]);
          return;
        }
        const terms = r.page.locator('#legal-terms-url');
        await r.go(settings(locale, 'legal'), terms);
        await r.type(terms, 'https://example.com/terms.pdf');
        await r.type(r.page.locator('#legal-privacy-url'), 'https://example.com/privacy.pdf');
        const save = r.page.getByRole('button', { name: m('settings.legal.saveButton') });
        await r.click(save, { act: async () => { await save.click(); await r.page.getByText(m('settings.legal.saveSuccess')).waitFor({ state: 'attached' }); } }); // the recorder hides toasts
        const panel = r.page.getByRole('heading', { name: m('settings.legal.title') }).locator('..');
        await r.shot(this.shot.name, [panel.locator('form > div').first(), panel.locator('form > div').nth(1)]);
      },
    },
    {
      say: {
        pl: 'Po chwili otwiera regulamin. To wzór z danymi jej firmy. Czyta go, zanim zaprosi klientów, bo to nie jest porada prawna.',
        en: 'She also asks buyers to agree to them, so in Settings, under Payments, she switches on Terms of Service Consent.',
      },
      async run(r, { locale, m }) {
        if (locale === 'pl') {
          const heading = r.page.getByRole('heading', { name: /Regulamin sklepu/ }).first();
          await r.go('/pl/terms', heading);
          await r.look(heading);
          await r.look(r.page.getByText('Alicja Przykład Studio').first());
          return;
        }
        const toggle = r.page.getByRole('switch', { name: m('settings.stripeTax.toggles.collectTerms') });
        await r.go(settings(locale, 'payments'), toggle);
        await switchOn(r, toggle);
      },
    },
    {
      say: {
        pl: 'W Ustawieniach, w zakładce Płatności, włącza Zgoda na regulamin. Przy e-booku zaznacza jeszcze Wymagaj zgody na natychmiastową dostawę i zapisuje.',
        en: 'On the e-book she ticks Require consent to immediate delivery and saves.',
      },
      async run(r, ctx) {
        const { locale, data, m } = ctx;
        if (locale === 'pl') {
          const toggle = r.page.getByRole('switch', { name: m('settings.stripeTax.toggles.collectTerms') });
          await r.go(settings(locale, 'payments'), toggle);
          await switchOn(r, toggle);
        }
        await editProduct(r, ctx);
        await section(r, m, 'cart');
        const box = r.page.getByRole('checkbox', { name: m('admin.products.form.deliveryConsent.label') });
        await r.click(box);
        await saveProduct(r, m);
      },
    },
    {
      say: {
        pl: 'Klient w kasie widzi link do regulaminu, a pod nim pole zgody na natychmiastową dostawę. Dopiero gdy zaznaczy oba, może zapłacić.',
        en: 'A buyer sees the link to her terms at checkout, and the consent box below it. The buyer can pay only after ticking both.',
      },
      shot: { name: 'kasa', alt: { pl: 'Kasa z zaznaczoną zgodą na regulamin i na natychmiastową dostawę', en: 'Checkout with both boxes ticked: the terms and immediate delivery' } },
      async run(r, { locale, data }) {
        await prepareGuest(r.page, data);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(link(locale, data), email);
        await r.type(email, data.buyer);
        const consent = r.page.getByTestId('delivery-consent').first();
        await consent.waitFor({ timeout: 120_000 });
        const terms = r.page.locator('a[href="/terms"]').last();
        await r.look(terms);
        await r.click(r.page.locator('label:has(a[href="/terms"]) input[type="checkbox"]').last());
        await r.click(consent.getByRole('checkbox'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), consent], 40, 440);
      },
    },
  ],
};
