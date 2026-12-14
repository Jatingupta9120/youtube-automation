import { useEffect, useRef, useState } from 'react';
import { clipsApi, formatDuration, type Clip, type ClipJob, type PrivacyStatus } from '../api/clips';
import { StatusChip } from './StatusChip';
import { useAuth } from '../auth/AuthContext';
import { scoreTone } from './ClipCard';

export const REVIEWER_KEY = 'reels.reviewer';
const TITLE_MAX = 100;

export function defaultDescription(clip: Clip): string {
  const tags = clip.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  return [clip.hook, tags, '#Shorts'].filter(Boolean).join('\n\n');
}

export function defaultTitle(clip: Clip): string {
  const t = clip.title.trim();
  return /#shorts/i.test(t) || t.length + 8 > TITLE_MAX ? t.slice(0, TITLE_MAX) : `${t} #Shorts`;
}

export function ClipReviewDrawer({
  job,
  clip,
  onClose,
  onUpdated,
}: {
  job: ClipJob;
  clip: Clip;
  onClose: () => void;
  onUpdated: (job: ClipJob) => void;
}) {
  const [title, setTitle] = useState(clip.review?.title ?? defaultTitle(clip));
  const [description, setDescription] = useState(clip.review?.description ?? defaultDescription(clip));
  const [tags, setTags] = useState((clip.review?.tags ?? clip.hashtags.map((h) => h.replace(/^#/, ''))).join(', '));
  const defaultPrivacy = useAuth().config?.youtubeDefaultPrivacy ?? 'private';
  const [privacy, setPrivacy] = useState<PrivacyStatus>(clip.review?.privacyStatus ?? defaultPrivacy);
  const [reviewer, setReviewer] = useState(() => localStorage.getItem(REVIEWER_KEY) ?? '');
  const [hook, setHook] = useState(clip.hook);
  const [start, setStart] = useState(clip.startSec.toFixed(1));
  const [end, setEnd] = useState(clip.endSec.toFixed(1));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Parent re-renders on every poll with a fresh onClose; keep the effect
  // mount-only so focus isn't yanked back to the close button mid-typing.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canApprove = clip.status === 'rendered' || clip.status === 'upload_failed';
  const canReject = ['rendered', 'upload_failed', 'render_failed'].includes(clip.status);
  const canRerender = ['rendered', 'render_failed', 'rejected'].includes(clip.status);

  async function act(name: string, fn: () => Promise<ClipJob>) {
    setBusy(name);
    setError(null);
    try {
      const updated = await fn();
      onUpdated(updated);
      if (name !== 'rerender') onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function requireReviewer(): string | null {
    const r = reviewer.trim();
    if (!r) {
      setError('Enter your name/email (reviewer) first.');
      return null;
    }
    localStorage.setItem(REVIEWER_KEY, r);
    return r;
  }

  const approve = () => {
    const r = requireReviewer();
    if (!r) return;
    if (!title.trim()) return setError('Title is required.');
    act('approve', () =>
      clipsApi.approve(job._id, clip.index, {
        title: title.trim(),
        description,
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
        privacyStatus: privacy,
        reviewedBy: r,
      }),
    );
  };

  const reject = () => {
    const r = requireReviewer();
    if (!r) return;
    act('reject', () => clipsApi.reject(job._id, clip.index, { reviewedBy: r }));
  };

  const rerender = () => {
    const s = Number(start);
    const e = Number(end);
    const body: { startSec?: number; endSec?: number; hook?: string } = {};
    if (Number.isFinite(s) && Math.abs(s - clip.startSec) > 0.05) body.startSec = s;
    if (Number.isFinite(e) && Math.abs(e - clip.endSec) > 0.05) body.endSec = e;
    if (hook.trim() !== clip.hook) body.hook = hook.trim();
    act('rerender', () => clipsApi.rerender(job._id, clip.index, body));
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="drawer-head">
          <h2 id="drawer-title" style={{ flex: 1 }}>
            Reel #{clip.index + 1}
          </h2>
          <StatusChip status={clip.status} />
          <button ref={closeRef} className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close review panel">
            ✕
          </button>
        </div>

        <div className="drawer-body">
          <div className="drawer-preview">
            <div className="phone">
              {clip.video?.url ? (
                <video src={clip.video.url} poster={clip.thumbnail?.url} controls playsInline preload="metadata" />
              ) : (
                <div className="phone-empty small">No preview yet</div>
              )}
            </div>
            <div className="stack" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className={`score ${scoreTone(clip.score)}`}>★ {Math.round(clip.score)}</span>
                <span className="small muted">
                  {formatDuration(clip.startSec)}–{formatDuration(clip.endSec)} ·{' '}
                  {formatDuration(clip.durationSec ?? clip.endSec - clip.startSec)}
                </span>
              </div>
              {clip.reason && (
                <div>
                  <div className="small faint">Why this moment</div>
                  <div className="small">{clip.reason}</div>
                </div>
              )}
              {clip.layout && (
                <div className="small faint">
                  Layout: <span className="muted">{clip.layout.replace('-', ' ')}</span>
                </div>
              )}
              {clip.error?.message && (
                <div className="alert small">
                  <div className="alert-title">Last error</div>
                  {clip.error.message}
                </div>
              )}
              {clip.video?.url && (
                <a className="btn btn-sm" href={clip.video.url} download={`reel-${clip.index + 1}.mp4`}>
                  ⬇ Download mp4
                </a>
              )}
              {clip.youtube?.videoId && (
                <a className="btn btn-sm" href={`https://youtube.com/shorts/${clip.youtube.videoId}`} target="_blank" rel="noreferrer">
                  ▶ View on YouTube
                </a>
              )}
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="yt-title">
              YouTube title{' '}
              <span className={title.length > TITLE_MAX ? '' : 'faint'} style={title.length > TITLE_MAX ? { color: 'var(--danger)' } : undefined}>
                {title.length}/{TITLE_MAX}
              </span>
            </label>
            <input id="yt-title" type="text" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
            {!/#shorts/i.test(title) && (
              <span className="small faint">
                Tip: include <span className="mono">#Shorts</span> in the title or description.
              </span>
            )}
          </div>

          <div className="field">
            <label className="field-label" htmlFor="yt-desc">
              Description
            </label>
            <textarea id="yt-desc" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="field-row">
            <div className="field">
              <label className="field-label" htmlFor="yt-tags">
                Tags (comma-separated)
              </label>
              <input id="yt-tags" type="text" value={tags} onChange={(e) => setTags(e.target.value)} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="yt-privacy">
                Privacy
              </label>
              <select id="yt-privacy" value={privacy} onChange={(e) => setPrivacy(e.target.value as PrivacyStatus)}>
                <option value="private">Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="reviewer">
              Your name / email (reviewer)
            </label>
            <input id="reviewer" type="text" value={reviewer} onChange={(e) => setReviewer(e.target.value)} autoComplete="email" />
          </div>

          {canRerender && (
            <details className="card" style={{ padding: 14, background: 'var(--surface-2)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Adjust & re-render</summary>
              <div className="stack" style={{ marginTop: 12 }}>
                <div className="field-row">
                  <label className="field">
                    <span className="small faint">Start (s)</span>
                    <input type="number" step="0.1" min={0} value={start} onChange={(e) => setStart(e.target.value)} />
                  </label>
                  <label className="field">
                    <span className="small faint">End (s)</span>
                    <input type="number" step="0.1" min={0} value={end} onChange={(e) => setEnd(e.target.value)} />
                  </label>
                </div>
                <label className="field">
                  <span className="small faint">On-screen hook</span>
                  <input type="text" maxLength={200} value={hook} onChange={(e) => setHook(e.target.value)} />
                </label>
                <button className="btn btn-sm" onClick={rerender} disabled={!!busy}>
                  {busy === 'rerender' ? 'Queuing…' : '↻ Re-render this reel'}
                </button>
              </div>
            </details>
          )}

          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="drawer-foot">
          <button className="btn btn-primary" onClick={approve} disabled={!canApprove || !!busy}>
            {busy === 'approve' ? 'Approving…' : clip.status === 'upload_failed' ? 'Retry upload' : 'Approve & upload'}
          </button>
          <button className="btn btn-danger" onClick={reject} disabled={!canReject || !!busy}>
            {busy === 'reject' ? 'Rejecting…' : 'Reject'}
          </button>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </aside>
    </>
  );
}
