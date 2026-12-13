import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/auth';
import { useAuth } from '../auth/AuthContext';

const ERRORS: Record<string, string> = {
  google: 'Google sign-in did not complete. Please try again.',
  email: 'Your Google account needs a verified email address.',
};

export function Login() {
  const { config, refresh } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(ERRORS[params.get('error') ?? ''] ?? null);

  async function devLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.devLogin(email);
      await refresh();
      navigate('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page login-page">
      <div className="card login-card">
        <h1>Turn long videos into Shorts</h1>
        <p className="muted">
          Paste a link or upload a video. We find the best moments and turn them into vertical reels with
          captions, ready to post.
        </p>

        {error && <div className="alert alert-error" role="alert">{error}</div>}

        {config?.googleLogin ? (
          <a className="btn btn-primary login-google" href="/api/auth/google">
            Continue with Google
          </a>
        ) : (
          !config?.devLogin && <p className="muted">Sign-in is not configured on this server yet.</p>
        )}

        {config?.devLogin && (
          <form onSubmit={devLogin} className="login-dev">
            <label htmlFor="dev-email" className="muted">Developer sign-in (testing only)</label>
            <div className="login-dev-row">
              <input
                id="dev-email"
                type="text"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <button className="btn" type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </div>
          </form>
        )}

        {config && config.plans.length > 0 && (
          <div className="plan-grid">
            {config.plans.map((p) => (
              <div key={p.id} className="plan-card">
                <h3>
                  {p.label}
                  {p.id === 'pro' && config.proPriceLabel ? ` · ${config.proPriceLabel}` : p.id === 'free' ? ' · free' : ''}
                </h3>
                <ul>
                  <li>{p.monthlyMinutes} min of video / month</li>
                  <li>Videos up to {p.maxSourceMinutes} min</li>
                  <li>Up to {p.maxClips} reels per video</li>
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
