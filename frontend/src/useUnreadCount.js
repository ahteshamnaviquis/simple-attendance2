// A count for a badge in the menu (unread messages, pending leaves, open
// complaints). Checks again every 30 seconds while the page is open, and at once
// when the area changes (live.js); call refresh() after opening a conversation so
// the badge goes down straight away.

import { useCallback, useEffect, useState } from 'react';
import { useLiveUpdate } from './live';

const CHECK_EVERY_MS = 30000;

// load: an api function that returns { count }. area: the live-update area that
// changes it ('messages', 'leaves', 'feedback'). enabled: false = always 0.
export default function useUnreadCount(load, area, enabled = true) {
  const [count, setCount] = useState(0);

  const refresh = useCallback(() => {
    if (!enabled) return;
    load()
      .then((res) => setCount(res.count))
      .catch(() => {}); // the badge is a hint; the Messages page shows real errors
  }, [load, enabled]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useLiveUpdate(area ?? [], refresh);

  return [enabled ? count : 0, refresh];
}
