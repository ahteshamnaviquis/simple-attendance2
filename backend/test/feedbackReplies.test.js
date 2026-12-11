// Tests for the writer's "new replies" count on complaints and suggestions:
// GET /api/feedback/new-replies, POST /api/feedback/seen and the newReply flag.
// Run with: npm test

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, stopServer } = require('./testServer');
const { alertsFor } = require('../live');

const START_DATA = {
  users: [
    { id: 'u0', name: 'Super Admin', username: 'superadmin', password: 'super123', role: 'superadmin' },
    { id: 'u1', name: 'Admin User', username: 'admin', password: 'admin123', role: 'admin' },
    { id: 'u2', name: 'Sara Khan', username: 'sara', password: 'teacher123', role: 'teacher' },
    { id: 'u6', name: 'Zara Ahmed', username: 'zara', password: 'parent123', role: 'parent' },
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
    headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

const newReplies = async (userId) => (await call('GET', '/api/feedback/new-replies', userId)).body.count;

test('a reply counts as new for the writer until they have seen it', async () => {
  const sent = await call('POST', '/api/feedback', 'u2', { kind: 'complaint', subject: 'Projector', body: 'Broken' });
  assert.equal(sent.status, 201);
  const id = sent.body.id;
  assert.equal(await newReplies('u2'), 0); // no reply yet

  assert.equal((await call('POST', `/api/feedback/${id}/reply`, 'u1', { reply: 'Fixed tomorrow', status: 'open' })).status, 200);
  assert.equal(await newReplies('u2'), 1);
  assert.equal(await newReplies('u6'), 0); // only the writer's own
  assert.equal(await newReplies('u1'), 0);
  const [mine] = (await call('GET', '/api/feedback', 'u2')).body;
  assert.equal(mine.newReply, true);

  // Only the status changes: still the same one new reply.
  await call('POST', `/api/feedback/${id}/reply`, 'u1', { reply: 'Fixed tomorrow', status: 'resolved' });
  assert.equal(await newReplies('u2'), 1);

  assert.equal((await call('POST', '/api/feedback/seen', 'u2')).status, 200);
  assert.equal(await newReplies('u2'), 0);
  assert.equal((await call('GET', '/api/feedback', 'u2')).body[0].newReply, false);
  assert.equal((await call('GET', '/api/feedback', 'u1')).body[0].newReply, undefined); // the office's view

  // A changed reply is new again.
  await call('POST', `/api/feedback/${id}/reply`, 'u0', { reply: 'Fixed today instead', status: 'resolved' });
  assert.equal(await newReplies('u2'), 1);
});

test('only parents and teachers mark their replies as seen', async () => {
  assert.equal((await call('POST', '/api/feedback/seen', 'u1')).status, 403);
  assert.equal((await call('POST', '/api/feedback/seen', 'u6')).status, 200); // nothing to mark: fine
});

test('the writer is alerted only about a reply they have not seen', () => {
  const office = { id: 'u1', name: 'Admin User', role: 'admin' };
  const replied = { fromId: 'u2', kind: 'complaint', reply: 'Done', repliedAt: '2026-12-10T10:00:00.000Z' };
  assert.equal(alertsFor('POST', '/api/feedback/f1/reply', office, { ...replied, replySeenAt: null }).length, 1);
  const seen = { ...replied, replySeenAt: '2026-12-10T11:00:00.000Z' };
  assert.equal(alertsFor('POST', '/api/feedback/f1/reply', office, seen).length, 0); // only the status changed
  assert.equal(alertsFor('POST', '/api/feedback/f1/reply', office, { ...replied, reply: '' }).length, 0);
});
