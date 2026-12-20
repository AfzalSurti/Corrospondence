// Tabs shown at the top of every project screen.
import { NavLink } from 'react-router';

export function ProjectNav({ projectId, title, counts }) {
  const base = `/projects/${projectId}`;
  return (
    <div className="project-nav">
      {title && <div className="project-title">{title}</div>}
      <nav className="tabs">
        <NavLink to={base} end>Overview</NavLink>
        <NavLink to={`${base}/clauses`}>Clauses</NavLink>
        <NavLink to={`${base}/changes`}>
          Clause changes{counts?.pending_changes ? <span className="badge">{counts.pending_changes}</span> : null}
        </NavLink>
        <NavLink to={`${base}/letters`}>
          Letters{counts?.open_letters ? <span className="badge">{counts.open_letters}</span> : null}
        </NavLink>
      </nav>
    </div>
  );
}
