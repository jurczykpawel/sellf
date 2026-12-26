import { createRequire } from 'node:module';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const image = 'https://example.com/lake.svg';

export default {
  data: {
    pl: { shop: 'Kuba Foto', slug: 'swit', name: 'Świt nad jeziorem', price: 60, currency: 'PLN', buyer: ['ola@example.com', 'Ola Nowak'],
      note: 'Kuba Foto. Plik do samodzielnego wydruku bez podpisu.', file: 'Zdjęcie do druku', terms: 'Co Ci wolno', text: 'Możesz wydrukować zdjęcie do domu. Nie możesz go odsprzedawać.' },
    en: { shop: 'Kevin Photo', slug: 'dawn', name: 'Dawn over the lake', price: 20, currency: 'USD', buyer: ['olive@example.com', 'Olive Smith'],
      note: 'Kevin Photo. Full-size file to print without the signature.', file: 'Print file', terms: 'What you can do', text: 'You can print the photo for your home. You can’t resell it.' },
  },
  async seed(db, data) {
    const { name, slug, price, file, terms, text, note } = data;
    const base = await shopDefaults(db, data);
    const { error } = await db.from('products').insert({
      ...base, name, slug, price, description: note, image_url: image, icon: '📷', content_delivery_type: 'content',
      content_config: { content_items: [
        download(file, slug + '.jpg'),
        { id: 'terms', type: 'markdown_text', title: terms, order: 1, is_active: true, config: { markdown: text } },
      ] },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Jak pokazać zdjęcie w sklepie i zachować duży plik dla kupującego? Ola chce powiesić nad kanapą zdjęcie jeziora. Otwiera link od Kuby. Na środku zdjęcia widzi podpis Kuba Foto.',
        en: 'How do I show my photo in the shop and save the full-size file for the buyer? Olive wants a picture above her couch. She opens Kevin’s link and sees his signature across the lake.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Świt nad jeziorem z podpisem Kuba Foto pośrodku i ceną 60 zł', en: 'Dawn over the lake with Kevin Photo across the middle and a $20 price' } },
      async run(r, ctx) {
        await r.page.route(image, route => route.fulfill({ contentType: 'image/svg+xml', body: lake(ctx.data.shop) }));
        await openShop(r, ctx);
        const preview = r.page.getByRole('img', { name: ctx.data.name, exact: true }).first();
        await preview.evaluate(img => img.decode());
        await r.look(preview);
        await top(r);
        await r.shot(this.shot.name, [preview, r.page.getByTestId('product-price-display').first()], 10, phone.width);
      },
    },
    {
      say: {
        pl: 'Tę małą kopię może zapisać każdy. Kuba podpisał ją w swoim programie. Ola płaci sześćdziesiąt złotych i dostaje maila z linkiem do zdjęcia.',
        en: 'Anyone can save this small copy. Kevin signed it in his photo editor. Olive pays twenty dollars and gets a link by email.',
      },
      async run(r, ctx) {
        await r.look(r.page.getByTestId('product-price-display').first());
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await pay(r, ctx);
      },
    },
    {
      say: {
        pl: 'Kiedy potwierdzi adres, może pobrać duży plik bez podpisu. A tuż pod nim Kuba napisał, co jej wolno. Może wydrukować zdjęcie do domu. Nie może go odsprzedawać.',
        en: 'Once she confirms her address, she can download the full-size photo without the signature. Right below it Kevin explains that she can print the photo for her home, but she can’t resell it.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Plik do druku, przycisk pobrania i warunki pod nagłówkiem Co Ci wolno', en: 'Print file, download button and terms under What you can do' } },
      async run(r, { data, locale, m }) {
        await confirmBuyer(r, data.buyer[0]);
        const cards = [data.file, data.terms].map(title => r.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
        await r.go('/' + locale + '/p/' + data.slug, cards[0]);
        await cards[0].getByText(m('digitalContent.download'), { exact: true }).waitFor();
        await r.look(cards[0]);
        await r.look(cards[1]);
        await top(r);
        await r.shot(this.shot.name, cards, 12, phone.width);
      },
    },
  ],
};

function lake(shop) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#65689e"/><stop offset=".54" stop-color="#ffb787"/><stop offset=".55" stop-color="#eca889"/><stop offset="1" stop-color="#245675"/></linearGradient>
      <path id="ridge" d="M0 74L132 169 239 122 382 217 490 196 676 95 800 150V248H0Z"/>
    </defs>
    <rect width="800" height="450" fill="url(#sky)"/>
    <circle cx="460" cy="142" r="58" fill="#fff1ba"/>
    <use href="#ridge" fill="#584969"/><use href="#ridge" transform="translate(0 496) scale(1 -1)" fill="#453e69" opacity=".45"/>
    <path d="M0 151L140 213 280 232 368 249H0ZM800 163L692 208 563 250H800Z" fill="#19384e"/>
    <path d="M418 267h84m-56 13h33m-69 17h95m-74 19h65m-112 28h147m-108 32h95" stroke="#ffe0a6" stroke-width="5" opacity=".7"/>
    <text x="400" y="242" fill="white" text-anchor="middle" font-family="Georgia,serif" font-size="54" font-style="italic">${shop}</text>
  </svg>`;
}

export async function shopDefaults(db, { shop, currency }) {
  await nameShop(db, shop, currency);
  return { currency, is_active: true, ...(currency === 'PLN' ? { vat_rate: 23 } : {}) };
}

export function download(title, file_name, index = 0) {
  return { id: 'file', title, type: 'download_link', order: 0, is_active: true,
    config: { file_name, download_url: 'https://drive.google.com/file/d/1aB2c3D4e5' + index + '/view' } };
}

export async function openShop(r, { locale, data }) {
  data.desktop = await asPhone(r);
  await r.page.context().clearCookies({ name: /^sb-/ });
  await maskStripePage(r.page);
  const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
  await r.go('/' + locale + '/p/' + data.slug, title);
  await r.page.getByPlaceholder('you@example.com').first().waitFor();
  return title;
}

export async function pay(r, { locale, data, m }) {
  const sent = await buy(r.page, '/' + locale + '/p/' + data.slug, m, ...data.buyer);
  await r.look(sent.locator('..'));
}

export async function top(r) {
  await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
}

// Stand in for opening the emailed link on the buyer’s phone.
export async function confirmBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  const updated = await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  if (updated.error) throw updated.error;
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

async function maskStripePage(page) {
  const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const account = await stripe.accounts.retrieve();
  const names = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
  await page.addInitScript((secret) => {
    if (!location.hostname.endsWith('stripe.com')) return;
    const notice = /^(sandbox|test mode|tryb testowy|środowisko testowe)$/i;
    const hide = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        const text = node.textContent.trim();
        if (text && (notice.test(text) || secret.some((n) => text.includes(n)))) node.parentElement.style.visibility = 'hidden';
      }
      for (const img of document.querySelectorAll('header img, [data-testid*="business"] img')) img.style.visibility = 'hidden';
    };
    new MutationObserver(() => document.body && hide()).observe(document, { subtree: true, childList: true, characterData: true });
  }, names);
}
