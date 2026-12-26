/** Film and pictures of the post: the third way seen by the buyer, a course with a workbook added at checkout and a video lesson. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'candles';
const addon = 'workbook';
const buyer = 'anna@example.com';
// Shown on screen as a Bunny Stream file; the film's browser answers it with a card drawn here.
const cdn = 'https://marta-lekcje.b-cdn.net';

export default {
  data: {
    pl: { name: 'Świece sojowe w domu', about: 'Lekcje wideo: od doboru wosku po gotową świecę.', lesson: 'Lekcja 1: dobór wosku', book: 'Zeszyt ćwiczeń z recepturami', bump: 'Dodaj zeszyt ćwiczeń', bumpText: 'Receptury i miejsce na notatki.', card: 'Lekcja 1' },
    en: { name: 'Soy candles at home', about: 'Video lessons: from choosing wax to a finished candle.', lesson: 'Lesson 1: choosing the wax', book: 'Recipe workbook', bump: 'Add the workbook', bumpText: 'Recipes and room for your notes.', card: 'Lesson 1' },
  },

  async seed(db, { name, about, lesson, book, bump, bumpText }) {
    const product = (row, item) => ({ currency: 'PLN', is_active: true, vat_rate: 23, content_delivery_type: 'content', content_config: { content_items: [{ order: 0, is_active: true, ...item }] }, ...row });
    const { data, error } = await db.from('products').insert([
      product({ name, slug, price: 299, description: about, icon: '🕯️' }, { id: 'lesson-1', type: 'video_embed', title: lesson, config: { embed_url: `${cdn}/lekcja-1.webm` } }),
      product({ name: book, slug: addon, price: 79, description: bumpText, icon: '📒' }, { id: 'file', type: 'download_link', title: 'PDF', config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5/view', file_name: 'workbook.pdf' } }),
    ]).select('id,slug');
    if (error) throw error;
    const id = (value) => data.find((row) => row.slug === value).id;
    const added = await db.from('order_bumps').insert({ main_product_id: id(slug), bump_product_id: id(addon), bump_price: 49, bump_title: bump, bump_description: bumpText, is_active: true });
    if (added.error) throw added.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać kurs bez prowizji od każdej sprzedaży? Marta uczy robić świece i ma kurs za dwieście dziewięćdziesiąt dziewięć złotych. Tak widzi go klientka.',
        en: 'How do you sell a course without a commission on every sale? Marta teaches candle making and has a course for two hundred and ninety nine złoty. This is what a buyer sees.',
      },
      shot: { name: 'krok-1-strona', alt: { pl: 'Strona kursu o świecach z ceną 299 zł i dodatkiem do zaznaczenia', en: 'The candle course page with a 299 zł price and an add-on to tick' } },
      async run(r, { locale, data }) {
        await serveLessons(r.page, data);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${slug}`, title);
        await r.look(title);
        const offer = card(r.page.getByRole('button', { name: data.bump }));
        await r.look(offer);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, offer], 8, 440);
      },
    },
    {
      say: {
        pl: 'Przed płatnością może dorzucić zeszyt ćwiczeń z recepturami za czterdzieści dziewięć złotych. Klika i suma od razu rośnie.',
        en: 'Before paying she can add a workbook with recipes for forty nine złoty. One click, and the total goes up.',
      },
      shot: { name: 'krok-2-dodatek', alt: { pl: 'Koszyk z zeszytem ćwiczeń i sumą 348 zł', en: 'The checkout with the workbook added and a total of 348 zł' } },
      async run(r, { data }) {
        const offer = r.page.getByRole('button', { name: data.bump });
        await r.click(offer, { wide: true });
        const total = r.page.getByTestId('order-summary-total');
        await r.look(total.locator('xpath=..'));
        await r.shot(this.shot.name, [card(offer), total.locator('xpath=..')], 8, 440);
      },
    },
    {
      say: {
        pl: 'Wpisuje e-mail i kartę, potem płaci. Pieniądze trafiają na konto Stripe Marty, a klientka dostaje link logowania.',
        en: 'She types her email and card, then pays. The money goes to Marta’s Stripe account, and the buyer gets a sign-in link.',
      },
      async run(r, { m }) {
        await r.type(r.page.getByPlaceholder('you@example.com').first(), buyer);
        await r.type(r.page.getByPlaceholder(/Kowalski|Doe|Smith/), 'Anna Nowak');
        const card = r.page.frameLocator('iframe[src*="elements-inner-payment"]');
        for (const [field, value] of [['number', '4242424242424242'], ['expiry', '1234'], ['cvc', '123']]) {
          const input = card.locator(`input[name="${field}"]`);
          await r.click(input, { act: () => input.fill(value) });
        }
        const pay = r.page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu otwiera lekcję wideo i ogląda ją, kiedy tylko chce, także jeszcze raz. Nie ma tu quizów ani certyfikatów, ale na prosty kurs to wystarczy.',
        en: 'Once signed in she opens the video lesson and watches when it suits her. There are no quizzes or certificates, but for a simple course that is enough.',
      },
      shot: { name: 'krok-3-lekcja', alt: { pl: 'Kupiony kurs z lekcją w odtwarzaczu', en: 'The purchased course with a lesson in the player' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const heading = r.page.getByRole('heading', { name: data.lesson });
        await r.go(`/${locale}/p/${slug}`, heading);
        const box = heading.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = box.locator('player-stack');
        await player.waitFor();
        await r.click(player, { wide: true });
        await r.page.waitForTimeout(1500);
        await r.look(box);
        await r.shot(this.shot.name, [box], 8, 440);
      },
    },
  ],
};

/** The panel around an element, so a picture is never cut in the middle of a line. */
const card = (target) => target.first().locator('xpath=ancestor::div[contains(@class,"rounded")][1]');

/** A card for the lesson: our own drawing, encoded once per language. */
async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/candle-lesson.png`;
  const webm = `${dir}/candle-lesson.webm`;
  const candles = [420, 640, 860].map((x, i) => `<rect x="${x - 60}" y="${420 + i * 20}" width="120" height="${200 - i * 20}" rx="14" fill="#fde68a"/><path d="M${x} ${330 + i * 20}q30 45 0 70q-30 -25 0 -70" fill="#f59e0b"/>`).join('');
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#3b1d0f"/>
<text x="640" y="220" font-family="Helvetica" font-size="100" font-weight="bold" fill="#fff" text-anchor="middle">${card}</text>${candles}</svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(`${cdn}/**`, (route) => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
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
