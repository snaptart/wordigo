/**
 * Counting what happens in the app, first-party.
 *
 * `track('game_start', 'sprint')` adds one to today's count of sprints
 * started, on our own server. Nothing about the player goes with it: no
 * account, no session id, no device details. There is no third-party
 * script. The server only counts events on its own fixed list.
 *
 * Counting never gets in the way: it is sent in the background and its
 * failure is ignored.
 */

const API_URL = import.meta.env.VITE_API_URL || '/api';

export function track(event: string, detail?: string): void {
  try {
    const body = JSON.stringify({ event, detail });

    // sendBeacon survives the page being closed; it also sends no cookies or headers of ours
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const sent = navigator.sendBeacon(`${API_URL}/events`, new Blob([body], { type: 'application/json' }));
      if (sent) return;
    }

    void fetch(`${API_URL}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'omit',
    }).catch(() => undefined);
  } catch {
    // Never worth an error
  }
}
