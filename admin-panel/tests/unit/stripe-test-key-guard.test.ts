/** @see tests/helpers/stripe-key.ts */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { isStripeTestKey } from '../helpers/stripe-key';

it('skips the Stripe tests on a fresh copy of .env.example', () => {
  const example = readFileSync(resolve(__dirname, '../../.env.example'), 'utf8');
  const placeholder = /^STRIPE_SECRET_KEY=(.+)$/m.exec(example)?.[1];
  expect(placeholder).toBeTruthy();
  expect(isStripeTestKey(placeholder)).toBe(false);
});

it('runs them with a sandbox key and with nothing else', () => {
  expect(isStripeTestKey('sk_test_51AbcDEF123ghiJKL456mno')).toBe(true);
  expect(isStripeTestKey('sk_live_51AbcDEF123ghiJKL456mno')).toBe(false);
  expect(isStripeTestKey(undefined)).toBe(false);
});
