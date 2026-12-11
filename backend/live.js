// Live updates for the website: a WebSocket at /api/live. When someone changes
// something, the other people of their academy hear about it at once, so their
// badges, lists and open chats refresh without waiting for the next check.
//
//   Connect:  ws(s)://<backend>/api/live?user=<user id>   (like the X-User-Id header)
//   Messages from the server (JSON):
//     { type: 'update', areas: ['attendance'] }
//         something in these areas changed: reload what shows them
//     { type: 'update', areas: ['leaves'], alert: 'Hassan Noor applied for leave for Ahmed Hassan' }
//         the same, plus a short note to show this person
//
// Who hears what:
// - Every change (any POST, PUT or DELETE that worked) sends an update without an
//   alert to everyone in the academy. It says only which area changed, never what.
// - Alerts go only to the people an action is for (see alertsFor): the school
//   office for attendance, leave applications, complaints and parents' messages;
//   the super admin for submitted exam marks; a parent for a message, a decision on
//   their leave or a reply to their complaint; a teacher for a parent's message.
//   Nobody gets an alert for their own action.
//
// This is a hint to refresh, not the data itself: the screens still load
// everything through the normal API. The website keeps checking every 30 seconds
// too, so nothing is lost when a host does not pass WebSockets on.
//
// NOT REAL SECURITY, like X-User-Id: anyone who knows a user's id can listen as them
// (they only learn which areas changed, and alerts meant for that user).

const { WebSocketServer } = require('ws');
const { readData, unscoped } = require('./store');
const { FRONTEND_URLS } = require('./config');

const PING_EVERY_MS = 30000;
const OFFICE = ['superadmin', 'admin'];

// Changes that matter only to the person who made them (their own badge in other
// tabs): nobody else hears about them.
const PERSONAL = ['/api/feedback/seen'];

// The open connections: { socket, user: { id, name, role, academyId }, alive }.
const clients = new Set();

// Finds the signed-in user for a connection: active, in an active academy, not the
// platform owner (who has no academy to follow). Null when there is none.
async function findUser(id) {
  if (!id) return null;
  const [users, academies] = await unscoped(() => Promise.all([readData('users'), readData('academies')]));
  const user = users.find((u) => u.id === id && !u.disabled);
  if (!user || !user.academyId) return null;
  if (!academies.some((a) => a.id === user.academyId && !a.disabled)) return null;
  return { id: user.id, name: user.name, role: user.role, academyId: user.academyId };
}

// Only /api/live, also behind a folder (BASE_PATH or one leading folder, like
// the rest of the API: /att/api/live).
const isLivePath = (pathname) => /^(\/[^/]+)?\/api\/live\/?$/.test(pathname);

