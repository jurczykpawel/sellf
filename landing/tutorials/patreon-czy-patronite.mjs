// Reuse the test checkout, account masking, webhook delivery and cleanup.
import membership from './alternatywa-dla-patreon.mjs';

const scenes = [
  {
    pl: 'Patreon czy Patronite, jeśli nagrywasz filmy o rowerach? Dla widzów z Polski wybrałbym Patronite. Mogą płacić blikiem. A jeśli oglądają Cię w wielu krajach, Patreon pokaże im ceny w ich walutach.',
    en: 'Patronite or Patreon for a cycling channel? For viewers in Poland I’d pick Patronite. They can pay with BLIK. If people watch from several countries, Patreon shows them prices in their own currencies.',
    alt: { pl: 'Klub rowerowy Filipa z miesięczną ceną na telefonie', en: 'Philip’s cycling club and its monthly price on a phone' },
  },
  {
    pl: 'Filip ma jeszcze jedną możliwość. Na własnej stronie w Sellfie za dwadzieścia pięć złotych miesięcznie udostępnia trasy na weekend. Po zakupie i potwierdzeniu adresu widz otwiera opis trasy i pobiera mapę.',
    en: 'Philip has another option. On his own site in Sellf he shares weekend rides for twenty five Polish złoty a month. After paying and confirming her email, a viewer opens the route notes and downloads a map.',
    alt: { pl: 'Opis sobotniej trasy i mapa do pobrania', en: 'Saturday ride notes and a downloadable map' },
  },
  {
    pl: 'W Moich zakupach sprawdza termin odnowienia. Przy osiemdziesięciu osobach Filipowi zostaje co miesiąc o dwadzieścia siedem złotych więcej niż na Patronite. Przy dwudziestu tańszy byłby Patronite.',
    en: 'Under My Purchases she checks the renewal date. With eighty riders Philip keeps about twenty seven złoty more each month than on Patronite. With twenty riders Patronite would cost less.',
    alt: { pl: 'Data odnowienia członkostwa w klubie', en: 'The cycling club membership renewal date' },
  },
];

export default {
  ...membership,
  data: {
    pl: {
      slug: 'klub-filipa', shop: 'Rowerem z Filipem', name: 'Klub rowerowy Filipa', currency: 'PLN', price: 25, fan: ['ola', 'Ola Lis'],
      about: 'Co piątek nowa trasa na weekend i mapa do pobrania.', note: 'Sobota nad jeziorem',
      text: '**32 km · 2 godziny · szuter**\n\nStart przy stacji. Na ósmym kilometrze skręć za mostem w lewo. Wracamy przez las.', file: 'Mapa pętli nad jeziorem',
    },
    en: {
      slug: 'philips-club', shop: 'Ride with Philip', name: 'Philip’s cycling club', currency: 'PLN', price: 25, fan: ['rose', 'Rose Hill'],
      about: 'A new weekend ride and downloadable map every Friday.', note: 'Saturday at the lake',
      text: '**32 km · 2 hours · gravel**\n\nStart at the station. At kilometre eight turn left after the bridge. Return through the woods.', file: 'Lake loop map',
    },
  },
  steps: membership.steps.map((step, i) => ({
    ...step, say: { pl: scenes[i].pl, en: scenes[i].en }, shot: { ...step.shot, alt: scenes[i].alt },
  })),
};
