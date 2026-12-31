// Deadlines, questions to the agreements, paged clause changes and the worker's wake-up signal.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import request from 'supertest';
import { startTestServer } from './helpers.js';

const H = { 'X-Requested-With': 'ae-app' };
let env; let alice; let bob; let admin; let projectId; let incomingId; let base;

async function login(email) {
  const agent = request.agent(env.app);
  assert.equal((await agent.post('/api/login').set(H).send({ email, password: 'password-123' })).status, 200);
  return agent;
}
const inDays = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10); // date in India

before(async () => {
  env = await startTestServer();
  await env.addUser('Alice', 'alice@firm.test');
  await env.addUser('Bob', 'bob@firm.test');
  await env.addUser('Admin', 'admin@firm.test', 'admin');
  [alice, bob, admin] = [await login('alice@firm.test'), await login('bob@firm.test'), await login('admin@firm.test')];
  projectId = (await alice.post('/api/projects').set(H).send({ name: 'Road', code: 'RD' })).body.id;
  base = `/api/projects/${projectId}`;
  incomingId = (await alice.post(`${base}/incoming`).set(H).send({ subject: 'Extension of time', from_party: 'contractor', received_date: inDays(0) })).body.id;
});
after(async () => { await env?.stop(); });

describe('deadlines', () => {
  let replyId; let actionId;

  test('add; wrong dates and letters of other projects are refused', async () => {
    const reply = await alice.post(`${base}/deadlines`).set(H).send({ title: 'Reply', due_date: inDays(7), kind: 'reply', incoming_id: incomingId });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.status, 'open');
    assert.equal(reply.body.due_date, inDays(7));
    replyId = reply.body.id;
    actionId = (await alice.post(`${base}/deadlines`).set(H).send({ title: 'Decide the claim', due_date: inDays(-2), incoming_id: incomingId })).body.id;
    const add = (body) => alice.post(`${base}/deadlines`).set(H).send({ title: 'x', due_date: inDays(1), ...body });
    assert.equal((await add({ due_date: '2026-02-30' })).status, 400);
    assert.equal((await add({ title: ' ' })).status, 400);
    assert.equal((await add({ kind: 'reply' })).status, 400);
    const other = (await bob.post('/api/projects').set(H).send({ name: 'Other' })).body.id;
    const foreign = (await bob.post(`/api/projects/${other}/incoming`).set(H).send({ subject: 'Secret' })).body.id;
    assert.equal((await add({ incoming_id: foreign })).status, 404);
  });

  test('the first page shows late and near deadlines of the own projects only', async () => {
    await alice.post(`${base}/deadlines`).set(H).send({ title: 'Far away', due_date: inDays(60) });
    const mine = (await alice.get('/api/deadlines')).body;
    assert.deepEqual(mine.map((d) => d.title), ['Decide the claim', 'Reply']);
    assert.equal(mine[0].project_name, 'Road');
    assert.deepEqual((await bob.get('/api/deadlines')).body, []);
    assert.equal((await admin.get('/api/deadlines')).body.length, 2);
    assert.equal((await request(env.app).get('/api/deadlines')).status, 401);
    assert.equal((await bob.get(`${base}/deadlines`)).status, 404);
    assert.equal((await bob.patch(`${base}/deadlines/${replyId}`).set(H).send({ status: 'done' })).status, 404);
  });

  test('a suggestion counts only after it is confirmed', async () => {
    const { rows } = await env.db.query(
      `INSERT INTO deadlines (project_id, incoming_id, title, due_date, clause_no, evidence, status)
       VALUES ($1, $2, 'Suggested', $3, '44.3', 'within 5 days', 'suggested') RETURNING id`, [projectId, incomingId, inDays(5)]);
    assert.ok(!(await alice.get('/api/deadlines')).body.some((d) => d.title === 'Suggested'));
    assert.equal((await alice.get(base)).body.counts.deadlines, 3); // late, in 7 days, and the suggestion
    await alice.patch(`${base}/deadlines/${rows[0].id}`).set(H).send({ status: 'open' });
    assert.ok((await alice.get('/api/deadlines')).body.some((d) => d.title === 'Suggested'));
    await alice.patch(`${base}/deadlines/${rows[0].id}`).set(H).send({ status: 'dismissed' });
    assert.ok(!(await alice.get(`${base}/deadlines`)).body.some((d) => d.title === 'Suggested'));
  });

  test('issuing the reply closes its reply date, but not other deadlines', async () => {
    const letter = (await alice.post(`${base}/letters`).set(H).send({ draft_with_ai: false, incoming_id: incomingId, body: 'Our reply.' })).body.id;
    await alice.post(`${base}/letters/${letter}/approve`).set(H).send({});
    assert.equal((await alice.post(`${base}/letters/${letter}/issue`).set(H).send({})).status, 200);
    const rows = Object.fromEntries((await alice.get(`${base}/deadlines?incoming_id=${incomingId}`)).body.map((d) => [d.id, d]));
    assert.equal(rows[replyId].status, 'done');
    assert.equal(rows[replyId].closed_by_name, 'Alice');
    assert.equal(rows[actionId].status, 'open');
    const again = await alice.patch(`${base}/deadlines/${replyId}`).set(H).send({ status: 'open' });
    assert.equal(again.body.closed_at, null);
  });
});

