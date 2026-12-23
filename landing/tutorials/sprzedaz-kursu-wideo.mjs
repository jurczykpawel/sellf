/** Film and pictures of the post: selling a video course (a video on the product, then what the student watches). */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const slug = 'guitar';
const buyer = 'anna@example.com';
// Shown on screen as a Bunny Stream file; the film's browser answers it with a test card drawn here.
const cdn = 'https://marek-lekcje.b-cdn.net';

const lesson = (id, title, order) => ({
  id: `lesson-${id}`, type: 'video_embed', title, order, is_active: true, config: { embed_url: `${cdn}/lekcja-${id}.webm` },
});

export default {
  data: {
    pl: { currency: 'PLN', price: 199, name: 'Kurs gitary: pierwsze piosenki', lessons: ['Lekcja 1: trzymanie gitary', 'Lekcja 2: pierwsze chwyty', 'Lekcja 3: pierwsze bicie'], card: 'Lekcja 1' },
    en: { currency: 'USD', price: 49, name: 'Guitar course: first songs', lessons: ['Lesson 1: holding the guitar', 'Lesson 2: first chords', 'Lesson 3: first strumming'], card: 'Lesson 1' },
  },

  async seed(db, { currency, price, name, lessons }) {
    const { error } = await db.from('products').insert({
      name, slug, price, currency, description: name, is_active: true, vat_rate: 23,
      content_delivery_type: 'content',
      content_config: { content_items: lessons.slice(0, 2).map((title, i) => lesson(i + 1, title, i)) },
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Masz nagrane lekcje gry na gitarze. Jak sprzedać je jako kurs na własnej stronie? Otwórz produkt, a w nim sekcję Co dostaje klient.',
        en: 'You have recorded guitar lessons. How do you sell them as a course on your own website? Edit the product and open What the buyer gets.',
      },
      async run(r, { locale, data, m }) {
        await serveLessons(r.page, data);
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'Dwie lekcje już tu są. Dodaj trzecią: wpisz tytuł i wklej adres filmu. Sellf odtwarza nagrania z YouTube, Vimeo, Bunny i innych platform.',
        en: 'Two lessons are already here. Add the third: type a title and paste the address of the video. Sellf plays recordings from YouTube, Vimeo, Bunny and other platforms.',
      },
      shot: { name: 'krok-1-lekcja', alt: { pl: 'Element treści w produkcie: tytuł lekcji i adres filmu', en: 'A content item of the product: lesson title and video address' } },
      async run(r, { locale, data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const title = r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last();
        await r.type(title, data.lessons[2]);
        const url = r.page.locator('#content_url_2');
        await r.type(url, `${cdn}/lekcja-3.webm`);
        await url.blur();
        await shootStacked(r, this.shot.name, title.locator('..'), locale);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'Kursantka płaci kartą na stronie produktu. Pieniądze idą na Twoje konto Stripe, a ona dostaje na e-mail link logowania.',
        en: 'The student pays by card on the product page. The money goes to your Stripe account, and they get a sign-in link by email.',
      },
      async run(r, { locale, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        await r.buy(slug, { locale, pay: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`), offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Po zalogowaniu widzi swoje lekcje, jedną pod drugą. Klika odtwarzanie i ogląda.',
        en: 'Once signed in, they see the lessons one under another. They press play and watch.',
      },
      shot: { name: 'krok-2-kursant', alt: { pl: 'Kupiony kurs z lekcją w odtwarzaczu', en: 'The purchased course with a lesson in the player' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const first = r.page.getByRole('heading', { name: data.lessons[0] });
        await r.go(`/${locale}/p/${slug}`, first);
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
        await save(card, this.shot.name, locale);
        await r.page.setViewportSize(size);
      },
    },
  ],
};

/** A test card for the lessons: our own drawing, encoded once per language. */
async function serveLessons(page, { card }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  const strings = [0, 1, 2, 3, 4, 5].map((i) => `<path d="M340 ${420 + i * 36}H940" stroke="#94a3b8" stroke-width="3"/>`).join('');
  const frets = [0, 1, 2, 3, 4].map((i) => `<path d="M${340 + i * 150} 420V600" stroke="#cbd5e1" stroke-width="6"/>`).join('');
  const dots = [[415, 456], [565, 492], [565, 528]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17" fill="#f59e0b"/>`).join('');
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#0f172a"/>
<text x="640" y="260" font-family="Helvetica" font-size="110" font-weight="bold" fill="#fff" text-anchor="middle">${card}</text>${strings}${frets}${dots}</svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(`${cdn}/**`, (route) => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
}

/** The material's row stacked like on a phone: as one line it is a strip too small to read in the text. */
async function shootStacked(r, name, row, locale) {
  const size = r.page.viewportSize();
  await r.page.setViewportSize({ width: size.width, height: 1400 });
  const style = await row.evaluate((el) => {
    const before = el.style.cssText;
    el.style.cssText = 'display:flex;flex-direction:column;align-items:stretch;gap:8px;width:340px;padding:12px';
    el.scrollIntoView({ block: 'center' });
    return before;
  });
  await save(row, name, locale);
  await row.evaluate((el, css) => (el.style.cssText = css), style);
  await r.page.setViewportSize(size);
}

async function save(target, name, locale) {
  const png = await target.screenshot({ animations: 'disabled' });
  await sharp(png).webp({ quality: 86 }).toFile(resolve(import.meta.dirname, `../public/assets/blog/sprzedaz-kursu-wideo/${locale}/${name}.webp`));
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
