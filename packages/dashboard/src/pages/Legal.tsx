import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import type { LegalInfo } from '../api/auth';

/** Bump when any of the three documents changes in substance. */
const LAST_UPDATED = '13 December 2026';

export const LEGAL_PAGES = [
  { path: '/privacy', label: 'Privacy' },
  { path: '/terms', label: 'Terms' },
  { path: '/refunds', label: 'Refunds' },
] as const;

export const isLegalPath = (pathname: string) => LEGAL_PAGES.some((p) => p.path === pathname);

function useLegal(): LegalInfo {
  const { config } = useAuth();
  return config?.legal ?? { businessName: 'Shorts Studio', supportEmail: '', country: '' };
}

function Contact() {
  const { supportEmail } = useLegal();
  return supportEmail ? <a href={`mailto:${supportEmail}`}>{supportEmail}</a> : <strong>[support email not set yet]</strong>;
}

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const { businessName } = useLegal();
  return (
    <article className="page legal">
      <h1>{title}</h1>
      <p className="muted">
        {businessName} · Last updated {LAST_UPDATED}
      </p>
      {children}
      <nav className="legal-links" aria-label="Legal">
        {LEGAL_PAGES.map((p) => (
          <Link key={p.path} to={p.path}>
            {p.label}
          </Link>
        ))}
      </nav>
    </article>
  );
}

export function PrivacyPolicy() {
  const { businessName } = useLegal();
  return (
    <LegalPage title="Privacy Policy">
      <p>
        {businessName} ("we") turns long videos into short vertical reels. This policy explains what we collect, why, who
        we share it with, and the choices you have. Questions: <Contact />.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Your Google account basics</strong> when you sign in with Google: name, email address, profile photo and
          Google account ID. We ask Google only for these (the "openid", "email" and "profile" permissions).
        </li>
        <li>
          <strong>Your content:</strong> videos you upload, links you submit, the media we download from those links, the
          transcripts we make, and the reels, thumbnails and titles we generate.
        </li>
        <li>
          <strong>Plan and usage:</strong> your plan, minutes used and job history.
        </li>
        <li>
          <strong>Payment status:</strong> if you subscribe, Stripe processes your card. We never see or store card numbers;
          we keep only Stripe's customer and subscription IDs and the subscription status.
        </li>
        <li>
          <strong>Technical data:</strong> a sign-in cookie, and server logs (such as IP address, time and the page
          requested) used for security and fixing errors.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To run the service: process your videos, show your reels and keep your account signed in.</li>
        <li>To apply plan limits, take payments and send receipts.</li>
        <li>To keep the service secure, prevent abuse and fix problems.</li>
        <li>To answer you when you contact us.</li>
      </ul>
      <p>
        We do not sell your data, show ads, or use your videos to train AI models. Our use of information received from
        Google APIs adheres to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>YouTube API Services</h2>
      <p>
        When a reel is approved for publishing, the service uploads it to YouTube using YouTube API Services. It asks
        Google only for permission to upload videos ("youtube.upload"); it does not read your channel's videos, comments
        or analytics. By using this feature you agree to the{' '}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
          YouTube Terms of Service
        </a>
        {' '}and Google's data use is described in the{' '}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">
          Google Privacy Policy
        </a>
        . You can revoke the service's access to your YouTube account at any time in your{' '}
        <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
          Google account permissions
        </a>
        ; we then delete the stored access token within 7 days.
      </p>

      <h2>Who we share it with</h2>
      <p>Only the service providers that help us run the service, and only what each one needs:</p>
      <ul>
        <li>
          <strong>Google</strong> — sign-in, and uploading approved reels to YouTube (YouTube API Services).
        </li>
        <li>
          <strong>Cloudflare</strong> — domain, secure connection (HTTPS) and network delivery.
        </li>
        <li>
          <strong>Stripe</strong> — payments, if you subscribe.
        </li>
        <li>
          <strong>AI providers</strong> we may use for transcription and moment selection (such as Groq or Anthropic) —
          they receive the audio or transcript of a video only to process that request.
        </li>
      </ul>
      <p>We may also disclose data if the law requires it, or to protect users and the service from fraud or abuse.</p>

      <h2>Cookies</h2>
      <p>
        We use one essential cookie, <code>sid</code>, to keep you signed in for up to 30 days. We use no advertising or
        tracking cookies.
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Your videos, transcripts and reels stay until you delete the job; deleting a job deletes its files.</li>
        <li>Unfinished uploads are deleted automatically after 24 hours.</li>
        <li>Your account stays until you ask us to delete it. Payment records are kept as long as tax law requires.</li>
      </ul>

      <h2>Your choices and rights</h2>
      <p>
        You can delete any job yourself at any time. To get a copy of your data, correct it, or delete your account and
        everything in it, email <Contact />; we reply within 30 days. You can also remove our access in your{' '}
        <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">
          Google account permissions
        </a>
        .
      </p>

      <h2>Security</h2>
      <p>
        Connections are encrypted (HTTPS), sign-in cookies are signed and HTTP-only, and each user can see only their own
        videos. No system is perfectly secure; if we learn of a breach affecting you, we will tell you.
      </p>

      <h2>Children</h2>
      <p>The service is not for children under 13. Users under 18 need a parent's or guardian's permission.</p>

      <h2>Changes</h2>
      <p>
        If we change this policy, we update the date above. For important changes we tell signed-in users before they
        take effect.
      </p>
    </LegalPage>
  );
}

