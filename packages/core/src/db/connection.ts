import mongoose from 'mongoose';
import { loadEnv } from '../config/env.js';

let connected = false;

export async function connectMongo(): Promise<typeof mongoose> {
  if (connected) return mongoose;
  const env = loadEnv();
  await mongoose.connect(env.MONGODB_URI);
  connected = true;
  return mongoose;
}

export async function disconnectMongo(): Promise<void> {
  if (!connected) return;
  await mongoose.disconnect();
  connected = false;
}
