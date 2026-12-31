// Deadlines of a project: suggestions to confirm, what is late or due, and what was done.
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, formatDate, formatDateTime } from '../api.js';
import { DeadlineForm, DueBadge, daysLeft } from '../components/Deadlines.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, Menu, PageHead, useDialogs } from '../components/ui.jsx';
import { useApi, useProject } from '../hooks.js';

export function DeadlinesPage() {
  const { projectId } = useParams();
  const { confirm, toast } = useDialogs();
  const [, reloadProject] = useProject();
  const [deadlines, reload, loadError] = useApi(`/projects/${projectId}/deadlines`);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);

  function refresh() {
    reload();
    reloadProject();
  }
  async function change(d, status, message) {
    setError(null);
    try {
      await api(`/projects/${projectId}/deadlines/${d.id}`, { method: 'PATCH', body: { status } });
      toast(message);
      refresh();
    } catch (err) {
      setError(err);
    }
  }
  async function remove(d) {
    if (!(await confirm({ title: 'Delete this deadline?', text: d.title, action: 'Delete', danger: true }))) return;
    await api(`/projects/${projectId}/deadlines/${d.id}`, { method: 'DELETE' }).catch(setError);
    refresh();
  }

  const suggested = deadlines?.filter((d) => d.status === 'suggested') ?? [];
  const open = deadlines?.filter((d) => d.status === 'open') ?? [];
  const done = deadlines?.filter((d) => d.status === 'done') ?? [];
  const groups = [
    ['Late', open.filter((d) => daysLeft(d.due_date) < 0)],
    ['Next 7 days', open.filter((d) => daysLeft(d.due_date) >= 0 && daysLeft(d.due_date) <= 7)],
    ['Later', open.filter((d) => daysLeft(d.due_date) > 7)],
  ].filter(([, rows]) => rows.length);

  const about = (d) => (
    <div className="meta">
      <span>{formatDate(d.due_date)}</span>
      {d.clause_no && (d.agreement_type
        ? <Link to={`/projects/${projectId}/clauses?agreement_type=${d.agreement_type}&clause_no=${encodeURIComponent(d.clause_no)}`}>Clause {d.clause_no}</Link>
        : <span>Clause {d.clause_no}</span>)}
      {d.incoming_id && <Link to={`/projects/${projectId}/incoming/${d.incoming_id}`}>{d.incoming_reference || d.incoming_subject || 'Received letter'}</Link>}
    </div>
  );

  return (
    <>
      <PageHead title="Deadlines">
        <button onClick={() => setEditing({})}><Icon name="plus" />Add a deadline</button>
      </PageHead>
      <ErrorMessage error={error ?? loadError} />
      {!deadlines && !loadError && <Loading />}

      {suggested.length > 0 && (
        <section className="card">
          <h2>To confirm</h2>
          <p className="muted" style={{ marginTop: 4 }}>Found in a clause while drafting a reply, counted from the day the letter was received. Check that the clause starts counting on that day.</p>
          <ul className="deadline-list">
            {suggested.map((d) => (
              <li key={d.id}>
                <div><strong>{d.title}</strong>{about(d)}{d.evidence && <p className="small muted">“{d.evidence}”</p>}</div>
                <div className="actions">
                  <button onClick={() => change(d, 'open', 'Deadline confirmed')}><Icon name="check" size={18} />Confirm</button>
                  <button className="secondary" onClick={() => setEditing(d)}>Correct</button>
                  <button className="danger-outline" onClick={() => change(d, 'dismissed', 'Suggestion removed')}>Not a deadline</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map(([name, rows]) => (
        <section key={name} className="card">
          <h2>{name}</h2>
          <ul className="deadline-list">
            {rows.map((d) => (
              <li key={d.id}>
                <div><strong>{d.title}</strong> <DueBadge date={d.due_date} />{about(d)}</div>
                <div className="actions">
                  <button className="secondary" onClick={() => change(d, 'done', 'Marked as done')}><Icon name="check" size={18} />Done</button>
                  <Menu items={[{ label: 'Correct', onClick: () => setEditing(d) }, { label: 'Delete', danger: true, onClick: () => remove(d) }]} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {deadlines && !suggested.length && !open.length && (
        <div className="card"><Empty icon="clock" title="No open deadlines">Add one here, or choose “Reply within” on a received letter. A reply date closes by itself when the reply is issued.</Empty></div>
      )}

      {done.length > 0 && (
        <details className="card">
          <summary>{done.length} done</summary>
          <ul className="deadline-list">
            {done.map((d) => (
              <li key={d.id}>
                <div>{d.title}{about(d)}<div className="small muted">Done {formatDateTime(d.closed_at)}{d.closed_by_name ? ` by ${d.closed_by_name}` : ''}</div></div>
                <button className="link" onClick={() => change(d, 'open', 'Opened again')}>Open again</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {editing && <DeadlineForm projectId={projectId} deadline={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast('Saved'); refresh(); }} />}
    </>
  );
}
