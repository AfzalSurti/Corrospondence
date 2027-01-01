// Tests for phases 2-4: clauses, changes, "which clause applies", incoming letters,
// letters, approval, issue, Word file and register. Real (temporary) PostgreSQL.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { startTestServer } from './helpers.js';

let env;
let alice;
let bob;
let projectId;
let agreementId;
let documentId;
const H = { 'X-Requested-With': 'ae-app' };
const ids = {};

async function login(email) {
  const agent = request.agent(env.app);
  const res = await agent.post('/api/login').set(H).send({ email, password: 'password-123' });
  assert.equal(res.status, 200);
  return agent;
}

async function addClause(source, clauseNo, text, page, extra = {}) {
  const { rows } = await env.db.query(
    `INSERT INTO clauses (agreement_id, document_id, source, clause_no, title, text, page_from, page_to, seq, source_date)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [agreementId, documentId, source, clauseNo, extra.title ?? null, text, page, page, page, extra.date ?? null],
  );
  return rows[0].id;
}

async function addChange(newClauseId, target, type) {
  const { rows } = await env.db.query(
    `INSERT INTO clause_changes (agreement_id, new_clause_id, target_clause_no, change_type, evidence)
     VALUES ($1, $2, $3, $4, 'test') RETURNING id`,
    [agreementId, newClauseId, target, type],
  );
  return rows[0].id;
}

before(async () => {
  env = await startTestServer();
  await env.addUser('Alice', 'alice@firm.test');
  await env.addUser('Bob', 'bob@firm.test');
  alice = await login('alice@firm.test');
  bob = await login('bob@firm.test');

  const res = await alice.post('/api/projects').set(H).send({
    code: 'SS', name: 'Sidhi-Singrauli', name_of_work: 'Four-laning of Sidhi-Singrauli section of NH-39',
    parties: {
      contractor: { name: 'Road Builders Ltd', addresses: 'Plot 1\nBhopal', contact_person: 'Mr. A', designation: 'Project Manager' },
      ae_firm: { name: 'Our Engineers Pvt Ltd', addresses: 'Ahmedabad', contact_person: 'Team Leader Name', designation: 'Team Leader' },
    },
    dates: [{ agreement_type: 'client_contractor', kind: 'agreement', date: '2018-11-05', reference_no: 'NH-39/SS/2018' }],
  });
  projectId = res.body.id;

  // An agreement and a "read" document, as the worker would leave them.
  const a = await env.db.query(`INSERT INTO agreements (project_id, type) VALUES ($1, 'client_contractor') RETURNING id`, [projectId]);
  agreementId = a.rows[0].id;
  const d = await env.db.query(
    `INSERT INTO documents (agreement_id, volume_no, file_name, storage_path, size_bytes, sha256, page_count, status)
     VALUES ($1, 1, 'vol1.pdf', 'files/x/vol1.pdf', 100, 'abc', 700, 'ready') RETURNING id`,
    [agreementId],
  );
  documentId = d.rows[0].id;
  await env.db.query(`INSERT INTO pages (document_id, page_no, text, method) VALUES ($1, 95, 'Programme to be submitted within the time stated', 'ocr')`, [documentId]);

  // The section 5 test case.
  ids.p1_14_1 = await addClause('part_1', '14.1', 'Within the time stated in the Appendix to Tender, submit a programme.', 95, { title: 'Programme to be Submitted' });
  ids.p1_60_1 = await addClause('part_1', '60.1', 'Monthly statements: six copies.', 150);
  ids.p1_60_2 = await addClause('part_1', '60.2', 'Engineer shall certify within 28 days.', 150);
  ids.p2_60_1 = await addClause('part_2', '60.1', 'The Contractor shall submit monthly statements in the agreed format.', 172);
  ids.p2_60_2 = await addClause('part_2', '60.2', 'Within 5 days recommend up to 75%, and issue the IPC within 21 days.', 173);
  ids.c_14_1 = await addClause('corrigendum', '14.1', 'Submit a programme within 28 days of receiving the Letter of Acceptance.', 671, { date: '2019-03-12' });
  ids.ch_60_1 = await addChange(ids.p2_60_1, '60.1', 'replace');
  ids.ch_60_2 = await addChange(ids.p2_60_2, '60.2', 'replace');
  ids.ch_14_1 = await addChange(ids.c_14_1, '14.1', 'replace');
});

after(async () => {
  await env?.stop();
});

const inForce = (no) => alice.get(`/api/projects/${projectId}/clauses/in-force?agreement_type=client_contractor&clause_no=${no}`);

describe('which clause applies (BACKBONE section 5 test case)', () => {
  test('before confirmation, Part I applies and the changes are shown as pending', async () => {
    const res = await inForce('14.1');
    assert.equal(res.status, 200);
    assert.match(res.body.text, /Appendix to Tender/);
    assert.equal(res.body.pending.length, 1);
    assert.equal(res.body.pending[0].page_from, 671);
  });

  test('a user confirms the changes', async () => {
    for (const id of [ids.ch_14_1, ids.ch_60_1]) {
      const res = await alice.patch(`/api/projects/${projectId}/clause-changes/${id}`).set(H).send({ status: 'confirmed' });
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'confirmed');
      assert.equal(res.body.confirmed_by_name, 'Alice');
      assert.equal(res.body.old_clause_id, id === ids.ch_14_1 ? ids.p1_14_1 : ids.p1_60_1); // found by clause number
    }
    const bulk = await alice.post(`/api/projects/${projectId}/clause-changes/bulk`).set(H).send({ ids: [ids.ch_60_2], status: 'confirmed' });
    assert.equal(bulk.body.updated, 1);
  });

  test('14.1: Corrigendum X applies (28 days of receiving the LOA), with history and pages', async () => {
    const res = await inForce('14.1');
    assert.match(res.body.text, /28 days of receiving the Letter of Acceptance/);
    assert.deepEqual(res.body.history.map((h) => [h.step, h.page_from]), [['base', 95], ['replace', 671]]);
    assert.equal(res.body.pending.length, 0);
  });

  test('60.1 and 60.2: Part II replaces Part I', async () => {
    assert.match((await inForce('60.1')).body.text, /agreed format/);
    const r = await inForce('60.2');
    assert.match(r.body.text, /75%/);
    assert.match(r.body.text, /21 days/);
    assert.equal(r.body.history.at(-1).page_from, 173);
  });

  test('rejecting a change takes it out again', async () => {
    await alice.patch(`/api/projects/${projectId}/clause-changes/${ids.ch_60_1}`).set(H).send({ status: 'rejected' });
    assert.match((await inForce('60.1')).body.text, /six copies/);
    await alice.patch(`/api/projects/${projectId}/clause-changes/${ids.ch_60_1}`).set(H).send({ status: 'confirmed' });
  });

  test('add_to and delete', async () => {
    const extra = await addClause('corrigendum', '60.2', 'Interest is payable on delayed payments.', 680, { date: '2019-04-01' });
    const change = await addChange(extra, '60.2', 'add_to');
    await alice.patch(`/api/projects/${projectId}/clause-changes/${change}`).set(H).send({ status: 'confirmed' });
    const r = await inForce('60.2');
    assert.match(r.body.text, /75%[\s\S]*Interest is payable/);

    const del = await addClause('corrigendum', '60.1', 'Sub-Clause 60.1 stands deleted.', 681, { date: '2019-05-01' });
    const delChange = await addChange(del, '60.1', 'delete');
    await alice.patch(`/api/projects/${projectId}/clause-changes/${delChange}`).set(H).send({ status: 'confirmed' });
    const d = await inForce('60.1');
    assert.equal(d.body.deleted, true);
    assert.equal(d.body.text, null);
    await alice.patch(`/api/projects/${projectId}/clause-changes/${delChange}`).set(H).send({ status: 'rejected' });
  });

  test('unknown clause number gives "not found"', async () => {
    assert.equal((await inForce('99.9')).status, 404);
    assert.equal((await alice.get(`/api/projects/${projectId}/clauses/in-force?agreement_type=client_contractor&clause_no=abc`)).status, 400);
  });
});

describe('clauses and pages', () => {
  test('search finds clauses and pages', async () => {
    const res = await alice.get(`/api/projects/${projectId}/clauses?search=programme`);
    assert.equal(res.status, 200);
    assert.ok(res.body.total >= 2);
    assert.ok(res.body.clauses.some((c) => c.clause_no === '14.1' && c.snippet.includes('«')));
    const pages = await alice.get(`/api/projects/${projectId}/pages/search?q=programme`);
    assert.equal(pages.body[0].page_no, 95);
    const page = await alice.get(`/api/projects/${projectId}/documents/${documentId}/pages/95`);
    assert.equal(page.body.method, 'ocr');
  });

  test('correcting a clause marks it as manual', async () => {
    const res = await alice.patch(`/api/projects/${projectId}/clauses/${ids.p1_60_1}`).set(H).send({ title: 'Monthly Statements' });
    assert.equal(res.status, 200);
    assert.equal(res.body.found_by, 'manual');
    assert.equal(res.body.title, 'Monthly Statements');
  });

  test('a user can add a clause and a confirmed change', async () => {
    const c = await alice.post(`/api/projects/${projectId}/clauses`).set(H)
      .send({ agreement_type: 'client_contractor', source: 'part_2', clause_no: '70.3', text: 'Price adjustment monthly.' });
    assert.equal(c.status, 201);
    const ch = await alice.post(`/api/projects/${projectId}/clause-changes`).set(H)
      .send({ new_clause_id: c.body.id, target_clause_no: '70.3', change_type: 'new' });
    assert.equal(ch.status, 201);
    assert.equal(ch.body.status, 'confirmed');
    assert.match((await inForce('70.3')).body.text, /Price adjustment/);
  });

  test('re-reading a document queues a job and clears its pages', async () => {
    const res = await alice.post(`/api/projects/${projectId}/documents/${documentId}/read`).set(H).send({ only_clauses: true });
    assert.equal(res.status, 201);
    assert.equal(res.body.type, 'split_clauses');
    const again = await alice.post(`/api/projects/${projectId}/documents/${documentId}/read`).set(H).send({});
    assert.equal(again.status, 400); // already queued
    await env.db.query(`UPDATE jobs SET status = 'done' WHERE id = $1`, [res.body.id]);
  });

  test('other people cannot see the clauses', async () => {
    assert.equal((await bob.get(`/api/projects/${projectId}/clauses`)).status, 404);
    assert.equal((await bob.get(`/api/projects/${projectId}/clause-changes`)).status, 404);
    assert.equal((await bob.patch(`/api/projects/${projectId}/clause-changes/${ids.ch_14_1}`).set(H).send({ status: 'rejected' })).status, 404);
  });
});

describe('incoming letters and replies', () => {
  let incomingId;
  let letterId;

  test('enter an incoming letter and attach a PDF', async () => {
    const res = await alice.post(`/api/projects/${projectId}/incoming`).set(H).send({
      from_party: 'contractor', subject: 'Submission of revised programme', body: 'Please approve our programme under Clause 14.1.',
      reference_no: 'RBL/SS/101', letter_date: '2024-01-10', received_date: '2024-01-11', agreement_type: 'client_contractor',
    });
    assert.equal(res.status, 201);
    incomingId = res.body.id;
    const pdf = Buffer.from('%PDF-1.4\n%fake test pdf\n');
    const att = await alice.post(`/api/projects/${projectId}/incoming/${incomingId}/attachments`).set(H)
      .set('Content-Type', 'application/pdf').set('X-File-Name', encodeURIComponent('programme.pdf')).send(pdf);
    assert.equal(att.status, 201);
    // A reference file for the reply: stored the same way, but marked, and not counted as part of the letter.
    const ref = await alice.post(`/api/projects/${projectId}/incoming/${incomingId}/attachments?reference=1`).set(H)
      .set('Content-Type', 'application/pdf').set('X-File-Name', 'old-letter.pdf').send(Buffer.from('%PDF-1.4 old')).expect(201);
    assert.deepEqual([ref.body.is_reference, att.body.is_reference], [true, false]);
    const withFiles = (await alice.get(`/api/projects/${projectId}/incoming/${incomingId}`)).body.attachments;
    assert.deepEqual(withFiles.map((f) => f.is_reference), [false, true]);
    const listed = (await alice.get(`/api/projects/${projectId}/incoming`)).body.find((i) => i.id === incomingId);
    assert.equal(listed.attachment_count, 1);
    await bob.get(`/api/projects/${projectId}/attachments/${ref.body.id}/file`).expect(404);
    const notPdf = await alice.post(`/api/projects/${projectId}/incoming/${incomingId}/attachments`).set(H)
      .set('Content-Type', 'application/pdf').send(Buffer.from('hello'));
    assert.equal(notPdf.status, 400);
    const { rows } = await env.db.query(`SELECT count(*)::int AS n FROM jobs WHERE type = 'read_attachment'`);
    assert.equal(rows[0].n, 2);
  });

  test('asking for an AI draft queues a job and fills the address from the project', async () => {
    const res = await alice.post(`/api/projects/${projectId}/letters`).set(H).send({ incoming_id: incomingId, instructions: 'Ask for a revised programme' });
    assert.equal(res.status, 201);
    letterId = res.body.id;
    assert.equal(res.body.job.status, 'waiting');
    const { rows } = await env.db.query(`SELECT payload FROM jobs WHERE id = $1`, [res.body.job.id]);
    assert.equal(rows[0].payload.letter_id, letterId);
    const letter = await alice.get(`/api/projects/${projectId}/letters/${letterId}`);
    assert.equal(letter.body.to_party, 'contractor');
    assert.equal(letter.body.to_name, 'Road Builders Ltd');
    assert.equal(letter.body.signatory_designation, 'Team Leader');
    assert.equal(letter.body.job.status, 'waiting');
    const twice = await alice.post(`/api/projects/${projectId}/letters/${letterId}/redraft`).set(H).send({});
    assert.equal(twice.status, 400);
  });

  test('editing keeps every version; approve; issue gives the next number', async () => {
    // Pretend the worker wrote version 1.
    await env.db.query(`UPDATE jobs SET status = 'done' WHERE type = 'draft_letter'`);
    await env.db.query(`INSERT INTO letter_versions (letter_id, version_no, body, made_by_ai) VALUES ($1, 1, 'AI text', true)`, [letterId]);
    const edit = await alice.patch(`/api/projects/${projectId}/letters/${letterId}`).set(H)
      .send({ body: 'Edited text.\n\nSecond paragraph.', subject: 'Revised programme', references: ['Your letter RBL/SS/101'] });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.version_no, 2);
    assert.equal(edit.body.versions.length, 2);
    assert.equal(edit.body.references[0].reference_text, 'Your letter RBL/SS/101');

    assert.equal((await alice.post(`/api/projects/${projectId}/letters/${letterId}/issue`).set(H).send({})).status, 400);
    const approved = await alice.post(`/api/projects/${projectId}/letters/${letterId}/approve`).set(H).send({});
    assert.equal(approved.body.status, 'approved');
    const issued = await alice.post(`/api/projects/${projectId}/letters/${letterId}/issue`).set(H).send({ letter_date: '2024-01-15' });
    assert.equal(issued.status, 200);
    assert.equal(issued.body.status, 'issued');
    assert.equal(issued.body.letter_no, 'SS/AE/001');
    assert.equal(issued.body.letter_date, '2024-01-15');
    const locked = await alice.patch(`/api/projects/${projectId}/letters/${letterId}`).set(H).send({ subject: 'x' });
    assert.equal(locked.status, 400);
    assert.equal((await alice.delete(`/api/projects/${projectId}/letters/${letterId}`).set(H)).status, 400);
  });

  test('a hand-written letter cannot take a used number', async () => {
    const res = await alice.post(`/api/projects/${projectId}/letters`).set(H)
      .send({ draft_with_ai: false, to_party: 'contractor', subject: 'Site visit', body: 'We will visit on [____].' });
    assert.equal(res.status, 201);
    await alice.post(`/api/projects/${projectId}/letters/${res.body.id}/approve`).set(H).send({});
    const clash = await alice.post(`/api/projects/${projectId}/letters/${res.body.id}/issue`).set(H).send({ letter_no: 'SS/AE/001' });
    assert.equal(clash.status, 409);
    assert.equal((await alice.get(`/api/projects/${projectId}/letters/next-number`)).body.letter_no, 'SS/AE/002');
  });

  test('Word file and register', async () => {
    const word = await alice.get(`/api/projects/${projectId}/letters/${letterId}/word`).buffer(true)
      .parse((res, cb) => { const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => cb(null, Buffer.concat(parts))); });
    assert.equal(word.status, 200);
    assert.equal(word.body.subarray(0, 2).toString(), 'PK'); // a .docx is a zip file
    assert.match(word.headers['content-disposition'], /SS_AE_001\.docx/);

    const register = await alice.get(`/api/projects/${projectId}/letters`);
    assert.equal(register.body[0].letter_no, 'SS/AE/001');
    const csv = await alice.get(`/api/projects/${projectId}/letters/register.csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.text, /SS\/AE\/001/);
    assert.match(csv.text, /RBL\/SS\/101/);
  });

  test('other people cannot see letters', async () => {
    assert.equal((await bob.get(`/api/projects/${projectId}/letters`)).status, 404);
    assert.equal((await bob.get(`/api/projects/${projectId}/letters/${letterId}/word`)).status, 404);
    assert.equal((await bob.get(`/api/projects/${projectId}/incoming/${incomingId}`)).status, 404);
  });
});
