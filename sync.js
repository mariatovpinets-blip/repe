'use strict';
/* repe: синхронизация прогресса с Supabase и пуш-напоминания.
   Доступ к данным только по секретному ключу устройства (repe-key). */
const SB_URL = 'https://wkslqyhjtocapjgmnocr.supabase.co';
const SB_KEY = 'sb_publishable_PipFhwSwVCbpeuqb0irODw_0Ifz7caC';
const VAPID_PUBLIC = 'BNPjr3qcVnC13vgq64PJ5V9ENktRcajGIGVIiPdcFLyRghrGtA2ROhzKEovYvC8wDsqTZnMc8dddyzLZlzDvjAA';
const KEY_STORE = 'repe-key';

const Sync = {
  status: 'idle', // idle | ok | offline | error
  lastOk: 0,
  timer: null,
  key() {
    let k = localStorage.getItem(KEY_STORE);
    if (!k) {
      const b = new Uint8Array(32); crypto.getRandomValues(b);
      k = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      localStorage.setItem(KEY_STORE, k);
    }
    return k;
  },
  setKey(k) { localStorage.setItem(KEY_STORE, k.trim()); },
  async rpc(fn, args, opts = {}) {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST', keepalive: !!opts.keepalive,
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!r.ok) throw new Error(`${fn}: ${r.status}`);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  },
  async pull() {
    try {
      const res = await this.rpc('repe_pull', { p_key: this.key() });
      this.ok();
      return res;
    } catch (e) { this.fail(e); return undefined; }
  },
  async push(state, keepalive) {
    try {
      await this.rpc('repe_push', { p_key: this.key(), p_state: state, p_updated: state.updatedAt || 0 }, { keepalive });
      this.ok();
    } catch (e) { this.fail(e); }
  },
  schedule(getState) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(getState()), 15000);
  },
  flush(getState) { clearTimeout(this.timer); this.push(getState(), true); },
  ok() { this.status = 'ok'; this.lastOk = Date.now(); },
  fail(e) { this.status = navigator.onLine === false ? 'offline' : 'error'; console.warn('sync', e); },
  label() {
    if (this.status === 'ok') { const d = new Date(this.lastOk); return `Сохранено на сервере в ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
    if (this.status === 'offline') return 'Нет интернета: сохраню, когда появится связь';
    if (this.status === 'error') return 'Сервер недоступен, прогресс сохранён на телефоне';
    return 'Синхронизация…';
  },
};

const Push = {
  supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },
  standalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; },
  isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent); },
  async current() {
    if (!this.supported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  },
  keyBytes() {
    const pad = '='.repeat((4 - (VAPID_PUBLIC.length % 4)) % 4);
    const raw = atob((VAPID_PUBLIC + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  },
  async enable(hour) {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('denied');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: this.keyBytes() });
    const j = sub.toJSON();
    await Sync.rpc('repe_subscribe', {
      p_key: Sync.key(), p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth,
      p_hour: hour, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid',
    });
    reg.showNotification('repe', { body: `Напоминания включены: каждый день в ${hour}:00, если цель ещё не выполнена.`, icon: 'icons/icon-192.png' });
  },
  async setHour(hour) {
    await Sync.rpc('repe_set_reminder', { p_key: Sync.key(), p_hour: hour, p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid' });
  },
  async disable() {
    const sub = await this.current();
    if (sub) { try { await Sync.rpc('repe_unsubscribe', { p_key: Sync.key(), p_endpoint: sub.endpoint }); } catch (e) {} await sub.unsubscribe(); }
  },
};
