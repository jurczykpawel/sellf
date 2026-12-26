import sharp from 'sharp';
import { scale, viewport } from '../scripts/tutorial/record.mjs';

const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;
const image = 'https://example.com/wave.png';
const slug = 'wave';
const zip = 'https://drive.google.com/uc?export=download&id=wave';

export default {
  data: {
    pl: {
      currency: 'PLN', shop: 'Pracownia Bartka', group: 'Doniczka Fala', prices: [25, 120],
      labels: ['Dla siebie', 'Na sprzedaż wydruków'], file: 'Doniczka Fala, pliki STL i 3MF', fileName: 'doniczka-fala.zip', license: 'Twoja licencja',
      terms: ['Drukuj dla siebie. Nie sprzedawaj wydruków ani nie udostępniaj plików.', 'Możesz sprzedawać dowolną liczbę wydruków bez podpisu autora. Nie udostępniaj plików.'],
    },
    en: {
      currency: 'USD', shop: 'Ben’s Studio', group: 'Wave planter', prices: [6, 30],
      labels: ['Personal use', 'Sell prints'], file: 'Wave planter, STL and 3MF files', fileName: 'wave-planter.zip', license: 'Your license',
      terms: ['Print for yourself. Do not sell prints or share files.', 'You may sell unlimited prints without crediting the designer. Do not share the files.'],
    },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const { currency, group, labels, prices, terms, file, fileName, license } = data;
    const { data: row, error } = await db.from('variant_groups').insert({ name: group, slug }).select('id').single();
    if (error) throw error;
    for (const [i, label] of labels.entries()) {
      const product = await db.from('products').insert({
        name: group + ' · ' + label, slug: slug + '-' + i, currency, price: prices[i], is_active: true,
        description: group + ' · STL / 3MF', image_url: image, ...(currency === 'PLN' && { vat_rate: 23 }),
        content_delivery_type: 'content', content_config: { content_items: [
          { id: 'zip', type: 'download_link', title: file, config: { download_url: zip, file_name: fileName }, order: 0, is_active: true },
          { id: 'terms', type: 'markdown_text', title: license, config: { markdown: terms[i] }, order: 1, is_active: true },
        ] },
      }).select('id').single();
      if (product.error) throw product.error;
      const link = await db.from('product_variant_groups').insert({ product_id: product.data.id, group_id: row.id, display_order: i, variant_name: label });
      if (link.error) throw link.error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać ten sam model doniczki za dwadzieścia pięć i za sto dwadzieścia złotych? Zobacz, co Anna widzi na telefonie. Jeśli drukuje dla siebie, wystarczy jej pierwsza opcja.',
        en: 'How can I sell the same planter design for six dollars and for thirty dollars? Take a look at Anna’s phone. If she’s printing a few pots for her windowsill, the first option covers that.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Dwie licencje na doniczkę Fala za 25 i 120 zł', en: 'Personal use for $6 and permission to sell prints for $30' } },
      async run(r, { data, locale, m }) {
        await asPhone(r);
        await prepareBuyer(r.page, data.shop);
        const body = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360">
          <rect width="360" height="360" fill="#ffefd7"/><path fill="#42765b" d="M180 160Q40 110 64 40Q160 40 180 160Q182 20 295 30Q290 125 180 160"/>
          <path fill="#ba5138" d="M64 135H296L258 301H102Z"/><path stroke="#ffac74" stroke-width="16" fill="none" d="M78 178Q126 139 180 178T282 178M90 228Q135 189 180 228T270 228"/>
        </svg>`)).png().toBuffer();
        await r.page.route(image, route => route.fulfill({ contentType: 'image/png', body }));
        const title = r.page.getByRole('heading', { name: m('variants.title') });
        await r.go(`/${locale}/v/${slug}`, title);
        const cards = data.labels.map(label => r.page.getByRole('heading', { name: label, exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]'));
        for (const card of cards) await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.page.addStyleTag({ content: '.fixed.top-4.right-4 { visibility: hidden !important }' });
        await r.shot(this.shot.name, [title, ...cards], 14, phone.width);
      },
    },
    {
      say: {
        pl: 'Ale Anna ma stoisko na targu i chce tam sprzedawać doniczki. Klika Wybierz przy drugiej opcji. W kasie ma już sto dwadzieścia złotych.',
        en: 'But Anna has a stall at the Saturday market and wants to sell planters there. She taps Select on the second option. The checkout shows thirty dollars.',
      },
      async run(r, { m }) {
        const select = r.page.getByRole('main').getByRole('button', { name: m('variants.select'), exact: true }).nth(1);
        await r.click(select, { wide: true, act: async () => {
          await select.click();
          await r.page.getByTestId('order-summary-total').first().waitFor({ timeout: 120_000 });
        } });
        await r.page.getByPlaceholder('you@example.com').first().waitFor({ timeout: 120_000 });
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
      },
    },
    {
      say: {
        pl: 'Podaje adres, płaci kartą i dostaje na maila link do swojego zakupu.',
        en: 'She enters her email, pays by card and gets a link to her purchase.',
      },
      run: payHere,
    },
    {
      say: {
        pl: 'Po otwarciu linku ma pliki do druku, a pod nimi swoją licencję. Może sprzedać tyle doniczek, ile chce. Samych plików nie może przekazać dalej.',
        en: 'She opens the link. Right below the files is her license. She can sell as many planters as she likes. The files are hers to keep, not to share.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Pliki STL i 3MF do pobrania i zasady sprzedaży wydruków', en: 'Wave planter files and license to sell prints' } },
      async run(r, { data, locale }) {
        await openPurchase(r, locale, slug + '-1', data.file);
        const cards = [data.file, data.license].map(title => r.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
        await r.page.addStyleTag({ content: 'p.truncate {white-space:normal!important}' });
        for (const card of cards) await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, cards, 12, phone.width);
      },
    },
  ],
};

export async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

export async function prepareBuyer(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  await hideEmptyFrame(page);
  await page.addInitScript(name => {
    const clean = () => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/ sandbox$/i.test(node.data.trim())) node.data = name;
        if (/^(sandbox|test mode|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
      }
    };
    new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}

// r.buy navigates to /p again, losing the selected amount or variant checkout.
export async function payHere(r, { m, locale }) {
  const email = r.page.getByPlaceholder('you@example.com').first();
  await r.type(email, 'anna@example.com');
  await r.page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(locale === 'pl' ? 'Anna Nowak' : 'Anna Smith');
  const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
  await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
  await card.locator('input[name="expiry"]').fill('12/34');
  await card.locator('input[name="cvc"]').fill('123');
  const pay = r.page.getByRole('button', { name: new RegExp('^' + m('checkout.payButton').split(' ')[0]) });
  const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
  await r.click(pay, { wide: true, act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); } });
  await r.look(sent.locator('..'));
}

export async function openPurchase(r, locale, product, file) {
  await signInBuyer(r, 'anna@example.com');
  await r.go(`/${locale}/p/${product}`, r.page.getByText(file, { exact: true }).first());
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
