// Connects a Gmail account to a project: choose one used before, or enter an address and its app password.
import { useState } from 'react';
import { api } from '../api.js';
import { ErrorMessage } from './ErrorMessage.jsx';
import { Icon, useDialogs } from './ui.jsx';

export function ConnectMail({ projectId, state, onDone, onCancel }) {
  const { toast } = useDialogs();
  const others = state.choices.filter((c) => c.id !== state.account?.id);
  const [choice, setChoice] = useState(others.length ? String(others[0].id) : 'new');
  const [form, setForm] = useState({ email: '', app_password: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const isNew = choice === 'new';

  async function connect(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await api(`/projects/${projectId}/mail`, { method: 'PUT', body: isNew ? form : { account_id: Number(choice) } });
      toast(next.can_send === false ? 'Connected for reading. Sending does not work from this server yet.' : `${next.account.email} is connected`);
      onDone(next);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (!state.ready) return <div className="note warn"><Icon name="alert" /><div>Email is not set up on this server yet. The administrator must add MAIL_KEY to backend/.env and restart the API.</div></div>;
  return (
    <div className="connect-mail">
      <form className="stack" onSubmit={connect}>
        {others.length > 0 && (
          <label>Gmail account
            <select value={choice} onChange={(e) => { setChoice(e.target.value); setError(null); }}>
              {others.map((c) => <option key={c.id} value={c.id}>{c.email}</option>)}
              <option value="new">Another Gmail account</option>
            </select>
          </label>
        )}
        {isNew && (
          <>
            <label>Gmail address
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="project@gmail.com" autoComplete="off" required />
            </label>
            <label>Gmail app password
              <span className="password">
                <input type={show ? 'text' : 'password'} value={form.app_password} onChange={(e) => setForm({ ...form, app_password: e.target.value })}
                  placeholder="16 letters" autoComplete="new-password" spellCheck="false" required />
                <button type="button" className="link" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
              </span>
              <span className="hint">Not your normal Gmail password. It is stored encrypted.</span>
            </label>
          </>
        )}
        <ErrorMessage error={error} />
        <p className="hint">Everyone who can open this project, and the admin, can then read this mailbox here and send letters from it. Use a project mailbox, not a private one.</p>
        <div className="actions">
          <button type="submit" disabled={busy}><Icon name="mail" />{busy ? 'Checking with Gmail…' : 'Connect'}</button>
          {onCancel && <button type="button" className="secondary" onClick={onCancel}>Cancel</button>}
        </div>
      </form>
      {isNew && (
        <aside className="how-to">
          <h3>How to get the app password</h3>
          <ol>
            <li>Sign in to this Gmail account in your browser.</li>
            <li>Turn on <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noreferrer">2-Step Verification</a>. Google gives app passwords only when it is on.</li>
            <li>Open <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">App passwords</a>.</li>
            <li>Type a name, for example “AE Correspondence”, and press <strong>Create</strong>.</li>
            <li>Google shows 16 letters once. Copy them and paste them here. Spaces do not matter.</li>
          </ol>
          <p className="hint">No “App passwords” page? A company or school account may have it switched off; ask its Google administrator. Changing the Gmail password cancels all app passwords, so create a new one afterwards.</p>
        </aside>
      )}
    </div>
  );
}
