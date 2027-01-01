// Gmail: connecting, the mailbox, bringing emails in, and sending issued letters.
// Uses the stand-in for Gmail in fake-gmail.js; nothing goes to the internet.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { APP_PASSWORD, PDF, sampleMessages, startFakeGmail } from './fake-gmail.js';
import { startTestServer } from './helpers.js';

const EMAIL = 'ae.project@gmail.com';
const SECOND = 'site.office@gmail.com';
let s, gmail, asha, ravi, admin, projectId, otherId, mail;
let smtpAnswer = null;

async function login(email) {
  const agent = request.agent(s.app);
  await agent.post('/api/login').set('X-Requested-With', 'ae-app').send({ email, password: 'password-123' }).expect(200);
  const call = (method) => (url) => agent[method](url).set('X-Requested-With', 'ae-app');
  return { get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), delete: call('delete') };
}

before(async () => {
  gmail = await startFakeGmail({ email: EMAIL, messages: sampleMessages(), others: { [SECOND]: sampleMessages().slice(1, 2) }, smtpFails: () => smtpAnswer });
  Object.assign(process.env, gmail.env, { MAIL_KEY: 'ab'.repeat(32) });
  s = await startTestServer();
  await s.addUser('Asha', 'asha@test.in');
  await s.addUser('Ravi', 'ravi@test.in');
  await s.addUser('Boss', 'boss@test.in', 'admin');
  [asha, ravi, admin] = await Promise.all(['asha@test.in', 'ravi@test.in', 'boss@test.in'].map(login));
  const parties = { contractor: { name: 'Sample Infra', email: 'office@sample-infra.in' }, authority: { email: 'pd@piu-authority.in' }, ae_firm: { name: 'Our Firm' } };
  projectId = (await asha.post('/api/projects').send({ name: 'P1', parties })).body.id;
  otherId = (await asha.post('/api/projects').send({ name: 'P2' })).body.id;
  mail = `/api/projects/${projectId}/mail`;
});
after(async () => {
  const { closeConnections } = await import('../src/lib/mail.js');
  closeConnections();
  await gmail?.stop();
  await s?.stop();
});

test('wrong passwords are refused and nothing is stored', async () => {
  let r = await asha.post(`${mail}/accounts`).send({ email: EMAIL, app_password: 'my own password 1' }).expect(400);
  assert.match(r.body.error, /16 letters/);
  r = await asha.post(`${mail}/accounts`).send({ email: EMAIL, app_password: 'wrong'.repeat(3) + 'x' }).expect(424);
  assert.match(r.body.error, /did not accept the app password/);
  assert.equal((await s.db.query('SELECT 1 FROM mail_accounts')).rowCount, 0);
  await asha.get(`${mail}/messages`).expect(400);
});

test('connecting stores the app password only encrypted and never sends it back', async () => {
  const r = await asha.post(`${mail}/accounts`).send({ email: ' AE.Project@gmail.com ', app_password: 'abcd efgh ijkl mnop' }).expect(200);
  assert.equal(r.body.accounts[0].email, EMAIL);
  assert.equal(r.body.can_send, true);
  const { rows } = await s.db.query('SELECT * FROM mail_accounts');
  assert.ok(!JSON.stringify(rows).includes(APP_PASSWORD));
  assert.ok(!JSON.stringify(r.body).includes(rows[0].password_enc));
  const { decrypt } = await import('../src/lib/secrets.js');
  assert.equal(decrypt(rows[0].password_enc, `mail_accounts:${EMAIL}`), APP_PASSWORD);
  assert.throws(() => decrypt(rows[0].password_enc, 'mail_accounts:other@gmail.com'), /Connect the Gmail account again/);
  const log = await s.db.query(`SELECT details FROM activity_log WHERE action = 'mail_connected'`);
  assert.deepEqual(log.rows[0].details, { email: EMAIL });
});

