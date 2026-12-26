const cover = 'https://garden.example.com/herbs.svg';
const editor = '[data-tour="offer-editor"]';
const slug = 'balkon';

export default {
  data: {
    pl: { name: 'Ogródek na balkonie', shop: 'Ogródek Igi', currency: 'PLN', price: 49,
      heading: 'Posadź zioła na balkonie', body: 'Masz słońce tylko rano? Wybierz jeden z trzech planów nasadzeń.',
      steps: 'Sprawdź nasłonecznienie\nKup sadzonki\nPosadź zioła', question: 'Ile miejsca potrzebuję?', answer: 'Wystarczy skrzynka o długości 60 cm.', end: 'Zabierz listę zakupów do sklepu' },
    en: { name: 'Balcony herbs', shop: 'Ivy’s garden', currency: 'USD', price: 12,
      heading: 'Grow herbs in one window box', body: 'Only get morning sun? Choose from three planting plans.',
      steps: 'Check the sunlight\nBuy your plants\nPlant your herbs', question: 'How much space do I need?', answer: 'One 24-inch window box will do.', end: 'Take your list to the nursery' },
  },
  async seed(db, { name, price, currency, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) await db.from('shop_config').insert({ shop_name: shop, default_currency: currency }).throwOnError();
    await db.from('products').insert({ name, price, currency, slug, image_url: cover, is_active: true, is_listed: true,
      description: name + ' · PDF', ...(currency === 'PLN' && { vat_rate: 23 }) }).throwOnError();
  },
  steps: [
    {
      say: {
        pl: 'Jak zrobić stronę sprzedażową bez programisty? Iga ma już w sklepie e-book o ogródku na balkonie. W szablonach sklepu otwiera oferty produktów i wybiera swój poradnik.',
        en: 'How can I make a sales page without a developer? Ivy already sells a balcony gardening guide. In Storefront templates she opens Product offers and picks her ebook.',
      },
      async run(r, { locale, data }) {
        const p = r.page;
        p.setDefaultTimeout(90000);
        await p.route(cover, route => route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#164839"/><text x="400" y="106" text-anchor="middle" fill="#fff5cb" font-family="Georgia" font-size="56">${data.name}</text><g transform="translate(400 330)"><path fill="#ef9766" d="M-210 0H210L180 110H-180Z"/>${[-120,0,120].map(x => `<g transform="translate(${x} 0)"><path stroke="#becc76" stroke-width="7" d="M0 0V-130"/><path fill="#becc76" d="M0-30Q-65-35-56-103Q0-100 0-30M0-80Q70-88 52-158Q0-150 0-80"/></g>`).join('')}</g></svg>` }));
        const offers = p.locator('a[href="?surface=offer"]');
        await r.go('/' + locale + '/dashboard/templates', offers);
        await r.click(offers);
        const search = p.locator('[data-tour="offer-product"] input');
        await r.arrive(search);
        await r.click(search);
        await r.click(p.getByRole('button', { name: new RegExp(data.name) }).first());
      },
    },
    {
      say: {
        pl: 'W nagłówku pisze, co zrobisz z jej pomocą. Potem dodaje krótki opis i trzy kroki. Odpowiada też na pytanie o miejsce na balkonie.',
        en: 'Her headline tells you what you can grow. She adds a short description and three steps, then answers a question about how much space you need.',
      },
      shot: { name: 'tekst', alt: { pl: 'Nagłówek, opis i kroki w edytorze oferty', en: 'Heading, body and steps in the offer editor' } },
      async run(r, { data, m }) {
        const p = r.page;
        const fields = p.locator(editor + ' fieldset');
        const heading = fields.locator('input').nth(1);
        await r.arrive(heading);
        await fields.locator('input').first().fill('E-book · PDF');
        await r.type(heading, data.heading);
        await fields.locator('textarea').first().fill(data.body);
        await fields.locator('textarea').last().fill(data.steps);
        await r.look(heading);
        await r.look(fields.locator('textarea').first());
        await r.shot(this.shot.name, [fields.locator('label').first(), fields.locator('label').last()], 12, 440);
        const sections = p.locator('[data-tour="offer-sections"] button');
        await r.click(sections.nth(1));
        await r.click(p.getByRole('button', { name: m('storefrontEditor.addQuestion'), exact: true }));
        await fields.locator('input').last().fill(data.question);
        await fields.locator('textarea').last().fill(data.answer);
        await r.look(fields.locator('input').last());
        await r.look(fields.locator('textarea').last());
        await sections.last().click();
        await fields.locator('input').first().fill(data.end);
      },
    },
    {
      say: {
        pl: 'Iga włącza stronę ofertową i zapisuje szkic. Teraz może sprawdzić podgląd. Dopiero gdy kliknie Opublikuj tę wersję, klienci zobaczą nową stronę.',
        en: 'Ivy enables the offer page and saves a draft. Now she can preview it. Customers see the new page once she clicks Publish this version.',
      },
      async run(r, { m }) {
        const p = r.page;
        await r.click(p.locator('[data-tour="offer-publication"] input'));
        await r.click(p.getByRole('button', { name: m('storefrontEditor.save'), exact: true }));
        const preview = p.locator('a[href*="template-preview"]');
        await r.look(preview);
        await r.click(p.locator('a[href*="/admin/templates/history?product="]'));
        const publish = p.getByRole('button', { name: /Opublikuj tę wersję|Publish this version/i }).first();
        await r.arrive(publish);
        await r.click(publish);
        await p.locator('strong').filter({ hasText: /Opublikowana teraz|Published now/ }).first().waitFor();
      },
    },
    {
      say: {
        pl: 'Tak wygląda oferta na telefonie. Cenę i przycisk Sellf dodaje sam. Klikasz i od razu przechodzisz do zakupu.',
        en: 'Here’s the offer on a phone. Sellf adds the price and the button that takes you straight to checkout.',
      },
      shot: { name: 'oferta', alt: { pl: 'Oferta e-booka z ceną i przyciskiem zakupu', en: 'Ebook offer with price and checkout button' } },
      async run(r, { locale }) {
        const p = r.page;
        await p.context().clearCookies({ name: /^sb-/ });
        const title = p.locator('h1').first();
        await r.go('/' + locale + '/offer/' + slug, title);
        const buy = p.locator('a[href*="/checkout/balkon"]').first();
        await r.look(buy);
        await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, buy, p.locator('figure img').first()], 16, 420);
        await showPhone(r, 'strona-sprzedazowa-bez-kodowania/' + locale + '/oferta');
      },
    },
  ],
};

// The recorder works in landscape. Frame the actual phone capture at the end of the scene.
export async function showPhone(r, file) {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../public/assets/blog/' + file + '.webp', import.meta.url)).toString('base64');
  await r.page.evaluate(async base64 => {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:#e6eceb';
    const img = document.createElement('img');
    img.src = 'data:image/webp;base64,' + base64;
    img.style.cssText = 'max-height:420px;max-width:420px;border:6px solid #14242b;border-radius:20px;box-shadow:0 6px 16px #14242b30';
    img.id = 'phone-capture';
    backdrop.append(img);
    document.body.append(backdrop);
    await img.decode();
  }, src);
  await r.look(r.page.locator('#phone-capture'));
}
