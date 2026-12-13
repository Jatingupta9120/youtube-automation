import '@fontsource-variable/geist';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi, type AppConfig, type PlanInfo } from '../api/auth';
import { useAuth } from '../auth/AuthContext';

const ERRORS: Record<string, string> = {
  google: 'Google sign-in did not complete. Please try again.',
  email: 'Your Google account needs a verified email address.',
};

const STEPS = [
  { verb: 'Add', text: 'Paste a YouTube link or upload the file. Podcasts, interviews, streams and talks all work.' },
  { verb: 'Review', text: 'The AI watches the whole thing and suggests the moments that stand on their own. Keep the good ones.' },
  { verb: 'Post', text: 'Download vertical 9:16 reels with captions burned in, ready for Shorts, Reels and TikTok.' },
];

/** Same sentence in a few of the languages the captions support; cycles in the demo. */
const CAPTION_LINES = [
  ['यही', 'असली', 'राज़', 'है'],
  ['This', 'is', 'the', 'real', 'secret'],
  ['Este', 'es', 'el', 'secreto'],
];

export function Login() {
  const { config } = useAuth();
  const [params] = useSearchParams();
  const error = ERRORS[params.get('error') ?? ''] ?? null;

  return (
    <div className="lp" id="top">
      <section className="lp-hero">
        <div className="lp-hero-copy">
          <h1 className="lp-h1">
            Long videos in.
            <br />
            Ready-to-post <em>Shorts</em> out.
          </h1>
          <p className="lp-lead">
            Paste a YouTube link or upload a file. We find the best moments, frame the speaker and add captions.
          </p>
          <SignIn config={config} error={error} />
        </div>
        <ReframeDemo />
      </section>

      <section className="lp-steps">
        <h2 className="lp-h2">From one upload to a week of posts</h2>
        <ol>
          {STEPS.map((s) => (
            <li key={s.verb}>
              <h3>{s.verb}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-bento" aria-label="What it does">
        <figure className="lp-cell lp-cell-captions">
          <img src="/landing/live-show.jpg" alt="Crowd at a live concert under stage lights" loading="lazy" />
          <div className="lp-cycle" aria-hidden="true">
            {CAPTION_LINES.map((words, i) => (
              <p key={i} className="lp-cycle-line" style={{ animationDelay: `${i * 3}s` }}>
                {words.map((w, j) => (
                  <span key={j}>{w}</span>
                ))}
              </p>
            ))}
          </div>
          <figcaption>
            <h3>Captions in your language</h3>
            <p>Word-by-word captions for Hindi, English and dozens more, timed to the speech.</p>
          </figcaption>
        </figure>

        <div className="lp-cell lp-cell-moments">
          <h3>Moments that work on their own</h3>
          <p>Each reel opens with a hook and ends on a finished thought, not mid-sentence.</p>
          <div className="lp-track" aria-hidden="true">
            <span style={{ left: '8%', width: '11%' }} />
            <span style={{ left: '41%', width: '8%' }} />
            <span style={{ left: '72%', width: '13%' }} />
          </div>
        </div>

        <figure className="lp-cell lp-cell-frame">
          <img src="/landing/golden-hour.jpg" alt="Person standing in a field at sunset" loading="lazy" />
          <figcaption>
            <h3>Speaker stays in frame</h3>
            <p>Face tracking turns wide shots into vertical video without cutting heads off.</p>
          </figcaption>
        </figure>

        <div className="lp-cell lp-cell-control">
          <h3>Nothing posts without you</h3>
          <p>Every reel waits for your approval. Your uploads stay private to your account.</p>
        </div>
      </section>

      {config && config.plans.length > 0 && (
        <section className="lp-pricing" id="pricing">
          <h2 className="lp-h2">Start free, pay when it earns its keep</h2>
          <div className="lp-plans">
            {config.plans.map((p) => (
              <PlanCard key={p.id} plan={p} priceLabel={config.proPriceLabel} />
            ))}
          </div>
        </section>
      )}

      <section className="lp-final">
        <h2 className="lp-h2">Try it on your next video</h2>
        <SignIn config={config} error={null} compact />
      </section>
    </div>
  );
}

function SignIn({ config, error, compact }: { config: AppConfig | null; error: string | null; compact?: boolean }) {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [devError, setDevError] = useState<string | null>(null);

  async function devLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setDevError(null);
    try {
      await authApi.devLogin(email);
      await refresh();
      navigate('/');
    } catch (err) {
      setDevError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const shownError = error ?? devError;
  return (
    <div className="lp-signin">
      {shownError && (
        <div className="alert" role="alert">
          {shownError}
        </div>
      )}
      {config?.googleLogin ? (
        <a className="lp-google" href="/api/auth/google">
          <GoogleMark />
          Continue with Google
        </a>
      ) : (
        !config?.devLogin && <p className="muted">Sign-in is not set up on this server yet.</p>
      )}
      {config?.devLogin && !compact && (
        <form onSubmit={devLogin} className="login-dev">
          <label htmlFor="dev-email" className="muted">
            Developer sign-in (testing only)
          </label>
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
      {!compact && (
        <p className="lp-consent">
          By continuing you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.
        </p>
      )}
    </div>
  );
}

function PlanCard({ plan, priceLabel }: { plan: PlanInfo; priceLabel: string }) {
  const pro = plan.id === 'pro';
  return (
    <article className={pro ? 'lp-plan lp-plan-pro' : 'lp-plan'}>
      <h3>{plan.label}</h3>
      <p className="lp-price">{pro ? priceLabel || 'Paid plan' : 'Free forever'}</p>
      <ul>
        <li>{plan.monthlyMinutes} minutes of video a month</li>
        <li>Videos up to {plan.maxSourceMinutes} minutes long</li>
        <li>Up to {plan.maxClips} reels from each video</li>
        <li>
          {plan.maxActiveJobs} {plan.maxActiveJobs > 1 ? 'videos' : 'video'} processing at once
        </li>
        {pro && <li>A stronger AI model for picking moments and titles</li>}
      </ul>
    </article>
  );
}

/** The product's core move, shown on a real photo: one wide frame, reframed to 9:16 around the subject. */
function ReframeDemo() {
  return (
    <figure className="lp-demo">
      <div className="lp-demo-stage">
        <div className="lp-demo-source">
          <img src="/landing/source-portrait.jpg" alt="Wide 16:9 video frame of a person outdoors" fetchPriority="high" />
          <span className="lp-demo-track" aria-hidden="true" />
        </div>
        <div className="lp-demo-reel" aria-hidden="true">
          <img src="/landing/source-portrait.jpg" alt="" />
          <p className="lp-demo-caption">
            {['Nobody', 'tells', 'you', 'this'].map((w, i) => (
              <span key={w} style={{ animationDelay: `${i * 0.55}s` }}>
                {w}
              </span>
            ))}
          </p>
        </div>
      </div>
      <figcaption>One wide shot, reframed to 9:16 around the speaker, with captions.</figcaption>
    </figure>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
