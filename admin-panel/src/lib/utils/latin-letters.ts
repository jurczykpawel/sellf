/** Lowercase text with diacritics replaced by plain letters (Żłobek → zlobek), for addresses built from names. */
export function toLatinLetters(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l') // the only Polish letter Unicode does not decompose
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
