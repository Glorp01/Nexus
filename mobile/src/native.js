// The phone's own features (vibration, notifications, the back button, installing updates…),
// with quiet stand-ins when the app runs in a desktop browser for testing.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Keyboard } from '@capacitor/keyboard';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import { Share } from '@capacitor/share';

export const isNative = Capacitor.isNativePlatform();
const NexusNative = registerPlugin('NexusNative');
const quiet = (p) => Promise.resolve(p).catch(() => {});

// ---------------------------------------------------------------- preferences kept on this phone
const PREF_KEY = 'nexus.prefs';
export const prefs = Object.assign(
  { haptics: true, quality: 'balanced', smooth: true, words: true, provider: '', mode: 'web', web3d: false, links: true, brainLook: 'nerves', dots: 's', reminders: true, agentAlerts: true, agentAI: '' },
  (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })(),
);
export function setPref(k, v) {
  prefs[k] = v;
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {}
}
if (!prefs.redesign) { prefs.mode = 'web'; setPref('redesign', 1); } // the first start on 1.2 opens on the new Web view

// ---------------------------------------------------------------- touch feedback
export const haptic = {
  tap: () => { if (isNative && prefs.haptics) quiet(Haptics.impact({ style: ImpactStyle.Light })); },
  press: () => { if (isNative && prefs.haptics) quiet(Haptics.impact({ style: ImpactStyle.Medium })); },
  select: () => { if (isNative && prefs.haptics) quiet(Haptics.selectionChanged()); },
  success: () => { if (isNative && prefs.haptics) quiet(Haptics.notification({ type: NotificationType.Success })); },
  warn: () => { if (isNative && prefs.haptics) quiet(Haptics.notification({ type: NotificationType.Warning })); },
};

// ---------------------------------------------------------------- this phone
const SAMSUNG = {
  'SM-S938': 'Galaxy S25 Ultra', 'SM-S936': 'Galaxy S25+', 'SM-S931': 'Galaxy S25', 'SM-S937': 'Galaxy S25 Edge',
  'SM-S928': 'Galaxy S24 Ultra', 'SM-S926': 'Galaxy S24+', 'SM-S921': 'Galaxy S24', 'SM-S918': 'Galaxy S23 Ultra',
};
export function friendlyModel(model, maker) {
  const m = String(model || '');
  const hit = Object.keys(SAMSUNG).find((k) => m.toUpperCase().startsWith(k));
  if (hit) return SAMSUNG[hit];
  if (!m) return 'Phone';
  return /^samsung$/i.test(maker || '') && !/galaxy/i.test(m) ? `Galaxy ${m}` : m;
}

let infoCache = null;
export async function deviceInfo() {
  if (infoCache) return infoCache;
  let app = { version: '1.0.0', build: '1' };
  let dev = { model: '', manufacturer: '', name: '' };
  if (isNative) {
    try { app = await App.getInfo(); } catch {}
    try { dev = await NexusNative.info(); } catch {}
  } else {
    dev = { model: 'Browser', manufacturer: '', name: 'Browser' };
  }
  const model = friendlyModel(dev.model, dev.manufacturer);
  infoCache = {
    // the name you gave the phone (Settings → About phone), else its model
    name: String(dev.name || '').trim().slice(0, 60) || model, model, rawModel: dev.model || '', platform: isNative ? 'android' : 'web',
    appVersion: app.version, appBuild: Number(app.build) || 0, sdk: dev.sdk || 0,
  };
  return infoCache;
}

// ---------------------------------------------------------------- API keys
// Encrypted with a key that lives in Android's Keystore and can't be read out of this phone.
// They're never synced, and never sent anywhere but to the AI they belong to.
const testSecrets = new Map(); // a desktop browser (testing) keeps them only until the page closes
export const secrets = {
  async set(name, value) { if (isNative) await NexusNative.secretSet({ name, value }); else testSecrets.set(name, value); },
  async get(name) {
    if (!isNative) return testSecrets.get(name) || null;
    try { return (await NexusNative.secretGet({ name })).value || null; } catch { return null; }
  },
  async remove(name) { if (isNative) await quiet(NexusNative.secretDelete({ name })); else testSecrets.delete(name); },
};

// ---------------------------------------------------------------- app lifecycle
export function onBack(fn) {
  if (isNative) App.addListener('backButton', () => fn());
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') fn(); });
}
export function onResume(fn) {
  if (isNative) App.addListener('resume', fn);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fn(); });
}
export function onPause(fn) {
  if (isNative) App.addListener('pause', fn);
  document.addEventListener('visibilitychange', () => { if (document.hidden) fn(); });
}
export function onUrl(fn) {
  if (!isNative) return;
  App.addListener('appUrlOpen', (e) => fn(e.url));
  App.getLaunchUrl().then((r) => { if (r?.url) fn(r.url); }).catch(() => {});
}
export function onNetwork(fn) {
  if (isNative) Network.addListener('networkStatusChange', fn);
  window.addEventListener('online', () => fn({ connected: true }));
}
export async function networkKind() {
  try { const s = await Network.getStatus(); return s.connected ? s.connectionType : 'none'; } catch { return navigator.onLine ? 'unknown' : 'none'; }
}
export const minimize = () => { if (isNative) quiet(App.minimizeApp()); };
export const exitApp = () => { if (isNative) quiet(App.exitApp()); };