test('only people of the project reach the mailbox; an account is offered only to who connected it', async () => {
  for (const url of [mail, `${mail}/messages`, `${mail}/messages/15`]) await ravi.get(url).expect(404);
  await ravi.post(`${mail}/messages/15/import`).send({ parts: [] }).expect(404);
  const raviProject = (await ravi.post('/api/projects').send({ name: 'R' })).body.id;
  const account = (await asha.get(mail)).body.accounts[0].id;
  assert.deepEqual((await ravi.get(`/api/projects/${raviProject}/mail`)).body.choices, []);
  await ravi.post(`/api/projects/${raviProject}/mail/accounts`).send({ account_id: account }).expect(404);
  assert.equal((await admin.get(`/api/projects/${raviProject}/mail`)).body.choices.length, 1);
});

test('the list is newest first, shows files, and searches', async () => {
  const r = (await asha.get(`${mail}/messages`).expect(200)).body;
  assert.deepEqual(r.messages.map((m) => m.uid), [15, 12, 11]);
  assert.equal(r.total, 3);
  assert.equal(r.messages[0].from.name, 'Rakesh Vérma');
  assert.match(r.messages[0].subject, /823 dated 26\.12\.2026 – Shifting/);
  assert.deepEqual(r.messages[0].files, ['COS-02 compliance – final.pdf', 'drawings.zip', 'not-really.pdf']);
  assert.deepEqual((await asha.get(`${mail}/messages?q=programme`)).body.messages.map((m) => m.uid), [12]);
  assert.deepEqual((await asha.get(`${mail}/messages?box=all&offset=2`)).body.messages.map((m) => m.uid), [11]);
  assert.ok(!gmail.log.commands.some((c) => /^SELECT/i.test(c)), 'the mailbox is opened read-only');
});

test('one connection is reused, and a dropped one is replaced', async () => {
  const before = gmail.log.logins;
  await asha.get(`${mail}/messages`).expect(200);
  assert.equal(gmail.log.logins, before);
  gmail.dropConnections();
  await asha.get(`${mail}/messages`).expect(200);
  assert.equal(gmail.log.logins, before + 1);
});

test('an email is shown as plain text', async () => {
  const html = (await asha.get(`${mail}/messages/11`).expect(200)).body;
  assert.equal(html.text, 'Hello & welcome\n\nA\tB\n\n5 < 6');
  const r = (await asha.get(`${mail}/messages/15?uid_validity=7`).expect(200)).body;
  assert.equal(r.text, 'Dear Sir,\nPlease find our compliance of the observations on COS-02.\nRegards');
  assert.deepEqual(r.files.map((f) => [f.name, f.readable, f.inline]), [
    ['COS-02 compliance – final.pdf', true, false], ['logo.png', true, true], ['drawings.zip', false, false], ['not-really.pdf', true, false]]);
  assert.deepEqual([r.from_party, r.reference_no, r.letter_date, r.received_date], ['contractor', 'SIPL/SS/823', '2026-12-26', '2026-12-26']);
  await asha.get(`${mail}/messages/15?uid_validity=8`).expect(409);
  await asha.get(`${mail}/messages/99`).expect(404);
});

let incomingId;
test('bringing an email in fills the form, stores the files and starts reading them', async () => {
  const parts = (await asha.get(`${mail}/messages/15`)).body.files.filter((f) => !f.inline).map((f) => f.part);
  const r = await asha.post(`${mail}/messages/15/import`).send({ parts }).expect(201);
  incomingId = r.body.id;
  assert.deepEqual(r.body.skipped, ['drawings.zip', 'not-really.pdf']);
  const row = (await asha.get(`/api/projects/${projectId}/incoming/${incomingId}`)).body;
  assert.equal(row.reference_no, 'SIPL/SS/823');
  assert.equal(row.letter_date, '2026-12-26');
  assert.equal(row.received_date, '2026-12-26');
  assert.equal(row.from_party, 'contractor'); // same domain as the contractor's address
  assert.equal(row.agreement_type, 'client_contractor');
  assert.equal(row.sender_name, 'Rakesh Vérma');
  assert.match(row.body, /compliance of the observations/);
  assert.equal(row.attachments.length, 1);
  const file = await asha.get(`/api/projects/${projectId}/attachments/${row.attachments[0].id}/file`).expect(200);
  assert.deepEqual(file.body, PDF);
  const jobs = await s.db.query(`SELECT payload FROM jobs WHERE type = 'read_attachment'`);
  assert.equal(jobs.rows[0].payload.attachment_id, row.attachments[0].id);
});

