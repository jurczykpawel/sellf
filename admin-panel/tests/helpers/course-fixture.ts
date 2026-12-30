/** A course of 18 lessons (nine per language) with a film, a prompt, a link, a file and an image. */
import type { ContentItem, CourseSection } from '@/types';

export const CANARY = 'kanarek-wylaczonego-materialu';
export const FILM_URL = 'https://vz-course.b-cdn.net/film.mp4';
export const IMAGE_URL = 'https://media.example.test/paleta.svg';

const PL: Array<[string, string, number]> = [
  ['instalacja', 'Instalacja TakeOS', 2], ['ustawienia', 'Ustawienia przed pierwszą rolką', 4], ['rolka', 'Pierwsza rolka w kolorach Twojej marki', 4],
  ['m1', 'Moduł 1. Temat i haczyk', 5], ['m2', 'Moduł 2. Scenariusz i nagranie', 6], ['m3', 'Moduł 3. Marka i styl', 7],
  ['m4', 'Moduł 4. Montaż z TakeOS krok po kroku', 7], ['m5', 'Moduł 5. Kontrola filmu przed publikacją', 6], ['m6', 'Moduł 6. Publikacja, oznaczenia i statystyki', 6],
];
const EN = ['Installing TakeOS', 'Settings before your first reel', 'Your first reel in your brand colours', 'Module 1. Topic and hook',
  'Module 2. Script and recording', 'Module 3. Brand and style', 'Module 4. Editing with TakeOS step by step',
  'Module 5. Checking the film before you post it', 'Module 6. Publishing, labels and stats'];

const words = (minutes: number) => Array.from({ length: minutes * 200 - 30 }, (_, i) => ['rolka', 'kadr', 'kolor', 'tekst', 'marka'][i % 5]).join(' ');

export function courseFixture() {
  const items: ContentItem[] = [];
  const add = (item: Omit<ContentItem, 'order' | 'is_active'> & { is_active?: boolean }) => {
    items.push({ is_active: true, ...item, order: items.length + 1 });
    return item.id;
  };
  const text = (id: string, title: string, markdown: string) => add({ id, type: 'markdown_text', title, config: { markdown } });
  const rolka = [
    add({ id: 'film', type: 'video_embed', title: 'Jak kolory zmieniają ten sam kadr', config: { embed_url: FILM_URL, duration: '0:06' } }),
    text('prompt', 'Prompt', '```text\nPrzygotuj trzy palety do pionowej rolki o górach. Dla każdej podaj kolor tła, tekstu i akcentu w formacie HEX.\n```'),
    add({ id: 'link', type: 'external_link', title: 'Sprawdź kontrast kolorów', config: { url: 'https://webaim.org/resources/contrastchecker/' } }),
    add({ id: 'file', type: 'download_link', title: 'Pobierz paletę kolorów', config: { download_url: 'https://www.dropbox.com/s/takeos/takeos.txt', file_name: 'takeos.txt', file_size: '1 KB' } }),
    text('opis', 'Pierwsza rolka w kolorach Twojej marki', `![Kolory pierwszego kadru](${IMAGE_URL})\n\n## Wybierz styl\n\nWklej polecenie i zmień nazwę firmy. Ta sama paleta trafia potem do napisów, plansz i miniatury.\n\n## Sprawdź kadr\n\nPorównaj kontrast.\n\n### Na telefonie\n\nObejrzyj całość.`),
    add({ id: 'ukryty', type: 'markdown_text', title: CANARY, config: { markdown: CANARY }, is_active: false }),
  ];
  const lessons = (lang: 'pl' | 'en') => PL.map(([id, title, minutes], i) => ({
    id,
    title: lang === 'pl' ? title : EN[i],
    item_ids: lang === 'pl' && id === 'rolka' ? rolka : [text(`${lang}-${id}`, lang === 'pl' ? title : EN[i], `${lang === 'pl' ? 'Treść' : 'Body'} ${id}. ${words(minutes)}`)],
  }));
  const pl = lessons('pl');
  // `m6` has no English version.
  const en = lessons('en').slice(0, 8);
  items.splice(items.findIndex(item => item.id === 'en-m6'), 1);
  const sections: CourseSection[] = [
    { id: 'pl-start', lang: 'pl', title: 'Zacznij tutaj', lessons: pl.slice(0, 3) },
    { id: 'pl-kurs', lang: 'pl', title: 'Kurs', lessons: pl.slice(3) },
    { id: 'en-start', lang: 'en', title: 'Start here', lessons: en.slice(0, 3) },
    { id: 'en-kurs', lang: 'en', title: 'Course', lessons: en.slice(3) },
  ];
  return { content_items: items, sections };
}
