// End-to-end tests of the phase 1 API against a real (temporary) PostgreSQL.
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { startTestServer } from './helpers.js';

let env;
let admin;
let alice;
let bob;
const H = { 'X-Requested-With': 'ae-app' };

async function login(email, password = 'password-123') {
  const agent = request.agent(env.app);
  const res = await agent.post('/api/login').set(H).send({ email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return agent;
}

before(async () => {
  env = await startTestServer();
  await env.addUser('Admin', 'admin@firm.test', 'admin');
  await env.addUser('Alice', 'alice@firm.test');
  await env.addUser('Bob', 'bob@firm.test');
  admin = await login('admin@firm.test');
  alice = await login('ALICE@firm.test'); // email case does not matter
  bob = await login('bob@firm.test');
});

after(async () => {
  await env?.stop();
});

describe('login', () => {
  test('wrong password and unknown email give the same answer', async () => {
    const a = await request(env.app).post('/api/login').set(H).send({ email: 'alice@firm.test', password: 'nope' });
    const b = await request(env.app).post('/api/login').set(H).send({ email: 'nobody@firm.test', password: 'nope' });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
    assert.equal(a.body.error, b.body.error);
  });

  test('10 failed logins block that email for a while, but not other people', async () => {
    await env.addUser('Frank', 'frank@firm.test');
    for (let i = 0; i < 10; i++) {
      await request(env.app).post('/api/login').set(H).send({ email: 'frank@firm.test', password: 'wrong' });
    }
    const blocked = await request(env.app).post('/api/login').set(H).send({ email: 'frank@firm.test', password: 'password-123' });
    assert.equal(blocked.status, 429);
    await login('alice@firm.test'); // others from the same address are not affected
  });

  test('requests without login are refused', async () => {
    assert.equal((await request(env.app).get('/api/projects')).status, 401);
    assert.equal((await request(env.app).get('/api/me')).status, 401);
  });

  test('change requests without the app header are refused', async () => {
    const res = await alice.post('/api/projects').send({ name: 'x' });
    assert.equal(res.status, 403);
  });

  test('cookie is HTTP-only and same-site strict', async () => {
    const res = await request(env.app).post('/api/login').set(H).send({ email: 'bob@firm.test', password: 'password-123' });
    const cookie = res.headers['set-cookie'].join(';');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
  });

  test('a user can change their own password', async () => {
    const id = await env.addUser('Carol', 'carol@firm.test');
    const carol = await login('carol@firm.test');
    const bad = await carol.post('/api/me/password').set(H).send({ current_password: 'wrong', new_password: 'another-pass-1' });
    assert.equal(bad.status, 400);
    const ok = await carol.post('/api/me/password').set(H).send({ current_password: 'password-123', new_password: 'another-pass-1' });
    assert.equal(ok.status, 200);
    await login('carol@firm.test', 'another-pass-1');
    assert.ok(id);
  });
});

describe('projects and permissions', () => {
  let aliceProject;

  test('a project can be created with every field empty', async () => {
    const res = await alice.post('/api/projects').set(H).send({});
    assert.equal(res.status, 201);
    assert.equal(res.body.name, null);
    assert.deepEqual(res.body.members.map((m) => m.name), ['Alice']);
  });

  test('project details, parties and dates are saved; money stays exact', async () => {
    const res = await alice.post('/api/projects').set(H).send({
      code: 'GSAE2601R',
      name: 'Sidhi-Singrauli',
      contract_price: '3,43,20,28,332.00',
      length_km: '105.59',
      construction_months: '24',
      retention_percent: '',
      parties: { contractor: { name: 'M/s KCC Buildcon Pvt Ltd', email: 'site@kcc.test' } },
      dates: [{ agreement_type: 'client_contractor', kind: 'loa', date: '2026-03-02', reference_no: 'E-305138' }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    aliceProject = res.body.id;
    assert.equal(res.body.contract_price, '3432028332.00');
    assert.equal(res.body.length_km, '105.590');
    assert.equal(res.body.construction_months, 24);
    assert.equal(res.body.retention_percent, null);
    assert.equal(res.body.parties.contractor.name, 'M/s KCC Buildcon Pvt Ltd');
    assert.equal(res.body.parties.authority, null);
    assert.equal(res.body.dates[0].date, '2026-03-02');
  });

  test('editing changes only the fields sent', async () => {
    const res = await alice.patch(`/api/projects/${aliceProject}`).set(H).send({
      state: 'Madhya Pradesh',
      parties: { authority: { name: 'NHAI PIU Satna' } },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.state, 'Madhya Pradesh');
    assert.equal(res.body.name, 'Sidhi-Singrauli');
    assert.equal(res.body.parties.contractor.name, 'M/s KCC Buildcon Pvt Ltd');
  });

  test('bad numbers and dates are explained, not saved', async () => {
    const res = await alice.patch(`/api/projects/${aliceProject}`).set(H).send({ contract_price: 'abc', construction_months: '2.5' });
    assert.equal(res.status, 400);
    const fields = res.body.fields.map((f) => f.field).sort();
    assert.deepEqual(fields, ['construction_months', 'contract_price']);
  });

  test("another user can't see, open or edit the project", async () => {
    const list = await bob.get('/api/projects');
    assert.ok(!list.body.some((p) => p.id === aliceProject));
    assert.equal((await bob.get(`/api/projects/${aliceProject}`)).status, 404);
    assert.equal((await bob.patch(`/api/projects/${aliceProject}`).set(H).send({ name: 'hacked' })).status, 404);
    assert.equal((await bob.get(`/api/projects/${aliceProject}/jobs`)).status, 404);
  });

  test('admin sees every project and can add a member', async () => {
    const list = await admin.get('/api/projects');
    assert.ok(list.body.some((p) => p.id === aliceProject));
    const users = await admin.get('/api/admin/users');
    const bobId = users.body.find((u) => u.email === 'bob@firm.test').id;
    assert.equal((await admin.post(`/api/admin/projects/${aliceProject}/members`).set(H).send({ user_id: bobId })).status, 201);
    assert.equal((await bob.get(`/api/projects/${aliceProject}`)).status, 200);
    assert.equal((await admin.delete(`/api/admin/projects/${aliceProject}/members/${bobId}`).set(H)).status, 200);
    assert.equal((await bob.get(`/api/projects/${aliceProject}`)).status, 404);
  });

  test('users cannot use admin requests or delete projects', async () => {
    assert.equal((await alice.get('/api/admin/users')).status, 403);
    assert.equal((await alice.delete(`/api/projects/${aliceProject}`).set(H)).status, 403);
  });

  test('the activity log records actions', async () => {
    const res = await admin.get('/api/admin/activity');
    const actions = res.body.map((a) => a.action);
    for (const a of ['login', 'project_created', 'project_updated', 'member_added', 'member_removed']) {
      assert.ok(actions.includes(a), `missing ${a}`);
    }
  });
});

describe('admin user management', () => {
  test('admin creates a user, who can then log in', async () => {
    const res = await admin.post('/api/admin/users').set(H).send({ name: 'Dev', email: 'dev@firm.test', password: 'dev-password-1' });
    assert.equal(res.status, 201);
    assert.equal(res.body.password_hash, undefined);
    await login('dev@firm.test', 'dev-password-1');
  });

  test('duplicate emails and short passwords are refused', async () => {
    const dup = await admin.post('/api/admin/users').set(H).send({ name: 'X', email: 'DEV@firm.test', password: 'dev-password-1' });
    assert.equal(dup.status, 409);
    const short = await admin.post('/api/admin/users').set(H).send({ name: 'Y', email: 'y@firm.test', password: 'short' });
    assert.equal(short.status, 400);
  });

  test('a deactivated user is logged out at once', async () => {
    const id = await env.addUser('Eve', 'eve@firm.test');
    const eve = await login('eve@firm.test');
    assert.equal((await eve.get('/api/me')).status, 200);
    assert.equal((await admin.patch(`/api/admin/users/${id}`).set(H).send({ is_active: false })).status, 200);
    assert.equal((await eve.get('/api/me')).status, 401);
    const again = await request(env.app).post('/api/login').set(H).send({ email: 'eve@firm.test', password: 'password-123' });
    assert.equal(again.status, 401);
  });

  test('an admin cannot remove their own admin rights', async () => {
    const me = await admin.get('/api/me');
    const res = await admin.patch(`/api/admin/users/${me.body.id}`).set(H).send({ role: 'user' });
    assert.equal(res.status, 400);
  });
});

describe('agreement upload', () => {
  let projectId;
  // A small but valid-looking PDF, sent in 3 parts of 8 KB to test the part logic.
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(20 * 1024, 65), Buffer.from('\n%%EOF\n')]);

  before(async () => {
    projectId = (await alice.post('/api/projects').set(H).send({ name: 'Upload test' })).body.id;
  });

  async function upload(agent, file, name = 'Contractor CA (1).pdf') {
    const start = await agent.post(`/api/projects/${projectId}/uploads`).set(H)
      .send({ agreement_type: 'client_contractor', volume_no: 1, file_name: name, size_bytes: file.length });
    assert.equal(start.status, 201, JSON.stringify(start.body));
    const id = start.body.upload_id;
    const part = start.body.chunk_bytes;
    for (let offset = 0; offset < file.length; offset += part) {
      const res = await agent.put(`/api/projects/${projectId}/uploads/${id}?offset=${offset}`).set(H)
        .set('Content-Type', 'application/octet-stream').send(file.subarray(offset, offset + part));
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    return { id, complete: () => agent.post(`/api/projects/${projectId}/uploads/${id}/complete`).set(H) };
  }

  test('a PDF uploaded in parts is stored, listed and queued for reading', async () => {
    const res = await (await upload(alice, pdf)).complete();
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.job.status, 'waiting');
    const project = (await alice.get(`/api/projects/${projectId}`)).body;
    const doc = project.agreements.find((a) => a.type === 'client_contractor').documents[0];
    assert.equal(doc.file_name, 'Contractor CA (1).pdf');
    assert.equal(doc.size_bytes, pdf.length);
    const file = await alice.get(`/api/projects/${projectId}/documents/${doc.id}/file`).buffer(true);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'application/pdf');
    assert.equal(Buffer.compare(file.body, pdf), 0);
    const jobs = (await alice.get(`/api/projects/${projectId}/jobs`)).body;
    assert.equal(jobs[0].type, 'read_document');
    assert.equal(jobs[0].payload.document_id, doc.id);
  });

  test('another document: name and description are needed, and Word files are accepted', async () => {
    const url = `/api/projects/${projectId}`;
    const docx = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(3000, 66)]);
    const about = { title: ' Rate list ', description: 'Rates for extra work' };
    const begin = (body) => alice.post(`${url}/uploads`).set(H).send({ agreement_type: 'other', file_name: 'rates.docx', size_bytes: docx.length, file_key: '1', ...about, ...body });
    for (const bad of [{ title: ' ' }, { description: null }, { title: undefined }, { file_name: 'x.exe' }]) assert.equal((await begin(bad)).status, 400, JSON.stringify(bad));
    await begin({ title: 'First name' });
    const id = (await begin()).body.upload_id; // the same file again: continues, with the newer name
    await alice.put(`${url}/uploads/${id}?offset=0`).set(H).set('Content-Type', 'application/octet-stream').send(docx).expect(200);
    const { document } = (await alice.post(`${url}/uploads/${id}/complete`).set(H).send({ volume_no: 3 }).expect(201)).body;
    assert.deepEqual([document.title, document.description, document.volume_no], ['Rate list', about.description, null]);

    const file = await alice.get(`${url}/documents/${document.id}/file`).expect(200);
    assert.match(file.headers['content-type'], /wordprocessingml/);
    assert.match(file.headers['content-disposition'], /^attachment/);
    await alice.patch(`${url}/documents/${document.id}`).set(H).send({ title: 'Rates', description: '' }).expect(400);
    await alice.patch(`${url}/documents/${document.id}`).set(H).send({ title: 'Rates', description: 'New' }).expect(200);
    const project = (await alice.get(url)).body;
    const stored = project.agreements.find((a) => a.type === 'other').documents;
    assert.deepEqual(stored.map((d) => [d.title, d.description, d.file_name]), [['Rates', 'New', 'rates.docx']]);
    await alice.post(`${url}/documents/${document.id}/read`).set(H).send({ only_clauses: true }).expect(400);
    await bob.get(`${url}/documents/${document.id}/file`).expect(404);

    // A program with the name of a Word file is refused, and so is Word as an agreement.
    const fake = await alice.post(`${url}/uploads`).set(H).send({ agreement_type: 'other', file_name: 'a.docx', size_bytes: 4, ...about });
    await alice.put(`${url}/uploads/${fake.body.upload_id}?offset=0`).set(H).set('Content-Type', 'application/octet-stream').send(Buffer.from('MZ12')).expect(200);
    await alice.post(`${url}/uploads/${fake.body.upload_id}/complete`).set(H).expect(400);
    await alice.post(`${url}/uploads`).set(H).send({ agreement_type: 'client_ae', file_name: 'a.docx', size_bytes: 4 }).expect(400);

    await alice.delete(`${url}/documents/${document.id}`).set(H).expect(200);
    assert.deepEqual((await alice.get(url)).body.agreements.find((a) => a.type === 'other').documents, []);
  });

  test('the same file twice in one agreement is refused', async () => {
    const res = await (await upload(alice, pdf, 'copy.pdf')).complete();
    assert.equal(res.status, 409);
  });

  test('a part sent at the wrong position is refused, and the right position is reported', async () => {
    const start = await alice.post(`/api/projects/${projectId}/uploads`).set(H)
      .send({ agreement_type: 'client_ae', file_name: 'ae.pdf', size_bytes: 100 });
    const id = start.body.upload_id;
    const wrong = await alice.put(`/api/projects/${projectId}/uploads/${id}?offset=50`).set(H)
      .set('Content-Type', 'application/octet-stream').send(Buffer.alloc(10));
    assert.equal(wrong.status, 409);
    assert.equal((await alice.get(`/api/projects/${projectId}/uploads/${id}`)).body.received_bytes, 0);
    const early = await alice.post(`/api/projects/${projectId}/uploads/${id}/complete`).set(H);
    assert.equal(early.status, 400);
  });

  test('parts can arrive in any order, twice, and after a restart of the browser', async () => {
    const file = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(20 * 1024)]);
    const url = `/api/projects/${projectId}/uploads`;
    const begin = (key) => alice.post(url).set(H)
      .send({ agreement_type: 'client_contractor', file_name: 'Vol 3.pdf', size_bytes: file.length, file_key: key });
    const first = await begin('2026-01-01');
    const { upload_id: id, chunk_bytes: size } = first.body;
    const send = (n) => alice.put(`${url}/${id}?offset=${n * size}`).set(H)
      .set('Content-Type', 'application/octet-stream').send(file.subarray(n * size, (n + 1) * size));
    const sent = await Promise.all([send(2), send(0), send(0)]);
    assert.deepEqual(sent.map((r) => r.status), [200, 200, 200]);
    const again = await begin('2026-01-01');
    assert.equal(again.body.upload_id, id);
    assert.deepEqual(again.body.parts.toSorted(), [0, 2]);
    assert.notEqual((await begin('another date')).body.upload_id, id);
    const short = await alice.put(`${url}/${id}?offset=${size}`).set(H)
      .set('Content-Type', 'application/octet-stream').send(Buffer.alloc(10));
    assert.equal(short.status, 400);
    assert.equal((await alice.post(`${url}/${id}/complete`).set(H)).status, 400);
    await send(1);
    const done = await alice.post(`${url}/${id}/complete`).set(H).send({ volume_no: 3 });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal(done.body.document.volume_no, 3);
    const docUrl = `/api/projects/${projectId}/documents/${done.body.document.id}`;
    assert.equal(Buffer.compare((await alice.get(`${docUrl}/file`).buffer(true)).body, file), 0);
    assert.equal((await alice.patch(docUrl).set(H).send({ volume_no: 4 })).status, 200);
    assert.equal((await bob.patch(docUrl).set(H).send({ volume_no: 5 })).status, 404);
    const project = (await alice.get(`/api/projects/${projectId}`)).body;
    assert.equal(project.agreements[0].documents.find((d) => d.file_name === 'Vol 3.pdf').volume_no, 4);
    assert.equal((await alice.delete(docUrl).set(H)).status, 200);
  });

  test('a file that is not a PDF is refused', async () => {
    const res = await (await upload(alice, Buffer.from('just some text, not a pdf at all'), 'fake.pdf')).complete();
    assert.equal(res.status, 400);
    assert.match(res.body.error, /not a PDF/);
  });

  test('non-PDF names and oversized files are refused before upload', async () => {
    const word = await alice.post(`/api/projects/${projectId}/uploads`).set(H)
      .send({ agreement_type: 'client_ae', file_name: 'a.docx', size_bytes: 10 });
    assert.equal(word.status, 400);
    const big = await alice.post(`/api/projects/${projectId}/uploads`).set(H)
      .send({ agreement_type: 'client_ae', file_name: 'a.pdf', size_bytes: 51 * 1024 * 1024 });
    assert.equal(big.status, 400);
  });

  test("another user can't upload to, or download from, the project", async () => {
    const doc = (await alice.get(`/api/projects/${projectId}`)).body.agreements[0].documents[0];
    assert.equal((await bob.get(`/api/projects/${projectId}/documents/${doc.id}/file`)).status, 404);
    const res = await bob.post(`/api/projects/${projectId}/uploads`).set(H)
      .send({ agreement_type: 'client_ae', file_name: 'a.pdf', size_bytes: 10 });
    assert.equal(res.status, 404);
  });

  test('deleting a document removes the file and its waiting job', async () => {
    const doc = (await alice.get(`/api/projects/${projectId}`)).body.agreements[0].documents[0];
    const { rows } = await env.db.query('SELECT storage_path FROM documents WHERE id = $1', [doc.id]);
    const filePath = path.join(env.storageDir, rows[0].storage_path);
    await fs.access(filePath);
    assert.equal((await alice.delete(`/api/projects/${projectId}/documents/${doc.id}`).set(H)).status, 200);
    await assert.rejects(fs.access(filePath));
    const jobs = (await alice.get(`/api/projects/${projectId}/jobs`)).body;
    assert.equal(jobs.length, 0);
  });
});
