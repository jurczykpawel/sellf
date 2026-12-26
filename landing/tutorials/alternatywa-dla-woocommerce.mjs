import { createRequire } from 'node:module';
import { buy, showPayment } from './skad-przychodza-kupujacy.mjs';

const slug = 'filters';

export async function nameShop(db, shop, currency) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

export function download(file) {
  const config = { download_url: 'https://drive.google.com/uc?export=download&id=' + file, file_name: file };
  const item = { id: 'file', type: 'download_link', title: file, order: 0, is_active: true, config };
  return { content_delivery_type: 'content', content_config: { content_items: [item] } };
}

// Install before navigating, including for Stripe frames created during checkout.
export async function guestPage(page) {
  const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
  const account = await new Stripe(process.env.STRIPE_SECRET_KEY).accounts.retrieve();
  const names = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
  await page.addInitScript((names) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display:none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const notice = /^(sandbox|test mode|tryb testowy|środowisko testowe)$/i;
    new MutationObserver(() => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()); ) {
        const text = node.data.trim();
        if (notice.test(text) || / sandbox$/i.test(text) || names.some((name) => text.includes(name))) node.parentElement.style.visibility = 'hidden';
      }
    }).observe(document, { subtree: true, characterData: true, childList: true });
  }, names);
  await page.context().clearCookies({ name: /^sb-/ });
}

export default {
  data: {
    pl: { name: 'Filtry do zdjęć', shop: 'Studio Marka', file: 'portrety.zip', buyer: ['ola@example.com', 'Ola Nowak'] },
    en: { name: 'Photo filters', shop: 'Mark’s Studio', file: 'portraits.zip', buyer: ['lucy@example.com', 'Lucy Smith'] },
  },

  async seed(db, { name, shop, file }) {
    await nameShop(db, shop, 'USD');
    const { error } = await db.from('products').insert({
      name, slug, price: 15, currency: 'USD', description: shop + ' · ' + file, is_active: true, ...download(file),
    });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Czy muszę mieć WordPressa, żeby sprzedawać filtry do zdjęć? Marek ma sklep w Sellfie. Pod zdjęciem na swoim blogu dał link do zestawu za piętnaście dolarów.',
        en: 'Do I need WordPress to sell photo filters? Mark runs his store on Sellf. Under a photo on his blog he links to this fifteen dollar pack.',
      },
      async run(r, { locale, data }) {
        await guestPage(r.page);
        const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
        await r.go('/' + locale + '/p/' + slug, title);
        await r.look(r.page.getByTestId('product-price-display').first());
        await r.look(r.page.getByTestId('order-summary-total').last());
      },
    },
    {
      say: {
        pl: 'Ola płaci kartą. Na adres, który podała przy zakupie, dostaje maila z linkiem do logowania.',
        en: 'Lucy pays by card. Her sign-in link goes to the email address she entered at checkout.',
      },
      async run(r, { locale, data, m }) {
        const sent = await buy(r.page, '/' + locale + '/p/' + slug, m, ...data.buyer);
        await r.arrive(sent);
      },
    },
    {
      say: {
        pl: 'Po kliknięciu w link Ola może sprawdzić, ile zapłaciła. W zakładce Moje zakupy widzi nazwę zestawu, datę i kwotę.',
        en: 'Once she signs in, Lucy can check what she paid. My Purchases shows the pack, the date and the amount.',
      },
      shot: { name: 'krok-1-zakup', alt: { pl: 'Filtry do zdjęć za 15 dolarów w zakupach klientki', en: 'The $15 photo filters in the buyer’s purchase history' } },
      async run(r, { locale, data }) {
        const { setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
        const email = data.buyer[0];
        const { data: id, error } = await r.db.rpc('find_user_id_by_email', { p_email: email });
        if (error || !id) throw error ?? new Error('Missing buyer');
        const password = 'example-password-2';
        const confirmed = await r.db.auth.admin.updateUserById(id, { password, email_confirm: true });
        if (confirmed.error) throw confirmed.error;
        await setAuthSession(r.page, email, password);
        const card = r.page.getByRole('heading', { name: data.name, exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
        await r.go('/' + locale + '/my-purchases', card);
        await r.look(card);
        await r.shot(this.shot.name, [card], 10, 440);
      },
    },
    {
      say: {
        pl: 'Wraca na stronę zestawu. Tutaj klika Pobierz i ma wszystkie filtry w jednym pliku.',
        en: 'Back on the product page, she can click Download to get all the filters in one file.',
      },
      shot: { name: 'krok-2-plik', alt: { pl: 'Plik ZIP z filtrami i przycisk Pobierz', en: 'Filter ZIP file and Download button' } },
      async run(r, { locale, m }) {
        const button = r.page.getByText(m('digitalContent.download'), { exact: true }).first();
        await r.go('/' + locale + '/p/' + slug, button);
        await r.look(button);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [button.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 12, 390);
      },
    },
    {
      say: {
        pl: 'A co widzi Marek? W Płatnościach wpisuje adres Oli i znajduje te same piętnaście dolarów.',
        en: 'What does Mark see? He searches Payments for Lucy’s email and finds the same fifteen dollar sale.',
      },
      async run(r, { locale, data, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        const row = await showPayment(r, locale, data.buyer[0]);
        await row.getByText(m('admin.payments.transactions.statuses.completed'), { exact: true }).waitFor();
        await r.look(row.locator('td').nth(2));
      },
    },
  ],
};
