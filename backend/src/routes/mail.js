// Gmail in a project: connect an account, look through the mailbox, bring an email in as a
// received letter, and send an issued letter. Mounted under /projects/:projectId.
//
// The mailbox is only read, never changed. Passwords never leave the server.
import { Router } from 'express';
import express from 'express';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { config } from '../config.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { logActivity } from '../lib/activity.js';
import { KINDS, addAttachment, kindByContent, plainFileName, removeFiles, sendStoredFile, storeFile } from '../lib/files.js';
import { canSend, checkLogin, listMessages, readMessage, sendMail } from '../lib/mail.js';
import { emailsIn, partyOf, subjectFacts } from '../lib/mailtext.js';
import { decrypt, encrypt } from '../lib/secrets.js';
import { parseId } from '../middleware/auth.js';
import { getIncoming, getLetter, letterWordFile } from './letters.js';

export const mailRouter = Router({ mergeParams: true });

// Gmail takes 25 MB per email after encoding, which adds a third.
const MAX_EMAIL_FILES_BYTES = 18 * 1024 * 1024;

const sealedFor = (email) => `mail_accounts:${email}`;

// ---------- The connected account ----------

// Accounts this user may choose again: the ones they connected themselves (an admin: all).
async function choices(user) {
  const { rows } = await query(
    `SELECT m.id, m.email, (SELECT count(*)::int FROM projects p WHERE p.mail_account_id = m.id) AS project_count
     FROM mail_accounts m WHERE $1 OR m.created_by = $2 ORDER BY m.email`,
    [user.role === 'admin', user.id],
  );
  return rows;
}

async function connected(projectId) {
  const { rows } = await query(
    `SELECT m.* FROM projects p JOIN mail_accounts m ON m.id = p.mail_account_id WHERE p.id = $1`, [projectId]);
  return rows[0] ?? null;
}

async function openAccount(projectId) {
  const account = await connected(projectId);
  if (!account) throw badRequest('Connect a Gmail account to this project first');
  return { ...account, password: decrypt(account.password_enc, sealedFor(account.email)) };
}

async function mailState(req, extra = {}) {
  const account = await connected(req.projectId);
  return {
    ready: Boolean(config.mailKey),
    account: account && { id: account.id, email: account.email },
    choices: await choices(req.user),
    ...extra,
  };
}

mailRouter.get('/mail', async (req, res) => res.json(await mailState(req)));

// Every try is a login at Gmail, which blocks an address after too many wrong ones.
const connectLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user ${req.user.id}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed tries. Wait 15 minutes and check the app password.' },
});

const connectSchema = z.union([
  z.object({ account_id: z.number().int().positive() }),
  z.object({
    email: z.string().trim().toLowerCase().max(200).email('Enter the full Gmail address'),
    app_password: z.string().max(100).transform((v) => v.replace(/\s/g, '')),
  }),
]);

mailRouter.put('/mail', connectLimiter, async (req, res) => {
  const body = connectSchema.parse(req.body);
  if (body.account_id) {
    if (!(await choices(req.user)).some((c) => c.id === body.account_id)) throw notFound('Account not found');
    await useAccount(req, body.account_id);
    return res.json(await mailState(req));
  }
  if (!/^[a-z]{16}$/i.test(body.app_password)) {
    throw badRequest('An app password has 16 letters. The normal Gmail password does not work here.');
  }
  const account = { email: body.email, password: body.app_password };
  const sealed = encrypt(account.password, sealedFor(account.email)); // first, so a missing key is noticed before the login
  const [, sending] = await Promise.all([checkLogin(account), canSend(account)]);
  // Whoever has the right app password may use the address; the newest password is kept.
  const { rows } = await query(
    `INSERT INTO mail_accounts (email, password_enc, created_by) VALUES ($1, $2, $3)
     ON CONFLICT (lower(email)) DO UPDATE SET password_enc = EXCLUDED.password_enc, updated_at = now(),
       created_by = coalesce(mail_accounts.created_by, EXCLUDED.created_by) RETURNING id`,
    [account.email, sealed, req.user.id],
  );
  await useAccount(req, rows[0].id);
  res.json(await mailState(req, { can_send: sending }));
});

