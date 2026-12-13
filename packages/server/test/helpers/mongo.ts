import { connect as netConnect } from 'node:net';
import { after, before } from 'node:test';
import { ProcessedEvent, UploadSession, User, connectMongo, disconnectMongo } from '@youtube-automation/core';
import { TEST_DB_URI } from './testEnv.js';

/** True when the test MongoDB answers (start it with `npm run db:up`). */
export const mongoAvailable: boolean = await new Promise((resolve) => {
  const { hostname, port } = new URL(TEST_DB_URI);
  const socket = netConnect({ host: hostname, port: Number(port || 27017) });
  const done = (ok: boolean) => {
    socket.destroy();
    resolve(ok);
  };
  socket.setTimeout(1000, () => done(false));
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

export const skipWithoutMongo = mongoAvailable ? false : 'MongoDB not running (npm run db:up)';

/** Connect once per file to a fresh database, and drop it afterwards. */
export function useTestDatabase(): void {
  before(async () => {
    if (!mongoAvailable) return;
    const m = await connectMongo();
    await m.connection.dropDatabase();
    await Promise.all([User.syncIndexes(), ProcessedEvent.syncIndexes(), UploadSession.syncIndexes()]);
  });
  after(async () => {
    if (!mongoAvailable) return;
    const m = await connectMongo();
    await m.connection.dropDatabase();
    await disconnectMongo();
  });
}
