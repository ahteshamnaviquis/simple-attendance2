// Live updates from the backend over a WebSocket (backend/live.js). When someone in
// the academy changes something, the server says which area changed (attendance,
// messages, leaves, ...) and sometimes adds a short alert for this user. Screens
// that show an area reload it at once (useLiveUpdate), and LiveAlerts shows the
// alerts.
//
// It is only a faster way to hear about changes: the badges still check every 30
// seconds, so the website works the same when the connection can't be made (an old
// backend, or a host that doesn't pass WebSockets on). It reconnects by itself.

import { useEffect, useRef, useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL;

let socket = null;
let userId = null;
let retries = 0;
let retryTimer = null;
const listeners = new Set(); // fn(message) for every { type: 'update' } message

// ws(s)://<backend>/api/live?user=<id>, from VITE_API_URL (the page's own address
// when it is empty, as with a proxy).
function liveUrl(id) {
  const url = new URL(API_URL || window.location.origin, window.location.href);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/live';
  url.search = `?user=${encodeURIComponent(id)}`;
  url.hash = '';
  return url.toString();
}

function connect() {
  const id = userId;
  if (!id || typeof WebSocket === 'undefined') return;
  let ws;
  try {
    ws = new WebSocket(liveUrl(id));
  } catch {
    retryLater();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    retries = 0;
  };
  ws.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type !== 'update' || !Array.isArray(message.areas)) return;
    for (const listener of listeners) listener(message);
  };
  ws.onclose = (event) => {
    if (socket !== ws) return; // stopLive, or a newer connection
    socket = null;
    if (event.code === 4001) return; // the server logged this user out
    retryLater();
  };
}

// Waits 2, 4, 8 ... up to 60 seconds between tries.
function retryLater() {
  if (!userId) return;
  retries += 1;
  retryTimer = setTimeout(connect, Math.min(60000, 1000 * 2 ** retries));
}

// After login (and on page load for a saved login). Nothing for the platform owner.
export function startLive(id) {
  if (userId === id && (socket || retryTimer)) return;
  stopLive();
  userId = id;
  retries = 0;
  connect();
}

// On logout.
export function stopLive() {
  userId = null;
  clearTimeout(retryTimer);
  retryTimer = null;
  const ws = socket;
  socket = null;
  ws?.close();
}

// Calls onUpdate(message) whenever one of these areas changes: 'attendance',
// 'messages', 'leaves', 'feedback', 'exams', 'results', 'students', ... (the API
// path after /api/). onUpdate may change between renders.
export function useLiveUpdate(areas, onUpdate) {
  const saved = useRef(onUpdate);
  saved.current = onUpdate;
  const key = [].concat(areas).join(',');
  useEffect(() => {
    const wanted = key.split(',');
    const listener = (message) => {
      if (message.areas.some((area) => wanted.includes(area))) saved.current(message);
    };
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, [key]);
}

// A number that goes up whenever one of these areas changes: add it to a
// useEffect's dependencies to load that data again.
export function useLiveTick(areas) {
  const [tick, setTick] = useState(0);
  useLiveUpdate(areas, () => setTick((t) => t + 1));
  return tick;
}

// The alerts for this user, newest last: [{ id, text }].
export function useLiveAlerts() {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => {
    let next = 0;
    const listener = (message) => {
      if (!message.alert) return;
      next += 1;
      setAlerts((list) => [...list.slice(-3), { id: next, text: String(message.alert), area: message.areas[0] }]);
    };
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);
  const dismiss = (id) => setAlerts((list) => list.filter((a) => a.id !== id));
  return [alerts, dismiss];
}