test('the same email is never brought in twice, also not at the same moment', async () => {
  const again = await asha.post(`${mail}/messages/15/import`).send({ parts: ['2'] }).expect(200);
  assert.deepEqual([again.body.id, again.body.already], [incomingId, true]);
  const both = await Promise.all([1, 2].map(() => asha.post(`${mail}/messages/12/import`).send({ parts: [] })));
  assert.equal(both[0].body.id, both[1].body.id);
  const files = await fs.readdir(path.join(s.storageDir, 'files', String(projectId), 'attachments'));
  assert.equal(files.length, 1);
  const list = (await asha.get(`${mail}/messages`)).body.messages;
  assert.equal(list.find((m) => m.uid === 15).incoming_id, incomingId);
  // 24 Dec 20:00 UTC is already 25 December in India; a plain email is itself the letter.
  const row = (await asha.get(`/api/projects/${projectId}/incoming/${both[0].body.id}`)).body;
  assert.deepEqual([row.received_date, row.letter_date, row.from_party, row.agreement_type], ['2026-12-25', '2026-12-25', 'authority', 'client_ae']);
});

let letterId;
let accountId;
const sendBody = (more) => ({ request_id: crypto.randomUUID(), account_id: accountId, to: ['pm@sample-infra.in'], cc: [], subject: 'Re: x', body: 'Attached.', attach_word: true, ...more });
test('only an issued letter can be sent', async () => {
  accountId = (await asha.get(mail)).body.accounts[0].id;
  letterId = (await asha.post(`/api/projects/${projectId}/letters`).send({ incoming_id: incomingId, draft_with_ai: false, subject: 'COS-02', body: 'Text.' })).body.id;
  const url = `/api/projects/${projectId}/letters/${letterId}`;
  await asha.post(`${url}/email`).send(sendBody()).expect(400);
  await asha.post(`${url}/files`).set('Content-Type', 'application/pdf').send(PDF).expect(400);
  await asha.post(`${url}/approve`).expect(200);
  await asha.post(`${url}/issue`).send({ letter_no: 'AE/001', letter_date: '2026-12-30' }).expect(200);
  const { suggested } = (await asha.get(`${url}/email`).expect(200)).body;
  assert.deepEqual(suggested.to, ['pm@sample-infra.in']);
  assert.deepEqual(suggested.cc_choices, ['pd@piu-authority.in']);
  assert.match(suggested.subject, /^Re: Letter No\. SIPL\/SS\/823/);
  assert.match(suggested.body, /Letter No\. AE\/001 dated 30\.12\.2026/);
  assert.equal(gmail.log.sent.length, 0);
});

