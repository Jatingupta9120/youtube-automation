import { Schema, model, type InferSchemaType } from 'mongoose';
import {
  CAPTION_STYLES,
  CLIP_JOB_STATUSES,
  CLIP_STATUSES,
  REEL_LAYOUTS,
  SOURCE_MEDIA,
  ZOOM_INTENSITIES,
} from '../../types/clipJob.js';

const storedAssetSchema = new Schema(
  {
    url: { type: String, required: true },
    storageKey: { type: String, required: true },
    localPath: String,
    sizeBytes: Number,
  },
  { _id: false },
);

const clipSchema = new Schema(
  {
    index: { type: Number, required: true },
    status: { type: String, enum: CLIP_STATUSES, default: 'pending' },
    startSec: { type: Number, required: true },
    endSec: { type: Number, required: true },
    title: { type: String, default: '' },
    hook: { type: String, default: '' },
    reason: { type: String, default: '' },
    score: { type: Number, default: 0 },
    hashtags: { type: [String], default: [] },
    emphasisTimes: { type: [Number], default: [] },
    durationSec: Number,
    layout: { type: String, enum: REEL_LAYOUTS },
    video: storedAssetSchema,
    thumbnail: storedAssetSchema,
    review: {
      title: String,
      description: String,
      tags: { type: [String], default: undefined },
      privacyStatus: { type: String, enum: ['private', 'unlisted', 'public'] },
      reviewedBy: String,
      reviewedAt: Date,
      notes: String,
    },
    youtube: { videoId: String, uploadedAt: Date },
    error: { message: String, at: Date },
    attempts: { type: Number, default: 0 },
  },
  { _id: false },
);

const clipJobSchema = new Schema(
  {
    status: { type: String, enum: CLIP_JOB_STATUSES, default: 'queued', index: true },

    /** Owner (APP_MODE=saas). Absent for local single-user jobs. */
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },

    /** Client-supplied Idempotency-Key from the create request (unique per owner). */
    idempotencyKey: String,

    /** Minutes charged to the owner's quota (set once, after ingest). */
    billing: {
      minutesCharged: Number,
      chargedAt: Date,
    },

    source: {
      kind: { type: String, enum: ['url', 'upload'], required: true },
      url: String,
      originalFilename: String,
      localPath: String,
      media: { type: String, enum: SOURCE_MEDIA },
      title: String,
      durationSec: Number,
      width: Number,
      height: Number,
      fps: Number,
      sizeBytes: Number,
    },

    settings: {
      clipCount: { type: Number, required: true },
      minClipSec: { type: Number, required: true },
      maxClipSec: { type: Number, required: true },
      language: String,
      captionStyle: { type: String, enum: CAPTION_STYLES, required: true },
      zoomIntensity: { type: String, enum: ZOOM_INTENSITIES, required: true },
      showHook: { type: Boolean, default: true },
    },

    /** Snapshot of provider names at creation, so a job finishes on the providers it started with. */
    providerConfig: {
      transcription: { type: String, required: true },
      highlight: { type: String, required: true },
      renderer: { type: String, required: true },
      storage: { type: String, required: true },
    },

    /** Full transcript lives on disk (can be large); Mongo only holds a pointer + summary. */
    transcript: {
      path: String,
      language: String,
      wordCount: Number,
      provider: String,
      generatedAt: Date,
    },

    clips: { type: [clipSchema], default: [] },

    progress: {
      stage: String,
      percent: Number,
      message: String,
      updatedAt: Date,
    },

    error: {
      stage: String,
      message: String,
      attempts: Number,
      lastAttemptAt: Date,
    },

    retryCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 3 },
  },
  { timestamps: true },
);

clipJobSchema.index({ createdAt: -1 });
clipJobSchema.index({ userId: 1, createdAt: -1 });
clipJobSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export type ClipJobDocument = InferSchemaType<typeof clipJobSchema>;

export const ClipJob = model('ClipJob', clipJobSchema);
