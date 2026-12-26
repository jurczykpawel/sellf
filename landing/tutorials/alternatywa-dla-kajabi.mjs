import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buy } from './skad-przychodza-kupujacy.mjs';

export async function nameShop(db, shop) {
  const values = { shop_name: shop };
  const { data, error } = await db.from('shop_config').update(values).not('id', 'is', null).select('id');
  if (error) throw error;
  if (!data.length) await db.from('shop_config').insert(values).throwOnError();
}

export async function editProduct(r, { data, locale, m }) {
  const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
  await r.go(`/${locale}/dashboard/products`, edit);
  await r.page.addStyleTag({ content: '.sf-modal-overlay > div > div { zoom: .7; height: 128vh !important; max-height: none !important }' });
  await r.page.evaluate(() => {
    new MutationObserver(() => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return;
      const walk = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (node.data.includes(location.origin)) node.data = node.data.replaceAll(location.origin, 'https://shop.example.com');
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await r.click(edit, { wide: true });
  await r.page.locator('#name').waitFor();
}

export async function section(r, m, id) {
  await r.click(r.page.getByRole('button', { name: m(`admin.products.form.sections.${id}.title`) }).first(), { wide: true });
}

export async function addItem(r, m, title, url, download = true) {
  await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
  const item = r.page.getByTestId('content-item').last();
  if (download) await r.select(item.getByRole('combobox', { name: m('admin.products.form.contentType') }), 'download_link');
  await r.type(item.getByPlaceholder(m('admin.products.form.title'), { exact: true }), title);
  const field = item.locator('input[id^="content_url_"]');
  await r.type(field, url);
  await field.blur();
  await r.look(item);
}

export async function saveProduct(r, m) {
  const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
  await r.click(save, { wide: true, act: async () => {
    await save.click();
    await save.waitFor({ state: 'detached' });
  } });
}

const video = 'https://stitches.b-cdn.net/first-stitch.webm';

export default {
  data: {
    pl: { name: 'Haft od podstaw', shop: 'Pracownia Ewy', slug: 'haft', lesson: 'Pierwszy ścieg', file: 'Arkusz wzorów', buyer: 'zofia@example.com', buyerName: 'Zofia Nowak' },
    en: { name: 'Embroidery Basics', shop: 'Eve’s Studio', slug: 'embroidery', lesson: 'First stitch', file: 'Pattern sheet', buyer: 'lucy@example.com', buyerName: 'Lucy Smith' },
  },
  async seed(db, { name, shop, slug, lesson, file }) {
    await nameShop(db, shop);
    await db.from('products').insert({
      name, slug, price: 59, currency: 'USD', is_active: true, description: `${shop}. ${lesson} + ${file}.`,
      content_delivery_type: 'content', content_config: { content_items: [] },
    }).throwOnError();
  },
  steps: [
    {
      say: {
        pl: 'Czy muszę płacić za całe Kajabi, żeby sprzedać jedno nagranie i arkusz wzorów? Ewa uczy haftu. Ma już stronę i sprzedaje na niej kurs za pięćdziesiąt dziewięć dolarów.',
        en: 'Do I need to pay for all of Kajabi to sell one recording and a pattern sheet? Eve teaches embroidery. She already has a website where she sells her course for fifty nine dollars.',
      },
      async run(r, ctx) {
        await r.page.addInitScript(() => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync('div.aspect-video.bg-sf-accent-soft {display:none!important}');
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        });
        await editProduct(r, ctx);
        await section(r, ctx.m, 'delivery');
      },
    },
    {
      say: {
        pl: 'W Sellfie otwiera produkt i wkleja adres nagrania. Na filmie pokazuje, jak zrobić pierwszy ścieg.',
        en: 'In Sellf she opens the product and pastes the video link. The recording shows how to make the first stitch.',
      },
      async run(r, { m, data }) {
        await addItem(r, m, data.lesson, video, false);
      },
    },
    {
      say: {
        pl: 'Pod spodem dodaje link do arkusza. Zapisuje zmiany. A gdzie wysyła newsletter? Maile i społeczność zostają w osobnym narzędziu.',
        en: 'Below the video she adds a link to the patterns and saves her changes. She keeps email and her community in a separate tool.',
      },
      async run(r, { m, data }) {
        await addItem(r, m, data.file, 'https://drive.google.com/file/d/1aB2c3D4e5/view');
        await saveProduct(r, m);
      },
    },
    {
      say: {
        pl: 'A tak wygląda strona po zakupie. Kursantka może pobrać wzory i od razu obejrzeć, jak Ewa prowadzi igłę.',
        en: 'Here’s what the student sees after paying. She can download the patterns and watch Eve guide the needle on the same page.',
      },
      shot: { name: 'materials', alt: { pl: 'Nagranie pierwszego ściegu i arkusz wzorów na stronie kursantki', en: 'First stitch video and pattern sheet on the student’s page' } },
      async run(r, { data, locale, m }) {
        const path = `/${locale}/p/${data.slug}`;
        await r.page.context().clearCookies({ name: /^sb-/ });
        await buy(r.page, path, m, data.buyer, data.buyerName);
        await signInBuyer(r, data.buyer);
        await serveLesson(r.page, data.lesson);
        const block = title => r.page.getByText(title, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
        const lesson = block(data.lesson);
        const file = block(data.file);
        await r.go(path, lesson);
        const player = lesson.locator('player-stack');
        await player.waitFor();
        await r.click(player, { wide: true });
        await r.page.waitForTimeout(1500);
        await r.look(lesson);
        await r.look(file);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [lesson, file], 12, 390);
      },
    },
  ],
};

/** A test card for the lessons: our own drawing, encoded once per language. */
async function serveLesson(page, card) {
  const dir = resolve(import.meta.dirname, '../artifacts/tutorial');
  mkdirSync(dir, { recursive: true });
  const png = `${dir}/embroidery.png`;
  const webm = `${dir}/embroidery.webm`;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#292524"/>
<text x="640" y="220" font-family="Helvetica" font-size="110" font-weight="bold" fill="#fff" text-anchor="middle">${card}</text>
<path d="M250 460H1030" stroke="#f59e85" stroke-width="24" stroke-linecap="round" stroke-dasharray="50 50"/><path d="M880 460L1080 290" stroke="white" stroke-width="10"/></svg>`)).png().toFile(png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', png, '-t', '30', '-r', '10', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', webm]);
  const body = readFileSync(webm);
  await page.context().route(video, (route) => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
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
