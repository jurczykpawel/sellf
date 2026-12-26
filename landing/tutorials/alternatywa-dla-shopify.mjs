import { createRequire } from 'node:module';
import { buy } from './skad-przychodza-kupujacy.mjs';

const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
const link = 'https://drive.google.com/file/d/1aB2c3D4e5/view';

export default {
  data: {
    pl: { shop: 'Kuchnia Igi', name: 'Plan posiłków na tydzień', item: 'Plan i lista zakupów w PDF', buyer: ['maja@example.com', 'Maja Lis'] },
    en: { shop: 'Ivy’s Kitchen', name: 'Weekly meal planner', item: 'Planner and shopping list PDF', buyer: ['lucy@example.com', 'Lucy Bell'] },
  },

  async seed(db, { shop }) {
    const config = { default_currency: 'USD', shop_name: shop, tax_rate: 0 };
    const named = await db.from('shop_config').update(config).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert(config);
      if (added.error) throw added.error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Jak sprawdzić, czy mogę przenieść szablony z Shopify? Iga zaczyna od jednego zestawu. W Sellfie dodaje plan posiłków na tydzień za dziewiętnaście dolarów.',
        en: 'How can I try another store before leaving Shopify? Ivy starts with one pack of templates. She adds her weekly meal planner to Sellf and sets the price at nineteen dollars.',
      },
      async run(r, { locale, data, m }) {
        const add = r.page.getByRole('button', { name: m('admin.products.add') });
        await r.go(`/${locale}/dashboard/products`, add);
        await r.click(add, { wide: true });
        await r.type(r.page.locator('input#name'), data.name);
        await r.type(r.page.locator('input#price'), '19');
      },
    },
    {
      say: {
        pl: 'Do planu dołącza listę zakupów. Oba szablony są w jednym pliku, więc Iga wkleja jeden link do pobrania i publikuje produkt.',
        en: 'The shopping list comes in the same file as the planner. Ivy adds one download link for both templates and publishes the pack.',
      },
      async run(r, { locale, data, m }) {
        const button = (key) => r.page.getByRole('button', { name: m('admin.products.form.' + key) }).first();
        await r.click(button('sections.delivery.title'), { wide: true });
        await r.click(button('addContentItem'));
        await r.select(r.page.getByRole('combobox', { name: m('admin.products.form.contentType') }), 'download_link');
        await r.type(r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last(), data.item);
        const url = r.page.locator('#content_url_0');
        await r.type(url, link);
        await url.blur();
        await r.click(button('publish.cta'), { wide: true, act: async () => {
          await button('publish.cta').click();
          await url.waitFor({ state: 'detached' });
        } });
        const { data: row, error } = await r.db.from('products').select('slug,currency,price').eq('name', data.name).single();
        if (error) throw error;
        if (row.currency !== 'USD' || Number(row.price) !== 19) throw new Error('Expected a $19 pack');
        data.path = `/${locale}/p/${row.slug}`;
      },
    },
    {
      say: {
        pl: 'Maja otwiera stronę zestawu. Sprawdza cenę i wpisuje adres, na który ma dostać link do logowania.',
        en: 'Lucy opens the product page, checks the price and enters the email address where she wants to receive her sign-in link.',
      },
      shot: { name: 'phone', alt: { pl: 'Strona szablonów Igi na telefonie z ceną i polem na e-mail', en: 'Ivy’s template pack on a phone with the price and email field' } },
      async run(r, { data }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await hideEmptyFrame(r.page);
        await maskStripePage(r.page);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        const email = r.page.getByPlaceholder('you@example.com').first();
        await r.go(data.path, title);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [title, email], 60, 440);
        await r.type(email, data.buyer[0]);
      },
    },
    {
      say: {
        pl: 'Po płatności kartą Maja otwiera link z maila. Obok nazwy pliku ma przycisk Pobierz. Teraz Iga może sprawdzić, czy w pliku są obie strony.',
        en: 'Lucy pays by card and follows the link in her email. There’s the Download button beside the file name. Ivy can now check that both pages are there.',
      },
      async run(r, { data, m }) {
        const sent = await buy(r.page, data.path, m, ...data.buyer);
        await r.look(sent);
        await signInBuyer(r, data.buyer[0]);
        const download = r.page.getByRole('link', { name: m('digitalContent.download'), exact: true });
        await r.go(data.path, download);
        await r.look(r.page.getByText(data.item, { exact: true }).first());
        await r.look(download);
      },
    },
  ],
};

async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  const confirmed = await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  if (confirmed.error) throw confirmed.error;
  await setAuthSession(r.page, email, password);
}
async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
}
async function maskStripePage(page) {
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
