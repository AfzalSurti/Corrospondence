// Letters of a project: incoming letters (to reply to) and our letter register.
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { LETTER_STATUS_TEXT, PARTY_TEXT, api, formatDate } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ProjectNav } from '../components/ProjectNav.jsx';
import { useProject } from '../hooks.js';

export function LettersPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [project] = useProject(projectId);
  const [letters, setLetters] = useState(null);
  const [incoming, setIncoming] = useState(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    api(`/projects/${projectId}/letters?${params}`).then(setLetters).catch(setError);
  }, [projectId, status, q]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    api(`/projects/${projectId}/incoming`).then(setIncoming).catch(setError);
  }, [projectId]);

  async function newLetter() {
    try {
      const res = await api(`/projects/${projectId}/letters`, { method: 'POST', body: { draft_with_ai: false, body: '' } });
      navigate(`/projects/${projectId}/letters/${res.id}`);
    } catch (err) {
      setError(err);
    }
  }

  return (
    <>
      <ProjectNav projectId={projectId} title={project?.name || project?.code} counts={project?.counts} />
      <div className="page-head">
        <h1>Letters</h1>
        <div className="actions">
          <Link className="button" to={`/projects/${projectId}/incoming/new`}>Enter incoming letter</Link>
          <button className="secondary" onClick={newLetter}>Write a letter by hand</button>
        </div>
      </div>
      <ErrorMessage error={error} />

      <section className="card">
        <div className="page-head">
          <h2>Letter register</h2>
          <a className="button secondary" href={`/api/projects/${projectId}/letters/register.csv`}>Download register (Excel)</a>
        </div>
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All letters</option>
            {Object.entries(LETTER_STATUS_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input className="grow" placeholder="Search subject, letter number or their reference" value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="submit">Search</button>
        </form>
        {letters?.length === 0 && <p className="muted">No letters yet. Enter an incoming letter and ask for a draft reply.</p>}
        {letters?.length > 0 && (
          <table>
            <thead><tr><th>Letter No.</th><th>Date</th><th>To</th><th>Subject</th><th>In reply to</th><th>Status</th></tr></thead>
            <tbody>
              {letters.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap">{l.letter_no || <span className="muted">—</span>}</td>
                  <td className="nowrap">{formatDate(l.letter_date)}</td>
                  <td>{l.to_name || PARTY_TEXT[l.to_party] || '—'}</td>
                  <td><Link to={`/projects/${projectId}/letters/${l.id}`}>{l.subject || '(no subject yet)'}</Link></td>
                  <td className="small">{l.incoming_reference ? `${l.incoming_reference}${l.incoming_date ? ` dt. ${formatDate(l.incoming_date)}` : ''}` : '—'}</td>
                  <td className="nowrap">
                    <span className={`status ${l.status}`}>{LETTER_STATUS_TEXT[l.status]}</span>
                    {['waiting', 'running'].includes(l.draft_job_status) && <span className="muted small"> (AI writing…)</span>}
                    {l.draft_job_status === 'failed' && l.status === 'draft' && <span className="text-danger small"> (AI draft failed)</span>}
                    {l.warning_count > 0 && l.status !== 'issued' && <span className="badge warn" title="Points to check">{l.warning_count}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>Incoming letters</h2>
        {incoming?.length === 0 && <p className="muted">None entered yet.</p>}
        {incoming?.length > 0 && (
          <table>
            <thead><tr><th>Received</th><th>From</th><th>Their ref.</th><th>Subject</th><th>Reply</th></tr></thead>
            <tbody>
              {incoming.map((i) => (
                <tr key={i.id}>
                  <td className="nowrap">{formatDate(i.received_date || i.letter_date)}</td>
                  <td>{PARTY_TEXT[i.from_party] || '—'}{i.sender_name ? ` – ${i.sender_name}` : ''}</td>
                  <td className="small">{i.reference_no || '—'}</td>
                  <td><Link to={`/projects/${projectId}/incoming/${i.id}`}>{i.subject || '(no subject)'}</Link>{i.attachment_count > 0 && <span className="muted small"> · {i.attachment_count} attachment(s)</span>}</td>
                  <td className="small">
                    {i.replies?.length
                      ? i.replies.map((r) => <Link key={r.id} to={`/projects/${projectId}/letters/${r.id}`}>{r.letter_no || LETTER_STATUS_TEXT[r.status]} </Link>)
                      : <span className="muted">none</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
