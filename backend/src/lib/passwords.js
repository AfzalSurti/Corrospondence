// Password hashing with Argon2id. Plain passwords are never stored or logged.
import { hash, verify } from '@node-rs/argon2';

export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(plain) {
  return hash(plain); // Argon2id with the library's recommended settings
}

export async function checkPassword(storedHash, plain) {
  try {
    return await verify(storedHash, plain);
  } catch {
    return false; // damaged hash: treat as a wrong password
  }
}

// A hash of a random password, used so a login with an unknown email takes the
// same time as one with a known email (people can't probe which emails exist).
let dummyHash;
export async function dummyCheck(plain) {
  dummyHash ??= await hash('not-a-real-password-' + Math.random());
  await checkPassword(dummyHash, plain);
  return false;
}
