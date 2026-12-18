// Every call to the Node API goes through here.

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.fields = body?.fields || [];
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
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// Uploads a large PDF in parts. onProgress(fraction 0..1) is called after each part.
// A failed part is retried up to 5 times, continuing from where the server says it got to.
export async function uploadPdf(projectId, file, { agreementType, volumeNo, onProgress }) {
  const base = `/projects/${projectId}/uploads`;
  const start = await api(base, {
    method: 'POST',
    body: { agreement_type: agreementType, volume_no: volumeNo || null, file_name: file.name, size_bytes: file.size },
  });
  const { upload_id: id, chunk_bytes: chunk } = start;
  let offset = 0;
  let failures = 0;
  while (offset < file.size) {
    try {
      const res = await api(`${base}/${id}?offset=${offset}`, {
        method: 'PUT',
        raw: file.slice(offset, Math.min(offset + chunk, file.size)),
      });
      offset = res.received_bytes;
      failures = 0;
      onProgress?.(offset / file.size);
    } catch (error) {
      if (++failures > 5 || (error.status && error.status < 500 && error.status !== 409)) {
        await api(`${base}/${id}`, { method: 'DELETE' }).catch(() => {});
        throw error;
      }
      await new Promise((r) => setTimeout(r, 1000 * failures));
      offset = (await api(`${base}/${id}`)).received_bytes; // ask where to continue
    }
  }
  return api(`${base}/${id}/complete`, { method: 'POST' });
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
