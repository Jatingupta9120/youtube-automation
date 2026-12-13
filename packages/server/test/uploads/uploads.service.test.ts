import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { beforeEach, describe, it } from 'node:test';
import { UploadSession } from '@youtube-automation/core';
import type { ClipsService } from '../../src/clips/clips.service.js';
import { UploadsService } from '../../src/uploads/uploads.service.js';
import { skipWithoutMongo, useTestDatabase } from '../helpers/mongo.js';

const MB = 1024 * 1024; // UPLOAD_CHUNK_BYTES in testEnv
const JOB_IDS = ['65a000000000000000000001', '65a000000000000000000002'];

/** Records the jobs it is asked to create; the same idempotency key returns the same job. */
class FakeClips {
  jobs = new Map<string, { _id: string; path: string }>();
  failNext = false;
  async assertCanStartJob() {}
  async findOne(_actor: unknown, id: string) {
    return [...this.jobs.values()].find((j) => j._id === id);
  }
  async createFromUpload(_a: unknown, file: { path: string }, _s: unknown, key: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('no free job slot');
    }
    await new Promise((r) => setTimeout(r, 20));
    if (!this.jobs.has(key)) this.jobs.set(key, { _id: JOB_IDS[this.jobs.size], path: file.path });
    return this.jobs.get(key)!;
  }
}

describe('UploadsService', { skip: skipWithoutMongo }, () => {
  useTestDatabase();

  let clips: FakeClips;
  let uploads: UploadsService;
  const data = Buffer.from(Array.from({ length: 2 * MB + 123 }, (_, i) => (i * 7) % 251));
  const chunk = (i: number) => data.subarray(i * MB, Math.min(data.length, (i + 1) * MB));
  const put = (id: string, i: number, body = chunk(i)) => uploads.putChunk(null, id, i, body.length, Readable.from([body]));

  beforeEach(() => {
    clips = new FakeClips();
    uploads = new UploadsService(clips as unknown as ClipsService);
  });

  it('creating twice with the same Idempotency-Key returns the same upload', async () => {
    const key = `k-${Math.random()}`;
    const [a, b] = await Promise.all([uploads.create(null, 'v.mp4', data.length, key), uploads.create(null, 'v.mp4', data.length, key)]);
    assert.equal(a.id, b.id);
    assert.equal(a.totalChunks, 3);
    assert.equal(await UploadSession.countDocuments({ idempotencyKey: key }), 1);
  });

  it('refuses non-video files', async () => {
    await assert.rejects(uploads.create(null, 'notes.txt', 10), /Only video files/);
  });

  it('assembles chunks sent out of order and repeated, then makes one job', async () => {
    const s = await uploads.create(null, 'v.mp4', data.length);
    await put(s.id, 2);
    await put(s.id, 0);
    await put(s.id, 0);
    await put(s.id, 1);
    assert.deepEqual((await uploads.get(null, s.id)).received, [0, 1, 2]);

    const results = await Promise.allSettled([1, 2, 3].map(() => uploads.complete(null, s.id)));
    const jobs = results.filter((r) => r.status === 'fulfilled').map((r) => String((r as PromiseFulfilledResult<{ _id: unknown }>).value._id));
    assert.equal(clips.jobs.size, 1, 'one job no matter how many completes');
    assert.ok(jobs.every((j) => j === JOB_IDS[0]));
    assert.equal(String((await uploads.complete(null, s.id))?._id), JOB_IDS[0], 'a later complete returns the same job');
    assert.deepEqual(await readFile([...clips.jobs.values()][0].path), data);
  });

  it('rejects wrong-sized and out-of-range chunks', async () => {
    const s = await uploads.create(null, 'v.mp4', data.length);
    await assert.rejects(put(s.id, 0, Buffer.alloc(10)), /exactly/);
    await assert.rejects(put(s.id, 3, Buffer.alloc(10)), /index/);
  });

  it('completing early says what is missing and stays resumable', async () => {
    const s = await uploads.create(null, 'v.mp4', data.length);
    await put(s.id, 0);
    await assert.rejects(uploads.complete(null, s.id), /2 chunk\(s\) missing/);
    assert.equal((await uploads.get(null, s.id)).status, 'open');
  });

  it('a failed job creation leaves the upload open so it can be finished later', async () => {
    const s = await uploads.create(null, 'v.mp4', data.length);
    for (const i of [0, 1, 2]) await put(s.id, i);
    clips.failNext = true;
    await assert.rejects(uploads.complete(null, s.id), /no free job slot/);
    assert.equal((await uploads.get(null, s.id)).status, 'open');
    assert.equal(String((await uploads.complete(null, s.id))?._id), JOB_IDS[0]);
  });

  it('hides other people\'s uploads', async () => {
    const s = await uploads.create(null, 'v.mp4', data.length);
    await assert.rejects(uploads.get({ id: '507f1f77bcf86cd799439011' } as never, s.id), /not found/);
  });
});
