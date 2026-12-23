/** Creates a post in both languages as drafts: bun run new:post -- <slug> "<fraza PL>" */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { locales, topics } from '../blog-validation.mjs';

const GUIDE = 'Tytuł z dopiskiem „ · Sellf” 50–58 znaków, opis 140–155, fraza (keyword) w tytule, w pierwszych 40 słowach i w nagłówku ##, pierwszy akapit to odpowiedź w 2–3 zdaniach i do 60 słów, co najmniej jeden nagłówek ## jest pytaniem klienta (Jak…, How to…), tytuł, opis i fraza inne niż w pozostałych wpisach, 300+ słów, temat (topic) i teksty okładki (cover), link do oferty (/#pricing, /#features; po angielsku /en/#…). Szkic sprawdzają te same reguły (w trakcie pisania: bun run dev). Wersje PL i EN wychodzą razem: zdejmij draft w obu naraz.';

export function newPost(dir, slug, keyword, today = new Date().toISOString().slice(0, 10)) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Adres wpisu: małe litery bez polskich znaków, cyfry i myślniki, np. maile-przed-premiera');
  const files = locales.map((code, i) => ({ code, pl: i === 0, file: path.join(dir, i === 0 ? '' : code, `${slug}.md`) }));
  const taken = files.find(({ file }) => fs.existsSync(file));
  if (taken) throw new Error(`${taken.file} już istnieje`);
  for (const { pl, file } of files) {
    const head = [
      `title: "${pl ? 'Tytuł wpisu' : 'Post title'}"`,
      `keyword: ${JSON.stringify(pl ? keyword : 'main phrase in English')}`,
      `description: "${pl ? 'Opis dla wyników wyszukiwania, 140-155 znaków.' : 'Description for search results, 140-155 characters.'}"`,
      ...(pl ? [`date: ${today}`] : []),
      `topic: funnels # ${Object.keys(topics).join(' | ')}`,
      'cover:',
      `  product: "${pl ? 'Nazwa produktu' : 'Product name'}"`,
      `  price: "${pl ? '99 zł' : '$29'}"`,
      `  # field: "${pl ? 'twoj@email.com' : 'your@email.com'}"`,
      `  button: "${pl ? 'Kup teraz' : 'Buy now'}"`,
      `  result: "${pl ? 'Co zyskuje sprzedawca' : 'What the seller gains'}"`,
      'draft: true',
    ];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `---\n${head.join('\n')}\n---\n\n<!-- ${GUIDE} -->\n\n${pl ? `Zacznij od odpowiedzi na pytanie kupującego i od frazy ${keyword}.` : 'Start with the answer to the buyer’s question.'}\n\n## ${pl ? 'Nagłówek: pytanie kupującego' : 'Heading: the buyer’s question'}\n`);
  }
  return files.map(({ file }) => file);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [slug, keyword] = process.argv.slice(2).filter((a) => a !== '--');
  if (!slug || !keyword) {
    console.error('Użycie: bun run new:post -- <adres-wpisu> "<fraza kupującego po polsku>"');
    process.exit(1);
  }
  const dir = fileURLToPath(new URL('../src/content/blog/', import.meta.url));
  for (const file of newPost(dir, slug, keyword)) console.log('Utworzono', path.relative(process.cwd(), file));
}
