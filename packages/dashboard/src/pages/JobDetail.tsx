import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, type VideoJob } from '../api/client';
import { ReviewPanel } from '../components/ReviewPanel';

export function JobDetail() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<VideoJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    if (!id) return;
    try {
      const data = await api.getJob(id);
      setJob(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 5_000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error) return <p style={{ color: 'crimson' }}>{error}</p>;
  if (!job) return <p>Loading...</p>;

  return (
    <div style={{ maxWidth: 720, margin: '0 auto', padding: 24, fontFamily: 'sans-serif' }}>
      <Link to="/">&larr; All jobs</Link>
      <h1>{job.topic}</h1>
      <p>
        Status: <strong>{job.status}</strong>
      </p>

      {job.script?.text && (
        <section>
          <h3>Script</h3>
          <p>{job.script.text}</p>
        </section>
      )}

      {job.audio?.cloudinaryUrl && (
        <section>
          <h3>Voiceover</h3>
          <audio src={job.audio.cloudinaryUrl} controls />
        </section>
      )}

      {job.error?.message && (
        <section>
          <h3 style={{ color: 'crimson' }}>Error (stage: {job.error.stage})</h3>
          <p>{job.error.message}</p>
        </section>
      )}

      {job.youtube?.videoId && (
        <section>
          <h3>Uploaded</h3>
          <a href={`https://youtube.com/watch?v=${job.youtube.videoId}`} target="_blank" rel="noreferrer">
            youtube.com/watch?v={job.youtube.videoId}
          </a>
        </section>
      )}

      {job.status === 'ready_for_review' && <ReviewPanel job={job} onDecision={setJob} />}
    </div>
  );
}
