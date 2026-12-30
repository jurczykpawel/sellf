/** Film and pictures of the post: a weekend sale price on the middle option, then the choice page on a phone and the checkout. */
import sharp from 'sharp';
import { pion } from '../scripts/tutorial/pion.mjs';
import { scale, viewport } from '../scripts/tutorial/record.mjs';

const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;

const products = (rows) => rows.map(([slug, name, price, label, description, icon]) => ({ slug, name, price, label, description, icon }));

export default {
  data: {
    pl: {
      currency: 'PLN', group: 'Kurs zdjęć', slug: 'zdjecia-w-weekend', sale: '279', regular: '349',
      products: products([
        ['weekend-sam-kurs', 'Kurs zdjęć telefonem', 199, 'Sam kurs', 'Lekcje wideo o zdjęciach telefonem.', '📱'],
        ['weekend-kurs-cwiczenia', 'Kurs zdjęć z ćwiczeniami', 349, 'Kurs z ćwiczeniami', 'Lekcje oraz ćwiczenia do każdej z nich.', '📝'],
        ['weekend-kurs-rozmowa', 'Kurs zdjęć i rozmowa 1:1', 799, 'Kurs z rozmową 1:1', 'Lekcje, ćwiczenia i rozmowa o Twoich zdjęciach.', '💬'],
      ]),
    },
    en: {
      currency: 'USD', group: 'Photo course', slug: 'weekend-photo-course', sale: '69', regular: '89',
      products: products([
        ['weekend-course-only', 'Phone photography course', 49, 'Course only', 'Video lessons on taking photos with a phone.', '📱'],
        ['weekend-course-exercises', 'Photo course with exercises', 89, 'With exercises', 'The lessons plus an exercise for each one.', '📝'],
        ['weekend-course-call', 'Photo course and a 1:1 call', 199, 'With a 1:1 call', 'Lessons, exercises and a call about your photos.', '💬'],
      ]),
    },
  },

  async seed(db, { currency, group, slug, products: list }) {
    const { data, error } = await db.from('products').insert(list.map(({ slug, name, price, description, icon }) => ({
      slug, name, price, description, icon, currency, is_active: true, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: description }, order: 0, is_active: true }] },
    }))).select('id,slug');
    if (error) throw error;
    const added = await db.from('variant_groups').insert({ name: group, slug }).select('id').single();
    if (added.error) throw added.error;
    const links = await db.from('product_variant_groups').insert(list.map((item, i) => ({
      group_id: added.data.id, product_id: data.find((row) => row.slug === item.slug).id, variant_name: item.label, display_order: i, is_featured: i === 1,
    })));
    if (links.error) throw links.error;
  },

  steps: [
    {
      say: {
        pl: 'Jak na weekend obniżyć cenę jednego z trzech pakietów? Kuba w piątek otwiera edycję kursu z ćwiczeniami. W części Sprzedaż i rozliczenia wpisuje cenę promocyjną, dwieście siedemdziesiąt dziewięć złotych.',
        en: 'How do you lower one of three tiers for a weekend? On Friday Jake edits the course with exercises. Under Sales and settlement he types a Sale Price of sixty nine dollars.',
      },
      async run(r, { locale, data, m }) {
        const name = data.products[1].name;
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.click(edit, { wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.sales.title') }).first(), { wide: true });
        await r.type(r.page.locator('#sale_price'), data.sale);
      },
    },
    {
      say: {
        pl: 'W polu Koniec promocji wybiera niedzielę o dwudziestej i klika Aktualizuj produkt.',
        en: 'In Sale Ends he picks Sunday at eight in the evening and clicks Update Product.',
      },
      shot: { name: 'krok-1-pola', alt: { pl: 'Pola Cena promocyjna 279 i Koniec promocji w produkcie', en: 'The Sale Price 69 and Sale Ends fields on the product' } },
      async run(r, { m }) {
        const price = r.page.locator('#sale_price');
        const end = r.page.locator('input[type="datetime-local"]').filter({ visible: true }).first();
        await r.click(end, { act: () => end.fill(nextSunday()) });
        await r.page.addStyleTag({ content: '[role="dialog"] > div > div { max-height: none !important }' });
        await r.shot(this.shot.name, [price.locator('xpath=ancestor::div[label][1]'), end.locator('xpath=ancestor::div[label][1]')], 12, 440);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola otwiera ten sam link na telefonie. Przy środkowym pakiecie widzi przekreślone trzysta czterdzieści dziewięć złotych, nową cenę i napis Promocja kończy się, z datą.',
        en: 'Olivia opens the same link on her phone. The middle option shows eighty nine dollars crossed out, the new price and Sale ends with a date.',
      },
      shot: { name: 'krok-2-wybor', alt: { pl: 'Strona wyboru na telefonie z przekreśloną ceną 349 zł, ceną 279 zł i terminem', en: 'Choice page on a phone with $89 crossed out, $69 and the end time' } },
      async run(r, { locale, data, m }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const title = r.page.getByRole('heading', { name: m('variants.title') });
        await r.go(`/${locale}/v/${data.slug}`, title);
        const cards = data.products.map(({ label }) => r.page.getByRole('heading', { name: label, exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]'));
        await r.look(cards[1]);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, ...cards], 14, phone.width);
      },
    },
    {
      say: {
        pl: 'Klika Wybierz i w kasie ma tę samą kwotę, dwieście siedemdziesiąt dziewięć złotych. Po niedzieli cena wraca sama.',
        en: 'She clicks Select and checkout asks for the same sixty nine dollars. After Sunday the price goes back by itself.',
      },
      shot: { name: 'krok-3-kasa', alt: { pl: 'Kasa z kwotą 279 zł do zapłaty', en: 'Checkout asking for $69' } },
      async run(r, { m, data }) {
        const select = r.page.getByRole('main').getByRole('button', { name: m('variants.select'), exact: true }).nth(1);
        const total = r.page.getByTestId('order-summary-total');
        await r.click(select, { act: async () => { await select.click(); await total.waitFor({ timeout: 120_000 }); }, wide: true });
        const paid = await total.innerText();
        if (!paid.includes(data.sale)) throw new Error(`checkout total ${paid}`);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }).first(), total], 60, 440);
      },
    },
  ],
};

/** The coming Sunday at 20:00, in the form a date field takes. */
function nextSunday() {
  const day = new Date();
  day.setDate(day.getDate() + (7 - day.getDay() || 7));
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}T20:00`;
}

/** The film is 16:9: a phone-wide window stands in the middle of it, pictures for the text stay as the phone shows them. */
async function asPhone(r) {
  if (pion) return; // the vertical film is a phone already
  await r.page.setViewportSize(phone);
  const screenshot = r.page.screenshot.bind(r.page);
  r.page.screenshot = async (options) => {
    if (options?.clip || options?.fullPage) return screenshot(options);
    const input = await screenshot(options);
    const size = { width: viewport.width * scale, height: viewport.height * scale };
    return sharp({ create: { ...size, channels: 3, background: '#0f172a' } }).composite([{ input, left: left * scale, top: 0 }]).png().toBuffer();
  };
  const take = r.take;
  r.take = () => take().map((event) => (event.box ? { ...event, box: { ...event.box, x: event.box.x + left } } : event));
  const shot = r.shot;
  r.shot = async (...args) => {
    await shot.apply(r, args);
    await r.page.setViewportSize(phone);
  };
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
