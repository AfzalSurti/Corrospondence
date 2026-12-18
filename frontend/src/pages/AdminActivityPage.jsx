// Admin: who did what, newest first.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, formatDateTime } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

const ACTION_TEXT = {
  login: 'Logged in',
  password_changed: 'Changed own password',
  user_created: 'Added a user',
  user_updated: 'Changed a user',
  project_created: 'Created project',
  project_updated: 'Edited project',
  project_deleted: 'Deleted project',
  member_added: 'Added a person to project',
  member_removed: 'Removed a person from project',
  document_uploaded: 'Uploaded',
  document_deleted: 'Deleted file',
};

export function AdminActivityPage() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/admin/activity?limit=300').then(setRows).catch(setError);
  }, []);

  return (
    <>
      <h1>Activity</h1>
      <ErrorMessage error={error} />
      <table>
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Project</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{formatDateTime(r.created_at)}</td>
              <td>{r.user_name ?? '—'}</td>
              <td>
                {ACTION_TEXT[r.action] ?? r.action}
                {r.details?.file_name && ` "${r.details.file_name}"`}
                {r.details?.email && ` ${r.details.email}`}
              </td>
              <td>{r.project_id ? <Link to={`/projects/${r.project_id}`}>{r.project_name || `Project ${r.project_id}`}</Link> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
