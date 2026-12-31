/** Film and pictures of the post: the seller keeps BLIK and cards at checkout, then a buyer pays with a BLIK code. */
import { pion } from '../scripts/tutorial/pion.mjs';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

export default {
  data: {
    pl: { slug: 'wzor-czapki', price: 49, name: 'Wzór na czapkę na szydełku', shop: 'Sklep Hani', note: 'Sklep Hani. Wzór do wydrukowania.', buyer: ['ola@example.com', 'Ola Nowak'] },
    en: { slug: 'hat-pattern', price: 49, name: 'Crochet hat pattern', shop: 'Hannah’s Shop', note: 'Hannah’s Shop. A pattern to print.', buyer: ['emma@example.com', 'Emma Smith'] },
  },

  async seed(db, { slug, price, name, shop, note }) {
    await setAutomatic(db);
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({ name, slug, price, currency: 'PLN', description: note, is_active: true, vat_rate: 23 });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Klientka pyta Hanię, czy zapłaci BLIK-iem. Hania otwiera Ustawienia, potem Płatności i Konfigurację Metod Płatności. W kasie ma dziś kartę, BLIK i Klarnę, a chce mniej wyboru.',
        en: 'A buyer asks Hannah if she can pay with BLIK. Hannah opens Settings, then Payments and Payment Method Configuration. Her checkout offers card, BLIK and Klarna today.',
      },
      async run(r, { locale, data, m }) {
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        const settingsQuiet = watchPosts(r.page);
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        await r.page.locator('label').filter({ hasText: m('settings.paymentMethods.mode.customDescription') }).waitFor({ timeout: 60_000 });
        // The development build loads the settings twice, and the second answer would undo a choice made before it.
        await settingsQuiet();
        await r.look(r.page.getByRole('heading', { name: m('settings.paymentMethods.title') }));
      },
    },
    {
      say: {
        pl: 'Wybiera Niestandardowy, zaznacza BLIK obok karty i klika Zapisz Konfigurację. W kasie zostają dwie możliwości.',
        en: 'She picks Custom, ticks BLIK next to Card and clicks Save Configuration. The checkout now has two choices.',
      },
      shot: {
        name: 'krok-1-metody',
        alt: { pl: 'Tryb Niestandardowy z zaznaczonymi metodami Card i BLIK', en: 'Custom mode with Card and BLIK ticked' },
      },
      async run(r, { locale, m }) {
        const custom = r.page.locator('label').filter({ hasText: m('settings.paymentMethods.mode.customDescription') });
        await r.click(custom);
        const method = (name) => r.page.locator('label').filter({ hasText: name }).filter({ has: r.page.locator('input[type=checkbox]') }).first();
        const blik = method('BLIK');
        await r.click(blik, { act: () => blik.locator('input').check() });
        const save = r.page.getByRole('button', { name: m('settings.paymentMethods.buttons.save') });
        const act = async () => {
          await save.click();
          await r.page.getByText(m('settings.paymentMethods.messages.saveSuccess')).first().waitFor({ state: 'attached' });
        };
        await r.click(save, { act, wide: true });
        const saved = await r.db.from('payment_method_config').select('config_mode, custom_payment_methods').eq('id', 1).single().throwOnError();
        console.log('payment methods after saving:', JSON.stringify(saved.data));
        if (saved.data.config_mode !== 'custom') throw new Error('The panel reported a save, but the shop still uses the automatic methods');
        if (pion) return; // the pictures come from the wide recording only
        // A fresh narrow page after saving: resizing the open panel reloads it at a moment of its own.
        await r.page.setViewportSize({ width: 440, height: 1800 });
        await r.page.goto(`/${locale}/dashboard/settings?tab=payments`, { timeout: 180_000 });
        await r.page.locator('input[value="custom"]:checked').waitFor({ timeout: 60_000 });
        await r.shot(this.shot.name, [custom, method('Card'), blik], 6, 440);
      },
    },
    {
      say: {
        pl: 'Klientka widzi wzór na czapkę za czterdzieści dziewięć złotych. Wybiera BLIK, wpisuje sześć cyfr z aplikacji banku i płaci.',
        en: 'The buyer sees a hat pattern for forty nine złoty. She picks BLIK, types the six digits from her banking app and pays.',
      },
      shot: {
        name: 'krok-2-kasa',
        alt: { pl: 'Kasa z wybranym BLIK i polem na sześciocyfrowy kod', en: 'Checkout with BLIK selected and a field for the six-digit code' },
      },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(page);
        const field = page.getByPlaceholder('you@example.com').first();
        await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await waitForHydration(field);
        await r.arrive(page.getByRole('heading', { name: data.name }));
        await field.fill(data.buyer[0]);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.buyer[1]);
        const frame = page.frameLocator('iframe[src*="elements-inner-payment"]');
        const tab = frame.getByText('BLIK', { exact: true }).first();
        await tab.waitFor({ timeout: 120_000 });
        // The voice has just said that two choices are left.
        if (await frame.getByText('Klarna', { exact: true }).count()) throw new Error('Klarna is still at the checkout');
        await r.click(tab);
        const code = frame.locator('input:visible').first();
        await r.type(code, '777123');
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).first();
        await r.shot(this.shot.name, [page.locator('iframe[src*="elements-inner-payment"]'), pay], 12, 390);
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'W telefonie zatwierdza płatność i gotowe. Pieniądze idą prosto na konto Stripe Hani, a Sellf nie bierze z tego prowizji.',
        en: 'She confirms on her phone, and it is paid. The money goes straight to Hannah’s Stripe account, and Sellf takes no commission.',
      },
      async run(r, { m }) {
        await r.look(r.page.getByText(m('paymentStatus.magicLinkSent')).locator('..'));
        // The stack is shared, so the shop goes back to the mode it started with.
        await setAutomatic(r.db);
      },
    },
  ],
};

/** Resolves once no server action has run for 3 s. `networkidle` cannot tell: it stays reached after the first load of the page. */
function watchPosts(page) {
  const open = new Set();
  let last = Date.now();
  page.on('request', (request) => { if (request.method() === 'POST') { open.add(request); last = Date.now(); } });
  for (const end of ['requestfinished', 'requestfailed']) page.on(end, (request) => { if (open.delete(request)) last = Date.now(); });
  return async () => {
    for (const start = Date.now(); open.size || Date.now() - last < 3000; await page.waitForTimeout(200))
      if (Date.now() - start > 90_000) throw new Error('The settings never stopped loading');
  };
}

async function setAutomatic(db) {
  const { error } = await db.from('payment_method_config').update({ config_mode: 'automatic', custom_payment_methods: [], payment_method_order: [] }).eq('id', 1);
  if (error) throw error;
}


/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
