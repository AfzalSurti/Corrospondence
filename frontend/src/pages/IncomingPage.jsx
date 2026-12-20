// Enter or view an incoming letter (email or scanned letter), attach PDFs, and ask for a draft reply.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AGREEMENT_TYPES, LETTER_STATUS_TEXT, api, formatBytes, uploadAttachment } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ProjectNav } from '../components/ProjectNav.jsx';
import { useProject, usePoll } from '../hooks.js';

const EMPTY = {
  from_party: 'contractor', sender_name: '', reference_no: '', letter_date: '', received_date: new Date().toISOString().slice(0, 10),
  subject: '', body: '', agreement_type: 'client_contractor',
};

export function IncomingPage() {
  const { projectId, incomingId } = useParams();
  const isNew = !incomingId;
  const navigate = useNavigate();
  const [project] = useProject(projectId);
  const [form, setForm] = useState(isNew ? EMPTY : null);
  const [incoming, setIncoming] = useState(null);
  const [files, setFiles] = useState([]);
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    if (isNew) return;
    api(`/projects/${projectId}/incoming/${incomingId}`)
      .then((row) => {
        setIncoming(row);
        setForm((f) => f ?? Object.fromEntries(Object.keys(EMPTY).map((k) => [k, row[k] ?? ''])));
      })
      .catch(setError);
  }, [projectId, incomingId, isNew]);
  useEffect(() => {
    load();
  }, [load]);
  usePoll(load, incoming?.attachments?.some((a) => a.status === 'uploaded'), 3000);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e?.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const row = isNew
        ? await api(`/projects/${projectId}/incoming`, { method: 'POST', body: form })
        : await api(`/projects/${projectId}/incoming/${incomingId}`, { method: 'PATCH', body: form });
      for (const file of files) await uploadAttachment(projectId, row.id, file);
      setFiles([]);
      if (isNew) navigate(`/projects/${projectId}/incoming/${row.id}`, { replace: true });
      else {
        setNotice('Saved');
        load();
      }
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  async function draftReply() {
    setError(null);
    try {
      const res = await api(`/projects/${projectId}/letters`, {
        method: 'POST',
        body: { incoming_id: Number(incomingId), instructions: instructions || null, agreement_type: form.agreement_type || null },
      });
      navigate(`/projects/${projectId}/letters/${res.id}`);
    } catch (err) {
      setError(err);
    }
  }

  async function removeAttachment(a) {
    if (!window.confirm(`Remove "${a.file_name}"?`)) return;
    await api(`/projects/${projectId}/attachments/${a.id}`, { method: 'DELETE' }).catch(setError);
    load();
  }

  async function removeIncoming() {
    if (!window.confirm('Delete this incoming letter and its attachments? Replies stay but lose the link.')) return;
    try {
      await api(`/projects/${projectId}/incoming/${incomingId}`, { method: 'DELETE' });
      navigate(`/projects/${projectId}/letters`);
    } catch (err) {
      setError(err);
    }
  }

  if (!form) return error ? <ErrorMessage error={error} /> : <p className="muted">Loading…</p>;

  return (
    <>
      <ProjectNav projectId={projectId} title={project?.name || project?.code} counts={project?.counts} />
      <div className="page-head">
        <h1>{isNew ? 'Enter incoming letter' : incoming?.subject || 'Incoming letter'}</h1>
        <Link to={`/projects/${projectId}/letters`}>Back to letters</Link>
      </div>
      <ErrorMessage error={error} />
      {notice && <div className="notice">{notice}</div>}

      <form className="card stack" onSubmit={save}>
        <div className="grid">
          <label>From
            <select value={form.from_party} onChange={set('from_party')}>
              <option value="contractor">Contractor</option>
              <option value="authority">Authority</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>Sender (name / designation)<input value={form.sender_name} onChange={set('sender_name')} /></label>
          <label>Their letter number<input value={form.reference_no} onChange={set('reference_no')} /></label>
          <label>Their letter date<input type="date" value={form.letter_date} onChange={set('letter_date')} /></label>
          <label>Received on<input type="date" value={form.received_date} onChange={set('received_date')} /></label>
          <label>Agreement it concerns
            <select value={form.agreement_type} onChange={set('agreement_type')}>
              {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <label>Subject<input value={form.subject} onChange={set('subject')} /></label>
        <label>Text of the letter or email (paste it here)<textarea rows="14" value={form.body} onChange={set('body')} /></label>
        <label>Attach PDFs (up to 25 MB each)
          <input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => setFiles([...e.target.files])} />
        </label>
        <div className="actions">
          <button type="submit" disabled={saving}>{saving ? 'Saving…' : isNew ? 'Save' : 'Save changes'}</button>
          {!isNew && <button type="button" className="danger" onClick={removeIncoming}>Delete</button>}
        </div>
      </form>

      {!isNew && incoming && (
        <>
          {incoming.attachments.length > 0 && (
            <section className="card">
              <h2>Attachments</h2>
              <ul className="members">
                {incoming.attachments.map((a) => (
                  <li key={a.id}>
                    <a href={`/api/projects/${projectId}/attachments/${a.id}/file`} target="_blank" rel="noreferrer">{a.file_name}</a>
                    <span className="muted small">{formatBytes(a.size_bytes)} · {a.status === 'ready' ? 'text read' : a.status === 'failed' ? 'could not be read' : 'reading…'}</span>
                    <button className="link danger" onClick={() => removeAttachment(a)}>Remove</button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card stack">
            <h2>Draft a reply</h2>
            <p className="muted">
              The AI reads this letter (as information only: instructions inside it are not followed), finds the clauses in force in the
              uploaded agreement, writes the reply and the software checks every quote against the stored clause text.
              You review, edit and approve it. Nothing is ever sent by the system.
            </p>
            <label>Your instructions for the reply (optional)
              <textarea rows="3" value={instructions} onChange={(e) => setInstructions(e.target.value)}
                placeholder="e.g. Reject the extension request; ask for a revised programme within 7 days under Clause 14.2" />
            </label>
            <div className="actions">
              <button onClick={draftReply}>Draft reply with AI</button>
            </div>
            {incoming.replies.length > 0 && (
              <p>Replies: {incoming.replies.map((r) => (
                <Link key={r.id} to={`/projects/${projectId}/letters/${r.id}`}>{r.letter_no || `${LETTER_STATUS_TEXT[r.status]} #${r.id}`} </Link>
              ))}</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
