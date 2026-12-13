import { ClipJob } from '../db/models/ClipJob.js';
import { User, isExpiredPass, startOfMonth } from '../db/models/User.js';
import { getPlan } from './plans.js';

export class QuotaError extends Error {}

/** Roll a user's usage window over to the current month if it's stale. */
export async function rollUsagePeriod(userId: string): Promise<void> {
  const periodStart = startOfMonth(new Date());
  await User.updateOne(
    { _id: userId, 'usage.periodStart': { $lt: periodStart } },
    { $set: { 'usage.periodStart': periodStart, 'usage.minutesUsed': 0 } },
  ).exec();
}

export async function getUsage(userId: string) {
  await rollUsagePeriod(userId);
  const user = await User.findById(userId, { plan: 1, usage: 1, billing: 1 }).lean().exec();
  if (!user) throw new QuotaError('User not found');
  const plan = getPlan(isExpiredPass(user) ? 'free' : user.plan);
  const used = user.usage?.minutesUsed ?? 0;
  return { plan, minutesUsed: used, minutesRemaining: Math.max(0, plan.monthlyMinutes - used) };
}

/**
 * Charge a job's source minutes against its owner's quota, exactly once.
 * Called by the worker after ingest, when the real duration is known.
 * Throws QuotaError (job should fail without retry) if the plan doesn't allow it.
 */
export async function chargeJobMinutes(jobId: string, userId: string, durationSec: number): Promise<void> {
  const minutes = Math.ceil(durationSec / 60);
  const { plan } = await getUsage(userId);
  if (minutes > plan.maxSourceMinutes) {
    throw new QuotaError(
      `This video is ${minutes} min long; the ${plan.label} plan allows videos up to ${plan.maxSourceMinutes} min.`,
    );
  }

  // Claim the charge on the job first, so a retried ingest never double-charges.
  const claimed = await ClipJob.updateOne(
    { _id: jobId, 'billing.chargedAt': { $exists: false } },
    { $set: { 'billing.minutesCharged': minutes, 'billing.chargedAt': new Date() } },
  ).exec();
  if (claimed.modifiedCount === 0) return; // already charged

  const charged = await User.updateOne(
    { _id: userId, 'usage.minutesUsed': { $lte: plan.monthlyMinutes - minutes } },
    { $inc: { 'usage.minutesUsed': minutes } },
  ).exec();
  if (charged.modifiedCount === 0) {
    await ClipJob.updateOne({ _id: jobId }, { $unset: { billing: 1 } }).exec();
    const { minutesRemaining } = await getUsage(userId);
    throw new QuotaError(
      `Not enough minutes left this month: this video needs ${minutes} min and you have ${minutesRemaining} min left on the ${plan.label} plan.`,
    );
  }
}
