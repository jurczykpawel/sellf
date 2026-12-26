import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';
const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;
/** The film is 16:9: a phone-wide window stands in the middle of it, pictures for the text stay as the phone shows them. */
async function asPhone(r) {
  await r.page.setViewportSize(phone);
  const screenshot = r.page.screenshot.bind(r.page);
  r.page.screenshot = async (options) => {
    if (options?.clip || options?.fullPage) return screenshot(options);
    const input = await screenshot(options);
    const size = { width: viewport.width * scale, height: viewport.height * scale };
    return sharp({ create: { ...size, channels: 3, background: '#0f172a' } }).composite([{ input, left: left * scale, top: 0 }]).png().toBuffer();
  };
  const take = r.take;
  r.take = () => take().map((event) => (event.box ? { ...event, box: { ...event.box, x: event.box.x + left } } : event));
  const shot = r.shot;
  r.shot = async (...args) => {
    await shot.apply(r, args);
    await r.page.setViewportSize(phone);
  };
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}

export async function buyerPhone(r) {
  await r.page.context().clearCookies({ name: /^sb-/ });
  await hideEmptyFrame(r.page);
  await asPhone(r);
}

export async function seedShop(db, { shop, currency, products }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
  for (const product of products) {
    const { error } = await db.from('products').insert({
      ...product, currency, description: shop, is_active: true,
    });
    if (error) throw error;
  }
}

const slug = 'ukulele';
const tab = (page, m, key) => page.getByRole('button', { name: m('integrations.tabs.' + key), exact: true });
const save = (page, m) => page.getByRole('button', { name: m('integrations.saveConfig'), disabled: false });

export default {
  data: {
    pl: { shop: 'Ukulele z Tomkiem', currency: 'PLN', products: [{ slug, name: 'Kurs gry na ukulele', price: 89 }] },
    en: { shop: 'Ukulele with Tom', currency: 'USD', products: [{ slug, name: 'Ukulele course', price: 24 }] },
  },
  seed: seedShop,
  steps: [
    {
      say: {
        pl: 'Jak sprawdzić, ile osób kupiło mój kurs gry na ukulele z reklamy na Instagramie? Tomek otwiera Integracje i wybiera Marketing.',
        en: 'How many people bought my ukulele course after seeing my Instagram ad? Tom opens Integrations and chooses Marketing.',
      },
      async run(r, { locale, m }) {
        const { page } = r;
        await page.route(/^https?:\/\/(?:connect\.facebook\.net|(?:[^/]+\.)?facebook\.com)\//i, route => route.abort());
        await page.route('**/api/tracking/fb-capi*', route => route.fulfill({ json: {} }));
        const marketing = tab(page, m, 'marketing');
        await r.go('/' + locale + '/dashboard/integrations', marketing);
        await r.click(marketing);
        await save(page, m).waitFor();
      },
    },
    {
      say: {
        pl: 'Z ustawień zestawu danych w Menedżerze zdarzeń Meta bierze numer Pixela i token. Wkleja oba, włącza Conversions API i zapisuje ustawienia.',
        en: 'He gets his Pixel ID and access token from the dataset settings in Meta Events Manager. He pastes both here, enables Conversions API and saves.',
      },
      shot: { name: 'meta', alt: { pl: 'Numer Pixela, zasłonięty token i włączone Conversions API', en: 'Pixel ID, masked token and enabled Conversions API checkbox' } },
      async run(r, { m }) {
        const { page } = r;
        const pixel = page.getByPlaceholder(m('integrations.facebook.pixelIdPlaceholder'), { exact: true });
        const enabled = page.locator('#fb_capi_enabled');
        await r.type(pixel, '123456789012345');
        await r.type(page.locator('input[type="password"]'), 'example-film-token-only-123');
        await r.click(enabled, { act: () => enabled.check() });
        const button = save(page, m);
        await r.click(button, { act: async () => {
          await button.click();
          await page.getByRole('button', { name: m('integrations.facebook.capiTokenRemove') }).waitFor();
        } });
        await r.shot(this.shot.name, [pixel.locator('..'), enabled.locator('..')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Na karcie Zgody sprawdza, czy sklep pyta o ciasteczka. Zostawia tryb ścisły. Jeśli ktoś odmówi, sklep nie wyśle do Meta informacji o zakupie.',
        en: 'Under Consents he checks that the store asks about cookies. He keeps Strict mode. If someone declines, the store won’t report their purchase to Meta.',
      },
      shot: { name: 'strict', alt: { pl: 'Zaznaczony tryb Ścisły na karcie Zgody', en: 'Strict selected on the Consents tab' } },
      async run(r, { m }) {
        const { page } = r;
        await r.click(tab(page, m, 'consents'));
        const consent = page.locator('#consent');
        const strict = page.locator('#conversion_tracking_mode_strict');
        await r.look(consent.locator('..'));
        if (!await consent.isChecked() || !await strict.isChecked()) {
          await consent.check();
          await strict.check();
          await r.click(save(page, m));
        }
        await r.look(strict.locator('..'));
        await r.shot(this.shot.name, [strict.locator('..')], 14, 440);
      },
    },
    {
      say: {
        pl: 'Ania otwiera kurs za osiemdziesiąt dziewięć złotych na telefonie. Może odrzucić ciasteczka i nadal kupić kurs.',
        en: 'Anna opens the twenty four dollar course on her phone. She can reject cookies and still buy the course.',
      },
      shot: { name: 'banner', alt: { pl: 'Baner na telefonie z przyciskami akceptacji i odmowy', en: 'Cookie banner on a phone with options to accept or reject cookies' } },
      async run(r, { locale }) {
        await buyerPhone(r);
        await r.page.context().clearCookies({ name: 'sellf_consent_v3' });
        const reject = r.page.getByRole('button', { name: locale === 'pl' ? 'Odrzuć wszystkie' : 'Reject all', exact: true }).first();
        // The banner is not a React component, so the page is ready when its heading is.
        await r.go('/' + locale + '/p/' + slug, r.page.locator('h1'));
        await reject.waitFor();
        await r.look(reject);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByText(locale === 'pl' ? 'Używamy ciasteczek' : 'We use cookies', { exact: true }), reject.locator('..').locator('..')], 16, phone.width);
      },
    },
  ],
};
