/** The scope gives every test its own Stripe ids while related fixtures stay linked. */
import { describe, expect, it } from 'vitest';
import won from '../fixtures/stripe/charge_dispute_closed_won.json';
import charge from '../fixtures/stripe/dispute_charge_won.json';
import { createStripeIdScope } from '../helpers/stripe-fixture-ids';

describe('createStripeIdScope', () => {
  it('suffixes pi_/ch_/du_ ids consistently across fixtures and leaves the rest alone', () => {
    const scope = createStripeIdScope();
    const event = scope.ids(won), scoped = scope.ids(charge);
    expect(event.data.object.payment_intent).toBe(`pi_recorded6_${scope.suffix}`);
    expect(scoped.payment_intent).toBe(event.data.object.payment_intent);
    expect(event.data.object.charge).toBe(scoped.id);
    expect(event.data.object.id).toBe(scope.id(won.data.object.id));
    expect(event.type).toBe(won.type);
    expect(won.data.object.payment_intent).toBe('pi_recorded6');
  });
  it('gives each scope different ids', () => {
    expect(createStripeIdScope().id('pi_recorded6')).not.toBe(createStripeIdScope().id('pi_recorded6'));
  });
});
