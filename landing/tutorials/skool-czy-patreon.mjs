/** Film and pictures of the post: a guitar club sold as a monthly subscription; same build as the garden club film. */
import base from './skool-czy-circle.mjs';

const says = [
  {
    pl: 'Gdzie uczyć widzów co miesiąc: w Skool, na Patreonie, a może masz już Discorda? Kuba uczy gitary. W Sellfie ma stronę klubu i abonament za trzydzieści dziewięć złotych miesięcznie.',
    en: 'Where should you teach your viewers every month: Skool, Patreon, or a Discord you already have? Jake teaches guitar. In Sellf he has a club page and a subscription of ten dollars a month.',
  },
  {
    pl: 'Tomek płaci kartą i loguje się. Na stronie dla członków ma zaproszenie na Discorda i lekcję tego miesiąca.',
    en: 'Emma pays by card and signs in. On the members’ page she finds the Discord invite and this month’s lesson.',
  },
  {
    pl: 'Kuba widzi tę wpłatę w Płatnościach, ze statusem Zakończona. Kolejne opłaty pobierają się same co miesiąc.',
    en: 'Jake sees that payment in Payments, marked Completed. The next charges come out every month on their own.',
  },
  {
    pl: 'Lekcje i rozmowy zostają u Kuby, a Sellf pilnuje opłat i dostępu.',
    en: 'The lessons and the chats stay with Jake, while Sellf handles payments and access.',
  },
];
const alts = [
  { pl: 'Strona abonamentu klubu gitarowego z ceną 39 złotych miesięcznie', en: 'A guitar club membership page with a price of 10 dollars a month' },
  { pl: 'Strona dla członków z zaproszeniem na Discorda', en: 'The members’ page with the Discord invite' },
];

export default {
  ...base,
  data: {
    pl: {
      slug: 'gitarowy-klub', currency: 'PLN', price: 39, vat: 23, name: 'Gitarowy klub Kuby', who: 'tomek', full: 'Tomasz Wójcik', shop: 'Gitara z Kubą',
      about: 'Gitara z Kubą. Co miesiąc nowa lekcja i serwer dla członków.', title: 'Lekcja miesiąca',
      text: '[Zaproszenie na Discorda klubu](https://example.com/gitarowy-klub)\n\nW tym miesiącu: bicie w rytmie bossa novy, z nagraniem i tabulaturą.',
    },
    en: {
      slug: 'guitar-club', currency: 'USD', price: 10, name: 'Jake’s guitar club', who: 'emma', full: 'Emma Clark', shop: 'Jake’s Guitar',
      about: 'Jake’s Guitar. A new lesson every month and a server for members.', title: 'Lesson of the month',
      text: '[Join the club’s Discord](https://example.com/guitar-club)\n\nThis month: a bossa nova strumming pattern, with a video and tabs.',
    },
  },
  steps: base.steps.map((step, i) => ({
    ...step,
    say: says[i],
    ...(step.shot && { shot: { ...step.shot, alt: alts[i] } }),
  })),
};
