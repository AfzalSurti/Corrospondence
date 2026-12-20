// Clauses of the project's agreements: look up the clause in force by number (with its
// history and pages), search by words, and correct what the reading got wrong.
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { AGREEMENT_TYPES, CHANGE_TEXT, SOURCE_TEXT, api, formatDate, pdfPageLink } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { ProjectNav } from '../components/ProjectNav.jsx';
import { useProject } from '../hooks.js';

// Shows «highlighted» words from the search as <mark>.
export function Snippet({ text }) {
  const parts = String(text ?? '').split(/(«[^»]*»)/g);
  return <>{parts.map((p, i) => (p.startsWith('«') ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>;
}

function PageLink({ projectId, documentId, from, to }) {
  if (!from) return null;
  const label = to && to !== from ? `pp. ${from}–${to}` : `p. ${from}`;
  return documentId ? <a href={pdfPageLink(projectId, documentId, from)} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
}

const STEP_TEXT = { base: 'Part I text', only_source: 'Only text found', ...CHANGE_TEXT };

export function ClausesPage() {
  const { projectId } = useParams();
  const [project, reloadProject] = useProject(projectId);
  const [params, setParams] = useSearchParams();
  const [agreementType, setAgreementType] = useState(params.get('agreement_type') || 'client_contractor');
  const [number, setNumber] = useState(params.get('clause_no') || '');
  const [inForce, setInForce] = useState(null);
  const [lookupError, setLookupError] = useState(null);
  const [search, setSearch] = useState(params.get('search') || '');
  const [source, setSource] = useState(params.get('source') || '');
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null); // clause being viewed / corrected
  const documentId = params.get('document_id');

  const lookup = useCallback(async (type, no) => {
    setLookupError(null);
    setInForce(null);
    if (!no) return;
    try {
      setInForce(await api(`/projects/${projectId}/clauses/in-force?agreement_type=${type}&clause_no=${encodeURIComponent(no)}`));
    } catch (err) {
      setLookupError(err);
    }
  }, [projectId]);

  const loadList = useCallback(async () => {
    const q = new URLSearchParams();
    if (search) q.set('search', search);
    if (source) q.set('source', source);
    if (documentId) q.set('document_id', documentId);
    if (agreementType) q.set('agreement_type', agreementType);
    try {
      setList(await api(`/projects/${projectId}/clauses?${q}`));
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [projectId, search, source, documentId, agreementType]);

  useEffect(() => {
    if (number) lookup(agreementType, number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentId]);

  function submitLookup(e) {
    e.preventDefault();
    const next = new URLSearchParams(params);
    next.set('clause_no', number);
    next.set('agreement_type', agreementType);
    setParams(next, { replace: true });
    lookup(agreementType, number.trim());
  }

  function submitSearch(e) {
    e.preventDefault();
    loadList();
  }

  return (
    <>
      <ProjectNav projectId={projectId} title={project?.name || project?.code} counts={project?.counts} />
      <h1>Clauses</h1>

      <section className="card">
        <h2>Which clause applies?</h2>
        <form className="toolbar" onSubmit={submitLookup}>
          <select value={agreementType} onChange={(e) => setAgreementType(e.target.value)}>
            {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input placeholder="Clause number, e.g. 14.1" value={number} onChange={(e) => setNumber(e.target.value)} />
          <button type="submit" disabled={!number.trim()}>Show clause in force</button>
        </form>
        <ErrorMessage error={lookupError} />
        {inForce && <InForce projectId={projectId} result={inForce} onOpen={setOpen} />}
      </section>

      <section className="card">
        <h2>All clauses</h2>
        <form className="toolbar" onSubmit={submitSearch}>
          <input className="grow" placeholder="Search words, e.g. extension of time" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All parts</option>
            {Object.entries(SOURCE_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button type="submit">Search</button>
          {documentId && <button type="button" className="secondary" onClick={() => { const next = new URLSearchParams(params); next.delete('document_id'); setParams(next); }}>Show all files</button>}
          <button type="button" className="secondary" onClick={() => setOpen({ new: true, agreement_type: agreementType })}>Add a clause</button>
        </form>
        <ErrorMessage error={error} />
        {list && <p className="muted">{list.total} clauses{list.total > list.clauses.length ? ` (first ${list.clauses.length} shown)` : ''}</p>}
        {list?.clauses.length > 0 && (
          <table>
            <thead><tr><th>No.</th><th>Part</th><th>Title and text</th><th>Pages</th><th></th></tr></thead>
            <tbody>
              {list.clauses.map((c) => (
                <tr key={c.id}>
                  <td className="nowrap">
                    {c.clause_no ? (
                      <button className="link" onClick={() => { setNumber(c.clause_no); setAgreementType(c.agreement_type); lookup(c.agreement_type, c.clause_no); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                        {c.clause_no}
                      </button>
                    ) : '—'}
                    {c.pending_changes > 0 && <span className="badge warn" title="Suggested changes not yet confirmed">!</span>}
                  </td>
                  <td className="nowrap">{SOURCE_TEXT[c.source]}{c.source_date ? ` (${formatDate(c.source_date)})` : ''}{c.found_by === 'manual' ? ' ✎' : ''}</td>
                  <td>{c.title && <strong>{c.title}. </strong>}<span className="muted"><Snippet text={c.snippet} /></span></td>
                  <td className="nowrap"><PageLink projectId={projectId} documentId={c.document_id} from={c.page_from} to={c.page_to} /></td>
                  <td><button className="link" onClick={() => setOpen({ id: c.id })}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list?.total === 0 && <p className="muted">No clauses found. Clauses appear after an agreement file has been read.</p>}
      </section>

      {open && (
        <ClauseEditor
          projectId={projectId}
          target={open}
          onClose={() => setOpen(null)}
          onSaved={() => { setOpen(null); loadList(); reloadProject(); if (number) lookup(agreementType, number); }}
        />
      )}
    </>
  );
}

function InForce({ projectId, result, onOpen }) {
  return (
    <div className="in-force">
      <h3>
        Clause {result.clause_no}{result.title ? ` – ${result.title}` : ''}
      </h3>
      {result.pending.length > 0 && (
        <div className="warning">
          {result.pending.length} suggested change{result.pending.length > 1 ? 's' : ''} to this clause {result.pending.length > 1 ? 'have' : 'has'} not been confirmed.
          The text below does not include {result.pending.length > 1 ? 'them' : 'it'} yet. Check them on the Clause changes tab.
        </div>
      )}
      {result.conflict && <div className="warning">Several clauses have this number and no change links them. Compare them below; the software does not decide.</div>}
      {result.deleted ? (
        <p className="deleted">This clause has been deleted.</p>
      ) : result.text ? (
        <div className="clause-text">{result.text}</div>
      ) : null}

      <h4>History</h4>
      <ol className="history">
        {result.history.map((h, i) => (
          <li key={i}>
            <strong>{STEP_TEXT[h.step] ?? h.step}</strong> – {SOURCE_TEXT[h.source]}{h.source_date ? ` dated ${formatDate(h.source_date)}` : ''},{' '}
            <PageLink projectId={projectId} documentId={h.document_id} from={h.page_from} to={h.page_to} />
            {h.found_by === 'ai' && <span className="muted"> (found by AI)</span>}
            {' '}<button className="link" onClick={() => onOpen({ id: h.clause_id })}>Open</button>
          </li>
        ))}
        {result.pending.map((h) => (
          <li key={`p${h.change_id}`} className="pending">
            <strong>Not confirmed: {CHANGE_TEXT[h.step]}</strong> – {SOURCE_TEXT[h.source]}{h.source_date ? ` dated ${formatDate(h.source_date)}` : ''},{' '}
            <PageLink projectId={projectId} documentId={h.document_id} from={h.page_from} to={h.page_to} />
            {h.evidence && <span className="muted"> – “{h.evidence}”</span>}
          </li>
        ))}
      </ol>
      {result.others.length > 0 && (
        <>
          <h4>Other clauses with the same number</h4>
          <p className="muted small">Shown for comparison. The contract's own order of priority (Clause 5.2: Agreement, LOA, Tender, Part II, Part I, others) is guidance; the software does not decide legal conflicts.</p>
          <ul className="history">
            {result.others.map((o) => (
              <li key={o.clause_id}>
                {SOURCE_TEXT[o.source]}, <PageLink projectId={projectId} documentId={o.document_id} from={o.page_from} to={o.page_to} />:{' '}
                <span className="muted">{o.text.slice(0, 200)}{o.text.length > 200 ? '…' : ''}</span>{' '}
                <button className="link" onClick={() => onOpen({ id: o.clause_id })}>Open</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const EMPTY = { source: 'part_1', clause_no: '', title: '', text: '', source_date: '', page_from: '', page_to: '' };

function ClauseEditor({ projectId, target, onClose, onSaved }) {
  const [clause, setClause] = useState(target.new ? { ...EMPTY, agreement_type: target.agreement_type } : null);
  const [form, setForm] = useState(target.new ? { ...EMPTY } : null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (target.new) return;
    api(`/projects/${projectId}/clauses/${target.id}`)
      .then((c) => {
        setClause(c);
        setForm({
          source: c.source, clause_no: c.clause_no ?? '', title: c.title ?? '', text: c.text,
          source_date: c.source_date ?? '', page_from: c.page_from ?? '', page_to: c.page_to ?? '',
        });
      })
      .catch(setError);
  }, [projectId, target]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    const body = {
      ...form,
      page_from: form.page_from ? Number(form.page_from) : null,
      page_to: form.page_to ? Number(form.page_to) : null,
    };
    try {
      if (target.new) await api(`/projects/${projectId}/clauses`, { method: 'POST', body: { ...body, agreement_type: clause.agreement_type } });
      else await api(`/projects/${projectId}/clauses/${clause.id}`, { method: 'PATCH', body });
      onSaved();
    } catch (err) {
      setError(err);
    }
  }

  async function remove() {
    if (!window.confirm('Delete this clause? Changes that come from it are deleted too.')) return;
    try {
      await api(`/projects/${projectId}/clauses/${clause.id}`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="page-head">
          <h2>{target.new ? 'Add a clause' : `Clause ${clause?.clause_no ?? ''}`}</h2>
          <button className="link" onClick={onClose}>Close</button>
        </div>
        <ErrorMessage error={error} />
        {clause && !target.new && (
          <p className="muted small">
            {clause.file_name}{clause.volume_no ? ` (Vol. ${clause.volume_no})` : ''} ·{' '}
            <PageLink projectId={projectId} documentId={clause.document_id} from={clause.page_from} to={clause.page_to} /> ·{' '}
            {clause.found_by === 'manual' ? 'corrected by hand' : clause.found_by === 'ai' ? 'found by AI' : 'found by the numbering rules'}
          </p>
        )}
        {form && (
          <form onSubmit={save} className="stack">
            <div className="grid">
              <label>Part
                <select value={form.source} onChange={set('source')}>
                  {Object.entries(SOURCE_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label>Clause number<input value={form.clause_no} onChange={set('clause_no')} placeholder="e.g. 14.1" /></label>
              <label>Date of this part (corrigenda)<input type="date" value={form.source_date} onChange={set('source_date')} /></label>
              <label>Page from<input type="number" min="1" value={form.page_from} onChange={set('page_from')} /></label>
              <label>Page to<input type="number" min="1" value={form.page_to} onChange={set('page_to')} /></label>
            </div>
            <label>Title<input value={form.title} onChange={set('title')} /></label>
            <label>Text<textarea rows="14" value={form.text} onChange={set('text')} /></label>
            <p className="muted small">Saving marks the clause as corrected by hand. Reading the file again keeps it.</p>
            <div className="actions">
              <button type="submit">Save</button>
              {!target.new && <button type="button" className="danger" onClick={remove}>Delete clause</button>}
            </div>
          </form>
        )}
        {clause?.changes?.length > 0 && (
          <>
            <h4>Changes linked to this clause</h4>
            <ul>
              {clause.changes.map((c) => (
                <li key={c.id}>{CHANGE_TEXT[c.change_type]} clause {c.target_clause_no} – {c.status}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
