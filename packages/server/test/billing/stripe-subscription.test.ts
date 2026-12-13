import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type Stripe from 'stripe';
import { stripeSubscriptionState } from '../../src/billing/stripe/stripe-subscription.js';

describe('stripeSubscriptionState', () => {
  const sub = (status: string, priceId = 'price_PRO') =>
    ({
      id: 'sub_s',
      status,
      customer: 'cus_1',
      cancel_at_period_end: false,
      metadata: { userId: 'u2' },
      items: { data: [{ price: { id: priceId }, current_period_end: 1_800_000_000 }] },
    }) as unknown as Stripe.Subscription;

  for (const status of ['active', 'trialing', 'past_due']) {
    it(`keeps Pro while ${status}`, () => assert.equal(stripeSubscriptionState(sub(status), 'price_PRO').plan, 'pro'));
  }
  for (const status of ['canceled', 'unpaid', 'incomplete', 'incomplete_expired']) {
    it(`is Free when ${status}`, () => assert.equal(stripeSubscriptionState(sub(status), 'price_PRO').plan, 'free'));
  }
  it('is Free for another price', () => assert.equal(stripeSubscriptionState(sub('active', 'price_X'), 'price_PRO').plan, 'free'));
  it('maps ids and dates', () => {
    const s = stripeSubscriptionState(sub('active'), 'price_PRO');
    assert.equal(s.provider, 'stripe');
    assert.equal(s.customerId, 'cus_1');
    assert.equal(s.userId, 'u2');
    assert.deepEqual(s.currentPeriodEnd, new Date(1_800_000_000_000));
  });
});
