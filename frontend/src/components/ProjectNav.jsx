// The four screens of a project. Shown in the side bar, and as a strip under the top bar on phones.
import { NavLink } from 'react-router';
import { Icon } from './ui.jsx';

export function ProjectNav({ projectId, counts }) {
  const base = `/projects/${projectId}`;
  return (
    <nav className="project-nav" aria-label="Project">
      <NavLink to={base} end><Icon name="home" />Overview</NavLink>
      <NavLink to={`${base}/clauses`}><Icon name="book" />Clauses</NavLink>
      <NavLink to={`${base}/changes`}>
        <Icon name="swap" />Clause changes
        {counts?.pending_changes > 0 && <span className="count" title="Changes to check">{counts.pending_changes}</span>}
      </NavLink>
      <NavLink to={`${base}/letters`}>
        <Icon name="mail" />Letters
        {counts?.open_letters > 0 && <span className="count" title="Letters not issued yet">{counts.open_letters}</span>}
      </NavLink>
    </nav>
  );
}
