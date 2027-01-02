import { createRequire } from 'node:module';
import { asPhone, phone } from './test-zakupu-przed-startem.mjs';
import { buy } from './skad-przychodza-kupujacy.mjs';

export default {
  data: {
    pl: { name: 'Planer 2027', slug: 'planer-2027', shop: 'Sklep Hani', currency: 'PLN', price: 39, sale: 29, files: ['Do druku, A4', 'Do druku, A5', 'Na tablet'], note: 'Sklep Hani. Trzy pliki PDF.' },
    en: { name: '2027 Planner', slug: '2027-planner', shop: 'Hannah’s Prints', currency: 'USD', price: 12, sale: 9, files: ['Print, A4', 'Print, A5', 'Tablet'], note: 'Hannah’s Prints. Three PDF files.' },
  },
  async seed(db, data) {
    const end = new Date();
    end.setUTCDate(end.getUTCDate() + 11);
    end.setUTCHours(12, 0, 0, 0);
    await seedFiles(db, data, { sale_price: data.sale, sale_price_until: end.toISOString(), image_url: 'https://example.com/planner.svg' });
  },
  steps: [
    {
      say: {
        pl: 'Jak sprzedać planer taniej do konkretnego dnia i dać klientce trzy wersje w jednej cenie? Anna otwiera sklep Hani na telefonie. Widzi przekreślone trzydzieści dziewięć złotych. Dziś zapłaci dwadzieścia dziewięć.',
        en: 'How can I offer a planner at a discount until a date I choose and include three versions? Anna opens Hannah’s shop on her phone. Twelve dollars is crossed out. Today she pays nine.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Przekreślone 39 zł, cena 29 zł i termin końca promocji', en: 'The $12 price crossed out, the $9 sale price and the deadline' } },
      async run(r, ctx) {
        await r.page.route('https://example.com/planner.svg', route => route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><rect width="640" height="360" fill="#eadfc8"/><g transform="rotate(-8 320 180)"><rect x="115" y="52" width="410" height="270" rx="14" fill="#225953"/><rect x="127" y="60" width="386" height="248" rx="9" fill="#fffdf3"/><path stroke="#bcae93" stroke-width="3" d="M320 60v248M345 110h140M345 150h140M345 190h140M345 230h140M345 270h140"/><text x="155" y="200" font-size="60" fill="#225953">2027</text><circle cx="465" cy="142" r="13" fill="#f57b54"/></g></svg>',
        }));
        const title = await openPhone(r, ctx);
        await r.page.getByText(ctx.m('checkout.saleEndsAt').split('{date}')[0].trim()).first().waitFor();
        await r.look(r.page.getByTestId('product-price-display').first());
        await top(r);
        await r.shot(this.shot.name, [title, r.page.getByPlaceholder('you@example.com').first()], 60, phone.width);
      },
    },
    {
      say: {
        pl: 'Pod ceną Anna widzi, kiedy kończy się promocja. Po tym terminie cena sama wróci do trzydziestu dziewięciu złotych. Anna płaci kartą i sprawdza pocztę.',
        en: 'Right under the price Anna sees when the sale ends. After that the price goes back to twelve dollars automatically. Anna pays by card and checks her email.',
      },
      async run(r, ctx) {
        await r.look(r.page.getByText(ctx.m('checkout.saleEndsAt').split('{date}')[0].trim()).first());
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await pay(r, ctx);
      },
    },
    {
      say: {
        pl: 'Potwierdza adres i ma wszystkie trzy pliki. Na lodówkę wydrukuje sobie dużą kartkę, do segregatora mniejszą, a trzeci plik otworzy na tablecie.',
        en: 'She confirms her email and gets all three files together. She can print a big sheet for the fridge, a smaller one for her binder and open the third on her tablet.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Trzy wersje planera do pobrania po zakupie, A4, A5 i na tablet', en: 'A4, A5 and tablet downloads after purchase' } },
      run: downloads,
    },
  ],
};

export async function seedFiles(db, { shop, currency, files, name, slug, price, note }, extra = {}) {
  await nameShop(db, shop, currency);
  const content_items = files.map((title, order) => ({
    id: 'file-' + order, type: 'download_link', title, order, is_active: true,
    config: { download_url: 'https://drive.google.com/file/d/1aB2c3D4e5' + order + '/view', file_name: slug + '-' + (order + 1) + '.pdf' },
  }));
  const { error } = await db.from('products').insert({
    name, slug, price, currency, description: note, is_active: true, content_delivery_type: 'content',
    content_config: { content_items }, ...(currency === 'PLN' ? { vat_rate: 23 } : {}), ...extra,
  });
  if (error) throw error;
}

export async function openPhone(r, { locale, data }) {
  await asPhone(r);
  await r.page.context().clearCookies({ name: /^sb-/ });
  await maskStripePage(r.page);
  const title = r.page.getByRole('heading', { name: data.name, exact: true }).first();
  await r.go('/' + locale + '/p/' + data.slug, title);
  await r.page.getByPlaceholder('you@example.com').first().waitFor();
  await r.look(title);
  return title;
}

export async function pay(r, { locale, data, m }) {
  const sent = await buy(r.page, '/' + locale + '/p/' + data.slug, m, 'anna@example.com', locale === 'pl' ? 'Anna Nowak' : 'Anna Smith');
  await r.look(sent.locator('..'));
}

async function top(r) {
  await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
}

export async function downloads(r, { locale, data, m }) {
  await signInBuyer(r, 'anna@example.com');
  const cards = data.files.map(title => r.page.locator('div.rounded-xl').filter({ hasText: title }).filter({ hasText: m('digitalContent.download') }).last());
  await r.go('/' + locale + '/p/' + data.slug, cards[0]);
  for (const card of cards) await card.getByText(m('digitalContent.download'), { exact: true }).waitFor();
  await top(r);
  await r.shot(this.shot.name, cards, 10, phone.width);
  for (const card of cards) await r.look(card);
}

async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function nameShop(db, shop, currency) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function maskStripePage(page) {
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
