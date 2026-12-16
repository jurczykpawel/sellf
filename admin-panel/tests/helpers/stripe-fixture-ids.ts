/**
 * Recorded Stripe fixtures are shared by many test files, so their payment intent, charge and
 * dispute ids must never be written to the shared database as they are: another file (or an
 * earlier run) that stored the same id would be counted by this test.
 * `createStripeIdScope()` gives one test its own copy of the ids; call it per test and run every
 * fixture the test uses through `ids()` so related fixtures keep pointing at each other.
 */
import { randomUUID } from 'node:crypto';

const SCOPED_ID = /\b(?:pi|ch|du)_[A-Za-z0-9]+/g;

export interface StripeIdScope {
  /** Unique suffix of this scope, e.g. to name the test's own rows. */
  suffix: string;
  /** Deep copy of a recorded fixture whose pi_/ch_/du_ ids carry this scope's suffix. */
  ids<T>(fixture: T): T;
  /** The scoped form of one recorded id. */
  id(recorded: string): string;
}

export function createStripeIdScope(): StripeIdScope {
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const id = (recorded: string): string => recorded.replace(SCOPED_ID, match => `${match}_${suffix}`);
  return { suffix, id, ids: <T>(fixture: T): T => JSON.parse(id(JSON.stringify(fixture))) as T };
}
