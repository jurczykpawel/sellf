/** Film and pictures of the post: the seller switches maintenance mode on, changes a price, switches it off; the buyer watches from a phone. */
import sharp from 'sharp';
import { pion } from '../scripts/tutorial/pion.mjs';

let shop;

export default {
  data: {
    pl: { slug: 'planer-tygodniowy', currency: 'PLN', price: '29', newPrice: '35', shown: '35,00', name: 'Planer tygodniowy', shop: 'Planery Tomka', note: 'Zmieniam ceny i pliki. Wracamy o 23:00.' },
    en: { slug: 'weekly-planner', currency: 'USD', price: '9', newPrice: '11', shown: '11.00', name: 'Weekly planner', shop: 'Tom’s Planners', note: 'Updating prices and files. Back at 11 pm UTC.' },
  },

  async seed(db, { slug, currency, price, name, shop: shopName }) {
    shop = db;
    const named = await db.from('shop_config').update({ shop_name: shopName }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({ name, slug, price: Number(price), currency, description: name, is_active: true, content_delivery_type: 'content', content_config: { content_items: [] } });
    if (error) throw error;
  },

  // The next films use the same stack: the break must be off even when the recording fails.
  async close() {
    await shop?.from('maintenance_mode').update({ enabled: false, message: null, expected_end_at: null }).eq('id', true);
  },

  steps: [
    {
      say: {
        pl: 'Tomek sprzedaje planery w PDF i wieczorem zmienia dwanaście produktów. Otwiera Ustawienia, a w nich zakładkę System.',
        en: 'Tom sells PDF planners and tonight is changing twelve products. He opens Settings, then the System tab.',
      },
      async run(r, { locale, m }) {
        // The page must show the same clock as the maintenance page: Warsaw in Polish, UTC in English.
        if (locale === 'en') await r.page.addInitScript(utcClock);
        const title = r.page.getByRole('heading', { name: m('settings.maintenance.title'), exact: true });
        await r.go(`/${locale}/dashboard/settings?tab=system`, title);
        await r.look(title);
      },
    },
    {
      say: {
        pl: 'W polu Komunikat dla odwiedzających pisze, co robi. Jako przewidywany koniec wybiera dwudziestą trzecią i klika Włącz przerwę w działaniu.',
        en: 'He fills in Note for visitors, sets the expected end to eleven p.m. and clicks Turn on maintenance mode.',
      },
      shot: { name: 'krok-1-ustawienie', alt: { pl: 'Przerwa w działaniu z komunikatem i przewidywanym końcem o 23:00', en: 'Maintenance mode with a message and the expected end at 11 pm' } },
      async run(r, { data, m }) {
        const section = r.page.getByTestId('maintenance-settings');
        const message = section.locator('textarea');
        const end = section.locator('input[type="datetime-local"]');
        const save = section.getByRole('button', { name: m('settings.maintenance.turnOn'), exact: true });
        await r.type(message, data.note);
        await r.click(end, { act: async () => { await end.fill(await tonight(r.page)); } });
        await r.shot(this.shot.name, [message.locator('xpath=..'), end.locator('xpath=..'), save], 14, 500);
        await r.click(save, { act: async () => { await save.click(); await section.getByRole('button', { name: m('settings.maintenance.turnOff'), exact: true }).waitFor(); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola otwiera sklep na telefonie. Widzi Przerwę techniczną, komunikat Tomka i godzinę powrotu.',
        en: 'Olivia opens the shop on her phone. She sees Down for maintenance, Tom’s note and the return time.',
      },
      shot: { name: 'krok-2-przerwa', alt: { pl: 'Telefon ze stroną przerwy technicznej i godziną powrotu', en: 'Phone showing the maintenance page and the expected return time' } },
      async run(r, { locale, data }) {
        // The proxy caches the switch for 5 s.
        await r.page.waitForTimeout(6000);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const heading = r.page.getByRole('heading', { level: 1 });
        await phone(r, async () => {
          await r.page.goto(`/${locale}/p/${data.slug}`);
          // A static page with no React: nothing to hydrate.
          // Smaller, so the return time stays inside the 16:9 frame.
          await r.page.addStyleTag({ content: 'main { zoom: .8 }' });
          await r.look(heading);
          await r.shot(this.shot.name, [heading, r.page.locator('.when')], 24, 390);
        });
      },
    },
    {
      say: {
        pl: 'Tomek zmienia cenę planera tygodniowego z dwudziestu dziewięciu na trzydzieści pięć złotych i zapisuje.',
        en: 'Tom changes the price of the weekly planner from nine to eleven dollars and saves.',
      },
      async run(r, { locale, data, m, signIn }) {
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.page.addStyleTag({ content: '@media (min-width: 700px) { .sf-modal-overlay > div > div { zoom: .7; height: 128vh !important; max-height: none !important } }' });
        await r.click(edit, { wide: true });
        const price = r.page.locator('input#price');
        await r.type(price, data.newPrice);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Sklep nie otworzy się sam. Gdy wszystko jest gotowe, Tomek klika Wyłącz przerwę w działaniu.',
        en: 'The shop will not reopen on its own. When ready, Tom clicks Turn off maintenance mode.',
      },
      async run(r, { locale, m }) {
        const off = r.page.getByRole('button', { name: m('settings.maintenance.turnOff'), exact: true });
        await r.go(`/${locale}/dashboard/settings?tab=system`, off);
        await r.click(off, { act: async () => { await off.click(); await off.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Ola widzi planer z nową ceną, trzydzieści pięć złotych.',
        en: 'Olivia sees the planner with the new price, eleven dollars.',
      },
      shot: { name: 'krok-3-nowa-cena', alt: { pl: 'Planer tygodniowy z nową ceną na telefonie', en: 'The weekly planner with its new price on a phone' } },
      async run(r, { locale, data }) {
        await r.page.waitForTimeout(6000);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const price = r.page.getByText(data.shown).first();
        await phone(r, async () => {
          await r.page.goto(`/${locale}/p/${data.slug}`);
          await r.arrive(price);
          await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await r.shot(this.shot.name, [r.page.getByRole('heading', { level: 1 }), price], 24, 390);
        });
      },
    },
  ],
};

/** The recorder runs on Warsaw time; the English seller's date field has to read UTC, like the maintenance page. */
const utcClock = () => {
  const Real = Date;
  const local = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
  window.Date = class extends Real {
    constructor(...args) { super(...(args.length === 1 && local.test(args[0]) ? [`${args[0]}Z`] : args)); }
    getTimezoneOffset() { return 0; }
  };
};

/** Today at 23:00 on the browser's clock, tomorrow once that has passed. */
const tonight = (page) => page.evaluate(() => {
  const d = new Date();
  if (d.getHours() >= 22) d.setDate(d.getDate() + 1);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T23:00`;
});

/** The film frame stays 16:9: a buyer's screen is filmed at phone width and set on a dark backdrop. */
async function phone(r, act) {
  if (pion) return act(); // the vertical frame is a phone already
  const shoot = r.page.screenshot.bind(r.page);
  r.page.screenshot = async (options) => {
    if (options?.clip) return shoot(options);
    const size = r.page.viewportSize();
    await r.page.setViewportSize({ width: 390, height: size.height });
    const png = await shoot(options);
    await r.page.setViewportSize(size);
    const meta = await sharp(png).metadata();
    const full = Math.round(meta.height * 16 / 9);
    return sharp(png).extend({ left: Math.floor((full - meta.width) / 2), right: Math.ceil((full - meta.width) / 2), background: '#2b2b2b' }).png().toBuffer();
  };
  try {
    await act();
  } finally {
    r.page.screenshot = shoot;
  }
}
