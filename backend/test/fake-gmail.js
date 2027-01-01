// A small stand-in for Gmail, for the tests and the sample site: an IMAP server with a few emails
// (only the commands the software uses) and an SMTP server that keeps what is sent.
import net from 'node:net';
import { SMTPServer } from 'smtp-server';

export const APP_PASSWORD = 'abcdefghijklmnop';
const quote = (v) => (v == null ? 'NIL' : `"${String(v).replace(/(["\\])/g, '\\$1')}"`);
const word = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString('base64')}?=`);
const who = (a) => (a ? `((${quote(a.name ? word(a.name) : null)} NIL ${quote(a.address.split('@')[0])} ${quote(a.address.split('@')[1])}))` : 'NIL');
const list = (all) => (all?.length ? `(${all.map((a) => who({ address: a }).slice(1, -1)).join('')})` : 'NIL');

const isText = (p) => p.type.startsWith('text/');
const encoded = (p) => (isText(p) ? Buffer.from(p.data) : Buffer.from(Buffer.from(p.data).toString('base64').replace(/.{76}/g, '$&\r\n')));
function structure(node) {
  if (node.children) return `(${node.children.map(structure).join('')} "${node.sub}")`;
  const [type, sub] = node.type.split('/');
  const name = node.name && word(node.name);
  const params = isText(node) ? '("CHARSET" "utf-8")' : name ? `("NAME" ${quote(name)})` : 'NIL';
  const base = `"${type}" "${sub}" ${params} ${quote(node.id)} NIL "${isText(node) ? '8bit' : 'base64'}" ${encoded(node).length}${isText(node) ? ' 1' : ''}`;
  return `(${base} NIL ${node.name ? `("${node.inline ? 'inline' : 'attachment'}" ("FILENAME" ${quote(name)}))` : 'NIL'} NIL)`;
}
function find(node, part) {
  if (!node.children) return node;
  return part.split('.').reduce((n, i) => n?.children?.[Number(i) - 1], node);
}
const envelope = (m) => `(${quote(new Date(m.date).toUTCString())} ${quote(word(m.subject))} ${who(m.from)} ${who(m.from)} ${who(m.replyTo ?? m.from)} ${list(m.to)} ${list(m.cc)} NIL NIL ${quote(m.messageId)})`;

export async function startFakeGmail({ email, messages, others = {}, smtpFails = () => null }) {
  const boxes = { [email]: messages, ...others }; // address -> its emails; all with the same app password
  const log = { commands: [], logins: 0, sent: [] };
  const sockets = new Set();
  const imap = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.write('* OK [CAPABILITY IMAP4rev1 UIDPLUS SPECIAL-USE X-GM-EXT-1] ready\r\n');
    let buffer = '';
    socket.on('data', (data) => {
      buffer += data.toString('latin1');
      for (let end; (end = buffer.indexOf('\r\n')) >= 0;) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        answer(socket, line);
      }
    });
  });
  function answer(socket, line) {
    const [, tag, rest] = /^(\S+) (.*)$/s.exec(line) ?? [];
    if (!tag) return;
    const upper = rest.toUpperCase();
    const messages = boxes[socket.user] ?? [];
    log.commands.push(upper.startsWith('LOGIN') ? 'LOGIN' : rest);
    const ok = (text = '') => socket.write(`${tag} OK ${text}done\r\n`);
    if (upper.startsWith('LOGIN')) {
      log.logins += 1;
      socket.user = rest.includes(APP_PASSWORD) ? Object.keys(boxes).find((a) => rest.toLowerCase().includes(a)) : undefined;
      if (socket.user) return ok();
      return socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`);
    }
    if (upper.startsWith('CAPABILITY')) return socket.write(`* CAPABILITY IMAP4rev1 UIDPLUS SPECIAL-USE X-GM-EXT-1\r\n${tag} OK done\r\n`);
    if (upper.startsWith('LIST') || upper.startsWith('XLIST')) return socket.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\All) "/" "[Gmail]/All Mail"\r\n${tag} OK done\r\n`);
    if (upper.startsWith('NAMESPACE')) return socket.write(`* NAMESPACE (("" "/")) NIL NIL\r\n${tag} OK done\r\n`);
    if (upper.startsWith('EXAMINE') || upper.startsWith('SELECT')) {
      return socket.write(`* FLAGS (\\Seen)\r\n* ${messages.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 7] ok\r\n* OK [UIDNEXT 9999] ok\r\n${tag} OK [READ-ONLY] done\r\n`);
    }
    if (upper.startsWith('UID SEARCH')) {
      const text = /X-GM-RAW "?([^"]*)"?/i.exec(rest)?.[1].toLowerCase() ?? '';
      const found = messages.filter((m) => matches(m, text)).map((m) => m.uid);
      return socket.write(`* SEARCH ${found.join(' ')}\r\n${tag} OK done\r\n`);
    }
    if (/^(UID )?FETCH/.test(upper)) {
      const byUid = upper.startsWith('UID');
      const [, range] = /FETCH (\S+)/i.exec(rest);
      const wanted = (n) => range.split(',').some((r) => {
        const [a, b = a] = r.split(':').map((x) => (x === '*' ? Infinity : Number(x)));
        return n >= a && n <= b;
      });
      messages.forEach((m, i) => {
        if (!wanted(byUid ? m.uid : i + 1)) return;
        const items = [Buffer.from(`UID ${m.uid}`)];
        if (upper.includes('FLAGS')) items.push(Buffer.from(`FLAGS (${m.seen ? '\\Seen' : ''})`));
        if (upper.includes('INTERNALDATE')) items.push(Buffer.from(`INTERNALDATE "${imapDate(m.date)}"`));
        if (upper.includes('ENVELOPE')) items.push(Buffer.from(`ENVELOPE ${envelope(m)}`));
        if (upper.includes('BODYSTRUCTURE')) items.push(Buffer.from(`BODYSTRUCTURE ${structure(m.body)}`));
        for (const [, part, start, length] of rest.matchAll(/BODY\.PEEK\[([\d.]+(?:\.MIME)?|HEADER|TEXT)\](?:<(\d+)\.(\d+)>)?/gi)) {
          const node = (/^\d/.test(part) && find(m.body, part.replace(/\.MIME$/i, ''))) || m.body;
          let data;
          if (/MIME$|HEADER$/i.test(part)) data = Buffer.from(`Content-Type: ${node.type}${isText(node) ? '; charset=utf-8' : ''}\r\nContent-Transfer-Encoding: ${isText(node) ? '8bit' : 'base64'}\r\n${node.name ? 'Content-Disposition: attachment\r\n' : ''}\r\n`);
          else data = encoded(node);
          if (start !== undefined) data = data.subarray(Number(start), Number(start) + Number(length));
          items.push(Buffer.concat([Buffer.from(`BODY[${part}]${start !== undefined ? `<${start}>` : ''} {${data.length}}\r\n`), data]));
        }
        socket.write(Buffer.concat([Buffer.from(`* ${i + 1} FETCH (`), ...items.flatMap((x, k) => (k ? [Buffer.from(' '), x] : [x])), Buffer.from(')\r\n')]));
      });
      return ok();
    }
    if (upper.startsWith('LOGOUT')) return socket.end(`* BYE\r\n${tag} OK done\r\n`);
    if (/^(NOOP|CLOSE|UNSELECT|CHECK|ID|ENABLE)/.test(upper)) return ok();
    return socket.write(`${tag} BAD unknown command\r\n`);
  }
  const smtp = new SMTPServer({
    authOptional: false, allowInsecureAuth: true, disabledCommands: ['STARTTLS'], logger: false,
    onAuth: (auth, session, done) => (auth.username in boxes && auth.password === APP_PASSWORD
      ? done(null, { user: auth.username }) : done(Object.assign(new Error('5.7.8 Username and Password not accepted'), { responseCode: 535 }))),
    onData(stream, session, done) {
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('end', () => {
        const fail = smtpFails(session);
        if (fail === 'drop') return session.drop?.() ?? [...smtp.connections].forEach((c) => c._socket.destroy());
        if (fail) return done(Object.assign(new Error(fail), { responseCode: 550 }));
        log.sent.push({ from: session.envelope.mailFrom.address, to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks).toString('utf8') });
        return done();
      });
    },
  });
  smtp.on('error', () => {});
  await new Promise((r) => imap.listen(0, '127.0.0.1', r));
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  return {
    log,
    env: { MAIL_IMAP_HOST: '127.0.0.1', MAIL_IMAP_PORT: String(imap.address().port), MAIL_SMTP_HOST: '127.0.0.1', MAIL_SMTP_PORT: String(smtp.server.address().port), MAIL_PLAIN: '1' },
    dropConnections: () => sockets.forEach((s) => s.destroy()),
    async stop() {
      sockets.forEach((s) => s.destroy());
      await new Promise((r) => imap.close(r));
      await new Promise((r) => smtp.close(r));
    },
  };
}

// The part of Gmail's search language that the software writes: the filters, and plain words.
function matches(m, search) {
  const sender = `${m.from.name} ${m.from.address}`.toLowerCase();
  const one = (term) => {
    const [, key, value] = /^(\w+):(.*)$/.exec(term) ?? [];
    if (key === 'from') return value.replace(/[()]/g, '').split(' ').every((w) => sender.includes(w));
    if (key === 'after') return Date.parse(m.date) / 1000 > Number(value);
    if (key === 'before') return Date.parse(m.date) / 1000 < Number(value);
    if (key === 'rfc822msgid') return m.messageId.toLowerCase() === `<${value}>`;
    if (term === 'has:attachment') return Boolean(m.body.children?.some((p) => p.name && !p.inline));
    if (term === 'is:unread') return !m.seen;
    return `${m.subject} ${sender}`.toLowerCase().includes(term.replace(/^\(|\)$/g, ''));
  };
  const filters = search.match(/\{[^}]*\}|from:\([^)]*\)|(?:from|after|before|has|is):\S+/g) ?? [];
  const words = filters.reduce((s, f) => s.replace(f, ''), search).trim();
  return [...filters, words].every((f) => (f.startsWith('{') ? f.slice(1, -1).split(' ').some(one) : one(f)));
}

function imapDate(date) {
  const d = new Date(date);
  const [, day, month, year, time] = /(\d\d) (\w{3}) (\d{4}) ([\d:]{8})/.exec(d.toUTCString());
  return `${day}-${month}-${year} ${time} +0000`;
}

// Three emails: a contractor's letter with files, a plain email from the Authority, an HTML newsletter.
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
export function sampleMessages({ pdf = PDF } = {}) {
  return [
    {
      uid: 11, seen: true, date: '2026-12-20T06:00:00Z', subject: 'Weekly offers', messageId: '<news@shop.example>',
      from: { name: 'Shop', address: 'news@shop.example' }, to: ['ae.project@gmail.com'],
      body: { type: 'text/html', data: '<html><head><style>p{color:red}</style><title>x</title></head><body><p>Hello&nbsp;&amp; welcome</p><script>alert(1)</script><table><tr><td>A</td><td>B</td></tr></table>5 &lt; 6</body></html>' },
    },
    {
      uid: 12, date: '2026-12-24T20:00:00Z', subject: 'Status of revised work programme', messageId: '<status@piu.example>',
      from: { name: 'Project Director', address: 'pd@piu-authority.in' }, to: ['ae.project@gmail.com'],
      body: { type: 'text/plain', data: 'Please send the status of the revised programme.\r\n\r\n\r\n\r\nPD – NHAI' },
    },
    {
      uid: 15, date: '2026-12-26T05:30:00Z', subject: 'Letter No. SIPL/SS/823 dated 26.12.2026 – Shifting of HT/LT lines (COS-02)', messageId: '<823@contractor.example>',
      from: { name: 'Rakesh Vérma', address: 'pm@sample-infra.in' }, to: ['ae.project@gmail.com'], cc: ['pd@piu-authority.in'],
      body: {
        sub: 'mixed',
        children: [
          { sub: 'alternative', children: [
            { type: 'text/plain', data: 'Dear Sir,\r\nPlease find our compliance of the observations on COS-02.\r\nRegards' },
            { type: 'text/html', data: '<p>Dear Sir,</p><p>Please find our compliance.</p>' }] },
          { type: 'application/pdf', name: 'COS-02 compliance – final.pdf', data: pdf },
          { type: 'image/png', name: 'logo.png', data: PNG, inline: true, id: '<logo>' },
          { type: 'application/zip', name: 'drawings.zip', data: Buffer.from('PK\x05\x06' + '\0'.repeat(18), 'latin1') },
          { type: 'application/pdf', name: 'not-really.pdf', data: Buffer.from('MZ this is a program') },
        ],
      },
    },
  ];
}
