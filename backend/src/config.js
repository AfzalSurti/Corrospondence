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

function mailKey(value) {
  if (!value) return null;
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('MAIL_KEY must be 64 characters of 0-9 and a-f. Make one with: openssl rand -hex 32');
  return Buffer.from(value, 'hex');
}

export const config = {
  isProduction,
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL'),
  sessionSecret,
  storageDir: path.resolve(backendDir, process.env.FILE_STORAGE_DIR || '../storage'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 600) * 1024 * 1024,
  // Size of one upload part. Small parts lose little when a connection drops; the browser sends several at once.
  chunkBytes: Number(process.env.UPLOAD_PART_BYTES || 4 * 1024 * 1024),
  sessionHours: 12,
  // Gmail (docs/PHASE7.md). Without the key the rest of the website works; only email is off.
  mailKey: mailKey(process.env.MAIL_KEY),
  mail: {
    imapHost: process.env.MAIL_IMAP_HOST || 'imap.gmail.com',
    imapPort: Number(process.env.MAIL_IMAP_PORT || 993),
    smtpHost: process.env.MAIL_SMTP_HOST || 'smtp.gmail.com',
    smtpPort: Number(process.env.MAIL_SMTP_PORT || 465),
    secure: isProduction || process.env.MAIL_PLAIN !== '1', // only the tests talk without encryption
  },
};
