import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buy } from './skad-przychodza-kupujacy.mjs';

const video = 'https://garden.b-cdn.net/pots.webm';

export async function seedShop(db, { shop, currency, name, slug, price, description }, items) {
  const values = { shop_name: shop, default_currency: currency };
  const { data } = await db.from('shop_config').update(values).not('id', 'is', null).select('id').throwOnError();
  if (!data.length) await db.from('shop_config').insert(values).throwOnError();
  await db.from('products').insert({
    name, slug, price, currency, description: shop + '. ' + description, is_active: true,
    content_delivery_type: 'content', content_config: { content_items: items },
  }).throwOnError();
}

export async function guest(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft {display:none!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    new MutationObserver(() => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        const text = node.data.trim();
        if (/^(sandbox|test mode|tryb testowy|środowisko testowe)$/i.test(text)) node.parentElement.style.visibility = 'hidden';
        else if (/ sandbox$/i.test(text)) node.data = name;
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}

export const path = ({ locale, data }) => '/' + locale + '/p/' + data.slug;

export async function purchase(r, ctx) {
  const { data, m } = ctx;
  await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
  const sent = await buy(r.page, path(ctx) + (data.code ? '?coupon=' + data.code : ''), m, data.email, data.buyer);
  await r.look(sent.locator('..'));
  await signInBuyer(r, data.email);
}

export const material = (page, title) => page.getByText(title, { exact: true }).first()
  .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');

export default {
  data: {
    pl: { name: 'Ogród na balkonie. Audiobook', shop: 'Sklep Hanny', slug: 'ogrod', price: 39, currency: 'PLN',
      description: 'Czyta Hanna Nowak. 2 godziny.', chapter: 'Rozdział 1. Pierwsze donice', file: 'Cały audiobook', email: 'ola@example.com', buyer: 'Ola Lis' },
    en: { name: 'Balcony Gardening. Audiobook', shop: 'Hannah’s Shop', slug: 'garden', price: 15, currency: 'USD',
      description: 'Read by Hannah Green. 2 hours.', chapter: 'Chapter 1. First Pots', file: 'Full audiobook', email: 'lucy@example.com', buyer: 'Lucy Smith' },
  },
  async seed(db, data) {
    await seedShop(db, data, [
      { id: 'chapter', type: 'video_embed', title: data.chapter, order: 0, is_active: true, config: { embed_url: video } },
      { id: 'book', type: 'download_link', title: data.file, order: 1, is_active: true,
        config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: data.slug + '.mp3' } },
    ]);
  },
  steps: [
    {
      say: {
        pl: 'Czy mogę sprzedać audiobook tak, żeby ktoś od razu posłuchał go w telefonie? Hanna nagrała swój poradnik o ogrodzie na balkonie. Ola kupuje go za trzydzieści dziewięć złotych.',
        en: 'Can I sell an audiobook that people can play on their phone right away? Hannah recorded her guide to balcony gardening. Lucy buys it for fifteen dollars.',
      },
      shot: { name: 'oferta', alt: { pl: 'Ogród na balkonie. Audiobook w cenie 39 zł', en: 'Balcony Gardening audiobook priced at $15' } },
      async run(r, ctx) {
        await guest(r.page, ctx.data.shop);
        const title = r.page.getByRole('heading', { name: ctx.data.name }).first();
        await r.go(path(ctx), title);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await email.waitFor();
        await r.look(title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Płaci kartą. Na adres, który podała przy zakupie, dostaje maila z linkiem. Otwiera go na telefonie.',
        en: 'She pays by card. A link arrives at the email address she used at checkout. She opens it on her phone.',
      },
      run: purchase,
    },
    {
      say: {
        pl: 'Ola naciska przycisk odtwarzania i już słucha, jak wybrać pierwsze donice. A pod okładką ma jeszcze link do całej książki. Wieczorem pobierze ją na komputer i zabierze ze sobą w podróż.',
        en: 'Lucy taps play and hears how to pick her first pots. Just below the cover there’s a link to the entire book. Tonight she can download it to her computer for the trip tomorrow.',
      },
      shot: { name: 'materialy', alt: { pl: 'Odtwarzacz rozdziału Pierwsze donice i link do pobrania całego audiobooka w MP3', en: 'First Pots chapter player and a download link for the complete MP3 audiobook' } },
      async run(r, ctx) {
        await serveLesson(r.page, ctx.data.chapter);
        const chapter = material(r.page, ctx.data.chapter);
        const file = material(r.page, ctx.data.file);
        await r.go(path(ctx), r.page.getByRole('heading', { name: ctx.data.name }).first());
        await chapter.waitFor();
        const player = chapter.locator('player-stack');
        await player.waitFor();
        await r.page.waitForFunction(() => !!customElements.get('player-stack'));
        await r.click(player, { wide: true });
        await r.look(chapter);
        await r.look(file);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [chapter, file], 12, 390);
      },
    },
  ],
};

async function serveLesson(page, card) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = resolve(dir, 'pots.png');
  const webm = resolve(dir, 'pots.webm');
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">
<rect width="1280" height="720" fill="#faf1d6"/>
<circle cx="975" cy="370" r="118" fill="#ffca59"/>
<text x="640" y="153" font-family="Helvetica" font-size="78" font-weight="bold" fill="#144d40" text-anchor="middle">${card}</text>
<path d="M0 620H1280V720H0" fill="#144d40"/>
<g id="pot"><path d="M640 481V299" stroke="#144d40" stroke-width="14"/>
<path fill="#267857" d="M640 435Q489 436 495 305Q633 309 640 435M640 367Q643 219 781 242Q766 364 640 367"/>
<path d="M522 457H758L722 625H558Z" fill="#cd5937"/><rect x="504" y="450" width="272" height="42" rx="9" fill="#f58954"/></g>
<use href="#pot" transform="translate(-149 188) scale(.7)"/><use href="#pot" transform="translate(618 250) scale(.6)"/></svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(video, route => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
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
