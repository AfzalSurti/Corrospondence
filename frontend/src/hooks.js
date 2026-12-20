import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

// Calls fn every `ms` milliseconds while `active` is true (e.g. while a job is running).
export function usePoll(fn, active, ms = 3000) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => saved.current(), ms);
    return () => clearInterval(id);
  }, [active, ms]);
}

// The project's name and counts, for the tabs at the top of project screens.

export function useProject(projectId) {
  const [project, setProject] = useState(null);
  const reload = useCallback(() => {
    api(`/projects/${projectId}`).then(setProject).catch(() => {});
  }, [projectId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return [project, reload];
}
