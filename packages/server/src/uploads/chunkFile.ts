import { createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Bytes chunk `index` must hold: full chunks, except a shorter last one. */
export function expectedChunkBytes(index: number, chunkBytes: number, sizeBytes: number): number {
  return Math.min(chunkBytes, sizeBytes - index * chunkBytes);
}

/** Creates (or keeps) a file of exactly `sizeBytes`; unwritten ranges stay sparse. */
export async function reserveFile(path: string, sizeBytes: number): Promise<void> {
  const fh = await open(path, 'a');
  try {
    await fh.truncate(sizeBytes);
  } finally {
    await fh.close();
  }
}

export class ChunkSizeError extends Error {}

/**
 * Streams `body` into `path` at `offset`, never buffering the chunk in memory.
 * Rejects (ChunkSizeError) unless exactly `expectedBytes` arrive; a short or
 * long write is harmless because the same chunk is simply sent again.
 */
export async function writeChunk(body: Readable, path: string, offset: number, expectedBytes: number): Promise<void> {
  let seen = 0;
  const guard = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > expectedBytes) return cb(new ChunkSizeError(`Chunk is larger than ${expectedBytes} bytes`));
      cb(null, chunk);
    },
  });
  await pipeline(body, guard, createWriteStream(path, { flags: 'r+', start: offset }));
  if (seen !== expectedBytes) throw new ChunkSizeError(`Chunk has ${seen} bytes; expected ${expectedBytes}`);
}
