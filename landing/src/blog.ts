/** Posts of one language. The Polish file owns the date; drafts show only in dev and in build:drafts. */
import { getCollection, type CollectionEntry } from 'astro:content';
import { topics } from '../blog-validation.mjs';
import type { Locale } from './content';

export interface Post {
  slug: string;
  url: string;
  entry: CollectionEntry<'blog'>;
  title: string;
  description: string;
  date: Date;
  updated: Date;
  topic: string;
  cover: CollectionEntry<'blog'>['data']['cover'];
  draft: boolean;
}
const showDrafts = import.meta.env.DEV || process.env.BLOG_DRAFTS === 'true';
export const blogHome = (locale: Locale) => (locale === 'pl' ? '/blog/' : '/en/blog/');

export async function postsFor(locale: Locale): Promise<Post[]> {
  const all = await getCollection('blog', ({ data }) => showDrafts || !data.draft);
  const polish = new Map(all.filter((e) => !e.id.startsWith('en/')).map((e) => [e.id, e]));
  return all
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
          topic: topics[entry.data.topic][locale],
          cover: entry.data.cover,
          draft: !!entry.data.draft,
        },
      ];
    })
    .sort((a, b) => b.date.valueOf() - a.date.valueOf());
}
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
    feed: 'Kanał RSS',
    draft: 'Szkic, niewidoczny na stronie',
    updated: 'Aktualizacja:',
    film: { play: 'Odtwórz film', title: 'Wypróbuj to w Sellfie', cta: 'Otwórz demo', replay: 'Obejrzyj ponownie' },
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
    feed: 'RSS feed',
    draft: 'Draft, not on the live site',
    updated: 'Updated:',
    film: { play: 'Play the film', title: 'Try it in Sellf', cta: 'Open the demo', replay: 'Watch again' },
    next: 'Sell on your own terms',
    nextText: 'Sellf runs on your server and takes no commission on sales. Check which licence fits your shop.',
    nextCta: 'See licences and pricing',
  },
};
