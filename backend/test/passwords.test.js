// Passwords are stored hashed (passwords.js): never as typed, whoever saves them,
// and people still sign in with the password they know.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer } = require('./testServer');
const store = require('../store');
const { checkPassword, hashPassword, isHashed, hashStoredPasswords } = require('../passwords');

const START_DATA = {
  users: [
    { id: 'u0', name: 'Super Admin', username: 'superadmin', password: 'super123', role: 'superadmin' },
    { id: 'u1', name: 'Admin User', username: 'admin', password: 'admin123', role: 'admin' },
  ],
};

let baseUrl;

test.before(async () => {
  baseUrl = await startServer(START_DATA);
});

test.after(stopServer);

async function call(method, url, userId, body) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(userId ? { 'X-User-Id': userId } : {}) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const stored = async (id) => (await store.unscoped(() => store.readData('users'))).find((u) => u.id === id).password;
// Sign-in names carry the school's prefix (such as dat.admin).
const login = async (username, password) => {
  const prefix = (await store.unscoped(() => store.readData('academies')))[0].prefix;
  return call('POST', '/api/login', null, { username: `${prefix}.${username}`, password });
};

test('a hash checks the right password only, and is different every time', async () => {
  const a = await hashPassword('secret1');
  const b = await hashPassword('secret1');
  assert.ok(isHashed(a));
  assert.notEqual(a, b); // own salt each time
  assert.equal(await checkPassword('secret1', a), true);
  assert.equal(await checkPassword('secret2', a), false);
  assert.equal(await checkPassword('', a), false);
  assert.equal(await checkPassword('secret1', 'scrypt$broken'), false);
});

test('starting users and new users are saved hashed, and sign in as before', async () => {
  assert.ok(isHashed(await stored('u1')));
  assert.equal((await login('admin', 'admin123')).status, 200);
  assert.equal((await login('admin', 'wrong')).status, 401);
  assert.equal((await login('nobody', 'admin123')).status, 401);

  const added = await call('POST', '/api/teachers', 'u0', { name: 'Tina Teacher', username: 'tina', password: 'tina-pass' });
  assert.equal(added.status, 201);
  assert.ok(isHashed(await stored(added.body.id)));
  assert.equal((await login('tina', 'tina-pass')).status, 200);

  // A blank password when editing keeps the current (hashed) one.
  const before = await stored(added.body.id);
  await call('PUT', `/api/teachers/${added.body.id}`, 'u0', { name: 'Tina T', username: 'tina', password: '' });
  assert.equal(await stored(added.body.id), before);

  // A new password replaces it, hashed.
  await call('PUT', `/api/teachers/${added.body.id}`, 'u0', { name: 'Tina T', username: 'tina', password: 'new-pass' });
  assert.ok(isHashed(await stored(added.body.id)));
  assert.equal((await login('tina', 'tina-pass')).status, 401);
  assert.equal((await login('tina', 'new-pass')).status, 200);
});

test('a password typed into the database by hand still works and is hashed at sign-in', async () => {
  // Straight into MySQL, as phpMyAdmin would (the store would hash it).
  const plainRow = async (id, password) => {
    const mysql = require('mysql2/promise');
    const { DB } = require('../config');
    const conn = await mysql.createConnection(DB);
    await conn.query('UPDATE users SET password = ? WHERE id = ?', [password, id]);
    await conn.end();
  };

  await plainRow('u1', 'typed-in');
  assert.equal(await stored('u1'), 'typed-in');
  assert.equal((await login('admin', 'typed-in')).status, 200);
  assert.ok(isHashed(await stored('u1')));
  assert.equal((await login('admin', 'typed-in')).status, 200);

  // hashStoredPasswords (npm run hash-passwords) converts them all at once.
  await plainRow('u0', 'by-hand');
  assert.equal(await hashStoredPasswords(), 1);
  assert.ok(isHashed(await stored('u0')));
  assert.equal(await hashStoredPasswords(), 0); // nothing left to do
  assert.equal((await login('superadmin', 'by-hand')).status, 200);
});
