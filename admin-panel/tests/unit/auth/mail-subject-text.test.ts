/** Mail subject text: characters Supabase Auth would escape get printable look-alikes. @see lib/auth/magic-link/deliver.ts */
import { describe, expect, it } from 'vitest';
import { toMailSubjectText } from '@/lib/auth/magic-link/deliver';

describe('toMailSubjectText', () => {
  it.each([
    [`Kurs 'C'`, 'Kurs ‘C’'],
    [`Kurs "D"`, 'Kurs “D”'],
    [`'Start' i "Meta"`, '‘Start’ i “Meta”'],
    [`("Cytat")`, '(“Cytat”)'],
    [`Pawel's guide`, 'Pawel’s guide'],
    [`Rock 'n' roll`, 'Rock ‘n’ roll'],
  ])('pairs opening and closing quotes: %s', (name, subject) => {
    expect(toMailSubjectText(name)).toBe(subject);
  });

  it('replaces the other escaped characters and keeps the rest', () => {
    expect(toMailSubjectText('A&B + <C> ą')).toBe('A＆B ＋ ‹C› ą');
  });
});
