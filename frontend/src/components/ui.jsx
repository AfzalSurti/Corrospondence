// Small building blocks used by every screen: icons, page header, dialogs, messages.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

// ---------- Icons (drawn on a 24 x 24 grid, coloured by the text around them) ----------

const PATHS = {
  folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6M18 14.5c2.2.8 3.5 2.8 3.5 5.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-6.5 8-6.5s8 2.5 8 6.5',
  logout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  plus: 'M12 5v14M5 12h14',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  alert: 'M12 3.5L22 20H2zM12 10v4.5M12 17v.5',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.5V8',
  right: 'M9 5l7 7-7 7',
  left: 'M15 5l-7 7 7 7',
  pen: 'M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z',
  mail: 'M3 6h18v12.5H3zM3 7l9 6.5L21 7',
  book: 'M12 6.5C10 5 7 4.5 3.5 4.5v14c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-14C17 4.5 14 5 12 6.5zM12 6.5v14',
  swap: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  home: 'M4 11l8-7 8 7v9h-5.5v-6h-5v6H4z',
  spark: 'M12 3l2 6.5 6.5 2.5-6.5 2.5L12 21l-2-6.5L3.5 12 10 9.5z',
  filter: 'M4 6h16M7 12h10M10 18h4',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={name === 'dots' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

// A highway kilometre stone (yellow top = National Highway) carrying the project's short mark.
export function Stone({ text, size = 44 }) {
  const mark = String(text || '').replace(/\s+/g, '').slice(0, 6) || 'NH';
  return (
    <svg className="stone" width={size} height={size * 1.15} viewBox="0 0 40 46" aria-hidden="true">
      <path d="M4 46V18a16 16 0 0 1 32 0v28z" fill="#fff" />
      <path d="M4 20v-2a16 16 0 0 1 32 0v2z" fill="#f7c600" />
      <path d="M4.600 46V18a15.400 15.400 0 0 1 30.800 0v28" fill="none" stroke="#1b2a23" strokeWidth="1.200" />
      <text x="20" y="35" textAnchor="middle" fill="#1b2a23" fontSize={mark.length > 4 ? 8.5 : 11} fontWeight="700">{mark}</text>
    </svg>
  );
}

// The NH number, or the number at the end of the project code ("GSAE2601R" -> "2601R").
export const stoneText = (p) => p?.nh_no?.match(/\d+[A-Z]?/)?.[0] || p?.code?.match(/\d+[A-Z]*$/i)?.[0].slice(-5) || p?.code?.slice(0, 4) || String(p?.id ?? '');

// ---------- Page parts ----------

export function PageHead({ title, tabTitle, back, children, intro, status }) {
  const navigate = useNavigate();
  const canGoBack = window.history.state?.idx > 0; // there is an earlier screen of this site
  const name = tabTitle || (typeof title === 'string' ? title : '');
  useEffect(() => {
    document.title = name ? `${name} · AE Correspondence` : 'AE Correspondence';
  }, [name]);
  return (
    <header className="page-head">
      <div className="page-title">
        {(canGoBack || back) && (
          <div className="crumbs">
            <button type="button" className="secondary back" onClick={() => (canGoBack ? navigate(-1) : navigate(back.to))}><Icon name="left" size={18} />Back</button>
            {back && <Link to={back.to}>{back.label}</Link>}
          </div>
        )}
        <h1>{title}{status && <> {status}</>}</h1>
        {intro && <p className="intro">{intro}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function Loading({ children = 'Loading…' }) {
  return <p className="loading" role="status"><span className="spinner" />{children}</p>;
}

export function Empty({ icon = 'file', title, children, action }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={26} /></span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Progress({ value, max = 100, children }) {
  return (
    <span className="progress">
      <progress value={value ?? 0} max={max} />
      <span className="small">{children}</span>
    </span>
  );
}

// "More" button with a short list of actions. items: [{ label, onClick | to, danger }]
export function Menu({ label = 'More actions', items }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !box.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div className="menu" ref={box}>
      <button type="button" className="icon-button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="dots" /></button>
      {open && (
        <div className="menu-list">
          {shown.map((i) => (i.to
            ? <Link key={i.label} to={i.to}>{i.label}</Link>
            : <button type="button" key={i.label} className={i.danger ? 'danger-text' : ''} onClick={() => { setOpen(false); i.onClick(); }}>{i.label}</button>))}
        </div>
      )}
    </div>
  );
}

// ---------- Dialogs and messages ----------

export function Modal({ title, onClose, wide, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el.open) el.showModal(); // the browser keeps the keyboard inside and closes on Esc
    return () => el.close();
  }, []);
  // Close only when the press starts on the backdrop, not when a text selection ends there.
  return (
    <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="modal-inner">
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const DialogContext = createContext(null);
// const { confirm, toast } = useDialogs();
//   await confirm({ title, text, action, danger })            -> true or false
//   await confirm({ title, action, input: { label, ... } })   -> the typed text or false
//   toast('Saved')
export const useDialogs = () => useContext(DialogContext);

export function DialogProvider({ children }) {
  const [ask, setAsk] = useState(null);
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(0);

  const confirm = useCallback((options) => new Promise((resolve) => setAsk({ ...options, resolve })), []);
  const toast = useCallback((message) => {
    const id = nextId.current++;
    setToasts((t) => [...t, { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);
  const [value] = useState({ confirm, toast });
  const answer = (result) => {
    ask.resolve(result);
    setAsk(null);
  };

  return (
    <DialogContext.Provider value={value}>
      {children}
      {ask && (
        <Modal title={ask.title} onClose={() => answer(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); answer(ask.input ? new FormData(e.currentTarget).get('value') : true); }}>
            {ask.text && <p>{ask.text}</p>}
            {ask.input && (
              <label>{ask.input.label}
                <input name="value" type={ask.input.type || 'text'} minLength={ask.input.minLength} min={ask.input.min} max={ask.input.max} defaultValue={ask.input.value} autoComplete="off" required autoFocus />
              </label>
            )}
            <div className="actions end">
              <button type="button" className="secondary" onClick={() => answer(false)}>Cancel</button>
              <button type="submit" className={ask.danger ? 'danger' : ''}>{ask.action}</button>
            </div>
          </form>
        </Modal>
      )}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast"><Icon name="check" size={18} />{t.message}</div>)}
      </div>
    </DialogContext.Provider>
  );
}
