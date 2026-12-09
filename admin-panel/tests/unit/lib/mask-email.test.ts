/**
 * maskEmail: the owner recognises the address, someone else holding the link does not (E3-B10).
 * A personal domain identifies the buyer as much as the mailbox, so only its TLD stays.
 * @see src/lib/utils/mask-email.ts
 */
import { describe, expect, it } from 'vitest';
import { maskEmail } from '@/lib/utils/mask-email';

describe('maskEmail', () => {
  it('keeps the first character of the mailbox and of the domain, and the TLD', () => {
    expect(maskEmail('jan@kowalski.pl')).toBe('j***@k***.pl');
    expect(maskEmail('buyer@example.com')).toBe('b***@e***.com');
    expect(maskEmail('anna@mail.kowalska.co.uk')).toBe('a***@m***.uk');
  });

  it('reveals nothing of a domain without a dot or of a malformed address', () => {
    expect(maskEmail('jan@localhost')).toBe('j***@***');
    expect(maskEmail('no-at-sign')).toBe('***');
    expect(maskEmail('@kowalski.pl')).toBe('***');
  });
});
