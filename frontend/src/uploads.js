// Uploads of agreement files and other documents. They belong to the whole website, not to one screen, so they carry on
// while the user moves around. Several files can wait in line; each is sent in small parts,
// a few parts at the same time.
//
// The chosen files are also kept in the browser's own storage (IndexedDB) until they have
// arrived. After a refresh, a crash or a closed browser, the upload continues by itself with
// the missing parts the next time the site is open.
import { useSyncExternalStore } from 'react';
import { ApiError, api } from './api.js';

const PARTS_AT_ONCE = 3; // browsers allow 6 connections to a site; the rest is for the screens
const MAX_WAIT_MS = 30000;

let items = []; // { id, userId, projectId, projectName, type, volume, title, description, name, size, file, status, sent, message, startedAt, sentBefore }
let running = false;
let userId = null;
const listeners = new Set();
const finishedListeners = new Set();
const controls = new Map(); // id -> { abort: AbortController, release }

// ---------- For the screens ----------

export const useUploads = () => useSyncExternalStore(subscribe, () => items);
function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// fn(item) is called when a file has been stored on the server. Returns a function that stops it.
export function onUploaded(fn) {
  finishedListeners.add(fn);
  return () => finishedListeners.delete(fn);
}
export const isUploading = (item) => item.status !== 'error';

function update(id, changes) {
  items = items.map((i) => (i.id === id ? { ...i, ...changes } : i));
  listeners.forEach((fn) => fn());
}
function drop(id) {
  controls.get(id)?.release?.();
  controls.delete(id);
  items = items.filter((i) => i.id !== id);
  listeners.forEach((fn) => fn());
}

// "Contractor CA Vol-II.pdf" -> 2, "Contractor CA (2).pdf" -> 2. Only a first guess; the user can change it.
export function volumeFromName(name) {
  const m = /vol(?:ume)?[\s._-]*(\d{1,2}|[ivx]{1,4})(?![a-z0-9])/i.exec(name);
  if (!m) return Number(/\((\d{1,2})\)\.pdf$/i.exec(name)?.[1]) || null;
  if (/\d/.test(m[1])) return Number(m[1]) || null;
  const roman = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'].indexOf(m[1].toLowerCase());
  return roman < 0 ? null : roman + 1;
}

// type: an agreement type, or 'other' with a title and a description.
export async function addUpload({ projectId, projectName, type, file, title = null, description = null }) {
  if (items.some((i) => i.projectId === projectId && i.type === type && i.name === file.name && i.size === file.size)) return;
  const item = {
    id: crypto.randomUUID(), userId, projectId, projectName, type, title, description, volume: type === 'other' ? null : volumeFromName(file.name),
    name: file.name, size: file.size, file,
  };
  if (!(await claim(item.id))) return;
  show(item);
  keep(item);
  run();
}

export function setUploadVolume(id, volume) {
  update(id, { volume });
  const item = items.find((i) => i.id === id);
  if (item) keep(item);
}

export function retryUpload(id) {
  update(id, { status: 'waiting', message: null });
  run();
}

export function cancelUpload(id) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  controls.get(id)?.abort.abort();
  if (item.uploadId) api(`/projects/${item.projectId}/uploads/${item.uploadId}`, { method: 'DELETE' }).catch(() => {});
  forget(id);
  drop(id);
}

// Called after login: continues this person's unfinished uploads.
export async function startUploads(id) {
  userId = id;
  for (const item of await savedItems()) {
    if (item.userId === id && userId === id && !items.some((i) => i.id === item.id) && (await claim(item.id))) show(item);
  }
  run();
}

// Called at logout. The files stay saved and continue when the same person logs in again here.
export function stopUploads() {
  userId = null;
  for (const item of items) {
    controls.get(item.id)?.abort.abort();
    drop(item.id);
  }
}

function show(item) {
  items = [...items, { ...item, status: 'waiting', sent: 0, message: null }];
  listeners.forEach((fn) => fn());
}

// ---------- Sending ----------

async function run() {
  if (running) return;
  running = true;
  let item;
  while ((item = items.find((i) => i.status === 'waiting'))) {
    const abort = new AbortController();
    controls.get(item.id).abort = abort;
    try {
      await send(item, abort.signal);
      const done = items.find((i) => i.id === item.id) ?? item;
      forget(item.id);
      drop(item.id);
      finishedListeners.forEach((fn) => fn(done));
    } catch (error) {
      if (!abort.signal.aborted) update(item.id, { status: 'error', message: error.status === 401 ? 'Log in again to continue' : error.message });
    }
  }
  running = false;
}