export function onKeyboard(fn) {
  if (!isNative) return;
  Keyboard.addListener('keyboardWillShow', (i) => fn(true, i.keyboardHeight));
  Keyboard.addListener('keyboardWillHide', () => fn(false, 0));
}
export const hideKeyboard = () => { if (isNative) quiet(Keyboard.hide()); };

// ---------------------------------------------------------------- sharing out, and things shared in
export async function share({ title, text }) {
  if (isNative) return quiet(Share.share({ title, text, dialogTitle: title || 'Share' }));
  if (navigator.share) return quiet(navigator.share({ title, text }));
  await copyText(text);
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(String(text)); return true; } catch {}
  const t = document.createElement('textarea');
  t.value = String(text);
  document.body.appendChild(t);
  t.select();
  try { document.execCommand('copy'); } catch {}
  t.remove();
  return true;
}
/** Text, links and pictures shared to Nexus from other apps ("Share → Nexus"). */
export function onShared(fn) {
  if (!isNative) return;
  NexusNative.addListener('shared', (d) => fn(d));
  NexusNative.getShared().then((d) => { if (d && (d.text || d.images?.length)) fn(d); }).catch(() => {});
}

// ---------------------------------------------------------------- reminders
const hash31 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return Math.abs(h) % 2147483000 + 1; };
let notifyAllowed = null;
export async function ensureNotifyPermission() {
  if (!isNative) return false;
  try {
    let p = await LocalNotifications.checkPermissions();
    if (p.display === 'prompt' || p.display === 'prompt-with-rationale') p = await LocalNotifications.requestPermissions();
    notifyAllowed = p.display === 'granted';
  } catch { notifyAllowed = false; }
  return notifyAllowed;
}
/** Keep this phone's reminder alarms in step with the notes' reminder times. */
export async function scheduleReminders(notes) {
  if (!isNative) return;
  try {
    const want = prefs.reminders ? notes.filter((n) => n.remindAt && n.remindAt > Date.now() + 5000 && !n.remindedAt) : [];
    const pending = (await LocalNotifications.getPending()).notifications || [];
    const wanted = new Map(want.map((n) => [hash31(n.id), n]));
    const cancel = pending.filter((p) => !wanted.has(p.id) || +new Date(p.schedule?.at || 0) !== wanted.get(p.id).remindAt);
    if (cancel.length) await LocalNotifications.cancel({ notifications: cancel.map((p) => ({ id: p.id })) });
    const have = new Set(pending.filter((p) => !cancel.includes(p)).map((p) => p.id));
    const add = want.filter((n) => !have.has(hash31(n.id)));
    if (!add.length) return;
    if (notifyAllowed == null) await ensureNotifyPermission();
    if (!notifyAllowed) return;
    await LocalNotifications.schedule({
      notifications: add.slice(0, 60).map((n) => ({
        id: hash31(n.id), title: n.title || 'Reminder', body: String(n.body || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 180) || 'Reminder from Nexus',
        schedule: { at: new Date(n.remindAt), allowWhileIdle: true }, extra: { noteId: n.id }, smallIcon: 'ic_stat_nexus', iconColor: '#DCDCD8',
      })),
    });
  } catch (err) { console.warn('reminders:', err?.message || err); }
}
/** Every tap on one of this app's notifications, with what was put in it. */
export function onNotificationTap(fn) {
  if (isNative) LocalNotifications.addListener('localNotificationActionPerformed', (a) => fn(a?.notification?.extra || {}));
}
export const onReminderTap = (fn) => onNotificationTap((x) => { if (x.noteId) fn(x.noteId); });

/** A notification right now, for something that can't wait until the app is opened again. */
export async function notifyNow({ id, title, body, extra }) {
  if (!isNative || !prefs.agentAlerts) return;
  if (notifyAllowed == null) await ensureNotifyPermission();
  if (notifyAllowed) quiet(LocalNotifications.schedule({ notifications: [{ id: hash31(String(id)), title, body, extra, smallIcon: 'ic_stat_nexus', iconColor: '#DCDCD8' }] }));
}

// ---------------------------------------------------------------- finding the PC, updating the app
/** Ask the local network where Nexus is (needs the phone and PC on the same Wi-Fi). */
export async function discover(ms = 1800) {
  if (!isNative) return [];
  try { return (await NexusNative.discover({ timeout: ms })).found || []; } catch { return []; }
}

let statusFn = null;
let statusWired = false;
export const updater = {
  available: isNative,
  async canInstall() { if (!isNative) return false; try { return (await NexusNative.canInstall()).allowed; } catch { return false; } },
  openSettings() { if (isNative) return quiet(NexusNative.openInstallSettings()); },
  /** Download the new version from the PC (checks its fingerprint), with progress 0..1. */
  async download({ url, sha256, size }, onProgress) {
    const sub = await NexusNative.addListener('downloadProgress', (p) => onProgress?.(p.total ? p.received / p.total : 0, p));
    try { return await NexusNative.download({ url, sha256, size: size || 0 }); } finally { sub.remove(); }
  },
  async install(path) { return NexusNative.install({ path }); },
  /** Android's installer gave up (or you cancelled): { status, message }. */
  onStatus(fn) {
    statusFn = fn;
    if (isNative && !statusWired) { statusWired = true; NexusNative.addListener('installStatus', (st) => statusFn?.(st)); }
  },
};

export function keepScreenAwake() {} // reserved
