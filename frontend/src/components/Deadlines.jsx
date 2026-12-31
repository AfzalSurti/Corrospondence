// Parts shared by the deadlines screen, the first page and the received-letter screen.
import { useState } from 'react';
import { api, formatDate, today } from '../api.js';
import { ErrorMessage } from './ErrorMessage.jsx';
import { Modal } from './ui.jsx';

const DAY = 24 * 60 * 60 * 1000;
export const daysLeft = (date) => Math.round((Date.parse(date) - Date.parse(today())) / DAY);
export const addDays = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

export function DueBadge({ date }) {
  const days = daysLeft(date);
  const text = days < -1 ? `${-days} days late` : days === -1 ? '1 day late' : days === 0 ? 'Due today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
  return <span className={`status ${days <= 0 ? 'bad' : days <= 7 ? 'wait' : ''}`}>{text}</span>;
}

// Add a deadline (deadline = { incoming_id?, kind?, title?, due_date? }) or correct one (it has an id).
export function DeadlineForm({ projectId, deadline, onClose, onSaved }) {
  const [form, setForm] = useState({ title: deadline.title ?? '', due_date: deadline.due_date ?? '', clause_no: deadline.clause_no ?? '' });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const base = `/projects/${projectId}/deadlines`;
      if (deadline.id) await api(`${base}/${deadline.id}`, { method: 'PATCH', body: form });
      else await api(base, { method: 'POST', body: { ...form, incoming_id: deadline.incoming_id ?? null, kind: deadline.kind ?? 'action' } });
      onSaved();
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <Modal title={deadline.id ? 'Correct the deadline' : 'Add a deadline'} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <label>What must be done<input value={form.title} onChange={set('title')} maxLength={500} required autoFocus /></label>
        <div className="grid">
          <label>Due date<input type="date" value={form.due_date} onChange={set('due_date')} required /></label>
          <label>Clause (optional)<input value={form.clause_no} onChange={set('clause_no')} maxLength={20} placeholder="e.g. 44.3" /></label>
        </div>
        <ErrorMessage error={error} />
        <div className="actions end">
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={saving}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

// "Reply by" on a received letter, with the usual periods counted from the day it was received.
export function ReplyBy({ projectId, incoming, deadlines, onChange }) {
  const [custom, setCustom] = useState(null);
  const [error, setError] = useState(null);
  const from = incoming.received_date || today();
  const open = deadlines.filter((d) => d.status !== 'done');

  async function add(days) {
    setError(null);
    try {
      await api(`/projects/${projectId}/deadlines`, {
        method: 'POST',
        body: { incoming_id: incoming.id, kind: 'reply', title: `Reply: ${incoming.subject || 'received letter'}`.slice(0, 500), due_date: addDays(from, days) },
      });
      onChange();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <section className="card">
      <h2>Deadlines</h2>
      {open.length > 0 && (
        <ul className="plain-list">
          {open.map((d) => (
            <li key={d.id}>{d.title}<div className="meta"><span>{formatDate(d.due_date)}</span>{d.status === 'suggested' ? <span className="status wait">To confirm</span> : <DueBadge date={d.due_date} />}</div></li>
          ))}
        </ul>
      )}
      {!open.some((d) => d.kind === 'reply') && (
        <>
          <p className="small muted" style={{ marginBottom: 8 }}>Reply within, counted from {formatDate(from)}:</p>
          <div className="actions">
            {[7, 14, 28].map((n) => <button key={n} type="button" className="secondary" onClick={() => add(n)}>{n} days</button>)}
            <button type="button" className="link" onClick={() => setCustom({ incoming_id: incoming.id, kind: 'reply', title: `Reply: ${incoming.subject || 'received letter'}`.slice(0, 500) })}>Other date</button>
          </div>
        </>
      )}
      <ErrorMessage error={error} />
      {custom && <DeadlineForm projectId={projectId} deadline={custom} onClose={() => setCustom(null)} onSaved={() => { setCustom(null); onChange(); }} />}
    </section>
  );
}

