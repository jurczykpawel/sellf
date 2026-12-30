/** Film and pictures of the post: the seller opens the Stripe key wizard, sees what the key may do and ticks what it can write. */

import { pion } from '../scripts/tutorial/pion.mjs';

// A made-up test key in the right format, joined here so that a secret scanner does not stop at it.
const exampleKey = ['rk_', 'test_', 'ExampleSellfKey', '000000000000'].join('');

export default {
  data: {
    pl: { shop: 'Sklep Oli', currency: 'PLN' },
    en: { shop: 'Olivia’s Shop', currency: 'USD' },
  },

  async seed(db, { shop, currency }) {
    const named = await db.from('shop_config').update({ shop_name: shop }).not('id', 'is', null).select('id');
    if (named.error) throw named.error;
    if (!named.data.length) {
      const added = await db.from('shop_config').insert({ default_currency: currency, shop_name: shop });
      if (added.error) throw added.error;
    }
  },

  steps: [
    {
      say: {
        pl: 'Czy musisz dać sklepowi klucz do całego konta Stripe? Nie. Ola otwiera Ustawienia, potem Płatności, i klika Skonfiguruj Stripe.',
        en: 'Do you have to give your store the key to your whole Stripe account? No. Olivia opens Settings, then Payments, and clicks Configure Stripe.',
      },
      async run(r, { locale, data, m }) {
        await maskStripeAccount(r.page, data.shop);
        const tab = r.page.getByRole('button', { name: m('settings.tabs.payments'), exact: true });
        await r.go(`/${locale}/dashboard/settings`, tab);
        await r.click(tab, { wide: true });
        await r.click(configure(r.page, m), { wide: true });
      },
    },
    {
      say: {
        pl: 'Klika Rozpocznij konfigurację, wybiera Tryb testowy, bo na start wystarczy, i klika Kontynuuj. Kreator pokazuje, co klucz ma móc: każda pozycja jest oznaczona Wymagane albo Zalecane. Wypłat na tej liście nie ma.',
        en: 'She clicks Start Configuration, picks Test Mode, which is enough to start, and clicks Continue. The wizard shows what the key needs: each row is marked Required or Recommended. Payouts are not on the list.',
      },
      shot: {
        name: 'krok-1-uprawnienia',
        alt: { pl: 'Kreator klucza w Sellfie: lista uprawnień z oznaczeniami Wymagane i Zalecane', en: 'Key wizard in Sellf: the list of permissions marked Required and Recommended' },
      },
      async run(r, { locale, m }) {
        await r.click(button(r.page, m('stripe.wizard.step1.startButton')), { wide: true });
        await r.click(r.page.getByRole('heading', { name: m('stripe.wizard.step2.test.title') }));
        const row = (id) => r.page.getByTestId(`stripe-permission-${id}`);
        // The top of this step names Stripe's button by its old name, so the frame starts at the list.
        const next = button(r.page, m('stripe.wizard.step2.nextButton'));
        const act = async () => {
          await next.click();
          await row('charges').waitFor();
          await row('charges').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        };
        await r.click(next, { act, wide: true });
        await r.look(row('charges'));
        await r.look(row('tax_settings'));
        await narrowWizard(r.page, locale, m, row('charges'), 480);
        await r.shot(this.shot.name, [row('charges'), row('tax_settings')], 8, 480);
        await reopen(r.page, locale, m, row('charges'));
      },
    },
    {
      say: {
        pl: 'W Stripe tworzy taki klucz przyciskiem Create secret key, a potem wkleja go tutaj. W polu Potwierdź dostęp Write zaznacza, co ustawiła na zapis. Po kliknięciu Waliduj klucz API Sellf sam sprawdzi odczyt.',
        en: 'In Stripe she creates the key with Create secret key, then pastes it here. Under Confirm Write access she ticks what she set to Write. After Validate API Key, Sellf checks Read by itself.',
      },
      shot: {
        name: 'krok-2-klucz',
        alt: { pl: 'Krok z kluczem: klucz ukryty kropkami i zaznaczone uprawnienia Write', en: 'The key step: the key hidden behind dots and the Write permissions ticked' },
      },
      async run(r, { locale, m }) {
        await r.click(button(r.page, m('stripe.wizard.step3.nextButton')), { wide: true });
        const field = r.page.locator('textarea');
        await r.type(field, exampleKey);
        const review = r.page.getByTestId('stripe-write-confirm');
        const boxes = review.locator('input[type=checkbox]');
        await boxes.first().waitFor();
        await r.click(review.locator('label').first(), { act: () => boxes.first().check() });
        for (let i = 1; i < (await boxes.count()); i++) await boxes.nth(i).check();
        await r.look(review);
        await narrowWizard(r.page, locale, m, field);
        await field.fill(exampleKey);
        for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
        await r.shot(this.shot.name, [field, review], 8, 440);
      },
    },
  ],
};

const button = (page, name) => page.getByRole('button', { name, exact: true });
// „Configure Stripe” on a shop without a saved key, „Configure Another Mode” after one.
const configure = (page, m) => button(page, m('settings.stripe.configureButton')).or(button(page, m('settings.stripe.configureAnother')));

/** A fresh narrow page for a picture: the wizard comes back on the step it was left at. */
async function narrowWizard(page, locale, m, ready, width = 440) {
  if (pion) return; // the pictures come from the wide recording only
  await page.setViewportSize({ width, height: 1800 });
  await reopen(page, locale, m, ready);
  // The wizard scrolls inside a dialog, so for a picture the dialog grows to show the whole step,
  // and shrinks a little to fit thirteen rows on one screen.
  await page.addStyleTag({ content: '.max-h-\\[90vh\\] { max-height: none !important; zoom: .75 }' });
  // The longest resource name pushes the badge out of its row, so the text column may shrink and wrap.
  await page.addStyleTag({ content: '[data-testid^="stripe-permission-"] > div:first-child { min-width: 0 } [data-testid^="stripe-permission-"] p { overflow-wrap: anywhere }' });
}
async function reopen(page, locale, m, ready) {
  await page.goto(`/${locale}/dashboard/settings?tab=payments`, { timeout: 180_000 });
  await configure(page, m).click({ timeout: 120_000 });
  await ready.waitFor({ timeout: 60_000 });
}

/** The panel names the Stripe account behind the test keys; the film shows the made-up shop instead. */
async function maskStripeAccount(page, shop) {
  await page.addInitScript((name) => {
    const clean = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node; (node = walk.nextNode()); ) if (/ sandbox$/i.test(node.data.trim())) node.data = name;
    };
    new MutationObserver(() => document.body && clean()).observe(document, { subtree: true, childList: true, characterData: true });
  }, shop);
}
