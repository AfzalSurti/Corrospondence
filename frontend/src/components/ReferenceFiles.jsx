// Reference files for one reply: earlier letters, approvals, records ... The AI reads them before it drafts.
import { useCallback, useEffect, useState } from 'react';
import { ATTACHMENT_TYPES, api, formatBytes, uploadAttachment } from '../api.js';
import { usePoll } from '../hooks.js';
import { ErrorMessage } from './ErrorMessage.jsx';
import { Icon, useDialogs } from './ui.jsx';

const MAX_BYTES = 25 * 1024 * 1024;
const extension = (name) => name.split('.').pop().toLowerCase();

// The files that can be used, and a sentence about those that cannot.
function sortOut(list) {
  const good = [], bad = [];
  for (const f of list) (ATTACHMENT_TYPES[extension(f.name)] && f.size > 0 && f.size <= MAX_BYTES ? good : bad).push(f);
  return { good, problem: bad.length ? new Error(`Not added: ${bad.map((f) => f.name).join(', ')}. Use PDF, Word (.docx), Excel (.xlsx), JPG or PNG, up to 25 MB each.`) : null };
}

function DropFiles({ onFiles, disabled, busyText }) {
  const [over, setOver] = useState(false);
  return (
    <label className={`drop slim ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) onFiles([...e.dataTransfer.files]); }}>
      <Icon name="upload" size={22} />
      <span>
        <strong>{busyText || 'Add reference files'}</strong>
        <span className="muted">Earlier letters, approvals, records. Several at once: PDF, Word, Excel or photo.</span>
      </span>
      <input type="file" multiple disabled={disabled} accept={Object.keys(ATTACHMENT_TYPES).map((x) => `.${x}`).join()}
        onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
    </label>
  );
}

const Row = ({ name, children, onRemove }) => (
  <li>
    <span>{name}<br /><span className="muted small">{children}</span></span>
    {onRemove && <button type="button" className="icon-button" aria-label={`Remove ${name.props?.children ?? name}`} title="Remove" onClick={onRemove}><Icon name="close" size={18} /></button>}
  </li>
);

// Before the letter is in the project: the files wait in the browser.
export function PickReferences({ files, onChange, disabled }) {
  const [problem, setProblem] = useState(null);
  function add(list) {
    const { good, problem: p } = sortOut(list);
    setProblem(p);
    const known = new Set(files.map((f) => `${f.name} ${f.size}`));
    onChange([...files, ...good.filter((f) => !known.has(`${f.name} ${f.size}`))]);
  }
  return (
    <div>
      <h3>Reference files (optional)</h3>
      {files.length > 0 && <ul className="people">{files.map((f) => <Row key={`${f.name} ${f.size}`} name={f.name} onRemove={disabled ? null : () => onChange(files.filter((x) => x !== f))}>{formatBytes(f.size)}</Row>)}</ul>}
      <DropFiles onFiles={add} disabled={disabled} />
      <ErrorMessage error={problem} />
    </div>
  );
}

// For a letter that is in the project: files are stored at once. onBusy(true) while they are being sent.
export function ReferenceFiles({ projectId, incomingId, onBusy }) {
  const { confirm } = useDialogs();
  const [files, setFiles] = useState([]);
  const [sending, setSending] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api(`/projects/${projectId}/incoming/${incomingId}`)
    .then((row) => setFiles(row.attachments.filter((a) => a.is_reference))).catch(setError), [projectId, incomingId]);
  useEffect(() => {
    load();
  }, [load]);
  usePoll(load, files.some((a) => a.status === 'uploaded'), 3000);

  async function add(list) {
    const { good, problem } = sortOut(list);
    setError(problem);
    if (!good.length) return;
    onBusy?.(true);
    try {
      for (const [i, file] of good.entries()) {
        setSending(good.length > 1 ? `Uploading ${i + 1} of ${good.length}…` : 'Uploading…');
        await uploadAttachment(projectId, incomingId, file, { reference: true });
      }
    } catch (err) {
      setError(err);
    }
    setSending(null);
    onBusy?.(false);
    load();
  }
  async function remove(a) {
    if (!(await confirm({ title: 'Remove this reference file?', text: a.file_name, action: 'Remove', danger: true }))) return;
    await api(`/projects/${projectId}/attachments/${a.id}`, { method: 'DELETE' }).catch(setError);
    load();
  }

  return (
    <div>
      <h3>Reference files (optional)</h3>
      {files.length > 0 && (
        <ul className="people">
          {files.map((a) => (
            <Row key={a.id} onRemove={() => remove(a)} name={<a href={`/api/projects/${projectId}/attachments/${a.id}/file`} target="_blank" rel="noreferrer">{a.file_name}</a>}>
              {formatBytes(a.size_bytes)}, {a.status === 'ready' ? 'text read' : a.status === 'failed' ? 'could not be read' : 'reading…'}
            </Row>
          ))}
        </ul>
      )}
      <DropFiles onFiles={add} disabled={Boolean(sending)} busyText={sending} />
      <ErrorMessage error={error} />
    </div>
  );
}
