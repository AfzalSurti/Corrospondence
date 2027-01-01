// Agreement files and other documents: upload in parts, view, delete; and job status.
//
// Other documents (agreement type "other") carry a name and a description, and may also be Word, Excel or pictures.
//
// Large PDFs (your agreements are up to 177 MB) are sent in small parts, several at the same time:
//   1. POST   /uploads                     -> starts an upload, or finds the unfinished one of the same file
//   2. PUT    /uploads/:uploadId?offset=N  -> sends one part (repeat; any order)
//   3. POST   /uploads/:uploadId/complete  -> checks the file, stores it, queues a reading job
// If the connection drops or the browser is closed, only the missing parts are sent again.
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { KINDS, kindByContent, kindByName, sendStoredFile } from '../lib/files.js';
import { parseId } from '../middleware/auth.js';

export const documentsRouter = Router({ mergeParams: true });

const tmpDir = () => path.join(config.storageDir, 'tmp');
// Uploads started before the parts became smaller still send 8 MB parts.
const MAX_PART_BYTES = Math.max(config.chunkBytes, 8 * 1024 * 1024) + 1024;
const partPath = (uploadId) => path.join(tmpDir(), `${uploadId}.part`);

function parseUuid(value) {
  if (!/^[0-9a-f-]{36}$/.test(String(value))) throw notFound('Upload not found');
  return value;
}

// Keep only a plain file name: no folders, no control characters.
function cleanFileName(name) {
  const base = path.basename(String(name).replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f]/g, '').slice(0, 255) || 'agreement.pdf';
}

async function getUpload(projectId, uploadId) {
  const { rows } = await query('SELECT * FROM uploads WHERE id = $1 AND project_id = $2', [uploadId, projectId]);
  if (!rows[0]) throw notFound('Upload not found');
  return rows[0];
}

// ---------- 1. Start ----------

const title = z.string().trim().min(1, 'Enter the name of the document').max(200);
const description = z.string().trim().min(1, 'Describe what the document is about').max(2000);

const startSchema = z.object({
  agreement_type: z.enum(['client_ae', 'client_contractor', 'other']),
  title: title.nullable().optional(),
  description: description.nullable().optional(),
  volume_no: z.number().int().min(1).max(99).nullable().optional(),
  file_name: z.string().min(1).max(1000),
  size_bytes: z.number().int().positive(),
  file_key: z.string().max(100).nullable().optional(),
});

const uploadState = (u) => ({
  upload_id: u.id, size_bytes: u.size_bytes, chunk_bytes: u.part_bytes, received_bytes: u.received_bytes, parts: u.parts,
});

// Unfinished uploads are kept for a week so they can be continued, then removed.
async function removeOldUploads() {
  const { rows } = await query("DELETE FROM uploads WHERE created_at < now() - interval '7 days' RETURNING id");
  await Promise.all(rows.map((u) => fsp.rm(partPath(u.id), { force: true })));
}

