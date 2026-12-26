/** A post pair that meets every blog rule; tests break one thing at a time. */
export const filler = (word, n) => Array.from({ length: n }, (_, i) => `${word}${'abcdefghij'[i % 10]}`).join(' ');
const meta = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
export const text = (lang, { link, lead } = {}) => {
  const pl = lang === 'pl';
  const phrase = pl ? 'maile przed premierą' : 'emails before your launch';
  return `${lead ?? `${phrase}. ${pl ? 'To odpowiedź' : 'That is the answer'}.`}\n\n${filler(pl ? 'slowo' : 'word', 320)}\n\n## ${pl ? 'Jak zebrać' : 'How to collect'} ${phrase}\n\n[${pl ? 'Licencje Sellfa' : 'Sellf licences'}](${link ?? (pl ? '/#pricing' : '/en/#pricing')})\n\n## ${pl ? 'Co widzi kupujący' : 'What the buyer sees'}\n`;
};
export const make = (lang, { head = {}, body, ...rest } = {}) => {
  const pl = lang === 'pl';
  const data = {
    title: pl ? 'Jak zebrać maile przed premierą swojego kursu' : 'How to collect emails before your launch day',
    keyword: pl ? 'maile przed premierą' : 'emails before your launch',
    description: pl
      ? 'Darmowy rozdział kursu zbiera maile, zanim otworzysz sprzedaż. Pokazujemy, jak ustawić go w Sellfie i gdzie trafiają zapisy od Twoich kupujących.'
      : 'A free chapter collects emails before you open sales. See how to set it up in Sellf, where the signups go and what your future buyers receive from you.',
    topic: 'funnels',
    cover: { product: pl ? 'Rozdział 1' : 'Chapter 1', price: '0', button: pl ? 'Wyślij' : 'Send', result: pl ? 'Nowy adres' : 'New address' },
    ...(pl && { date: '2026-01-02' }),
    ...head,
  };
  return `---\n${meta(data)}\n---\n\n${body ?? text(lang, rest)}`;
};
