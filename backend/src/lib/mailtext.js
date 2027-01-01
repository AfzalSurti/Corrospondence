// Turns the parts of an email into plain text and form fields. No network, no database.
// Emails come from outside, so everything here reads the text once from start to end:
// a hostile email can not make it slow.

const MAX_HTML = 2_000_000;
const NEW_LINE = new Set(['br', 'p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'blockquote', 'ul', 'ol', 'hr']);
const SKIP = new Set(['script', 'style', 'title', 'head']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', deg: '°', sect: '§', copy: '©', reg: '®', pound: '£', euro: '€' };

const decodeEntities = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
});

export function tidyText(text) {
  const out = [];
  let empty = 0;
  for (const raw of text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n')) {
    const line = raw.trimEnd();
    empty = line.trim() ? 0 : empty + 1;
    if (empty <= 1) out.push(line.trim() ? line : '');
  }
  return out.join('\n').trim();
}

export function htmlToText(input) {
  const html = input.slice(0, MAX_HTML);
  const out = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open < 0) {
      out.push(html.slice(at));
      break;
    }
    out.push(html.slice(at, open).replace(/\s+/g, ' '));
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-z][a-z0-9]{0,15})/i.exec(html.slice(open, open + 20));
    if (!tag && !/^<[!?/]/.test(html.slice(open, open + 2))) { // a plain "<" in the text
      out.push('<');
      at = open + 1;
      continue;
    }
    const end = html.indexOf('>', open);
    if (end < 0) break;
    at = end + 1;
    const name = tag?.[2].toLowerCase();
    if (SKIP.has(name) && !tag[1]) {
      const close = new RegExp(`</${name}`, 'gi');
      close.lastIndex = at;
      const found = close.exec(html);
      if (!found) {
        if (name === 'head') continue; // never closed: its content is still skipped tag by tag
        break;
      }
      at = found.index;
    } else if (name === 'td' || name === 'th') out.push(tag[1] ? '\t' : '');
    else if (NEW_LINE.has(name)) out.push('\n');
  }
  const lines = decodeEntities(out.join('')).split('\n').map((l) => l.replace(/[ \u00a0]+/g, ' ').trim());
  return tidyText(lines.join('\n'));
}

// ---------- The structure of an email ----------

const isMultipart = (n) => n.type?.startsWith('multipart/');
const nameOf = (n) => n.dispositionParameters?.filename || n.parameters?.name || null;
const isBody = (n) => ['text/plain', 'text/html'].includes(n.type) && n.disposition !== 'attachment' && !nameOf(n);

// The parts that make up the text: [{ part, html, other }]. "other" is the HTML twin of a plain part.
export function bodyParts(node) {
  if (!node) return [];
  if (!isMultipart(node)) return isBody(node) ? [{ part: node.part || '1', html: node.type === 'text/html' }] : [];
  const children = (node.childNodes ?? []).map(bodyParts);
  if (node.type !== 'multipart/alternative') return children.flat();
  const plain = children.find((c) => c.length && c.every((p) => !p.html));
  const html = children.find((c) => c.some((p) => p.html));
  if (plain && html) return [{ ...plain[0], other: html[0] }, ...plain.slice(1)];
  return plain ?? html ?? [];
}

// The attached files: [{ part, name, type, size, inline }]. inline = a picture inside the text (often a logo).
export function fileParts(node, out = []) {
  if (!node) return out;
  if (isMultipart(node)) {
    for (const child of node.childNodes ?? []) fileParts(child, out);
    return out;
  }
  if (isBody(node) || !node.type) return out;
  const email = node.type === 'message/rfc822';
  const name = nameOf(node) || (email ? `${node.envelope?.subject || 'email'}.eml` : `attachment-${node.part || 1}`);
  // Sizes in the structure are of the base64 text, a third larger than the file.
  const size = Math.round((node.size ?? 0) * (node.encoding === 'base64' ? 0.73 : 1));
  out.push({ part: node.part || '1', name, type: node.type, size, inline: node.type.startsWith('image/') && node.disposition !== 'attachment' });
  return out;
}

// ---------- Filling the form ----------

// "Letter No. 823 dated 26.12.2026 - ..." in the subject. Not for "Re:", which repeats an older subject.
export function subjectFacts(subject) {
  const s = String(subject ?? '').slice(0, 1000);
  if (/^\s*re\s*:/i.test(s)) return {};
  const no = /\b(?:letter|lr|ref(?:erence)?)\b\.?\s*(?:no|number)?\b\s*[.:]*\s*([A-Z0-9][A-Z0-9/._()&-]{0,80})/i.exec(s);
  const reference = no?.[1].replace(/[.,(-]+$/, '');
  if (!reference || !/\d/.test(reference)) return {};
  const d = /\b(?:dated|date|dt)\b\s*[.:]*\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/i.exec(s);
  let letterDate = null;
  if (d) {
    const iso = `${d[3].length === 2 ? `20${d[3]}` : d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`;
    const real = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(real.getTime()) && real.toISOString().startsWith(iso)) letterDate = iso;
  }
  return { reference_no: reference, letter_date: letterDate };
}

const PUBLIC_MAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'rediffmail.com', 'icloud.com', 'nic.in', 'gov.in']);

// Who wrote: compares the address with the emails entered for the project's parties.
export function partyOf(address, parties) {
  const from = String(address ?? '').toLowerCase();
  const domain = from.split('@')[1];
  if (!domain) return null;
  const known = parties.filter((p) => p.type !== 'ae_firm').map((p) => ({ type: p.type, emails: emailsIn(p.email) }));
  const exact = known.find((p) => p.emails.includes(from));
  if (exact) return exact.type;
  if (PUBLIC_MAIL.has(domain)) return null;
  const same = known.filter((p) => p.emails.some((e) => e.endsWith(`@${domain}`)));
  return same.length === 1 ? same[0].type : null;
}

// The other way round, for the filter: the addresses and domains that partyOf() counts as this party.
export function sendersOf(type, parties) {
  const domains = (p) => emailsIn(p.email).map((e) => e.split('@')[1]).filter((d) => !PUBLIC_MAIL.has(d));
  const own = parties.filter((p) => p.type === type);
  const others = new Set(parties.filter((p) => p.type !== type && p.type !== 'ae_firm').flatMap(domains));
  return [...new Set([...own.flatMap((p) => emailsIn(p.email)), ...own.flatMap(domains).filter((d) => !others.has(d))])];
}

export const emailsIn = (text) => [...new Set((String(text ?? '').toLowerCase().match(/[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}/g)) ?? [])];
