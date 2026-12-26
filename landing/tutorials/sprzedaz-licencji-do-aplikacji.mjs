/** Film and pictures of the post: a license key switched on in the product, then the key on the buyer's phone. */
import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';
import { buy } from './skad-przychodza-kupujacy.mjs';

const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

export default {
  data: {
    pl: {
      slug: 'wtyczka-rezerwacji', name: 'Wtyczka do rezerwacji', shop: 'Sklep Marcina', note: 'Sklep Marcina. Wtyczka do rezerwacji na Twoją stronę.',
      price: 199, currency: 'PLN', vat: 23, file: 'rezerwacje.zip', buyer: ['kasia@example.com', 'Katarzyna Kowalska'],
    },
    en: {
      slug: 'booking-plugin', name: 'Booking plugin', shop: 'Mark’s Plugins', note: 'Mark’s Plugins. A booking plugin for your website.',
      price: 49, currency: 'USD', file: 'booking.zip', buyer: ['kate@example.com', 'Kate Smith'],
    },
  },

  async seed(db, data) {
    await nameShop(db, data.shop, data.currency);
    // A key is signed with the seller's signing key, so the product has to belong to the owner.
    const { data: seller, error } = await db.rpc('find_user_id_by_email', { p_email: 'marta@example.com' });
    if (error || !seller) throw error ?? new Error('no owner account');
    await addProduct(db, data, { seller_id: seller });
  },

  steps: [
    {
      say: {
        pl: 'Gdzie jest mój klucz? Marcin nie chce już odpowiadać na takie wiadomości. Otwiera produkt, wchodzi w Co dostaje klient i zaznacza Wystaw klucz licencyjny przy zakupie.',
        en: 'Where is my key? Mark is tired of answering that message. He opens the product, goes to What the buyer gets and ticks Issue a license key on purchase.',
      },
      async run(r, { locale, data, m }) {
        // The signing key is made once for the whole shop, off camera.
        await r.page.goto(`/${locale}/dashboard/settings?tab=license`, { timeout: 180_000 });
        const generate = r.page.getByRole('button', { name: m('settings.licenseKeys.generate'), exact: true });
        await waitForHydration(generate);
        await generate.click();
        await r.page.getByText(m('settings.licenseKeys.kid'), { exact: true }).waitFor({ timeout: 60_000 });

        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        const section = r.page.getByRole('navigation', { name: m('admin.products.form.sections.nav') }).getByRole('button', { name: new RegExp(`^${m('admin.products.form.sections.delivery.title')}`) });
        await r.click(section, { wide: true });
        await r.click(r.page.locator('input[name="issue_license_on_purchase"]'), { wide: true });
      },
    },
    {
      say: {
        pl: 'W polu Poziom licencji wpisuje pro, a w polu Ważność (dni) trzysta sześćdziesiąt pięć. Potem klika Aktualizuj produkt.',
        en: 'In License tier he types pro, and in Validity (days) three hundred and sixty five. Then he clicks Update Product.',
      },
      shot: { name: 'krok-1-klucz', alt: { pl: 'Sekcja Klucz licencyjny z zaznaczonym wystawianiem, poziomem pro i ważnością 365 dni', en: 'The License key section with issuing ticked, tier pro and validity 365 days' } },
      async run(r, { m }) {
        await r.type(r.page.locator('#license-tier'), 'pro');
        await r.type(r.page.locator('#license-duration'), '365');
        const heading = r.page.getByRole('heading', { name: m('admin.products.form.license.sectionTitle'), exact: true });
        const fields = r.page.locator('input[name="issue_license_on_purchase"]').locator('xpath=ancestor::div[contains(@class,"space-y-4")][1]');
        await r.shot(this.shot.name, [heading, fields], 12, 390);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Kasia płaci kartą i loguje się linkiem z maila. Na telefonie widzi Klucz licencyjny, stan Ważna i datę przy napisie Wygasa.',
        en: 'Kate pays by card and signs in with the link from her email. On her phone she sees License Key, the Valid status and the date next to Expires.',
      },
      shot: { name: 'krok-2-strona', alt: { pl: 'Strona produktu na telefonie z kluczem licencyjnym, stanem Ważna i przyciskiem Kopiuj', en: 'The product page on a phone with a license key, Valid status and a Copy button' } },
      async run(r, { locale, data, m }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await buy(r.page, `/${locale}/p/${data.slug}`, m, ...data.buyer);
        await signInBuyer(r, data.buyer[0]);
        const label = r.page.getByText(m('productView.licenseKey'), { exact: true });
        await r.go(`/${locale}/p/${data.slug}`, label);
        const box = label.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(box);
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.name }).first(), box], 16, phone.width);
      },
    },
    {
      say: {
        pl: 'Klika Kopiuj i wkleja klucz do wtyczki. Sprawdzanie klucza programista dodaje do niej raz, z dokumentacji Sellfa.',
        en: 'She clicks Copy and pastes the key into the plugin. A developer adds the key check to the plugin once, from the Sellf docs.',
      },
      async run(r, { m }) {
        const copy = r.page.getByRole('button', { name: m('productView.licenseCopy'), exact: true });
        await r.click(copy);
        await r.look(r.page.getByRole('button', { name: m('productView.licenseCopied'), exact: true }));
      },
    },
  ],
};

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
    // Keys need Pro, and a Pro shop carries no Sellf badge; the recording stack unlocks features without that licence.
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft, div.fixed.bottom-3.pointer-events-none { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function nameShop(db, shop, currency) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function addProduct(db, { slug, name, price, currency, note, file, vat }, extra = {}) {
  const content_config = { content_items: [{ id: 'file', type: 'download_link', title: name, order: 0, is_active: true, config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: file } }] };
  const { error } = await db.from('products').insert({ name, slug, price, currency, description: note, is_active: true, content_delivery_type: 'content', content_config, ...(vat ? { vat_rate: vat } : {}), ...extra });
  if (error) throw error;
}
