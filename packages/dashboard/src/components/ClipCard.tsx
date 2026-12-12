import { useRef } from 'react';
import { formatDuration, type Clip } from '../api/clips';
import { StatusChip } from './StatusChip';

export function scoreTone(score: number): string {
  return score >= 75 ? 'hi' : score >= 50 ? 'mid' : 'lo';
}

export function ClipCard({ clip, selected, onOpen }: { clip: Clip; selected: boolean; onOpen: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hoverPlaying = useRef(false);
  const hasVideo = !!clip.video?.url;
  const duration = clip.durationSec ?? clip.endSec - clip.startSec;

  return (
    <article
      className={`card clip-card ${selected ? 'selected' : ''}`}
      onMouseEnter={() => {
        const v = videoRef.current;
        if (v && v.paused) {
          hoverPlaying.current = true;
          v.play().catch(() => undefined);
        }
      }}
      onMouseLeave={() => {
        // Only stop playback we started on hover — not a preview the user started themselves.
        const v = videoRef.current;
        if (v && hoverPlaying.current) {
          hoverPlaying.current = false;
          v.pause();
          v.currentTime = 0;
        }
      }}
    >
      <div className="phone">
        {hasVideo ? (
          <video
            ref={videoRef}
            src={clip.video!.url}
            poster={clip.thumbnail?.url}
            muted
            loop
            playsInline
            preload="metadata"
            controls
            onPlay={(e) => {
              // A click on the native controls takes ownership: unmute and keep playing on mouse-leave.
              if (!hoverPlaying.current) e.currentTarget.muted = false;
            }}
            aria-label={`Preview of reel ${clip.index + 1}: ${clip.title}`}
          />
        ) : (
          <div className="phone-empty">
            {clip.status === 'rendering' || clip.status === 'pending' ? (
              <div>
                <div className="spinner" aria-hidden />
                <div className="small">{clip.status === 'rendering' ? 'Rendering…' : 'Queued for render'}</div>
              </div>
            ) : clip.status === 'render_failed' ? (
              <div className="small" style={{ color: 'var(--danger)' }}>
                Render failed
                {clip.error?.message && (
                  <div className="faint" style={{ marginTop: 6 }}>
                    {clip.error.message.slice(0, 140)}
                  </div>
                )}
              </div>
            ) : (
              <div className="small">No preview</div>
            )}
          </div>
        )}
        <div className="phone-overlay-top">
          <span className={`score ${scoreTone(clip.score)}`} title="Estimated virality score">
            ★ {Math.round(clip.score)}
          </span>
          <span className="score" style={{ color: '#e5e5ee' }}>
            #{clip.index + 1}
          </span>
        </div>
      </div>

      <div className="clip-body">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <StatusChip status={clip.status} />
          <span className="small faint">{formatDuration(duration)}</span>
        </div>
        <div className="clip-title" title={clip.title}>
          {clip.title || 'Untitled moment'}
        </div>
        {clip.hook && <div className="clip-hook">“{clip.hook}”</div>}
        <div className="clip-meta">
          <span>
            {formatDuration(clip.startSec)}–{formatDuration(clip.endSec)}
          </span>
          {clip.layout && <span className="chip plain">{clip.layout.replace('-', ' ')}</span>}
        </div>
        {clip.youtube?.videoId ? (
          <a className="btn btn-sm" href={`https://youtube.com/shorts/${clip.youtube.videoId}`} target="_blank" rel="noreferrer">
            ▶ View on YouTube
          </a>
        ) : (
          <button className="btn btn-sm" onClick={onOpen} aria-label={`Review reel ${clip.index + 1}`}>
            {clip.status === 'rendered' ? 'Review & publish' : 'Details'}
          </button>
        )}
      </div>
    </article>
  );
}
