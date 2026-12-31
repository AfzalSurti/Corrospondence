// Admin: every AI call and its cost (docs/BACKBONE.md section 6: every call is recorded).
import { useEffect, useState } from 'react';
import { api, formatDateTime } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Loading, PageHead } from '../components/ui.jsx';

const JOB_TEXT = { draft_letter: 'Letter draft', read_document: 'Reading agreement', split_clauses: 'Finding clauses' };
const money = (v) => `$${Number(v || 0).toFixed(4)}`;
const num = (v) => Number(v || 0).toLocaleString('en-IN');

export function AdminAiUsagePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/admin/ai-usage').then(setData).catch(setError);
  }, []);

  const total = (key) => data.by_model.reduce((sum, r) => sum + Number(r[key] || 0), 0);
  return (
    <>
      <PageHead title="AI usage" intro="Every AI call is recorded with its cost in US dollars." />
      <ErrorMessage error={error} />
      {!data && !error && <Loading />}
      {data?.by_model.length === 0 && <div className="card"><Empty icon="chart" title="No AI calls yet">Costs appear here after the first letter is drafted.</Empty></div>}
      {data?.by_model.length > 0 && (
        <>
          <div className="figures">
            <div><strong>{money(total('cost'))}</strong>total cost</div>
            <div><strong>{num(total('calls'))}</strong>calls</div>
            <div><strong>{num(total('tokens_in') + total('tokens_out'))}</strong>tokens</div>
          </div>
          <section className="card flush">
            <div className="card-head"><h2>By project</h2></div>
            <table>
              <thead><tr><th>Project</th><th className="num">Calls</th><th className="num">Tokens</th><th className="num">Cost</th><th>Last used</th></tr></thead>
              <tbody>{data.by_project.map((r) => (
                <tr key={r.project_id ?? 'none'}><td className="main"><strong>{r.project_name || 'No project'}</strong></td><td data-l="Calls" className="num">{r.calls}</td><td data-l="Tokens" className="num">{num(Number(r.tokens_in) + Number(r.tokens_out))}</td><td data-l="Cost" className="num">{money(r.cost)}</td><td data-l="Last used">{formatDateTime(r.last_used)}</td></tr>
              ))}</tbody>
            </table>
          </section>
          <section className="card flush">
            <div className="card-head"><h2>By model</h2></div>
            <table>
              <thead><tr><th>Model</th><th className="num">Calls</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost</th></tr></thead>
              <tbody>{data.by_model.map((r) => (
                <tr key={r.model}><td className="main"><strong>{r.model}</strong></td><td data-l="Calls" className="num">{r.calls}</td><td data-l="Tokens in" className="num">{num(r.tokens_in)}</td><td data-l="Tokens out" className="num">{num(r.tokens_out)}</td><td data-l="Cost" className="num">{money(r.cost)}</td></tr>
              ))}</tbody>
            </table>
          </section>
          <section className="card flush">
            <div className="card-head"><h2>Latest 100 calls</h2></div>
            <table>
              <thead><tr><th>What</th><th>Project</th><th>Person</th><th>Model</th><th className="num">Tokens</th><th className="num">Cost</th><th>When</th></tr></thead>
              <tbody>{data.recent.map((r) => (
                <tr key={r.id}>
                  <td className="main"><strong>{JOB_TEXT[r.job_type] || r.job_type || 'AI call'}</strong></td>
                  <td data-l="Project">{r.project_name || '—'}</td><td data-l="Person">{r.user_name || '—'}</td><td data-l="Model" className="small">{r.model}</td>
                  <td data-l="Tokens" className="num">{num(r.tokens_in + r.tokens_out)}</td><td data-l="Cost" className="num">{money(r.cost)}</td><td data-l="When" className="nowrap">{formatDateTime(r.created_at)}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
