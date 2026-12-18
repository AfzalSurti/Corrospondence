// One project: its details, its agreement files (with upload), and for the admin its members.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AGREEMENT_TYPES, api, formatBytes, formatDateTime, uploadPdf } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

const STATUS_TEXT = {
  uploaded: 'Uploaded – waiting to be read',
  reading: 'Being read…',
  ready: 'Read',
  failed: 'Reading failed',
};

export function ProjectPage() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);

  const reload = useCallback(() => api(`/projects/${projectId}`).then(setProject).catch(setError), [projectId]);
  useEffect(() => {
    reload();
  }, [reload]);

  if (!project) return error ? <ErrorMessage error={error} /> : <p className="muted">Loading…</p>;

  async function deleteProject() {
    const label = project.name || project.code || `project ${project.id}`;
    if (!window.confirm(`Delete "${label}" with all its files and records? This cannot be undone.`)) return;
    try {
      await api(`/projects/${projectId}`, { method: 'DELETE' });
      navigate('/');
    } catch (err) {
      setError(err);
    }
  }

  const p = project;
  const rows = [
    ['Code', p.code], ['Name of work', p.name_of_work], ['NH', p.nh_no], ['State', p.state],
    ['Chainage', p.chainage_from || p.chainage_to ? `${p.chainage_from ?? '?'} to ${p.chainage_to ?? '?'}` : null],
    ['Length', p.length_km && `${p.length_km} km`], ['Contract type', p.contract_type],
    ['Contract price', p.contract_price && `Rs. ${Number(p.contract_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`],
    ['Construction period', p.construction_months && `${p.construction_months} months`],
    ['Defect liability', p.defect_liability_months && `${p.defect_liability_months} months`],
    ['Retention', p.retention_percent && `${p.retention_percent}%`],
    ['Authority', p.parties.authority?.name], ['Contractor', p.parties.contractor?.name],
    ['Our firm', p.parties.ae_firm?.name],
  ];

  return (
    <>
      <div className="page-head">
        <h1>{p.name || p.code || `Project ${p.id}`}</h1>
        <div className="actions">
          <Link className="button secondary" to={`/projects/${p.id}/edit`}>Edit details</Link>
          {p.can_delete && <button className="danger" onClick={deleteProject}>Delete project</button>}
        </div>
      </div>
      <ErrorMessage error={error} />

      <section className="card">
        <h2>Details</h2>
        <dl className="details">
          {rows.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value || <span className="muted">—</span>}</dd></div>
          ))}
        </dl>
      </section>

      {Object.entries(AGREEMENT_TYPES).map(([type, title]) => (
        <AgreementSection
          key={type}
          projectId={p.id}
          type={type}
          title={title}
          documents={p.agreements.find((a) => a.type === type)?.documents ?? []}
          onChange={reload}
        />
      ))}

      {user.role === 'admin' ? (
        <MembersSection projectId={p.id} />
      ) : (
        <section className="card">
          <h2>People on this project</h2>
          <p>{p.members.map((m) => m.name).join(', ')}</p>
        </section>
      )}
    </>
  );
}

function AgreementSection({ projectId, type, title, documents, onChange }) {
  const [file, setFile] = useState(null);
  const [volume, setVolume] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [inputKey, setInputKey] = useState(0);

  async function upload(e) {
    e.preventDefault();
    if (!file) return;
    setError(null);
    setProgress(0);
    try {
      await uploadPdf(projectId, file, { agreementType: type, volumeNo: volume ? Number(volume) : null, onProgress: setProgress });
      setFile(null);
      setVolume('');
      setInputKey((k) => k + 1); // clears the file box
      onChange();
    } catch (err) {
      setError(err);
    } finally {
      setProgress(null);
    }
  }

  async function remove(doc) {
    if (!window.confirm(`Delete "${doc.file_name}"? This cannot be undone.`)) return;
    try {
      await api(`/projects/${projectId}/documents/${doc.id}`, { method: 'DELETE' });
      onChange();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card">
      <h2>{title}</h2>
      {documents.length === 0 ? (
        <p className="muted">No files yet. Upload each volume of the agreement as a PDF.</p>
      ) : (
        <table>
          <thead><tr><th>Vol.</th><th>File</th><th>Size</th><th>Pages</th><th>Status</th><th>Uploaded</th><th></th></tr></thead>
          <tbody>
            {documents.map((d) => (
              <tr key={d.id}>
                <td>{d.volume_no ?? '—'}</td>
                <td><a href={`/api/projects/${projectId}/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.file_name}</a></td>
                <td>{formatBytes(d.size_bytes)}</td>
                <td>{d.page_count ?? '—'}</td>
                <td>{STATUS_TEXT[d.status] ?? d.status}</td>
                <td>{formatDateTime(d.created_at)}</td>
                <td><button className="link danger" onClick={() => remove(d)}>Delete</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="upload" onSubmit={upload}>
        <input key={inputKey} type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files[0] ?? null)} disabled={progress !== null} />
        <label className="inline">
          Volume
          <input type="number" min="1" max="99" value={volume} onChange={(e) => setVolume(e.target.value)} disabled={progress !== null} />
        </label>
        <button type="submit" disabled={!file || progress !== null}>Upload</button>
        {progress !== null && (
          <span className="progress">
            <progress value={progress} max="1" /> {Math.round(progress * 100)}%
            {progress === 1 && ' – checking file…'}
          </span>
        )}
      </form>
      <ErrorMessage error={error} />
    </section>
  );
}

function MembersSection({ projectId }) {
  const [members, setMembers] = useState([]);
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState(null);

  const reload = useCallback(() => {
    Promise.all([api(`/admin/projects/${projectId}/members`), api('/admin/users')])
      .then(([m, u]) => {
        setMembers(m);
        setUsers(u);
      })
      .catch(setError);
  }, [projectId]);
  useEffect(() => {
    reload();
  }, [reload]);

  const others = users.filter((u) => u.is_active && !members.some((m) => m.id === u.id));

  async function add(e) {
    e.preventDefault();
    if (!selected) return;
    try {
      await api(`/admin/projects/${projectId}/members`, { method: 'POST', body: { user_id: Number(selected) } });
      setSelected('');
      reload();
    } catch (err) {
      setError(err);
    }
  }

  async function remove(member) {
    if (!window.confirm(`Remove ${member.name} from this project?`)) return;
    try {
      await api(`/admin/projects/${projectId}/members/${member.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card">
      <h2>People on this project</h2>
      <ul className="members">
        {members.map((m) => (
          <li key={m.id}>
            {m.name} <span className="muted">{m.email}</span>
            <button className="link danger" onClick={() => remove(m)}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="upload" onSubmit={add}>
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Add a person…</option>
          {others.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
        </select>
        <button type="submit" disabled={!selected}>Add</button>
      </form>
      <ErrorMessage error={error} />
    </section>
  );
}
