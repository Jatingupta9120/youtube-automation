import { JOB_STEPS, activeStepIndex, type ClipJob } from '../api/clips';

export function PipelineStepper({ job }: { job: Pick<ClipJob, 'status' | 'error'> }) {
  const active = activeStepIndex(job);
  const failed = job.status === 'failed';
  const reviewReached = job.status === 'ready_for_review';

  return (
    <ol className="stepper" aria-label="Pipeline progress" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {JOB_STEPS.map((step, i) => {
        const done = i < active || (reviewReached && i === active);
        const state = failed && i === active ? 'failed' : done ? 'done' : i === active ? 'active' : '';
        return (
          <li key={step.key} style={{ display: 'contents' }}>
            {i > 0 && <span className={`step-line ${i <= active ? 'done' : ''}`} aria-hidden />}
            <span className={`step ${state}`} aria-current={i === active ? 'step' : undefined}>
              <span className="step-dot" aria-hidden>
                {state === 'done' ? '✓' : state === 'failed' ? '!' : ''}
              </span>
              <span className="step-label">{step.label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function ProgressBar({ percent, active }: { percent?: number; active: boolean }) {
  const known = typeof percent === 'number' && Number.isFinite(percent);
  const width = known ? Math.max(2, Math.min(100, percent!)) : 0;
  return (
    <div
      className={`progress ${active && !known ? 'indeterminate' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={known ? Math.round(width) : undefined}
    >
      <div style={{ width: `${width}%` }} />
    </div>
  );
}
