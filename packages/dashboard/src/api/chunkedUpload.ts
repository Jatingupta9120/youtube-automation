// Resumable chunked upload (see packages/server/src/uploads). Each request
// stays under Cloudflare's 100 MB limit; an interrupted upload of the same
// file resumes from the chunks the server already has.

interface UploadSession {
  id: string;
  status: 'open' | 'completing' | 'completed';
  sizeBytes: number;
  chunkBytes: number;
  totalChunks: number;
  received: number[];
  jobId?: string;
}

export interface ChunkedUploadOptions<T> {
  file: File;
  /** Body for the final "complete" call (e.g. reel settings). */
  completeBody: unknown;
  /** Same key on a retry → the server returns the same session. */
  idempotencyKey?: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
  /** Parses the "complete" response. */
  parse?: (json: unknown) => T;
}

const PARALLEL_CHUNKS = 3;
const MAX_ATTEMPTS = 6;
const RESUME_PREFIX = 'chunked-upload:';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Upload cancelled', 'AbortError'));
    }, { once: true });
  });

/** Retries network errors, 409 and 5xx with backoff; other 4xx fail at once. */
async function withRetry<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const retryable = !(err instanceof HttpError) || err.status === 409 || err.status >= 500;
      if (signal.aborted || !retryable || attempt >= MAX_ATTEMPTS) throw err;
      await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)), signal);
    }
  }
}

async function call<T>(method: string, url: string, signal: AbortSignal, body?: unknown, headers?: Record<string, string>): Promise<T> {
  const res = await fetch(url, {
    method,
    signal,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json as { message?: unknown }).message;
    throw new HttpError(res.status, Array.isArray(msg) ? msg.join('; ') : typeof msg === 'string' ? msg : `Request failed (${res.status})`);
  }
  return json as T;
}

/** PUT one chunk via XHR so progress moves within the chunk too. */
function putChunk(url: string, blob: Blob, signal: AbortSignal, onBytes: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => onBytes(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `Chunk upload failed (${xhr.status})`;
      try {
        const m = JSON.parse(xhr.responseText).message;
        if (typeof m === 'string') message = m;
      } catch {
        /* keep default */
      }
      reject(new HttpError(xhr.status, message));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(blob);
  });
}

const resumeKeyFor = (file: File) => `${RESUME_PREFIX}${file.name}:${file.size}:${file.lastModified}`;

async function openSession(file: File, idempotencyKey: string | undefined, signal: AbortSignal): Promise<UploadSession> {
  const saved = localStorage.getItem(resumeKeyFor(file));
  if (saved) {
    try {
      return await call<UploadSession>('GET', `/api/uploads/${saved}`, signal);
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 404) throw err;
      localStorage.removeItem(resumeKeyFor(file)); // expired: start over
    }
  }
  const session = await withRetry(
    () =>
      call<UploadSession>('POST', '/api/uploads', signal, { filename: file.name, sizeBytes: file.size },
        idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined),
    signal,
  );
  localStorage.setItem(resumeKeyFor(file), session.id);
  return session;
}

export async function chunkedUpload<T>(opts: ChunkedUploadOptions<T>): Promise<T> {
  const { file, signal, onProgress } = opts;
  const session = await openSession(file, opts.idempotencyKey, signal);
  const done = new Set(session.received);
  const sizeOf = (i: number) => Math.min(session.chunkBytes, file.size - i * session.chunkBytes);

  if (session.status === 'open') {
    const inFlight = new Map<number, number>();
    let doneBytes = [...done].reduce((sum, i) => sum + sizeOf(i), 0);
    const report = () => onProgress(Math.min(0.99, (doneBytes + [...inFlight.values()].reduce((a, b) => a + b, 0)) / file.size));
    report();

    const queue = Array.from({ length: session.totalChunks }, (_, i) => i).filter((i) => !done.has(i));
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const index = i;
        const start = index * session.chunkBytes;
        await withRetry(async () => {
          inFlight.set(index, 0);
          try {
            await putChunk(`/api/uploads/${session.id}/chunks/${index}`, file.slice(start, start + sizeOf(index)), signal, (loaded) => {
              inFlight.set(index, loaded);
              report();
            });
          } finally {
            inFlight.delete(index);
          }
        }, signal);
        doneBytes += sizeOf(index);
        report();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_CHUNKS }, worker));
  }

  const job = await withRetry(() => call<unknown>('POST', `/api/uploads/${session.id}/complete`, signal, opts.completeBody), signal);
  localStorage.removeItem(resumeKeyFor(file));
  onProgress(1);
  return opts.parse ? opts.parse(job) : (job as T);
}
