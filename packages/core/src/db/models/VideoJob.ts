import { Schema, model, type InferSchemaType } from 'mongoose';
import { VIDEO_JOB_STATUSES } from '../../types/videoJob.js';

const sourceImageSchema = new Schema(
  {
    url: { type: String, required: true },
    source: { type: String, required: true },
  },
  { _id: false },
);

const videoJobSchema = new Schema(
  {
    topic: { type: String, required: true },
    status: {
      type: String,
      enum: VIDEO_JOB_STATUSES,
      default: 'queued',
      index: true,
    },

    providerConfig: {
      script: { type: String, required: true },
      tts: { type: String, required: true },
      visual: { type: String, required: true },
    },

    script: {
      text: String,
      wordCount: Number,
      estimatedDurationSec: Number,
      provider: String,
      generatedAt: Date,
    },

    audio: {
      cloudinaryUrl: String,
      publicId: String,
      durationSec: Number,
      provider: String,
      generatedAt: Date,
    },

    visuals: {
      cloudinaryUrl: String,
      publicId: String,
      thumbnailUrl: String,
      provider: String,
      sourceImages: { type: [sourceImageSchema], default: [] },
      generatedAt: Date,
    },

    review: {
      readyAt: Date,
      reviewedBy: String,
      reviewedAt: Date,
      decision: { type: String, enum: ['approved', 'rejected'] },
      notes: String,
      title: String,
      description: String,
      tags: { type: [String], default: [] },
      privacyStatus: { type: String, enum: ['private', 'unlisted', 'public'] },
    },

    youtube: {
      videoId: String,
      uploadedAt: Date,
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

videoJobSchema.index({ createdAt: -1 });

export type VideoJobDocument = InferSchemaType<typeof videoJobSchema>;

export const VideoJob = model('VideoJob', videoJobSchema);
