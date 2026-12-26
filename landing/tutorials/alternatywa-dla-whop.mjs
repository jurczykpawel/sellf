import { membership, purchase, showCheckout } from './membership-checkout.mjs';

export default {
  ...membership,
  data: {
    pl: {
      slug: 'ulica', currency: 'USD', price: 15, name: 'Fotografia uliczna', shop: 'Kadry Tomka',
      domain: 'kadry-tomka.example', fan: ['ewa', 'Ewa Nowak'],
      about: 'Co piątek omawiamy Wasze zdjęcia. W tym tygodniu szukamy odbić w witrynach.',
      note: 'Piątkowy przegląd', text: 'Wybierz jedno zdjęcie z odbiciem i wyślij je do czwartku.',
    },
    en: {
      slug: 'street', currency: 'USD', price: 15, name: 'Street photography', shop: 'Tom’s Photos',
      domain: 'tomsphotos.example', fan: ['sarah', 'Sarah Hill'],
      about: 'We review your photos every Friday. This week we’re looking for reflections in shop windows.',
      note: 'Friday review', text: 'Pick one photo of a reflection and send it by Thursday.',
    },
  },
  steps: [
    {
      say: {
        pl: 'Czy opłaca mi się przenieść grupę z Whop na własną stronę? Tomek co piątek omawia zdjęcia z ulicy. Tu, pod swoim adresem, przyjmuje zapisy do grupy.',
        en: 'Would I save money by moving my group from Whop to my own site? Tom reviews street photos every Friday. This is where he takes signups, on his own domain.',
      },
      shot: { name: 'krok-1', alt: { pl: 'Strona grupy Tomka na telefonie z ceną 15 dolarów miesięcznie', en: 'Tom’s group checkout on a phone at $15 a month' } },
      async run(r, context) {
        await showCheckout(r, context, this.shot.name);
      },
    },
    {
      say: {
        pl: 'Ewa płaci kartą piętnaście dolarów za miesiąc. Przy sześćdziesięciu osobach Tomek zbiera dziewięćset dolarów. Jeśli sam rozlicza podatki, przy amerykańskich kartach w Whop zostałoby mu o prawie dziesięć dolarów więcej.',
        en: 'Sarah pays fifteen dollars a month by card. Sixty members bring in nine hundred dollars. With domestic US cards and Tom handling taxes, he’d keep almost ten dollars more on Whop.',
      },
      async run(r, { data }) {
        await purchase(r, data);
      },
    },
    {
      say: {
        pl: 'A co widzi Ewa po zakupie? W Moich zakupach sprawdza, kiedy zapłaci kolejny raz. Jeśli chce odejść, sama klika Anuluj subskrypcję. Do końca opłaconego miesiąca ma dostęp.',
        en: 'What does Sarah see after checkout? In My Purchases she can check her next payment date and choose Cancel subscription. She keeps access for the rest of the paid month.',
      },
      shot: { name: 'krok-2', alt: { pl: 'Moje zakupy z datą odnowienia i przyciskiem Anuluj subskrypcję', en: 'My Purchases showing the renewal date and Cancel subscription button' } },
      async run(r, { locale, m }) {
        const cancel = r.page.getByRole('button', { name: m('myPurchases.subscriptions.cancelButton'), exact: true });
        await r.go(`/${locale}/my-purchases`, cancel);
        const row = cancel.locator('xpath=ancestor::div[contains(@class,"border")][1]');
        await r.look(row.getByText(m('myPurchases.subscriptions.renewsAt')).last());
        await r.look(cancel);
        await r.page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await r.shot(this.shot.name, [row], 12, 440);
      },
    },
  ],
};