// Puts an account (or none) on the project. A password no project uses any more is deleted.
async function useAccount(req, accountId) {
  await transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT p.mail_account_id AS id, m.email FROM projects p LEFT JOIN mail_accounts m ON m.id = p.mail_account_id
       WHERE p.id = $1 FOR UPDATE OF p`, [req.projectId]);
    const old = rows[0];
    if (old.id === accountId) return;
    await client.query('UPDATE projects SET mail_account_id = $1 WHERE id = $2', [accountId, req.projectId]);
    if (old.id) {
      await client.query(
        'DELETE FROM mail_accounts m WHERE m.id = $1 AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.mail_account_id = m.id)', [old.id]);
    }
    const { rows: now } = await client.query('SELECT email FROM mail_accounts WHERE id = $1', [accountId]);
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: accountId ? 'mail_connected' : 'mail_disconnected',
      details: { email: now[0]?.email ?? old.email } }, client);
  });
}

mailRouter.delete('/mail', async (req, res) => {
  if (await connected(req.projectId)) await useAccount(req, null);
  res.json(await mailState(req));
});

// ---------- The mailbox ----------

const box = z.enum(['inbox', 'all']).default('inbox');

mailRouter.get('/mail/messages', async (req, res) => {
  const q = z.object({
    box, q: z.string().trim().max(200).default(''), offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  }).parse(req.query);
  const account = await openAccount(req.projectId);
  const result = await listMessages(account, { ...q, q: q.q.replace(/[\r\n]/g, ' ') });
  // Which of them are already letters of this project?
  const { rows } = await query('SELECT id, mail_message_id FROM incoming WHERE project_id = $1 AND mail_message_id = ANY ($2)',
    [req.projectId, result.messages.map((m) => m.message_id).filter(Boolean)]);
  const known = new Map(rows.map((r) => [r.mail_message_id, r.id]));
  res.json({ ...result, email: account.email, messages: result.messages.map(({ message_id: id, ...m }) => ({ ...m, incoming_id: known.get(id) ?? null })) });
});

const messageQuery = z.object({ box, uid_validity: z.string().regex(/^\d{1,20}$/).optional() });
const parseUid = (value) => {
  const uid = parseId(value);
  if (uid < 1 || uid > 4294967295) throw notFound();
  return uid;
};

mailRouter.get('/mail/messages/:uid', async (req, res) => {
  const { box: from, uid_validity: uidValidity } = messageQuery.parse(req.query);
  const message = await readMessage(await openAccount(req.projectId), { box: from, uid: parseUid(req.params.uid), uidValidity });
  const [{ rows }, { rows: parties }] = await Promise.all([
    query('SELECT id FROM incoming WHERE project_id = $1 AND mail_message_id = $2', [req.projectId, message.message_id]),
    query('SELECT type, email FROM parties WHERE project_id = $1', [req.projectId]),
  ]);
  const { message_id: _, ...shown } = message;
  res.json({ ...shown, incoming_id: rows[0]?.id ?? null, from_party: partyOf(message.from?.address, parties) });
});

const dayInIndia = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// Brings one email in: fills the letter form from it, stores the chosen files and starts reading them.
mailRouter.post('/mail/messages/:uid/import', async (req, res) => {
  const body = messageQuery.extend({
    parts: z.array(z.string().regex(/^[\d.]{1,40}$/)).max(50),
    from_party: z.enum(['authority', 'contractor', 'other']).nullish(), // chosen by the user; else found from the address
  }).parse(req.body);
  const account = await openAccount(req.projectId);
  const chosen = new Set(body.parts);
  const mail = await readMessage(account, { box: body.box, uid: parseUid(req.params.uid), uidValidity: body.uid_validity },
    (f) => chosen.has(f.part) && f.readable && !f.too_big);

  const [{ rows: parties }, { rows: ours }] = await Promise.all([
    query('SELECT type, email FROM parties WHERE project_id = $1', [req.projectId]),
    query('SELECT letter_no FROM letters WHERE project_id = $1 AND letter_no IS NOT NULL', [req.projectId]),
  ]);
  const facts = subjectFacts(mail.subject);
  if (ours.some((l) => l.letter_no.toLowerCase() === facts.reference_no?.toLowerCase())) Object.assign(facts, { reference_no: null, letter_date: null });
  const party = body.from_party ?? partyOf(mail.from?.address, parties);
  const day = dayInIndia(mail.date);
  const files = [];
  const skipped = [];
  for (const f of mail.files.filter((x) => chosen.has(x.part))) {
    const kind = f.data && kindByContent(f.name, f.data);
    if (kind) files.push({ fileName: plainFileName(f.name, `attachment.${kind}`), kind, data: f.data });
    else skipped.push(plainFileName(f.name));
  }

  const stored = [];
  const id = await (async () => {
    for (const f of files) {
      f.relPath = await storeFile(req.projectId, 'attachments', f.kind, f.data);
      stored.push(f.relPath);
    }
    return transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO incoming (project_id, from_party, sender_name, subject, body, reference_no, letter_date, received_date,
                               agreement_type, created_by, mail_message_id, mail_from, mail_cc)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (project_id, mail_message_id) WHERE mail_message_id IS NOT NULL DO NOTHING RETURNING id`,
        [req.projectId, party, mail.from && (mail.from.name || mail.from.address).slice(0, 300), mail.subject.slice(0, 1000) || null,
          mail.text.slice(0, 100000) || null, facts.reference_no ?? null,
          // An email without files is the letter itself, so its own day is the letter date.
          facts.letter_date ?? (mail.files.some((f) => !f.inline) ? null : day), day,
          party && { authority: 'client_ae', contractor: 'client_contractor' }[party], req.user.id,
          mail.message_id, mail.reply_to, mail.others],
      );
      if (!rows[0]) return null;
      for (const f of files) {
        await addAttachment(client, { projectId: req.projectId, incomingId: rows[0].id, fileName: f.fileName, relPath: f.relPath, kind: f.kind, size: f.data.length });
      }
      await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'mail_imported',
        details: { incoming_id: rows[0].id, subject: mail.subject.slice(0, 300), files: files.length } }, client);
      return rows[0].id;
    });
  })().catch(async (error) => {
    await removeFiles(stored);
    throw error;
  });
  if (id) return res.status(201).json({ id, skipped });
  // Somebody brought the same email in before: open that letter.
  await removeFiles(stored);
  const { rows } = await query('SELECT id FROM incoming WHERE project_id = $1 AND mail_message_id = $2', [req.projectId, mail.message_id]);
  if (!rows[0]) throw new HttpError(409, 'Try again');
  res.json({ id: rows[0].id, already: true, skipped: [] });
});

