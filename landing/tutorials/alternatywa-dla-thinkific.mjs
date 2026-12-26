import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buy } from './skad-przychodza-kupujacy.mjs';
import { setupShop, preparePage } from './faktura-ze-zwolnieniem-z-vat.mjs';

const cdn = 'https://workshop-demo.b-cdn.net';
const slug = 'shelf';

export default {
  data: {
    pl: { shop: 'Stolarnia Marka', currency: 'USD', titles: ['Półka na książki', 'Stołek', 'Skrzynka'], about: 'Nagranie warsztatu i plan w PDF.', file: 'Plan półki', pdf: 'polka.pdf', video: 'Gdzie wiercić?', buyer: ['anna@example.com', 'Anna Nowak'] },
    en: { shop: 'Mark’s Woodshop', currency: 'USD', titles: ['Bookshelf', 'Stool', 'Toolbox'], about: 'Workshop recording and PDF plan.', file: 'Shelf plan', pdf: 'shelf.pdf', video: 'Where to drill', buyer: ['lucy@example.com', 'Lucy Brown'] },
  },
  async seed(db, data) {
    await setupShop(db, data);
    const rows = [slug, 'stool', 'toolbox'].map((key, index) => ({
      slug: key, name: data.titles[index], currency: data.currency, price: 59, is_active: true,
      description: `${data.shop}. ${data.about}`,
      content_delivery_type: 'content',
      content_config: { content_items: [
        { id: 'file-1', type: 'download_link', title: index ? data.titles[index] : data.file, order: 0, is_active: true,
          config: { download_url: `https://drive.google.com/uc?export=download&id=plan-${key}`, file_name: index ? `${key}.pdf` : data.pdf } },
        { id: 'video-1', type: 'video_embed', title: data.video, order: 1, is_active: true, config: { embed_url: `${cdn}/${key}.webm` } },
      ] },
    }));
    const { error } = await db.from('products').insert(rows);
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Czy muszę płacić za szkołę, jeśli sprzedaję tylko nagrania i plany w PDF? Marek ma trzy warsztaty stolarskie po pięćdziesiąt dziewięć dolarów. Ania wybiera półkę na książki.',
        en: 'Do I need a whole school to sell recordings and PDF plans? Mark has three woodworking workshops at fifty-nine dollars each. Lucy picks the bookshelf and opens the page on her phone.',
      },
      shot: { name: 'warsztat', alt: { pl: 'Półka na książki za 59 dolarów', en: 'Bookshelf workshop for 59 dollars' } },
      async run(r, { locale, data }) {
        const page = r.page;
        await preparePage(page, data.shop);
        await page.context().clearCookies({ name: /^sb-/ });
        const title = page.getByRole('heading', { name: data.titles[0], exact: true }).first();
        const email = page.getByPlaceholder('you@example.com').first();
        await r.go(`/${locale}/store`, page.getByRole('article').filter({ hasText: data.titles[2] }));
        await r.look(page.getByRole('article').filter({ hasText: data.titles[0] }).first());
        await r.go(`/${locale}/p/${slug}`, title);
        await r.look(email);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Płaci kartą i dostaje link na maila. Marek płaci za obsługę karty i serwer. Sellf nie bierze prowizji od tych pięćdziesięciu dziewięciu dolarów.',
        en: 'She pays by card and gets a sign-in link by email. Mark pays for the server and card processing. Sellf takes no commission on the sale.',
      },
      async run(r, { locale, data, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        if (locale === 'pl') await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        else await buy(r.page, `/${locale}/p/${slug}`, m, ...data.buyer);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po potwierdzeniu adresu Ania ma plan do wydrukowania. Pod nim włącza film i sprawdza, gdzie wywiercić otwory. Jeśli Twoi kursanci potrzebują jeszcze quizów i certyfikatów, zostań w Thinkific i sprawdź płatność za rok.',
        en: 'Once Lucy confirms her email, she can print the plan and play the video underneath to see where to drill. If your students also need quizzes and certificates, check annual billing before leaving Thinkific.',
      },
      shot: { name: 'plan', alt: { pl: 'Plan PDF i film o wierceniu', en: 'PDF plan and drilling video' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer[0]);
        await serveLessons(r.page, { card: data.video });
        const plan = r.page.getByText(data.file, { exact: true }).first();
        await r.go(`/${locale}/p/${slug}`, plan);
        await r.look(plan);
        const card = r.page.getByRole('heading', { name: data.video }).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = card.locator('player-stack');
        await player.waitFor();
        await r.click(player);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [plan.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'), card], 12, 390);
      },
    },
  ],
};

async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#f6ead5"/>
<rect x="120" y="400" width="1040" height="130" rx="6" fill="#b87848"/><g fill="#402a1d"><circle cx="170" cy="465" r="13"/><circle cx="1110" cy="465" r="13"/></g>
<text x="640" y="330" font-family="Helvetica" font-size="96" font-weight="bold" fill="#512e19" text-anchor="middle">${card}</text></svg>`)).png().toFile(png);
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
