/** Film and pictures of the post: the seller pastes the new account's key in the wizard, creates the webhook there and makes a test purchase. */
import { resolve } from 'node:path';
import { waitForHydration } from '../../admin-panel/tests/helpers/hydration.ts';

// The second test account (Vaultwarden "Stripe sandbox — Sellf testy lokalne"); both keys come from the environment only.
const { SELLF_FILM_NEW_SECRET_KEY: secret, SELLF_FILM_NEW_PUBLISHABLE_KEY: publishable } = process.env;
if (!secret?.startsWith('sk_test_') || !publishable?.startsWith('pk_test_')) throw new Error('Set SELLF_FILM_NEW_SECRET_KEY and SELLF_FILM_NEW_PUBLISHABLE_KEY (test mode)');
// The seller changes the publishable key on the server: the panel starts with the new account's one.
process.env.NODE_OPTIONS = `--require ${resolve(import.meta.dirname, 'new-publishable-key.cjs')}`;

export default {
  data: {
    pl: { slug: 'kurs-foto-pl', name: 'Kurs fotografii dla początkujących', price: 249, currency: 'PLN', buyer: 'ewa@example.com', person: 'Ewa Nowak', shop: 'Kursy Marka' },
    en: { slug: 'photo-course-en', name: 'Photography course for beginners', price: 80, currency: 'USD', buyer: 'emma@example.com', person: 'Emma Brown', shop: 'Mark’s Courses' },
  },

  async seed(db, { slug, name, price, currency, shop }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null);
    if (named.error) throw named.error;
    const { error } = await db.from('products').insert({ name, slug, price, currency, description: name, is_active: true });
    if (error) throw error;
    // Marek's store already has the old account's webhook, so the wizard asks for one on the new account.
    const key = process.env.STRIPE_SECRET_KEY;
    const sentinel = 'env_config_sentinel';
    const webhook = await db.from('stripe_configurations').insert({ mode: 'test', encrypted_key: sentinel, encryption_iv: sentinel, encryption_tag: sentinel,
      key_prefix: key.slice(0, 8), key_last_4: key.slice(-4), account_id: 'acct_1OldAccount', webhook_endpoint_id: 'we_1OldAccount', is_active: true });
    if (webhook.error) throw webhook.error;
  },

  steps: [
    {
      say: {
        pl: 'Marek założył spółkę i ma nowe konto Stripe. W sklepie otwiera Ustawienia, potem Płatności, i klika Skonfiguruj inny tryb.',
        en: 'Mark registered a company and has a new Stripe account. In the store he opens Settings, then Payments, and clicks Configure Another Mode.',
      },
      async run(r, { locale, data, m }) {
        await maskFilm(r.page, data.name, locale === 'pl' ? 'sklep.example.com' : 'store.example.com');
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        await r.click(button(r.page, m('settings.stripe.configureButton')).or(button(r.page, m('settings.stripe.configureAnother'))), { wide: true });
      },
    },
    {
      say: {
        pl: 'Przechodzi kreator i wkleja klucz nowego konta. Klika Waliduj klucz API, a potem Zapisz i zakończ. Kreator prosi: Skonfiguruj webhook na nowym koncie Stripe.',
        en: 'He walks through the wizard and pastes the new account’s key. He clicks Validate API Key, then Save & Complete. The wizard asks: Set up the webhook on the new Stripe account.',
      },
      shot: { name: 'krok-1-nowe-konto', alt: { pl: 'Ostatni ekran kreatora z prośbą o webhook na nowym koncie', en: 'The last wizard screen asking for a webhook on the new account' } },
      async run(r, { m }) {
        await r.click(button(r.page, m('stripe.wizard.step1.startButton')), { wide: true });
        await r.click(r.page.getByRole('heading', { name: m('stripe.wizard.step2.test.title') }));
        await r.click(button(r.page, m('stripe.wizard.step2.nextButton')), { wide: true });
        await r.click(button(r.page, m('stripe.wizard.step3.nextButton')), { wide: true });
        const field = r.page.locator('textarea');
        // Hidden under dots by the wizard; filled, not typed, so it never shows letter by letter.
        await r.click(field, { act: () => field.fill(secret) });
        const validate = button(r.page, m('stripe.wizard.step4.validateButton.validate'));
        const save = button(r.page, m('stripe.wizard.step4.saveButton.save'));
        await r.click(validate, { wide: true, act: async () => { await validate.click(); await save.waitFor({ timeout: 60_000 }); } });
        const asks = r.page.getByText(m('stripe.wizard.step5.webhook.setupRequired.title'));
        await r.click(save, { wide: true, act: async () => { await save.click(); await asks.waitFor({ timeout: 60_000 }); } });
        await r.look(asks);
        await r.shot(this.shot.name, [r.page.getByTestId('wizard-webhook-setup-required')], 12, 440);
      },
    },
    {
      say: {
        pl: 'Webhook ustawia się w sklepie: Ustawienia, zakładka Płatności. To przez niego nowe konto mówi sklepowi, że klient zapłacił.',
        en: 'The webhook is set up in the store: Settings, the Payments tab. It is how the new account tells the store that a customer has paid.',
      },
      shot: { name: 'krok-2-webhook', alt: { pl: 'Sekcja webhooka w ustawieniach płatności', en: 'The webhook section in the payment settings' } },
      async run(r, { m }) {
        const done = button(r.page, m('stripe.wizard.step5.doneButton'));
        const title = r.page.getByText(m('settings.stripe.webhook.title'), { exact: true });
        // Closing the wizard goes straight to the webhook section, not to the tax settings above it.
        await r.click(done, { wide: true, act: async () => {
          await done.click();
          await done.waitFor({ state: 'hidden' });
          await title.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        } });
        await r.look(title);
        await r.shot(this.shot.name, [title, r.page.getByText(m('settings.stripe.webhook.description'))], 12, 440);
      },
    },
    {
      say: {
        pl: 'Na koniec próbny zakup. Ewa płaci kartą testową i dostaje potwierdzenie z linkiem do kursu.',
        en: 'Last, a test purchase. Emma pays with a test card and gets a confirmation with a link to the course.',
      },
      shot: { name: 'krok-3-zakup', alt: { pl: 'Potwierdzenie próbnego zakupu kursu', en: 'Confirmation of the test purchase of the course' } },
      async run(r, { locale, data, m }) {
        const page = r.page;
        await page.context().clearCookies({ name: /^sb-/ });
        const email = page.getByPlaceholder('you@example.com').first();
        await page.goto(`/${locale}/p/${data.slug}`, { timeout: 180_000 });
        const pay = page.getByRole('button', { name: new RegExp(`^${m('checkout.payButton').split(' ')[0]}`) }).first();
        await pay.waitFor({ timeout: 120_000 });
        await r.arrive(page.getByRole('heading', { name: data.name }));
        await waitForHydration(email);
        await email.fill(data.buyer);
        await page.getByPlaceholder(/Kowalski|Doe|Smith/).fill(data.person);
        const card = page.frameLocator('iframe[src*="elements-inner-payment"]');
        await card.locator('input[name="number"]').fill('4242424242424242', { timeout: 120_000 });
        await card.locator('input[name="expiry"]').fill('12/34');
        await card.locator('input[name="cvc"]').fill('123');
        const sent = page.getByText(m('paymentStatus.magicLinkSent'));
        await r.click(pay, { wide: true, act: async () => { await pay.click(); await sent.waitFor({ timeout: 120_000 }); } });
        await r.look(sent);
        await r.shot(this.shot.name, [page.getByText(m('paymentStatus.paymentSuccessful')), sent, page.getByText(/\*\*\*@/)], 32, 440);
      },
    },
  ],
};

const button = (page, name) => page.getByRole('button', { name, exact: true });

/** The panel names the Stripe account behind the key and its own localhost address;
 *  the film shows the product and an example public address instead. */
async function maskFilm(page, name, host) {
  await page.addInitScript(({ shop, address }) => {
    const clean = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) {
        if (/ sandbox$/i.test(node.data.trim()) || /^acct_/.test(node.data.trim())) node.data = shop;
        else if (/http:\/\/localhost:\d+/.test(node.data)) node.data = node.data.replace(/http:\/\/localhost:\d+/, address);
      }
    };
    new MutationObserver(() => document.body && clean()).observe(document, { subtree: true, childList: true, characterData: true });
  }, { shop: name, address: `https://${host}` });
}
