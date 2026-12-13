import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth';
import { useAuth } from '../auth/AuthContext';

const STATUS_MESSAGES: Record<string, { tone: 'ok' | 'muted'; text: string }> = {
  success: { tone: 'ok', text: 'Payment received — your Pro plan is activating. It can take a few seconds to show.' },
  cancelled: { tone: 'muted', text: 'Checkout cancelled. You have not been charged.' },
};

export function Billing() {
  const { config, session, refresh } = useAuth();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notice = STATUS_MESSAGES[params.get('status') ?? ''];

  const usage = session?.usage;
  const isPro = usage?.plan.id === 'pro';
  const pro = config?.plans.find((p) => p.id === 'pro');
  const periodEnd = session?.subscription?.currentPeriodEnd;

  /** Both actions redirect to a Stripe-hosted page. */
  async function goTo(action: () => Promise<{ url: string }>) {
    setBusy(true);
    setError(null);
    try {
      window.location.href = (await action()).url;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      void refresh();
    }
  }

  return (
    <div className="page page-narrow">
      <div className="page-header">
        <h1>Plan & billing</h1>
      </div>

      {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}
      {error && <div className="alert" role="alert">{error}</div>}

      {usage && (
        <div className="card billing-card">
          <div className="billing-row">
            <div>
              <div className="muted">Current plan</div>
              <h2>{usage.plan.label}</h2>
            </div>
            <div className="billing-usage">
              <div className="muted">This month</div>
              <strong>
                {usage.minutesUsed} / {usage.plan.monthlyMinutes} min used
              </strong>
            </div>
          </div>
          {isPro && periodEnd && (
            <p className="muted">
              Renews on {new Date(periodEnd).toLocaleDateString()} · status {session?.subscription?.status}
            </p>
          )}

          {!config?.billing ? (
            <p className="muted">Payments aren't enabled on this server yet.</p>
          ) : isPro || session?.subscription ? (
            <button className="btn" disabled={busy} onClick={() => void goTo(authApi.portal)}>
              Manage subscription
            </button>
          ) : (
            pro && (
              <div className="upgrade-box">
                <h3>Upgrade to Pro{config.proPriceLabel ? ` — ${config.proPriceLabel}` : ''}</h3>
                <ul>
                  <li>{pro.monthlyMinutes} min of video every month</li>
                  <li>Videos up to {pro.maxSourceMinutes} min long</li>
                  <li>Up to {pro.maxClips} reels per video, {pro.maxActiveJobs} at a time</li>
                  <li>Smarter AI for picking moments and writing titles</li>
                </ul>
                <button className="btn btn-primary" disabled={busy} onClick={() => void goTo(authApi.checkout)}>
                  {busy ? 'Opening checkout…' : 'Upgrade to Pro'}
                </button>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
