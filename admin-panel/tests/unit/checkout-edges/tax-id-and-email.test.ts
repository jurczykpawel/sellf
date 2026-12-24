/** A Polish NIP is ten digits and an e-mail address has one rule. */
import { describe, expect, it } from 'vitest';
import type { LegalCompany } from '@/lib/legal/types';
import { parseParticipantList } from '@/lib/checkout-modules/participants-import';
import { validateSeller } from '@/lib/legal/validate-seller';
import { classifyTaxId } from '@/lib/validation/tax-id';
import { validateCustomFieldValues } from '@/lib/validations/custom-checkout-fields';
import { isValidEmailFormat } from '@/lib/validations/email-format';

describe('Polish NIP', () => {
  it('has one stored form of ten digits', () => {
    for (const typed of ['1181697228', 'PL1181697228', '118-169-72-28']) {
      expect([typed, classifyTaxId(typed, 'PL').valid]).toEqual([typed, true]);
    }
    expect(classifyTaxId('PLPL1181697228', 'PL').valid).toBe(false);
  });
});

describe('e-mail rule', () => {
  const refused = '<a>@example.com';
  const taken = ["o'brien+shop@sub.example.com", 'jan.kowalski@example.pl', 'x!y#z@example.com'];
  const field = [{ id: 'mail', type: 'email' as const, label: 'Mail', required: true }];
  const custom = (value: string) => validateCustomFieldValues(field, { mail: value }, { requireAll: true }).ok;
  const seller = (email: string) => {
    const result = validateSeller({ name: 'A', legalForm: 'B', email, street: 'C', buildingNo: '1', city: 'D', postal: '00-000' } as LegalCompany);
    return result.ok || !result.missing.includes('email');
  };
  const imported = (email: string) => parseParticipantList(`Jan,Kowalski,${email}`, 5).people.length === 1;

  it.each(taken)('%s, which the checkout takes, passes everywhere', (email) => {
    expect([isValidEmailFormat(email), custom(email), seller(email), imported(email)]).toEqual([true, true, true, true]);
  });
  it('refuses the same address everywhere', () => {
    expect([isValidEmailFormat(refused), custom(refused), seller(refused), imported(refused)]).toEqual([false, false, false, false]);
  });
});
