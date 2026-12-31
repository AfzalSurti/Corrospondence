// Clauses of the project's agreements: look up the clause in force by number (with its
// history and pages), search by words, and correct what the reading got wrong.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { AGREEMENT_TYPES, CHANGE_TEXT, SOURCE_TEXT, api, formatDate, pdfPageLink } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, Modal, PageHead, useDialogs } from '../components/ui.jsx';
import { useProject } from '../hooks.js';

// Shows «highlighted» words from the search as <mark>.
export function Snippet({ text }) {
  const parts = String(text ?? '').split(/(«[^»]*»)/g);
  return <>{parts.map((p, i) => (p.startsWith('«') ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>;
}

function PageLink({ projectId, documentId, from, to }) {
  if (!from) return null;
  const label = to && to !== from ? `Pages ${from}–${to}` : `Page ${from}`;
  return documentId ? <a className="nowrap" href={pdfPageLink(projectId, documentId, from)} target="_blank" rel="noreferrer">{label}</a> : <span className="nowrap">{label}</span>;
}

const STEP_TEXT = { base: 'Original text', only_source: 'Only text found', replace: 'Replaced', add_to: 'Added to', delete: 'Deleted', new: 'New clause' };
const dated = (row) => `${SOURCE_TEXT[row.source]}${row.source_date ? `, ${formatDate(row.source_date)}` : ''}`;

export function ClausesPage() {
  const { projectId } = useParams();
  const [, reloadProject] = useProject();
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
  const listCall = useRef(0);
  const lookupCall = useRef(0);

  const lookup = useCallback(async (type, no) => {
    const call = ++lookupCall.current;
    setLookupError(null);
    setInForce(null);
    if (!no) return;
    try {
      const result = await api(`/projects/${projectId}/clauses/in-force?agreement_type=${type}&clause_no=${encodeURIComponent(no)}`);
      if (call === lookupCall.current) setInForce(result);
    } catch (err) {
      if (call === lookupCall.current) setLookupError(err);
    }
  }, [projectId]);

  const loadList = useCallback(async () => {
    const call = ++listCall.current; // an older, slower answer must not replace a newer one
    const q = new URLSearchParams();
    if (search.trim()) q.set('search', search.trim());
    if (source) q.set('source', source);
    if (documentId) q.set('document_id', documentId);
    if (agreementType) q.set('agreement_type', agreementType);
    try {
      const result = await api(`/projects/${projectId}/clauses?${q}`);
      if (call !== listCall.current) return;
      setList(result);
      setError(null);
    } catch (err) {
      if (call === listCall.current) setError(err);
    }
  }, [projectId, search, source, documentId, agreementType]);

  useEffect(() => {
    if (number) lookup(agreementType, number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The list follows the search box and filters, shortly after typing stops.
  useEffect(() => {
    const id = setTimeout(loadList, 300);
    return () => clearTimeout(id);
  }, [loadList]);

  function showInForce(type, no) {
    setNumber(no);
    setAgreementType(type);
    const next = new URLSearchParams(params);
    next.set('clause_no', no);
    next.set('agreement_type', type);
    setParams(next, { replace: true });
    lookup(type, no);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function changeAgreement(type) {
    setAgreementType(type);
    setInForce(null);
    setLookupError(null);
  }

  return (
    <>
      <PageHead title="Clauses">
        <button className="secondary" onClick={() => setOpen({ new: true, agreement_type: agreementType })}><Icon name="plus" />Add a clause</button>
      </PageHead>

      <section className="card lookup">
        <h2>Which clause applies?</h2>
        <form onSubmit={(e) => { e.preventDefault(); showInForce(agreementType, number.trim()); }}>
          <label>Agreement
            <select value={agreementType} onChange={(e) => changeAgreement(e.target.value)}>
              {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Clause number
            <input placeholder="e.g. 14.1" value={number} onChange={(e) => setNumber(e.target.value)} />
          </label>
          <button type="submit" disabled={!number.trim()}>Show clause</button>
        </form>
        <ErrorMessage error={lookupError} />
      </section>
      {inForce && <InForce projectId={projectId} result={inForce} onOpen={setOpen} />}

      <section className="card flush">
        <div className="card-head">
          <h2>All clauses</h2>
          {list && <span className="muted">{list.total > list.clauses.length ? `First ${list.clauses.length} of ${list.total}` : `${list.total} clause${list.total === 1 ? '' : 's'}`}</span>}
        </div>
        <div className="toolbar">
          <div className="search">
            <Icon name="search" />
            <input type="search" aria-label="Search the clauses" placeholder="Search words, e.g. extension of time" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Part of the agreement" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All parts</option>
            {Object.entries(SOURCE_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {documentId && <button type="button" className="secondary" onClick={() => { const next = new URLSearchParams(params); next.delete('document_id'); setParams(next); }}>Only one file shown: show all</button>}
        </div>
        <ErrorMessage error={error} />
        {!list && !error && <Loading />}
        {list?.clauses.length > 0 && (
          <table className="clauses">
            <thead><tr><th>Clause</th><th>Title and text</th><th>Part</th><th>PDF</th><th></th></tr></thead>
            <tbody>
              {list.clauses.map((c) => (
                <tr key={c.id}>
                  <td data-l="Clause" className="nowrap">
                    <span>
                      {c.clause_no ? <button className="link" title="Show the clause in force" onClick={() => showInForce(c.agreement_type, c.clause_no)}><strong>{c.clause_no}</strong></button> : '—'}
                      {c.pending_changes > 0 && <><br /><Link to={`/projects/${projectId}/changes`} className="status wait">Change to check</Link></>}
                    </span>
                  </td>
                  <td className="main">{c.title && <strong>{c.title}</strong>}<div className="muted"><Snippet text={c.snippet} /></div></td>
                  <td data-l="Part" className="small">{dated(c)}{c.found_by === 'manual' ? ' (corrected by hand)' : ''}</td>
                  <td data-l="PDF" className="small"><PageLink projectId={projectId} documentId={c.document_id} from={c.page_from} to={c.page_to} /></td>
                  <td className="act"><button className="icon-button" aria-label={`Open or correct clause ${c.clause_no ?? ''}`} title="Open or correct" onClick={() => setOpen({ id: c.id })}><Icon name="pen" size={18} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list?.total === 0 && (search || source || documentId
          ? <Empty icon="search" title="No clause matches">Try other words or choose “All parts”.</Empty>
          : <Empty icon="book" title="No clauses yet" action={<Link className="button" to={`/projects/${projectId}`}>Go to agreement files</Link>}>Clauses appear here after this agreement has been uploaded and read.</Empty>)}
      </section>

      {open && (
        <ClauseEditor
          projectId={projectId}
          target={open}
          onClose={() => setOpen(null)}
          onSaved={() => { setOpen(null); loadList(); reloadProject(); if (inForce) lookup(agreementType, inForce.clause_no); }}
        />
      )}
    </>
  );
}

function InForce({ projectId, result, onOpen }) {
  const pending = result.pending.length;
  const step = (h) => (
    <>
      <strong>{STEP_TEXT[h.step] ?? h.step}</strong>: {dated(h)}{' · '}
      <PageLink projectId={projectId} documentId={h.document_id} from={h.page_from} to={h.page_to} />
    </>
  );
  return (
    <section className="card in-force" aria-live="polite">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h2>Clause {result.clause_no}{result.title ? `: ${result.title}` : ''}</h2>
        {!result.deleted && result.text && !pending && !result.conflict && <span className="status good">In force</span>}
      </div>
      {pending > 0 && (
        <div className="note warn" style={{ margin: '14px 0 0' }}>
          <Icon name="alert" />
          <div>
            {pending === 1 ? 'One suggested change to this clause is' : `${pending} suggested changes to this clause are`} not confirmed, so the text below does not include {pending === 1 ? 'it' : 'them'}.{' '}
            <Link to={`/projects/${projectId}/changes`}>Check clause changes</Link>
          </div>
        </div>
      )}
      {result.conflict && <div className="note warn" style={{ margin: '14px 0 0' }}><Icon name="alert" /><div>Several clauses have this number and no change links them. Compare them below; the software does not decide.</div></div>}
      {result.deleted ? <p className="deleted">This clause has been deleted.</p> : result.text ? <div className="clause-text">{result.text}</div> : null}

      {result.history.length + pending > 0 && (
        <>
          <h3>How this text came about</h3>
          <ol className="timeline">
            {result.history.map((h, i) => (
              <li key={i}>
                {step(h)}{h.found_by === 'ai' && <span className="muted"> (found by AI)</span>}{' · '}
                <button className="link" onClick={() => onOpen({ id: h.clause_id })}>Open</button>
              </li>
            ))}
            {result.pending.map((h) => (
              <li key={`p${h.change_id}`} className="pending">
                <span className="status wait">Not confirmed</span> {step(h)}
                {h.evidence && <div className="muted small">“{h.evidence}”</div>}
              </li>
            ))}
          </ol>
        </>
      )}
      {result.others.length > 0 && (
        <details open={result.conflict}>
          <summary>{result.others.length} other clause{result.others.length === 1 ? '' : 's'} with this number</summary>
          <p className="muted small prose">For comparison only. The contract's own order of priority (Clause 5.2: Agreement, LOA, Tender, Part II, Part I, others) is guidance; the software does not decide legal conflicts.</p>
          <div className="others">
            {result.others.map((o) => (
              <div key={o.clause_id}>
                <strong>{dated(o)}</strong>{' · '}<PageLink projectId={projectId} documentId={o.document_id} from={o.page_from} to={o.page_to} />{' · '}
                <button className="link" onClick={() => onOpen({ id: o.clause_id })}>Open</button>
                <div className="muted">{o.text.slice(0, 200)}{o.text.length > 200 ? '…' : ''}</div>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

const EMPTY = { source: 'part_1', clause_no: '', title: '', text: '', source_date: '', page_from: '', page_to: '' };

function ClauseEditor({ projectId, target, onClose, onSaved }) {
  const { confirm } = useDialogs();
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
    if (!(await confirm({ title: 'Delete this clause?', text: 'Changes that come from it are deleted too.', action: 'Delete clause', danger: true }))) return;
    try {
      await api(`/projects/${projectId}/clauses/${clause.id}`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <Modal wide title={target.new ? 'Add a clause' : `Clause ${clause?.clause_no ?? ''}`} onClose={onClose}>
      {!form && !error && <Loading />}
      {clause && !target.new && (
        <p className="meta" style={{ margin: '0 0 16px' }}>
          <span>{clause.file_name}{clause.volume_no ? ` (volume ${clause.volume_no})` : ''}</span>
          <PageLink projectId={projectId} documentId={clause.document_id} from={clause.page_from} to={clause.page_to} />
          <span>{clause.found_by === 'manual' ? 'Corrected by hand' : clause.found_by === 'ai' ? 'Found by AI' : 'Found by the numbering rules'}</span>
        </p>
      )}
      {form && (
        <form onSubmit={save} className="stack">
          <div className="grid">
            <label>Clause number<input value={form.clause_no} onChange={set('clause_no')} placeholder="e.g. 14.1" /></label>
            <label>Part
              <select value={form.source} onChange={set('source')}>
                {Object.entries(SOURCE_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {(form.source === 'corrigendum' || form.source_date) && <label>Date of the corrigendum<input type="date" value={form.source_date} onChange={set('source_date')} /></label>}
          </div>
          <label>Title<input value={form.title} onChange={set('title')} /></label>
          <label>Text<textarea rows="12" value={form.text} onChange={set('text')} /></label>
          <div className="grid">
            <label>From PDF page<input type="number" min="1" value={form.page_from} onChange={set('page_from')} /></label>
            <label>To PDF page<input type="number" min="1" value={form.page_to} onChange={set('page_to')} /></label>
          </div>
          {clause?.changes?.length > 0 && (
            <div>
              <h4>Changes linked to this clause</h4>
              <ul>{clause.changes.map((c) => <li key={c.id}>{CHANGE_TEXT[c.change_type]} clause {c.target_clause_no} ({c.status === 'suggested' ? 'to check' : c.status})</li>)}</ul>
            </div>
          )}
          <ErrorMessage error={error} />
          <div className="actions">
            <button type="submit">{target.new ? 'Add clause' : 'Save correction'}</button>
            <button type="button" className="secondary" onClick={onClose}>Cancel</button>
            {!target.new && <button type="button" className="danger-outline push" onClick={remove}>Delete clause</button>}
          </div>
          {!target.new && <p className="hint">Your correction is kept even if the file is read again.</p>}
        </form>
      )}
      {!form && <ErrorMessage error={error} />}
    </Modal>
  );
}
