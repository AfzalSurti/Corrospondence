import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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

// The open project is loaded once by the layout and shared with the side bar and the screens.
export const ProjectContext = createContext([null, () => {}, null]);
export const useProject = () => useContext(ProjectContext);

export function useLoadProject(projectId) {
  const [state, setState] = useState({ id: null, project: null, error: null });
  const reload = useCallback(() => {
    if (!projectId) return;
    api(`/projects/${projectId}`)
      .then((project) => setState({ id: projectId, project, error: null }))
      .catch((error) => setState((s) => ({ id: projectId, project: s.id === projectId ? s.project : null, error })));
  }, [projectId]);
  useEffect(() => {
    reload();
  }, [reload]);
  const current = state.id === projectId; // never show the previous project's data
  return [current ? state.project : null, reload, current ? state.error : null];
}

// Asks before the browser tab is closed while there are unsaved changes.
export function useUnsavedWarning(dirty) {
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

// Unsaved typing is kept in this browser tab, so leaving a screen does not lose it.
// It is given back only while the saved data it was based on is still the same.
const draftKey = (key) => `draft:${key}`;
export function readDraft(key, base) {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(key)));
    return draft && draft.base === base ? draft.form : null;
  } catch {
    return null;
  }
}
export const clearDraft = (key) => sessionStorage.removeItem(draftKey(key));
export function useKeepDraft(key, base, form, changed) {
  useEffect(() => {
    if (!form || base === undefined) return;
    try {
      if (changed) sessionStorage.setItem(draftKey(key), JSON.stringify({ base, form }));
      else clearDraft(key);
    } catch { /* storage full: typing still works, it is only not kept */ }
  }, [key, base, form, changed]);
}
// Drafts belong to one person: another login in the same tab starts clean.
export function claimDrafts(userId) {
  if (sessionStorage.getItem('draft-owner') === String(userId)) return;
  Object.keys(sessionStorage).filter((k) => k.startsWith('draft:')).forEach((k) => sessionStorage.removeItem(k));
  sessionStorage.setItem('draft-owner', String(userId));
}
