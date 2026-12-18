// One shared PostgreSQL connection pool for the whole API.
import pg from 'pg';
import { config } from './config.js';

// Return "numeric" columns (money, lengths, percentages) as strings, never as
// floating-point numbers, so amounts are never rounded wrongly.
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => value);
// Return "date" columns as plain 'YYYY-MM-DD' text, so time zones cannot shift a date.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
// Return bigint ids as JavaScript numbers (safe up to 9 thousand million million).
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export function query(text, params) {
  return pool.query(text, params);
}

// Runs fn(client) inside one database transaction: all of it is saved, or none of it.
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
