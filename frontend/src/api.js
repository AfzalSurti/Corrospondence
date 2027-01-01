// Every call to the Node API goes through here.

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.fields = body?.fields || [];
  }
}

// The last answers, so a screen opened again shows at once while the fresh data is loading.
// Only in memory. Emptied by every change and at log-out, so nobody sees another person's data.
const cache = new Map();
let cacheAge = 0;
export const cached = (path) => cache.get(path) ?? null;
export function clearCache() {
  cache.clear();
  cacheAge += 1;
}
export async function apiCached(path) {
  const age = cacheAge;
  try {
    const data = await api(path);
    if (age === cacheAge) {
      cache.delete(path); // put it last: the oldest answers are dropped first
      cache.set(path, data);
      if (cache.size > 40) cache.delete(cache.keys().next().value);
    }
    return data;
  } catch (error) {
    if (error.status) cache.delete(path); // e.g. deleted, or no permission any more
    throw error;
  }
}

export async function api(path, { method = 'GET', body, raw } = {}) {
  const headers = { 'X-Requested-With': 'ae-app' }; // the server refuses change requests without it
  let payload;
  if (raw) {
    headers['Content-Type'] = 'application/octet-stream';
    payload = raw;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (method !== 'GET' && !raw) clearCache();
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const AGREEMENT_TYPES = {
  client_ae: 'Client – Authority Engineer agreement',
  client_contractor: 'Client – Contractor agreement',
};

export function formatBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function formatDateTime(value) {
  return value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

// Files that can be attached to a received letter; the server looks at the content again.
export const ATTACHMENT_TYPES = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
// Sends one file with a letter (one request, up to 25 MB).
export const uploadAttachment = (projectId, incomingId, file, { reference = false } = {}) => uploadFile(
  `/projects/${projectId}/incoming/${incomingId}/attachments${reference ? '?reference=1' : ''}`, file,
  ATTACHMENT_TYPES[file.name.split('.').pop().toLowerCase()] ?? 'application/pdf');
export const uploadPdf = (path, file) => uploadFile(path, file, 'application/pdf');
function uploadFile(path, file, type) {
  return fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'X-Requested-With': 'ae-app', 'Content-Type': type, 'X-File-Name': encodeURIComponent(file.name) },
    body: file,
    credentials: 'same-origin',
  }).then(async (res) => {
    const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
    if (!res.ok) throw new ApiError(res.status, data);
    clearCache();
    return data;
  });
}

export const SOURCE_TEXT = {
  part_1: 'Part I (General Conditions)',
  part_2: 'Part II (Particular Conditions)',
  corrigendum: 'Corrigendum',
  agreement: 'Agreement',
  loa: 'Letter of Acceptance',
  schedule: 'Schedule / Appendix',
  other: 'Other',
};

export const CHANGE_TEXT = { replace: 'Replaces', add_to: 'Adds to', delete: 'Deletes', new: 'New clause' };
export const PARTY_TEXT = { authority: 'Authority', contractor: 'Contractor', other: 'Other' };
export const LETTER_STATUS_TEXT = { draft: 'Draft', approved: 'Approved', issued: 'Issued' };

export function formatDate(value) {
  if (!value) return '';
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return `${d}.${m}.${y}`;
}

// Link that opens a stored agreement PDF at a page (browsers' PDF viewers understand #page=).
export const OTHER_DOCUMENTS = 'Other documents';

export function pdfPageLink(projectId, documentId, page) {
  return `/api/projects/${projectId}/documents/${documentId}/file${page ? `#page=${page}` : ''}`;
}

// Today's date on this computer as YYYY-MM-DD (toISOString would give yesterday early in the morning in India).
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const projectName = (p) => p?.name || p?.name_of_work?.slice(0, 80) || p?.code || (p ? `Project ${p.id}` : '');
