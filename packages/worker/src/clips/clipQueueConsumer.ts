import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import {
  CLIP_QUEUE_KEY,
  createBlockingRedisClient,
  dequeueClipStage,
  getRedisClient,
  type ClipQueuePayload,
} from '@youtube-automation/core';
import { errorMessage } from './errors.js';

/** Minimal counting semaphore. */
export class Semaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];

  constructor(size: number) {
    this.available = size;
  }

  acquire(): Promise<void> {
    if (this.available > 0) {
      this.available--;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.available++;
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface ClipQueueConsumerDeps {
  handle(payload: ClipQueuePayload): Promise<void>;
}

/**
 * ONE dedicated blocking connection + a concurrency semaphore. The loop
 * acquires a slot BEFORE popping, so the worker never holds more messages
 * than it can process (backpressure: anything it can't run stays in Redis
 * for other worker processes).
 */
export class ClipQueueConsumer {
  private readonly logger = new Logger(ClipQueueConsumer.name);
  private running = false;
  private conn?: Redis;
  private loopDone?: Promise<void>;
  private readonly inflight = new Map<Promise<void>, ClipQueuePayload>();

  constructor(
    private readonly deps: ClipQueueConsumerDeps,
    private readonly concurrency: number,
    private readonly connFactory: () => Redis = createBlockingRedisClient,
  ) {}

  get inflightCount(): number {
    return this.inflight.size;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.conn = this.connFactory();
    this.loopDone = this.loop(this.conn);
    this.logger.log(`Clip consumer started (concurrency ${this.concurrency})`);
  }

  private async loop(conn: Redis): Promise<void> {
    const slots = new Semaphore(this.concurrency);
    while (this.running) {
      await slots.acquire();
      if (!this.running) {
        slots.release();
        break;
      }

      let payload: ClipQueuePayload | null;
      try {
        payload = await dequeueClipStage(conn);
      } catch (err) {
        slots.release();
        if (!this.running) break; // connection closed by stop()
        this.logger.error(`Clip dequeue failed: ${errorMessage(err)} — retrying in 2s`);
        await sleep(2_000);
        continue;
      }
      if (!payload) {
        slots.release();
        continue;
      }
      if (!this.running) {
        // Popped during shutdown: put it back at the pop end so it's next.
        await getRedisClient()
          .rpush(CLIP_QUEUE_KEY, JSON.stringify(payload))
          .catch((e) => this.logger.error(`Failed to return message to queue: ${errorMessage(e)}`));
        slots.release();
        break;
      }

      const task: Promise<void> = this.deps
        .handle(payload)
        .catch((err) => this.logger.error(`Clip task crashed: ${errorMessage(err)}`))
        .finally(() => {
          this.inflight.delete(task);
          slots.release();
        });
      this.inflight.set(task, payload);
    }
  }

  /**
   * Stops popping, then waits up to graceMs for in-flight tasks. Returns the
   * payloads still running at the deadline so the caller can abandon/requeue
   * them. The blocking connection is closed immediately to cut the BRPOP
   * short; a message popped in that instant is recovered by reconciliation.
   */
  async stop(graceMs: number): Promise<ClipQueuePayload[]> {
    if (!this.running) return [];
    this.running = false;
    this.conn?.disconnect();
    // Don't await the loop itself: with every slot busy it is parked on
    // acquire() and only wakes when a task finishes. Once it wakes it sees
    // running=false and exits without popping.
    void this.loopDone;

    if (this.inflight.size === 0) return [];
    this.logger.log(`Waiting up to ${Math.round(graceMs / 1000)}s for ${this.inflight.size} in-flight clip task(s)...`);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      Promise.allSettled([...this.inflight.keys()]).then(() => false),
      new Promise<boolean>((r) => {
        timer = setTimeout(() => r(true), graceMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    return timedOut ? [...this.inflight.values()] : [];
  }
}
