import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { authApi, type CheckoutResult, type GatewayOption, type ManageResult, type PaymentGatewayId } from '../api/auth';
import { openRazorpayCheckout } from '../api/razorpayCheckout';
import { useAuth } from '../auth/AuthContext';

const STATUS_MESSAGES: Record<string, { tone: 'ok' | 'muted'; text: string }> = {
  success: { tone: 'ok', text: 'Payment received — your Pro plan is activating. It can take a few seconds to show.' },
  cancelled: { tone: 'muted', text: 'Checkout cancelled. You have not been charged.' },
};

const formatDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : undefined);

export function Billing() {
  const { config, session, refresh } = useAuth();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [gateways, setGateways] = useState<GatewayOption[] | null>(null);
  const notice = STATUS_MESSAGES[params.get('status') ?? ''];

  const usage = session?.usage;
  const subscription = session?.subscription;
  const isPro = usage?.plan.id === 'pro';
  const pro = config?.plans.find((p) => p.id === 'pro');

  useEffect(() => {
    if (!config?.billing) return;
    authApi.billingOptions().then(
      (r) => setGateways(r.gateways),
      (err: Error) => setError(err.message),
    );
  }, [config?.billing]);

  // Razorpay's payment page doesn't redirect back: re-check the plan while the user returns.
  useEffect(() => {
    if (isPro) return;
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isPro, refresh]);

  async function run<T>(action: () => Promise<T>, onDone: (r: T) => void | Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await onDone(await action());
    } catch (err) {
      setError((err as Error).message);
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  const upgrade = (gateway: PaymentGatewayId) =>
    run(
      async () => {
        const started: CheckoutResult = await authApi.checkout(gateway);
        if ('url' in started) {
          window.location.href = started.url; // Stripe: hosted page
          return null;
        }
        setInfo(null);
        const paid = await openRazorpayCheckout(started.razorpay, {
          businessName: config?.legal?.businessName || 'Shorts Studio',
          onFailed: (message) => setError(`Payment failed: ${message} You can try again in the same window.`),
        });
        if (!paid) return 'dismissed' as const;
        setInfo('Payment received — confirming…');
        setError(null);
        return authApi.verifyRazorpay(paid);
      },
      async (r) => {
        if (r === null) return;
        if (r === 'dismissed') return setInfo('Payment window closed. You have not been charged.');
        if (r.ok) {
          setInfo(`Payment successful — Pro is active${r.proUntil ? ` until ${formatDate(r.proUntil)}` : ''}.`);
        } else {
          setInfo('Payment received; it is still being confirmed. Your plan will update within a few minutes.');
        }
        await refresh();
      },
    );

  const manage = () => {
    void run(authApi.manage, (r: ManageResult) => {
      if ('url' in r) window.location.href = r.url;
      else {
        setInfo(`Cancelled. Pro stays active until ${formatDate(r.currentPeriodEnd) ?? 'the end of this period'}.`);
        void refresh();
      }
    });
  };

  return (
    <div className="page page-narrow">
      <div className="page-header">
        <h1>Plan & billing</h1>
      </div>

      {notice && <div className={`notice notice-${notice.tone}`}>{notice.text}</div>}
      {info && <div className="notice notice-ok">{info}</div>}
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
          {isPro && subscription?.currentPeriodEnd && (
            <p className="muted">
              {subscription.provider === 'razorpay' ? 'Pro until' : subscription.cancelAtPeriodEnd ? 'Ends on' : 'Renews on'} {formatDate(subscription.currentPeriodEnd)} · paid via{' '}
              {subscription.provider === 'razorpay' ? 'Razorpay' : 'Stripe'}
            </p>
          )}

          {!config?.billing ? (
            <p className="muted">Payments aren't enabled on this server yet.</p>
          ) : isPro && subscription?.provider === 'razorpay' ? (
            <div className="gateway-options">
              <p className="muted">Pro passes don't renew automatically. Paying again adds more days to the end of your pass.</p>
              {gateways
                ?.filter((g) => g.id === 'razorpay')
                .map((g) => (
                  <button key={g.id} className="btn" disabled={busy} onClick={() => void upgrade(g.id)}>
                    {busy ? 'Opening payment…' : `Extend Pro${g.priceLabel ? ` — ${g.priceLabel}` : ''}`}
                  </button>
                ))}
            </div>
          ) : isPro && subscription ? (
            subscription.cancelAtPeriodEnd ? null : (
              <button className="btn" disabled={busy} onClick={manage}>
                Manage subscription
              </button>
            )
          ) : (
            pro && (
              <div className="upgrade-box">
                <h3>Upgrade to Pro</h3>
                <ul>
                  <li>{pro.monthlyMinutes} min of video every month</li>
                  <li>Videos up to {pro.maxSourceMinutes} min long</li>
                  <li>Up to {pro.maxClips} reels per video, {pro.maxActiveJobs} at a time</li>
                  <li>Smarter AI for picking moments and writing titles</li>
                </ul>
                {gateways === null ? (
                  <p className="muted">Loading payment options…</p>
                ) : (
                  <div className="gateway-options">
                    {gateways.map((g) => (
                      <button
                        key={g.id}
                        className={`btn ${g.recommended ? 'btn-primary' : ''}`}
                        disabled={busy}
                        onClick={() => void upgrade(g.id)}
                      >
                        {busy ? 'Opening payment…' : `Pay with ${g.label}${g.priceLabel ? ` — ${g.priceLabel}` : ''}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
