// Admin: every AI call and its cost (docs/BACKBONE.md section 6: every call is recorded).
import { useEffect, useState } from 'react';
import { api, formatDateTime } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

const JOB_TEXT = { draft_letter: 'Letter draft', read_document: 'Reading agreement', split_clauses: 'Finding clauses' };
const money = (v) => `$${Number(v || 0).toFixed(4)}`;
const num = (v) => Number(v || 0).toLocaleString('en-IN');

export function AdminAiUsagePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/admin/ai-usage').then(setData).catch(setError);
  }, []);

  return (
    <>
      <h1>AI usage</h1>
      <ErrorMessage error={error} />
      {data && (
        <>
          <section className="card">
            <h2>By model</h2>
            {data.by_model.length === 0 ? <p className="muted">No AI calls yet.</p> : (
              <table>
                <thead><tr><th>Model</th><th>Calls</th><th>Tokens in</th><th>Tokens out</th><th>Cost</th></tr></thead>
                <tbody>{data.by_model.map((r) => (
                  <tr key={r.model}><td>{r.model}</td><td>{r.calls}</td><td>{num(r.tokens_in)}</td><td>{num(r.tokens_out)}</td><td>{money(r.cost)}</td></tr>
                ))}</tbody>
              </table>
            )}
          </section>
          {data.by_project.length > 0 && (
            <section className="card">
              <h2>By project</h2>
              <table>
                <thead><tr><th>Project</th><th>Calls</th><th>Tokens</th><th>Cost</th><th>Last used</th></tr></thead>
                <tbody>{data.by_project.map((r) => (
                  <tr key={r.project_id ?? 'none'}><td>{r.project_name || '—'}</td><td>{r.calls}</td><td>{num(Number(r.tokens_in) + Number(r.tokens_out))}</td><td>{money(r.cost)}</td><td>{formatDateTime(r.last_used)}</td></tr>
                ))}</tbody>
              </table>
            </section>
          )}
          {data.recent.length > 0 && (
            <section className="card">
              <h2>Latest 100 calls</h2>
              <table>
                <thead><tr><th>When</th><th>What</th><th>Project</th><th>User</th><th>Model</th><th>Tokens</th><th>Cost</th></tr></thead>
                <tbody>{data.recent.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{formatDateTime(r.created_at)}</td><td>{JOB_TEXT[r.job_type] || r.job_type || '—'}</td>
                    <td>{r.project_name || '—'}</td><td>{r.user_name || '—'}</td><td className="small">{r.model}</td>
                    <td>{num(r.tokens_in + r.tokens_out)}</td><td>{money(r.cost)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          )}
        </>
      )}
    </>
  );
}
