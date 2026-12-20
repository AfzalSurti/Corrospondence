// One letter: watch the AI draft being written, edit it, check the warnings and quotes,
// approve, issue (gives the letter number) and download in Word.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { LETTER_STATUS_TEXT, PARTY_TEXT, api, formatDate, formatDateTime, pdfPageLink } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ProjectNav } from '../components/ProjectNav.jsx';
import { useProject, usePoll } from '../hooks.js';

const FIELDS = ['subject', 'to_party', 'to_name', 'to_address', 'kind_attention', 'signatory_name', 'signatory_designation', 'copy_to', 'letter_date', 'body'];

function toForm(letter) {
  const form = Object.fromEntries(FIELDS.map((k) => [k, letter[k] ?? '']));
  form.references = letter.references.map((r) => r.reference_text);
  return form;
}

export function LetterPage() {
  const { projectId, letterId } = useParams();
  const navigate = useNavigate();
  const [project, reloadProject] = useProject(projectId);
  const [letter, setLetter] = useState(null);
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [instructions, setInstructions] = useState('');
  const [issue, setIssue] = useState(null); // { letter_no, letter_date } while the issue box is open
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async ({ keepForm = false } = {}) => {
    try {
      const row = await api(`/projects/${projectId}/letters/${letterId}`);
      setLetter(row);
      if (!keepForm) {
        setForm(toForm(row));
        setDirty(false);
      }
      setInstructions((v) => v || row.instructions || '');
      return row;
    } catch (err) {
      setError(err);
      return null;
    }
  }, [projectId, letterId]);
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
  }, drafting, 3000);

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

  async function save() {
    setError(null);
    try {
      const body = { ...form, references: form.references.map((r) => r.trim()).filter(Boolean) };
      const row = await api(`/projects/${projectId}/letters/${letterId}`, { method: 'PATCH', body });
      setLetter(row);
      setForm(toForm(row));
      setDirty(false);
      setNotice('Saved');
      return row;
    } catch (err) {
      setError(err);
      return null;
    }
  }

  async function action(path, body, message) {
    setError(null);
    setNotice(null);
    try {
      if (dirty && !(await save())) return;
      await api(`/projects/${projectId}/letters/${letterId}/${path}`, { method: 'POST', body: body ?? {} });
      await load();
      reloadProject();
      if (message) setNotice(message);
    } catch (err) {
      setError(err);
    }
  }

  async function openIssue() {
    try {
      const { letter_no: next } = await api(`/projects/${projectId}/letters/next-number`);
      setIssue({ letter_no: next, letter_date: form.letter_date || new Date().toISOString().slice(0, 10) });
    } catch (err) {
      setError(err);
    }
  }

  async function remove() {
    if (!window.confirm('Delete this draft letter?')) return;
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

  if (!letter || !form) return error ? <ErrorMessage error={error} /> : <p className="muted">Loading…</p>;
  const locked = letter.status === 'issued';
  const blanks = (form.body.match(/\[_+\]/g) || []).length;

  return (
    <>
      <ProjectNav projectId={projectId} title={project?.name || project?.code} counts={project?.counts} />
      <div className="page-head">
        <h1>
          {letter.letter_no ? `${letter.letter_no} – ` : ''}{letter.subject || 'New letter'}{' '}
          <span className={`status ${letter.status}`}>{LETTER_STATUS_TEXT[letter.status]}</span>
        </h1>
        <div className="actions">
          <a className="button secondary" href={`/api/projects/${projectId}/letters/${letterId}/word`}>Download Word</a>
          <Link to={`/projects/${projectId}/letters`}>Back to letters</Link>
        </div>
      </div>
      <ErrorMessage error={error} />
      {notice && <div className="notice">{notice}</div>}

      {drafting && (
        <div className="card">
          <p><strong>The AI is writing the draft.</strong> This usually takes under a minute.</p>
          <span className="progress"><progress value={letter.job.progress} max="100" /> {letter.job.message || 'Waiting for the worker…'}</span>
        </div>
      )}
      {letter.job?.status === 'failed' && letter.status === 'draft' && (
        <div className="error">The AI draft failed: {letter.job.error}. You can try again below or write the letter by hand.</div>
      )}

      {letter.incoming && (
        <details className="card">
          <summary>
            In reply to: {PARTY_TEXT[letter.incoming.from_party] || ''} letter {letter.incoming.reference_no || ''}{' '}
            {letter.incoming.letter_date ? `dated ${formatDate(letter.incoming.letter_date)}` : ''} – {letter.incoming.subject}
          </summary>
          <div className="clause-text small">{letter.incoming.body}</div>
          <Link to={`/projects/${projectId}/incoming/${letter.incoming.id}`}>Open incoming letter</Link>
        </details>
      )}

      {!locked && (letter.warnings.length > 0 || blanks > 0) && (
        <section className="card warning-card">
          <h2>Check before approving</h2>
          <ul>
            {blanks > 0 && <li>{blanks} blank{blanks > 1 ? 's' : ''} [____] still to fill in the text.</li>}
            {letter.warnings.map((w, i) => (
              <li key={i}>{w} <button className="link small" onClick={() => dismissWarning(i)}>Mark as checked</button></li>
            ))}
          </ul>
        </section>
      )}

      <div className="letter-layout">
        <section className="card stack letter-form">
          <div className="grid">
            <label>To
              <select value={form.to_party} onChange={set('to_party')} disabled={locked}>
                <option value="">—</option>
                {Object.entries(PARTY_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label>Letter date<input type="date" value={form.letter_date} onChange={set('letter_date')} disabled={locked} /></label>
          </div>
          <label>Addressee name<input value={form.to_name} onChange={set('to_name')} disabled={locked} /></label>
          <label>Address<textarea rows="3" value={form.to_address} onChange={set('to_address')} disabled={locked} /></label>
          <label>Kind attention<input value={form.kind_attention} onChange={set('kind_attention')} disabled={locked} /></label>
          <label>Subject<input value={form.subject} onChange={set('subject')} disabled={locked} /></label>
          <fieldset className="plain">
            <legend>References</legend>
            {form.references.map((r, i) => (
              <div key={i} className="ref-row">
                <span>{i + 1}.</span>
                <input value={r} onChange={(e) => setRef(i, e.target.value)} disabled={locked} />
                {!locked && <button className="link danger" onClick={() => { setForm({ ...form, references: form.references.filter((_, j) => j !== i) }); setDirty(true); }}>Remove</button>}
              </div>
            ))}
            {!locked && <button className="link" onClick={() => setForm({ ...form, references: [...form.references, ''] })}>+ Add reference</button>}
          </fieldset>
          <label>Letter text (paragraphs separated by an empty line)
            <textarea className="letter-body" rows="22" value={form.body} onChange={set('body')} disabled={locked} />
          </label>
          <div className="grid">
            <label>Signed by<input value={form.signatory_name} onChange={set('signatory_name')} disabled={locked} /></label>
            <label>Designation<input value={form.signatory_designation} onChange={set('signatory_designation')} disabled={locked} /></label>
          </div>
          <label>Copy to (one per line)<textarea rows="3" value={form.copy_to} onChange={set('copy_to')} disabled={locked} /></label>

          {!locked && (
            <div className="actions">
              <button onClick={save} disabled={!dirty}>Save</button>
              {letter.status === 'draft' && <button onClick={() => action('approve', null, 'Approved. It can now be issued.')}>Approve</button>}
              {letter.status === 'approved' && <button onClick={openIssue}>Issue…</button>}
              {letter.status === 'approved' && <button className="secondary" onClick={() => action('reopen')}>Back to draft</button>}
              {letter.status !== 'issued' && <button className="danger" onClick={remove}>Delete</button>}
              {dirty && <span className="muted small">Unsaved changes</span>}
            </div>
          )}
          {letter.status === 'issued' && (
            <p className="muted">Issued {formatDateTime(letter.issued_at)}. An issued letter cannot be changed. The system never sends letters: send the Word file yourself.</p>
          )}
          {issue && (
            <div className="issue-box">
              <h3>Issue this letter</h3>
              <p className="muted small">Issuing gives the letter its number and date and puts it in the register. It does not send it.</p>
              <div className="grid">
                <label>Letter number<input value={issue.letter_no} onChange={(e) => setIssue({ ...issue, letter_no: e.target.value })} /></label>
                <label>Date<input type="date" value={issue.letter_date} onChange={(e) => setIssue({ ...issue, letter_date: e.target.value })} /></label>
              </div>
              <div className="actions">
                <button onClick={async () => { await action('issue', issue, 'Issued and added to the register.'); setIssue(null); }}>Issue</button>
                <button className="secondary" onClick={() => setIssue(null)}>Cancel</button>
              </div>
            </div>
          )}
        </section>

        <aside className="letter-side">
          {letter.status === 'draft' && (
            <section className="card stack">
              <h3>AI draft</h3>
              <textarea rows="4" placeholder="Instructions for a new draft (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              <button disabled={drafting} onClick={() => action('redraft', { instructions: instructions || null }, 'A new draft is being written.')}>
                {letter.version_no ? 'Write a new draft' : 'Write the draft'}
              </button>
              <p className="muted small">A new draft becomes a new version; your earlier versions are kept.</p>
            </section>
          )}
          {letter.clauses.length > 0 && (
            <section className="card">
              <h3>Clauses used</h3>
              <ul className="clause-checks">
                {letter.clauses.map((c) => (
                  <li key={c.id} className={c.quote_matches === false ? 'bad' : c.quote_matches ? 'good' : ''}>
                    <Link to={`/projects/${projectId}/clauses?agreement_type=${letter.agreement_type || 'client_contractor'}&clause_no=${c.clause_no}`}>Clause {c.clause_no ?? '?'}</Link>
                    {c.page_from && c.document_id && <> · <a href={pdfPageLink(projectId, c.document_id, c.page_from)} target="_blank" rel="noreferrer">p. {c.page_from}</a></>}
                    {c.quoted_text && (
                      <div className="small">
                        {c.quote_matches ? '✓ Quote matches: ' : '✗ Quote not found: '}“{c.quoted_text}”
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="card">
            <h3>Versions</h3>
            <ul className="versions">
              {letter.versions.map((v) => (
                <li key={v.id}>
                  <strong>v{v.version_no}</strong> {v.made_by_ai ? 'AI draft' : `edited by ${v.created_by_name || '—'}`}
                  <div className="muted small">{formatDateTime(v.created_at)}</div>
                </li>
              ))}
              {letter.versions.length === 0 && <li className="muted">None yet</li>}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}
