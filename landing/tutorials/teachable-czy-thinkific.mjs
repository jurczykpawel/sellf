/** Film and picture of the post: the third way, a course of a recording and a file, as the student sees it. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'watercolour';
const buyer = 'anna@example.com';
const cdn = 'https://ola-lekcje.b-cdn.net';

export default {
  data: {
    pl: { currency: 'PLN', price: 149, name: 'Kurs akwareli: pierwsze pejzaże', about: 'Nagranie i karta ćwiczeń do pobrania.', video: 'Nagranie: niebo i horyzont', file: 'Karta ćwiczeń', card: 'Akwarela 1' },
    en: { currency: 'USD', price: 39, name: 'Watercolour course: first landscapes', about: 'A recording and a practice sheet to download.', video: 'Recording: sky and horizon', file: 'Practice sheet', card: 'Watercolour 1' },
  },

  async seed(db, { currency, price, name, about, video, file }) {
    const items = [
      { id: 'video-1', type: 'video_embed', title: video, order: 0, is_active: true, config: { embed_url: `${cdn}/lekcja.webm` } },
      { id: 'file-1', type: 'download_link', title: file, order: 1, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=practice-sheet', file_name: 'practice-sheet.pdf' } },
    ];
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: about, is_active: true, vat_rate: 23,
      content_delivery_type: 'content', content_config: { content_items: items } });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Teachable czy Thinkific dla kursu? Jeśli Twój kurs to same nagrania i pliki, jest też trzecia droga. Kursantka wchodzi na Twoją stronę i widzi nazwę, cenę oraz miejsce na e-mail.',
        en: 'Teachable or Thinkific for your course? If your course is just recordings and files, there is a third way. The student opens your page and sees the name, the price and a field for their email.',
      },
      async run(r, { locale, data }) {
        await serveLessons(r.page, data);
        await r.page.context().clearCookies({ name: /^sb-/ });
        // The course has no picture; its empty frame would fill half of the screen.
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
          document.adoptedStyleSheets = [sheet];
        });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.go(`/${locale}/p/${slug}`, title);
        await r.look(title);
        await r.look(r.page.getByPlaceholder('you@example.com').first());
      },
    },
    {
      say: {
        pl: 'Płaci kartą. Pieniądze idą na Twoje konto Stripe, a Sellf nie bierze prowizji od sprzedaży. Kursantka dostaje na e-mail link logowania.',
        en: 'They pay by card. The money goes to your Stripe account and Sellf takes no commission on the sale. The student gets a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu ma nagranie i plik na jednej stronie. Włącza film, a kartę ćwiczeń pobiera jednym kliknięciem.',
        en: 'Once signed in, they have the recording and the file on one page. They play the video and download the practice sheet with one click.',
      },
      shot: { name: 'krok-1-materialy', alt: { pl: 'Kupiony kurs: nagranie i plik do pobrania', en: 'The purchased course: a recording and a file to download' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const first = r.page.getByRole('heading', { name: data.video });
        await r.go(`/${locale}/p/${slug}`, first);
        const card = first.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const player = card.locator('player-stack');
        await player.waitFor();
        await r.click(player);
        await r.page.waitForTimeout(1500);
        const download = r.page.getByText(data.file, { exact: true }).first();
        await r.look(download);
        await r.shot(this.shot.name, [card, download.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 12, 390);
      },
    },
    {
      say: {
        pl: 'Osobno płacisz Stripe za kartę i kilka dolarów miesięcznie za serwer. Quizów, certyfikatów i postępu w lekcjach Sellf nie ma. Gdy są potrzebne, wybierz platformę kursową.',
        en: 'You pay Stripe for the card separately, plus a few dollars a month for a server. Sellf has no quizzes, certificates or lesson progress. If you need those, choose a course platform.',
      },
      async run(r, { locale, data }) {
        const title = r.page.getByRole('heading', { name: data.name });
        await r.go(`/${locale}/my-products`, title);
        await r.look(title.locator('xpath=ancestor::div[contains(@class,"rounded")][1]'));
      },
    },
  ],
};

/** A test card for the recording: our own drawing, encoded once per language. */
async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#dbeafe"/>
<circle cx="980" cy="200" r="80" fill="#fbbf24"/><path d="M0 520C260 400 460 620 740 500S1100 440 1280 520V720H0z" fill="#4ade80"/>
<text x="640" y="330" font-family="Helvetica" font-size="96" font-weight="bold" fill="#1e293b" text-anchor="middle">${card}</text></svg>`)).png().toFile(png);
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
