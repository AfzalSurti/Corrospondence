// Documents of a project besides the two agreements: guidelines, minutes, rate lists ...
// The name and description tell the AI what a document is for, so it uses it where it fits.
import { useState } from 'react';
import { api, formatBytes, formatDate } from '../api.js';
import { addUpload, useUploads } from '../uploads.js';
import { ErrorMessage } from './ErrorMessage.jsx';
import { Uploading } from './Uploading.jsx';
import { Icon, Menu, Modal, Progress, useDialogs } from './ui.jsx';

const TYPES = /\.(pdf|docx|xlsx|jpe?g|png)$/i;
const isActive = (job) => ['waiting', 'running'].includes(job?.status);

export function OtherDocuments({ projectId, projectName, documents, jobFor, onChange }) {
  const { confirm } = useDialogs();
  const uploads = useUploads().filter((u) => u.projectId === projectId && u.type === 'other');
  const [form, setForm] = useState(null); // {} = a new document, or the document being corrected
  const [error, setError] = useState(null);

  async function request(url, options) {
    setError(null);
    try {
      await api(`/projects/${projectId}/documents/${url}`, options);
      onChange();
    } catch (err) {
      setError(err);
    }
  }
  async function remove(d) {
    if (await confirm({ title: 'Delete this document?', text: `“${d.title}” is deleted and the AI no longer uses it. This cannot be undone.`, action: 'Delete document', danger: true })) request(d.id, { method: 'DELETE' });
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>Other documents</h2>
        <button type="button" className="secondary" onClick={() => setForm({})}><Icon name="plus" />Add a document</button>
      </div>
      {documents.length + uploads.length === 0 && (
        <p className="muted">Guidelines, minutes of meetings, approvals, rate lists and so on. The AI uses them for drafts and answers where they fit.</p>
      )}
      {documents.map((d) => {
        const job = jobFor(d);
        const active = isActive(job);
        return (
          <div className="doc" key={d.id}>
            <Icon name="file" />
            <div>
              <a href={`/api/projects/${projectId}/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.title}</a>
              <p className="doc-about">{d.description}</p>
              <div className="meta">
                {!active && (d.status === 'ready'
                  ? (Number(d.pages_read) > 0 ? <span className="status good">Read</span> : <span className="status bad">No text found</span>)
                  : d.status === 'failed' ? <span className="status bad">Reading failed</span> : <span className="status wait">Waiting to be read</span>)}
                <span>{d.file_name}</span>
                {d.page_count && <span>{d.page_count} pages</span>}
                <span>{formatBytes(d.size_bytes)}</span>
                <span>{formatDate(d.created_at)}</span>
              </div>
              {active && <Progress value={job.progress}>{job.status === 'waiting' ? 'Waiting to be read' : job.message || 'Reading…'}</Progress>}
              {!active && d.status === 'failed' && d.error && <p className="danger-text small">{d.error.slice(0, 200)}</p>}
            </div>
            <Menu label={`Actions for ${d.title}`} items={[
              { label: 'Edit name and description', onClick: () => setForm(d) },
              !active && { label: 'Read again', onClick: () => request(`${d.id}/read`, { method: 'POST', body: {} }) },
              { label: 'Delete document', danger: true, onClick: () => remove(d) },
            ]} />
          </div>
        );
      })}
      {uploads.map((u) => <Uploading key={u.id} item={u} />)}
      {error && <div style={{ marginTop: 12 }}><ErrorMessage error={error} /></div>}
      {form && (
        <DocumentForm doc={form} onClose={() => setForm(null)} onSave={async ({ file, ...about }) => {
          if (form.id) {
            await api(`/projects/${projectId}/documents/${form.id}`, { method: 'PATCH', body: about });
            onChange();
          } else addUpload({ projectId, projectName, type: 'other', file, ...about });
          setForm(null);
        }} />
      )}
    </section>
  );
}

function DocumentForm({ doc, onClose, onSave }) {
  const [title, setTitle] = useState(doc.title ?? '');
  const [description, setDescription] = useState(doc.description ?? '');
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  function choose(f) {
    if (!f) return;
    if (!TYPES.test(f.name) || f.size === 0) return setError(new Error('This file cannot be read. Use PDF, Word (.docx), Excel (.xlsx), JPG or PNG.'));
    setError(null);
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(TYPES, '').replace(/[_\s]+/g, ' ').trim().slice(0, 200));
  }
  async function submit(e) {
    e.preventDefault();
    if (!doc.id && !file) return setError(new Error('Choose the file first.'));
    setBusy(true);
    try {
      await onSave({ title: title.trim(), description: description.trim(), file });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Modal title={doc.id ? 'Name and description' : 'Add a document'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!doc.id && (
          <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]); }}>
            <Icon name={file ? 'file' : 'upload'} size={28} />
            <span>
              <strong>{file ? file.name : 'Choose the file'}</strong>
              <span className="muted">{file ? `${formatBytes(file.size)}. Click to choose another.` : 'PDF, Word, Excel, JPG or PNG. Drop it here or click.'}</span>
            </span>
            <input type="file" accept=".pdf,.docx,.xlsx,.jpg,.jpeg,.png" onChange={(e) => { choose(e.target.files[0]); e.target.value = ''; }} />
          </label>
        )}
        <label>Name of the document
          <input value={title} required maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Change of Scope guidelines 2024" />
        </label>
        <label>Description
          <textarea rows="3" value={description} required maxLength={2000} onChange={(e) => setDescription(e.target.value)}
            placeholder="What is in it, and when should it be used? e.g. Ministry circular on rates and limits for Change of Scope" />
        </label>
        <p className="hint">The AI reads the name and description to decide when it needs this document.</p>
        <ErrorMessage error={error} />
        <div className="actions end">
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={busy || !title.trim() || !description.trim() || (!doc.id && !file)}>{doc.id ? 'Save' : 'Upload'}</button>
        </div>
      </form>
    </Modal>
  );
}