// ---------- Signed copies of an issued letter ----------

async function getLetterFile(projectId, fileId) {
  const { rows } = await query(
    'SELECT f.* FROM letter_files f JOIN letters l ON l.id = f.letter_id WHERE f.id = $1 AND l.project_id = $2', [fileId, projectId]);
  if (!rows[0]) throw notFound('File not found');
  return rows[0];
}

mailRouter.post('/letters/:letterId/files', express.raw({ type: 'application/pdf', limit: MAX_EMAIL_FILES_BYTES }), async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status !== 'issued') throw badRequest('Issue the letter first');
  if (!Buffer.isBuffer(req.body) || kindByContent('', req.body) !== 'pdf') throw badRequest('This file is not a PDF');
  let name = 'signed-letter.pdf';
  try {
    name = plainFileName(decodeURIComponent(String(req.get('X-File-Name') || name)), name);
  } catch { /* keep the standard name */ }
  const relPath = await storeFile(req.projectId, 'letters', 'pdf', req.body);
  try {
    const { rows } = await query(
      `INSERT INTO letter_files (letter_id, file_name, storage_path, size_bytes, created_by) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, file_name, size_bytes, created_at`, [letter.id, name, relPath, req.body.length, req.user.id]);
    await logActivity({ userId: req.user.id, projectId: req.projectId, action: 'letter_file_added', details: { letter_id: letter.id, file_name: name } });
    res.status(201).json(rows[0]);
  } catch (error) {
    await removeFiles([relPath]);
    throw error;
  }
});

