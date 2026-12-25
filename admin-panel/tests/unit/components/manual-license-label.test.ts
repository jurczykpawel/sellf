import { expect, it } from 'vitest';
import en from '@/messages/en.json';
import pl from '@/messages/pl.json';

it('distinguishes the account link from access when a seller emails a key', () => {
  expect(en.settings.issuedLicenses.sendEmail).toMatch(/key.*link to the account.*key alone does not give access to the product/i);
  expect(pl.settings.issuedLicenses.sendEmail).toMatch(/klucz.*link do konta.*sam klucz nie daje dostępu do produktu/i);
});
