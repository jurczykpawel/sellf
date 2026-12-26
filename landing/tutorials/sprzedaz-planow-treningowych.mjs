import { createRequire } from 'node:module';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

const slug = 'workout';
let desktop;

export default {
  data: {
    pl: { currency: 'PLN', price: 59, shop: 'Studio Darii', name: 'Trening w domu, 4 tygodnie', title: 'Trening A', header: 'Ćwiczenie | Serie | Powtórzenia', moves: ['Przysiady', 'Pompki', 'Wykroki', 'Wiosłowanie', 'Wspięcia'] },
    en: { currency: 'USD', price: 19, shop: 'Dana’s Studio', name: 'Home workout, 4 weeks', title: 'Workout A', header: 'Exercise | Sets | Reps', moves: ['Squats', 'Push-ups', 'Lunges', 'Rows', 'Calf raises'] },
  },
  async seed(db, { shop, name, currency, price, moves, title, header }) {
    const counts = ['3 | 15', '2 | 8', '2 | 10', '3 | 10', '2 | 12'];
    const markdown = ['| ' + header + ' |', '| --- | --- | --- |', ...moves.map((move, i) => '| ' + move + ' | ' + counts[i] + ' |')].join('\n');
    await seedProduct(db, shop, currency, {
      name, slug, price, description: shop,
      content_config: { content_items: [{ id: 'workout-a', type: 'markdown_text', title, config: { markdown }, order: 0, is_active: true }] },
    });
  },
  steps: [
    {
      say: {
        pl: 'Jak poprawić plan treningowy u wszystkich, którzy już go kupili? Anna otwiera w telefonie swój trening na dziś. Przy przysiadach widzi trzy serie po piętnaście powtórzeń.',
        en: 'How do I correct a workout plan for everyone who already bought it? Anna opens today’s workout on her phone. The first row says three sets of fifteen squats.',
      },
      shot: { name: 'plan', alt: { pl: 'Trening A w telefonie Anny, przy przysiadach 15 powtórzeń', en: 'Workout A on Anna’s phone with 15 reps for squats' } },
      async run(r, { locale, data, m }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await maskStripePage(r.page);
        await hideEmptyFrame(r.page);
        await buy(r.page, '/' + locale + '/p/' + slug, m, 'anna@example.com', locale === 'pl' ? 'Anna Nowak' : 'Anna Smith');
        desktop = await asPhone(r);
        await openPlan(r, locale, data, '15');
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByRole('heading', { name: data.title, exact: true }), r.page.getByRole('table')], 12, phone.width);
      },
    },
    {
      say: {
        pl: 'A Daria, która ułożyła ten plan, chciała tam wpisać dwanaście. Na komputerze otwiera produkt i wchodzi w sekcję Co dostaje klient.',
        en: 'Dana wrote the plan and meant to put twelve there. On her computer she opens the product and clicks What the buyer gets.',
      },
      async run(r, { signIn, locale, data, m }) {
        await desktop();
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go('/' + locale + '/dashboard/products', edit);
        await r.click(edit, { wide: true, act: async () => {
          await edit.click();
          await r.page.waitForFunction(label => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === label && !b.disabled), m('admin.products.form.updateProduct'));
        } });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'W pierwszym wierszu zmienia piętnaście na dwanaście. Pod polem od razu widzi, jak tabela będzie wyglądała u Anny. Zapisuje produkt.',
        en: 'She changes fifteen to twelve in the first row. The preview below shows exactly what Anna will see. Dana saves the product.',
      },
      shot: { name: 'tekst', alt: { pl: 'Pole Tekst w Markdown i podgląd tabeli z 12 powtórzeniami przy przysiadach', en: 'Text in Markdown and the table preview showing 12 reps for squats' } },
      async run(r, { data, m }) {
        const field = r.page.getByLabel(m('admin.products.form.markdownContent'), { exact: true });
        const preview = r.page.getByTestId('markdown-preview');
        await r.page.addStyleTag({ content: '.sf-modal-overlay > div > div { zoom: .7; height: 128vh !important; max-height: none !important } #content_url_0 { height: 165px }' });
        await r.click(field, { wide: true, act: async () => {
          await field.fill((await field.inputValue()).replace('15', '12'));
          await preview.getByRole('row').filter({ hasText: data.moves[0] }).getByText('12', { exact: true }).waitFor();
        } });
        await r.look(preview);
        await r.shot(this.shot.name, [field, preview], 6, 800);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        await r.click(save, { wide: true, act: async () => { await save.click(); await save.waitFor({ state: 'detached' }); } });
      },
    },
    {
      say: {
        pl: 'Anna odświeża stronę. Teraz ma dwanaście przysiadów w serii. Każdy, kto otworzy kupiony wcześniej plan, zobaczy tę samą poprawkę.',
        en: 'Anna refreshes the page. Now she sees twelve squats per set. Every other buyer gets the same correction when they reopen the plan.',
      },
      async run(r, { locale, data }) {
        await asPhone(r);
        await openPlan(r, locale, data, '12');
      },
    },
  ],
};

async function openPlan(r, locale, data, count) {
  await signInBuyer(r, 'anna@example.com');
  const row = r.page.getByRole('row').filter({ hasText: data.moves[0] });
  await r.go('/' + locale + '/p/' + slug, row.getByText(count, { exact: true }));
  await r.look(r.page.getByRole('table'));
}

export async function seedProduct(db, shop, currency, product) {
  await nameShop(db, shop, currency);
  const { error } = await db.from('products').insert({
    ...product, currency, is_active: true, content_delivery_type: 'content',
    ...(currency === 'PLN' ? { vat_rate: 23 } : { vat_exempt: true }),
  });
  if (error) throw error;
}

export async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await r.page.context().clearCookies({ name: /^sb-/ });
  await setAuthSession(r.page, email, password);
}

/** A product without a picture would fill half of the screen with its empty frame. */
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}
async function nameShop(db, shop, currency) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

export async function maskStripePage(page) {
  const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const account = await stripe.accounts.retrieve();
  const names = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
  await page.addInitScript((secret) => {
    if (!location.hostname.endsWith('stripe.com')) return;
    const notice = /^(sandbox|test mode|tryb testowy|środowisko testowe)$/i;
    const hide = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        const text = node.textContent.trim();
        if (text && (notice.test(text) || secret.some((n) => text.includes(n)))) node.parentElement.style.visibility = 'hidden';
      }
      for (const img of document.querySelectorAll('header img, [data-testid*="business"] img')) img.style.visibility = 'hidden';
    };
    new MutationObserver(() => document.body && hide()).observe(document, { subtree: true, childList: true, characterData: true });
  }, names);
}
