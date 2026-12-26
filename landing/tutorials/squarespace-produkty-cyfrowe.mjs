import { baseUrl } from '../scripts/tutorial/env.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'candles';
const cdn = 'https://nina-studio.b-cdn.net';

export default {
  data: {
    pl: { shop: 'Pracownia Niny', name: 'Kurs robienia świec', intro: 'Zrób ze mną pierwszą świecę sojową.', button: 'Kup kurs', card: 'Dobór knota', currency: 'USD' },
    en: { shop: 'Nina’s Studio', name: 'Candle making course', intro: 'Make your first soy candle with me.', button: 'Buy the course', card: 'Choosing a wick', currency: 'USD' },
  },
  async seed(db, { shop, name, card, currency }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
    const lesson = { id: 'wick', title: card, type: 'video_embed', order: 0, is_active: true, config: { embed_url: `${cdn}/wick.webm` } };
    const { error } = await db.from('products').insert({
      name, slug, price: 120, currency, description: shop, is_active: true,
      content_delivery_type: 'content', content_config: { content_items: [lesson] },
    });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Mam już stronę na Squarespace. Jak sprzedać na niej kurs przez własną kasę? Nina zostawia stronę pracowni tak jak jest. Pod przycisk Kup kurs wkleja link do produktu w Sellfie.',
        en: 'I already have a Squarespace site. How can I sell my course through my own checkout? Nina keeps her studio page and links the Buy the course button to her product in Sellf.',
      },
      shot: { name: 'strona', alt: { pl: 'Strona pracowni Niny z przyciskiem Kup kurs', en: 'Nina’s studio page with the Buy the course button' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await prepare(page, data.shop);
        await serveLessons(page, data);
        const site = 'https://nina.example/studio';
        await page.route(site, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
<html lang="${locale}"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{background:#fcf4e3;color:#4a251c;margin:0;font:21px Georgia}main{max-width:520px;margin:6vh auto;padding:32px;text-align:center}
i{display:block;margin:30px auto 16px;width:28px;height:48px;border-radius:90% 10% 70% 40%;background:#df702a;transform:rotate(15deg)}
h1{font-size:clamp(34px,6vw,58px);margin:18px 0}a{display:inline-block;background:#74351f;color:white;text-decoration:none;padding:16px 30px;border-radius:30px}</style>
<main>${data.shop}<i></i><h1>${data.name}</h1><p>${data.intro}</p><a href="${baseUrl}/${locale}/p/${slug}">${data.button}</a></main></html>` }));
        const link = page.getByRole('link', { name: data.button });
        await page.goto(site);
        await r.look(page.locator('h1'));
        await r.look(link);
        await r.shot(this.shot.name, [page.locator('main')], 0, 440);
        await r.click(link, { wide: true });
        await r.arrive(page.getByPlaceholder('you@example.com').first());
      },
    },
    {
      say: {
        pl: 'Klientka klika przycisk i trafia do sklepu. Widzi, że kurs robienia świec kosztuje sto dwadzieścia dolarów. Podaje adres mailowy i płaci kartą.',
        en: 'Her customer clicks and lands in the shop. The candle making course costs a hundred and twenty dollars. She enters her email and pays by card.',
      },
      async run(r, { data, m }) {
        const page = r.page;
        await r.look(page.getByText(data.name, { exact: true }).first());
        await r.look(page.getByTestId('order-summary-total').last().locator('..'));
        await page.getByPlaceholder('you@example.com').first().fill('anna@example.com');
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill('Anna Hill');
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242');
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const terms = page.getByRole('checkbox', { name: /Zgadzam|I agree/ });
        if (await terms.count()) await terms.first().check();
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        const act = async () => {
          await pay.click();
          await sent.waitFor({ timeout: 120_000 });
        };
        await r.click(pay, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Na maila dostaje link do logowania. Po kliknięciu widzi swój kurs. Włącza pierwszą lekcję i od razu może sprawdzić, jaki knot dobrać do swojej świecy.',
        en: 'She gets a sign-in link by email. Once she opens it, she can play the first lesson and learn how to choose a wick for her candle.',
      },
      shot: { name: 'lekcja', alt: { pl: 'Pierwsza lekcja kursu robienia świec w odtwarzaczu', en: 'First candle making lesson in the video player' } },
      async run(r, { locale, data, m }) {
        await r.look(r.page.getByText(m('paymentStatus.magicLinkSent')));
        await signInBuyer(r, 'anna@example.com');
        const first = r.page.getByRole('heading', { name: data.card });
        await r.go(`/${locale}/p/${slug}`, first);
        const card = first.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = card.locator('player-stack');
        await player.waitFor();
        await r.click(player, { wide: true });
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [card], 10, 440);
      },
    },
  ],
};

async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">
<rect width="1280" height="720" fill="#50271d"/><text x="640" y="165" text-anchor="middle" fill="#fff1d2" font-family="Helvetica" font-size="80">${card}</text>
<rect x="538" y="420" width="204" height="220" rx="14" fill="#ffdcaa"/><path d="M640 420V370" stroke="#ad805a" stroke-width="10"/>
<path d="M640 370 Q550 350 660 220 Q730 350 640 370" fill="#ff973e"/></svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(`${cdn}/**`, (route) => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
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

async function prepare(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  await page.addInitScript((name) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft {display:none!important}');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const clean = () => {
      if (!document.body) return;
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/^(sandbox|test mode|tryb testowy|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        else if (/ sandbox$/i.test(node.data.trim())) node.data = name;
      }
    };
    new MutationObserver(clean).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}
