// Search and filters above the list of emails. Gmail does the searching, in the whole mailbox.
import { useEffect, useState } from 'react';
import { PARTY_TEXT } from '../api.js';
import { Icon } from './ui.jsx';

const FILTERS = ['from', 'party', 'since', 'until', 'letter', 'files', 'unread'];

// The filters stand in the address of the page; '' = not set.
export const readFilters = (params) => Object.fromEntries(['box', 'q', ...FILTERS].map((k) => [k, params.get(k) ?? '']));
export const countFilters = (filters) => FILTERS.filter((k) => filters[k]).length;

export function MailFilters({ filters, change, refresh, busy, senders, knownSenders }) {
  const [q, setQ] = useState(filters.q);
  const [from, setFrom] = useState(filters.from);
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 901px)').matches || countFilters(filters) > 0);
  useEffect(() => setQ(filters.q), [filters.q]);
  useEffect(() => setFrom(filters.from), [filters.from]);

  const count = countFilters(filters);
  const typed = q.trim() !== filters.q || from.trim() !== filters.from;
  // Typed words are searched on Enter: every search goes to Google.
  function submit(e) {
    e.preventDefault();
    if (typed) change({ q: q.trim(), from: from.trim() });
    else refresh();
  }
  const pick = (k) => (e) => change({ [k]: e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value });

  return (
    <form onSubmit={submit} className="mail-filters">
      <div className="toolbar">
        <div className="search">
          <Icon name="search" />
          <input type="search" aria-label="Search the mailbox" placeholder="Search Gmail, e.g. a letter number" maxLength={200} value={q}
            onChange={(e) => { setQ(e.target.value); if (!e.target.value) change({ q: '' }); }} />
        </div>
        <button type="submit" className="secondary" disabled={busy && !typed}>{typed ? 'Search' : 'Refresh'}</button>
        <button type="button" className="secondary" aria-expanded={open} aria-controls="mail-filters" onClick={() => setOpen(!open)}>
          <Icon name="filter" />Filters{count > 0 && <span className="count">{count}</span>}
        </button>
        <div className="segments">
          {[['', 'Inbox'], ['all', 'All mail']].map(([k, v]) => <button type="button" key={v} aria-pressed={filters.box === k} onClick={() => change({ box: k })}>{v}</button>)}
        </div>
      </div>
      <datalist id="mail-senders">{Object.entries(senders).map(([address, name]) => <option key={address} value={address}>{name}</option>)}</datalist>
      {open && (
        <div className="filter-row" id="mail-filters">
          <label className="wide">Sender
            <input list="mail-senders" placeholder="Name or email" maxLength={200} value={from} onBlur={() => from.trim() !== filters.from && change({ from: from.trim() })}
              onChange={(e) => { setFrom(e.target.value); if (!e.target.value || senders[e.target.value] !== undefined) change({ from: e.target.value }); }} />
          </label>
          <label>Sent by
            <select value={filters.party} onChange={pick('party')}>
              <option value="">Anyone</option>
              {['authority', 'contractor'].map((k) => <option key={k} value={k} disabled={!knownSenders.includes(k)}>{PARTY_TEXT[k]}{knownSenders.includes(k) ? '' : ' (no email saved)'}</option>)}
            </select>
          </label>
          <DateFilter label="From date" value={filters.since} max={filters.until} onChange={(v) => change({ since: v })} />
          <DateFilter label="To date" value={filters.until} min={filters.since} onChange={(v) => change({ until: v })} />
          <label>Letters
            <select value={filters.letter} onChange={pick('letter')}>
              <option value="">All emails</option>
              <option value="no">Not brought in yet</option>
              <option value="yes">Brought in</option>
            </select>
          </label>
          <div className="filter-checks">
            <label className="inline"><input type="checkbox" checked={Boolean(filters.files)} onChange={pick('files')} />With files</label>
            <label className="inline"><input type="checkbox" checked={Boolean(filters.unread)} onChange={pick('unread')} />Unread</label>
            {count > 0 && <button type="button" className="link" onClick={() => { setFrom(''); change(Object.fromEntries(FILTERS.map((k) => [k, '']))); }}>Clear filters</button>}
          </div>
        </div>
      )}
    </form>
  );
}

// While a year is typed the browser reports years like 0002; those are not searched.
function DateFilter({ label, value, min, max, onChange }) {
  const [date, setDate] = useState(value);
  useEffect(() => setDate(value), [value]);
  return (
    <label>{label}
      <input type="date" value={date} min={min || undefined} max={max || undefined}
        onChange={(e) => {
          setDate(e.target.value);
          if (e.target.value !== value && (!e.target.value || e.target.value >= '2000')) onChange(e.target.value);
        }} />
    </label>
  );
}
