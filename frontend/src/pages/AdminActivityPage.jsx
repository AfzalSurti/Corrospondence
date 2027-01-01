// Admin: who did what, newest first.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, formatDateTime } from '../api.js';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Loading, PageHead } from '../components/ui.jsx';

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
  document_reread: 'Started reading a file again',
  clauses_refound: 'Found clauses again',
  clause_added: 'Added a clause',
  clause_corrected: 'Corrected a clause',
  clause_deleted: 'Deleted a clause',
  clause_change_updated: 'Decided a clause change',
  clause_changes_bulk: 'Decided several clause changes',
  clause_change_added: 'Added a clause change',
  incoming_added: 'Entered an incoming letter',
  incoming_deleted: 'Deleted an incoming letter',
  letter_created: 'Started a letter',
  deadline_added: 'Added a deadline',
  deadline_updated: 'Changed a deadline',
  deadline_deleted: 'Deleted a deadline',
  letter_edited: 'Edited a letter',
  letter_ai_change: 'Asked the AI to change a letter',
  letter_approved: 'Approved a letter',
  letter_issued: 'Issued a letter',
  letter_sent: 'Sent a letter by email',
  letter_not_sent: 'Tried to send a letter; it was not confirmed as sent',
  letter_file_added: 'Added a signed copy',
  mail_connected: 'Connected Gmail',
  mail_disconnected: 'Disconnected Gmail',
  mail_imported: 'Brought in a letter from Gmail',
  letter_deleted: 'Deleted a draft letter',
};

export function AdminActivityPage() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/admin/activity?limit=300').then(setRows).catch(setError);
  }, []);

  return (
    <>
      <PageHead title="Activity" intro="Who did what, newest first. The latest 300 actions are shown." />
      <ErrorMessage error={error} />
      {!rows && !error && <Loading />}
      {rows && (
        <section className="card flush">
          {rows.length === 0 ? <Empty icon="clock" title="Nothing yet" /> : (
            <table>
              <thead><tr><th>What</th><th>Who</th><th>Project</th><th>When</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="main">
                      <strong>{ACTION_TEXT[r.action] ?? r.action}</strong>
                      {r.details?.file_name && ` “${r.details.file_name}”`}
                      {r.details?.email && ` ${r.details.email}`}
                    </td>
                    <td data-l="Who">{r.user_name ?? '—'}</td>
                    <td data-l="Project">{r.project_id ? <Link to={`/projects/${r.project_id}`}>{r.project_name || `Project ${r.project_id}`}</Link> : '—'}</td>
                    <td data-l="When" className="nowrap">{formatDateTime(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
