// Talks to Gmail: reads the mailbox over IMAP (read-only) and sends over SMTP.
//
// Logging in to Gmail takes a second or two, so a connection stays open for a minute after it
// was used; the next click then answers at once. One connection per account is shared.
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { HttpError } from './errors.js';
import { MAX_ATTACHMENT_BYTES, kindByName } from './files.js';
import { bodyParts, fileParts, htmlToText, tidyText } from './mailtext.js';

const KEEP_OPEN_MS = 60_000;
const MAX_TEXT_BYTES = 2_000_000;
export const PAGE = 25;

export class MailError extends HttpError {
  constructor(message, { refused = false } = {}) {
    super(424, message);
    this.refused = refused; // Gmail refused the login
  }
}

function friendly(error, email) {
  if (error instanceof HttpError) return error;
  if (error.authenticationFailed || error.code === 'EAUTH') {
    return new MailError(`Gmail did not accept the app password for ${email}. Create a new app password and connect again.`, { refused: true });
  }
  console.error('Gmail:', error.code || '', error.message); // never holds the password
  return new MailError('Gmail did not answer. Try again in a minute.');
}

// ---------- Reading (IMAP) ----------

const connections = new Map(); // account id + sealed password -> { ready, timer }

function openConnection({ email, password }) {
  const client = new ImapFlow({
    host: config.mail.imapHost,
    port: config.mail.imapPort,
    secure: config.mail.secure,
    doSTARTTLS: config.mail.secure ? undefined : false,
    auth: { user: email, pass: password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 90_000,
  });
  client.on('error', () => {}); // a dropped connection also ends the running request; nothing else to do
  return client;
}

// Is this address and app password right? Opens a fresh connection and closes it.
export async function checkLogin(account) {
  const client = openConnection(account);
  try {
    await client.connect();
  } catch (error) {
    throw friendly(error, account.email);
  }
  await client.logout().catch(() => client.close());
}

function forget(key) {
  const entry = connections.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  connections.delete(key);
  entry.ready.then((client) => client.logout().catch(() => client.close()), () => {});
}

export function closeConnections() {
  for (const key of [...connections.keys()]) forget(key);
}

async function withMailbox(account, box, work) {
  const key = `${account.id}:${account.password_enc}`;
  for (let attempt = 1; ; attempt++) {
    let entry = connections.get(key);
    const reused = Boolean(entry);
    if (!entry) {
      const client = openConnection(account);
      entry = { ready: client.connect().then(() => client), busy: 0 };
      connections.set(key, entry);
      const mine = entry;
      client.on('close', () => {
        if (connections.get(key) === mine) {
          clearTimeout(mine.timer);
          connections.delete(key);
        }
      });
    }
    clearTimeout(entry.timer);
    entry.busy += 1;
    let client;
    try {
      client = await entry.ready;
      const lock = await client.getMailboxLock(await mailboxPath(client, entry, box), { readOnly: true });
      try {
        return await work(client);
      } finally {
        lock.release();
      }
    } catch (error) {
      if (!client && connections.get(key) === entry) connections.delete(key);
      // Gmail closes quiet connections now and then: once more with a new one.
      if (reused && attempt === 1 && client && !client.usable) {
        connections.delete(key);
        continue;
      }
      throw friendly(error, account.email);
    } finally {
      entry.busy -= 1;
      if (!entry.busy && connections.get(key) === entry) {
        entry.timer = setTimeout(() => forget(key), KEEP_OPEN_MS);
        entry.timer.unref();
      }
    }
  }
}

// "All Mail" has another name in every language; the server marks it.
async function mailboxPath(client, entry, box) {
  if (box !== 'all') return 'INBOX';
  entry.all ??= (await client.list()).find((m) => m.specialUse === '\\All')?.path ?? 'INBOX';
  return entry.all;
}

const person = (list) => (list?.[0]?.address ? { name: list[0].name || '', address: list[0].address.toLowerCase() } : null);

function summary(m) {
  return {
    uid: m.uid,
    message_id: m.envelope?.messageId || null,
    from: person(m.envelope?.from),
    subject: m.envelope?.subject || '',
    date: new Date(m.internalDate ?? m.envelope?.date ?? 0).toISOString(),
    unread: !m.flags?.has('\\Seen'),
    files: fileParts(m.bodyStructure).filter((f) => !f.inline).map((f) => f.name),
  };
}
const SUMMARY = { uid: true, envelope: true, internalDate: true, flags: true, bodyStructure: true };

// The filters in Gmail's own search language, so they cover the whole mailbox.
// Dates are days in India, both included.
const dayStart = (date, days = 0) => Date.parse(`${date}T00:00:00+05:30`) / 1000 + days * 86_400;
export function gmailSearch({ q = '', from = '', senders, since, until, files, unread }) {
  const name = from.replace(/[(){}"\s]+/g, ' ').trim();
  const terms = [
    name && `from:(${name})`,
    senders && `{${senders.map((a) => `from:${a}`).join(' ')}}`,
    since && `after:${dayStart(since) - 1}`,
    until && `before:${dayStart(until, 1)}`,
    files && 'has:attachment',
    unread && 'is:unread',
  ].filter(Boolean);
  // In brackets, so that an OR in the typed words does not reach the filters.
  return [q && terms.length ? `(${q})` : q, ...terms].filter(Boolean).join(' ');
}

// Which emails of the mailbox have one of these Message-IDs?
async function uidsOf(client, messageIds) {
  const ids = messageIds.map((id) => /^<([^\s<>(){}"]+)>$/.exec(id)?.[1]).filter(Boolean);
  const found = new Set();
  for (let i = 0; i < ids.length; i += 40) {
    const gmraw = `{${ids.slice(i, i + 40).map((id) => `rfc822msgid:${id}`).join(' ')}}`;
    for (const uid of (await client.search({ gmraw }, { uid: true })) || []) found.add(uid);
  }
  return found;
}

// One page of the mailbox, newest first. filters.q uses Gmail's own search (words, from:, has:attachment ...).
// only: { ids, inside } keeps the emails with these Message-IDs (inside) or all others.
export function listMessages(account, { box, offset, filters = {}, only = null }) {
  const search = gmailSearch(filters);
  return withMailbox(account, box, async (client) => {
    let range;
    let total;
    const bySearch = Boolean(search || only);
    if (bySearch) {
      let uids = (await client.search(search ? { gmraw: search } : { all: true }, { uid: true })) || [];
      if (only) {
        const known = await uidsOf(client, only.ids);
        uids = uids.filter((uid) => known.has(uid) === only.inside);
      }
      total = uids.length;
      range = uids.sort((a, b) => b - a).slice(offset, offset + PAGE).join(',');
    } else {
      total = client.mailbox.exists;
      const last = total - offset;
      range = last >= 1 ? `${Math.max(1, last - PAGE + 1)}:${last}` : '';
    }
    const messages = [];
    if (range) for await (const m of client.fetch(range, SUMMARY, { uid: bySearch })) messages.push(summary(m));
    messages.sort((a, b) => b.uid - a.uid);
    return { messages, total, uid_validity: String(client.mailbox.uidValidity) };
  });
}

async function readStream({ content }, maxBytes) {
  if (!content) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  for await (const chunk of content) {
    size += chunk.length;
    chunks.push(chunk);
    if (size > maxBytes) {
      content.destroy();
      break;
    }
  }
  return Buffer.concat(chunks);
}

async function readText(client, uid, parts) {
  const texts = [];
  const get = async ({ part, html }) => {
    const raw = (await readStream(await client.download(uid, part, { uid: true, maxBytes: MAX_TEXT_BYTES }), MAX_TEXT_BYTES)).toString('utf8');
    return html ? htmlToText(raw) : tidyText(raw);
  };
  for (const p of parts) texts.push((await get(p)) || (p.other ? await get(p.other) : ''));
  return texts.filter(Boolean).join('\n\n');
}

// One whole email. wanted(file) says which files to download too.
export function readMessage(account, { box, uid, uidValidity }, wanted = () => false) {
  return withMailbox(account, box, async (client) => {
    // The numbers of a mailbox can start again; an old number could then be another email.
    if (uidValidity && String(client.mailbox.uidValidity) !== uidValidity) throw new HttpError(409, 'The mailbox has changed. Load the list again.');
    const m = await client.fetchOne(String(uid), SUMMARY, { uid: true });
    if (!m) throw new HttpError(404, 'This email is not in the mailbox any more');
    const files = fileParts(m.bodyStructure).map((f) => ({ ...f, readable: Boolean(kindByName(f.name, f.type)), too_big: f.size > MAX_ATTACHMENT_BYTES }));
    const text = await readText(client, String(uid), bodyParts(m.bodyStructure));
    for (const file of files) {
      if (!wanted(file)) continue;
      const data = await readStream(await client.download(String(uid), file.part, { uid: true, maxBytes: MAX_ATTACHMENT_BYTES + 1 }), MAX_ATTACHMENT_BYTES);
      if (data.length > MAX_ATTACHMENT_BYTES) file.too_big = true;
      else file.data = data;
    }
    const addresses = (list) => (list ?? []).map((a) => a.address?.toLowerCase()).filter(Boolean);
    return {
      ...summary(m),
      uid_validity: String(client.mailbox.uidValidity),
      message_id: m.envelope?.messageId || `<${client.mailbox.uidValidity}.${uid}@no-message-id>`,
      reply_to: person(m.envelope?.replyTo)?.address ?? person(m.envelope?.from)?.address ?? null,
      others: [...new Set([...addresses(m.envelope?.to), ...addresses(m.envelope?.cc)])].filter((a) => a !== account.email.toLowerCase()),
      text,
      files,
    };
  });
}

// ---------- Sending (SMTP) ----------

const transport = ({ email, password }) => nodemailer.createTransport({
  host: config.mail.smtpHost,
  port: config.mail.smtpPort,
  secure: config.mail.secure,
  ignoreTLS: !config.mail.secure,
  auth: { user: email, pass: password },
  connectionTimeout: 15_000,
  greetingTimeout: 10_000,
  socketTimeout: 60_000,
});

export async function canSend(account) {
  const smtp = transport(account);
  try {
    await smtp.verify();
    return true;
  } catch (error) {
    console.error('Gmail sending:', error.code || '', error.message);
    return false;
  } finally {
    smtp.close();
  }
}

// Returns { status: 'sent' | 'failed' | 'unknown', error }.
export async function sendMail(account, message) {
  const smtp = transport(account);
  // Gmail can have sent the email as soon as its text was handed over, even if no answer came back.
  let handedOver = false;
  smtp.use('stream', (mail, done) => {
    const create = mail.message.createReadStream.bind(mail.message);
    mail.message.createReadStream = (...args) => create(...args).once('resume', () => { handedOver = true; });
    done();
  });
  try {
    const info = await smtp.sendMail({ ...message, disableFileAccess: true, disableUrlAccess: true });
    return { status: 'sent', error: info.rejected?.length ? `Not accepted for: ${info.rejected.join(', ')}` : null };
  } catch (error) {
    if (error.responseCode && error.code !== 'EAUTH') return { status: 'failed', error: `Gmail refused the email: ${String(error.response).slice(0, 300)}` };
    if (!handedOver) return { status: 'failed', error: friendly(error, account.email).message };
    console.error('Gmail sending, result unknown:', error.code || '', error.message);
    return { status: 'unknown', error: 'The connection to Gmail broke while sending. Look in the Sent folder of Gmail before you send it again.' };
  } finally {
    smtp.close();
  }
}
