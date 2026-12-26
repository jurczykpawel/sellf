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
    pl: { currency: 'PLN', price: 99, shop: 'Akwarele Oli', name: 'Kurs akwareli: pierwsze pejzaże', about: 'Nagranie i karta ćwiczeń do pobrania.', video: 'Nagranie: zachód słońca', file: 'Karta ćwiczeń', card: 'Zachód słońca' },
    en: { currency: 'PLN', price: 99, shop: 'Olivia’s Studio', name: 'Watercolour course: first landscapes', about: 'A recording and a practice sheet to download.', video: 'Recording: sunset', file: 'Practice sheet', card: 'Sunset' },
  },

  async seed(db, { currency, price, name, about, video, file, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }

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
        pl: 'Shoper czy Shopify do sprzedaży kursu za dziewięćdziesiąt dziewięć złotych? Przy trzydziestu zakupach miesięcznie przez Blik w pierwszym roku najmniej zapłacisz w Shoperze.',
        en: 'Shoper or Shopify for a course priced at ninety-nine Polish złoty? With thirty BLIK payments a month, Shoper costs the least in the first year.',
      },
      shot: { name: 'krok-1-kurs', alt: { pl: 'Kurs akwareli za 99 zł i pole na adres e-mail', en: 'Watercolour course for 99 PLN and the email field' } },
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
        const field = r.page.getByPlaceholder('you@example.com').first();
        await r.look(field);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, field], 60, 440);
      },
    },
    {
      say: {
        pl: 'Od drugiego roku taniej wychodzi Shopify. A tak wygląda zakup we własnym sklepie Oli w Sellfie. Po wpłacie kursantka dostaje link mailem.',
        en: 'Shopify costs less from year two. Here’s what buying from Olivia’s own Sellf store looks like. After payment the student gets a link by email.',
      },
      async run(r, { locale, m }) {
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu włącza lekcję o malowaniu zachodu słońca. Tuż pod filmem ma kartę ćwiczeń do wydrukowania.',
        en: 'Once signed in, she plays the lesson on painting a sunset. Her printable worksheet is just below the video.',
      },
      shot: { name: 'krok-2-materialy', alt: { pl: 'Kupiony kurs: nagranie i plik do pobrania', en: 'The purchased course: a recording and a file to download' } },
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
        pl: 'Do kursu wróci z listy swoich produktów. Przez dwa lata Ola wyda najmniej na własny sklep. Musi tylko zainstalować go na swoim serwerze.',
        en: 'She can return to the course from her purchases. Over two years Olivia pays the least with her own store. She needs to install it on her server.',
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
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#ffe5cd"/>
<circle cx="980" cy="200" r="80" fill="#fbbf24"/><path d="M0 520C260 400 460 620 740 500S1100 440 1280 520V720H0z" fill="#627b86"/>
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
