import { humanStatus } from '../api/clips';

const TONE: Record<string, string> = {
  // job
  queued: '',
  ingesting: 'info',
  transcribing: 'info',
  selecting: 'info',
  rendering: 'info',
  ready_for_review: 'warn',
  failed: 'danger',
  cancelled: '',
  // clip
  pending: '',
  rendered: 'warn',
  render_failed: 'danger',
  approved: 'accent',
  uploading: 'info',
  uploaded: 'ok',
  upload_failed: 'danger',
  rejected: '',
};

export function StatusChip({ status, label }: { status: string; label?: string }) {
  return <span className={`chip ${TONE[status] ?? ''}`}>{label ?? humanStatus(status)}</span>;
}
