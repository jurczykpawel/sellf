import { describe, it, expect } from 'vitest';
import { isValidEmailFormat, MAX_EMAIL_LENGTH } from '@/lib/validations/email-format';

describe('isValidEmailFormat', () => {
  it('accepts a normal email', () => {
    expect(isValidEmailFormat('user@example.com')).toBe(true);
  });

  it('rejects a string without an @', () => {
    expect(isValidEmailFormat('not-an-email')).toBe(false);
  });

  it.each(['<script>@x.pl', 'a b@x.pl', 'user@exa mple.com', 'user@-x.pl', 'user@x..pl', 'user@x.pl>'])(
    'rejects %s, which Stripe refuses as a customer email (E1-B4)', email => {
      expect(isValidEmailFormat(email)).toBe(false);
    },
  );

  it.each(['first.last+tag@sub.example.co.uk', "o'neil@x.pl", 'user_1@my-shop.pl'])('accepts %s', email => {
    expect(isValidEmailFormat(email)).toBe(true);
  });

  it('rejects an empty string', () => {
    expect(isValidEmailFormat('')).toBe(false);
  });

  it(`rejects anything longer than ${MAX_EMAIL_LENGTH} characters before it reaches the regex`, () => {
    const longLocal = 'a'.repeat(MAX_EMAIL_LENGTH);
    expect(isValidEmailFormat(`${longLocal}@example.com`)).toBe(false);
  });

  it('never runs the regex on a pathological many-dot input (stays well under a few ms)', () => {
    // Same shape as the measured slow input, but over the length cap —
    // the point is that it returns immediately, not that it's merely fast.
    const evil = 'a@' + 'a.'.repeat(20000) + ' ';
    const start = performance.now();
    const result = isValidEmailFormat(evil);
    const elapsedMs = performance.now() - start;
    expect(result).toBe(false);
    expect(elapsedMs).toBeLessThan(5);
  });
  it('accepts a dot-separated local part', () => {
    expect(isValidEmailFormat('jan.kowalski@example.com')).toBe(true);
    expect(isValidEmailFormat("o'brien+tag.x@example.com")).toBe(true);
  });

  it.each(['.a@x.pl', 'a.@x.pl', 'a..b@x.pl', '.@x.pl'])('rejects a local part with a leading, trailing or doubled dot: %s', email => {
    expect(isValidEmailFormat(email)).toBe(false);
  });

  it('stays linear on a near-miss local part within the length cap', () => {
    const nearMiss = 'a.'.repeat(120) + '.@x';
    const start = performance.now();
    for (let i = 0; i < 100; i++) isValidEmailFormat(nearMiss);
    expect(isValidEmailFormat(nearMiss)).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
  });
});
