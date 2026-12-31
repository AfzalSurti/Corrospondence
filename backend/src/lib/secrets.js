// Encrypts the Gmail app passwords kept in the database (AES-256-GCM, key: MAIL_KEY in .env).
import crypto from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from './errors.js';

function key() {
  if (!config.mailKey) throw new HttpError(409, 'Email is not set up on this server: MAIL_KEY is missing in backend/.env');
  return config.mailKey;
}

// "context" (the email address) is sealed in too: a password moved to another row does not open.
export function encrypt(text, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64'))).join('.');
}

export function decrypt(sealed, context) {
  const [version, iv, tag, data] = sealed.split('.');
  try {
    if (version !== 'v1') throw new Error('unknown version');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(409, 'The saved app password cannot be opened any more. Connect the Gmail account again.');
  }
}
