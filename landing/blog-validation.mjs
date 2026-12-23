/** Blog rules: every post goes out in Polish and English together, with the SEO basics. Run alone: bun run check:blog. */
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

export const locales = ['pl', 'en'];
const [defaultLocale] = locales;
/** What a post is about: one key in both files, shown on the list and in the post. */
export const topics = {
  funnels: { pl: 'Lejki', en: 'Funnels' },
  products: { pl: 'Produkty', en: 'Products' },
  integrations: { pl: 'Integracje', en: 'Integrations' },
};
/** Texts of the drawn cover (Cover.astro); `field` is optional, not every product asks for something. */
export const coverTexts = ['product', 'price', 'button', 'result'];
/** Places on the landing a post can send a buyer to; a test checks that they exist in the built page. */
export const offerAnchors = [
  'features', 'pricing', 'deploy-paths', 'faq', 'checkout', 'login-wall', 'subscriptions', 'tax',
  'use-cases', 'how-it-works', 'fee-comparison', 'start',
  'feature-dashboard', 'feature-payments', 'feature-orders', 'feature-events', 'feature-templates',
  'feature-affiliate', 'feature-licenses', 'feature-tutorials', 'feature-subscriptions', 'feature-embed',
  'feature-coupons', 'feature-webhooks', 'feature-leads', 'feature-waitlist', 'feature-delivery',
  'feature-funnels', 'feature-oto', 'feature-pwyw',
];
export const rules = {
  suffix: ' · Sellf',
  tag: [50, 58], // characters of the whole <title>
  description: [140, 155],
  lead: 40, // the main phrase has to stand in the first words of the text
  minWords: 300,
  minHeadings: 2,
  leadWords: 60, // the first paragraph is the answer a search engine or an assistant quotes
  leadSentences: [2, 3],
  question: {
    pl: /^(jak|jaki|jaka|jakie|ile|czy|co|kiedy|gdzie|dlaczego|czemu|który|która|które|kto|skąd|po co)(?!\p{L})/iu,
    en: /^(how|what|why|when|where|which|who|can|do|does|is|are|should)(?!\p{L})/iu,
  },
  bots: ['Googlebot', 'OAI-SearchBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot'],
  translation: [0.6, 1.7],
  vagueLinks: /^(tutaj|tu|kliknij|więcej|czytaj więcej|here|click here|more|read more)$/i,
};

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const words = (s) => s.match(/[\p{L}\p{N}]+(?:\.\p{N}+)*/gu) ?? [];
const fold = (s) => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
// Polish inflects, so a long word of the phrase is matched by its stem, a short one exactly.
const mentions = (phrase, text) => {
  const found = words(fold(text));
  return words(fold(phrase)).every((w) => found.some((x) => (w.length > 4 ? x.startsWith(w.slice(0, -2)) : x === w)));
};
const plain = (md) =>
  md
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s.*$/gm, ' ')
    .replace(/[*_`>#]/g, '');
// A full stop ends a sentence before a capital or a digit, unless it closes an abbreviation.
const sentenceEnd = /(?<!(?<!\p{L})(?:np|m\.in|tzw|ok|e\.g|i\.e))[.!?…]+["”’)]*\s+(?=["„“(]?[\p{Lu}\p{N}])/u;
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag)?.[1];
const fileOf = (code, slug) => `src/content/blog/${code === defaultLocale ? '' : `${code}/`}${slug}.md`;

function readPosts(dir) {
  return Object.fromEntries(
    locales.map((code) => {
      const folder = code === defaultLocale ? dir : path.join(dir, code);
      const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.md')) : [];
      return [
        code,
        Object.fromEntries(
          files.map((f) => {
            const slug = f.slice(0, -3);
            const [, head = '', body = ''] = FRONT.exec(fs.readFileSync(path.join(folder, f), 'utf8')) ?? [];
            const data = parse(head) ?? {};
            return [slug, { file: fileOf(code, slug), data, body, draft: data.draft === true }];
          }),
        ),
      ];
    }),
  );
}

/** Markdown and HTML links of a text. `local` is the path without the language prefix. */
function linksOf(body) {
  const raw = [
    ...[...body.matchAll(/(?<!!)\[([^\]]+)\]\(([^)\s]+)/g)].map((m) => ({ text: m[1], href: m[2] })),
    ...[...body.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ text: m[2].replace(/<[^>]+>/g, ''), href: m[1] })),
  ];
  return raw.map(({ text, href }) => {
    const internal = href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/assets/');
    return { text, href, internal, local: href.replace(/^\/en(?=\/)/, '') };
  });
}
const isOffer = (local) => local === '/' || offerAnchors.some((id) => local === `/#${id}`);
/** Films and pictures of a post; `pl/` and `-pl.` mark the language of the interface shown, so they match their twins. */
const mediaOf = (body) =>
  [...body.matchAll(/\s(?:src|data-poster|poster)="([^"]+)"|!\[[^\]]*\]\(([^)\s]+)/g)]
    .map((m) => (m[1] ?? m[2]).replace(new RegExp(`([/-])(${locales.join('|')})(?=[/.])`, 'g'), '$1*'))
    .sort();

/** What a post file must contain whatever its language. */
function seoProblems(post, code, slugs, published) {
  const { data, body } = post;
  const out = [];
  const tag = `${data.title ?? ''}${rules.suffix}`.length;
  if (tag < rules.tag[0] || tag > rules.tag[1]) out.push(`tytuł z dopiskiem „${rules.suffix.trim()}” ma ${tag} znaków, ma mieć ${rules.tag.join('–')}`);
  const length = String(data.description ?? '').length;
  if (length < rules.description[0] || length > rules.description[1]) out.push(`opis ma ${length} znaków, ma mieć ${rules.description.join('–')}`);
  const headings = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  if (!data.keyword) out.push('brak pola keyword: główna fraza, o którą pytają kupujący');
  else {
    if (!mentions(data.keyword, data.title ?? '')) out.push(`fraza „${data.keyword}” nie występuje w tytule`);
    if (!mentions(data.keyword, words(plain(body)).slice(0, rules.lead).join(' '))) out.push(`fraza „${data.keyword}” nie występuje w pierwszych ${rules.lead} słowach tekstu`);
    if (!headings.some((h) => mentions(data.keyword, h))) out.push(`fraza „${data.keyword}” nie występuje w żadnym nagłówku ##`);
  }
  if (headings.length < rules.minHeadings) out.push(`tylko ${headings.length} nagłówków ##, ma być co najmniej ${rules.minHeadings}`);
  const lead = body.replace(/<!--[\s\S]*?-->/g, '').split(/\n\s*\n/).map((block) => plain(block).trim()).find(Boolean) ?? '';
  const leadWords = lead.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (leadWords > rules.leadWords) out.push(`pierwszy akapit ma ${leadWords} słów, ma mieć do ${rules.leadWords}: to odpowiedź, którą cytuje wyszukiwarka i asystent AI`);
  const sentences = lead.split(sentenceEnd).filter(Boolean).length;
  if (sentences < rules.leadSentences[0] || sentences > rules.leadSentences[1]) out.push(`pierwszy akapit ma ${sentences} zdań, ma mieć ${rules.leadSentences.join('–')}`);
  // With the phrase in it, so a standing "What to watch out for" does not count as the buyer's question.
  if (!headings.some((h) => mentions(data.keyword ?? '', h) && (rules.question[code].test(h) || h.trim().endsWith('?'))))
    out.push(`żaden nagłówek ## z frazą nie jest pytaniem klienta (np. „${code === defaultLocale ? 'Jak' : 'How to'} …”)`);
  const count = words(plain(body)).length;
  if (count < rules.minWords) out.push(`${count} słów, ma być co najmniej ${rules.minWords}`);
  if (!Object.hasOwn(topics, data.topic ?? '')) out.push(`brak tematu: pole topic ma mieć jedną z wartości ${Object.keys(topics).join(', ')}`);
  const missing = coverTexts.filter((name) => !data.cover?.[name]);
  if (missing.length) out.push(`brak okładki: uzupełnij cover (${missing.join(', ')})`);
  for (const img of body.match(/<img\b[^>]*>/gi) ?? []) {
    const src = attr(img, 'src') ?? '?';
    if (!attr(img, 'alt')?.trim()) out.push(`obraz ${src} bez alt`);
    if (!attr(img, 'width') || !attr(img, 'height')) out.push(`obraz ${src} bez width i height (strona skacze przy ładowaniu)`);
  }
  for (const m of body.matchAll(/!\[([^\]]*)\]\(([^)\s]+)/g)) if (!m[1].trim()) out.push(`obraz ${m[2]} bez opisu alt`);
  const links = linksOf(body);
  for (const { text, href } of links) if (rules.vagueLinks.test(text.trim())) out.push(`link do ${href} ma tekst „${text.trim()}”: opisz, dokąd prowadzi`);
  const draftLinks = new Set();
  for (const { href, local } of links.filter((l) => l.internal)) {
    if (code !== defaultLocale && !href.startsWith(`/${code}/`)) out.push(`link ${href} bez prefiksu języka /${code}/ (czytelnik wyląduje w innej wersji)`);
    if (code === defaultLocale && locales.some((c) => c !== code && href.startsWith(`/${c}/`))) out.push(`link ${href} prowadzi do innej wersji językowej`);
    const linked = /^\/blog\/(?:([^/#]+)\/)?(?:#.*)?$/.exec(local);
    const known = isOffer(local) || local.startsWith('/privacy/') || (linked && (!linked[1] || slugs.has(linked[1])));
    if (!known) out.push(`link ${href} prowadzi do miejsca, którego nie ma na stronie`);
    else if (!post.draft && linked?.[1] && !published.has(linked[1])) draftLinks.add(href);
  }
  for (const href of draftLinks) out.push(`link ${href} prowadzi do szkicu: na stronie byłby 404`);
  if (!links.some((l) => l.internal && isOffer(l.local))) out.push('żadnego linku do oferty (/ albo /#pricing, /#features …): wpis ma prowadzić kupującego dalej');
  return out;
}

/** What the translation has to share with the Polish original: the same structure, its own words. */
function twinProblems(pl, tr) {
  const out = [];
  if (tr.data.title === pl.data.title) out.push('tytuł taki sam jak w oryginale (nieprzetłumaczony)');
  if (tr.data.description === pl.data.description) out.push('opis taki sam jak w oryginale (nieprzetłumaczony)');
  if (tr.data.topic !== pl.data.topic) out.push(`inny temat niż w oryginale (${tr.data.topic} zamiast ${pl.data.topic})`);
  if (tr.data.cover?.result && tr.data.cover.result === pl.data.cover?.result) out.push('okładka taka sama jak w oryginale (nieprzetłumaczona)');
  const [a, b] = [pl, tr].map((p) => words(plain(p.body)).length);
  if (b < a * rules.translation[0] || b > a * rules.translation[1]) out.push(`${b} słów przy ${a} w oryginale: tłumaczenie ma mieć od ${rules.translation[0] * 100}% do ${rules.translation[1] * 100}% tekstu`);
  const headings = (p) => (p.body.match(/^## /gm) ?? []).length;
  if (headings(pl) !== headings(tr)) out.push(`inna liczba nagłówków ## niż w oryginale (${headings(tr)} zamiast ${headings(pl)})`);
  if (mediaOf(pl.body).join() !== mediaOf(tr.body).join()) out.push('inne obrazy lub filmy niż w oryginale');
  const targets = (p) => [...new Set(linksOf(p.body).filter((l) => l.internal).map((l) => l.local))].sort().join();
  if (targets(pl) !== targets(tr)) out.push('inne linki wewnętrzne niż w oryginale');
  return out;
}

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && !Number.isNaN(Date.parse(value));
/** The Polish file owns the date; `updated` marks a later change and may differ per language. */
const changed = (post, original) => post.data.updated ?? original.data.updated ?? original.data.date;

const isReady = (posts, slug) => locales.every((code) => posts[code][slug] && !posts[code][slug].draft);

/** Every post in every language it has; `draft` means it is not out. */
export function allPosts(dir) {
  const posts = readPosts(dir);
  return Object.entries(posts[defaultLocale]).flatMap(([slug, original]) =>
    locales
      .filter((lang) => posts[lang][slug])
      .map((lang) => {
        const post = posts[lang][slug];
        return { ...post.data, slug, lang, draft: !isReady(posts, slug), date: original.data.date, updated: changed(post, original) };
      }),
  );
}

/** Posts that are out, newest first: what the sitemap, feeds, llms.txt and share images are built from. */
export const publishedPosts = (dir) => allPosts(dir).filter((p) => !p.draft).sort((a, b) => b.date.localeCompare(a.date));

/** Every problem of the blog in `dir`, one line each, starting with the file to open. */
export function blogProblems(dir) {
  const posts = readPosts(dir);
  const out = [];
  const slugs = new Set(Object.values(posts).flatMap((bySlug) => Object.keys(bySlug)));
  const published = new Set([...slugs].filter((slug) => isReady(posts, slug)));
  const seen = new Map();
  for (const slug of [...slugs].sort()) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) out.push(`src/content/blog: nazwa pliku ${slug}.md to adres strony; tylko małe litery bez polskich znaków, cyfry i myślniki`);
    const by = Object.fromEntries(locales.map((code) => [code, posts[code][slug]]));
    if (!by[defaultLocale]) out.push(`${Object.values(by).find(Boolean).file}: brak polskiego oryginału (${slug}.md)`);
    // Drafts meet the same rules, because the owner reads them. Versions go out together.
    const ready = locales.filter((code) => by[code] && !by[code].draft);
    const held = ready.length ? locales.filter((c) => !ready.includes(c)) : locales.filter((c) => !by[c] && by[defaultLocale]);
    for (const code of held) {
      out.push(`${fileOf(code, slug)}: wpis „${slug}” jest ${ready.length ? `gotowy w ${ready.join(', ')}` : 'szkicem'}, a w ${code} ${by[code] ? 'ma draft: true' : 'brakuje pliku'}; wypuszczamy wszystkie wersje naraz`);
    }
    for (const [code, post] of Object.entries(by).filter(([, found]) => found)) {
      const problems = seoProblems(post, code, slugs, published);
      const { date, updated } = post.data;
      if (!post.draft && code === defaultLocale && !isDay(date)) problems.push('brak daty publikacji: pole date w formacie RRRR-MM-DD');
      if (!post.draft && updated !== undefined && !isDay(updated)) problems.push('pole updated (data zmiany) ma mieć format RRRR-MM-DD');
      if (code !== defaultLocale && by[defaultLocale]) problems.push(...twinProblems(by[defaultLocale], post));
      for (const [field, label] of [['title', 'tytuł'], ['description', 'opis'], ['keyword', 'fraza']]) {
        const value = post.data[field];
        const key = `${code} ${field} ${String(value).trim().toLowerCase()}`;
        if (value && seen.has(key)) problems.push(`${label} „${value}” jest już we wpisie ${seen.get(key)}`);
        else seen.set(key, post.file);
      }
      out.push(...problems.map((m) => `${post.file}: ${m}`));
    }
  }
  return out;
}

/** What a crawler that runs no JavaScript misses on a built post page and in the publishing files. */
export function pageProblems(post, { html, sitemap, rss, llms }) {
  const prefix = post.lang === defaultLocale ? '' : `${post.lang}/`;
  const path = `blog/${post.slug}/`;
  const url = `https://sellf.app/${prefix}${path}`;
  const page = `${prefix}${path}index.html`;
  const out = [];
  const need = (ok, gap, file = page) => ok || out.push(`${file}: ${gap}`);
  const h1 = html.match(/<h1[\s>]/g)?.length ?? 0;
  need(h1 === 1, `${h1} nagłówków h1, ma być jeden`);
  need(html.includes(`rel="canonical" href="${url}"`), `brak canonical na ${url}`);
  for (const code of [...locales, 'x-default']) {
    const href = `https://sellf.app/${locales.includes(code) && code !== defaultLocale ? `${code}/` : ''}${path}`;
    need(new RegExp(`hreflang="${code}"\\s+href="${href}"`).test(html), `brak hreflang ${code} na ${href}`);
  }
  const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => JSON.parse(m[1]));
  const byType = (type) => data.filter((d) => d['@type'] === type);
  const posting = byType('BlogPosting')[0];
  need(posting, 'brak BlogPosting w danych strukturalnych');
  if (posting) {
    const { headline, author, publisher, datePublished, dateModified, inLanguage, image } = posting;
    for (const [name, ok] of Object.entries({
      headline: headline === post.title,
      'author z adresem': author?.name && author.url,
      publisher: publisher?.name,
      datePublished: post.draft ? datePublished : datePublished === post.date,
      dateModified: post.draft ? dateModified : dateModified === post.updated,
      inLanguage: inLanguage === post.lang,
      image,
    }))
      need(ok, `BlogPosting: brak albo zły ${name}`);
    need(author?.name && html.includes(`class="byline">${author.name}<`), 'brak widocznego autora zgodnego z danymi');
    for (const day of [datePublished, dateModified]) need(html.includes(`<time datetime="${day}"`), `brak widocznej daty ${day} zgodnej z danymi`);
  }
  need(byType('BreadcrumbList').length, 'brak BreadcrumbList w danych strukturalnych');
  const films = html.match(/<player-stack\b/g)?.length ?? 0;
  const videos = byType('VideoObject');
  need(videos.length === films, `${films} filmów, a ${videos.length} VideoObject w danych strukturalnych`);
  for (const video of videos)
    for (const name of ['name', 'description', 'thumbnailUrl', 'uploadDate', 'contentUrl'])
      need(video[name] && (!name.endsWith('Url') || video[name].startsWith('https://sellf.app/')), `VideoObject: brak albo zły ${name}`);
  need(html.includes(`name="robots" content="${post.draft ? 'noindex' : 'index, follow'}"`), `robots ma być ${post.draft ? 'noindex (szkic)' : 'index, follow'}`);
  if (post.draft) return out;
  const entry = sitemap.split('<url>').find((part) => part.startsWith(`<loc>${url}</loc>`));
  need(entry?.includes('<lastmod>'), `brak ${url} z lastmod`, 'sitemap.xml');
  need(rss.includes(`<link>${url}</link>`), `brak ${url}`, `${prefix}blog/rss.xml`);
  need(llms.includes(`](${url})`), `brak ${url}`, 'llms.txt');
  return out;
}

/** Search and answer bots that robots.txt shuts out. A group naming the bot wins over `*`. */
export function robotsProblems(text) {
  const named = (name) => text.split(/\n\s*\n/).find((group) => group.toLowerCase().split('\n').includes(`user-agent: ${name.toLowerCase()}`));
  return rules.bots.filter((bot) => /^disallow:\s*\/\s*$/im.test(named(bot) ?? named('*') ?? '')).map((bot) => `robots.txt: ${bot} ma zakaz wejścia na stronę`);
}
