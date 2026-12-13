import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { ChunkSizeError, expectedChunkBytes, reserveFile, writeChunk } from '../../src/uploads/chunkFile.js';

describe('chunk files', () => {
  let dir: string;
  before(async () => (dir = await mkdtemp(join(tmpdir(), 'chunk-test-'))));
  after(async () => rm(dir, { recursive: true, force: true }));

  it('expects full chunks and a shorter last one', () => {
    assert.equal(expectedChunkBytes(0, 10, 25), 10);
    assert.equal(expectedChunkBytes(1, 10, 25), 10);
    assert.equal(expectedChunkBytes(2, 10, 25), 5);
    assert.equal(expectedChunkBytes(0, 10, 10), 10);
  });

  it('reserves the full size, and reserving again changes nothing', async () => {
    const path = join(dir, 'reserve.bin');
    await reserveFile(path, 1000);
    await reserveFile(path, 1000);
    assert.equal((await stat(path)).size, 1000);
  });

  it('writes chunks in any order and repeats, giving the original file', async () => {
    const path = join(dir, 'file.bin');
    const original = Buffer.from(Array.from({ length: 25 }, (_, i) => i));
    await reserveFile(path, 25);
    const send = (i: number) => writeChunk(Readable.from([original.subarray(i * 10, i * 10 + 10)]), path, i * 10, expectedChunkBytes(i, 10, 25));
    await send(2);
    await send(0);
    await send(0); // repeat
    await send(1);
    assert.deepEqual(await readFile(path), original);
  });

  it('rejects a chunk that is too short or too long', async () => {
    const path = join(dir, 'bad.bin');
    await reserveFile(path, 20);
    await assert.rejects(writeChunk(Readable.from([Buffer.alloc(5)]), path, 0, 10), ChunkSizeError);
    await assert.rejects(writeChunk(Readable.from([Buffer.alloc(15)]), path, 0, 10), ChunkSizeError);
    assert.equal((await stat(path)).size, 20, 'a bad chunk never grows the file');
  });
});
