/** Film and pictures of the post: three products joined into a variant group, then the choice page on a phone and the checkout. */
import sharp from 'sharp';
import { pion } from '../scripts/tutorial/pion.mjs';
import { scale, viewport } from '../scripts/tutorial/record.mjs';

const phone = { width: 390, height: viewport.height };
const left = (viewport.width - phone.width) / 2;
const products = (rows) => rows.map(([slug, name, price, label, description, icon]) => ({ slug, name, price, label, description, icon }));

export default {
  data: {
    pl: {
      currency: 'PLN', group: 'Kurs zdjęć', slug: 'kurs-zdjec', price: '349',
      products: products([
        ['sam-kurs', 'Kurs zdjęć telefonem', 199, 'Sam kurs', 'Lekcje wideo o zdjęciach telefonem.', '📱'],
        ['kurs-cwiczenia', 'Kurs zdjęć z ćwiczeniami', 349, 'Kurs z ćwiczeniami', 'Lekcje oraz ćwiczenia do każdej z nich.', '📝'],
        ['kurs-rozmowa', 'Kurs zdjęć i rozmowa 1:1', 799, 'Kurs z rozmową 1:1', 'Lekcje, ćwiczenia i rozmowa o Twoich zdjęciach.', '💬'],
      ]),
    },
    en: {
      currency: 'USD', group: 'Photo course', slug: 'photo-course', price: '89',
      products: products([
        ['course-only', 'Phone photography course', 49, 'Course only', 'Video lessons on taking photos with a phone.', '📱'],
        ['course-exercises', 'Photo course with exercises', 89, 'With exercises', 'The lessons plus an exercise for each one.', '📝'],
        ['course-call', 'Photo course and a 1:1 call', 199, 'With a 1:1 call', 'Lessons, exercises and a call about your photos.', '💬'],
      ]),
    },
  },

  async seed(db, { currency, products: list }) {
    const { error } = await db.from('products').insert(list.map(({ slug, name, price, description, icon }) => ({
      slug, name, price, description, icon, currency, is_active: true, vat_rate: 23, content_delivery_type: 'content',
      content_config: { content_items: [{ id: 'text', type: 'markdown_text', title: name, config: { markdown: description }, order: 0, is_active: true }] },
    })));
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak pokazać trzy wersje kursu pod jednym linkiem? Kuba ma już trzy gotowe produkty. W panelu otwiera Warianty i klika Utwórz grupę wariantów.',
        en: 'How do you show three versions of a course under one link? Jake already has three finished products. In the panel he opens Variants and clicks Create Variant Group.',
      },
      async run(r, { locale, m }) {
        const create = r.page.getByRole('button', { name: m('admin.variantsPage.createGroup') }).first();
        await r.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        const heading = r.page.getByRole('heading', { name: m('admin.variantsPage.title') });
        await r.go(`/${locale}/dashboard/variants`, heading);
        // On the film's low screen the dialog would leave the product lists almost no room.
        await r.page.addStyleTag({ content: '[data-testid="variant-group-modal"]{max-height:none!important}[data-testid="variant-group-modal"] .overflow-hidden,[data-testid="variant-group-modal"] .overflow-y-auto{overflow:visible!important}' });
        await r.click(create, { wide: true });
      },
    },
    {
      say: {
        pl: 'Wpisuje nazwę grupy i wybiera trzy produkty. Każdemu daje krótką etykietę, a środkowy wyróżnia gwiazdką.',
        en: 'He types a name for the group and picks the three products. Each gets a short label, and he marks the middle one with a star.',
      },
      shot: {
        name: 'krok-1-grupa',
        alt: { pl: 'Formularz grupy wariantów z trzema produktami, etykietami i gwiazdką przy środkowym', en: 'Variant group form with three products, their labels and a star on the middle one' },
      },
      async run(r, { data, m }) {
        const modal = r.page.getByTestId('variant-group-modal');
        await r.type(modal.getByPlaceholder(m('admin.variantsPage.groupNamePlaceholder')), data.group);
        for (const { name } of data.products) {
          const row = modal.locator('.cursor-pointer').filter({ has: r.page.getByText(name, { exact: true }) });
          await row.waitFor({ state: 'attached' });
          // On a phone every pick switches to the list of picked products.
          if (!(await row.isVisible())) await r.click(modal.getByRole('button', { name: new RegExp(`^${m('admin.variantsPage.addProducts')} \\(`) }));
          await r.click(row);
        }
        const items = modal.getByTestId('selected-product-item');
        for (const [i, { label }] of data.products.entries()) await r.type(items.nth(i).getByRole('textbox'), label);
        await r.click(items.nth(1).locator(`button[title="${m('admin.variantsPage.setFeatured')}"]`));
        await r.shot(this.shot.name, [modal], 0, 440);
      },
    },
    {
      say: {
        pl: 'Potem zapisuje grupę, kopiuje gotowy link i wysyła go klientom, na przykład w newsletterze.',
        en: 'Then he saves the group, copies the link and sends it to buyers.',
      },
      async run(r, { m }) {
        const modal = r.page.getByTestId('variant-group-modal');
        const submit = modal.locator('button[type="submit"]');
        await r.click(submit, { act: async () => { await submit.click(); await modal.waitFor({ state: 'detached', timeout: 60_000 }); }, wide: true });
        const copy = r.page.locator(`button[title="${m('admin.variantsPage.copyLink')}"]`).first();
        await r.click(copy, { wide: true });
      },
    },
    {
      say: {
        pl: 'Klient otwiera link na telefonie i widzi trzy opcje, jedną pod drugą, każdą z ceną i krótkim opisem. Środkowa ma napis Najpopularniejsze.',
        en: 'On a phone the buyer sees three options with price and description. The middle one says Most Popular.',
      },
      shot: {
        name: 'krok-2-wybor',
        alt: { pl: 'Strona wyboru na telefonie: trzy opcje z cenami, środkowa wyróżniona', en: 'The choice page on a phone: three options with prices, the middle one highlighted' },
      },
      async run(r, { locale, data, m }) {
        await asPhone(r);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        const title = r.page.getByRole('heading', { name: m('variants.title') });
        await r.go(`/${locale}/v/${data.slug}`, title);
        const cards = data.products.map(({ label }) => r.page.getByRole('heading', { name: label, exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]'));
        for (const card of cards) await r.look(card);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, ...cards], 14, phone.width);
      },
    },
    {
      say: {
        pl: 'Klika Wybierz i trafia do zwykłej kasy, z ceną trzysta czterdzieści dziewięć złotych. Trzy opcje, jeden link.',
        en: 'They click Select and land on the normal checkout, with the price of eighty nine dollars. Three options, one link.',
      },
      async run(r, { m, data }) {
        const select = r.page.getByRole('main').getByRole('button', { name: m('variants.select'), exact: true }).nth(1);
        const total = r.page.getByTestId('order-summary-total');
        await r.click(select, { act: async () => { await select.click(); await total.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
  ],
};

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
