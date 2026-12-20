// Clause changes suggested by the reading (Part II and corrigenda). A user confirms or
// rejects each one; until then, drafts show a warning on those clauses.
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { AGREEMENT_TYPES, CHANGE_TEXT, SOURCE_TEXT, api, formatDate, formatDateTime, pdfPageLink } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ProjectNav } from '../components/ProjectNav.jsx';
import { useProject } from '../hooks.js';

const STATUS_TABS = [['suggested', 'To check'], ['confirmed', 'Confirmed'], ['rejected', 'Rejected']];

export function ChangesPage() {
  const { projectId } = useParams();
  const [project, reloadProject] = useProject(projectId);
  const [status, setStatus] = useState('suggested');
  const [agreementType, setAgreementType] = useState('');
  const [changes, setChanges] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    const q = new URLSearchParams({ status });
    if (agreementType) q.set('agreement_type', agreementType);
    api(`/projects/${projectId}/clause-changes?${q}`)
      .then((rows) => { setChanges(rows); setSelected(new Set()); })
      .catch(setError);
  }, [projectId, status, agreementType]);
  useEffect(() => {
    load();
  }, [load]);

  async function decide(change, body) {
    try {
      await api(`/projects/${projectId}/clause-changes/${change.id}`, { method: 'PATCH', body });
      load();
      reloadProject();
    } catch (err) {
      setError(err);
    }
  }

  async function bulk(newStatus) {
    if (!window.confirm(`${newStatus === 'confirmed' ? 'Confirm' : 'Reject'} ${selected.size} changes?`)) return;
    try {
      await api(`/projects/${projectId}/clause-changes/bulk`, { method: 'POST', body: { ids: [...selected], status: newStatus } });
      load();
      reloadProject();
    } catch (err) {
      setError(err);
    }
  }

  const toggle = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };

  return (
    <>
      <ProjectNav projectId={projectId} title={project?.name || project?.code} counts={project?.counts} />
      <h1>Clause changes</h1>
      <p className="muted">
        Part II and corrigenda change Part I clauses. The software suggests each change from wording such as
        “substitute”, “delete”, “add the following” and “shall be read as”. Check each one against the PDF page and confirm or reject it.
        Only confirmed changes are used for the clause in force.
      </p>
      <div className="toolbar">
        <nav className="tabs small-tabs">
          {STATUS_TABS.map(([k, v]) => (
            <button key={k} className={`tab ${status === k ? 'active' : ''}`} onClick={() => setStatus(k)}>{v}</button>
          ))}
        </nav>
        <select value={agreementType} onChange={(e) => setAgreementType(e.target.value)}>
          <option value="">Both agreements</option>
          {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {changes?.length > 0 && (
          <label className="inline">
            <input type="checkbox" checked={selected.size === changes.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(changes.map((c) => c.id)) : new Set())} />
            Select all
          </label>
        )}
        {selected.size > 0 && status !== 'confirmed' && <button onClick={() => bulk('confirmed')}>Confirm {selected.size}</button>}
        {selected.size > 0 && status !== 'rejected' && <button className="danger" onClick={() => bulk('rejected')}>Reject {selected.size}</button>}
      </div>
      <ErrorMessage error={error} />
      {changes?.length === 0 && <p className="muted">Nothing here.</p>}
      {changes?.map((c) => (
        <ChangeCard key={c.id} projectId={projectId} change={c} checked={selected.has(c.id)} onToggle={() => toggle(c.id)} onDecide={decide} />
      ))}
    </>
  );
}

function ChangeCard({ projectId, change: c, checked, onToggle, onDecide }) {
  const [target, setTarget] = useState(c.target_clause_no);
  const [type, setType] = useState(c.change_type);
  const edited = target !== c.target_clause_no || type !== c.change_type;
  const fix = () => onDecide(c, { target_clause_no: target, change_type: type });

  return (
    <section className={`card change ${c.status}`}>
      <div className="change-head">
        <label className="inline"><input type="checkbox" checked={checked} onChange={onToggle} /></label>
        <strong>
          {SOURCE_TEXT[c.new_source]}{c.new_source_date ? ` dated ${formatDate(c.new_source_date)}` : ''}
        </strong>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          {Object.entries(CHANGE_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span>clause</span>
        <input className="short" value={target} onChange={(e) => setTarget(e.target.value)} />
        {edited && <button className="secondary" onClick={fix}>Save correction</button>}
        <span className="muted small">{AGREEMENT_TYPES[c.agreement_type]}</span>
        <Link className="small" to={`/projects/${projectId}/clauses?agreement_type=${c.agreement_type}&clause_no=${c.target_clause_no}`}>Clause in force</Link>
      </div>
      {c.evidence && <p className="muted small">Why suggested{c.found_by === 'ai' ? ' (AI)' : ''}: “{c.evidence}”</p>}
      <div className="compare">
        <div>
          <h4>
            Part I clause {c.target_clause_no}{' '}
            {c.old_clause_id && c.old_page_from ? <a href={pdfPageLink(projectId, c.old_document_id, c.old_page_from)} target="_blank" rel="noreferrer">p. {c.old_page_from}</a> : null}
          </h4>
          <div className="clause-text small">{c.old_text ?? <span className="muted">No Part I clause with this number was found.</span>}</div>
        </div>
        <div>
          <h4>
            New text{' '}
            {c.new_page_from && <a href={pdfPageLink(projectId, c.new_document_id, c.new_page_from)} target="_blank" rel="noreferrer">p. {c.new_page_from}</a>}
          </h4>
          <div className="clause-text small">{c.new_text}</div>
        </div>
      </div>
      <div className="actions">
        {c.status !== 'confirmed' && <button onClick={() => onDecide(c, { status: 'confirmed', ...(edited ? { target_clause_no: target, change_type: type } : {}) })}>Confirm</button>}
        {c.status !== 'rejected' && <button className="danger" onClick={() => onDecide(c, { status: 'rejected' })}>Reject</button>}
        {c.status !== 'suggested' && <button className="secondary" onClick={() => onDecide(c, { status: 'suggested' })}>Back to “to check”</button>}
        {c.confirmed_by_name && <span className="muted small">{c.status === 'confirmed' ? 'Confirmed' : 'Decided'} by {c.confirmed_by_name}, {formatDateTime(c.confirmed_at)}</span>}
      </div>
    </section>
  );
}
