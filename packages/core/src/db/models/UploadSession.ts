import { Schema, model, type InferSchemaType } from 'mongoose';

export const UPLOAD_SESSION_STATUSES = ['open', 'completing', 'completed'] as const;
export type UploadSessionStatus = (typeof UPLOAD_SESSION_STATUSES)[number];

/** How long an unfinished upload is kept after its last chunk before its file is removed. */
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60_000;

/**
 * A resumable, chunked browser upload. Chunks are written straight into
 * `path` at offset index × chunkBytes, so a chunk sent twice lands on the
 * same bytes (idempotent) and nothing needs reassembling at the end.
 */
const uploadSessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    idempotencyKey: String,
    filename: { type: String, required: true },
    path: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    chunkBytes: { type: Number, required: true },
    totalChunks: { type: Number, required: true },
    /** Indexes of chunks fully written to disk. */
    received: { type: [Number], default: [] },
    status: { type: String, enum: UPLOAD_SESSION_STATUSES, default: 'open', required: true },
    /** When `completing` was claimed; a claim older than the lease may be taken over. */
    claimedAt: Date,
    jobId: { type: Schema.Types.ObjectId, ref: 'ClipJob' },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true },
);

uploadSessionSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export type UploadSessionDoc = InferSchemaType<typeof uploadSessionSchema>;
export const UploadSession = model('UploadSession', uploadSessionSchema);
