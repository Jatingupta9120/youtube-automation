import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type VideoJob } from '../api/client';

export function JobList() {
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [topic, setTopic] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      const data = await api.listJobs();
      setJobs(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    // Poll the server API only (never Redis/Mongo directly) — 10s is plenty for a trial dashboard.
    const interval = setInterval(refresh, 10_000);
    return () => clearInterval(interval);
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!topic.trim()) return;
    await api.createJob(topic.trim());
    setTopic('');
    refresh();
  }

  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: 24, fontFamily: 'sans-serif' }}>
      <h1>Video pipeline jobs</h1>

      <form onSubmit={handleCreate} style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Video topic..."
          style={{ flex: 1 }}
        />
        <button type="submit">Create job</button>
      </form>

      {loading && <p>Loading...</p>}
      {error && <p style={{ color: 'crimson' }}>{error}</p>}

      <ul style={{ listStyle: 'none', padding: 0 }}>
        {jobs.map((job) => (
          <li key={job._id} style={{ borderBottom: '1px solid #333', padding: '10px 0' }}>
            <Link to={`/jobs/${job._id}`}>{job.topic}</Link>
            {' — '}
            <StatusBadge status={job.status} />
          </li>
        ))}
      </ul>
      {!loading && jobs.length === 0 && <p>No jobs yet — create one above.</p>}
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const color = status === 'ready_for_review' ? 'darkorange' : status === 'failed' ? 'crimson' : status === 'uploaded' ? 'green' : 'gray';
  return <span style={{ color, fontWeight: 600 }}>{status}</span>;
}
