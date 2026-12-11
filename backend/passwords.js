// Passwords are stored hashed, never as typed.
//
// A stored password looks like "scrypt$<salt>$<hash>" (both base64): scrypt is
// built into Node, so nothing extra is installed. Every password gets its own
// random salt, so two users with the same password still have different hashes,
// and the hash cannot be turned back into the password.
//
// - store.js hashes any plain password when a user is saved, so every route,
//   script and seed stores hashes without doing anything itself.
// - checkPassword() still accepts a plain password left in the database (a row
//   added by hand in phpMyAdmin, or not converted yet); server.js then saves it
//   hashed. hashStoredPasswords() converts them all at once: the backend runs it
//   when it starts, and `npm run hash-passwords` runs it by hand.

const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);
const PREFIX = 'scrypt$';
const KEY_BYTES = 64;

const isHashed = (stored) => typeof stored === 'string' && stored.startsWith(PREFIX);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, KEY_BYTES);
  return `${PREFIX}${salt.toString('base64')}$${hash.toString('base64')}`;
}

// The same, without waiting (for scripts that build SQL; scripts/jsonToSql.js).
function hashPasswordSync(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, KEY_BYTES);
  return `${PREFIX}${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Leaves a password that is already hashed (or empty) as it is.
async function ensureHashed(password) {
  if (!password || isHashed(password)) return password;
  return hashPassword(password);
}

// Does `password` (as typed) match `stored`? Compared in constant time.
async function checkPassword(password, stored) {
  if (!stored || !password) return false;
  if (!isHashed(stored)) {
    const a = Buffer.from(String(password));
    const b = Buffer.from(String(stored));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  const [salt, hash] = stored.slice(PREFIX.length).split('$');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(String(password), Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Hash every plain password in the users table (every academy and the owner).
// Returns how many were changed. Safe to run more than once.
async function hashStoredPasswords() {
  const { unscoped, updateData } = require('./store');
  let changed = 0;
  await unscoped(() =>
    updateData('users', (users) => {
      changed = users.filter((u) => u.password && !isHashed(u.password)).length;
      return users; // store.js hashes the plain ones while saving
    })
  );
  return changed;
}

module.exports = { isHashed, hashPassword, hashPasswordSync, ensureHashed, checkPassword, hashStoredPasswords };