documentsRouter.post('/uploads', async (req, res) => {
  const body = startSchema.parse(req.body);
  const other = body.agreement_type === 'other';
  if (other) {
    title.parse(body.title ?? '');
    description.parse(body.description ?? '');
    if (!kindByName(body.file_name)) throw badRequest('This type cannot be read. Use PDF, Word (.docx), Excel (.xlsx), JPG or PNG');
  } else if (!/\.pdf$/i.test(body.file_name)) throw badRequest('Only PDF files can be uploaded');
  if (body.size_bytes > config.maxUploadBytes) {
    throw badRequest(`File is larger than ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB`);
  }
  await removeOldUploads();
  const name = cleanFileName(body.file_name);
  if (body.file_key) {
    const { rows } = await query(
      `UPDATE uploads SET title = $7, description = $8 WHERE id = (
         SELECT id FROM uploads WHERE project_id = $1 AND created_by = $2 AND agreement_type = $3
            AND file_name = $4 AND size_bytes = $5 AND file_key = $6 ORDER BY created_at DESC LIMIT 1) RETURNING *`,
      [req.projectId, req.user.id, body.agreement_type, name, body.size_bytes, body.file_key,
        other ? body.title : null, other ? body.description : null],
    );
    if (rows[0]) return res.json(uploadState(rows[0]));
  }
  const id = crypto.randomUUID();
  await fsp.mkdir(tmpDir(), { recursive: true });
  await fsp.writeFile(partPath(id), '');
  const { rows } = await query(
    `INSERT INTO uploads (id, project_id, agreement_type, volume_no, file_name, size_bytes, created_by, part_bytes, file_key,
                          title, description)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [id, req.projectId, body.agreement_type, other ? null : body.volume_no ?? null, name, body.size_bytes, req.user.id,
      config.chunkBytes, body.file_key ?? null, other ? body.title : null, other ? body.description : null],
  );
  res.status(201).json(uploadState(rows[0]));
});

// Which parts have arrived (to continue after a dropped connection).
documentsRouter.get('/uploads/:uploadId', async (req, res) => {
  res.json(uploadState(await getUpload(req.projectId, parseUuid(req.params.uploadId))));
});

// ---------- 2. One part ----------

documentsRouter.put(
  '/uploads/:uploadId',
  express.raw({ type: 'application/octet-stream', limit: MAX_PART_BYTES }),
  async (req, res) => {
    const uploadId = parseUuid(req.params.uploadId);
    const offset = Number(req.query.offset);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Empty part');
    const upload = await getUpload(req.projectId, uploadId);
    const partNo = offset / upload.part_bytes;
    if (!Number.isInteger(partNo) || offset < 0 || offset >= upload.size_bytes) {
      throw new HttpError(409, `Parts start at multiples of ${upload.part_bytes} bytes`);
    }
    const expected = Math.min(upload.part_bytes, upload.size_bytes - offset);
    if (req.body.length !== expected) throw badRequest(`This part must be ${expected} bytes`);

    // Write at the exact position, so parts can arrive in any order and a repeated part changes nothing.
    let handle;
    try {
      handle = await fsp.open(partPath(uploadId), 'r+');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await discardUpload(uploadId);
      throw notFound('Upload not found');
    }
    try {
      await handle.write(req.body, 0, req.body.length, offset);
    } finally {
      await handle.close();
    }
    // Counted only after it is on disk, and only once.
    await query(
      `UPDATE uploads SET parts = array_append(parts, $2::integer), received_bytes = received_bytes + $3
       WHERE id = $1 AND NOT ($2::integer = ANY (parts))`,
      [uploadId, partNo, expected],
    );
    const received = (await getUpload(req.projectId, uploadId)).received_bytes;
    res.json({ received_bytes: received });
  },
);

// ---------- 3. Complete ----------

const volumeSchema = z.object({ volume_no: z.number().int().min(1).max(99).nullable().optional() });

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(filePath).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

// What the file really is, by its first bytes ("%PDF-" within the first 1024 for a PDF).
async function kindOfFile(filePath, name) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buf, 0, 1024, 0);
    return kindByContent(name, buf.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

documentsRouter.post('/uploads/:uploadId/complete', async (req, res) => {
  const uploadId = parseUuid(req.params.uploadId);
  const volume = volumeSchema.parse(req.body ?? {}).volume_no; // may be typed while the file is being sent
  const upload = await getUpload(req.projectId, uploadId);
  const other = upload.agreement_type === 'other';
  if (volume !== undefined && !other) upload.volume_no = volume;
  if (upload.received_bytes !== upload.size_bytes) {
    throw badRequest(`File is incomplete: ${upload.received_bytes} of ${upload.size_bytes} bytes received`);
  }
  const tmpFile = partPath(uploadId);
  const kind = await kindOfFile(tmpFile, upload.file_name);
  if (other ? !kind : kind !== 'pdf') {
    await discardUpload(uploadId);
    throw badRequest(other ? 'This file is damaged or not of the type its name says' : 'This file is not a PDF');
  }
  const sha256 = await sha256OfFile(tmpFile);

  // Files are kept as storage/files/<project id>/<random id>.<type>, never under the user's file name.
  const relPath = path.posix.join('files', String(req.projectId), `${crypto.randomUUID()}.${kind}`);
  const finalPath = path.join(config.storageDir, relPath);

  const result = await transaction(async (client) => {
    const { rows: agreementRows } = await client.query(
      `INSERT INTO agreements (project_id, type) VALUES ($1, $2)
       ON CONFLICT (project_id, type) DO UPDATE SET type = EXCLUDED.type RETURNING id`,
      [req.projectId, upload.agreement_type],
    );
    const agreementId = agreementRows[0].id;
    const { rows: same } = await client.query(
      'SELECT id, coalesce(title, file_name) AS file_name FROM documents WHERE agreement_id = $1 AND sha256 = $2',
      [agreementId, sha256],
    );
    if (same[0]) throw new HttpError(409, `This exact file is already uploaded as "${same[0].file_name}"`);

    await fsp.mkdir(path.dirname(finalPath), { recursive: true });
    await fsp.rename(tmpFile, finalPath);
    const { rows: docRows } = await client.query(
      `INSERT INTO documents (agreement_id, volume_no, file_name, storage_path, size_bytes, sha256, uploaded_by, title, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, file_name, title, description, volume_no, size_bytes, status, created_at`,
      [agreementId, upload.volume_no, upload.file_name, relPath, upload.size_bytes, sha256, req.user.id,
        upload.title, upload.description],
    );
    const document = docRows[0];
    // Hand the reading work to the Python worker through the job queue.
    const { rows: jobRows } = await client.query(
      `INSERT INTO jobs (type, project_id, payload) VALUES ('read_document', $1, $2) RETURNING id, status`,
      [req.projectId, { document_id: document.id }],
    );
    await client.query('DELETE FROM uploads WHERE id = $1', [uploadId]);
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: 'document_uploaded',
        details: { document_id: document.id, file_name: document.file_name, agreement_type: upload.agreement_type } },
      client,
    );
    return { document, job: jobRows[0] };
  }).catch(async (error) => {
    // Leave nothing half-done on disk. The user starts the upload again.
    await fsp.rm(finalPath, { force: true });
    await discardUpload(uploadId);
    throw error;
  });

  res.status(201).json(result);
});

async function discardUpload(uploadId) {
  await query('DELETE FROM uploads WHERE id = $1', [uploadId]);
  await fsp.rm(partPath(uploadId), { force: true });
}

documentsRouter.delete('/uploads/:uploadId', async (req, res) => {
  const uploadId = parseUuid(req.params.uploadId);
  await getUpload(req.projectId, uploadId);
  await discardUpload(uploadId);
  res.json({ ok: true });
});

// ---------- Stored documents ----------

async function getDocument(projectId, documentId) {
  const { rows } = await query(
    `SELECT d.*, a.type AS agreement_type FROM documents d JOIN agreements a ON a.id = d.agreement_id
     WHERE d.id = $1 AND a.project_id = $2`,
    [documentId, projectId],
  );
  if (!rows[0]) throw notFound('Document not found');
  return rows[0];
}

// Opens the PDF or picture in the browser; Word and Excel files are downloaded. Only reachable after the project permission check.
documentsRouter.get('/documents/:documentId/file', async (req, res) => {
  const doc = await getDocument(req.projectId, parseId(req.params.documentId));
  const contentType = KINDS[path.extname(doc.storage_path).slice(1)] ?? KINDS.pdf;
  sendStoredFile(res, { fileName: doc.file_name, storagePath: doc.storage_path, contentType });
});

// Corrects the volume number of an agreement file, or the name and description of another document.
documentsRouter.patch('/documents/:documentId', async (req, res) => {
  const doc = await getDocument(req.projectId, parseId(req.params.documentId));
  if (doc.agreement_type === 'other') {
    const body = z.object({ title, description }).parse(req.body);
    await query('UPDATE documents SET title = $1, description = $2 WHERE id = $3', [body.title, body.description, doc.id]);
    return res.json({ ok: true });
  }
  const { volume_no: volume } = volumeSchema.parse(req.body);
  if (volume !== undefined) await query('UPDATE documents SET volume_no = $1 WHERE id = $2', [volume, doc.id]);
  res.json({ ok: true });
});

documentsRouter.delete('/documents/:documentId', async (req, res) => {
  const doc = await getDocument(req.projectId, parseId(req.params.documentId));
  await transaction(async (client) => {
    await client.query('DELETE FROM documents WHERE id = $1', [doc.id]);
    // Cancel any reading job for this document that hasn't started.
    await client.query(
      `DELETE FROM jobs WHERE status = 'waiting' AND type = 'read_document' AND (payload->>'document_id')::bigint = $1`,
      [doc.id],
    );
    await logActivity(
      { userId: req.user.id, projectId: req.projectId, action: 'document_deleted',
        details: { document_id: doc.id, file_name: doc.file_name } },
      client,
    );
  });
  await fsp.rm(path.join(config.storageDir, doc.storage_path), { force: true });
  res.json({ ok: true });
});

// ---------- Jobs ----------

documentsRouter.get('/jobs', async (req, res) => {
  const { rows } = await query(
    `SELECT id, type, payload, status, progress, message, error, created_at, updated_at
     FROM jobs WHERE project_id = $1 ORDER BY id DESC LIMIT 50`,
    [req.projectId],
  );
  res.json(rows);
});

documentsRouter.get('/jobs/:jobId', async (req, res) => {
  const { rows } = await query(
    `SELECT id, type, payload, status, progress, message, error, created_at, updated_at
     FROM jobs WHERE id = $1 AND project_id = $2`,
    [parseId(req.params.jobId), req.projectId],
  );
  if (!rows[0]) throw notFound('Job not found');
  res.json(rows[0]);
});
