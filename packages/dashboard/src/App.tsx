import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { JobList } from './pages/JobList';
import { JobDetail } from './pages/JobDetail';
import { ReelsHome } from './pages/ReelsHome';
import { ReelJobDetail } from './pages/ReelJobDetail';

export function App() {
  return (
    <BrowserRouter>
      <TopNav />
      <main>
        <Routes>
          <Route path="/" element={<ReelsHome />} />
          <Route path="/reels/:id" element={<ReelJobDetail />} />
          <Route path="/topic" element={<LegacyPage><JobList /></LegacyPage>} />
          <Route path="/jobs/:id" element={<LegacyPage><JobDetail /></LegacyPage>} />
          <Route path="*" element={<div className="page muted">Page not found.</div>} />
        </Routes>
      </main>
    </BrowserRouter>
  );
}

function LegacyPage({ children }: { children: React.ReactNode }) {
  return <div className="legacy-page">{children}</div>;
}

function TopNav() {
  const { pathname } = useLocation();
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
        <NavLink to="/" end className={reelsActive ? 'active' : ''} aria-current={reelsActive ? 'page' : undefined}>
          Reels
        </NavLink>
        <NavLink to="/topic" className={topicActive ? 'active' : ''} aria-current={topicActive ? 'page' : undefined}>
          Topic videos
        </NavLink>
      </div>
    </nav>
  );
}
