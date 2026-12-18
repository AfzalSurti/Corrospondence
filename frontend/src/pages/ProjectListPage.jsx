import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, formatDateTime } from '../api.js';
import { useAuth } from '../App.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';

export function ProjectListPage() {
  const { user } = useAuth();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/projects').then(setProjects).catch(setError);
  }, []);

  return (
    <>
      <div className="page-head">
        <h1>{user.role === 'admin' ? 'All projects' : 'My projects'}</h1>
        <Link className="button" to="/projects/new">New project</Link>
      </div>
      <ErrorMessage error={error} />
      {projects?.length === 0 && <p className="muted">No projects yet. Create one to get started.</p>}
      {projects?.length > 0 && (
        <table>
          <thead>
            <tr><th>Code</th><th>Project</th><th>Contractor</th><th>Files</th><th>Last change</th></tr>
          </thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id}>
                <td>{p.code || '—'}</td>
                <td><Link to={`/projects/${p.id}`}>{p.name || p.name_of_work?.slice(0, 80) || `Project ${p.id}`}</Link></td>
                <td>{p.contractor_name || '—'}</td>
                <td>{p.document_count}</td>
                <td>{formatDateTime(p.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
