import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PaymentGatewayId } from '@youtube-automation/core';
import { BillingService } from '../../src/billing/billing.service.js';
import type { PaymentGateway } from '../../src/billing/payment-gateway.js';
import type { BillingProfile, UserBillingRepository } from '../../src/billing/user-billing.repository.js';

interface FakeGateway extends PaymentGateway {
  calls: string[];
}

function gateway(id: PaymentGatewayId, configured: boolean): FakeGateway {
  const calls: string[] = [];
  return {
    id,
    label: id,
    calls,
    isConfigured: () => configured,
    priceLabel: () => `${id}-price`,
    checkout: async (u) => (calls.push(`checkout:${u.id}`), { url: `https://${id}.test/pay` }),
    manage: async (userId) => (calls.push(`manage:${userId}`), { url: `https://${id}.test/manage` }),
    handleWebhook: async () => void calls.push('webhook'),
  };
}

function repo(profile: Partial<BillingProfile> | null): UserBillingRepository {
  const full = profile && { email: 'a@test.invalid', name: 'A', plan: 'free', cancelAtPeriodEnd: false, hasSubscription: false, ...profile };
  return { getProfile: async () => full } as unknown as UserBillingRepository;
}

const actor = { id: 'u1' } as Parameters<BillingService['checkout']>[0];

describe('BillingService gateway choice', () => {
  it('offers Razorpay first in India and Stripe first elsewhere', () => {
    const svc = new BillingService([gateway('stripe', true), gateway('razorpay', true)], repo(null));
    assert.deepEqual(svc.options('IN').map((g) => g.id), ['razorpay', 'stripe']);
    assert.deepEqual(svc.options('in').map((g) => g.id), ['razorpay', 'stripe']);
    assert.deepEqual(svc.options('US').map((g) => g.id), ['stripe', 'razorpay']);
    assert.deepEqual(svc.options(undefined).map((g) => g.id), ['stripe', 'razorpay']);
    assert.equal(svc.options('IN').filter((g) => g.recommended).length, 1);
  });

  it('hides gateways that are not set up', () => {
    const onlyStripe = new BillingService([gateway('stripe', true), gateway('razorpay', false)], repo(null));
    assert.deepEqual(onlyStripe.options('IN').map((g) => g.id), ['stripe']);
    const onlyRazorpay = new BillingService([gateway('stripe', false), gateway('razorpay', true)], repo(null));
    assert.deepEqual(onlyRazorpay.options('US').map((g) => g.id), ['razorpay']);
    assert.deepEqual(new BillingService([gateway('stripe', false), gateway('razorpay', false)], repo(null)).options('IN'), []);
  });

  it('checks out with the country default, or the gateway the user picked', async () => {
    const stripe = gateway('stripe', true);
    const razorpay = gateway('razorpay', true);
    const svc = new BillingService([stripe, razorpay], repo({}));
    assert.deepEqual(await svc.checkout(actor, undefined, 'IN'), { url: 'https://razorpay.test/pay' });
    assert.deepEqual(await svc.checkout(actor, undefined, 'DE'), { url: 'https://stripe.test/pay' });
    assert.deepEqual(await svc.checkout(actor, 'stripe', 'IN'), { url: 'https://stripe.test/pay' });
  });

  it('refuses a second subscription', async () => {
    const svc = new BillingService([gateway('stripe', true)], repo({ plan: 'pro', hasSubscription: true }));
    await assert.rejects(svc.checkout(actor, undefined, 'US'), /already have a Pro subscription/);
  });

  it('refuses a gateway that is not set up', async () => {
    const svc = new BillingService([gateway('stripe', true), gateway('razorpay', false)], repo({}));
    await assert.rejects(svc.checkout(actor, 'razorpay', 'IN'), /not available/);
  });

  it('sends "manage" to the gateway the user pays through', async () => {
    const stripe = gateway('stripe', true);
    const razorpay = gateway('razorpay', true);
    await new BillingService([stripe, razorpay], repo({ provider: 'razorpay' })).manage(actor);
    assert.deepEqual([stripe.calls, razorpay.calls], [[], ['manage:u1']]);
    await assert.rejects(new BillingService([stripe], repo({})).manage(actor), /No subscription/);
  });

  it('routes webhooks by gateway name and rejects unknown ones', async () => {
    const razorpay = gateway('razorpay', true);
    const svc = new BillingService([gateway('stripe', true), razorpay], repo(null));
    await svc.handleWebhook('razorpay', Buffer.from('{}'), {});
    assert.deepEqual(razorpay.calls, ['webhook']);
    await assert.rejects(svc.handleWebhook('paypal', Buffer.from('{}'), {}), /Unknown payment gateway/);
  });
});
