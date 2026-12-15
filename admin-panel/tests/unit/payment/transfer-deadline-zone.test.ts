import { describe, expect, it } from 'vitest';
import { formatTransferDeadline } from '@/lib/orders/transfer-format';

/** W429-14: a buyer abroad must be able to tell which clock the transfer deadline is on. */
describe('transfer deadline shows its time zone', () => {
  it.each(['pl', 'en'])('winter and summer deadlines name the Warsaw offset in %s', (locale) => {
    expect(formatTransferDeadline('2026-12-20T10:00:00Z', locale)).toMatch(/CET|GMT\+1|UTC\+1/);
    expect(formatTransferDeadline('2026-07-20T10:00:00Z', locale)).toMatch(/CEST|GMT\+2|UTC\+2/);
  });
  it('is empty without a deadline', () => expect(formatTransferDeadline(null, 'pl')).toBe(''));
});
