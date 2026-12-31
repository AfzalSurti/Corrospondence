import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiCached, cached } from './api.js';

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

// Loads data for a screen: const [data, reload, error] = useApi('/projects').
// data is null until the first answer; a screen seen before shows its last data at once and
// then the fresh data. keep: while the path changes (e.g. a search), go on showing the old rows.
export function useApi(path, { keep = false } = {}) {
  const [state, setState] = useState({ path: null, data: null, error: null });
  const asked = useRef(0);
  const shown = useRef(0);
  const reload = useCallback(() => {
    const mine = ++asked.current;
    const isNews = () => { // an older, slower answer must not replace a newer one
      if (mine <= shown.current) return false;
      shown.current = mine;
      return true;
    };
    if (!path) return Promise.resolve();
    return apiCached(path)
      .then((data) => isNews() && setState({ path, data, error: null }))
      .catch((error) => isNews() && setState((s) => ({ path, data: s.path === path ? s.data : cached(path), error })));
  }, [path]);
  useEffect(() => {
    reload();
    return () => { shown.current = asked.current; }; // answers for the old path are ignored
  }, [reload]);
  const own = state.path === path;
  const data = own ? state.data : (path && cached(path)) ?? (keep ? state.data : null);
  return [data, reload, own ? state.error : null];
}

// The open project is loaded once by the layout and shared with the side bar and the screens.
export const ProjectContext = createContext([null, () => {}, null]);
export const useProject = () => useContext(ProjectContext);

export const useLoadProject = (projectId) => useApi(projectId ? `/projects/${projectId}` : null);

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
