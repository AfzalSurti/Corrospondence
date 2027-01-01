// An issued letter by email: signed copies, what was sent before, and the "Send by email" window.
import { useState } from 'react';
import { Link } from 'react-router';
import { api, formatBytes, formatDateTime, uploadPdf } from '../api.js';
import { useApi } from '../hooks.js';
import { ErrorMessage } from './ErrorMessage.jsx';
import { Icon, Loading, Modal, useDialogs } from './ui.jsx';

const STATUS = { sent: ['good', 'Sent'], sending: ['wait', 'Sending'], failed: ['bad', 'Not sent'], unknown: ['wait', 'Check Gmail'] };
const split = (text) => text.split(/[\s,;]+/).filter(Boolean);

export function SendLetter({ projectId, letterId }) {
  const [data, reload, error] = useApi(`/projects/${projectId}/letters/${letterId}/email`);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(null);
  const { confirm } = useDialogs();
  const base = `/projects/${projectId}`;

  async function addSigned(e) {
    const files = [...e.target.files];
    e.target.value = '';
    setAdding(true);
    setFailed(null);
    try {
      for (const file of files) await uploadPdf(`${base}/letters/${letterId}/files`, file);
    } catch (err) {
      setFailed(err);
    }
    setAdding(false);
    reload();
  }
  async function removeFile(f) {
    if (!(await confirm({ title: 'Remove this signed copy?', text: f.file_name, action: 'Remove', danger: true }))) return;
    await api(`${base}/letter-files/${f.id}`, { method: 'DELETE' }).catch(setFailed);
    reload();
  }

  const sent = data?.emails.some((e) => e.status === 'sent');
  return (
    <section className="card">
      <h2>Send this letter</h2>
      <ErrorMessage error={error ?? failed} />
      {!data && !error && <Loading />}
      {data && (
        <div className="stack">
          {data.files.length > 0 && (
            <ul className="people">
              {data.files.map((f) => (
                <li key={f.id}>
                  <span><a href={`/api${base}/letter-files/${f.id}/file`} target="_blank" rel="noreferrer">{f.file_name}</a><br /><span className="muted small">Signed copy, {formatBytes(f.size_bytes)}</span></span>
                  <button type="button" className="icon-button" aria-label={`Remove ${f.file_name}`} title="Remove" onClick={() => removeFile(f)}><Icon name="close" size={18} /></button>
                </li>
              ))}
            </ul>
          )}
          <label className="button secondary file-button"><Icon name="upload" />{adding ? 'Adding…' : 'Add signed PDF'}
            <input type="file" accept="application/pdf,.pdf" multiple disabled={adding} onChange={addSigned} />
          </label>
          {data.accounts.length > 0
            ? <button onClick={() => setOpen(true)}><Icon name="mail" />{sent ? 'Send again' : 'Send by email'}</button>
            : <Link className="button" to={`${base}/mail`}><Icon name="mail" />Connect Gmail to send</Link>}
          {data.emails.length > 0 && (
            <ul className="plain-list">
              {data.emails.map((e) => (
                <li key={e.id}>
                  <span className={`status ${STATUS[e.status][0]}`}>{STATUS[e.status][1]}</span> <span className="small">{formatDateTime(e.finished_at || e.created_at)}</span>
                  <div className="small">To {[...e.to_emails, ...e.cc_emails].join(', ')}</div>
                  <div className="muted small">From {e.from_email}</div>
                  <div className="muted small">{e.file_names.join(', ')}{e.sent_by_name && `, by ${e.sent_by_name}`}</div>
                  {e.error && <div className="small danger-text">{e.error}</div>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {open && <SendWindow data={data} url={`${base}/letters/${letterId}/email`} again={sent} onClose={() => { setOpen(false); reload(); }} />}
    </section>
  );
}

function SendWindow({ data, url, again, onClose }) {
  const { toast } = useDialogs();
  const { suggested, files, accounts } = data;
  const [form, setForm] = useState({ account_id: suggested.account_id, to: suggested.to.join(', '), cc: '', subject: suggested.subject, body: suggested.body });
  const [chosen, setChosen] = useState(new Set(files.map((f) => f.id)));
  const [word, setWord] = useState(files.length === 0);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api(url, { method: 'POST', body: { ...form, to: split(form.to), cc: split(form.cc), request_id: requestId, attach_word: word, file_ids: [...chosen] } });
      toast(res.note || 'The letter is sent');
      onClose();
    } catch (err) {
      setError(err);
      if (err.status) setRequestId(crypto.randomUUID()); // answered: the next press is a new try
      setBusy(false);
    }
  }

  return (
    <Modal wide title="Send by email" onClose={busy ? () => {} : onClose}>
      <form className="stack" onSubmit={send}>
        {again && <div className="note warn"><Icon name="alert" /><div>This letter was already sent. Sending again gives the receiver a second email.</div></div>}
        {accounts.length > 1 ? (
          <label>From
            <select value={form.account_id} onChange={(e) => setForm({ ...form, account_id: Number(e.target.value) })}>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>
        ) : <p className="muted">From {accounts[0].email}</p>}
        <div className="grid">
          <label>To<input value={form.to} onChange={set('to')} placeholder="name@company.com" required /></label>
          <label>Copy to (Cc)<input value={form.cc} onChange={set('cc')} placeholder="Optional; separate with commas" /></label>
        </div>
        {suggested.cc_choices.length > 0 && !form.cc && <button type="button" className="link small" style={{ alignSelf: 'flex-start' }} onClick={() => setForm({ ...form, cc: suggested.cc_choices.join(', ') })}>Copy everyone from the original email ({suggested.cc_choices.length})</button>}
        <label>Subject<input value={form.subject} onChange={set('subject')} required /></label>
        <label>Email text<textarea rows="8" value={form.body} onChange={set('body')} required /></label>
        <fieldset className="refs">
          <legend>Attach</legend>
          {files.map((f) => (
            <label key={f.id} className="inline mail-file">
              <input type="checkbox" checked={chosen.has(f.id)} onChange={() => setChosen((s) => { const n = new Set(s); if (!n.delete(f.id)) n.add(f.id); return n; })} />
              <span>{f.file_name} <span className="muted small">Signed copy</span></span>
            </label>
          ))}
          <label className="inline mail-file"><input type="checkbox" checked={word} onChange={(e) => setWord(e.target.checked)} /><span>The letter as a Word file</span></label>
          {files.length === 0 && <p className="hint">The Word file is not signed and can be edited by the receiver. For a formal letter, close this window and use “Add signed PDF” first.</p>}
        </fieldset>
        <ErrorMessage error={error} />
        <div className="actions end">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" disabled={busy || (!word && !chosen.size)}><Icon name="mail" />{busy ? 'Sending…' : 'Send letter'}</button>
        </div>
      </form>
    </Modal>
  );
}
