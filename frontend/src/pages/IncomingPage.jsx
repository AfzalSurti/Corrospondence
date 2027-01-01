// Enter or view an incoming letter (email or scanned letter), attach PDFs, and ask for a draft reply.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AGREEMENT_TYPES, ATTACHMENT_TYPES, LETTER_STATUS_TEXT, api, formatBytes, today, uploadAttachment } from '../api.js';
import { ReplyBy } from '../components/Deadlines.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ReferenceFiles } from '../components/ReferenceFiles.jsx';
import { Icon, Loading, Menu, PageHead, useDialogs } from '../components/ui.jsx';
import { clearDraft, readDraft, useApi, useKeepDraft, useProject, usePoll, useUnsavedWarning } from '../hooks.js';

const emptyForm = () => ({
  from_party: 'contractor', sender_name: '', reference_no: '', letter_date: '', received_date: today(),
  subject: '', body: '', agreement_type: 'client_contractor',
});

export function IncomingPage() {
  const { projectId, incomingId } = useParams();
  const isNew = !incomingId;
  const navigate = useNavigate();
  const { confirm, toast } = useDialogs();
  const [, reloadProject] = useProject();
  const draftName = `incoming-${projectId}-${incomingId ?? 'new'}`;
  const [base, setBase] = useState(isNew ? 'new' : undefined); // the saved values, as text
  const [form, setForm] = useState(() => (isNew ? readDraft(draftName, 'new') ?? emptyForm() : null));
  const [incoming, setIncoming] = useState(null);
  const [files, setFiles] = useState([]);
  const [deadlines, reloadDeadlines] = useApi(isNew ? null : `/projects/${projectId}/deadlines?incoming_id=${incomingId}`);
  const [instructions, setInstructions] = useState('');
  const [saving, setSaving] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false); // reference files on their way
  const [touched, setTouched] = useState(() => isNew && Boolean(readDraft(draftName, 'new')));
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    if (isNew) return;
    api(`/projects/${projectId}/incoming/${incomingId}`)
      .then((row) => {
        setIncoming(row);
        const saved = Object.fromEntries(Object.keys(emptyForm()).map((k) => [k, row[k] ?? '']));
        const text = JSON.stringify(saved);
        const draft = readDraft(draftName, text);
        setBase(text);
        setForm((f) => f ?? draft ?? saved);
        if (draft) setTouched(true);
      })
      .catch(setError);
  }, [projectId, incomingId, isNew, draftName]);
  useEffect(() => {
    load();
  }, [load]);
  usePoll(load, incoming?.attachments?.some((a) => a.status === 'uploaded'), 3000);

  const dirty = touched || files.length > 0;
  useUnsavedWarning(dirty);
  useKeepDraft(draftName, base, form, touched);
  const set = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
    setTouched(true);
  };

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
      setTouched(false);
      clearDraft(draftName);
      reloadProject();
      toast('Saved');
      if (isNew) navigate(`/projects/${projectId}/incoming/${row.id}`, { replace: true });
      else load();
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setForm(isNew ? emptyForm() : JSON.parse(base));
    setFiles([]);
    setTouched(false);
  }

  async function draftReply() {
    setError(null);
    setDrafting(true);
    // The AI reads the stored letter, so unsaved changes are saved first.
    if (dirty && !(await save())) return setDrafting(false);
    try {
      const res = await api(`/projects/${projectId}/letters`, {
        method: 'POST',
        body: { incoming_id: Number(incomingId), instructions: instructions || null, agreement_type: form.agreement_type || null },
      });
      navigate(`/projects/${projectId}/letters/${res.id}`);
    } catch (err) {
      setError(err);
      setDrafting(false);
    }
  }

  async function removeAttachment(a) {
    if (!(await confirm({ title: 'Remove this attachment?', text: a.file_name, action: 'Remove', danger: true }))) return;
    await api(`/projects/${projectId}/attachments/${a.id}`, { method: 'DELETE' }).catch(setError);
    load();
  }

  async function removeIncoming() {
    if (!(await confirm({ title: 'Delete this received letter?', text: 'Its attachments and deadlines are deleted too. Replies stay but lose the link.', action: 'Delete', danger: true }))) return;
    try {
      await api(`/projects/${projectId}/incoming/${incomingId}`, { method: 'DELETE' });
      navigate(`/projects/${projectId}/letters`);
    } catch (err) {
      setError(err);
    }
  }

  if (!form) return error ? <ErrorMessage error={error} /> : <Loading />;

  const attachments = incoming?.attachments.filter((a) => !a.is_reference) ?? [];
  const reply = (
    <section className="card stack">
      <h2>Draft a reply</h2>
      {isNew ? <p className="muted">Save the letter first. Then add reference files and your instructions, and the AI writes a draft reply.</p> : (
        <>
          <label>Your instructions (optional)
            <textarea rows="5" value={instructions} onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Reject the extension request; ask for a revised programme within 7 days under Clause 14.2" />
          </label>
          <ReferenceFiles projectId={projectId} incomingId={incomingId} onBusy={setSending} />
          <button onClick={draftReply} disabled={drafting || saving || sending}><Icon name="spark" />{drafting ? 'Starting…' : dirty ? 'Save and draft reply' : 'Draft reply with AI'}</button>
          <p className="hint">Every quote is checked against the stored clause text. You review and approve the letter; nothing is sent until you press Send.</p>
          {incoming?.replies.length > 0 && (
            <div>
              <h3 style={{ marginBottom: 6 }}>Replies</h3>
              <ul className="people">{incoming.replies.map((r) => (
                <li key={r.id}><Link to={`/projects/${projectId}/letters/${r.id}`}>{r.letter_no || r.subject || `Letter ${r.id}`}</Link><span className={`status ${r.status}`}>{LETTER_STATUS_TEXT[r.status]}</span></li>
              ))}</ul>
            </div>
          )}
        </>
      )}
    </section>
  );

  return (
    <>
      <PageHead title={isNew ? 'Enter a received letter' : incoming?.subject || 'Received letter'}
        back={{ to: `/projects/${projectId}/letters`, label: 'Letters' }}>
        {!isNew && <Menu items={[{ label: 'Delete received letter', danger: true, onClick: removeIncoming }]} />}
      </PageHead>
      <ErrorMessage error={error} />
      {incoming?.mail_message_id && !incoming.replies.length && (
        <div className="note"><Icon name="mail" /><div>Brought in from Gmail ({incoming.mail_from}). Check the sender, letter number and dates before you draft the reply.</div></div>
      )}
      <div className="split">
        <form className="card stack" onSubmit={save}>
          <label>Letter or email text
            <textarea rows="13" value={form.body} onChange={set('body')} placeholder="Paste the whole letter or email here" autoFocus={isNew} />
          </label>
          <label>Subject<input value={form.subject} onChange={set('subject')} /></label>
          <div className="grid">
            <label>From
              <select value={form.from_party} onChange={set('from_party')}>
                {!form.from_party && <option value="">Choose</option>}
                <option value="contractor">Contractor</option>
                <option value="authority">Authority</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Agreement it concerns
              <select value={form.agreement_type} onChange={set('agreement_type')}>
                {!form.agreement_type && <option value="">Choose</option>}
                {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
          <div className="grid">
            <label>Sender<input value={form.sender_name} onChange={set('sender_name')} placeholder="Name or designation" /></label>
            <label>Their letter number<input value={form.reference_no} onChange={set('reference_no')} /></label>
          </div>
          <div className="grid">
            <label>Their letter date<input type="date" value={form.letter_date} onChange={set('letter_date')} /></label>
            <label>Received on<input type="date" value={form.received_date} onChange={set('received_date')} /></label>
          </div>
          {attachments.length > 0 && (
            <div>
              <h3>Attachments</h3>
              <ul className="people">
                {attachments.map((a) => (
                  <li key={a.id}>
                    <span>
                      <a href={`/api/projects/${projectId}/attachments/${a.id}/file`} target="_blank" rel="noreferrer">{a.file_name}</a><br />
                      <span className="muted small">{formatBytes(a.size_bytes)}, {a.status === 'ready' ? 'text read' : a.status === 'failed' ? 'could not be read' : 'reading…'}</span>
                    </span>
                    <button type="button" className="icon-button" aria-label={`Remove ${a.file_name}`} title="Remove" onClick={() => removeAttachment(a)}><Icon name="close" size={18} /></button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="drop">
            <Icon name="upload" size={26} />
            <span>
              <strong>{files.length ? files.map((f) => f.name).join(', ') : 'Attach files'}</strong>
              <span className="muted">{files.length ? 'Added when you save' : 'PDF, Word, Excel or photo, up to 25 MB each'}</span>
            </span>
            <input type="file" accept={Object.keys(ATTACHMENT_TYPES).map((x) => `.${x}`).join()} multiple onChange={(e) => setFiles([...e.target.files])} />
          </label>
          <div className="actions">
            <button type="submit" disabled={saving || (!isNew && !dirty)}>{saving ? 'Saving…' : isNew ? 'Save and continue' : 'Save changes'}</button>
            {!isNew && dirty && <span className="muted">Unsaved changes</span>}
            {dirty && <button type="button" className="link" onClick={discard}>Discard</button>}
          </div>
        </form>
        <div className="side">
          {reply}
          {incoming && deadlines && <ReplyBy projectId={projectId} incoming={incoming} deadlines={deadlines} onChange={() => { reloadDeadlines(); reloadProject(); }} />}
        </div>
      </div>
    </>
  );
}
