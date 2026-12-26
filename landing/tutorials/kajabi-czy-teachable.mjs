/** Film and pictures of the post: the third way, one pottery course in Sellf, from the product page to the student's lessons. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

// Shown on screen as a Bunny Stream file; the film's browser answers it with a test card drawn here.
const cdn = 'https://ola-lekcje.b-cdn.net';

export default {
  data: {
    pl: { slug: 'ceramika', shop: 'Pracownia Oli', note: 'Pracownia Oli. Kurs w dwóch lekcjach.', name: 'Ceramika od zera', buyer: 'anna@example.com', buyerName: 'Anna Nowak', lessons: ['Lekcja 1: glina i narzędzia', 'Lekcja 2: pierwsza miska'], card: 'Lekcja 1' },
    en: { slug: 'pottery', shop: 'Olivia’s Studio', note: 'Olivia’s Studio. A course in two lessons.', name: 'Pottery from scratch', buyer: 'mia@example.com', buyerName: 'Mia Smith', lessons: ['Lesson 1: clay and tools', 'Lesson 2: your first bowl'], card: 'Lesson 1' },
  },

  async seed(db, { slug, shop, name, note, lessons }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({
      name, slug, price: 99, currency: 'USD', description: note, is_active: true, vat_rate: 23, content_delivery_type: 'content',
      content_config: { content_items: lessons.map((title, i) => ({ id: `lesson-${i + 1}`, type: 'video_embed', title, order: i, is_active: true, config: { embed_url: `${cdn}/lekcja-${i + 1}.webm` } })) },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: '„Gdzie kupię Twój kurs ceramiki?” Ola wysyła link do kursu w Sellfie. Na stronie widać nazwę, cenę dziewięćdziesiąt dziewięć dolarów i pole na e-mail.',
        en: '“Where can I buy your pottery course?” Olivia sends a link to her course in Sellf. The page shows the name, the ninety nine dollar price and an email field.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona kursu Ceramika od zera z ceną 99 dolarów', en: 'The Pottery from scratch course page with a $99 price' } },
      async run(r, { locale, data }) {
        await serveLessons(r.page, data);
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${data.slug}`, title);
        const email = r.page.getByPlaceholder('you@example.com').first();
        await email.waitFor();
        await r.look(title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
      },
    },
    {
      say: {
        pl: 'Kursantka płaci kartą, bez zakładania konta. Pieniądze idą na konto Stripe Oli, a kursantka dostaje na e-mail link logowania.',
        en: 'The student pays by card without creating an account. The money goes to Olivia’s Stripe account, and the student gets a sign-in link by email.',
      },
      async run(r, { locale, data, m }) {
        const sent = await buy(r.page, `/${locale}/p/${data.slug}`, m, data.buyer, data.buyerName);
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu widzi lekcje jedną pod drugą, klika odtwarzanie i ogląda.',
        en: 'Once signed in, she sees the lessons one under another, presses play and watches.',
      },
      shot: { name: 'krok-2-lekcje', alt: { pl: 'Lekcja kursu ceramiki w odtwarzaczu kursantki', en: 'A pottery lesson in the student’s player' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, data.buyer);
        const first = r.page.getByRole('heading', { name: data.lessons[0] });
        await r.go(`/${locale}/p/${data.slug}`, first);
        const card = first.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = card.locator('player-stack');
        await player.waitFor();
        await r.click(player, { wide: true });
        await r.page.waitForTimeout(1500);
        await r.look(card);
        const size = r.page.viewportSize();
        await r.page.setViewportSize({ width: 390, height: 800 });
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await r.page.waitForTimeout(1000);
        const png = await card.screenshot({ animations: 'disabled' });
        await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/kajabi-czy-teachable/${locale}/${this.shot.name}.webp`));
        await r.page.setViewportSize(size);
      },
    },
    {
      say: {
        pl: 'Ola płaci Stripe za obsługę karty i kilka dolarów za serwer, a VAT rozlicza sama. Abonamentu ani prowizji Sellfa nie ma.',
        en: 'Olivia pays Stripe for card processing and a few dollars for a server, and handles tax herself. Sellf charges no subscription and no commission.',
      },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.buyer);
        await row.getByText(m('admin.payments.transactions.statuses.completed'), { exact: true }).waitFor({ timeout: 60_000 });
        await r.look(row);
      },
    },
  ],
};

/** A test card for the lessons: our own drawing, encoded once per language. */
async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/pottery.png`;
  const webm = `${dir}/pottery.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#292524"/>
<text x="640" y="220" font-family="Helvetica" font-size="110" font-weight="bold" fill="#fff" text-anchor="middle">${card}</text>
<path d="M400 340 H880 C880 520 780 620 640 620 C500 620 400 520 400 340 Z" fill="#c2703d"/><ellipse cx="640" cy="340" rx="240" ry="46" fill="#e7a977"/></svg>`)).png().toFile(png);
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

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
