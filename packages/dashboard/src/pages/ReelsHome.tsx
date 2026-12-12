import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  TERMINAL_JOB_STATUSES,
  clipsApi,
  formatDuration,
  jobTitle,
  type ClipJobSummary,
} from '../api/clips';
import { CreateReelPanel } from '../components/CreateReelPanel';
import { PipelineStepper, ProgressBar } from '../components/PipelineStepper';
import { StatusChip } from '../components/StatusChip';
import { usePolling } from '../hooks/usePolling';

export function ReelsHome() {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState<ClipJobSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setJobs(await clipsApi.list());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const anyActive = (jobs ?? []).some(
    (j) => !TERMINAL_JOB_STATUSES.includes(j.status) || j.clips.some((c) => ['pending', 'rendering', 'approved', 'uploading'].includes(c.status)),
  );
  usePolling(refresh, () => (anyActive ? 3_000 : 15_000));

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Turn long videos into reels</h1>
          <p className="subtitle">
            Paste a link or upload a video. We find the best moments, track the speaker into 9:16, add zooms and
            word-synced captions — ready for YouTube Shorts.
          </p>
        </div>
      </header>

      <CreateReelPanel onCreated={(job) => navigate(`/reels/${job._id}`)} />

      <div className="section-title">
        <h2>Your projects</h2>
        {jobs && jobs.length > 0 && <span className="small faint">{jobs.length} total</span>}
      </div>

      {error && (
        <div className="alert" role="alert" style={{ marginBottom: 12 }}>
          <div className="alert-title">Couldn't load projects</div>
          {error}
        </div>
      )}

      {jobs === null && !error && <p className="muted">Loading…</p>}

      {jobs?.length === 0 && (
        <div className="empty">
          <div className="empty-icon" aria-hidden>
            🎞️
          </div>
          <div style={{ fontWeight: 650, color: 'var(--text)' }}>No projects yet</div>
          <div className="small">Your first batch of reels will show up here.</div>
        </div>
      )}

      <div className="job-list">
        {jobs?.map((job) => <JobRow key={job._id} job={job} onChanged={refresh} />)}
      </div>
    </div>
  );
}

function JobRow({ job, onChanged }: { job: ClipJobSummary; onChanged: () => void }) {
  const [retrying, setRetrying] = useState(false);
  const rendered = job.clips.filter((c) => !['pending', 'rendering', 'render_failed'].includes(c.status)).length;
  const uploaded = job.clips.filter((c) => c.status === 'uploaded').length;
  const thumb = job.clips.find((c) => c.thumbnail?.url)?.thumbnail?.url;
  const active = !TERMINAL_JOB_STATUSES.includes(job.status);
  const total = job.clips.length || job.settings.clipCount;

  async function retry(e: React.MouseEvent) {
    e.stopPropagation();
    setRetrying(true);
    try {
      await clipsApi.retry(job._id);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="card job-card">
      <div className="job-thumb" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} aria-hidden>
        {!thumb && (job.source.kind === 'upload' ? '🎬' : '🔗')}
      </div>

      <div className="job-main">
        <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
          <h3 className="truncate" title={jobTitle(job)}>
            {/* Stretched link: the whole card is clickable without nesting the Retry button inside <a>. */}
            <Link to={`/reels/${job._id}`} className="stretched-link">
              {jobTitle(job)}
            </Link>
          </h3>
        </div>
        <div className="row small faint" style={{ gap: 14 }}>
          <span>{job.source.kind === 'upload' ? 'Upload' : 'Link'}</span>
          {job.source.durationSec ? <span>{formatDuration(job.source.durationSec)} source</span> : null}
          <span>{new Date(job.createdAt).toLocaleString()}</span>
        </div>
        <PipelineStepper job={job} />
        {active && (
          <div className="stack" style={{ gap: 5 }}>
            <ProgressBar percent={job.progress?.percent} active />
            {job.progress?.message && <span className="small muted truncate">{job.progress.message}</span>}
          </div>
        )}
        {job.status === 'failed' && job.error?.message && (
          <span className="small truncate" style={{ color: 'var(--danger)' }} title={job.error.message}>
            Failed at {job.error.stage ?? 'unknown stage'}: {job.error.message}
          </span>
        )}
      </div>

      <div className="job-side">
        <StatusChip status={job.status} />
        <span className="small muted">
          {job.clips.length > 0 ? `${rendered}/${total} rendered` : `${total} reels requested`}
          {uploaded > 0 && ` · ${uploaded} uploaded`}
        </span>
        {(job.status === 'failed' || job.clips.some((c) => c.status === 'render_failed')) && (
          <button className="btn btn-sm" onClick={retry} disabled={retrying}>
            {retrying ? 'Retrying…' : '↻ Retry'}
          </button>
        )}
      </div>
    </div>
  );
}
