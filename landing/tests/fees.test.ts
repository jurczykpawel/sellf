/** Fee examples for the marketing calculator. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateFees } from '../src/fees.ts';
test('10,000 USD example includes per-transaction base fees', () => {
  const rows = estimateFees(10000);
  assert.equal(rows.find((row) => row.key === 'sellf')?.fee, 340);
  assert.equal(rows.find((row) => row.key === 'gumroad')?.fee, 1100);
  assert.equal(rows.find((row) => row.key === 'paddle')?.fee, 600);
  assert.equal(rows.find((row) => row.key === 'lemon')?.fee, 600);
});
test('zero sales produce zero fees and minimum slider value has finite values', () => {
  assert.ok(estimateFees(0).every((row) => row.fee === 0));
  for (const row of estimateFees(1000))
    assert.ok(Number.isFinite(row.fee) && row.fee > 0 && row.fee < 1000);
});
