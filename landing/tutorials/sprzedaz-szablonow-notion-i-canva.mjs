const slug = 'instagram';
const buyer = 'anna@example.com';
const link = 'https://studio.example.com/posts';

export default {
  data: {
    pl: { currency: 'PLN', price: 39, name: 'Posty na Instagram', item: '10 postów na Instagram', shop: 'Studio Oli', label: 'Dodaj do Canvy', ready: 'Twoja kopia jest gotowa' },
    en: { currency: 'USD', price: 19, name: 'Instagram posts', item: '10 Instagram posts', shop: 'Olivia’s Studio', label: 'Add to Canva', ready: 'Your copy is ready' },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const { name, price, currency, shop } = data;
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: shop, is_active: true });
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać szablon z Canvy, żeby każda klientka miała własną kopię? Ola otwiera w Sellfie zestaw postów na Instagram za trzydzieści dziewięć złotych.',
        en: 'How do I sell a Canva template so each buyer gets a separate copy? Olivia opens her nineteen dollar pack of Instagram posts in Sellf.',
      },
      async run(r, { locale, data, m }) {
        const edit = r.page.getByRole('button', { name: m('admin.products.editLabel').replace('{name}', data.name) });
        await r.go(`/${locale}/dashboard/products`, edit);
        await r.look(edit.locator('xpath=ancestor::tr[1]').getByText(new RegExp(`${data.price}[.,]00`)).first());
        await r.click(edit, { act: async () => { await edit.click(); await r.page.locator('#currency').waitFor(); }, wide: true });
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.sections.delivery.title') }).first(), { wide: true });
      },
    },
    {
      say: {
        pl: 'W sekcji Dostarczanie treści dodaje link zewnętrzny. Wpisuje tytuł, wkleja link do szablonu i nazywa przycisk Dodaj do Canvy. Zapisuje produkt.',
        en: 'Under Content Delivery she adds an external link. She types a title, pastes the template link, labels the button Add to Canva and saves the product.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Link zewnętrzny, tytuł, adres szablonu i etykieta Dodaj do Canvy', en: 'External link with the template title, URL and Add to Canva label' } },
      async run(r, { data, m }) {
        await r.click(r.page.getByRole('button', { name: m('admin.products.form.addContentItem') }));
        const type = r.page.getByRole('combobox', { name: m('admin.products.form.contentType') });
        await r.select(type, 'external_link');
        const title = r.page.getByPlaceholder(m('admin.products.form.title'), { exact: true }).last();
        await r.type(title, data.item);
        const url = r.page.locator('#content_url_0');
        await r.type(url, link);
        await url.blur();
        const label = r.page.getByRole('textbox', { name: m('admin.products.form.buttonLabel'), exact: true });
        await r.type(label, data.label);
        await label.blur();
        const row = type.locator('..');
        const style = await row.evaluate(el => {
          const previous = el.style.cssText;
          el.style.cssText = 'display:grid;grid-template-columns:1fr;gap:6px';
          return previous;
        });
        await r.shot(this.shot.name, [r.page.getByTestId('content-item')], 6, 440);
        await row.evaluate((el, css) => el.style.cssText = css, style);
        const save = r.page.getByRole('button', { name: m('admin.products.form.updateProduct') });
        const act = async () => {
          await save.click({ trial: true });
          await save.click();
          await save.waitFor({ state: 'detached' });
        };
        await r.click(save, { act, wide: true });
      },
    },
    {
      say: {
        pl: 'A co widzi klientka? Ania płaci kartą i dostaje na maila link do logowania.',
        en: 'What does the buyer see? Anna pays by card and gets a sign-in link by email.',
      },
      async run(r, { locale, m, data }) {
        await mask(r.page, data.shop);
        await hideEmptyFrame(r.page);
        await r.page.context().clearCookies({ name: /^sb-/ });
        const sent = r.page.getByText(m('paymentStatus.magicLinkSent'));
        const pay = new RegExp(`^${m('checkout.payButton').split(' ')[0]}`);
        await r.go(`/${locale}/p/${slug}`, r.page.getByRole('heading', { name: data.name, exact: true }).first());
        await r.look(r.page.getByTestId('order-summary-total').last());
        await r.buy(slug, { locale, pay, offer: sent });
        await r.look(sent.locator('..'));
      },
    },
    {
      say: {
        pl: 'Dopiero po zalogowaniu widzi przycisk pod tytułem zestawu. Klika Dodaj do Canvy. Na przykładowej stronie widać, że kopia jest gotowa do edycji.',
        en: 'Once she signs in, the button appears beside her purchase. Anna clicks Add to Canva. Our sample page shows that her copy is ready to edit.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Kupiony zestaw postów z przyciskiem Dodaj do Canvy', en: 'Purchased Instagram pack with an Add to Canva button' } },
      async run(r, { locale, data }) {
        await signInBuyer(r, buyer);
        const button = r.page.getByRole('link', { name: data.label, exact: true });
        await r.go(`/${locale}/p/${slug}`, button);
        await r.look(button);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [button.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]')], 12, 420);
        // Keep the destination in the recorder’s tab.
        await r.page.route(link, route => route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<html lang="${locale}"><body style="background:#fff6e8;color:#403329;text-align:center;padding:15vh;font:24px Georgia"><p>${data.item}</p><h1>${data.ready}</h1></body></html>`,
        }));
        await button.evaluate(el => el.target = '_self');
        await r.click(button, { wide: true });
        await r.look(r.page.getByRole('heading', { name: data.ready }));
      },
    },
  ],
};

/** The buyer's account has no password; the film gives it one instead of opening the mail. */
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}

async function hideEmptyFrame(page) {
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('div.aspect-video.bg-sf-accent-soft { display: none !important }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}

async function mask(page, shop) {
  await page.addInitScript((site) => {
    if (!location.hostname.includes('stripe')) return;
    document.addEventListener('DOMContentLoaded', () => {
      const clean = () => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          if (/ sandbox/i.test(node.data)) node.data = node.data.replace(/( (?:w|at) ).+? sandbox/i, `$1${site}`);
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
  }, shop);
}
