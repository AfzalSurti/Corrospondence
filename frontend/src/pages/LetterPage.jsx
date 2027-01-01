// One letter: watch the AI draft being written, edit it, check the warnings and quotes,
// approve, issue (gives the letter number) and download in Word.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PARTY_TEXT, api, formatDate, formatDateTime, pdfPageLink, today } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ReferenceFiles } from '../components/ReferenceFiles.jsx';
import { LetterChat } from '../components/LetterChat.jsx';
import { SendLetter } from '../components/SendLetter.jsx';
import { Icon, Loading, Menu, Modal, PageHead, Progress, useDialogs } from '../components/ui.jsx';
import { readDraft, useKeepDraft, useProject, usePoll, useUnsavedWarning } from '../hooks.js';

const FIELDS = ['subject', 'to_party', 'to_name', 'to_address', 'kind_attention', 'signatory_name', 'signatory_designation', 'copy_to', 'letter_date', 'body'];

function toForm(letter) {
  const form = Object.fromEntries(FIELDS.map((k) => [k, letter[k] ?? '']));
  form.references = letter.references.map((r) => r.reference_text);
  return form;
}

export function LetterPage() {
  const { projectId, letterId } = useParams();
  const navigate = useNavigate();
  const { confirm, toast } = useDialogs();
  const [, reloadProject] = useProject();
  const [letter, setLetter] = useState(null);
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [sending, setSending] = useState(false); // reference files on their way
  const [issue, setIssue] = useState(null); // { letter_no, letter_date } while the issue box is open
  const [error, setError] = useState(null);

  const draftName = `letter-${letterId}`;

  const load = useCallback(async ({ keepForm = false } = {}) => {
    try {
      const row = await api(`/projects/${projectId}/letters/${letterId}`);
      setLetter(row);
      if (!keepForm) {
        const draft = row.status !== 'issued' && readDraft(draftName, JSON.stringify(toForm(row)));
        setForm(draft || toForm(row));
        setDirty(Boolean(draft));
      }
      setInstructions((v) => v || row.instructions || '');
      return row;
    } catch (err) {
      setError(err);
      return null;
    }
  }, [projectId, letterId, draftName]);
  useEffect(() => {
    load();
  }, [load]);

  const drafting = letter?.job && ['waiting', 'running'].includes(letter.job.status);
  // While the AI is writing, check for the finished draft every few seconds.
  usePoll(async () => {
    const row = await load({ keepForm: true });
    if (row && !['waiting', 'running'].includes(row.job?.status)) {
      setForm(toForm(row));
      setDirty(false);
      reloadProject();
    }
  }, drafting, 1500);

  // The AI chat: a finished change brings new text, a finished answer leaves the form alone.
  const waiting = letter?.messages.find((m) => m.status === 'waiting');
  const changing = waiting?.kind === 'change';
  usePoll(async () => {
    const row = await load({ keepForm: true });
    if (row && changing && !row.messages.some((m) => m.status === 'waiting')) {
      setForm(toForm(row));
      setDirty(false);
    }
  }, Boolean(waiting) && !drafting, 1500);

  // Returns true when the message is on its way. A change works on the saved letter, so save first.
  async function tellAi(kind, message) {
    setError(null);
    if (kind === 'change' && dirty && !(await save({ quiet: true }))) return false;
    try {
      setLetter(await api(`/projects/${projectId}/letters/${letterId}/messages`, { method: 'POST', body: { kind, message } }));
      return true;
    } catch (err) {
      setError(err);
      return false;
    }
  }
  async function restore(versionNo, undo) {
    if (dirty && !(await confirm({ title: 'Lose your unsaved changes?', text: `The letter goes back to version ${versionNo}. What you typed since the last save is lost.`, action: 'Continue', danger: true }))) return;
    setError(null);
    try {
      const row = await api(`/projects/${projectId}/letters/${letterId}/versions/${versionNo}/restore`, { method: 'POST', body: {} });
      setLetter(row);
      setForm(toForm(row));
      setDirty(false);
      toast(undo ? 'The change is undone' : `Version ${versionNo} is back`);
    } catch (err) {
      setError(err);
    }
  }

  useUnsavedWarning(dirty);
  useKeepDraft(draftName, letter ? JSON.stringify(toForm(letter)) : undefined, form, dirty);
  const set = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
    setDirty(true);
  };
  const setRef = (i, value) => {
    const references = [...form.references];
    references[i] = value;
    setForm({ ...form, references });
    setDirty(true);
  };

  async function save({ quiet = false } = {}) {
    setError(null);
    try {
      const body = { ...form, references: form.references.map((r) => r.trim()).filter(Boolean) };
      const row = await api(`/projects/${projectId}/letters/${letterId}`, { method: 'PATCH', body });
      setLetter(row);
      setForm(toForm(row));
      setDirty(false);
      if (!quiet) toast('Saved');
      return row;
    } catch (err) {
      setError(err);
      return null;
    }
  }

  async function action(path, body, message) {
    setError(null);
    try {
      if (dirty && !(await save({ quiet: true }))) return;
      await api(`/projects/${projectId}/letters/${letterId}/${path}`, { method: 'POST', body: body ?? {} });
      await load();
      reloadProject();
      if (message) toast(message);
    } catch (err) {
      setError(err);
    }
  }

  // Approving is still allowed with open points: the engineer decides.
  async function approve() {
    const open = letter.warnings.length + (form.body.match(/\[_+\]/g) || []).length;
    if (open > 0 && !(await confirm({ title: 'Approve with open points?', text: `${open} point${open === 1 ? ' is' : 's are'} still to check in this letter.`, action: 'Approve anyway' }))) return;
    action('approve', null, 'Approved. You can now issue it.');
  }

  // The Word file is made from the saved letter, so save first.
  async function downloadSaved() {
    if (await save({ quiet: true })) window.location.assign(`/api/projects/${projectId}/letters/${letterId}/word`);
  }

  async function openIssue() {
    try {
      const { letter_no: next } = await api(`/projects/${projectId}/letters/next-number`);
      setIssue({ letter_no: next, letter_date: form.letter_date || today() });
    } catch (err) {
      setError(err);
    }
  }

  async function remove() {
    if (!(await confirm({ title: 'Delete this letter?', text: 'All its versions are deleted. This cannot be undone.', action: 'Delete letter', danger: true }))) return;
    try {
      await api(`/projects/${projectId}/letters/${letterId}`, { method: 'DELETE' });
      navigate(`/projects/${projectId}/letters`);
    } catch (err) {
      setError(err);
    }
  }

  async function dismissWarning(i) {
    const warnings = letter.warnings.filter((_, j) => j !== i);
    try {
      setLetter(await api(`/projects/${projectId}/letters/${letterId}`, { method: 'PATCH', body: { warnings } }));
    } catch (err) {
      setError(err);
    }
  }

  if (!letter || !form) return error ? <ErrorMessage error={error} /> : <Loading />;
  const locked = letter.status === 'issued';
  const blanks = (form.body.match(/\[_+\]/g) || []).length;
  const stage = ['draft', 'approved', 'issued'].indexOf(letter.status);
  const documents = letter.related.filter((r) => r.kind === 'document');
  const earlier = letter.related.filter((r) => !['document', 'reference'].includes(r.kind));
  const references = letter.related.filter((r) => r.kind === 'reference');
  const busy = drafting || changing; // the AI's text would overwrite what is typed
  const off = locked || busy;

  return (
    <>
      <PageHead tabTitle={letter.subject || 'New letter'} title={letter.subject || 'New letter'}
        intro={letter.letter_no && `Letter no. ${letter.letter_no}`}
        back={{ to: `/projects/${projectId}/letters`, label: 'Letters' }}>
        <a className="button secondary" href={`/api/projects/${projectId}/letters/${letterId}/word`}
          onClick={(e) => { if (dirty) { e.preventDefault(); downloadSaved(); } }}><Icon name="download" />Word file</a>
        {!locked && <Menu items={[letter.status === 'approved' && { label: 'Back to draft', onClick: () => action('reopen') }, { label: 'Delete letter', danger: true, onClick: remove }]} />}
      </PageHead>
      <ol className="stages">
        {['Draft', 'Approved', 'Issued'].map((name, i) => (
          <li key={name} className={i < stage || locked ? 'done' : i === stage ? 'now' : ''} aria-current={i === stage ? 'step' : undefined}>{name}</li>
        ))}
      </ol>
      <ErrorMessage error={error} />

      {drafting && (
        <div className="card">
          <h2 style={{ marginBottom: 10 }}>The AI is writing the draft</h2>
          <Progress value={letter.job.progress}>{letter.job.message || 'Waiting to start…'} This usually takes under a minute.</Progress>
        </div>
      )}
      {letter.job?.status === 'failed' && letter.status === 'draft' && (
        <div className="note bad"><Icon name="alert" /><div>The AI draft failed: {letter.job.error}. Try again, or write the letter by hand.</div></div>
      )}
      {locked && (
        <div className="note"><Icon name="lock" /><div>Issued {formatDateTime(letter.issued_at)}. It cannot be changed any more. Send it by email from here, or download the Word file.</div></div>
      )}

      <div className="split">
        <div>
          <section className="card sheet stack">
            <div className="grid">
              <label>To
                <select value={form.to_party} onChange={set('to_party')} disabled={off}>
                  <option value="">Choose</option>
                  {Object.entries(PARTY_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label>Letter date<input type="date" value={form.letter_date} onChange={set('letter_date')} disabled={off} /></label>
            </div>
            <div className="grid">
              <label>Addressee<input value={form.to_name} onChange={set('to_name')} disabled={off} /></label>
              <label>Kind attention<input value={form.kind_attention} onChange={set('kind_attention')} disabled={off} /></label>
            </div>
            <label>Address<textarea rows="2" value={form.to_address} onChange={set('to_address')} disabled={off} /></label>
            <label>Subject<input value={form.subject} onChange={set('subject')} disabled={off} /></label>
            <fieldset className="refs">
              <legend>References</legend>
              {form.references.map((r, i) => (
                <div key={i} className="ref-row">
                  <span>{i + 1}.</span>
                  <input aria-label={`Reference ${i + 1}`} value={r} onChange={(e) => setRef(i, e.target.value)} disabled={off} />
                  {!off && <button className="icon-button" aria-label={`Remove reference ${i + 1}`} title="Remove" onClick={() => { setForm({ ...form, references: form.references.filter((_, j) => j !== i) }); setDirty(true); }}><Icon name="close" size={18} /></button>}
                </div>
              ))}
              {form.references.length === 0 && off && <span className="muted">None</span>}
              {!off && <button className="link" onClick={() => setForm({ ...form, references: [...form.references, ''] })}>Add a reference</button>}
            </fieldset>
            <label>Letter text
              <textarea className="letter-body" value={form.body} onChange={set('body')} disabled={off} />
              {!locked && <span className="hint">Leave an empty line between paragraphs.</span>}
            </label>
            <div className="grid">
              <label>Signed by<input value={form.signatory_name} onChange={set('signatory_name')} disabled={off} /></label>
              <label>Designation<input value={form.signatory_designation} onChange={set('signatory_designation')} disabled={off} /></label>
            </div>
            <label>Copy to (one per line)<textarea rows="2" value={form.copy_to} onChange={set('copy_to')} disabled={off} /></label>
          </section>

          {!locked && (
            <div className="save-bar">
              <button className="secondary" onClick={() => save()} disabled={!dirty || busy}>Save</button>
              <span className="muted">{dirty ? 'Unsaved changes' : 'Saved'}</span>
              {dirty && <button className="link" onClick={() => { setForm(toForm(letter)); setDirty(false); }}>Discard</button>}
              {letter.status === 'draft' && <button className="push" disabled={busy} onClick={approve}><Icon name="check" size={18} />Approve</button>}
              {letter.status === 'approved' && <button className="push" onClick={openIssue}>Issue letter</button>}
            </div>
          )}
        </div>

        <aside className="side">
          {locked && <SendLetter projectId={projectId} letterId={letterId} />}
          {!locked && !drafting && (letter.warnings.length > 0 || blanks > 0) && (
            <section className="card">
              <h2>Check before approving</h2>
              <ul className="plain-list">
                {blanks > 0 && <li>Fill in {blanks} blank{blanks > 1 ? 's' : ''} marked [____] in the text.</li>}
                {letter.warnings.map((w, i) => (
                  <li key={i}>{w}<br /><button className="link small" onClick={() => dismissWarning(i)}>Mark as checked</button></li>
                ))}
              </ul>
            </section>
          )}
          {letter.version_no > 0 && !drafting && (
            <LetterChat letter={letter} waiting={waiting} onSend={tellAi} onUndo={(m) => restore(m.base_version_no, true)} />
          )}
          {letter.incoming && (
            <section className="card">
              <h2>In reply to</h2>
              <Link to={`/projects/${projectId}/incoming/${letter.incoming.id}`}>{letter.incoming.subject || 'Received letter'}</Link>
              <div className="muted small" style={{ marginBottom: 10 }}>{[PARTY_TEXT[letter.incoming.from_party], letter.incoming.reference_no, formatDate(letter.incoming.letter_date)].filter(Boolean).join(' · ')}</div>
              {letter.incoming.body && <details><summary>Read it here</summary><div className="clause-text">{letter.incoming.body}</div></details>}
            </section>
          )}
          {references.length > 0 && (
            <section className="card">
              <h2>Reference files considered</h2>
              <ul className="plain-list">
                {references.map((r) => <li key={r.id}><a href={`/api/projects/${projectId}/attachments/${r.id}/file`} target="_blank" rel="noreferrer">{r.label}</a></li>)}
              </ul>
            </section>
          )}
          {documents.length > 0 && (
            <section className="card">
              <h2>Other documents considered</h2>
              <ul className="plain-list">
                {documents.map((d) => (
                  <li key={d.id}>
                    <a href={pdfPageLink(projectId, d.id, d.pages[0])} target="_blank" rel="noreferrer">{d.label}</a>
                    {d.pages.length > 0 && <div className="muted small">{d.pages.length === 1 ? 'Page' : 'Pages'} {d.pages.join(', ')}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {earlier.length > 0 && (
            <section className="card">
              <h2>Earlier letters considered</h2>
              <ul className="plain-list">
                {earlier.map((r) => (
                  <li key={`${r.kind}${r.id}`}>
                    <Link to={`/projects/${projectId}/${r.kind === 'ours' ? 'letters' : 'incoming'}/${r.id}`}>{r.subject || 'No subject'}</Link>
                    <div className="muted small">{r.label}</div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {letter.clauses.length > 0 && (
            <section className="card">
              <h2>{letter.clauses.some((c) => c.document_title) ? 'Clauses and documents used' : 'Clauses used'}</h2>
              <ul className="plain-list">
                {letter.clauses.map((c) => (
                  <li key={c.id}>
                    {c.document_title
                      ? (c.reference_id ? <a href={`/api/projects/${projectId}/attachments/${c.reference_id}/file`} target="_blank" rel="noreferrer">{c.document_title}</a> : c.document_id ? <a href={pdfPageLink(projectId, c.document_id)} target="_blank" rel="noreferrer">{c.document_title}</a> : <>{c.document_title} (deleted)</>)
                      : <Link to={`/projects/${projectId}/clauses?agreement_type=${letter.agreement_type || 'client_contractor'}&clause_no=${encodeURIComponent(c.clause_no ?? '')}`}>Clause {c.clause_no ?? '?'}</Link>}
                    {c.page_from && c.document_id && <> · <a href={pdfPageLink(projectId, c.document_id, c.page_from)} target="_blank" rel="noreferrer">Page {c.page_from}</a></>}
                    {c.quoted_text && (
                      <div className={`quote ${c.quote_matches ? 'good' : 'bad'}`}>
                        <Icon name={c.quote_matches ? 'check' : 'alert'} size={18} />
                        <span><strong>{c.quote_matches ? 'Quote matches' : c.document_title ? 'Quote not found in the document' : 'Quote not found in the clause'}</strong><br />“{c.quoted_text}”</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {letter.status === 'draft' && !busy && (
            <section className="card stack">
              <h2 style={{ margin: 0 }}>{letter.version_no ? 'Start again with a new draft' : 'Draft with AI'}</h2>
              <textarea aria-label="Instructions for the draft" rows="3" placeholder="Your instructions for the whole letter (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              {letter.incoming_id && <ReferenceFiles projectId={projectId} incomingId={letter.incoming_id} onBusy={setSending} />}
              <button className="secondary" disabled={sending} onClick={() => action('redraft', { instructions: instructions || null }, 'A new draft is being written')}><Icon name="spark" />Write {letter.version_no ? 'a new' : 'the'} draft</button>
              {letter.version_no > 0 && <p className="hint">The AI writes the whole letter again. The current text is kept as an earlier version.</p>}
            </section>
          )}
          {letter.versions.length > 0 && (
            <section className="card">
              <h2>Versions</h2>
              <ul className="plain-list">
                {letter.versions.map((v) => (
                  <li key={v.id}><strong>Version {v.version_no}</strong>, {v.made_by_ai ? (letter.messages.some((m) => m.version_no === v.version_no) ? `changed by AI for ${v.created_by_name || 'someone'}` : 'AI draft') : `edited by ${v.created_by_name || 'someone'}`}<div className="muted small">{formatDateTime(v.created_at)}</div>
                    {letter.status === 'draft' && !busy && v.version_no !== letter.version_no && <button className="link small" onClick={() => restore(v.version_no)}>Use this version again</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>

      {issue && (
        <Modal title="Issue this letter" onClose={() => setIssue(null)}>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); const values = issue; setIssue(null); await action('issue', values, 'Issued and added to the register'); }}>
            <p>The letter gets its number and date and goes into the register. After that it cannot be changed. It is not sent yet: you send it in the next step.</p>
            <label>Letter number<input value={issue.letter_no} onChange={(e) => setIssue({ ...issue, letter_no: e.target.value })} required /></label>
            <label>Date<input type="date" value={issue.letter_date} onChange={(e) => setIssue({ ...issue, letter_date: e.target.value })} required /></label>
            <div className="actions end">
              <button type="button" className="secondary" onClick={() => setIssue(null)}>Cancel</button>
              <button type="submit">Issue letter</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
