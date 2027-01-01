// The project's Gmail: find a received email, read it, and bring it in as a received letter.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PARTY_TEXT, api, formatBytes, formatDateTime } from '../api.js';
import { ConnectMail, MailAccounts, removeQuestion } from '../components/ConnectMail.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, Modal, PageHead, useDialogs } from '../components/ui.jsx';
import { useApi, useProject } from '../hooks.js';

export function InboxPage() {
  const { projectId } = useParams();
  const { confirm, toast } = useDialogs();
  const [state, reload, error] = useApi(`/projects/${projectId}/mail`);
  const [params, setParams] = useSearchParams(); // ?account=3, so Back returns to the same mailbox
  const [managing, setManaging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(null);

  async function connect(body, email) {
    const next = await api(`/projects/${projectId}/mail/accounts`, { method: 'POST', body });
    await reload();
    setAdding(false);
    setManaging(false);
    setParams({ account: next.accounts.find((a) => a.email === email)?.id ?? '' }, { replace: true });
    return next;
  }
  async function remove(a) {
    if (!(await confirm(removeQuestion(a.email)))) return;
    setFailed(null);
    try {
      await api(`/projects/${projectId}/mail/accounts/${a.id}`, { method: 'DELETE' });
      toast(`${a.email} is removed`);
      setManaging(false);
      reload();
    } catch (err) {
      setFailed(err);
    }
  }

  const accounts = state?.accounts ?? [];
  const account = accounts.find((a) => String(a.id) === params.get('account')) ?? accounts[0];
  return (
    <>
      <PageHead title={state && !account ? 'Connect Gmail' : 'Letters from Gmail'} back={{ to: `/projects/${projectId}/letters`, label: 'Letters' }}
        intro={account ? undefined : 'Bring received letters in from Gmail, with their attachments, and send your replies from here.'}>
        {account && <button className="secondary" onClick={() => setManaging(true)}><Icon name="mail" />Gmail accounts</button>}
      </PageHead>
      <ErrorMessage error={error ?? failed} />
      {!state && !error && <Loading />}
      {state && !account && <section className="card"><ConnectMail state={state} connect={connect} /></section>}
      {account && (
        <div className="mailbox-pick">
          {accounts.length > 1 ? (
            <label>Mailbox
              <select value={account.id} onChange={(e) => setParams({ account: e.target.value }, { replace: true })}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
              </select>
            </label>
          ) : <p className="muted">{account.email}</p>}
        </div>
      )}
      {account && <Mailbox key={account.id} projectId={projectId} accountId={account.id} />}
      {managing && !adding && (
        <Modal title="Gmail accounts" onClose={() => setManaging(false)}>
          <MailAccounts accounts={accounts} onRemove={remove} />
          <div className="actions" style={{ marginTop: 16 }}><button onClick={() => setAdding(true)}><Icon name="plus" />Add another account</button></div>
        </Modal>
      )}
      {adding && <Modal wide title="Add a Gmail account" onClose={() => setAdding(false)}><ConnectMail state={state} connect={connect} onCancel={() => setAdding(false)} /></Modal>}
    </>
  );
}

function Mailbox({ projectId, accountId }) {
  const [box, setBox] = useState('inbox');
  const [q, setQ] = useState('');
  const [searched, setSearched] = useState('');
  const [state, setState] = useState({ rows: null, total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null); // the email shown in the window

  // Gmail is asked only when Enter is pressed: every search goes to Google's servers.
  function load({ offset = 0, isCurrent = () => true } = {}) {
    setBusy(true);
    setError(null);
    const params = new URLSearchParams({ account_id: accountId, box, offset, ...(searched && { q: searched }) });
    return api(`/projects/${projectId}/mail/messages?${params}`)
      .then((r) => isCurrent() && setState((s) => {
        const seen = new Set(offset ? s.rows.map((m) => m.uid) : []); // new mail moves the pages by one
        return { ...r, rows: [...(offset ? s.rows : []), ...r.messages.filter((m) => !seen.has(m.uid))], next: offset + r.messages.length };
      }))
      .catch((err) => isCurrent() && setError(err))
      .finally(() => isCurrent() && setBusy(false));
  }
  useEffect(() => {
    let current = true;
    setState({ rows: null, total: 0 });
    load({ isCurrent: () => current });
    return () => { current = false; };
  }, [projectId, box, searched]);

  const { rows, total, next } = state;
  return (
    <section className="card flush">
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); if (q.trim() === searched) load(); else setSearched(q.trim()); }}>
        <div className="search">
          <Icon name="search" />
          <input type="search" aria-label="Search the mailbox" placeholder="Search Gmail, e.g. a letter number or from:name" value={q}
            onChange={(e) => { setQ(e.target.value); if (!e.target.value) setSearched(''); }} />
        </div>
        <button type="submit" className="secondary" disabled={busy}>{q.trim() && q.trim() !== searched ? 'Search' : 'Refresh'}</button>
        <div className="segments">
          {[['inbox', 'Inbox'], ['all', 'All mail']].map(([k, v]) => <button type="button" key={k} aria-pressed={box === k} onClick={() => setBox(k)}>{v}</button>)}
        </div>
      </form>
      {error && <div style={{ padding: '0 24px' }}><ErrorMessage error={error} /></div>}
      {!rows && !error && <Loading>Reading Gmail…</Loading>}
      {rows?.length === 0 && <Empty icon="mail" title={searched ? 'No email found' : 'No emails here'}>{searched ? 'Try other words, or search in “All mail”.' : 'New emails appear after you press Refresh.'}</Empty>}
      {rows?.length > 0 && (
        <ul className="mail-list">
          {rows.map((m) => (
            <li key={m.uid}>
              <button type="button" className={m.unread ? 'unread' : ''} onClick={() => setOpen(m)}>
                <span className="who">{m.from?.name || m.from?.address || 'Unknown sender'}</span>
                <span className="what">
                  <strong>{m.subject || 'No subject'}</strong>
                  {m.files.length > 0 && <span className="muted small"><Icon name="file" size={16} />{m.files.length === 1 ? m.files[0] : `${m.files.length} files: ${m.files.join(', ')}`}</span>}
                </span>
                <span className="when">{formatDateTime(m.date)}{m.incoming_id && <span className="status good">Brought in</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows && next < total && <div className="more"><button className="secondary" disabled={busy} onClick={() => load({ offset: next })}>{busy ? 'Loading…' : 'Show older'}</button><span className="muted">{rows.length} of {total}</span></div>}
      {open && <Email projectId={projectId} accountId={accountId} box={box} uidValidity={state.uid_validity} row={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Email({ projectId, accountId, box, uidValidity, row, onClose }) {
  const navigate = useNavigate();
  const { toast } = useDialogs();
  const [, reloadProject] = useProject();
  const [mail, setMail] = useState(null);
  const [parts, setParts] = useState(new Set());
  const [facts, setFacts] = useState({ from_party: '', reference_no: '', letter_date: '', received_date: '' });
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(null); // 'import' or 'draft'
  const [error, setError] = useState(null);

  useEffect(() => {
    let current = true;
    api(`/projects/${projectId}/mail/messages/${row.uid}?${new URLSearchParams({ account_id: accountId, box, uid_validity: uidValidity })}`)
      .then((m) => {
        if (!current) return;
        setMail(m);
        setFacts({ from_party: m.from_party ?? '', reference_no: m.reference_no ?? '', letter_date: m.letter_date ?? '', received_date: m.received_date ?? '' });
        setParts(new Set(m.files.filter((f) => f.readable && !f.too_big && !f.inline).map((f) => f.part)));
      })
      .catch((err) => current && setError(err));
    return () => { current = false; };
  }, [projectId, accountId, box, uidValidity, row.uid]);

  async function bringIn(draft) {
    setBusy(draft ? 'draft' : 'import');
    setError(null);
    let id;
    try {
      const res = await api(`/projects/${projectId}/mail/messages/${row.uid}/import`, { method: 'POST', body: { account_id: accountId, box, uid_validity: uidValidity, parts: [...parts], ...facts, from_party: facts.from_party || null } });
      id = res.id;
      reloadProject();
      if (res.skipped.length) toast(`Not brought in, open in Gmail: ${res.skipped.join(', ')}`);
      if (draft && !res.already) {
        const letter = await api(`/projects/${projectId}/letters`, { method: 'POST', body: { incoming_id: id, instructions: instructions.trim() || null } });
        return navigate(`/projects/${projectId}/letters/${letter.id}`);
      }
      return navigate(`/projects/${projectId}/incoming/${id}`);
    } catch (err) {
      if (id) return navigate(`/projects/${projectId}/incoming/${id}`); // the letter is in; only the draft did not start
      setError(err);
      return setBusy(null);
    }
  }

  const toggle = (part) => setParts((s) => {
    const n = new Set(s);
    if (!n.delete(part)) n.add(part);
    return n;
  });
  const set = (k) => (e) => setFacts({ ...facts, [k]: e.target.value });
  const party = facts.from_party;
  const already = mail?.incoming_id ?? row.incoming_id;
  return (
    <Modal wide title={row.subject || 'No subject'} onClose={onClose}>
      <p className="muted" style={{ marginBottom: 12 }}>{row.from?.name} {row.from?.address && `<${row.from.address}>`}<br />{formatDateTime(row.date)}</p>
      <ErrorMessage error={error} />
      {!mail && !error && <Loading>Opening the email…</Loading>}
      {mail && (
        <div className="stack">
          <div className="mail-text">{mail.text || <span className="muted">This email has no text.</span>}</div>
          {mail.files.length > 0 && (
            <fieldset className="refs">
              <legend>Attachments to bring in and read</legend>
              {mail.files.map((f) => {
                const off = !f.readable || f.too_big;
                return (
                  <label key={f.part} className="inline mail-file">
                    <input type="checkbox" checked={parts.has(f.part)} disabled={off || Boolean(already)} onChange={() => toggle(f.part)} />
                    <span>{f.name} <span className="muted small">{formatBytes(f.size)}{f.too_big ? ', too big (over 25 MB)' : !f.readable ? ', this type cannot be read here' : f.inline ? ', picture inside the email' : ''}</span></span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {!already && (
            <>
              <div className="grid letter-facts">
                <label>This letter is from
                  <select value={party} onChange={set('from_party')}>
                    {!party && <option value="">Choose</option>}
                    {Object.entries(PARTY_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label>Their letter number<input value={facts.reference_no} onChange={set('reference_no')} placeholder={mail.files.length ? 'From the files' : ''} /></label>
                <label>Their letter date<input type="date" value={facts.letter_date} onChange={set('letter_date')} /></label>
                <label>Received on<input type="date" value={facts.received_date} onChange={set('received_date')} /></label>
              </div>
              <label>Your instructions for the reply (optional)
                <textarea rows="3" maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)}
                  placeholder="e.g. Agree to the revised estimate, but ask for the site measurements within 7 days" />
              </label>
              {!party && <p className="hint">Choose who the letter is from to draft a reply. Enter their email under “Edit details” and it is filled in next time.</p>}
            </>
          )}
          {already ? (
            <div className="actions end"><span className="muted">This email is already in this project.</span><Link className="button" to={`/projects/${projectId}/incoming/${already}`}>Open the letter</Link></div>
          ) : (
            <div className="actions end">
              <button className="secondary" disabled={Boolean(busy)} onClick={() => bringIn(false)}>{busy === 'import' ? 'Bringing in…' : 'Bring in only'}</button>
              <button disabled={Boolean(busy) || !party} onClick={() => bringIn(true)}><Icon name="spark" />{busy === 'draft' ? 'Bringing in…' : 'Bring in and draft reply'}</button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
