/**
 * Installing the app, and the opt-in daily reminder.
 *
 * The app can be installed to a home screen (it has a manifest and a
 * service worker). A browser that has it installed, or simply allows
 * notifications, can ask for one reminder a day that the daily challenge is
 * ready. The reminder is only offered when the server has push keys set up
 * (see useFeatures), and only ever after the player asks for it.
 */

import { getPublicKeys, savePushSubscription } from './api';

/** Can this browser show the reminder at all? */
export function remindersSupported(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

/** Register the service worker. Safe to call on every visit. */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // No service worker: the app still works, it just cannot be reminded
    });
  });
}

function toBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Is the reminder switched on in this browser? */
export async function reminderIsOn(): Promise<boolean> {
  if (!remindersSupported() || Notification.permission !== 'granted') return false;

  try {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.pushManager.getSubscription()) !== null;
  } catch {
    return false;
  }
}

export type ReminderResult = 'on' | 'off' | 'blocked' | 'unavailable';

/**
 * Switch the reminder on. The browser asks the player's permission; if they
 * refuse, nothing is registered.
 */
export async function turnReminderOn(): Promise<ReminderResult> {
  if (!remindersSupported()) return 'unavailable';

  const { pushPublicKey } = await getPublicKeys();
  if (!pushPublicKey) return 'unavailable';

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'blocked';

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: toBytes(pushPublicKey),
  });

  await savePushSubscription(subscription.endpoint, true);
  return 'on';
}

/** Switch the reminder off: the server forgets this browser, and so does the push service. */
export async function turnReminderOff(): Promise<ReminderResult> {
  if (!remindersSupported()) return 'unavailable';

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await savePushSubscription(subscription.endpoint, false).catch(() => undefined);
    await subscription.unsubscribe();
  }
  return 'off';
}

/** The browser's "install this app" offer, held until the player asks for it. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let installPrompt: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the offer instead of letting the browser show its own banner
    event.preventDefault();
    installPrompt = event as InstallPromptEvent;
    installListeners.forEach(listener => listener());
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    installListeners.forEach(listener => listener());
  });
}

/** Can the app be installed from here right now? */
export const canInstall = (): boolean => installPrompt !== null;

/** Be told when that changes. Returns a function that stops the telling. */
export function onInstallChange(listener: () => void): () => void {
  installListeners.add(listener);
  return () => installListeners.delete(listener);
}

/** Show the browser's install dialog. True if the player went ahead. */
export async function install(): Promise<boolean> {
  if (!installPrompt) return false;

  const prompt = installPrompt;
  installPrompt = null;
  installListeners.forEach(listener => listener());

  await prompt.prompt();
  return (await prompt.userChoice).outcome === 'accepted';
}
