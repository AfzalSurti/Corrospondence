import { cancelUpload, retryUpload, setUploadVolume, uploadText } from '../uploads.js';
import { Icon, Progress, useDialogs } from './ui.jsx';

// A file on its way to the server.
export function Uploading({ item: u }) {
  const { confirm } = useDialogs();
  const failed = u.status === 'error';
  async function cancel() {
    if (failed || (await confirm({ title: 'Stop this upload?', text: `“${u.name}” is not added to the project.`, action: 'Stop upload', danger: true }))) cancelUpload(u.id);
  }
  return (
    <div className="doc">
      <Icon name="upload" />
      <div>
        <strong>{u.title ?? u.name}</strong>
        {failed ? (
          <>
            <p className="danger-text small">{u.message}</p>
            <button type="button" className="link" onClick={() => retryUpload(u.id)}>Try again</button>
          </>
        ) : <Progress value={u.sent} max={u.size}>{uploadText(u)}</Progress>}
      </div>
      <div className="doc-side">
        {!failed && u.status !== 'checking' && u.type !== 'other' && (
          <label className="inline">Volume
            <input type="number" min="1" max="99" value={u.volume ?? ''}
              onChange={(e) => setUploadVolume(u.id, e.target.value ? Math.min(99, Math.max(1, Math.trunc(Number(e.target.value)))) : null)} />
          </label>
        )}
        <button type="button" className="icon-button" aria-label={`Stop uploading ${u.name}`} title={failed ? 'Remove' : 'Stop'} onClick={cancel}><Icon name="close" size={18} /></button>
      </div>
    </div>
  );
}
