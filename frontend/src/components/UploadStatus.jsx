// Shows, on every screen, that agreement files are being uploaded and how far they are.
import { Link } from 'react-router';
import { isUploading, uploadText, useUploads } from '../uploads.js';
import { Icon } from './ui.jsx';

export function UploadStatus({ short }) {
  const items = useUploads();
  if (items.length === 0) return null;
  const active = items.filter(isUploading);
  const failed = items.length - active.length;
  const size = active.reduce((sum, i) => sum + i.size, 0);
  const percent = size ? Math.floor((100 * active.reduce((sum, i) => sum + i.sent, 0)) / size) : 0;
  const current = active.find((i) => i.status !== 'waiting') ?? items[0];
  const title = active.length ? `Uploading ${active.length === 1 ? '1 file' : `${active.length} files`}` : `${failed} upload${failed === 1 ? '' : 's'} stopped`;
  if (short) {
    return <Link className="upload-chip" to={`/projects/${current.projectId}`} aria-label={title}><Icon name={active.length ? 'upload' : 'alert'} size={18} />{active.length ? `${percent}%` : failed}</Link>;
  }
  return (
    <Link className="upload-status" to={`/projects/${current.projectId}`}>
      <span className="upload-title"><Icon name={active.length ? 'upload' : 'alert'} size={18} />{title}{active.length > 0 && <strong>{percent}%</strong>}</span>
      {active.length > 0 && <progress value={percent} max="100" aria-label={title} />}
      <small>{current.name}<br />{current.message || uploadText(current)}</small>
      {active.length > 0 && failed > 0 && <small>{failed} stopped</small>}
    </Link>
  );
}
