// Creates the first admin account, or resets an existing account to admin.
// Usage: npm run create-admin -- --email you@firm.com --name "Your Name"
// The password is typed at the prompt (it is not shown on screen and not saved in shell history).
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { pool, query } from '../src/db.js';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../src/lib/passwords.js';

const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
if (!values.email || !values.name) {
  console.error('Usage: npm run create-admin -- --email you@firm.com --name "Your Name"');
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => rl.output.write(s.includes(question) ? s : '');
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const password = process.env.ADMIN_PASSWORD || (await askHidden('Password for the admin: '));
if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
  process.exit(1);
}

const { rows } = await query(
  `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin')
   ON CONFLICT ((lower(email))) DO UPDATE SET name = $1, password_hash = $3, role = 'admin', is_active = true
   RETURNING id, email`,
  [values.name, values.email, await hashPassword(password)],
);
console.log(`Admin ready: ${rows[0].email} (id ${rows[0].id})`);
await pool.end();
