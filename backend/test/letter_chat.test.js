// Talking with the AI about a letter: what is stored and queued, who may do it, and undo.
// The AI itself is not called here; the worker's part is tested in ai-worker/tests.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startTestServer } from './helpers.js';

let s, asha, ravi, url, letterId;
async function login(email) {
  const agent = request.agent(s.app);
  await agent.post('/api/login').set('X-Requested-With', 'ae-app').send({ email, password: 'password-123' }).expect(200);
  const call = (method) => (u) => agent[method](u).set('X-Requested-With', 'ae-app');
  return { get: call('get'), post: call('post'), patch: call('patch') };
}
const q = async (text, params) => (await s.db.query(text, params)).rows;

before(async () => {
  s = await startTestServer();
  await s.addUser('Asha', 'asha@test.in');
  await s.addUser('Ravi', 'ravi@test.in');
  [asha, ravi] = await Promise.all(['asha@test.in', 'ravi@test.in'].map(login));
  const project = (await asha.post('/api/projects').send({ name: 'P' })).body.id;
  letterId = (await asha.post(`/api/projects/${project}/letters`).send({ draft_with_ai: false, subject: 'Old subject', body: 'One.\n\nTwo.' })).body.id;
  url = `/api/projects/${project}/letters/${letterId}`;
});
after(() => s?.stop());

// What the worker does when the AI has answered.
async function workerChanges(id, body, subject) {
  const [v] = await q(`INSERT INTO letter_versions (letter_id, version_no, body, made_by_ai)
    SELECT $1, max(version_no) + 1, $2, true FROM letter_versions WHERE letter_id = $1 RETURNING version_no`, [letterId, body]);
  await q(`UPDATE letters SET subject = $2, warnings = '["Fill in the date", "The figure 7 is new"]' WHERE id = $1`, [letterId, subject]);
  await q(`UPDATE letter_messages SET status = 'done', answer = 'Done', base_version_no = $2, version_no = $2 + 1, changes = $3, warnings = '["The figure 7 is new"]' WHERE id = $1`,
    [id, v.version_no - 1, JSON.stringify([{ part: 'Subject', before: 'Old subject', after: subject }])]);
}

test('only people of the project can talk about a letter', async () => {
  await ravi.post(`${url}/messages`).send({ kind: 'question', message: 'What is this?' }).expect(404);
  await ravi.post(`${url}/versions/1/restore`).send({}).expect(404);
  await asha.post(`${url}/messages`).send({ kind: 'send', message: 'hello' }).expect(400);
  await asha.post(`${url}/messages`).send({ kind: 'question', message: ' ' }).expect(400);
});

test('a message is stored and queued once, also when pressed twice', async () => {
  const both = await Promise.all([1, 2].map(() => asha.post(`${url}/messages`).send({ kind: 'change', message: 'Make it shorter' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const { messages } = (await asha.get(url)).body;
  assert.deepEqual(messages.map((m) => [m.kind, m.message, m.status, m.created_by_name]), [['change', 'Make it shorter', 'waiting', 'Asha']]);
  const jobs = await q(`SELECT payload FROM jobs WHERE type = 'letter_message'`);
  assert.deepEqual(jobs.map((j) => j.payload.message_id), [messages[0].id]);
  await asha.post(`${url}/redraft`).send({}).expect(400); // not both at once
});

test('undo brings back the text and the subject as a new version', async () => {
  const [m] = await q('SELECT id FROM letter_messages');
  await q(`INSERT INTO letter_clauses (letter_version_id, clause_no, quoted_text, quote_matches)
    SELECT id, '14.1', 'within 7 days', false FROM letter_versions WHERE letter_id = $1`, [letterId]);
  await q(`INSERT INTO letter_clauses (letter_version_id, document_title, page_no, quoted_text, quote_matches)
    SELECT id, 'Rate list', 2, 'Rs. 5', false FROM letter_versions WHERE letter_id = $1`, [letterId]);
  await workerChanges(m.id, 'Short.', 'New subject');
  let l = (await asha.get(url)).body;
  assert.deepEqual([l.version_no, l.body, l.subject], [2, 'Short.', 'New subject']);
  l = (await asha.post(`${url}/versions/1/restore`).send({}).expect(200)).body;
  assert.deepEqual([l.version_no, l.body, l.subject], [3, 'One.\n\nTwo.', 'Old subject']);
  assert.deepEqual(l.warnings, ['Fill in the date', 'Quote not found word for word in Clause 14.1: "within 7 days"',
    'Quote not found word for word in Rate list, page 2: "Rs. 5"']);
  assert.deepEqual(l.clauses.map((c) => [c.clause_no, c.document_title, c.page_from]), [['14.1', null, null], [null, 'Rate list', 2]]);
  await asha.post(`${url}/versions/99/restore`).send({}).expect(404);
  l = (await asha.post(`${url}/versions/2/restore`).send({}).expect(200)).body; // an older version: only the text
  assert.deepEqual([l.version_no, l.body, l.subject], [4, 'Short.', 'Old subject']);
});

test('an approved letter can be asked about, not changed', async () => {
  await asha.post(`${url}/approve`).expect(200);
  await asha.post(`${url}/messages`).send({ kind: 'change', message: 'Make it longer' }).expect(400);
  await asha.post(`${url}/versions/1/restore`).send({}).expect(400);
  const r = await asha.post(`${url}/messages`).send({ kind: 'question', message: 'Which clause?' }).expect(201);
  assert.equal(r.body.messages.at(-1).status, 'waiting');
  assert.equal(r.body.status, 'approved');
});
