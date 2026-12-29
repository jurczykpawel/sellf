/** Film and pictures of the post: the same tip-on-your-own-page path as in the Ko-fi post, with a coffee and Polish złoty. */
import base from './ko-fi-czy-buy-me-a-coffee.mjs';
import { asLiveOrders } from './ile-zostaje-z-kursu-za-299-zl.mjs';

const common = { currency: 'PLN', min: 5, presets: [10, 15, 30], chosen: 15 };
const says = [
  {
    pl: 'Jak przyjąć kawę na własnej stronie? Tomek klika link na Instagramie i na telefonie otwiera stronę Kasi. Na górze jest kilka słów o Kasi, a niżej widać, kto ostatnio wsparł.',
    en: 'How do you take a coffee on your own page? Jake taps a link on Instagram and opens Chloe’s page on his phone. A few words about Chloe come first, then who has chipped in lately.',
  },
  {
    pl: 'Tomek wybiera piętnaście złotych. W polu Powiedz coś miłego Tomek dziękuje Kasi za przepis na sernik.',
    en: 'Jake picks fifteen złoty. Under Say something nice Jake thanks Chloe for the cheesecake recipe.',
  },
  {
    pl: 'Tomek podaje e-mail i imię, a potem płaci kartą, bez zakładania konta. Po chwili Tomek widzi potwierdzenie.',
    en: 'Jake types his email and name, then pays by card without creating an account. A moment later Jake sees the confirmation.',
  },
  {
    pl: 'Kasia otwiera Płatności, klika Szczegóły i czyta wiadomość od Tomka. Opłatę za kartę bierze Stripe, a Sellf nie pobiera prowizji.',
    en: 'Chloe opens Payments, clicks Details and reads the message from Jake. Stripe takes the card fee, and Sellf takes no platform fee.',
  },
];
const alts = {
  0: { pl: 'Strona wpłat Kasi na telefonie: ikona kawy, opis i lista mecenasów', en: 'Chloe’s support page on a phone: coffee icon, a few words and recent supporters' },
  1: { pl: 'Trzy propozycje kwot i pole na własną, z wybraną kawą za 15 zł, na telefonie', en: 'Three suggested amounts and an own-amount field, a 15 zł coffee chosen, on a phone' },
  3: { pl: 'Szczegóły płatności z wiadomością od Tomka', en: 'Payment details with the message from Jake' },
};

export default {
  data: {
    pl: {
      ...common, slug: 'kawa-dla-kasi', name: 'Kawa dla Kasi', buyer: 'Tomek Nowak', email: 'tomek@example.com', message: 'Dzięki za przepis na sernik!',
      about: 'Piekę i pokazuję to na Instagramie. Kawa pomaga testować przepisy.', placeholder: 'Dzięki za przepisy!', supporters: [['Piotr Wiśniewski', 15], ['Ola Zielińska', 30], ['Adam Lis', 10]],
    },
    en: {
      ...common, slug: 'coffee-for-chloe', name: 'Coffee for Chloe', buyer: 'Jake Newman', email: 'jake@example.com', message: 'Thanks for the cheesecake recipe!',
      about: 'I bake and share it on Instagram. Coffee helps me test recipes.', placeholder: 'Thanks for the recipes!', supporters: [['Peter Walker', 15], ['Olivia Green', 30], ['Adam Fox', 10]],
    },
  },

  async seed(db, data) {
    await base.seed(db, data);
    const { error } = await db.from('products').update({ icon: '☕' }).eq('slug', data.slug);
    if (error) throw error;
  },

  steps: base.steps.map((step, i) => ({
    ...step,
    say: says[i],
    ...(step.shot && { shot: { ...step.shot, alt: alts[i] } }),
    // The buyer's order is a test one; the last step opens it in Payments.
    ...(i === 3 && { async run(r, context) { await asLiveOrders(r.db); await step.run.call(this, r, context); } }),
  })),
};