describe('questions', () => {
  test('a question is stored and queued, with a limit on waiting ones', async () => {
    const res = await alice.post(`${base}/questions`).set(H).send({ question: 'What is the penalty for delay?', agreement_type: '' });
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'waiting');
    assert.equal(res.body.created_by_name, 'Alice');
    const { rows } = await env.db.query(`SELECT payload FROM jobs WHERE type = 'answer_question'`);
    assert.equal(rows[0].payload.question_id, res.body.id);
    for (let i = 0; i < 4; i++) await alice.post(`${base}/questions`).set(H).send({ question: `Question ${i}` });
    assert.equal((await alice.post(`${base}/questions`).set(H).send({ question: 'One too many' })).status, 429);
    assert.equal((await alice.post(`${base}/questions`).set(H).send({ question: '' })).status, 400);
    assert.equal((await alice.get(`${base}/questions`)).body.length, 5);
  });

  test('other people cannot see them; only the asker or an admin deletes', async () => {
    const [q] = (await alice.get(`${base}/questions`)).body;
    assert.equal((await bob.get(`${base}/questions`)).status, 404);
    await env.db.query('INSERT INTO project_members (project_id, user_id) SELECT $1, id FROM users WHERE email = $2', [projectId, 'bob@firm.test']);
    assert.equal((await bob.get(`${base}/questions`)).status, 200);
    assert.equal((await bob.delete(`${base}/questions/${q.id}`).set(H)).status, 403);
    assert.equal((await alice.delete(`${base}/questions/${q.id}`).set(H)).status, 200);
  });
});

test('clause changes come in pages without gaps or repeats', async () => {
  const agreement = (await env.db.query(`INSERT INTO agreements (project_id, type) VALUES ($1, 'client_contractor') RETURNING id`, [projectId])).rows[0].id;
  await env.db.query(
    `WITH c AS (INSERT INTO clauses (agreement_id, source, clause_no, text) SELECT $1, 'part_2', '1.' || g, 'text' FROM generate_series(1, 70) g RETURNING id, clause_no)
     INSERT INTO clause_changes (agreement_id, new_clause_id, target_clause_no, change_type) SELECT $1, id, clause_no, 'replace' FROM c`, [agreement]);
  const first = (await alice.get(`${base}/clause-changes?status=suggested`)).body;
  const second = (await alice.get(`${base}/clause-changes?status=suggested&offset=50`)).body;
  assert.deepEqual([first.total, first.changes.length, second.changes.length], [70, 50, 20]);
  assert.equal(new Set([...first.changes, ...second.changes].map((c) => c.id)).size, 70);
});

test('a new job wakes the worker at once', async () => {
  const listener = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await listener.connect();
  await listener.query('LISTEN jobs');
  const heard = new Promise((resolve) => listener.once('notification', resolve));
  await alice.post(`${base}/letters`).set(H).send({ instructions: 'Write about the site visit', to_party: 'contractor' });
  assert.equal((await heard).channel, 'jobs');
  await listener.end();
});