// attach(server): starts listening for WebSocket connections on the HTTP server.
function attach(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    // Browsers always say where the page came from: only our own website may
    // connect. (Apps and scripts send no Origin.)
    if (!isLivePath(url.pathname) || (origin && !FRONTEND_URLS.includes(origin))) {
      socket.destroy();
      return;
    }
    let user = null;
    try {
      user = await findUser(url.searchParams.get('user'));
    } catch (err) {
      console.error('Live updates:', err.message);
    }
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = { socket: ws, user, alive: true };
      clients.add(client);
      ws.on('pong', () => {
        client.alive = true;
      });
      ws.on('close', () => clients.delete(client));
      ws.on('error', () => clients.delete(client));
      ws.send(JSON.stringify({ type: 'hello' }));
    });
  });

  // Every 30 seconds: drop connections that stopped answering, and log out
  // users who were disabled (or whose academy was) since they connected.
  const timer = setInterval(async () => {
    for (const client of clients) {
      if (!client.alive) {
        client.socket.terminate();
        clients.delete(client);
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
    if (!clients.size) return;
    try {
      for (const client of clients) {
        if (!(await findUser(client.user.id))) {
          client.socket.close(4001, 'Logged out');
          clients.delete(client);
        }
      }
    } catch (err) {
      console.error('Live updates:', err.message);
    }
  }, PING_EVERY_MS);
  timer.unref();
  server.on('close', () => clearInterval(timer));
}

// send(academyId, message, to): to = { roles?, userIds?, except? }; without
// roles or userIds it goes to everyone in the academy.
function send(academyId, message, { roles, userIds, except } = {}) {
  const text = JSON.stringify(message);
  for (const { socket, user } of clients) {
    if (user.academyId !== academyId || user.id === except) continue;
    if ((roles || userIds) && !roles?.includes(user.role) && !userIds?.includes(user.id)) continue;
    if (socket.readyState === socket.OPEN) socket.send(text);
  }
}

// The area of an API path: /api/attendance/12 -> 'attendance'. A parent's
// messages (/api/parent/messages) are the 'messages' area too.
function areaOf(path) {
  const parts = path.split('/').filter(Boolean); // ['api', 'attendance', '12']
  if (parts[1] === 'parent') return parts[2] === 'messages' ? 'messages' : 'parent';
  return parts[1];
}

// The alerts for one action that worked: [{ to, area, alert }]. body is what the
// route answered with. Anything not listed here only refreshes screens.
function alertsFor(method, path, user, body) {
  const by = user.name;
  const p = path.replace(/\/+$/, '');
  let m;

  if (/^\/api\/attendance$/.test(p) && method === 'POST' && body?.className) {
    return [{ to: { roles: OFFICE }, area: 'attendance', alert: `${by} submitted attendance for ${body.className}` }];
  }
  if (/^\/api\/attendance\/[^/]+$/.test(p) && method === 'PUT' && body?.className) {
    return [{ to: { roles: OFFICE }, area: 'attendance', alert: `${by} updated attendance for ${body.className}` }];
  }
  if (p === '/api/leaves' && method === 'POST' && body?.studentName) {
    return [{ to: { roles: ['admin'] }, area: 'leaves', alert: `${by} applied for leave for ${body.studentName}` }];
  }
  if (/^\/api\/leaves\/[^/]+\/review$/.test(p) && body?.parentId && ['approved', 'rejected'].includes(body.status)) {
    return [
      {
        to: { userIds: [body.parentId] },
        area: 'leaves',
        alert: `The leave for ${body.studentName} was ${body.status}`,
      },
    ];
  }
  if (p === '/api/feedback' && method === 'POST' && body?.kind) {
    return [{ to: { roles: OFFICE }, area: 'feedback', alert: `${by} sent a ${body.kind}` }];
  }
  // Only for a reply the writer hasn't seen (not when just the status changes).
  const unseenReply = body?.reply && body.repliedAt && (!body.replySeenAt || body.replySeenAt < body.repliedAt);
  if (/^\/api\/feedback\/[^/]+\/reply$/.test(p) && body?.fromId && unseenReply) {
    return [{ to: { userIds: [body.fromId] }, area: 'feedback', alert: `The school office replied to your ${body.kind ?? 'message'}` }];
  }
  if ((m = /^\/api\/exams\/[^/]+\/subjects\/([^/]+)\/submit$/.exec(p)) && body?.subjects) {
    const subject = body.subjects.find((s) => s.subjectId === decodeURIComponent(m[1]));
    return [
      {
        to: { roles: ['superadmin'] },
        area: 'exams',
        alert: `${by} submitted ${subject?.subjectName ?? 'the'} marks for ${body.name} (${body.className})`,
      },
    ];
  }
  if (/^\/api\/exams\/[^/]+\/publish$/.test(p) && body?.status === 'published') {
    return [{ to: { roles: ['parent'] }, area: 'results', alert: `Results of ${body.name} are out` }];
  }
  if (p === '/api/messages' && method === 'POST' && Array.isArray(body?.messages)) {
    const parentIds = [...new Set(body.messages.map((msg) => msg.parentId))];
    return [{ to: { userIds: parentIds }, area: 'messages', alert: `New message from ${by}` }];
  }
  if (p === '/api/parent/messages' && method === 'POST' && body) {
    const to = body.teacherId ? { userIds: [body.teacherId] } : { roles: OFFICE };
    return [{ to, area: 'messages', alert: `New message from ${by}` }];
  }
  return [];
}

// Express middleware: after every POST, PUT or DELETE that worked, tell the
// academy. Put it after loadCurrentUser, before the routes.
function liveUpdates(req, res, next) {
  if (!['POST', 'PUT', 'DELETE'].includes(req.method) || !req.user?.academyId) return next();
  const path = req.path; // now, before the routers change req.url
  const user = req.user;
  const academyId = user.academyId;
  let body;
  const json = res.json.bind(res);
  res.json = (data) => {
    body = data;
    return json(data);
  };
  res.on('finish', () => {
    if (res.statusCode >= 300 || !clients.size) return;
    const area = areaOf(path);
    try {
      if (PERSONAL.includes(path.replace(/\/+$/, ''))) {
        send(academyId, { type: 'update', areas: [area] }, { userIds: [user.id] });
        return;
      }
      send(academyId, { type: 'update', areas: [area] }, { except: user.id });
      for (const a of alertsFor(req.method, path, user, body)) {
        send(academyId, { type: 'update', areas: [a.area], alert: a.alert }, { ...a.to, except: user.id });
      }
    } catch (err) {
      console.error('Live updates:', err.message);
    }
  });
  next();
}

module.exports = { attach, liveUpdates, alertsFor, areaOf };
