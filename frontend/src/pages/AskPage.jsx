// Ask the agreement: a question in plain words, answered only from the uploaded agreements and other documents,
// with the exact words and the PDF page as proof.
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { AGREEMENT_TYPES, OTHER_DOCUMENTS, api, formatDateTime, pdfPageLink } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, PageHead, useDialogs } from '../components/ui.jsx';
import { useApi, usePoll, useProject } from '../hooks.js';

const EXAMPLES = ['What is the penalty for delay?', 'Within how many days must a claim be notified?', 'When is retention money released?'];

export function AskPage() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const { confirm } = useDialogs();
  const [project] = useProject();
  const [questions, reload, loadError] = useApi(`/projects/${projectId}/questions`);
  const [text, setText] = useState('');
  const [agreementType, setAgreementType] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  usePoll(reload, questions?.some((q) => q.status === 'waiting'), 1500);

  async function ask(question, type = agreementType) {
    setSending(true);
    setError(null);
    try {
      await api(`/projects/${projectId}/questions`, { method: 'POST', body: { question, agreement_type: type || null } });
      setText('');
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      setSending(false);
    }
  }

  async function remove(q) {
    if (!(await confirm({ title: 'Delete this question?', text: q.question, action: 'Delete', danger: true }))) return;
    await api(`/projects/${projectId}/questions/${q.id}`, { method: 'DELETE' }).catch(setError);
    reload();
  }

  const nothingRead = project && project.counts.clauses === 0
    && !project.agreements.some((a) => a.type === 'other' && a.documents.some((d) => d.status === 'ready'));
  return (
    <>
      <PageHead title="Ask the agreement" intro="Answers come only from the agreements and documents uploaded to this project. Open the page and read it before you rely on an answer." />
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <label>Your question
          <textarea rows="2" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder={`e.g. ${EXAMPLES[0]}`}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim().length > 2 && !sending) ask(text); } }} />
        </label>
        <div className="toolbar">
          <select aria-label="Where to search" value={agreementType} onChange={(e) => setAgreementType(e.target.value)}>
            <option value="">All agreements and documents</option>
            {Object.entries(AGREEMENT_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            <option value="other">{OTHER_DOCUMENTS}</option>
          </select>
          <button type="submit" className="push" disabled={sending || text.trim().length < 3}><Icon name="spark" />Ask</button>
        </div>
        {nothingRead && <div className="note warn"><Icon name="alert" /><div>No agreement has been read yet. <Link to={`/projects/${projectId}`}>Upload the agreement files</Link> first.</div></div>}
        <ErrorMessage error={error} />
      </form>

      <ErrorMessage error={loadError} />
      {!questions && !loadError && <Loading />}
      {questions?.length === 0 && (
        <div className="card">
          <Empty icon="search" title="No questions yet" action={(
            <div className="examples">{EXAMPLES.map((q) => <button key={q} type="button" className="secondary" onClick={() => setText(q)}>{q}</button>)}</div>
          )}>Questions and answers are kept here for everyone on the project.</Empty>
        </div>
      )}
      {questions?.map((q) => (
        <Answer key={q.id} projectId={projectId} q={q} canDelete={user.role === 'admin' || q.created_by === user.id}
          onDelete={() => remove(q)} onRetry={() => ask(q.question, q.agreement_type)} busy={sending} />
      ))}
    </>
  );
}

function Answer({ projectId, q, canDelete, onDelete, onRetry, busy }) {
  return (
    <article className="card answer" aria-busy={q.status === 'waiting'}>
      <div className="card-head">
        <h2>{q.question}</h2>
        {canDelete && q.status !== 'waiting' && <button className="icon-button" aria-label="Delete this question" title="Delete" onClick={onDelete}><Icon name="close" size={18} /></button>}
      </div>
      {q.status === 'waiting' && <p className="muted waiting" role="status"><span className="spinner" />Searching the documents…</p>}
      {q.status === 'failed' && (
        <div className="note bad"><Icon name="alert" /><div>No answer: {q.error}. <button className="link" disabled={busy} onClick={onRetry}>Ask again</button></div></div>
      )}
      {q.status === 'done' && (
        <>
          {!q.found && <p><span className="status wait">Not found in the documents</span></p>}
          <p className="answer-text">{q.answer}</p>
          {q.warnings.map((w) => <div key={w} className="note warn"><Icon name="alert" /><div>{w}</div></div>)}
          {q.sources.length > 0 && (
            <ul className="plain-list">
              {q.sources.map((s, i) => (
                <li key={i}>
                  {s.clause_no && <Link to={`/projects/${projectId}/clauses?agreement_type=${s.agreement_type}&clause_no=${encodeURIComponent(s.clause_no)}`}>Clause {s.clause_no}{s.title ? `: ${s.title}` : ''}</Link>}
                  {s.document_title && <a href={pdfPageLink(projectId, s.document_id)} target="_blank" rel="noreferrer">{s.document_title}</a>}
                  {(s.clause_no || s.document_title) && s.page && ' · '}
                  {s.page && s.document_id && <a href={pdfPageLink(projectId, s.document_id, s.page)} target="_blank" rel="noreferrer">PDF page {s.page}</a>}
                  <div className={`quote ${s.quote_matches ? 'good' : 'bad'}`}>
                    <Icon name={s.quote_matches ? 'check' : 'alert'} size={18} />
                    <span>“{s.quote}”{!s.quote_matches && <strong><br />These words were not found there</strong>}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="muted small">{[q.agreement_type ? AGREEMENT_TYPES[q.agreement_type] ?? OTHER_DOCUMENTS : 'All agreements and documents', q.created_by_name, formatDateTime(q.created_at)].filter(Boolean).join(' · ')}</p>
    </article>
  );
}
