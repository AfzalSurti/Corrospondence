// Reads all settings from environment variables (or the .env file) in one place.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Relative folders are read from the backend folder, whatever folder the API is started from.
const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing setting ${name}. Copy .env.example to .env and fill it in.`);
  return value;
}

const isProduction = process.env.NODE_ENV === 'production';
const sessionSecret = required('SESSION_SECRET');
if (isProduction && sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters in production.');
}

export const config = {
  isProduction,
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL'),
  sessionSecret,
  storageDir: path.resolve(backendDir, process.env.FILE_STORAGE_DIR || '../storage'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 600) * 1024 * 1024,
  chunkBytes: 8 * 1024 * 1024,
  sessionHours: 12,
};
