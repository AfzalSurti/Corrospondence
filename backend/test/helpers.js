// Starts a throw-away PostgreSQL for the tests, applies the migrations and builds the app.
// Nothing here touches a real database or your real storage folder.
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function startTestServer() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ae-test-'));
  const port = 54000 + Math.floor(Math.random() * 900);
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(tmp, 'db'),
    port,
    user: 'postgres',
    password: 'test-password',
    persistent: true, // deleted in stop(): Windows frees the files only a little later
    onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('ae_test');

  process.env.DATABASE_URL = `postgres://postgres:test-password@127.0.0.1:${port}/ae_test`;
  process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-for-tests-0123456789';
  process.env.FILE_STORAGE_DIR = path.join(tmp, 'storage');
  process.env.MAX_UPLOAD_MB = '50';
  process.env.UPLOAD_PART_BYTES ??= '8192'; // small, so the tests really use several parts

  // Imported only now, so they read the settings above.
  const { migrate } = await import('../src/migrate.js');
  const { createApp } = await import('../src/app.js');
  const db = await import('../src/db.js');
  const { hashPassword } = await import('../src/lib/passwords.js');
  await migrate({ log: () => {} });

  async function addUser(name, email, role = 'user', password = 'password-123') {
    const { rows } = await db.query(
      'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, email, await hashPassword(password), role],
    );
    return rows[0].id;
  }

  async function stop() {
    await db.pool.end();
    await pg.stop();
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }

  return { app: createApp(), db, addUser, stop, storageDir: process.env.FILE_STORAGE_DIR };
}
