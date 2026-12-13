import { useEffect, useRef, useState } from 'react';
import {
  CLIP_LIMITS,
  DEFAULT_CLIP_SETTINGS,
  clipsApi,
  formatBytes,
  uploadClipSource,
  type CaptionStyle,
  type ClipJob,
  type ClipJobSettings,
  type UploadHandle,
  type ZoomIntensity,
} from '../api/clips';
import { ProgressBar } from './PipelineStepper';

const ACCEPTED_EXT = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'];

const LANGUAGES: { code: string; label: string }[] = [
  { code: '', label: 'Auto-detect' },
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi' },
  { code: 'es', label: 'Spanish' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ar', label: 'Arabic' },
  { code: 'bn', label: 'Bengali' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'mr', label: 'Marathi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
];

const CAPTION_OPTIONS: { value: CaptionStyle; label: string; preview: JSX.Element }[] = [
  {
    value: 'bold-pop',
    label: 'Bold pop',
    preview: (
      <span className="cap-bold-pop">
        THIS <em>CHANGED</em> IT
      </span>
    ),
  },
  {
    value: 'karaoke-highlight',
    label: 'Karaoke',
    preview: (
      <span className="cap-karaoke">
        this <em>changed</em> it
      </span>
    ),
  },
  {
    value: 'minimal',
    label: 'Minimal',
    preview: <span className="cap-minimal">this changed it</span>,
  },
];

const ZOOM_OPTIONS: { value: ZoomIntensity; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'punchy', label: 'Punchy' },
];

type Mode = 'url' | 'upload';

export function CreateReelPanel({ onCreated }: { onCreated: (job: ClipJob) => void }) {
  const [mode, setMode] = useState<Mode>('url');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [settings, setSettings] = useState<ClipJobSettings>({ ...DEFAULT_CLIP_SETTINGS });
  const [busy, setBusy] = useState(false);
  const [uploadFraction, setUploadFraction] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploadRef = useRef<UploadHandle | null>(null);
  // One Idempotency-Key per submission: a retried or double-submitted request returns the same job.
  const submissionKey = useRef(crypto.randomUUID());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof ClipJobSettings>(key: K, value: ClipJobSettings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  const inRange = (n: number) => n >= CLIP_LIMITS.absoluteMinClipSec && n <= CLIP_LIMITS.absoluteMaxClipSec;
  const lengthError = !inRange(settings.minClipSec) || !inRange(settings.maxClipSec)
    ? `Lengths must be between ${CLIP_LIMITS.absoluteMinClipSec} and ${CLIP_LIMITS.absoluteMaxClipSec} seconds.`
    : settings.minClipSec >= settings.maxClipSec
      ? 'Minimum length must be shorter than maximum.'
      : null;

  function pickFile(f: File | undefined | null) {
    setError(null);
    if (!f) return;
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase();
    if (!ACCEPTED_EXT.includes(ext)) {
      setError(`Unsupported file type "${ext}". Use ${ACCEPTED_EXT.join(', ')}.`);
      return;
    }
    setFile(f);
  }

  // New source or settings → a new submission.
  useEffect(() => {
    submissionKey.current = crypto.randomUUID();
  }, [mode, url, file, settings]);

  function payloadSettings(): Partial<ClipJobSettings> {
    const { language, ...rest } = settings;
    return language ? { ...rest, language } : rest;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || lengthError) return;
    setError(null);
    setBusy(true);
    try {
      let job: ClipJob;
      if (mode === 'url') {
        job = await clipsApi.createFromUrl(url.trim(), payloadSettings(), submissionKey.current);
        setUrl('');
      } else {
        if (!file) throw new Error('Choose a video file first.');
        setUploadFraction(0);
        const handle = uploadClipSource(file, payloadSettings(), setUploadFraction, submissionKey.current);
        uploadRef.current = handle;
        job = await handle.promise;
        setFile(null);
      }
      onCreated(job);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') setError('Upload cancelled.');
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      uploadRef.current = null;
      setUploadFraction(null);
      setBusy(false);
    }
  }

  const canSubmit = !busy && !lengthError && (mode === 'url' ? /^https?:\/\/\S+$/i.test(url.trim()) : !!file);

  return (
    <form className="card create-grid" onSubmit={submit} aria-label="Create reels">
      {/* ---------- source ---------- */}
      <div className="stack">
        <div className="tabs" role="tablist" aria-label="Source type">
          <button type="button" role="tab" className="tab" aria-selected={mode === 'url'} onClick={() => setMode('url')} disabled={busy}>
            🔗 Paste URL
          </button>
          <button type="button" role="tab" className="tab" aria-selected={mode === 'upload'} onClick={() => setMode('upload')} disabled={busy}>
            ⬆ Upload video
          </button>
        </div>

        {mode === 'url' ? (
          <div className="field">
            <label className="field-label" htmlFor="source-url">
              Video link
            </label>
            <input
              id="source-url"
              type="url"
              inputMode="url"
              placeholder="https://www.youtube.com/watch?v=… — or any video page / direct link"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy}
              autoComplete="off"
            />
            <span className="small faint">YouTube, Vimeo, X, Instagram, podcasts and 1000+ sites via yt-dlp. Only use videos you have rights to.</span>
          </div>
        ) : file ? (
          <div className="stack">
            <div className="file-pill">
              <span style={{ fontSize: 22 }} aria-hidden>
                🎬
              </span>
              <div className="truncate" style={{ flex: 1 }}>
                <div className="truncate" style={{ fontWeight: 600 }}>
                  {file.name}
                </div>
                <div className="small muted">{formatBytes(file.size)}</div>
              </div>
              {!busy && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFile(null)}>
                  Change
                </button>
              )}
            </div>
            {uploadFraction !== null && (
              <div className="stack" style={{ gap: 8 }}>
                <ProgressBar percent={uploadFraction * 100} active />
                <div className="row small muted">
                  <span>
                    Uploading… {Math.round(uploadFraction * 100)}% of {formatBytes(file.size)}
                  </span>
                  <span className="spacer" />
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => uploadRef.current?.abort()}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            className={`dropzone ${dragging ? 'dragging' : ''}`}
            role="button"
            tabIndex={0}
            aria-label="Upload a video: drop a file here or press Enter to browse"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), fileInputRef.current?.click())}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
          >
            <div className="dropzone-icon" aria-hidden>
              📥
            </div>
            <div style={{ fontWeight: 650 }}>Drop a video here, or click to browse</div>
            <div className="small faint" style={{ marginTop: 4 }}>
              MP4, MOV, MKV, WEBM, AVI · long-form podcasts, streams, interviews
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={`video/*,${ACCEPTED_EXT.join(',')}`}
              hidden
              onChange={(e) => {
                pickFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        )}

        <div className="field">
          <span className="field-label">Caption style</span>
          <div className="caption-previews" role="radiogroup" aria-label="Caption style">
            {CAPTION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={settings.captionStyle === opt.value}
                className="caption-preview"
                onClick={() => set('captionStyle', opt.value)}
              >
                <div className="stage">{opt.preview}</div>
                <div className="name">{opt.label}</div>
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}

        <div className="row">
          <button type="submit" className="btn btn-primary btn-lg" disabled={!canSubmit}>
            {busy ? (mode === 'upload' ? 'Uploading…' : 'Creating…') : `✨ Make ${settings.clipCount} reels`}
          </button>
          <span className="small faint">Runs in the background — you can leave this page.</span>
        </div>
      </div>

      {/* ---------- settings ---------- */}
      <div className="stack" style={{ gap: 18 }}>
        <div className="field">
          <label className="field-label" htmlFor="clip-count">
            Number of reels <strong>{settings.clipCount}</strong>
          </label>
          <input
            id="clip-count"
            type="range"
            min={CLIP_LIMITS.minClipCount}
            max={CLIP_LIMITS.maxClipCount}
            value={settings.clipCount}
            onChange={(e) => set('clipCount', Number(e.target.value))}
          />
        </div>

        <div className="field">
          <span className="field-label">Reel length (seconds)</span>
          <div className="field-row">
            <label className="field">
              <span className="small faint">Min</span>
              <input
                type="number"
                min={CLIP_LIMITS.absoluteMinClipSec}
                max={CLIP_LIMITS.absoluteMaxClipSec}
                value={settings.minClipSec}
                onChange={(e) => set('minClipSec', Number(e.target.value))}
                onBlur={(e) => set('minClipSec', clampNum(e.target.value, DEFAULT_CLIP_SETTINGS.minClipSec))}
                aria-label="Minimum reel length in seconds"
              />
            </label>
            <label className="field">
              <span className="small faint">Max</span>
              <input
                type="number"
                min={CLIP_LIMITS.absoluteMinClipSec}
                max={CLIP_LIMITS.absoluteMaxClipSec}
                value={settings.maxClipSec}
                onChange={(e) => set('maxClipSec', Number(e.target.value))}
                onBlur={(e) => set('maxClipSec', clampNum(e.target.value, DEFAULT_CLIP_SETTINGS.maxClipSec))}
                aria-label="Maximum reel length in seconds"
              />
            </label>
          </div>
          {lengthError ? (
            <span className="small" style={{ color: 'var(--danger)' }}>
              {lengthError}
            </span>
          ) : (
            <span className="small faint">Shorts allow up to 180s; 20–60s performs best.</span>
          )}
        </div>

        <div className="field">
          <span className="field-label">Zoom & motion</span>
          <div className="segmented" role="radiogroup" aria-label="Zoom intensity">
            {ZOOM_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={settings.zoomIntensity === opt.value}
                className="seg-option"
                onClick={() => set('zoomIntensity', opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="language">
            Spoken language
          </label>
          <select id="language" value={settings.language ?? ''} onChange={(e) => set('language', e.target.value || undefined)}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>

        <label className="toggle">
          <input type="checkbox" checked={settings.showHook} onChange={(e) => set('showHook', e.target.checked)} />
          <span className="toggle-track" aria-hidden />
          <span>
            <span style={{ fontWeight: 600 }}>Hook title card</span>
            <span className="small muted" style={{ display: 'block' }}>
              Big on-screen hook for the first ~2.5s
            </span>
          </span>
        </label>
      </div>
    </form>
  );
}

function clampNum(raw: string, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(CLIP_LIMITS.absoluteMaxClipSec, Math.max(CLIP_LIMITS.absoluteMinClipSec, Math.round(n)));
}
