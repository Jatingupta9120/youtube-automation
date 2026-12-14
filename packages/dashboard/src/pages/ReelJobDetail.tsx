import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  TERMINAL_JOB_STATUSES,
  clipsApi,
  formatBytes,
  formatDuration,
  jobTitle,
  type ClipJob,
} from '../api/clips';
import { ClipCard } from '../components/ClipCard';
import { ClipReviewDrawer, REVIEWER_KEY, defaultDescription, defaultTitle } from '../components/ClipReviewDrawer';
import { PipelineStepper, ProgressBar } from '../components/PipelineStepper';
import { StatusChip } from '../components/StatusChip';
import { usePolling } from '../hooks/usePolling';
import { useAuth } from '../auth/AuthContext';

const IN_FLIGHT_CLIP = ['pending', 'rendering', 'approved', 'uploading'];

export function ReelJobDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [job, setJob] = useState<ClipJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const defaultPrivacy = useAuth().config?.youtubeDefaultPrivacy ?? 'private';

  async function refresh() {
    if (!id) return;
    try {
      setJob(await clipsApi.get(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const active =
    !!job && (!TERMINAL_JOB_STATUSES.includes(job.status) || job.clips.some((c) => IN_FLIGHT_CLIP.includes(c.status)));
  usePolling(refresh, () => (active || !job ? 3_000 : 15_000), [id]);

  if (error && !job) {
    return (
      <div className="page page-narrow">
        <Link to="/">← All projects</Link>
        <div className="alert" role="alert" style={{ marginTop: 16 }}>
          <div className="alert-title">Couldn't load this project</div>
          {error}
        </div>
      </div>
    );
  }
  if (!job) return <div className="page muted">Loading…</div>;

  const clips = [...job.clips].sort((a, b) => a.index - b.index);
  const openClip = clips.find((c) => c.index === openIndex) ?? null;
  const renderedClips = clips.filter((c) => c.status === 'rendered');
  const doneCount = clips.filter((c) => !['pending', 'rendering'].includes(c.status)).length;
  const uploadedCount = clips.filter((c) => c.status === 'uploaded').length;
  const jobActive = !TERMINAL_JOB_STATUSES.includes(job.status);

  async function approveAll() {
    if (!job) return;
    const reviewer = localStorage.getItem(REVIEWER_KEY) ?? window.prompt('Your name / email (reviewer):')?.trim();
    if (!reviewer) return;
    localStorage.setItem(REVIEWER_KEY, reviewer);
    if (
      !window.confirm(
        `Approve ${renderedClips.length} rendered reel(s) and queue them for upload to YouTube as PRIVATE videos, using their suggested titles?`,
      )
    )
      return;
    setBulkBusy(true);
    setNotice(null);
    const failures: string[] = [];
    let latest: ClipJob | null = null;
    for (const clip of renderedClips) {
      try {
        latest = await clipsApi.approve(job._id, clip.index, {
          title: defaultTitle(clip),
          description: defaultDescription(clip),
          tags: clip.hashtags.map((h) => h.replace(/^#/, '')),
          privacyStatus: defaultPrivacy,
          reviewedBy: reviewer,
        });
      } catch (e) {
        failures.push(`#${clip.index + 1}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (latest) setJob(latest);
    setNotice(
      failures.length
        ? `Approved ${renderedClips.length - failures.length}, failed ${failures.length} — ${failures.join('; ')}`
        : `Approved ${renderedClips.length} reel(s); uploads queued.`,
    );
    setBulkBusy(false);
  }

  async function retryJob() {
    if (!job) return;
    try {
      setJob(await clipsApi.retry(job._id));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteJob() {
    if (!job || !window.confirm('Delete this project and all of its rendered reels from disk?')) return;
    try {
      await clipsApi.remove(job._id);
      navigate('/');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="page">
      <Link to="/" className="small">
        ← All projects
      </Link>

      <header className="card stack" style={{ marginTop: 14, gap: 16 }}>
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
            <h1 className="truncate" title={jobTitle(job)}>
              {jobTitle(job)}
            </h1>
            <div className="row small faint" style={{ gap: 14 }}>
              {job.source.kind === 'url' && job.source.url ? (
                <a href={job.source.url} target="_blank" rel="noreferrer" className="truncate" style={{ maxWidth: 360 }}>
                  {job.source.url}
                </a>
              ) : (
                <span>Uploaded file{job.source.originalFilename ? ` · ${job.source.originalFilename}` : ''}</span>
              )}
              {job.source.durationSec ? <span>{formatDuration(job.source.durationSec)}</span> : null}
              {job.source.width ? (
                <span>
                  {job.source.width}×{job.source.height}
                  {job.source.fps ? ` @ ${Math.round(job.source.fps)}fps` : ''}
                </span>
              ) : null}
              {job.source.sizeBytes ? <span>{formatBytes(job.source.sizeBytes)}</span> : null}
              {job.transcript?.language && <span>Language: {job.transcript.language}</span>}
            </div>
          </div>
          <StatusChip status={job.status} />
        </div>

        <PipelineStepper job={job} />

        {jobActive && (
          <div className="stack" style={{ gap: 6 }}>
            <ProgressBar percent={job.progress?.percent} active />
            <div className="row small muted">
              <span>{job.progress?.message ?? 'Working…'}</span>
              <span className="spacer" />
              {typeof job.progress?.percent === 'number' && <span>{Math.round(job.progress.percent)}%</span>}
            </div>
          </div>
        )}

        {job.status === 'failed' && (
          <div className="alert" role="alert">
            <div className="alert-title">Failed at stage “{job.error?.stage ?? 'unknown'}”</div>
            {job.error?.message ?? 'Unknown error'}
          </div>
        )}

        <div className="row">
          <span className="small muted">
            {job.settings.clipCount} reels · {job.settings.minClipSec}–{job.settings.maxClipSec}s ·{' '}
            {job.settings.captionStyle.replace('-', ' ')} captions · {job.settings.zoomIntensity} zoom
            {job.providerConfig &&
              ` · ${job.providerConfig.transcription} / ${job.providerConfig.highlight} / ${job.providerConfig.storage}`}
          </span>
          <span className="spacer" />
          {(job.status === 'failed' || clips.some((c) => c.status === 'render_failed')) && (
            <button className="btn btn-sm" onClick={retryJob}>
              ↻ Retry failed
            </button>
          )}
          <button className="btn btn-sm btn-danger" onClick={deleteJob}>
            Delete
          </button>
        </div>
      </header>

      <div className="section-title">
        <h2>
          Reels{' '}
          {clips.length > 0 && (
            <span className="small faint" style={{ fontWeight: 500 }}>
              {doneCount}/{clips.length} rendered{uploadedCount > 0 && ` · ${uploadedCount} uploaded`}
            </span>
          )}
        </h2>
        {renderedClips.length > 0 && (
          <button className="btn btn-primary btn-sm" onClick={approveAll} disabled={bulkBusy}>
            {bulkBusy ? 'Approving…' : `Approve all rendered (${renderedClips.length})`}
          </button>
        )}
      </div>

      {notice && (
        <div className="card small" role="status" style={{ marginBottom: 14, padding: 12 }}>
          {notice}
        </div>
      )}

      {clips.length === 0 ? (
        <div className="empty">
          <div className="empty-icon" aria-hidden>
            {job.status === 'failed' ? '⚠️' : '⏳'}
          </div>
          <div style={{ fontWeight: 650, color: 'var(--text)' }}>
            {job.status === 'failed' ? 'No reels were produced' : 'Finding the best moments…'}
          </div>
          <div className="small">
            {job.status === 'failed'
              ? 'Fix the error above and retry.'
              : 'Reels appear here as soon as the highlights are selected — each one renders independently.'}
          </div>
        </div>
      ) : (
        <div className="clip-grid">
          {clips.map((clip) => (
            <ClipCard key={clip.index} clip={clip} selected={clip.index === openIndex} onOpen={() => setOpenIndex(clip.index)} />
          ))}
        </div>
      )}

      {openClip && (
        <ClipReviewDrawer
          key={openClip.index}
          job={job}
          clip={openClip}
          onClose={() => setOpenIndex(null)}
          onUpdated={setJob}
        />
      )}
    </div>
  );
}
