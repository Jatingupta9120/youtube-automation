import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, needsLogin, useAuth } from './auth/AuthContext';
import { Login } from './pages/Login';
import { Billing } from './pages/Billing';
import { JobList } from './pages/JobList';
import { JobDetail } from './pages/JobDetail';
import { ReelsHome } from './pages/ReelsHome';
import { ReelJobDetail } from './pages/ReelJobDetail';
import { LegalFooter, PrivacyPolicy, RefundPolicy, TermsOfService, isLegalPath } from './pages/Legal';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </BrowserRouter>
  );
}

function Shell() {
  const auth = useAuth();
  const { pathname } = useLocation();

  if (auth.loading) return <div className="page muted">Loading…</div>;
  if (auth.error) return <div className="page"><div className="alert alert-error">Can't reach the server: {auth.error}</div></div>;

  // Legal pages are public: Google and payment providers check them without signing in.
  if (isLegalPath(pathname)) {
    return (
      <>
        <TopNav />
        <main>
          <Routes>
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfService />} />
            <Route path="/refunds" element={<RefundPolicy />} />
          </Routes>
        </main>
        <LegalFooter />
      </>
    );
  }

  if (needsLogin(auth)) {
    return (
      <>
        <TopNav />
        <main>{pathname === '/login' ? <Login /> : <Navigate to="/login" replace />}</main>
        <LegalFooter />
      </>
    );
  }

  const isAdminOrLocal = auth.config?.mode !== 'saas' || auth.session?.user?.role === 'admin';

  return (
    <>
      <TopNav />
      <main>
        <Routes>
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/" element={<ReelsHome />} />
          {auth.session?.user && <Route path="/billing" element={<Billing />} />}
          <Route path="/reels/:id" element={<ReelJobDetail />} />
          {isAdminOrLocal && <Route path="/topic" element={<LegacyPage><JobList /></LegacyPage>} />}
          {isAdminOrLocal && <Route path="/jobs/:id" element={<LegacyPage><JobDetail /></LegacyPage>} />}
          <Route path="*" element={<div className="page muted">Page not found.</div>} />
        </Routes>
      </main>
      <LegalFooter />
    </>
  );
}

function LegacyPage({ children }: { children: React.ReactNode }) {
  return <div className="legacy-page">{children}</div>;
}

function TopNav() {
  const auth = useAuth();
  const { pathname } = useLocation();
  const user = auth.session?.user;
  const showTopic = auth.config?.mode !== 'saas' || user?.role === 'admin';
  const reelsActive = pathname === '/' || pathname.startsWith('/reels');
  const topicActive = pathname.startsWith('/topic') || pathname.startsWith('/jobs');
  return (
    <nav className="topbar" aria-label="Main">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          ▶
        </span>
        <span className="brand-text">Shorts Studio</span>
      </div>
      <div className="nav">
        {(auth.config?.mode !== 'saas' || user) && <NavLink to="/" end className={reelsActive ? 'active' : ''} aria-current={reelsActive ? 'page' : undefined}>
          Reels
        </NavLink>}
        {showTopic && (
          <NavLink to="/topic" className={topicActive ? 'active' : ''} aria-current={topicActive ? 'page' : undefined}>
            Topic videos
          </NavLink>
        )}
      </div>
      {user && <UserMenu />}
    </nav>
  );
}

function UserMenu() {
  const { session, logout } = useAuth();
  const user = session?.user;
  const usage = session?.usage;
  if (!user) return null;
  const pct = usage ? Math.min(100, (usage.minutesUsed / Math.max(1, usage.plan.monthlyMinutes)) * 100) : 0;
  return (
    <div className="user-menu">
      {usage && (
        <NavLink to="/billing" className="usage" title={`${usage.minutesRemaining} min left this month — plan & billing`}>
          <span className="plan-badge">{usage.plan.label}</span>
          <span className="usage-text">
            {usage.minutesUsed} / {usage.plan.monthlyMinutes} min
          </span>
          <span className="usage-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        </NavLink>
      )}
      <span className="user-email">{user.email}</span>
      <button className="btn btn-ghost" onClick={() => void logout()}>
        Sign out
      </button>
    </div>
  );
}