async function send(item, signal) {
  const { id, file, projectId } = item;
  const base = `/projects/${projectId}/uploads`;
  update(id, { status: 'uploading' });

  for (;;) {
    // The server answers with the unfinished upload of this same file, if there is one.
    const state = await persist(id, signal, () => api(base, {
      method: 'POST',
      body: { agreement_type: item.type, title: item.title, description: item.description, volume_no: item.volume, file_name: item.name, size_bytes: item.size, file_key: String(file.lastModified) },
    }));
    const size = state.chunk_bytes;
    const partLength = (n) => Math.min(size, item.size - n * size);
    const have = new Set(state.parts);
    const missing = [];
    for (let n = 0; n * size < item.size; n++) if (!have.has(n)) missing.push(n);
    let sentBytes = state.received_bytes;
    const inFlight = new Map(); // part -> bytes on their way
    const report = () => update(id, { sent: sentBytes + [...inFlight.values()].reduce((a, b) => a + b, 0) });
    update(id, { uploadId: state.upload_id, sentBefore: sentBytes, startedAt: Date.now() });
    report();

    const group = new AbortController(); // stops the other parts when one part finds a real problem
    const stopGroup = () => group.abort();
    signal.addEventListener('abort', stopGroup);
    const sender = async () => {
      while (missing.length) {
        const n = missing.shift();
        const blob = file.slice(n * size, n * size + partLength(n));
        await persist(id, group.signal, () => putPart(`/api${base}/${state.upload_id}?offset=${n * size}`, blob, group.signal, (loaded) => {
          inFlight.set(n, Math.min(loaded, blob.size));
          report();
        }));
        inFlight.delete(n);
        sentBytes += blob.size;
        report();
      }
    };
    try {
      await Promise.all(Array.from({ length: PARTS_AT_ONCE }, () => sender().catch((error) => {
        group.abort();
        throw error;
      })));
    } catch (error) {
      if (error.status === 404 && !signal.aborted && (await projectExists(projectId))) continue; // the server no longer has it: start again
      throw error;
    } finally {
      signal.removeEventListener('abort', stopGroup);
    }

    update(id, { status: 'checking' });
    let tries = 0;
    await persist(id, signal, () => {
      tries += 1;
      return api(`${base}/${state.upload_id}/complete`, { method: 'POST', body: { volume_no: items.find((i) => i.id === id)?.volume ?? null } });
    }).catch((error) => {
      // The first answer was lost on the way, but the file had been stored.
      if (error.status === 404 && tries > 1) return;
      throw error;
    });
    return;
  }
}

const projectExists = (projectId) => api(`/projects/${projectId}`).then(() => true, () => false);

// Repeats fn until it works. Only real refusals (not a PDF, no permission...) are errors;
// a lost connection or a restarting server is waited for.
async function persist(id, signal, fn) {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error('Stopped');
    try {
      const result = await fn();
      if (attempt > 0) update(id, { message: null });
      return result;
    } catch (error) {
      const refused = error.status && error.status < 500 && ![408, 429].includes(error.status);
      if (refused || signal.aborted || error.name === 'NotReadableError') throw error;
      update(id, { message: 'No connection. It continues by itself.' });
      await pause(Math.min(MAX_WAIT_MS, 1000 * 2 ** Math.min(attempt, 5)), signal);
    }
  }
}

function pause(ms, signal) {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener('online', end);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    window.addEventListener('online', end);
    signal.addEventListener('abort', end);
  });
}

// XMLHttpRequest instead of fetch: it reports how much of the part has been sent.
function putPart(url, blob, signal, onSent) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open('PUT', url);
    xhr.setRequestHeader('X-Requested-With', 'ae-app');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => {
      let body = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch { /* an error page from the web server, not from the API */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new ApiError(xhr.status, body));
    };
    xhr.onerror = () => reject(new Error('No connection'));
    xhr.onabort = () => reject(new Error('Stopped'));
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort);
    xhr.send(blob);
  });
}

// ---------- Kept in the browser until the file has arrived ----------
// All of this is a bonus: if the browser refuses (private window, full disk), uploads still
// work, they just cannot continue after a refresh.

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const open = indexedDB.open('ae-uploads', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}
async function store(mode, action) {
  try {
    const tx = (await db()).transaction('files', mode);
    const request = action(tx.objectStore('files'));
    return await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch {
    return undefined;
  }
}
const keep = ({ id, userId: owner, projectId, projectName, type, volume, title, description, name, size, file }) =>
  store('readwrite', (s) => s.put({ id, userId: owner, projectId, projectName, type, volume, title, description, name, size, file }));
const forget = (id) => store('readwrite', (s) => s.delete(id));
const savedItems = async () => (await store('readonly', (s) => s.getAll())) ?? [];

// Only one browser tab sends a file. The lock frees itself when that tab is closed.
function claim(id) {
  if (!navigator.locks) {
    controls.set(id, {});
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    navigator.locks.request(`ae-upload-${id}`, { ifAvailable: true }, (lock) => {
      if (!lock) return resolve(false);
      return new Promise((release) => {
        controls.set(id, { release });
        resolve(true);
      });
    });
  });
}

// "38 MB of 160 MB, about 4 min left"
export function uploadText(item) {
  if (item.status === 'waiting') return 'Waiting for its turn';
  if (item.status === 'checking') return 'Checking the file…';
  if (item.message) return item.message;
  const mb = (n) => (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0);
  const seconds = (Date.now() - item.startedAt) / 1000;
  const speed = (item.sent - item.sentBefore) / seconds;
  let left = '';
  if (seconds > 4 && speed > 0) {
    const s = (item.size - item.sent) / speed;
    left = s < 60 ? ', less than a minute left' : `, about ${Math.round(s / 60)} min left`;
  }
  return `${mb(item.sent)} of ${mb(item.size)} MB${left}`;
}
