// One project: what to do next, its agreement files (with upload), its details and its people.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AGREEMENT_TYPES, api, formatBytes, formatDate, formatDateTime, projectName } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Icon, Loading, Menu, PageHead, Progress, useDialogs } from '../components/ui.jsx';
import { useProject, usePoll } from '../hooks.js';
import { addUpload, cancelUpload, onUploaded, retryUpload, setUploadVolume, uploadText, useUploads } from '../uploads.js';

const READING_JOBS = ['read_document', 'split_clauses'];
const isActive = (job) => ['waiting', 'running'].includes(job?.status);

export function ProjectPage() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const { confirm, toast } = useDialogs();
  const navigate = useNavigate();
  const [project, reloadProject, loadError] = useProject();
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState(null);

  const reload = useCallback(() => {
    reloadProject();
    api(`/projects/${projectId}/jobs`).then(setJobs).catch(() => {});
  }, [projectId, reloadProject]);
  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => onUploaded((file) => String(file.projectId) === projectId && reload()), [projectId, reload]);
  // While a file is being read, refresh every few seconds to show progress.
  usePoll(reload, jobs.some((j) => isActive(j) && READING_JOBS.includes(j.type)), 4000);

  if (!project) return loadError ? <ErrorMessage error={loadError} /> : <Loading />;
  const p = project;

  async function deleteProject() {
    if (!(await confirm({
      title: `Delete “${projectName(p)}”?`,
      text: 'All its agreements, clauses and letters are deleted too. This cannot be undone.',
      action: 'Delete project', danger: true,
    }))) return;
    try {
      await api(`/projects/${projectId}`, { method: 'DELETE' });
      toast('Project deleted');
      navigate('/');
    } catch (err) {
      setError(err);
    }
  }

  const facts = [
    ['Name of work', p.name_of_work],
    ['Authority', p.parties.authority?.name], ['Contractor', p.parties.contractor?.name], ['Our firm', p.parties.ae_firm?.name],
    ['Chainage', (p.chainage_from || p.chainage_to) && `${p.chainage_from ?? '?'} to ${p.chainage_to ?? '?'}`],
    ['Length', p.length_km && `${Number(p.length_km)} km`],
    ['Contract type', p.contract_type],
    ['Contract price', p.contract_price && `Rs. ${Number(p.contract_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`],
    ['Construction period', p.construction_months && `${p.construction_months} months`],
    ['Defect liability', p.defect_liability_months && `${p.defect_liability_months} months`],
    ['Retention', p.retention_percent && `${Number(p.retention_percent)}%`],
    ...p.dates.filter((d) => d.date).map((d) => [
      `${{ loa: 'Letter of award', agreement: 'Agreement', commencement: 'Commencement' }[d.kind]} (${d.agreement_type === 'client_ae' ? 'AE' : 'contractor'})`,
      `${formatDate(d.date)}${d.reference_no ? `, ${d.reference_no}` : ''}`,
    ]),
  ].filter(([, value]) => value);

  return (
    <>
      <PageHead title={projectName(p)} back={{ to: '/', label: 'Projects' }}
        intro={[p.code !== projectName(p) && p.code, p.nh_no, p.state].filter(Boolean).join(' · ')}>
        <Link className="button" to={`/projects/${p.id}/incoming/new`}><Icon name="mail" />Reply to a letter</Link>
        <Link className="button secondary" to={`/projects/${p.id}/edit`}><Icon name="pen" />Edit details</Link>
        <Menu items={[p.can_delete && { label: 'Delete project', danger: true, onClick: deleteProject }]} />
      </PageHead>
      <ErrorMessage error={error} />
      <Steps project={p} />

      <div className="split">
        <div>
          {Object.entries(AGREEMENT_TYPES).map(([type, title]) => (
            <AgreementSection key={type} projectId={p.id} projectName={projectName(p)} type={type} title={title} jobs={jobs} onChange={reload}
              documents={p.agreements.find((a) => a.type === type)?.documents ?? []} />
          ))}
        </div>
        <div>
          <section className="card">
            <h2 style={{ marginBottom: 14 }}>Details</h2>
            {facts.length > 0
              ? <dl className="facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
              : <p className="muted">No details entered yet. <Link to={`/projects/${p.id}/edit`}>Add them</Link> so letters are addressed correctly.</p>}
          </section>
          {user.role === 'admin' ? <MembersSection projectId={p.id} /> : (
            <section className="card">
              <h2 style={{ marginBottom: 8 }}>People</h2>
              <ul className="people">{p.members.map((m) => <li key={m.id}>{m.name}</li>)}</ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}

// The order of work, and how far this project has got. The first step not done is highlighted.
function Steps({ project: p }) {
  const base = `/projects/${p.id}`;
  const docs = p.agreements.flatMap((a) => a.documents);
  const { clauses, pending_changes: pending, incoming, open_letters: open, issued_letters: issued } = p.counts;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const steps = [
    { title: 'Upload agreements', to: base, done: docs.length > 0, text: docs.length ? plural(docs.length, 'file') : 'Add the PDFs below' },
    { title: 'Check clause changes', to: `${base}/changes`, done: clauses > 0 && pending === 0, text: pending ? `${pending} to check` : clauses ? 'All checked' : 'After the files are read' },
    { title: 'Enter a letter', to: incoming ? `${base}/letters` : `${base}/incoming/new`, done: incoming > 0, text: incoming ? `${incoming} received` : 'Paste an email or letter' },
    { title: 'Review and issue', to: `${base}/letters`, done: issued > 0 && open === 0, text: open || issued ? `${open} open, ${issued} issued` : 'The AI writes a draft reply' },
  ];
  const now = steps.findIndex((s) => !s.done);
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={s.title}>
          <Link to={s.to} aria-current={i === now ? 'step' : undefined}>
            <span className={`dot ${s.done ? 'done' : i === now ? 'now' : ''}`}>{s.done ? <Icon name="check" size={16} /> : null}</span>
            <strong>{s.title}</strong>
            <span>{s.text}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

const jobFor = (jobs, doc) => jobs.find((j) => READING_JOBS.includes(j.type) && Number(j.payload?.document_id) === doc.id);

function AgreementSection({ projectId, projectName: name, type, title, documents, jobs, onChange }) {
  const { confirm } = useDialogs();
  const uploads = useUploads().filter((u) => u.projectId === projectId && u.type === type);
  const [over, setOver] = useState(false);
  const [error, setError] = useState(null);

  // Every chosen file joins the line at once; more can be added while others are being sent.
  function choose(files) {
    const chosen = [...files];
    const wrong = chosen.filter((f) => !/\.pdf$/i.test(f.name) || f.size === 0);
    setError(wrong.length ? new Error(`Only PDF files can be uploaded. Not added: ${wrong.map((f) => f.name).join(', ')}`) : null);
    for (const file of chosen) if (!wrong.includes(file)) addUpload({ projectId, projectName: name, type, file });
  }

  async function setVolume(doc) {
    const value = await confirm({ title: 'Volume number', text: doc.file_name, action: 'Save', input: { label: 'Volume (1 to 99)', type: 'number', min: 1, max: 99, value: doc.volume_no ?? '' } });
    if (!value) return;
    try {
      await api(`/projects/${projectId}/documents/${doc.id}`, { method: 'PATCH', body: { volume_no: Number(value) } });
      onChange();
    } catch (err) {
      setError(err);
    }
  }

  async function readAgain(doc, onlyClauses) {
    if (!(await confirm({
      title: onlyClauses ? 'Find the clauses again?' : 'Read the whole file again?',
      text: `${doc.file_name}: ${onlyClauses ? 'uses the page text already stored.' : 'scanned pages can take a long time.'} Clauses you corrected by hand are kept.`,
      action: onlyClauses ? 'Find clauses' : 'Read again',
    }))) return;
    try {
      await api(`/projects/${projectId}/documents/${doc.id}/read`, { method: 'POST', body: { only_clauses: onlyClauses } });
      onChange();
    } catch (err) {
      setError(err);
    }
  }

  async function remove(doc) {
    if (!(await confirm({ title: 'Delete this file?', text: `“${doc.file_name}” and the clauses read from it are deleted. This cannot be undone.`, action: 'Delete file', danger: true }))) return;
    try {
      await api(`/projects/${projectId}/documents/${doc.id}`, { method: 'DELETE' });
      onChange();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card">
      <div className="card-head"><h2>{title}</h2></div>
      {documents.map((d) => (
        <Document key={d.id} projectId={projectId} type={type} doc={d}
          job={jobFor(jobs, d)}
          onRead={readAgain} onRemove={remove} onVolume={setVolume} />
      ))}
      {uploads.map((u) => <Uploading key={u.id} item={u} />)}
      <label className={`drop ${over ? 'over' : ''}`} style={{ marginTop: documents.length + uploads.length ? 14 : 0 }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files); }}>
        <Icon name="upload" size={28} />
        <span>
          <strong>{documents.length + uploads.length ? 'Add more volumes' : 'Upload the agreement'}</strong>
          <span className="muted">Drop PDFs here or click to choose. You can pick all volumes together.</span>
        </span>
        <input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => { choose(e.target.files); e.target.value = ''; }} />
      </label>
      {(uploads.length > 0 || documents.some((d) => isActive(jobFor(jobs, d)))) && (
        <p className="hint" style={{ marginTop: 10 }}>
          {uploads.length > 0
            ? 'You can use the other pages meanwhile. Keep the website open until the upload is finished; if it closes, the upload continues next time you open it here.'
            : 'Reading happens on the server. You can close the website; it goes on by itself.'}
        </p>
      )}
      {error && <div style={{ marginTop: 12 }}><ErrorMessage error={error} /></div>}
    </section>
  );
}

// A file on its way to the server.
function Uploading({ item: u }) {
  const { confirm } = useDialogs();
  const failed = u.status === 'error';
  async function cancel() {
    if (failed || (await confirm({ title: 'Stop this upload?', text: `“${u.name}” is not added to the project.`, action: 'Stop upload', danger: true }))) cancelUpload(u.id);
  }
  return (
    <div className="doc">
      <Icon name="upload" />
      <div>
        <strong>{u.name}</strong>
        {failed ? (
          <>
            <p className="danger-text small">{u.message}</p>
            <button type="button" className="link" onClick={() => retryUpload(u.id)}>Try again</button>
          </>
        ) : <Progress value={u.sent} max={u.size}>{uploadText(u)}</Progress>}
      </div>
      <div className="doc-side">
        {!failed && u.status !== 'checking' && (
          <label className="inline">Volume
            <input type="number" min="1" max="99" value={u.volume ?? ''}
              onChange={(e) => setUploadVolume(u.id, e.target.value ? Math.min(99, Math.max(1, Math.trunc(Number(e.target.value)))) : null)} />
          </label>
        )}
        <button type="button" className="icon-button" aria-label={`Stop uploading ${u.name}`} title={failed ? 'Remove' : 'Stop'} onClick={cancel}><Icon name="close" size={18} /></button>
      </div>
    </div>
  );
}

function Document({ projectId, type, doc: d, job, onRead, onRemove, onVolume }) {
  const finished = ['ready', 'failed'].includes(d.status);
  return (
    <div className="doc">
      <Icon name="file" />
      <div>
        <a href={`/api/projects/${projectId}/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.file_name}</a>
        <div className="meta">
          {!isActive(job) && d.status === 'ready' && <span className="status good">Read</span>}
          {!isActive(job) && d.status === 'failed' && <span className="status bad">Reading failed</span>}
          {!isActive(job) && !finished && <span className="status wait">Waiting to be read</span>}
          {d.volume_no && <span>Volume {d.volume_no}</span>}
          {d.page_count && <span>{d.page_count} pages</span>}
          {d.status === 'ready' && <Link to={`/projects/${projectId}/clauses?document_id=${d.id}&agreement_type=${type}`}>{d.clause_count} clauses</Link>}
          {Number(d.ocr_pages) > 0 && <span>{d.ocr_pages} scanned</span>}
          <span>{formatBytes(d.size_bytes)}</span>
          <span>{formatDateTime(d.created_at).split(',')[0]}</span>
        </div>
        {isActive(job) && <Progress value={job.progress}>{job.status === 'waiting' ? 'Waiting to be read' : job.message || 'Reading…'}</Progress>}
        {!isActive(job) && d.status === 'failed' && d.error && <p className="danger-text small">{d.error.slice(0, 200)}</p>}
      </div>
      <Menu label={`Actions for ${d.file_name}`} items={[
        { label: 'Change volume number', onClick: () => onVolume(d) },
        finished && { label: 'Find clauses again', onClick: () => onRead(d, true) },
        finished && { label: 'Read whole file again', onClick: () => onRead(d, false) },
        { label: 'Delete file', danger: true, onClick: () => onRemove(d) },
      ]} />
    </div>
  );
}

function MembersSection({ projectId }) {
  const { confirm } = useDialogs();
  const [members, setMembers] = useState([]);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);

  const reload = useCallback(() => {
    Promise.all([api(`/admin/projects/${projectId}/members`), api('/admin/users')])
      .then(([m, u]) => {
        setMembers(m);
        setUsers(u);
        setError(null);
      })
      .catch(setError);
  }, [projectId]);
  useEffect(() => {
    reload();
  }, [reload]);

  const others = users.filter((u) => u.is_active && !members.some((m) => m.id === u.id));

  async function add(e) {
    e.preventDefault();
    const userId = Number(new FormData(e.currentTarget).get('user'));
    if (!userId) return;
    try {
      await api(`/admin/projects/${projectId}/members`, { method: 'POST', body: { user_id: userId } });
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function remove(member) {
    if (!(await confirm({ title: `Remove ${member.name}?`, text: 'They will no longer see this project. Their work stays.', action: 'Remove', danger: true }))) return;
    try {
      await api(`/admin/projects/${projectId}/members/${member.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card">
      <h2 style={{ marginBottom: 8 }}>People</h2>
      <ul className="people">
        {members.map((m) => (
          <li key={m.id}>
            <span>{m.name}<br /><span className="muted small">{m.email}</span></span>
            <button className="icon-button" aria-label={`Remove ${m.name}`} title="Remove" onClick={() => remove(m)}><Icon name="close" size={18} /></button>
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <form className="toolbar" style={{ marginTop: 10, flexWrap: 'nowrap' }} onSubmit={add} key={members.length}>
          <select name="user" aria-label="Person to add" defaultValue="" required style={{ flex: 1 }}>
            <option value="" disabled>Add a person</option>
            {others.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
          </select>
          <button type="submit" className="secondary">Add</button>
        </form>
      )}
      <ErrorMessage error={error} />
    </section>
  );
}
