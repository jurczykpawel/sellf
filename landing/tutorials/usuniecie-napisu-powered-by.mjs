/** Film and pictures of the post: a free shop shows the Sellf line, the owner enters a Pro licence and studio colours, and the line is gone. */
import { createSign, generateKeyPairSync } from 'node:crypto';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

// A licence is tied to a domain with a dot, and the recording runs on localhost: the panel gets such a name as its own address,
// and trusts a key made for this film (both overrides are read outside production only).
const host = 'studio-jogi.localhost';
const green = '#047857';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
process.env.SELLF_JWKS_FALLBACK = JSON.stringify({ keys: [{ kid: 'film', alg: 'ES256', pem: publicKey }] });
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import data:text/javascript,process.env.SITE_URL=%22http://${host}:3955%22`.trim();

function licence() {
  const claims = { v: 1, kid: 'film', product: 'sellf-pro', email: 'marta@example.com', order: 'film-order', tier: 'pro', iat: Math.floor(Date.now() / 1000), exp: null, domain: host };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${createSign('SHA256').update(payload).end().sign(privateKey).toString('base64url')}`;
}

export default {
  data: {
    pl: { slug: 'kurs-jogi-od-podstaw', price: 180, currency: 'PLN', vat: 23, name: 'Joga od podstaw', shop: 'Studio Krzyśka', note: 'Studio Krzyśka. Kurs jogi w nagraniach.' },
    en: { slug: 'yoga-basics', price: 45, currency: 'USD', name: 'Yoga basics', shop: 'Chris’s Studio', note: 'Chris’s Studio. A yoga course on video.' },
  },

  async seed(db, { slug, price, currency, vat, name, shop, note }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const content_config = { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: note }, order: 0, is_active: true }] };
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, content_delivery_type: 'content', content_config, ...(vat ? { vat_rate: vat } : {}) });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Krzysiek prowadzi studio jogi. Sprzedaje kurs za sto osiemdziesiąt złotych, a na dole strony widzi napis Ten koszyk działa na Sellf. Chce, żeby strona kursu pokazywała tylko jego studio.',
        en: 'Chris runs a yoga studio. He sells a course for forty five dollars, and at the bottom of the page he sees This checkout runs on Sellf. He wants the course page to show only his studio.',
      },
      shot: { name: 'krok-1-z-napisem', alt: { pl: 'Strona kursu z napisem Ten koszyk działa na Sellf na dole', en: 'Course page with This checkout runs on Sellf at the bottom' } },
      async run(r, { locale, data, m }) {
        // The buyer's view: the recording starts signed in as the owner.
        await r.page.context().clearCookies({ name: /^sb-/ });
        await dressPages(r.page);
        // The other language's licence stays in the running shop for up to half a minute after the database reset.
        await r.page.waitForTimeout(31_000);
        await openProduct(r, `/${locale}/p/${data.slug}`, data);
        const line = sellfLine(r.page, m);
        await r.look(line);
        await r.shot(this.shot.name, footer(r.page, m), 16, 440);
      },
    },
    {
      say: {
        pl: 'Otwiera Ustawienia, Licencję, wkleja klucz Pro i klika Zapisz licencję.',
        en: 'He opens Settings, License, pastes his Pro key and clicks Save License.',
      },
      async run(r, { locale, m, signIn }) {
        await signIn();
        const tab = r.page.getByRole('button', { name: m('settings.tabs.license'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        const field = r.page.locator('#license-key');
        await waitForHydration(field);
        await r.click(field, { act: () => field.fill(licence()) });
        const save = r.page.getByRole('button', { name: m('settings.license.saveLicense'), exact: true });
        await r.click(save, { act: async () => { await save.click(); await r.page.getByText(m('settings.license.saveSuccess')).first().waitFor({ state: 'attached', timeout: 60_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Potem otwiera Szablony sklepu i sekcję Wygląd. Ustawia zielony kolor akcentu, zapisuje szkic i publikuje tę wersję.',
        en: 'Then he opens Storefront templates and the Appearance section. He sets a green accent colour, saves the draft and publishes that version.',
      },
      shot: { name: 'krok-2-kolory', alt: { pl: 'Sekcja Wygląd z zielonym kolorem akcentu', en: 'The Appearance section with a green accent colour' } },
      async run(r, { locale, m }) {
        // Publishing colours is a Pro right, and the shop re-reads the saved licence only every half a minute.
        await r.page.waitForTimeout(31_000);
        const look = r.page.locator('[data-tour="template-appearance"]');
        await r.go(`/${locale}/dashboard/templates`, look);
        await r.click(look, { wide: true });
        const accent = r.page.getByLabel(`${m('storefrontAppearance.light')} · ${m('storefrontAppearance.accent')}`, { exact: true });
        await r.click(accent, { act: () => accent.fill(green), wide: true });
        await r.shot(this.shot.name, [r.page.locator('#appearance header'), accent.locator('xpath=ancestor::div[contains(@class,"grid")][1]')], 16, 900);
        const save = r.page.getByRole('button', { name: m('storefrontEditor.save'), exact: true });
        const history = r.page.locator('#appearance a[href$="/admin/templates/history"]');
        await r.click(save, { act: async () => { await save.click(); await history.waitFor({ timeout: 60_000 }); }, wide: true });
        await r.click(history, { wide: true });
        const publish = r.page.getByRole('button', { name: /Opublikuj tę wersję|Publish this version/i }).first();
        await r.arrive(publish);
        await r.click(publish, { wide: true });
        // "Published now" already stands next to the old version, so ask the database.
        const { data, error } = await r.db.from('storefront_config').select('published').single();
        if (error || data.published.tokens?.light?.accent !== green) throw new Error('The colours were not published');
      },
    },
    {
      say: {
        pl: 'Teraz są tu kolory studia, a napisu z nazwą Sellf już nie ma. Na stronie kursu klientka widzi już tylko jego studio.',
        en: 'The studio colours are here now, and the Sellf line is gone. On the course page, a customer now sees only his studio.',
      },
      shot: { name: 'krok-3-bez-napisu', alt: { pl: 'Ta sama strona kursu w kolorach motywu i bez napisu Sellf', en: 'The same course page in the theme colours and without the Sellf line' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        // The shop re-reads the licence every half a minute, and caches the product page for a minute.
        await page.waitForTimeout(61_000);
        await openProduct(r, `/${locale}/p/${data.slug}`, data);
        if (await sellfLine(page, m).count()) throw new Error('The Sellf line is still on the page');
        const pay = page.getByRole('button', { name: payButton(m) }).first();
        await r.look(pay);
        const colour = await pay.evaluate((el) => getComputedStyle(el).backgroundColor);
        if (colour !== 'rgb(4, 120, 87)') throw new Error(`The pay button is not in the studio colour: ${colour}`);
        await r.shot(this.shot.name, footer(page, m), 16, 440);
      },
    },
  ],
};

// The same frame before and after: from the pay button to the foot of the page.
const footer = (page, m) => [page.getByRole('button', { name: payButton(m) }).first(), page.getByText(/ciasteczek|cookie/i).last()];

// One sheet, because a second one would replace it: the key is never readable, and the buyer's page has no empty
// picture frame and is not stretched to the height of the screenshot window.
async function dressPages(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    const buyer = location.pathname.includes('/p/') ? 'div.aspect-video.bg-sf-accent-soft { display: none !important } .min-h-screen { min-height: 0 !important }' : '';
    sheet.replaceSync(`#license-key { filter: blur(6px) !important } ${buyer}`);
    document.adoptedStyleSheets = [sheet];
  });
}

const payButton = (m) => new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);
const sellfLine = (page, m) => page.getByRole('link', { name: new RegExp(m('checkout.checkoutBranding').replace(' →', '')) });

async function openProduct(r, path, data) {
  const field = r.page.getByPlaceholder('you@example.com').first();
  await r.page.goto(path, { timeout: 180_000 });
  await waitForHydration(field);
  // The card field arrives last; without the wait the film shows the payment methods still loading.
  await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
  // Stripe's form keeps growing after that and pushes the foot of the page down, under a camera already aimed at it.
  await r.page.evaluate(async () => {
    for (let last = 0, same = 0; same < 4; await new Promise((done) => setTimeout(done, 1000))) {
      window.scrollTo(0, document.body.scrollHeight);
      same = document.body.scrollHeight === last ? same + 1 : 0;
      last = document.body.scrollHeight;
    }
  });
  await r.arrive(r.page.getByRole('heading', { name: data.name }));
}
