// Letters of a project: letters received (to reply to) and our letter register.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { LETTER_STATUS_TEXT, PARTY_TEXT, api, formatDate } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, PageHead } from '../components/ui.jsx';
import { useApi } from '../hooks.js';

const STEP = 50; // rows shown at first, and added by "Show more"

export function LettersPage() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const base = `/projects/${projectId}`;
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [searched, setSearched] = useState('');
  const [actionError, setError] = useState(null);
  const [rowsIn, setRowsIn] = useState(STEP);
  const [rowsOut, setRowsOut] = useState(STEP);

  // The register follows the search box, shortly after typing stops.
  useEffect(() => {
    const id = setTimeout(() => setSearched(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  const params = new URLSearchParams({ ...(status && { status }), ...(searched && { q: searched }) }).toString();
  const [letters, , lettersError] = useApi(`/projects/${projectId}/letters${params && `?${params}`}`, { keep: true });
  const [incoming, , incomingError] = useApi(`/projects/${projectId}/incoming`);
  const error = actionError ?? lettersError ?? incomingError;

  async function newLetter() {
    try {
      const res = await api(`/projects/${projectId}/letters`, { method: 'POST', body: { draft_with_ai: false, body: '' } });
      navigate(`${base}/letters/${res.id}`);
    } catch (err) {
      setError(err);
    }
  }

  const waiting = incoming?.filter((i) => !i.replies?.length).length;
  return (
    <>
      <PageHead title="Letters">
        <Link className="button" to={`${base}/incoming/new`}><Icon name="plus" />Enter received letter</Link>
        <Link className="button secondary" to={`${base}/mail`}><Icon name="mail" />Choose from Gmail</Link>
        <button className="secondary" onClick={newLetter}><Icon name="pen" />Write by hand</button>
      </PageHead>
      <ErrorMessage error={error} />

      <section className="card flush">
        <div className="card-head">
          <h2>Received</h2>
          {waiting > 0 && <span className="status wait">{waiting} without a reply</span>}
        </div>
        {!incoming && !error && <Loading />}
        {incoming?.length === 0 && (
          <Empty icon="mail" title="No letters received yet" action={<Link className="button" to={`${base}/incoming/new`}>Enter received letter</Link>}>
            Choose an email from Gmail, or paste a letter from the contractor or the Authority. Then ask for a draft reply.
          </Empty>
        )}
        {incoming?.length > 0 && (
          <table>
            <thead><tr><th>Subject</th><th>From</th><th>Received</th><th>Reply</th></tr></thead>
            <tbody>
              {incoming.slice(0, rowsIn).map((i) => (
                <tr key={i.id}>
                  <td className="main">
                    <Link to={`${base}/incoming/${i.id}`}>{i.subject || 'No subject'}</Link>
                    <div className="muted small">{[i.reference_no, i.attachment_count > 0 && `${i.attachment_count} attachment${i.attachment_count === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td data-l="From"><span>{PARTY_TEXT[i.from_party] || '—'}{i.sender_name && <span className="muted small"><br />{i.sender_name}</span>}</span></td>
                  <td data-l="Received" className="nowrap">{formatDate(i.received_date || i.letter_date) || '—'}</td>
                  <td data-l="Reply">
                    {i.replies?.length
                      ? <span className="meta" style={{ margin: 0 }}>{i.replies.map((r) => <Link key={r.id} to={`${base}/letters/${r.id}`}>{r.letter_no || LETTER_STATUS_TEXT[r.status]}</Link>)}</span>
                      : <Link to={`${base}/incoming/${i.id}`}>Draft reply</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ShowMore shown={rowsIn} total={incoming?.length} onMore={() => setRowsIn(rowsIn + STEP)} />
      </section>

      <section className="card flush">
        <div className="card-head">
          <h2>Our letters</h2>
          <a className="button secondary" href={`/api${base}/letters/register.csv`}><Icon name="download" />Register for Excel</a>
        </div>
        <div className="toolbar">
          <div className="search">
            <Icon name="search" />
            <input type="search" aria-label="Search our letters" placeholder="Search subject, letter number or their reference" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="segments">
            {[['', 'All'], ...Object.entries(LETTER_STATUS_TEXT)].map(([k, v]) => <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{v}</button>)}
          </div>
        </div>
        {!letters && !error && <Loading />}
        {letters?.length === 0 && (q || status
          ? <Empty icon="search" title="No letter matches">Try other words or choose “All”.</Empty>
          : <Empty icon="file" title="No letters written yet">Draft replies and issued letters are listed here.</Empty>)}
        {letters?.length > 0 && (
          <table>
            <thead><tr><th>Subject</th><th>Letter no.</th><th>To</th><th>Date</th><th>Status</th></tr></thead>
            <tbody>
              {letters.slice(0, rowsOut).map((l) => (
                <tr key={l.id}>
                  <td className="main">
                    <Link to={`${base}/letters/${l.id}`}>{l.subject || 'No subject yet'}</Link>
                    {l.incoming_reference && <div className="muted small">In reply to {l.incoming_reference}{l.incoming_date ? `, ${formatDate(l.incoming_date)}` : ''}</div>}
                  </td>
                  <td data-l="Letter no." className="nowrap">{l.letter_no || <span className="muted">When issued</span>}</td>
                  <td data-l="To">{l.to_name || PARTY_TEXT[l.to_party] || '—'}</td>
                  <td data-l="Date" className="nowrap">{formatDate(l.letter_date) || '—'}</td>
                  <td data-l="Status">
                    <span>
                      <span className={`status ${l.status}`}>{LETTER_STATUS_TEXT[l.status]}</span>
                      {['waiting', 'running'].includes(l.draft_job_status) && <div className="muted small">AI is writing…</div>}
                      {l.draft_job_status === 'failed' && l.status === 'draft' && <div className="danger-text small">AI draft failed</div>}
                      {l.sent_at && <div className="muted small">Emailed {formatDate(l.sent_at)}</div>}
                      {l.warning_count > 0 && l.status !== 'issued' && <div className="small">{l.warning_count} point{l.warning_count === 1 ? '' : 's'} to check</div>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ShowMore shown={rowsOut} total={letters?.length} onMore={() => setRowsOut(rowsOut + STEP)} />
      </section>
    </>
  );
}

function ShowMore({ shown, total, onMore }) {
  if (!(total > shown)) return null;
  return <div className="more"><button className="secondary" onClick={onMore}>Show more</button><span className="muted">{shown} of {total}</span></div>;
}