mailRouter.get('/letter-files/:fileId/file', async (req, res) => {
  const f = await getLetterFile(req.projectId, parseId(req.params.fileId));
  sendStoredFile(res, { fileName: f.file_name, storagePath: f.storage_path, contentType: KINDS.pdf });
});

mailRouter.delete('/letter-files/:fileId', async (req, res) => {
  const f = await getLetterFile(req.projectId, parseId(req.params.fileId));
  await query('DELETE FROM letter_files WHERE id = $1', [f.id]);
  await removeFiles([f.storage_path]);
  res.json({ ok: true });
});

// ---------- Sending an issued letter ----------

const shownDate = (d) => (d ? String(d).split('-').reverse().join('.') : '');

// What the "Send by email" window shows: the account, a filled-in email, signed copies, earlier emails.
mailRouter.get('/letters/:letterId/email', async (req, res) => {
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  // A send that was cut off (e.g. the server restarted) has an unknown result.
  await query(
    `UPDATE letter_emails SET status = 'unknown', finished_at = now(), error = 'Sending was interrupted. Look in the Sent folder of Gmail before you send it again.'
     WHERE letter_id = $1 AND status = 'sending' AND created_at < now() - interval '5 minutes'`, [letter.id]);
  const [account, incoming, { rows: parties }, { rows: files }, { rows: emails }] = await Promise.all([
    connected(req.projectId),
    letter.incoming_id ? getIncoming(req.projectId, letter.incoming_id) : null,
    query('SELECT type, name, email FROM parties WHERE project_id = $1', [req.projectId]),
    query('SELECT id, file_name, size_bytes, created_at FROM letter_files WHERE letter_id = $1 ORDER BY id', [letter.id]),
    query(
      `SELECT e.id, e.from_email, e.to_emails, e.cc_emails, e.subject, e.file_names, e.status, e.error, e.created_at, e.finished_at, u.name AS sent_by_name
       FROM letter_emails e LEFT JOIN users u ON u.id = e.sent_by WHERE e.letter_id = $1 ORDER BY e.id DESC`, [letter.id]),
  ]);
  const to = incoming?.mail_from ? [incoming.mail_from] : emailsIn(parties.find((p) => p.type === letter.to_party)?.email);
  const firm = parties.find((p) => p.type === 'ae_firm')?.name;
  const suggested = {
    to,
    cc_choices: (incoming?.mail_cc ?? []).filter((a) => !to.includes(a)),
    subject: incoming?.mail_message_id && incoming.subject
      ? incoming.subject.replace(/^(\s*re\s*:\s*)*/i, 'Re: ')
      : `Letter No. ${letter.letter_no ?? ''}: ${letter.subject ?? ''}`,
    body: [
      'Dear Sir,',
      `Please find attached our Letter No. ${letter.letter_no ?? ''} dated ${shownDate(letter.letter_date)}${letter.subject ? ` regarding "${letter.subject}"` : ''}.`,
      ['Yours faithfully,', letter.signatory_name, letter.signatory_designation, firm && `For ${firm}`].filter(Boolean).join('\n'),
    ].join('\n\n'),
  };
  res.json({ account: account && { id: account.id, email: account.email }, suggested, files, emails });
});

