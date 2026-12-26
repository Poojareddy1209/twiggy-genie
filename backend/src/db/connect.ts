import mongoose from 'mongoose';
import { logger } from '../config/logger.js';

export function safeErrorDetails(error: unknown): { name: string; message: string } {
  const name = error instanceof Error ? error.name : 'UnknownError';
  const message = error instanceof Error ? error.message : String(error);
  return {
    name,
    message: message
      .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]')
      .replace(/:\/\/([^:/\s]+):([^@\s]+)@/g, '://[redacted]@')
  };
}

export async function connectDatabase(uri: string): Promise<void> {
  if (!uri?.trim()) throw new Error('MONGODB_URI is required before connecting to MongoDB.');
  try {
    await mongoose.connect(uri, { dbName: 'twiggy_genie', serverSelectionTimeoutMS: 5_000 });
    logger.info({ database: 'twiggy_genie' }, 'MongoDB connected');
  } catch (error) {
    logger.error({ error: safeErrorDetails(error) }, 'MongoDB connection failed');
    throw error;
  }
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
