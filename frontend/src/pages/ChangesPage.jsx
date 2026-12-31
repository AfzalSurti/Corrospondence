// Clause changes suggested by the reading (Part II and corrigenda). A user confirms or
// rejects each one; until then, drafts show a warning on those clauses.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { AGREEMENT_TYPES, CHANGE_TEXT, SOURCE_TEXT, api, formatDate, formatDateTime, pdfPageLink } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, PageHead, useDialogs } from '../components/ui.jsx';
import { useProject } from '../hooks.js';

const PAGE = 50;
const STATUS_TABS = [['suggested', 'To check'], ['confirmed', 'Confirmed'], ['rejected', 'Rejected']];

export function ChangesPage() {
  const { projectId } = useParams();
  const { confirm, toast } = useDialogs();
  const [project, reloadProject] = useProject();
  const [status, setStatus] = useState('suggested');
  const [agreementType, setAgreementType] = useState('');
  const [changes, setChanges] = useState(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState(null);

  // The changes come 50 at a time. After a decision, as many as were on the screen are loaded again.
  const call = useRef(0);
  const fetchPage = useCallback((offset, limit) => {
    const q = new URLSearchParams({ status, offset, limit });
    if (agreementType) q.set('agreement_type', agreementType);
    return api(`/projects/${projectId}/clause-changes?${q}`);
  }, [projectId, status, agreementType]);
  const load = useCallback(async (count = PAGE) => {
    const mine = ++call.current;
    try {
      const rows = [];
      let found = 0;
      do {
        const page = await fetchPage(rows.length, Math.min(200, count - rows.length));
        found = page.total;
        rows.push(...page.changes);
        if (!page.changes.length) break;
      } while (rows.length < Math.min(count, found));
      if (mine !== call.current) return; // another tab of the screen was chosen meanwhile
      setChanges(rows);
      setTotal(found);
      setSelected(new Set());
    } catch (err) {
      if (mine === call.current) setError(err);
    }
  }, [fetchPage]);
  useEffect(() => {
    setChanges(null);
    load();
  }, [load]);

  async function more() {
    const mine = call.current;
    setLoadingMore(true);
    try {
      const page = await fetchPage(changes.length, PAGE);
      if (mine !== call.current) return;
      const known = new Set(changes.map((c) => c.id));
      setChanges([...changes, ...page.changes.filter((c) => !known.has(c.id))]);
      setTotal(page.total);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingMore(false);
    }
  }

  async function decide(change, body, message) {
    setError(null);
    try {
      await api(`/projects/${projectId}/clause-changes/${change.id}`, { method: 'PATCH', body });
      toast(message);
      await load(Math.max(PAGE, changes.length));
      reloadProject();
    } catch (err) {
      setError(err);
    }
  }

  async function bulk(newStatus) {
    const yes = newStatus === 'confirmed';
    if (!(await confirm({ title: `${yes ? 'Confirm' : 'Reject'} ${selected.size} changes?`, text: yes ? 'They will be used for the clause in force and in letters.' : 'They will not be used.', action: yes ? 'Confirm all' : 'Reject all', danger: !yes }))) return;
    try {
      await api(`/projects/${projectId}/clause-changes/bulk`, { method: 'POST', body: { ids: [...selected], status: newStatus } });
      load(Math.max(PAGE, changes.length - selected.size));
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

  const pending = project?.counts?.pending_changes;
  return (
    <>
      <PageHead title="Clause changes"
        intro="Part II and corrigenda change the Part I clauses. Check each suggestion against the PDF page. Only confirmed changes are used in letters." />
      <ErrorMessage error={error} />
      <div className="toolbar bulk">
        <div className="segments">
          {STATUS_TABS.map(([k, v]) => (
            <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>{v}{k === 'suggested' && pending ? ` (${pending})` : ''}</button>
          ))}
        </div>
        <select aria-label="Agreement" value={agreementType} onChange={(e) => setAgreementType(e.target.value)}>
          <option value="">Both agreements</option>
          {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {changes?.length > 0 && (
          <label className="inline">
            <input type="checkbox" checked={selected.size === changes.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(changes.map((c) => c.id)) : new Set())} />
            {total > changes.length ? `Select these ${changes.length}` : 'Select all'}
          </label>
        )}
        {selected.size > 0 && status !== 'confirmed' && <button onClick={() => bulk('confirmed')}>Confirm {selected.size}</button>}
        {selected.size > 0 && status !== 'rejected' && <button className="danger-outline" onClick={() => bulk('rejected')}>Reject {selected.size}</button>}
      </div>
      {!changes && !error && <Loading />}
      {changes?.length === 0 && (
        <div className="card">
          {status === 'suggested'
            ? <Empty icon="check" title="Nothing to check">New suggestions appear here after an agreement has been read.</Empty>
            : <Empty icon="swap" title={`No ${status} changes`} />}
        </div>
      )}
      {changes?.map((c) => (
        <ChangeCard key={c.id} projectId={projectId} change={c} checked={selected.has(c.id)} onToggle={() => toggle(c.id)} onDecide={decide} />
      ))}
      {changes && total > changes.length && (
        <div className="more"><button className="secondary" onClick={more} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Show more'}</button><span className="muted">{changes.length} of {total}</span></div>
      )}
    </>
  );
}

function ChangeCard({ projectId, change: c, checked, onToggle, onDecide }) {
  const [target, setTarget] = useState(c.target_clause_no);
  const [type, setType] = useState(c.change_type);
  const [busy, setBusy] = useState(false);
  const edited = target !== c.target_clause_no || type !== c.change_type;
  const correction = edited ? { target_clause_no: target, change_type: type } : {};
  const source = `${SOURCE_TEXT[c.new_source]}${c.new_source_date ? `, ${formatDate(c.new_source_date)}` : ''}`;
  async function decide(body, message) {
    setBusy(true);
    await onDecide(c, body, message);
    setBusy(false);
  }
  const page = (documentId, no) => no && <a className="small" href={pdfPageLink(projectId, documentId, no)} target="_blank" rel="noreferrer">Page {no}</a>;

  return (
    <section className="card">
      <div className="change-head">
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select the change to clause ${c.target_clause_no}`} />
        <div>
          <h2>{source}: {CHANGE_TEXT[c.change_type].toLowerCase()}{c.change_type === 'new' ? '' : ' clause'} {c.target_clause_no}</h2>
          <div className="meta">
            <span>{AGREEMENT_TYPES[c.agreement_type]}</span>
            <Link to={`/projects/${projectId}/clauses?agreement_type=${c.agreement_type}&clause_no=${encodeURIComponent(c.target_clause_no)}`}>Clause in force</Link>
          </div>
        </div>
      </div>
      {c.evidence && <p className="small muted" style={{ marginBottom: 14 }}>Suggested because of the words “{c.evidence}”{c.found_by === 'ai' ? ' (found by AI)' : ''}</p>}
      <div className="compare">
        <div>
          <div className="card-head" style={{ margin: 0 }}><h4>Part I, clause {c.target_clause_no}</h4>{c.old_clause_id && page(c.old_document_id, c.old_page_from)}</div>
          {c.old_text ? <div className="clause-text">{c.old_text}</div> : <p className="muted" style={{ marginTop: 8 }}>No Part I clause with this number was found.</p>}
        </div>
        <div>
          <div className="card-head" style={{ margin: 0 }}><h4>{SOURCE_TEXT[c.new_source]}</h4>{page(c.new_document_id, c.new_page_from)}</div>
          <div className="clause-text">{c.new_text}</div>
        </div>
      </div>
      <details style={{ marginBottom: 16 }}>
        <summary>Wrong clause or type? Correct it</summary>
        <div className="sentence" style={{ marginBottom: 0 }}>
          <span>This text</span>
          <select aria-label="Type of change" value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(CHANGE_TEXT).map(([k, v]) => <option key={k} value={k}>{v.toLowerCase()}</option>)}
          </select>
          <span>clause</span>
          <input aria-label="Clause number" value={target} onChange={(e) => setTarget(e.target.value)} />
          {edited && <button className="secondary" disabled={busy || !target.trim()} onClick={() => decide(correction, 'Correction saved')}>Save correction</button>}
        </div>
      </details>
      <div className="actions">
        {c.status !== 'confirmed' && <button disabled={busy} onClick={() => decide({ status: 'confirmed', ...correction }, `Clause ${target}: change confirmed`)}><Icon name="check" size={18} />Confirm</button>}
        {c.status !== 'rejected' && <button disabled={busy} className="danger-outline" onClick={() => decide({ status: 'rejected' }, `Clause ${c.target_clause_no}: change rejected`)}>Reject</button>}
        {c.status !== 'suggested' && <button disabled={busy} className="secondary" onClick={() => decide({ status: 'suggested' }, 'Moved back to “To check”')}>Check again</button>}
        {c.confirmed_by_name && <span className="muted small">{c.status === 'confirmed' ? 'Confirmed' : 'Decided'} by {c.confirmed_by_name}, {formatDateTime(c.confirmed_at)}</span>}
      </div>
    </section>
  );
}
