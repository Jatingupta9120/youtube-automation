import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { User, getUsage } from '@youtube-automation/core';
import { RazorpayGateway } from '../../src/billing/razorpay/razorpay.gateway.js';
import { RazorpayPaymentsService } from '../../src/billing/razorpay/razorpay-payments.service.js';
import { RazorpayWebhookService } from '../../src/billing/razorpay/razorpay-webhook.service.js';
import { UserBillingRepository } from '../../src/billing/user-billing.repository.js';
import { FakeRazorpay, signedWebhook } from '../helpers/fakeRazorpay.js';
import { skipWithoutMongo, useTestDatabase } from '../helpers/mongo.js';

const DAY = 86_400_000;

describe('Razorpay Pro passes', { skip: skipWithoutMongo }, () => {
  useTestDatabase();

  let rzp: FakeRazorpay;
  let repo: UserBillingRepository;
  let webhooks: RazorpayWebhookService;
  let gateway: RazorpayGateway;
  let user: { id: string; email: string; name: string };

  beforeEach(async () => {
    rzp = new FakeRazorpay();
    repo = new UserBillingRepository();
    const payments = new RazorpayPaymentsService(rzp.accessor, repo);
    webhooks = new RazorpayWebhookService(rzp.accessor, payments);
    gateway = new RazorpayGateway(rzp.accessor, repo, payments, webhooks);
    const doc = await User.create({ email: `u${Date.now()}${Math.random()}@test.invalid`, name: 'Test' });
    user = { id: String(doc._id), email: doc.email, name: 'Test' };
  });

  const load = async () => (await User.findById(user.id).lean().exec())!;
  async function startCheckout() {
    const res = await gateway.checkout(user);
    assert.ok('razorpay' in res);
    return res.razorpay;
  }
  async function buyPass() {
    const { orderId } = await startCheckout();
    const paid = rzp.pay(orderId);
    return { paid, result: await gateway.verify(user.id, paid) };
  }
  const deliver = (event: string, paymentId: string, eventId: string) => {
    const { rawBody, headers } = signedWebhook(event, paymentId, eventId);
    return webhooks.handle(rawBody, headers);
  };

  describe('checkout (create order)', () => {
    it('creates an INR order for the pass price, tagged with the user and pass length', async () => {
      const w = await startCheckout();
      assert.equal(w.keyId, 'rzp_test_fake');
      assert.equal(w.amount, 79_900);
      assert.equal(w.currency, 'INR');
      assert.deepEqual(w.prefill, { name: 'Test', email: user.email });
      const order = rzp.orders.get(w.orderId)!;
      assert.deepEqual(order.notes, { purpose: 'pro_pass', userId: user.id, days: '30' });
      assert.ok((order.receipt ?? '').length <= 40, 'Razorpay receipts are at most 40 characters');
    });

    it('never sends the key secret to the browser', async () => {
      assert.ok(!JSON.stringify(await startCheckout()).includes(rzp.config.keySecret));
    });

    it('gives three simultaneous clicks the same order', async () => {
      const results = await Promise.all([1, 2, 3].map(() => startCheckout()));
      const stored = (await load()).billing?.razorpayPending?.orderId;
      assert.equal(new Set(results.map((r) => r.orderId)).size, 1);
      assert.equal(results[0].orderId, stored);
    });

    it('reuses an unpaid order, and makes a new one after it is paid or the price changes', async () => {
      const a = await startCheckout();
      assert.equal((await startCheckout()).orderId, a.orderId);
      rzp.config = { ...rzp.config, amountPaise: 99_900 };
      const b = await startCheckout();
      assert.notEqual(b.orderId, a.orderId);
      assert.equal(b.amount, 99_900);
      rzp.pay(b.orderId);
      assert.notEqual((await startCheckout()).orderId, b.orderId);
    });
  });

  describe('verify payment', () => {
    it('a valid payment gives 30 days of Pro and clears the pending order', async () => {
      const before = Date.now();
      const { result } = await buyPass();
      assert.ok(result.granted);
      const doc = await load();
      assert.equal(doc.plan, 'pro');
      assert.equal(doc.billing?.provider, 'razorpay');
      assert.equal(doc.billing?.cancelAtPeriodEnd, true);
      assert.equal(doc.billing?.razorpayPending?.orderId, undefined);
      const end = doc.billing!.currentPeriodEnd!.getTime();
      assert.ok(end >= before + 30 * DAY && end <= Date.now() + 30 * DAY);
      assert.equal((await getUsage(user.id)).plan.id, 'pro');
    });

    it('a repeated verify does not add time twice', async () => {
      const { paid } = await buyPass();
      const end = (await load()).billing!.currentPeriodEnd!.getTime();
      const again = await gateway.verify(user.id, paid);
      assert.deepEqual(again, { granted: false, reason: 'already_counted' });
      assert.equal((await load()).billing!.currentPeriodEnd!.getTime(), end);
    });

    it('two concurrent verifies of one payment count it once', async () => {
      const { orderId } = await startCheckout();
      const paid = rzp.pay(orderId);
      const results = await Promise.all([gateway.verify(user.id, paid), gateway.verify(user.id, paid)]);
      assert.equal(results.filter((r) => r.granted).length, 1);
      assert.equal((await load()).billing?.razorpayPaymentIds?.length, 1);
    });

    it('paying again extends from the end of the current pass', async () => {
      await buyPass();
      const firstEnd = (await load()).billing!.currentPeriodEnd!.getTime();
      await buyPass();
      assert.equal((await load()).billing!.currentPeriodEnd!.getTime(), firstEnd + 30 * DAY);
    });

    it('rejects a wrong signature without granting anything', async () => {
      const { orderId } = await startCheckout();
      const paid = rzp.pay(orderId);
      await assert.rejects(gateway.verify(user.id, { ...paid, signature: 'f'.repeat(64) }), /signature/);
      await assert.rejects(gateway.verify(user.id, { ...paid, orderId: 'order_other' }), /signature/);
      assert.equal((await load()).plan, 'free');
    });

    it('rejects another user claiming the payment', async () => {
      const { orderId } = await startCheckout();
      const paid = rzp.pay(orderId);
      const other = await User.create({ email: `o${Math.random()}@test.invalid` });
      await assert.rejects(gateway.verify(String(other._id), paid), /another account/);
      assert.equal((await User.findById(other._id).lean().exec())!.plan, 'free');
    });

    it('rejects a payment whose amount does not match the order', async () => {
      const { orderId } = await startCheckout();
      await assert.rejects(gateway.verify(user.id, rzp.pay(orderId, { amount: 100 })), /amount/);
      assert.equal((await load()).plan, 'free');
    });

    it('captures an authorized payment, then grants', async () => {
      const { orderId } = await startCheckout();
      const result = await gateway.verify(user.id, rzp.pay(orderId, { status: 'authorized' }));
      assert.ok(result.granted);
      assert.equal(rzp.captures, 1);
    });

    it('does not grant a failed payment', async () => {
      const { orderId } = await startCheckout();
      const result = await gateway.verify(user.id, rzp.pay(orderId, { status: 'failed' }));
      assert.deepEqual(result, { granted: false, reason: 'not_captured', status: 'failed' });
      assert.equal((await load()).plan, 'free');
    });
  });

  describe('webhook (backup for a closed browser)', () => {
    it('grants a payment the browser never reported, once', async () => {
      const { orderId } = await startCheckout();
      const { paymentId } = rzp.pay(orderId);
      await deliver('payment.captured', paymentId, 'evt_1');
      await deliver('order.paid', paymentId, 'evt_2');
      const doc = await load();
      assert.equal(doc.plan, 'pro');
      assert.equal(doc.billing?.razorpayPaymentIds?.length, 1);
    });

    it('then a late browser verify does not add time again', async () => {
      const { orderId } = await startCheckout();
      const paid = rzp.pay(orderId);
      await deliver('payment.captured', paid.paymentId, 'evt_a');
      const end = (await load()).billing!.currentPeriodEnd!.getTime();
      await gateway.verify(user.id, paid);
      assert.equal((await load()).billing!.currentPeriodEnd!.getTime(), end);
    });

    it('rejects bad, missing and forged signatures', async () => {
      const good = signedWebhook('payment.captured', 'pay_x', 'evt');
      await assert.rejects(webhooks.handle(good.rawBody, { 'x-razorpay-signature': 'bad' }), /signature/);
      await assert.rejects(webhooks.handle(good.rawBody, {}), /Missing/);
      const forged = signedWebhook('payment.captured', 'pay_x', 'evt', 'someone-elses-secret');
      await assert.rejects(webhooks.handle(forged.rawBody, forged.headers), /signature/);
    });

    it('is refused when no webhook secret is set', async () => {
      rzp.config = { ...rzp.config, webhookSecret: '' };
      const { rawBody, headers } = signedWebhook('payment.captured', 'pay_x', 'evt');
      await assert.rejects(webhooks.handle(rawBody, headers), /not set up/);
    });

    it('ignores payments for orders that are not Pro passes', async () => {
      const order = await rzp.client.createOrder({ amount: 500, currency: 'INR', receipt: 'x', notes: { userId: user.id } });
      const { paymentId } = rzp.pay(order.id);
      await deliver('payment.captured', paymentId, 'evt_other');
      assert.equal((await load()).plan, 'free');
    });
  });

  describe('expiry', () => {
    it('an expired pass counts as Free at once, and the sweep records it', async () => {
      await buyPass();
      await User.updateOne({ _id: user.id }, { $set: { 'billing.currentPeriodEnd': new Date(Date.now() - 1000) } }).exec();
      assert.equal((await getUsage(user.id)).plan.id, 'free');
      assert.ok((await repo.expireProPasses()) >= 1);
      assert.equal((await load()).plan, 'free');
      assert.equal(await repo.expireProPasses(), 0);
    });

    it('buying after expiry starts a fresh 30 days from now', async () => {
      await buyPass();
      await User.updateOne({ _id: user.id }, { $set: { 'billing.currentPeriodEnd': new Date(Date.now() - DAY) } }).exec();
      await repo.expireProPasses();
      const before = Date.now();
      await buyPass();
      const doc = await load();
      assert.equal(doc.plan, 'pro');
      assert.ok(doc.billing!.currentPeriodEnd!.getTime() >= before + 30 * DAY);
    });

    it('does not touch admin-granted Pro or Stripe subscribers', async () => {
      const admin = await User.create({ email: `a${Math.random()}@test.invalid`, plan: 'pro' });
      const stripe = await User.create({
        email: `s${Math.random()}@test.invalid`,
        plan: 'pro',
        billing: { provider: 'stripe', stripeSubscriptionId: 'sub_1', currentPeriodEnd: new Date(Date.now() - DAY) },
      });
      await repo.expireProPasses();
      assert.equal((await User.findById(admin._id).lean().exec())!.plan, 'pro');
      assert.equal((await User.findById(stripe._id).lean().exec())!.plan, 'pro');
    });
  });

  it('a late Stripe cancellation does not take away a Razorpay pass', async () => {
    await User.updateOne({ _id: user.id }, { $set: { 'billing.stripeSubscriptionId': 'sub_old' } }).exec();
    await buyPass();
    const result = await repo.applySubscription({ provider: 'stripe', plan: 'free', subscriptionId: 'sub_old', status: 'canceled', userId: user.id });
    assert.equal(result, 'stale');
    assert.equal((await load()).plan, 'pro');
  });

  it('there is nothing to cancel on a pass', async () => {
    await assert.rejects(gateway.manage(), /nothing to cancel/);
  });
});