export function TermsOfService() {
  const { businessName, country } = useLegal();
  return (
    <LegalPage title="Terms of Service">
      <p>
        These terms are an agreement between you and {businessName} for using this website and service. By signing in you
        accept them. Questions: <Contact />.
      </p>

      <h2>1. Your account</h2>
      <p>
        You sign in with a Google account and are responsible for what happens under it. You must be at least 13, and have
        a parent's or guardian's permission if under 18. Paid plans require you to be an adult or to have that permission.
      </p>

      <h2>2. Your content and rights</h2>
      <ul>
        <li>
          You may only upload or link videos that you own or have permission to use and edit. You keep all rights to your
          content and to the reels made from it.
        </li>
        <li>
          You give us permission to store, process and transform your content only to provide the service to you.
        </li>
        <li>
          Downloading a video from a link must be allowed for you by the site that hosts it (for example, your own YouTube
          channel). You are responsible for that.
        </li>
        <li>
          Publishing to YouTube uses YouTube API Services. By publishing through the service you agree to be bound by the{' '}
          <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
          YouTube Terms of Service
        </a>
          .
        </li>
      </ul>

      <h2>3. Acceptable use</h2>
      <p>Do not use the service to:</p>
      <ul>
        <li>process content that infringes someone else's copyright or other rights;</li>
        <li>make or share illegal, sexually exploitative, hateful, violent or harassing content;</li>
        <li>create multiple free accounts, overload the service, or try to get around plan limits or security;</li>
        <li>resell the service without our written permission.</li>
      </ul>
      <p>We may remove content or suspend accounts that break these rules.</p>

      <h2>4. Copyright complaints</h2>
      <p>
        If you believe content on the service infringes your copyright, email <Contact /> with the content's link, proof
        that you own the rights, and your contact details. We will remove infringing content and may close repeat
        infringers' accounts.
      </p>

      <h2>5. Plans, payments and cancellation</h2>
      <ul>
        <li>The Free plan has the limits shown on the sign-in page. Paid plans add more minutes and features.</li>
        <li>
          Paid plans are billed in advance each month (or year) through Stripe and renew automatically until cancelled.
        </li>
        <li>
          You can cancel at any time from the Billing page. You keep paid features until the end of the period you paid
          for; it then will not renew.
        </li>
        <li>Unused minutes do not carry over to the next month.</li>
        <li>We may change prices; changes apply from your next billing period, and we will tell you first.</li>
        <li>
          Refunds are covered by our <Link to="/refunds">Refund Policy</Link>.
        </li>
      </ul>

      <h2>6. The service</h2>
      <p>
        Reels are generated automatically, and transcripts, captions and titles can contain mistakes. Check them before
        publishing. We work to keep the service available but do not promise it will always be available or error-free,
        and we may change or stop features.
      </p>

      <h2>7. Liability</h2>
      <p>
        The service is provided "as is". To the extent the law allows, we are not liable for indirect or consequential
        losses, and our total liability to you is limited to the amount you paid us in the 3 months before the claim.
        Nothing here limits rights you have by law that cannot be limited.
      </p>

      <h2>8. Ending use</h2>
      <p>
        You can stop using the service and ask us to delete your account at any time. We may suspend or close accounts
        that break these terms.
      </p>

      <h2>9. Changes and law</h2>
      <p>
        We may update these terms; we will update the date above and tell signed-in users about important changes.
        {country ? ` These terms are governed by the laws of ${country}.` : ''}
      </p>
    </LegalPage>
  );
}

export function RefundPolicy() {
  return (
    <LegalPage title="Refund Policy">
      <ul>
        <li>
          <strong>First payment:</strong> if you are not happy with your first paid subscription, email <Contact /> within
          7 days of paying for a full refund, as long as you have used fewer than 60 minutes of paid processing.
        </li>
        <li>
          <strong>Renewals:</strong> not refunded. Cancel any time from the Billing page before the renewal date to stop the
          next charge.
        </li>
        <li>
          <strong>Our errors:</strong> if a video fails because of a problem on our side, tell us and we will restore the
          minutes it used.
        </li>
        <li>
          <strong>Double charges or billing mistakes:</strong> always refunded in full.
        </li>
        <li>
          Refunds go back to the original payment method, usually within 5–10 business days. Rights you have under
          consumer law are not affected.
        </li>
      </ul>
    </LegalPage>
  );
}

/** Small footer with the legal links, shown on every page. */
export function LegalFooter() {
  const { businessName } = useLegal();
  return (
    <footer className="site-footer">
      <span>
        © {new Date().getFullYear()} {businessName}
      </span>
      {LEGAL_PAGES.map((p) => (
        <Link key={p.path} to={p.path}>
          {p.label}
        </Link>
      ))}
    </footer>
  );
}
