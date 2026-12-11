// Short notes in the top-right corner when something happens that is meant for
// this user (live.js): "Sara Khan submitted attendance for Grade 9", "New message
// from the school office". Each one closes by itself after 8 seconds.
//
// While the tab is in the background, the browser's own notification is shown
// too, once the user has allowed it (the link on the first note asks).

import { useEffect, useRef } from 'react';
import { useLiveAlerts } from '../live';
import Icon from './Icon.jsx';

const SHOW_FOR_MS = 8000;

const canNotify = () => typeof Notification !== 'undefined';

function Alert({ alert, onClose }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = setTimeout(() => close.current(), SHOW_FOR_MS);
    return () => clearTimeout(timer);
  }, [alert.id]);
  return (
    <div className="live-alert" role="status">
      <span className="live-alert-dot" aria-hidden="true" />
      <div className="live-alert-text">
        {alert.text}
        {canNotify() && Notification.permission === 'default' && (
          <button type="button" className="link-button live-alert-ask" onClick={() => Notification.requestPermission()}>
            Also notify me when this tab is in the background
          </button>
        )}
      </div>
      <button type="button" className="icon-button live-alert-close" aria-label="Close" onClick={onClose}>
        <Icon name="close" />
      </button>
    </div>
  );
}

export default function LiveAlerts() {
  const [alerts, dismiss] = useLiveAlerts();
  const latest = alerts[alerts.length - 1];

  // The browser's notification, for the newest alert, only while the tab is hidden.
  useEffect(() => {
    if (!latest || !document.hidden || !canNotify() || Notification.permission !== 'granted') return;
    const note = new Notification(document.title || 'EducationHub', { body: latest.text, tag: `live-${latest.id}` });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  }, [latest]);

  if (!alerts.length) return null;
  return (
    <div className="live-alerts no-print" aria-live="polite">
      {alerts.map((alert) => (
        <Alert key={alert.id} alert={alert} onClose={() => dismiss(alert.id)} />
      ))}
    </div>
  );
}
