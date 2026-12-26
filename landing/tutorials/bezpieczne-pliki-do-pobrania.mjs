import { buy } from './skad-przychodza-kupujacy.mjs';

const original = 'https://drive.google.com/file/d/wool1/view';
const revised = 'https://drive.google.com/file/d/wool2/view';
let email;

export default {
  data: {
    pl: { slug: 'sweter', name: 'Wzór swetra', price: 39, currency: 'PLN', shop: 'Druty Basi', about: 'Wzór swetra w PDF do druku.', buyer: ['ania', 'Ania Nowak'] },
    en: { slug: 'sweater', name: 'Sweater pattern', price: 12, currency: 'USD', shop: 'Betty’s Knits', about: 'Printable PDF knitting pattern.', buyer: ['amy', 'Amy Smith'] },
  },

  async seed(db, data) {
    email = `${data.buyer[0]}.${Date.now()}@example.com`;
    await seedProduct(db, data, {
      content_config: { content_items: [
        { id: 'pattern', type: 'download_link', title: data.name + ' 1', order: 0, is_active: true, config: { download_url: original } },
      ] },
    });
  },

  steps: [
    {
      say: {
        pl: 'Ktoś wrzucił na grupę link do mojego wzoru. Co teraz? Basia sprzedaje wzór swetra za trzydzieści dziewięć złotych. Jeśli link prowadzi tutaj, do opisu i ceny, może go zostawić.',
        en: 'Someone shared my knitting pattern in a group. What do I do now? Betty sells a sweater pattern for twelve dollars. If the link opens this page with the description and price, she can leave it there.',
      },
      async run(r, { locale, data, m }) {
        await prepareCheckout(r.page, data.shop);
        await r.page.context().clearCookies({ name: /^sb-/ });
        await r.page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        await r.page.frameLocator('iframe[src*="elements-inner-payment"]').locator('input[name="number"]').waitFor({ timeout: 120_000 });
        const title = r.page.getByRole('heading', { name: data.name }).first();
        await r.arrive(title);
        await r.look(r.page.getByTestId('product-price-display').first());
        await r.look(r.page.getByTestId('order-summary-total').last().locator('..'));
        await r.look(title);
        if (await download(r, m).count()) throw new Error('Unexpected guest download');
      },
    },
    {
      say: {
        pl: 'Dopiero po zakupie i zalogowaniu klientka widzi przycisk Pobierz. A co, jeśli na grupie otwiera się od razu plik?',
        en: 'Once the customer pays and signs in, she sees the download button. What if the group link opens the file directly?',
      },
      async run(r, { locale, data, m }) {
        await buy(r.page, `/${locale}/p/${data.slug}`, m, email, data.buyer[1]);
        await showPattern(r, locale, data, m, original);
      },
    },
    {
      say: {
        pl: 'Basia wgrywa wzór jako nowy plik. W produkcie zmienia tytuł, wkleja nowy adres i zapisuje. Na Dysku Google wyłącza udostępnianie starego pliku.',
        en: 'Betty uploads a fresh copy. She edits the title, pastes the new address and saves the product. Then she stops sharing the old file in Google Drive.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Link do pobrania z tytułem Wzór swetra 2 i nowym adresem na Dysku Google', en: 'Download Link with the title Sweater pattern 2 and a new Google Drive address' } },
      async run(r, { locale, data, m, signIn }) {
        await signIn();
        await editDelivery(r, locale, data, m);
        const row = r.page.getByTestId('content-item');
        const url = row.locator('#content_url_0');
        await r.page.waitForFunction((address) => document.querySelector('#content_url_0')?.value === address, original);
        await r.type(row.getByPlaceholder(m('admin.products.form.title'), { exact: true }), data.name + ' 2');
        await r.type(url, revised);
        await url.blur();
        const header = row.getByRole('combobox').locator('..');
        await header.evaluate((el) => { el.style.cssText = 'flex-direction:column;align-items:stretch;gap:8px;width:365px'; });
        await r.shot(this.shot.name, [header], 8);
        await header.evaluate((el) => el.removeAttribute('style'));
        await saveProduct(r, m);
      },
    },
    {
      say: {
        pl: 'Klientka odświeża stronę i już ma drugie wydanie. Za wzór zapłaciła tylko raz.',
        en: 'The customer refreshes the page and gets the second edition without paying again.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Wzór swetra 2 i przycisk Pobierz na stronie klientki', en: 'Sweater pattern 2 with the Download button on the customer’s page' } },
      async run(r, { locale, data, m }) {
        await showPattern(r, locale, data, m, revised);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [download(r, m).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 10, 440);
      },
    },
  ],
};

function download(r, m) {
  return r.page.getByRole('link', { name: m('digitalContent.download'), exact: true });
}

async function showPattern(r, locale, data, m, address) {
  await signInBuyer(r, email);
  const link = download(r, m);
  await r.go(`/${locale}/p/${data.slug}`, link);
  if (await link.getAttribute('href') !== address) throw new Error('Wrong pattern edition');
  // The whole row: the edition in the title matters more than the button.
  await r.look(link.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]'));
}

export async function seedProduct(db, { name, slug, price, currency, shop, about }, extra) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
  const { error } = await db.from('products').insert({
    name, slug, price, currency, description: about, is_active: true, ...(currency === 'PLN' && { vat_rate: 23 }),
    content_delivery_type: 'content', ...extra,
  });
  if (error) throw error;
}

export async function editDelivery(r, locale, data, m) {
  const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
  await r.go(`/${locale}/dashboard/products`, edit);
  await r.click(edit, { wide: true });
  await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
}

export async function saveProduct(r, m) {
  const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
  await r.click(save, { wide: true, act: async () => {
    await save.click();
    await save.waitFor({ state: 'detached' });
  } });
}

async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
export async function prepareCheckout(page, site) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [sheet];
  });
  await page.addInitScript((site) => {
    if (!location.hostname.endsWith('.stripe.com')) return;
    window.addEventListener('DOMContentLoaded', () => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          if (/( (?:w|at) |autoryzujesz firmę |you authori[sz]e ).+? sandbox/i.test(node.data)) node.data = node.data.replace(/( (?:w|at) |autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, `$1${site}`);
          if (!/^(test mode|sandbox|tryb testowy)$/i.test(node.data.trim())) continue;
          // The whole badge: every wrapper that holds nothing but this label.
          let badge = node.parentElement;
          while (badge.parentElement !== document.body && badge.parentElement.textContent.trim() === node.data.trim()) badge = badge.parentElement;
          badge.style.visibility = 'hidden';
        }
      };
      clean();
      new MutationObserver(clean).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
  }, site);
}
