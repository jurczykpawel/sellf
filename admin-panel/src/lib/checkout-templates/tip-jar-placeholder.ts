/** The seeded tip-jar hint is stored in one language; a buyer reads it in theirs. A seller's own text stays. */
export function localizedPlaceholder(placeholder: string | undefined, locale: string): string | undefined {
  return placeholder === 'Dzięki za projekt!' && !locale.startsWith('pl') ? 'Thanks for the project!' : placeholder;
}
