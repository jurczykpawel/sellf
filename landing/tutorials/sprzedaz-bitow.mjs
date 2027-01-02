import { createRequire } from 'node:module';

const slug = 'night-shift';
const card = (page, name) => page.getByRole('article').filter({ hasText: name });

export default {
  data: {
    pl: { names: ['Nocna zmiana, wyłączność', 'Mokry asfalt', 'Ostatni autobus'], shop: 'Bity Filipa', currency: 'PLN', price: 800, regular: 120, files: ['Bit WAV', 'Ścieżki ZIP'], fileNames: ['nocna-zmiana.wav', 'nocna-zmiana-sciezki.zip'], agreement: 'Umowa', text: 'Nocna zmiana na wyłączność. Filip nie sprzeda kolejnych licencji na ten bit.' },
    en: { names: ['Night Shift, exclusive', 'Wet Asphalt', 'Last Bus'], shop: 'Finn’s Beats', currency: 'USD', price: 250, regular: 30, files: ['Beat WAV', 'Stems ZIP'], fileNames: ['night-shift.wav', 'night-shift-stems.zip'], agreement: 'Agreement', text: 'Night Shift exclusive. Finn will sell no further licenses for this beat.' },
  },

  async seed(db, data) {
    await nameShop(db, data);
    const { names, currency, price, regular, shop, files, fileNames, agreement, text } = data;
    const items = files.map((title, order) => ({
      id: 'file-' + order, type: 'download_link', title, order, is_active: true,
      config: { download_url: 'https://drive.google.com/uc?export=download&id=nightshift' + order, file_name: fileNames[order] },
    }));
    items.push({ id: 'license', type: 'markdown_text', title: agreement, order: 2, is_active: true, config: { markdown: text } });
    const { error } = await db.from('products').insert(names.map((name, i) => ({
      name, slug: i ? 'beat-' + i : slug, currency, price: i ? regular : price, is_active: true, is_listed: true,
      description: shop + ' · ' + (90 + i) + ' BPM', ...(currency === 'PLN' && { vat_rate: 23 }),
      content_delivery_type: 'content', content_config: { content_items: i ? [] : items },
    })));
    if (error) throw error;
  },

  steps: [
    {
      say: {
        pl: 'Jak sprzedać bit na wyłączność i zostawić kupującej dostęp do plików? Filip ma w sklepie trzy bity. Anna wybiera Nocną zmianę.',
        en: 'How do I sell an exclusive beat and let the buyer keep her files? Finn has three beats in his store. Anna picks Night Shift.',
      },
      async run(r, { data, locale }) {
        await phone(r.page, data.shop);
        const cards = data.names.map(name => card(r.page, name));
        await r.go('/' + locale + '/store', cards[0]);
        await Promise.all(cards.map(item => item.waitFor()));
        await r.arrive(cards[0].locator('..'));
        const link = cards[0].getByRole('link');
        await r.click(link, { wide: true, act: async () => {
          await link.click();
          await r.page.getByPlaceholder('you@example.com').first().waitFor({ timeout: 120_000 });
        } });
      },
    },
    {
      say: {
        pl: 'Płaci osiemset złotych. Po potwierdzeniu adresu otwiera zakup. Ma tu plik do nagrania wokalu, osobne ścieżki dla realizatora i umowę.',
        en: 'She pays two hundred and fifty dollars and confirms her email. Here’s the beat for her recording session, the stems for her engineer and the agreement.',
      },
      shot: { name: 'files', alt: { pl: 'Plik WAV, paczka ścieżek i tekst umowy w zakupach Anny', en: 'Anna’s WAV file, ZIP of stems and license text' } },
      async run(r, { data, locale, m }) {
        await r.buy(slug, { locale, pay: new RegExp('^' + m('checkout.payButton').split(' ')[0]), offer: r.page.getByText(m('paymentStatus.magicLinkSent')) });
        const agreement = await openPurchase(r, data, locale);
        await r.look(agreement.locator('..'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [r.page.getByText(data.files[0], { exact: true }).locator('xpath=ancestor::div[2]'), agreement.locator('..')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Teraz Filip otwiera Produkty na komputerze. Przy Nocnej zmianie klika Usuń. Wybiera Przenieś do archiwum, bo nie chce sprzedać tego bitu drugi raz.',
        en: 'Finn opens Products on his computer. He clicks Delete next to Night Shift and chooses Move to archive so nobody else can buy it.',
      },
      shot: { name: 'archive', alt: { pl: 'Okno przenoszenia bitu do archiwum z informacją o dostępie kupujących', en: 'Archive confirmation explaining what happens to existing buyers' } },
      async run(r, { locale, m, signIn }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        await signIn();
        // The recorder opens the checkout twice; Anna opened it once, and the archive window counts every opening as an order.
        const { error } = await r.db.from('payment_transactions').delete().eq('customer_email', 'pending@sellf.app');
        if (error) throw error;
        const more = r.page.locator(`#product-more-${await r.productId(slug)}`);
        await r.go(`/${locale}/dashboard/products`, more);
        await r.click(more);
        const remove = r.page.getByRole('button', { name: m('admin.products.delete'), exact: true });
        const dialog = r.page.getByTestId('product-remove-dialog');
        await r.click(remove, { wide: true, act: async () => {
          await remove.click();
          await r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') }).waitFor();
        } });
        await r.look(dialog);
        await r.shot(this.shot.name, [r.page.getByRole('dialog').locator('#product-remove-title').locator('xpath=ancestor::div[2]'), dialog, r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') })], 12, 390);
        const confirm = r.page.getByRole('button', { name: m('admin.products.remove.archiveConfirm') });
        await r.click(confirm, { act: async () => { await confirm.click(); await confirm.waitFor({ state: 'detached' }); }, wide: true });
      },
    },
    {
      say: {
        pl: 'Po odświeżeniu w sklepie zostały dwa bity. A Anna? Wraca do swojego zakupu i nadal może pobrać wszystkie ścieżki.',
        en: 'Back in the store, only two beats remain. Anna opens her purchase again and can still download every track.',
      },
      shot: { name: 'store', alt: { pl: 'Sklep Filipa z dwoma bitami po sprzedaży Nocnej zmiany', en: 'Finn’s store with Wet Asphalt and Last Bus left for sale' } },
      async run(r, { data, locale }) {
        await r.page.context().clearCookies({ name: /^sb-/ });
        const [sold, ...remaining] = data.names.map(name => card(r.page, name));
        await r.go('/' + locale + '/store', remaining[0]);
        await remaining[1].waitFor();
        if (await sold.count()) throw new Error('Archived beat still listed in catalogue');
        await r.arrive(remaining[0].locator('..'));
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, remaining, 32, 440);
        await openPurchase(r, data, locale);
      },
    },
  ],
};

async function openPurchase(r, data, locale) {
  await signInBuyer(r, 'anna@example.com');
  const agreement = r.page.getByRole('heading', { name: data.agreement, exact: true });
  await r.go('/' + locale + '/p/' + slug, agreement);
  await r.look(r.page.getByText(data.files[1], { exact: true }));
  return agreement;
}

export async function phone(page, shop) {
  await page.context().clearCookies({ name: /^sb-/ });
  const Stripe = createRequire(new URL('../../admin-panel/package.json', import.meta.url))('stripe');
  const account = await new Stripe(process.env.STRIPE_SECRET_KEY).accounts.retrieve();
  const names = [account.settings?.dashboard?.display_name, account.business_profile?.name].filter(Boolean);
  await page.addInitScript(({ names, shop }) => {
    if (location.pathname.includes('/p/') || location.pathname.endsWith('/store')) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('div.aspect-video.bg-sf-accent-soft,iframe[src*="elements-inner-easel"]{display:none!important} body{max-width:440px;margin:auto}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    new MutationObserver(() => {
      if (!document.body) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (node.parentElement.closest('script,style')) continue;
        if (/^(test mode|tryb testowy|sandbox|środowisko testowe)$/i.test(node.data.trim())) node.parentElement.style.visibility = 'hidden';
        if (location.hostname.endsWith('stripe.com') || / sandbox/i.test(node.data)) {
          for (const name of names) if (node.data.includes(name)) node.data = node.data.replace(name, shop);
          node.data = node.data.replace(/(autoryzujesz firmę |you authori[sz]e ).+? sandbox/i, '$1' + shop);
        }
      }
    }).observe(document, { subtree: true, childList: true });
  }, { names, shop });
}

export async function nameShop(db, { shop, currency }) {
  const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
  if (named.error) throw named.error;
  if (!named.data.length) {
    const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
    if (added.error) throw added.error;
  }
}
async function signInBuyer(r, email) {
  const { supabaseAdmin: db, setAuthSession } = await import('../../admin-panel/tests/helpers/admin-auth.ts');
  const { data: id, error } = await db.rpc('find_user_id_by_email', { p_email: email });
  if (error || !id) throw error ?? new Error(`no account for ${email}`);
  const password = 'example-password-2';
  await db.auth.admin.updateUserById(id, { password, email_confirm: true });
  await setAuthSession(r.page, email, password);
}