test('sending: signed PDF and Word file, as a reply in the same conversation, once', async () => {
  const url = `/api/projects/${projectId}/letters/${letterId}`;
  await asha.post(`${url}/files`).set('Content-Type', 'application/pdf').send(Buffer.from('no pdf')).expect(400);
  const file = (await asha.post(`${url}/files`).set('Content-Type', 'application/pdf').set('X-File-Name', encodeURIComponent('../signed AE 001.pdf')).send(PDF).expect(201)).body;
  assert.equal(file.file_name, 'signed AE 001.pdf');
  const body = sendBody({ file_ids: [file.id], cc: ['pd@piu-authority.in', 'PM@sample-infra.in'], subject: 'Re: COS-02\r\nBcc: spy@evil.example' });
  await ravi.post(`${url}/email`).send(body).expect(404);
  const both = await Promise.all([asha.post(`${url}/email`).send(body), asha.post(`${url}/email`).send(body)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  await asha.post(`${url}/email`).send(body).expect(409);
  assert.equal(gmail.log.sent.length, 1);
  const { to, raw } = gmail.log.sent[0];
  assert.deepEqual(to, ['pm@sample-infra.in', 'pd@piu-authority.in']); // one address once, no hidden receiver
  assert.match(raw, /^In-Reply-To: <823@contractor\.example>/m);
  assert.match(raw, /^From: Our Firm <ae\.project@gmail\.com>/m);
  assert.doesNotMatch(raw, /^Bcc:/m);
  assert.match(raw, /signed AE 001\.pdf/);
  assert.match(raw, /AE_001\.docx/);
  const after = (await asha.get(`${url}/email`)).body;
  assert.deepEqual([after.emails.length, after.emails[0].status, after.emails[0].sent_by_name], [1, 'sent', 'Asha']);
  assert.ok((await asha.get(`/api/projects/${projectId}/letters`)).body.find((l) => l.id === letterId).sent_at);
  assert.match((await asha.get(`/api/projects/${projectId}/letters/register.csv`)).text, /Emailed on/);
});

test('a refused email is shown as not sent; a broken connection as unknown', async () => {
  const url = `/api/projects/${projectId}/letters/${letterId}/email`;
  await asha.post(url).send(sendBody({ attach_word: false })).expect(400);
  await asha.post(url).send(sendBody({ to: ['not an address'] })).expect(400);
  smtpAnswer = 'Message blocked';
  assert.match((await asha.post(url).send(sendBody()).expect(424)).body.error, /refused the email.*blocked/);
  smtpAnswer = 'drop';
  assert.match((await asha.post(url).send(sendBody()).expect(424)).body.error, /Sent folder/);
  smtpAnswer = null;
  assert.deepEqual((await asha.get(url)).body.emails.map((e) => e.status), ['unknown', 'failed', 'sent']);
});

test('the list can be filtered, in the whole mailbox', async () => {
  const uids = async (filter) => (await asha.get(`${mail}/messages?${new URLSearchParams(filter)}`).expect(200)).body.messages.map((m) => m.uid);
  assert.deepEqual(await uids({ from: 'Project Director' }), [12]);
  assert.deepEqual(await uids({ from: 'PM@sample-infra.in' }), [15]);
  assert.deepEqual(await uids({ party: 'contractor' }), [15]); // another address of the contractor's company
  assert.deepEqual(await uids({ party: 'authority' }), [12]);
  assert.deepEqual(await uids({ files: 1 }), [15]);
  assert.deepEqual(await uids({ unread: 1 }), [15, 12]);
  // 24 December 20:00 UTC is already the 25th in India.
  assert.deepEqual(await uids({ since: '2026-12-25', until: '2026-12-25' }), [12]);
  assert.deepEqual(await uids({ until: '2026-12-24' }), [11]);
  assert.deepEqual(await uids({ letter: 'yes' }), [15, 12]);
  assert.deepEqual(await uids({ letter: 'no' }), [11]);
  assert.deepEqual(await uids({ letter: 'yes', party: 'contractor', q: 'cos-02' }), [15]);
  assert.deepEqual(await uids({ letter: 'no', unread: 1 }), []);
  const { messages } = (await asha.get(`${mail}/messages`)).body;
  assert.deepEqual(messages.map((m) => [m.party, m.unread]), [['contractor', true], ['authority', true], [null, false]]);
  assert.deepEqual((await asha.get(mail)).body.known_senders, ['authority', 'contractor']);
  for (const bad of ['since=2026-13-01', 'since=2026-12-26&until=2026-12-25', 'party=ae_firm', 'letter=maybe']) await asha.get(`${mail}/messages?${bad}`).expect(400);
  await asha.get(`/api/projects/${otherId}/mail/messages?party=contractor`).expect(400); // no account, no email known
});

test('what is typed in a filter can not become another search', async () => {
  const { gmailSearch } = await import('../src/lib/mail.js');
  assert.equal(gmailSearch({}), '');
  assert.equal(gmailSearch({ q: 'a OR b' }), 'a OR b');
  assert.equal(gmailSearch({ q: 'a OR b', unread: '1' }), '(a OR b) is:unread');
  assert.equal(gmailSearch({ from: 'x) OR {in:trash} "' }), 'from:(x OR in:trash)');
  assert.equal(gmailSearch({ senders: ['a@b.in', 'b.in'], since: '2026-12-25', until: '2026-12-25' }), '{from:a@b.in from:b.in} after:1798136999 before:1798223400');
});

test('several accounts in one project: each has its own mailbox, and the reply leaves from the right one', async () => {
  const added = (await asha.post(`${mail}/accounts`).send({ email: SECOND, app_password: APP_PASSWORD }).expect(200)).body;
  assert.deepEqual(added.accounts.map((a) => a.email), [EMAIL, SECOND]);
  await asha.post(`${mail}/accounts`).send({ account_id: added.accounts[1].id }).expect(200); // twice changes nothing
  const second = added.accounts[1].id;
  const list = (await asha.get(`${mail}/messages?account_id=${second}`).expect(200)).body;
  assert.deepEqual([list.email, list.messages.map((m) => m.uid)], [SECOND, [12]]);
  assert.ok(list.messages[0].incoming_id, 'the same email, already brought in from the first mailbox');
  assert.equal((await asha.get(`${mail}/messages`)).body.total, 3);

  const project = (await asha.post('/api/projects').send({ name: 'P3' })).body.id;
  const base = `/api/projects/${project}`;
  await asha.get(`${base}/mail/messages?account_id=${second}`).expect(400);
  for (const id of [accountId, second]) await asha.post(`${base}/mail/accounts`).send({ account_id: id }).expect(200);
  const incoming = (await asha.post(`${base}/mail/messages/12/import`).send({ account_id: second, parts: [], from_party: 'authority' }).expect(201)).body.id;
  const letter = `${base}/letters/${(await asha.post(`${base}/letters`).send({ incoming_id: incoming, draft_with_ai: false, subject: 'S', body: 'T' })).body.id}`;
  await asha.post(`${letter}/approve`).expect(200);
  await asha.post(`${letter}/issue`).send({ letter_no: 'AE/9', letter_date: '2026-12-30' }).expect(200);
  const window = (await asha.get(`${letter}/email`)).body;
  assert.equal(window.suggested.account_id, second);
  assert.deepEqual(window.suggested.cc_choices, []); // our own addresses are not offered
  await asha.post(`${letter}/email`).send(sendBody({ account_id: 999999 })).expect(404);
  await asha.post(`${letter}/email`).send(sendBody({ account_id: second })).expect(200);
  assert.equal(gmail.log.sent.at(-1).from, SECOND);

  await asha.delete(`${mail}/accounts/${second}`).expect(200);
  assert.deepEqual((await asha.get(mail)).body.accounts.map((a) => a.email), [EMAIL]);
  await asha.get(`${mail}/messages?account_id=${second}`).expect(404);
  await admin.delete(base).expect(200); // the last project with this account: its password goes too
  assert.deepEqual((await s.db.query('SELECT email FROM mail_accounts')).rows, [{ email: EMAIL }]);
});

test('a new project can check an account before it exists; nothing is stored', async () => {
  await asha.post('/api/mail-accounts/check').send({ email: SECOND, app_password: 'x'.repeat(16) }).expect(424);
  const r = await asha.post('/api/mail-accounts/check').send({ email: SECOND, app_password: 'abcd efgh ijkl mnop' }).expect(200);
  assert.deepEqual(r.body, { email: SECOND, can_send: true });
  assert.equal((await s.db.query('SELECT 1 FROM mail_accounts')).rowCount, 1);
  assert.deepEqual((await asha.get('/api/mail-accounts')).body.choices.map((c) => c.email), [EMAIL]);
  assert.deepEqual((await ravi.get('/api/mail-accounts')).body.choices, []);
  await request(s.app).get('/api/mail-accounts').expect(401);
});

test('one account for two projects; the password is deleted with its last project', async () => {
  const other = `/api/projects/${otherId}/mail`;
  const { choices } = (await asha.get(other)).body;
  assert.deepEqual(choices.map((c) => [c.email, c.project_count]), [[EMAIL, 1]]);
  await asha.post(`${other}/accounts`).send({ account_id: choices[0].id }).expect(200);
  assert.equal((await asha.get(`${other}/messages`)).body.messages[0].incoming_id, null); // letters stay with their own project
  const chosen = await asha.post(`${other}/messages/15/import`).send({ parts: [], from_party: 'authority', reference_no: 'X/1', letter_date: '' }).expect(201);
  const row = (await asha.get(`/api/projects/${otherId}/incoming/${chosen.body.id}`)).body;
  assert.deepEqual([row.from_party, row.agreement_type], ['authority', 'client_ae']);
  assert.deepEqual([row.reference_no, row.letter_date, row.received_date], ['X/1', null, '2026-12-26']); // as corrected in the window
  await asha.delete(`${mail}/accounts/${accountId}`).expect(200);
  assert.equal((await s.db.query('SELECT 1 FROM mail_accounts')).rowCount, 1);
  await asha.get(`${mail}/messages`).expect(400);
  await asha.delete(`${other}/accounts/${accountId}`).expect(200);
  assert.equal((await s.db.query('SELECT 1 FROM mail_accounts')).rowCount, 0);
});

test('accounts connected before version 6 of the database stay connected', async () => {
  const sql = await fs.readFile(new URL('../../database/migrations/006_mail_accounts.sql', import.meta.url), 'utf8');
  const client = await (await import('../src/db.js')).pool.connect();
  try {
    await client.query(`BEGIN; CREATE SCHEMA old; SET LOCAL search_path = old;
      CREATE TABLE mail_accounts (id bigint PRIMARY KEY); CREATE TABLE incoming (id bigint);
      CREATE TABLE projects (id bigint PRIMARY KEY, mail_account_id bigint REFERENCES mail_accounts (id));
      INSERT INTO mail_accounts VALUES (5); INSERT INTO projects VALUES (1, 5), (2, NULL), (3, 5)`);
    await client.query(sql);
    const { rows } = await client.query('SELECT project_id::int AS p, mail_account_id::int AS m FROM project_mail_accounts ORDER BY 1');
    assert.deepEqual(rows, [{ p: 1, m: 5 }, { p: 3, m: 5 }]);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('files typed in by hand: pictures and Word files are accepted, programs are not', async () => {
  const url = `/api/projects/${projectId}/incoming/${incomingId}/attachments`;
  const { PNG } = await import('./fake-gmail.js');
  await asha.post(url).set('Content-Type', 'image/png').set('X-File-Name', 'site.png').send(PNG).expect(201);
  await asha.post(url).set('Content-Type', 'application/pdf').set('X-File-Name', 'x.pdf').send(Buffer.from('MZ program')).expect(400);
  await asha.post(url).set('Content-Type', 'application/pdf').set('X-File-Name', '%E0%A4%A').send(PDF).expect(400);
});

test('email text: facts from the subject, and hostile input stays fast', async () => {
  const { htmlToText, partyOf, subjectFacts } = await import('../src/lib/mailtext.js');
  assert.deepEqual(subjectFacts('Letter No. 823 dated 26.12.2026 - Compliance of observations'), { reference_no: '823', letter_date: '2026-12-26' });
  assert.deepEqual(subjectFacts('Re: Letter No. AE/001 dated 30.12.2026'), {});
  assert.deepEqual(subjectFacts('Reference drawings for bridge'), {});
  assert.equal(subjectFacts('Ref: X/12 dated 31.02.2026').letter_date, null);
  assert.equal(partyOf('someone@gmail.com', [{ type: 'contractor', email: 'office@gmail.com' }]), null);
  const started = performance.now();
  for (const piece of ['<style>', '<', '<!--', '<div>', '&', '<script', '</', ' \n']) htmlToText(piece.repeat(1_500_000 / piece.length));
  subjectFacts('letter no '.repeat(100000));
  assert.ok(performance.now() - started < 5000);
});
