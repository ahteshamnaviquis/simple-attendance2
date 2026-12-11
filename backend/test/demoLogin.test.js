// API tests for the demo quick login (DEMO_LOGIN in .env).
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');

// "dat.sara" -> "sara": the server gives every username its academy's prefix.
const withoutPrefix = (username) => username.replace(/^[a-z]{3}\./, '');

const START_DATA = {
  users: [
    { id: 'u0', name: 'Super Admin', username: 'superadmin', password: 'super123', role: 'superadmin' },
    { id: 'u1', name: 'Admin User', username: 'admin', password: 'admin123', role: 'admin' },
    { id: 'u2', name: 'Sara Khan', username: 'sara', password: 'teacher123', role: 'teacher' },
    { id: 'u3', name: 'Ali Raza', username: 'ali', password: 'teacher123', role: 'teacher', disabled: true },
    // No class or subject, and no linked child: not offered.
    { id: 'u4', name: 'Bilal Shah', username: 'bilal', password: 'teacher123', role: 'teacher' },
    { id: 'u5', name: 'Hina Malik', username: 'hina', password: 'parent123', role: 'parent' },
    { id: 'u6', name: 'Zara Ahmed', username: 'zara', password: 'parent123', role: 'parent' },
  ],
  classes: [{ id: 'c1', name: 'Class 1', teacherId: 'u2' }],
  students: [{ id: 's1', rollNumber: '1', name: 'Omar', classId: 'c1', guardianName: 'Zara', phone: '1' }],
  parentStudents: [{ id: 'l1', parentId: 'u6', studentId: 's1' }],
};

async function call(baseUrl, method, url, body) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// Each case starts its own server with DEMO_LOGIN set as given. testServer.js
// and the store read the environment when first loaded, so they are loaded
// fresh for each case.
async function withServer(env, fn) {
  const saved = { DEMO_LOGIN: process.env.DEMO_LOGIN, DEMO_LOGIN_USERS: process.env.DEMO_LOGIN_USERS };
  Object.assign(process.env, env);
  for (const file of ['./testServer', '../store', '../config']) delete require.cache[require.resolve(file)];
  const { startServer, stopServer } = require('./testServer');
  try {
    await fn(await startServer(START_DATA));
  } finally {
    await stopServer();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('demo login on: lists active users with data, without passwords, and logs in', async () => {
  await withServer({ DEMO_LOGIN: 'true', DEMO_LOGIN_USERS: '' }, async (baseUrl) => {
    const list = await call(baseUrl, 'GET', '/api/demo-login');
    assert.equal(list.status, 200);
    assert.equal(list.body.enabled, true);
    assert.deepEqual(list.body.users.map((u) => withoutPrefix(u.username)), ['superadmin', 'admin', 'sara', 'zara']);
    assert.ok(list.body.users.every((u) => !('password' in u)));

    const login = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u1' });
    assert.equal(login.status, 200);
    assert.equal(withoutPrefix(login.body.username), 'admin');
    assert.equal(login.body.password, undefined);

    const disabled = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u3' });
    assert.equal(disabled.status, 404);
    const noClasses = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u4' });
    assert.equal(noClasses.status, 404);
    const noChildren = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u5' });
    assert.equal(noChildren.status, 404);
  });
});

test('demo login never offers the review school', async () => {
  await withServer({ DEMO_LOGIN: 'true', DEMO_LOGIN_USERS: '' }, async (baseUrl) => {
    const { body: owner } = await call(baseUrl, 'POST', '/api/login', { username: 'owner', password: 'owner123' });
    const response = await fetch(`${baseUrl}/api/platform/academies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': owner.id },
      body: JSON.stringify({
        name: 'Review School',
        prefix: 'rev',
        superAdmin: { name: 'Review Super Admin', username: 'superadmin', password: 'secret123' },
      }),
    });
    assert.equal(response.status, 201);
    const reviewer = (await response.json()).superAdmins[0];

    const list = await call(baseUrl, 'GET', '/api/demo-login');
    assert.ok(list.body.users.length > 0);
    assert.ok(list.body.users.every((u) => !u.username.startsWith('rev.')));
    const quick = await call(baseUrl, 'POST', '/api/demo-login', { userId: reviewer.id });
    assert.equal(quick.status, 404);
    // Their username and password still work.
    const normal = await call(baseUrl, 'POST', '/api/login', { username: 'rev.superadmin', password: 'secret123' });
    assert.equal(normal.status, 200);
  });
});

test('demo login limited to DEMO_LOGIN_USERS', async () => {
  await withServer({ DEMO_LOGIN: 'true', DEMO_LOGIN_USERS: 'admin, sara' }, async (baseUrl) => {
    const list = await call(baseUrl, 'GET', '/api/demo-login');
    assert.deepEqual(list.body.users.map((u) => withoutPrefix(u.username)), ['admin', 'sara']);
    const other = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u0' });
    assert.equal(other.status, 404);
  });
});

test('demo login off: no users and passwordless login refused', async () => {
  await withServer({ DEMO_LOGIN: 'false', DEMO_LOGIN_USERS: '' }, async (baseUrl) => {
    const list = await call(baseUrl, 'GET', '/api/demo-login');
    assert.deepEqual(list.body, { enabled: false, users: [] });
    const login = await call(baseUrl, 'POST', '/api/demo-login', { userId: 'u1' });
    assert.equal(login.status, 403);
  });
});
