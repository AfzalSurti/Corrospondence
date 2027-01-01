// The project's Gmail: find a received email, read it, and bring it in as a received letter.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PARTY_TEXT, api, formatBytes, formatDateTime, uploadAttachment } from '../api.js';
import { ConnectMail, MailAccounts, removeQuestion } from '../components/ConnectMail.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, Modal, PageHead, useDialogs } from '../components/ui.jsx';
import { MailFilters, countFilters, readFilters } from '../components/MailFilters.jsx';
import { PickReferences } from '../components/ReferenceFiles.jsx';
import { useApi, useProject } from '../hooks.js';

export function InboxPage() {
  const { projectId } = useParams();
  const { confirm, toast } = useDialogs();
  const [state, reload, error] = useApi(`/projects/${projectId}/mail`);
  const [params, setParams] = useSearchParams(); // mailbox and filters, so Back returns to the same list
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
  const chosen = accounts.find((a) => String(a.id) === params.get('account'));
  const shown = chosen ? [chosen] : accounts;
  const filters = readFilters(params);
  // Empty values leave the address of the page.
  const change = (values) => setParams((old) => new URLSearchParams(Object.entries({ ...Object.fromEntries(old), ...values }).filter(([, v]) => v)), { replace: true });
  return (
    <>
      <PageHead title={state && !accounts.length ? 'Connect Gmail' : 'Letters from Gmail'} back={{ to: `/projects/${projectId}/letters`, label: 'Letters' }}
        intro={accounts.length ? undefined : 'Bring received letters in from Gmail, with their attachments, and send your replies from here.'}>
        {accounts.length > 0 && <button className="secondary" onClick={() => setManaging(true)}><Icon name="mail" />Gmail accounts</button>}
      </PageHead>
      <ErrorMessage error={error ?? failed} />
      {!state && !error && <Loading />}
      {state && !accounts.length && <section className="card"><ConnectMail state={state} connect={connect} /></section>}
      {accounts.length > 1 && (
        <div className="mailbox-pick">
          <label>Mailbox
            <select value={chosen?.id ?? ''} onChange={(e) => change({ account: e.target.value })}>
              <option value="">All mailboxes</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
            </select>
          </label>
        </div>
      )}
      {accounts.length > 0 && <Mailbox projectId={projectId} accounts={shown} filters={filters} change={change} knownSenders={state.known_senders} />}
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

// One list of the emails of one or several mailboxes, newest first.
function Mailbox({ projectId, accounts, filters, change, knownSenders }) {
  const [boxes, setBoxes] = useState(null); // account id -> { rows, next, total, uid_validity, error }
  const [senders, setSenders] = useState({}); // address -> name, offered in the sender filter
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null); // the email shown in the window
  const newest = useRef(0); // an answer to an older request is dropped

  const what = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const ids = accounts.map((a) => a.id).join();

  async function load(before = null) {
    const request = ++newest.current;
    setBusy(true);
    const parts = await Promise.all(accounts.map(async ({ id }) => {
      const old = before?.[id];
      if (old && !old.error && old.next >= old.total) return [id, old];
      const rows = old?.rows ?? [];
      try {
        const r = await api(`/projects/${projectId}/mail/messages?${what}&account_id=${id}&offset=${old?.next ?? 0}`);
        const seen = new Set(rows.map((m) => m.uid)); // new mail moves the pages by one
        return [id, { rows: [...rows, ...r.messages.filter((m) => !seen.has(m.uid))], next: (old?.next ?? 0) + r.messages.length, total: r.messages.length ? r.total : 0, uid_validity: r.uid_validity }];
      } catch (error) {
        return [id, { rows, next: 0, total: 0, ...old, error }];
      }
    }));
    if (request !== newest.current) return;
    setBoxes(Object.fromEntries(parts));
    setSenders((s) => Object.assign({}, s, ...parts.flatMap(([, b]) => b.rows.filter((m) => m.from).map((m) => ({ [m.from.address]: m.from.name })))));
    setBusy(false);
  }
  useEffect(() => {
    setBoxes(null);
    load();
    return () => { newest.current += 1; };
  }, [projectId, ids, what]);

  const loaded = boxes ? accounts.filter((a) => boxes[a.id]).map((a) => ({ account: a, ...boxes[a.id] })) : [];
  const more = loaded.filter((b) => b.next < b.total);
  let rows = loaded.flatMap((b) => b.rows.map((m) => ({ ...m, account: b.account, uid_validity: b.uid_validity })));
  if (accounts.length > 1) {
    // Show only as far back as every mailbox is loaded; otherwise older pages would add emails in the middle.
    const from = more.map((b) => b.rows.at(-1)?.date ?? '').sort().at(-1) ?? '';
    rows = rows.filter((m) => m.date >= from).sort((a, b) => b.date.localeCompare(a.date));
  }
  const failed = loaded.filter((b) => b.error);
  const filtered = Boolean(filters.q) || countFilters(filters) > 0;
  return (
    <section className="card flush">
      <MailFilters filters={filters} change={change} refresh={() => load()} busy={busy} senders={senders} knownSenders={knownSenders} />
      {failed.map((b) => (
        <div key={b.account.id} style={{ padding: '0 24px' }}>
          {accounts.length > 1 && <strong>{b.account.email}</strong>}
          <ErrorMessage error={b.error} />
        </div>
      ))}
      {!boxes && <Loading>Reading Gmail…</Loading>}
      {boxes && !rows.length && failed.length < loaded.length && (
        <Empty icon="mail" title={filtered ? 'No email found' : 'No emails here'}>
          {filtered ? `Change the words or the filters${filters.box ? '' : ', or look in “All mail”'}.` : 'New emails appear after you press Refresh.'}
        </Empty>
      )}
      {rows.length > 0 && (
        <>
          <div className="mail-head" aria-hidden="true"><span>From</span><span>Subject and files</span><span>Received in</span><span>Date</span></div>
          <ul className="mail-list">
            {rows.map((m) => (
              <li key={`${m.account.id} ${m.uid}`}>
                <button type="button" className={m.unread ? 'unread' : ''} onClick={() => setOpen(m)}>
                  <span className="from">
                    <span className="who">{m.from?.name || m.from?.address || 'Unknown sender'}</span>
                    {m.from?.name && <span className="muted small">{m.from.address}</span>}
                    {m.party && <span className="status">{PARTY_TEXT[m.party]}</span>}
                  </span>
                  <span className="what">
                    <strong>{m.subject || 'No subject'}</strong>
                    {m.files.length > 0 && <span className="muted small"><Icon name="file" size={16} />{m.files.length === 1 ? m.files[0] : `${m.files.length} files: ${m.files.join(', ')}`}</span>}
                  </span>
                  <span className="into"><span className="only-phone">Received in </span>{m.account.email}</span>
                  <span className="when">{formatDateTime(m.date)}{m.incoming_id && <span className="status good">Brought in</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {more.length > 0 && (
        <div className="more">
          <button className="secondary" disabled={busy} onClick={() => load(boxes)}>{busy ? 'Loading…' : 'Show older'}</button>
          <span className="muted">{rows.length} of {loaded.reduce((n, b) => n + b.total, 0)}</span>
        </div>
      )}
      {open && <Email projectId={projectId} accountId={open.account.id} box={filters.box || 'inbox'} uidValidity={open.uid_validity} row={open} onClose={() => setOpen(null)} />}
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
  const [references, setReferences] = useState([]);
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
      for (const file of references) await uploadAttachment(projectId, id, file, { reference: true });
      if (draft && !res.already) {
        const letter = await api(`/projects/${projectId}/letters`, { method: 'POST', body: { incoming_id: id, instructions: instructions.trim() || null } });
        return navigate(`/projects/${projectId}/letters/${letter.id}`);
      }
      return navigate(`/projects/${projectId}/incoming/${id}`);
    } catch (err) {
      if (id) { // the letter is in; a reference file or the draft did not go through
        toast(`The letter is brought in, but the draft was not started: ${err.message}`);
        return navigate(`/projects/${projectId}/incoming/${id}`);
      }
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
      <p className="muted" style={{ marginBottom: 12 }}>{row.from?.name} {row.from?.address && `<${row.from.address}>`}<br />{formatDateTime(row.date)}, received in {row.account.email}</p>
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
              <PickReferences files={references} onChange={setReferences} disabled={Boolean(busy)} />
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