const address = z.string().trim().toLowerCase().max(200).email('Check this email address');
const sendSchema = z.object({
  request_id: z.uuid(),
  to: z.array(address).min(1, 'Enter who gets the letter').max(20),
  cc: z.array(address).max(20).default([]),
  subject: z.string().trim().min(1, 'Enter a subject').max(500).transform((v) => v.replace(/[\r\n]+/g, ' ')),
  body: z.string().trim().min(1, 'Write a short text').max(20000),
  attach_word: z.boolean(),
  file_ids: z.array(z.number().int().positive()).max(10).default([]),
});

mailRouter.post('/letters/:letterId/email', async (req, res) => {
  const body = sendSchema.parse(req.body);
  const letter = await getLetter(req.projectId, parseId(req.params.letterId));
  if (letter.status !== 'issued') throw badRequest('Only an issued letter can be sent');
  if (!body.attach_word && !body.file_ids.length) throw badRequest('Attach the letter: the signed PDF or the Word file');
  const account = await openAccount(req.projectId);

  const { rows: files } = await query('SELECT * FROM letter_files WHERE letter_id = $1 AND id = ANY ($2) ORDER BY id', [letter.id, body.file_ids]);
  if (files.length !== new Set(body.file_ids).size) throw notFound('File not found');
  const attachments = await Promise.all(files.map(async (f) => ({
    filename: f.file_name, contentType: KINDS.pdf, content: await fsp.readFile(path.join(config.storageDir, f.storage_path)),
  })));
  if (body.attach_word) {
    const word = await letterWordFile(req.projectId, letter.id);
    attachments.push({ filename: word.fileName, contentType: KINDS.docx, content: word.buffer });
  }
  if (attachments.reduce((sum, a) => sum + a.content.length, 0) > MAX_EMAIL_FILES_BYTES) throw badRequest('The files are too big for one email (18 MB)');

  const incoming = letter.incoming_id ? await getIncoming(req.projectId, letter.incoming_id) : null;
  const { rows: firm } = await query(`SELECT name FROM parties WHERE project_id = $1 AND type = 'ae_firm'`, [req.projectId]);
  const to = [...new Set(body.to)];
  const cc = [...new Set(body.cc)].filter((a) => !to.includes(a));
  const messageId = `<${crypto.randomUUID()}@${account.email.split('@')[1]}>`;

  // Written down before sending: a double click or a second person can not send at the same moment.
  const emailId = await transaction(async (client) => {
    await client.query('SELECT id FROM letters WHERE id = $1 FOR UPDATE', [letter.id]);
    const { rows: busy } = await client.query(
      `SELECT request_id, status FROM letter_emails WHERE letter_id = $1
         AND (request_id = $2 OR (status = 'sending' AND created_at > now() - interval '5 minutes'))`, [letter.id, body.request_id]);
    if (busy.length) throw new HttpError(409, busy.some((b) => b.status === 'sending') ? 'This letter is being sent right now' : 'This email was already handled. Open the letter again to see the result.');
    const { rows } = await client.query(
      `INSERT INTO letter_emails (letter_id, request_id, from_email, to_emails, cc_emails, subject, body, file_names, message_id, sent_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [letter.id, body.request_id, account.email, to, cc, body.subject, body.body, attachments.map((a) => a.filename), messageId, req.user.id]);
    return rows[0].id;
  });

  const original = incoming?.mail_message_id && !incoming.mail_message_id.endsWith('@no-message-id>') ? incoming.mail_message_id : undefined;
  const result = await sendMail(account, {
    from: { name: firm[0]?.name?.replace(/[\r\n]+/g, ' ') || '', address: account.email },
    to, cc, subject: body.subject, text: body.body, attachments, messageId,
    inReplyTo: original, references: original,
  });
  await query('UPDATE letter_emails SET status = $1, error = $2, finished_at = now() WHERE id = $3', [result.status, result.error, emailId]);
  await logActivity({ userId: req.user.id, projectId: req.projectId, action: result.status === 'sent' ? 'letter_sent' : 'letter_not_sent',
    details: { letter_id: letter.id, letter_no: letter.letter_no, to, cc, status: result.status } });
  if (result.status !== 'sent') throw new HttpError(424, result.error);
  res.json({ status: 'sent', note: result.error });
});
