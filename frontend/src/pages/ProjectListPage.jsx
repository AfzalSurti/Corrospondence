import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, projectName } from '../api.js';
import { useAuth } from '../App.jsx';
import { DueBadge, daysLeft } from '../components/Deadlines.jsx';
import { ErrorMessage } from '../components/ErrorMessage.jsx';
import { Empty, Icon, Loading, PageHead, Stone, stoneText } from '../components/ui.jsx';
import { useApi } from '../hooks.js';

export function ProjectListPage() {
  const { user } = useAuth();
  const [projects, , error] = useApi('/projects');
  const [deadlines] = useApi('/deadlines');
  const [q, setQ] = useState('');
  const late = deadlines?.filter((d) => daysLeft(d.due_date) < 0).length;

  const words = q.trim().toLowerCase().split(/\s+/);
  const shown = projects?.filter((p) => {
    const text = [p.code, p.name, p.name_of_work, p.state, p.contractor_name].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });

  return (
    <>
      <PageHead title={user.role === 'admin' ? 'All projects' : 'My projects'}>
        <Link className="button" to="/projects/new"><Icon name="plus" />New project</Link>
      </PageHead>
      <ErrorMessage error={error} />
      {!projects && !error && <Loading />}
      {deadlines?.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Due soon</h2>
            {late > 0 && <span className="status bad">{late} late</span>}
          </div>
          <ul className="deadline-list compact">
            {deadlines.slice(0, 6).map((d) => (
              <li key={d.id}>
                <div>
                  <Link to={d.incoming_id ? `/projects/${d.project_id}/incoming/${d.incoming_id}` : `/projects/${d.project_id}/deadlines`}>{d.title}</Link>
                  <div className="meta"><span>{d.project_name}</span><span>{formatDate(d.due_date)}</span></div>
                </div>
                <DueBadge date={d.due_date} />
              </li>
            ))}
          </ul>
          {deadlines.length > 6 && <p className="muted small">{deadlines.length - 6} more within 14 days. Open a project to see its deadlines.</p>}
        </section>
      )}
      {projects?.length === 0 && (
        <div className="card">
          <Empty icon="folder" title="No projects yet" action={<Link className="button" to="/projects/new">Create your first project</Link>}>
            Create a project, upload its two agreements, then paste a letter you received to get a draft reply.
          </Empty>
        </div>
      )}
      {projects?.length > 0 && (
        <section className="card flush">
          <div className="toolbar">
            <div className="search">
              <Icon name="search" />
              <input type="search" aria-label="Search projects" placeholder="Search by name, code, state or contractor" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <span className="muted">{shown.length === projects.length ? `${projects.length} project${projects.length === 1 ? '' : 's'}` : `${shown.length} of ${projects.length}`}</span>
          </div>
          {shown.length === 0 && <Empty icon="search" title="No project matches">Try fewer words.</Empty>}
          <ul className="project-list" >
            {shown.map((p) => (
              <li key={p.id}>
                <Link to={`/projects/${p.id}`}>
                  <Stone text={stoneText(p)} />
                  <div>
                    <h2>{projectName(p)}</h2>
                    <div className="meta">
                      {p.code && p.code !== projectName(p) && <span>{p.code}</span>}
                      {p.state && <span>{p.state}</span>}
                    </div>
                    {p.name && p.name_of_work && <p className="muted small clamp">{p.name_of_work}</p>}
                  </div>
                  <span className="wide-only small"><span className="muted">Contractor</span><br />{p.contractor_name || 'Not entered'}</span>
                  <span className="tablet-only small"><span className="muted">Files</span><br />{p.document_count}</span>
                  <span className="wide-only small"><span className="muted">Updated</span><br />{formatDateTime(p.updated_at).split(',')[0]}</span>
                  <Icon name="right" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
