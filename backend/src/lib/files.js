// Files attached to letters: which kinds are accepted, and storing them.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const OFFICE = 'application/vnd.openxmlformats-officedocument.';
export const KINDS = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  docx: `${OFFICE}wordprocessingml.document`,
  xlsx: `${OFFICE}spreadsheetml.sheet`,
};
const extension = (name) => path.extname(String(name)).slice(1).toLowerCase().replace('jpeg', 'jpg');

// By name only: can the worker read this file? (Before it is downloaded.)
export function kindByName(name, contentType) {
  const ext = extension(name);
  if (KINDS[ext]) return ext;
  return Object.keys(KINDS).find((k) => KINDS[k] === String(contentType).toLowerCase()) ?? null;
}

// By content: what the file really is, whatever its name says.
export function kindByContent(name, buffer) {
  if (buffer.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) { // zip: Word and Excel files are zips
    const ext = extension(name);
    if (ext === 'docx' || ext === 'xlsx') return ext;
    if (buffer.includes('word/document.xml')) return 'docx';
    if (buffer.includes('xl/workbook.xml')) return 'xlsx';
  }
  return null;
}

// Keep only a plain file name: no folders, no control characters.
export function plainFileName(name, fallback = 'attachment.pdf') {
  const base = path.basename(String(name).replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || fallback;
}

// Stored under a random name inside the project's folder, never under the sender's file name.
export async function storeFile(projectId, folder, kind, buffer) {
  const relPath = path.posix.join('files', String(projectId), folder, `${crypto.randomUUID()}.${kind}`);
  const full = path.join(config.storageDir, relPath);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, buffer);
  return relPath;
}

export const removeFiles = (paths) => Promise.all(paths.map((p) => fsp.rm(path.join(config.storageDir, p), { force: true })));

// Adds the attachment row and the reading job. Used for uploads and for files from Gmail.
export async function addAttachment(client, { projectId, incomingId, fileName, relPath, kind, size, isReference = false }) {
  const { rows } = await client.query(
    `INSERT INTO attachments (incoming_id, file_name, storage_path, size_bytes, content_type, is_reference) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, file_name, is_reference, size_bytes, status, created_at`,
    [incomingId, fileName, relPath, size, KINDS[kind], isReference],
  );
  await client.query(`INSERT INTO jobs (type, project_id, payload) VALUES ('read_attachment', $1, $2)`,
    [projectId, { attachment_id: rows[0].id }]);
  return rows[0];
}

// Shows a stored file in the browser (PDF, picture) or downloads it (Word, Excel).
export function sendStoredFile(res, { fileName, storagePath, contentType }) {
  const inline = contentType === KINDS.pdf || contentType.startsWith('image/');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.sendFile(path.join(config.storageDir, storagePath));
}
