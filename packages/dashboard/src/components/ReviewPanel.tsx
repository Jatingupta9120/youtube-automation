import { useState } from 'react';
import { api, type VideoJob } from '../api/client';

interface Props {
  job: VideoJob;
  onDecision: (updated: VideoJob) => void;
}

/** The manual review gate UI: shown only for jobs sitting in ready_for_review. */
export function ReviewPanel({ job, onDecision }: Props) {
  const [title, setTitle] = useState(job.topic);
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [privacyStatus, setPrivacyStatus] = useState<'private' | 'unlisted' | 'public'>('private');
  const [reviewedBy, setReviewedBy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleApprove() {
    if (!reviewedBy.trim()) {
      setError('Enter your name/email before approving.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.approveJob(job._id, {
        title,
        description,
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        privacyStatus,
        reviewedBy,
      });
      onDecision(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!reviewedBy.trim()) {
      setError('Enter your name/email before rejecting.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await api.rejectJob(job._id, { reviewedBy });
      onDecision(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ border: '1px solid #444', borderRadius: 8, padding: 16, marginTop: 16 }}>
      <h3>Ready for review</h3>

      {job.visuals?.cloudinaryUrl && (
        <video src={job.visuals.cloudinaryUrl} controls style={{ maxWidth: 320, display: 'block', marginBottom: 12 }} />
      )}

      <label style={fieldStyle}>
        YouTube title
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label style={fieldStyle}>
        Description
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
      </label>
      <label style={fieldStyle}>
        Tags (comma-separated)
        <input value={tags} onChange={(e) => setTags(e.target.value)} />
      </label>
      <label style={fieldStyle}>
        Privacy
        <select value={privacyStatus} onChange={(e) => setPrivacyStatus(e.target.value as typeof privacyStatus)}>
          <option value="private">Private</option>
          <option value="unlisted">Unlisted</option>
          <option value="public">Public</option>
        </select>
      </label>
      <label style={fieldStyle}>
        Your name/email (reviewer)
        <input value={reviewedBy} onChange={(e) => setReviewedBy(e.target.value)} />
      </label>

      {error && <p style={{ color: 'crimson' }}>{error}</p>}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button onClick={handleApprove} disabled={busy}>
          Approve &amp; queue upload
        </button>
        <button onClick={handleReject} disabled={busy}>
          Reject
        </button>
      </div>
    </div>
  );
}

const fieldStyle: React.CSSProperties = { display: 'block', marginBottom: 10 };
