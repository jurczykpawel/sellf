/** Posts of one language. The Polish file owns the date; drafts show only in dev and in build:drafts. */
import { getCollection, type CollectionEntry } from 'astro:content';
import { listOrder, topics } from '../blog-validation.mjs';
import { leadsShop } from '../leads.mjs';
import type { Locale } from './content';

export interface Post {
  slug: string;
  url: string;
  entry: CollectionEntry<'blog'>;
  title: string;
  description: string;
  date: Date;
  updated: Date;
  topic: ReturnType<typeof category>;
  cover: CollectionEntry<'blog'>['data']['cover'];
  draft: boolean;
}
const showDrafts = import.meta.env.DEV || process.env.BLOG_DRAFTS === 'true';
export const blogHome = (locale: Locale) => (locale === 'pl' ? '/blog/' : '/en/blog/');

export function category(locale: Locale, key: keyof typeof topics) {
  return { key, name: topics[key][locale], url: `${blogHome(locale)}kategoria/${topics[key].slug}/` };
}
/** Categories that have something to show, in the order of the list in blog-validation.mjs. */
export const categoriesOf = (locale: Locale, posts: Post[]) =>
  (Object.keys(topics) as (keyof typeof topics)[]).filter((key) => posts.some((post) => post.topic.key === key)).map((key) => category(locale, key));
/** `BreadcrumbList` of a blog page; `trail` is what stands after Blog. */
export const breadcrumbList = (locale: Locale, trail: { name: string; url: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [{ name: 'Sellf', url: locale === 'pl' ? '/' : '/en/' }, { name: 'Blog', url: blogHome(locale) }, ...trail].map(({ name, url }, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name,
    item: `https://sellf.app${url}`,
  })),
});

export async function postsFor(locale: Locale): Promise<Post[]> {
  const all = await getCollection('blog', ({ data }) => showDrafts || !data.draft);
  const polish = new Map(all.filter((e) => !e.id.startsWith('en/')).map((e) => [e.id, e]));
  const posts = all
    .filter((e) => e.id.startsWith('en/') === (locale === 'en'))
    .flatMap((entry) => {
      const slug = entry.id.replace(/^en\//, '');
      const source = polish.get(slug);
      if (!source) return [];
      const { date = new Date() } = source.data;
      return [
        {
          slug,
          url: `${blogHome(locale)}${slug}/`,
          entry,
          title: entry.data.title,
          description: entry.data.description,
          date,
          updated: entry.data.updated ?? source.data.updated ?? date,
          topic: category(locale, entry.data.topic),
          cover: entry.data.cover,
          draft: !!entry.data.draft,
        },
      ];
    });
  return listOrder(posts, (post) => post.topic.key);
}
/** Sign-up form after every film; without both shop settings the film ends with the demo button. */
export const filmShop = leadsShop(process.env);
export const formatDate = (date: Date, locale: Locale) =>
  date.toLocaleDateString(locale === 'pl' ? 'pl-PL' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const blogCopy = {
  pl: {
    title: 'Blog Sellfa',
    lead: 'Jak zarabiać na funkcjach Sellfa: lejki, produkty i integracje, pokazane na żywym sklepie.',
    metaDescription: 'Poradniki dla sprzedawców i soloprenerów: jakie produkty sprzedawać w Sellfie, jakie lejki budować i jak je skonfigurować krok po kroku.',
    empty: 'Pierwsze wpisy są w przygotowaniu',
    emptyText: 'Zanim się pojawią, zobacz, co Sellf potrafi już dziś.',
    emptyCta: 'Zobacz funkcje Sellfa',
    back: 'Wszystkie wpisy',
    categories: 'Kategorie',
    crumbs: 'Ścieżka',
    feed: 'Kanał RSS',
    draft: 'Szkic, niewidoczny na stronie',
    updated: 'Aktualizacja:',
    film: { play: 'Odtwórz film', title: 'Wypróbuj to w Sellfie', cta: 'Otwórz demo', replay: 'Obejrzyj ponownie' },
    form: {
      privacy: 'Wyślemy Ci link do darmowego PDF. Administrator danych: Paweł Jurczyk.',
      privacyLink: 'Polityka prywatności',
      // The same words and version as in the shop's product: the shop records them as the proof of consent.
      consent: { text: 'Chcę dostawać maile o nowych wpisach na blogu Sellfa. Mogę wypisać się w każdej chwili.', version: '1:pl' },
      messages: {
        title: 'Pierwsza sprzedaż w 10 krokach', submit: 'Wyślij mi PDF', emailLabel: 'Adres e-mail', placeholder: 'twoj@email.com',
        verifying: 'Sprawdzam…', solving: 'Sprawdzam…', submitting: 'Wysyłam…', success: 'Sprawdź skrzynkę i kliknij link w mailu.',
        invalidEmail: 'Wpisz poprawny adres e-mail.', rejected: 'Nie przyjęliśmy zgłoszenia. Spróbuj ponownie albo pomiń.',
        rateLimit: 'Za dużo prób. Spróbuj później albo pomiń.', networkError: 'Nie udało się wysłać. Spróbuj ponownie albo pomiń.', dismiss: 'Pomiń',
      },
    },
    next: 'Sprzedawaj na własnych zasadach',
    nextText: 'Sellf działa na Twoim serwerze i nie pobiera prowizji od sprzedaży. Sprawdź, która licencja pasuje do Twojego sklepu.',
    nextCta: 'Zobacz licencje i ceny',
  },
  en: {
    title: 'Sellf blog',
    lead: 'How to earn with Sellf features: funnels, products and integrations, shown in a working shop.',
    metaDescription: 'Guides for sellers and solopreneurs: which products to sell with Sellf, which funnels to build and how to set them up step by step in your shop.',
    empty: 'The first posts are on the way',
    emptyText: 'Until then, see what Sellf can do today.',
    emptyCta: 'See Sellf features',
    back: 'All posts',
    categories: 'Categories',
    crumbs: 'Breadcrumbs',
    feed: 'RSS feed',
    draft: 'Draft, not on the live site',
    updated: 'Updated:',
    film: { play: 'Play the film', title: 'Try it in Sellf', cta: 'Open the demo', replay: 'Watch again' },
    form: {
      privacy: 'We will email you a link to the free PDF. Data controller: Paweł Jurczyk.',
      privacyLink: 'Privacy policy',
      consent: { text: 'Email me about new posts on the Sellf blog. I can unsubscribe at any time.', version: '1:en' },
      messages: {
        title: 'Your first sale in 10 steps', submit: 'Send me the PDF', emailLabel: 'Email address', placeholder: 'you@example.com',
        verifying: 'Checking…', solving: 'Checking…', submitting: 'Sending…', success: 'Check your inbox and click the link in the email.',
        invalidEmail: 'Enter a valid email address.', rejected: 'We could not accept this. Try again or skip.',
        rateLimit: 'Too many attempts. Try later or skip.', networkError: 'We could not send it. Try again or skip.', dismiss: 'Skip',
      },
    },
    next: 'Sell on your own terms',
    nextText: 'Sellf runs on your server and takes no commission on sales. Check which licence fits your shop.',
    nextCta: 'See licences and pricing',
  },
};
