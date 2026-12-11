// Tests for the live updates (live.js): who may connect to /api/live, and who
// hears about a change, with or without an alert.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
process.env.FRONTEND_URL = 'https://school.example'; // the website allowed to connect
const { startServer, stopServer } = require('./testServer');
const { alertsFor, areaOf } = require('../live');

const START_DATA = {
  users: [
    { id: 'u0', name: 'Super Admin', username: 'superadmin', password: 'super123', role: 'superadmin' },
    { id: 'u1', name: 'Admin User', username: 'admin', password: 'admin123', role: 'admin' },
    { id: 'u2', name: 'Sara Khan', username: 'sara', password: 'teacher123', role: 'teacher' },
    { id: 'u3', name: 'Ali Raza', username: 'ali', password: 'teacher123', role: 'teacher', disabled: true },
    { id: 'u6', name: 'Zara Ahmed', username: 'zara', password: 'parent123', role: 'parent' },
  ],
  classes: [{ id: 'c1', name: 'Class 1', teacherId: 'u2' }],
  students: [{ id: 's1', rollNumber: '1', name: 'Omar', classId: 'c1', guardianName: 'Zara', phone: '1' }],
  parentStudents: [{ id: 'l1', parentId: 'u6', studentId: 's1' }],
};

let baseUrl;
const sockets = [];

test.before(async () => {
  baseUrl = await startServer(START_DATA);
});

test.after(async () => {
  for (const ws of sockets) ws.terminate();
  await stopServer();
});

async function call(method, url, userId, body) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(userId && { 'X-User-Id': userId }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// Connects as a user. Resolves with { messages } (every update received so far)
// once the server said hello; rejects when the server refuses.
function listen(userId, { origin, path = '/api/live' } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}${path}?user=${userId}`, {
      headers: origin ? { Origin: origin } : {},
    });
    sockets.push(ws);
    const messages = [];
    ws.on('message', (data) => {
      const message = JSON.parse(String(data));
      if (message.type === 'hello') resolve({ messages });
      else messages.push(message);
    });
    ws.on('unexpected-response', (req, res) => reject(new Error(`refused: ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

// Waits until fn() is true (the messages arrive a moment after the API answers).
async function eventually(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('only active users of an academy, from the website, may connect', async () => {
  await listen('u1');
  await listen('u1', { origin: 'https://school.example' }); // the allowed frontend
  await listen('u1', { path: '/att/api/live' }); // behind a folder, like the rest of the API
  await assert.rejects(listen('nobody'), /401/);
  await assert.rejects(listen('u3'), /401/); // disabled
  await assert.rejects(listen('u1', { origin: 'https://evil.example' }));
  await assert.rejects(listen('u1', { path: '/api/other' }));
});

test('a complaint from a teacher alerts the school office, and only refreshes the others', async () => {
  const admin = await listen('u1');
  const head = await listen('u0');
  const parent = await listen('u6');
  const teacher = await listen('u2');

  const sent = await call('POST', '/api/feedback', 'u2', { kind: 'complaint', subject: 'Projector', body: 'It is broken' });
  assert.equal(sent.status, 201);

  const alerted = (box) => box.messages.find((m) => m.alert);
  assert.ok(await eventually(() => alerted(admin) && alerted(head)));
  assert.deepEqual(alerted(admin), { type: 'update', areas: ['feedback'], alert: 'Sara Khan sent a complaint' });
  assert.ok(await eventually(() => parent.messages.length > 0));
  await pause(100);
  assert.deepEqual(parent.messages, [{ type: 'update', areas: ['feedback'] }]); // no alert, no details
  assert.deepEqual(teacher.messages, []); // not for your own action
});

test("a parent's message to the school alerts the office, not the teachers", async () => {
  const admin = await listen('u1');
  const teacher = await listen('u2');

  const sent = await call('POST', '/api/parent/messages', 'u6', { to: 'school', body: 'Omar is sick today' });
  assert.equal(sent.status, 201);

  assert.ok(await eventually(() => admin.messages.some((m) => m.alert)));
  assert.equal(admin.messages.find((m) => m.alert).alert, 'New message from Zara Ahmed');
  await pause(100);
  assert.ok(teacher.messages.every((m) => !m.alert));
  assert.ok(teacher.messages.some((m) => m.areas.includes('messages')));
});

test('reading changes nothing, and failed changes send nothing', async () => {
  const admin = await listen('u1');
  await call('GET', '/api/feedback', 'u2');
  const refused = await call('POST', '/api/feedback', 'u2', { kind: 'nonsense' });
  assert.equal(refused.status, 400);
  await pause(200);
  assert.deepEqual(admin.messages, []);
});

test('alert texts for the other actions', () => {
  const teacher = { id: 'u2', name: 'Sara Khan', role: 'teacher' };
  const parent = { id: 'u6', name: 'Zara Ahmed', role: 'parent' };
  const head = { id: 'u0', name: 'Super Admin', role: 'superadmin' };

  assert.equal(areaOf('/api/attendance/r1'), 'attendance');
  assert.equal(areaOf('/api/parent/messages'), 'messages');

  assert.deepEqual(alertsFor('POST', '/api/attendance', teacher, { className: 'Class 1' }), [
    { to: { roles: ['superadmin', 'admin'] }, area: 'attendance', alert: 'Sara Khan submitted attendance for Class 1' },
  ]);
  assert.equal(alertsFor('PUT', '/api/attendance/r1', teacher, { className: 'Class 1' })[0].alert, 'Sara Khan updated attendance for Class 1');
  assert.deepEqual(alertsFor('POST', '/api/leaves', parent, { studentName: 'Omar' })[0], {
    to: { roles: ['admin'] },
    area: 'leaves',
    alert: 'Zara Ahmed applied for leave for Omar',
  });
  assert.deepEqual(alertsFor('POST', '/api/leaves/l9/review', head, { parentId: 'u6', studentName: 'Omar', status: 'approved' })[0], {
    to: { userIds: ['u6'] },
    area: 'leaves',
    alert: 'The leave for Omar was approved',
  });
  const exam = { name: 'Monthly Test', className: 'Class 1', status: 'open', subjects: [{ subjectId: 'sub1', subjectName: 'English' }] };
  assert.deepEqual(alertsFor('POST', '/api/exams/e1/subjects/sub1/submit', teacher, exam)[0], {
    to: { roles: ['superadmin'] },
    area: 'exams',
    alert: 'Sara Khan submitted English marks for Monthly Test (Class 1)',
  });
  assert.deepEqual(alertsFor('POST', '/api/exams/e1/publish', head, { ...exam, status: 'published' })[0].to, { roles: ['parent'] });
  assert.deepEqual(alertsFor('POST', '/api/messages', teacher, { messages: [{ parentId: 'u6' }, { parentId: 'u6' }] })[0].to, {
    userIds: ['u6'],
  });
  assert.deepEqual(alertsFor('POST', '/api/parent/messages', parent, { teacherId: 'u2' })[0].to, { userIds: ['u2'] });
  assert.deepEqual(alertsFor('POST', '/api/students', head, { id: 's2' }), []); // refresh only
});
