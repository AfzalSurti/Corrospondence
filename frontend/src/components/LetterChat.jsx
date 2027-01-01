// Talking with the AI about one letter: ask something, or let it change the draft.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

export function LetterChat({ letter, waiting, onSend, onUndo }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef(null);
  const { messages } = letter;
  const isDraft = letter.status === 'draft';
  const last = messages.at(-1);

  // The newest message is always in view, without moving the page itself.
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages.length, last?.status]);

  async function send(kind) {
    setSending(true);
    if (await onSend(kind, text.trim())) setText('');
    setSending(false);
  }
  const off = sending || Boolean(waiting) || text.trim().length < 3;

  return (
    <section className="card stack chat">
      <div>
        <h2>Ask or change with AI</h2>
        {messages.length === 0 && <p className="hint">{isDraft ? 'Ask why something is written, or say what should be different.' : 'Ask about this letter.'}</p>}
      </div>
      {messages.length > 0 && (
        <ol className="chat-list" ref={list} tabIndex={0} aria-label="Messages" aria-live="polite">
          {messages.map((m) => (
            <li key={m.id}>
              <div className="chat-me"><span className="small">{m.created_by_name || 'Someone'}, {m.kind === 'change' ? 'change' : 'question'}</span>{m.message}</div>
              <div className="chat-ai">
                {m.status === 'waiting' && <span className="waiting"><span className="spinner" />{m.kind === 'change' ? 'Changing the letter…' : 'Looking it up…'}</span>}
                {m.status === 'failed' && <span className="danger-text">{m.error || 'That did not work.'}</span>}
                {m.status === 'done' && <Answer m={m} canUndo={isDraft && !waiting && m.version_no && m.version_no === letter.version_no} onUndo={() => onUndo(m)} />}
              </div>
            </li>
          ))}
        </ol>
      )}
      <textarea aria-label="Message to the AI" rows="3" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={isDraft ? 'e.g. Make paragraph 2 shorter and give them 10 days' : 'e.g. Which clause is this based on?'} />
      <div className="actions">
        {isDraft && <button disabled={off} onClick={() => send('change')}><Icon name="spark" />Change the letter</button>}
        <button className="secondary" disabled={off} onClick={() => send('question')}>Ask</button>
      </div>
      {isDraft && <p className="hint">“Ask” never changes the letter.</p>}
    </section>
  );
}

function Answer({ m, canUndo, onUndo }) {
  return (
    <>
      <div className="chat-text">{m.answer}</div>
      {m.sources.map((s, i) => (
        <div key={i} className={`quote ${s.quote_matches ? 'good' : 'bad'}`}>
          <Icon name={s.quote_matches ? 'check' : 'alert'} size={18} />
          <span><strong>{s.document_title ? `${s.document_title}${s.page ? `, page ${s.page}` : ''}` : `Clause ${s.clause_no}`}{s.quote_matches ? '' : ': quote not found'}</strong><br />“{s.quote}”</span>
        </div>
      ))}
      {m.warnings.map((w) => <div key={w} className="quote bad"><Icon name="alert" size={18} /><span>{w}</span></div>)}
      {m.changes.length > 0 && (
        <details>
          <summary>See what changed ({m.changes.length})</summary>
          {m.changes.map((c, i) => (
            <div key={i} className="chat-change">
              <strong>{c.part}</strong>
              {c.before && <del>{c.before}</del>}
              {c.after && <ins>{c.after}</ins>}
            </div>
          ))}
        </details>
      )}
      {canUndo && <button className="link small" onClick={onUndo}>Undo this change</button>}
    </>
  );
}
