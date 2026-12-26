import { nameShop, phone } from './pytanie-do-klienta-przy-zakupie.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const buyer = 'adam@example.com';
const slug = 'portrait';
const cdn = 'https://portrait-school.b-cdn.net';
export default {
  data: {
    pl: { name: 'Portret w plenerze', shop: 'Szkoła portretu', videos: ['Światło pod drzewem', 'Ostrość na oczach', 'Rozmyte tło'], file: 'Ustawienia aparatu', about: 'Trzy nagrania i ściąga w PDF.' },
    en: { name: 'Outdoor portraits', shop: 'Portrait School', videos: ['Light under a tree', 'Focus on the eyes', 'Blur the background'], file: 'Camera settings', about: 'Three videos and a PDF cheat sheet.' },
  },
  async seed(db, { name, shop, videos, file, about }) {
    await nameShop(db, shop);
    const items = videos.map((title, order) => ({
      id: 'video-' + order, type: 'video_embed', title, order, is_active: true, config: { embed_url: cdn + '/' + order + '.webm' },
    }));
    items.push({ id: 'file-1', type: 'download_link', title: file, order: 3, is_active: true, config: { download_url: 'https://drive.google.com/uc?export=download&id=camera-settings', file_name: 'ISO.pdf' } });
    const { error } = await db.from('products').insert({ name, slug, price: 79, currency: 'USD', description: about, is_active: true,
      content_delivery_type: 'content', content_config: { content_items: items } });
    if (error) throw error;
  },
  steps: [
    {
      say: {
        pl: 'Czy do sprzedaży kursu fotografii potrzebuję Teachable? Zobacz, jak Adam kupuje kurs w Sellfie. Na telefonie widzi cenę i opis materiałów.',
        en: 'Do I need Teachable to sell a photography course? Here’s how Adam buys one in Sellf. He checks the price and description on his phone.',
      },
      shot: { name: 'course', alt: { pl: 'Kurs Portret w plenerze za 79 dolarów na stronie zakupu', en: 'Outdoor portraits at checkout for 79 dollars' } },
      async run(r, { data, locale }) {
        await phone(r.page, data.shop);
        const title = r.page.getByRole('heading', { name: data.name }).first();
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.page.goto('/' + locale + '/p/' + slug);
        await email.waitFor();
        await r.arrive(title);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await email.fill(buyer);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
        await email.fill('');
      },
    },
    {
      say: {
        pl: 'Podaje adres i płaci siedemdziesiąt dziewięć dolarów. Na pocztę dostaje link do logowania. Po zalogowaniu otwiera pierwsze nagranie o świetle.',
        en: 'He enters his email and pays seventy-nine dollars. A sign-in link lands in his inbox. Once signed in, he opens the first video about light.',
      },
      async run(r, { locale, data, m }) {
        await r.type(r.page.getByPlaceholder('you@example.com').first(), buyer);
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await buy(r.page, '/' + locale + '/p/' + slug, m, buyer, locale === 'pl' ? 'Adam Nowak' : 'Adam Smith');
        await signInBuyer(r, buyer);
        await serveLessons(r.page, data);
        const first = r.page.getByRole('heading', { name: data.videos[0] });
        await r.go('/' + locale + '/p/' + slug, first);
        await r.click(r.page.locator('player-stack').first());
      },
    },
    {
      say: {
        pl: 'Potem sprawdza, jak ustawić ostrość na oczach i rozmyć tło. Pod trzema filmami ma jeszcze plik z ustawieniami aparatu.',
        en: 'Next he learns how to focus on the eyes and blur the background. Below the three videos he finds a camera settings guide.',
      },
      async run(r, { data }) {
        for (const name of data.videos.slice(1)) await r.look(r.page.getByRole('heading', { name }));
      },
    },
    {
      say: {
        pl: 'Ściągę może pobrać na telefon i zabrać na spacer. Jeśli chcesz też sprawdzić wiedzę Adama w quizie i wystawić certyfikat, wybierz na przykład Moodle.',
        en: 'He can save the guide to his phone for a walk. If you also want to quiz Adam and issue a certificate, try Moodle.',
      },
      shot: { name: 'guide', alt: { pl: 'Ostatnie nagranie o tle i plik z ustawieniami aparatu', en: 'The final video about backgrounds and the camera settings file' } },
      async run(r, { data, m }) {
        const card = (name) => r.page.getByText(name, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        await r.look(card(data.file));
        await r.look(card(data.file).getByText(m('digitalContent.download'), { exact: true }));
        await r.look(r.page.getByRole('heading', { name: data.name }).first());
        await r.shot(this.shot.name, [card(data.videos[2]), card(data.file)], 10, 440);
      },
    },
  ],
};
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
/** A test card for the recording: our own drawing, encoded once per language. */
async function serveLessons(page, { videos }) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/lesson.png`;
  const webm = `${dir}/lesson.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#fef3c7"/>
<circle cx="980" cy="200" r="80" fill="#fbbf24"/><path d="M0 520C260 400 460 620 740 500S1100 440 1280 520V720H0z" fill="#0f766e"/>
<text x="640" y="330" font-family="Helvetica" font-size="96" font-weight="bold" fill="#1e293b" text-anchor="middle">${videos[0]}</text></svg>`)).png().toFile(png);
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
