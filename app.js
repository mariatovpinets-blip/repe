'use strict';
/* repe — испанские слова понемногу. Всё хранится локально на устройстве. */

const STORE = 'repe-v1';
const DAY = 86400000;
const INTERVALS = [1, 3, 7, 14, 30, 60, 120]; // дни между повторениями
const MASTER_LVL = 4; // интервал 30+ дней = «выучено»
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

let BASE = [];        // базовые слова из data/words.js
let BYID = new Map(); // id -> слово (базовые и свои)
let S = null;         // состояние
let view = { tab: 'home' };
let session = null;
let sortUndo = [];
let lastInteraction = Date.now();
let goalReachedPending = false;

/* ---------- утилиты ---------- */
const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayKey = () => dkey(new Date());
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const plural = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; if (m10 === 1 && m100 !== 11) return one; if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few; return many; };
const words = (n) => `${n} ${plural(n, 'слово', 'слова', 'слов')}`;
const mins = (n) => `${n} ${plural(n, 'минута', 'минуты', 'минут')}`;
const full = (w) => (w.art ? w.art + ' ' : '') + w.es;
const trHtml = (w) => esc(w.ru) + (w.lang === 'en' ? ' <span class="badge" style="vertical-align:middle">EN</span>' : '');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¡!¿?.]/g, '').trim();

const ICON = {
  flame: '<svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M7 1c1 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-8z" fill="currentColor"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  close: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2L2 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  speak: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg>',
  undo: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  sun: '<svg width="140" height="110" viewBox="0 0 140 110" aria-hidden="true"><path d="M10 80h120" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M30 80a40 40 0 0 1 80 0z" fill="currentColor"/><path d="M70 22V8M34 38L24 28M106 38l10-10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><path d="M40 94h60M56 104h28" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
};

/* ---------- состояние ---------- */
function freshState() {
  return { v: 1, w: {}, custom: [], nextCustom: 1, days: {}, settings: { newPerDay: 10, goal: 15 } };
}
function load() {
  try { S = JSON.parse(localStorage.getItem(STORE)) || freshState(); } catch (e) { S = freshState(); }
  normalize();
}
function normalize() {
  S.settings = Object.assign({ newPerDay: 10, goal: 15, remindHour: 20 }, S.settings || {});
  S.w = S.w || {}; S.custom = S.custom || []; S.days = S.days || {}; S.nextCustom = S.nextCustom || 1;
}
function hasData(st) { return !!(st && ((st.w && Object.keys(st.w).length) || (st.days && Object.keys(st.days).length))); }
async function syncOnStart() {
  const remote = await Sync.pull();
  if (remote === undefined) return; // нет связи
  if (remote && remote.state && hasData(remote.state) && (remote.updated_at || 0) > (S.updatedAt || 0)) {
    S = remote.state; normalize();
    if (remote.remind_hour != null) S.settings.remindHour = remote.remind_hour;
    localStorage.setItem(STORE, JSON.stringify(S));
    rebuildIndex();
    if (!['session', 'done'].includes(view.tab)) render();
  } else if (hasData(S) && (!remote || (remote.updated_at || 0) < (S.updatedAt || 0))) {
    if (!S.updatedAt) S.updatedAt = Date.now();
    Sync.push(S);
  }
}
let saveTimer = null;
function save(now) {
  S.updatedAt = Date.now();
  if (typeof Sync !== 'undefined') Sync.schedule(() => S);
  clearTimeout(saveTimer);
  const doSave = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { toast('Не удалось сохранить прогресс'); } };
  if (now) doSave(); else saveTimer = setTimeout(doSave, 400);
}
function today() {
  const k = todayKey();
  if (!S.days[k]) S.days[k] = { sec: 0, rev: 0, neu: 0, learned: [], extra: 0 };
  return S.days[k];
}
function rebuildIndex() {
  BYID = new Map();
  for (const w of BASE) BYID.set(w.id, w);
  for (const w of S.custom) BYID.set(w.id, w);
}

/* ---------- классификация слов ---------- */
function stateOf(id) { return S.w[id]; }
const usable = (id) => { const w = BYID.get(id); return !!(w && !w.pending && w.ru); };
function isMastered(st) { return st && st.s === 'learn' && st.st === 3 && st.lvl >= MASTER_LVL; }
function counts() {
  let known = 0, learning = 0, mastered = 0;
  for (const id in S.w) {
    if (!usable(id)) continue;
    const st = S.w[id];
    if (st.s === 'known') known++;
    else if (isMastered(st)) mastered++;
    else learning++;
  }
  const unsorted = BASE.filter((w) => !S.w[w.id]).length;
  return { known, learning, mastered, unsorted };
}
function dueReviews() {
  const now = Date.now();
  const out = [];
  for (const id in S.w) { const st = S.w[id]; if (usable(id) && st.s === 'learn' && st.st === 3 && st.due <= now) out.push(id); }
  return out.sort((a, b) => S.w[a].due - S.w[b].due);
}
function newAvailable() {
  const d = today();
  const k = todayKey();
  const ids = Object.keys(S.w).filter((id) => usable(id) && S.w[id].s === 'learn' && S.w[id].st < 3);
  const started = ids.filter((id) => S.w[id].intro);
  // новые слова: по очереди одно с урока, одно из базы
  const byOrder = (a, b) => (S.w[a].order || 0) - (S.w[b].order || 0);
  const pool = ids.filter((id) => !S.w[id].intro);
  const tq = pool.filter((id) => S.w[id].tutor).sort(byOrder);
  const bq = pool.filter((id) => !S.w[id].tutor).sort(byOrder);
  const fresh = [];
  for (let i = 0; i < Math.max(tq.length, bq.length); i++) { if (tq[i]) fresh.push(tq[i]); if (bq[i]) fresh.push(bq[i]); }
  const introducedToday = Object.keys(S.w).filter((id) => S.w[id].intro === k).length;
  // в дни с большим числом повторений новых слов меньше, чтобы урок уложился в цель дня
  // (≈15 с на повторение, ≈60 с на новое слово; минимум 3 новых)
  const load = dueReviews().length + (d.rev || 0);
  const fit = Math.max(3, Math.floor((goalSec() - load * 15) / 60));
  const perDay = Math.min(S.settings.newPerDay, fit);
  const allowance = Math.max(0, perDay + (d.extra || 0) - introducedToday);
  return { started, fresh: fresh.slice(0, allowance), freshTotal: fresh.length };
}
function markLearn(id, tutor) {
  const prev = S.w[id];
  if (prev && prev.s === 'learn') { if (tutor) prev.tutor = true; return; }
  S.w[id] = { s: 'learn', st: 0, lvl: -1, due: 0, order: Date.now(), tutor: !!tutor };
}

/* ---------- серия и календарь ---------- */
function goalSec() { return S.settings.goal * 60; }
function dayDone(k) { const d = S.days[k]; return !!(d && d.sec >= goalSec()); }
function weekId(date) { const d = new Date(date); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return dkey(d); }
function streakInfo() {
  const keys = Object.keys(S.days).filter((k) => S.days[k].sec > 0).sort();
  const free = new Set();
  if (!keys.length) return { count: 0, free };
  const first = keys[0];
  let count = 0;
  const d = new Date(); d.setHours(12, 0, 0, 0);
  if (dayDone(dkey(d))) count++;
  d.setDate(d.getDate() - 1);
  const usedWeeks = new Set();
  while (dkey(d) >= first) {
    const k = dkey(d);
    if (dayDone(k)) count++;
    else {
      const wk = weekId(d);
      if (usedWeeks.has(wk)) break;
      usedWeeks.add(wk); free.add(k);
    }
    d.setDate(d.getDate() - 1);
  }
  return { count, free };
}

/* ---------- озвучка ---------- */
let esVoice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices();
  esVoice = vs.find((v) => v.lang === 'es-ES' && /m[oó]nica|jorge|paulina|marisol|google/i.test(v.name))
    || vs.find((v) => v.lang === 'es-ES') || vs.find((v) => /^es[-_]ES/i.test(v.lang)) || vs.find((v) => /^es/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
let curUtter = null, speechUnlocked = false, speechOk = null, speechWarned = false;
// iOS: озвучка заработает только после первого касания — «разблокируем» её пустой фразой
function unlockSpeech() {
  if (speechUnlocked || !('speechSynthesis' in window)) return;
  speechUnlocked = true;
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'es-ES'; speechSynthesis.speak(u); } catch (e) {}
}
['touchend', 'click'].forEach((ev) => document.addEventListener(ev, unlockSpeech, { passive: true }));
function speak(text) {
  if (!('speechSynthesis' in window)) { toast('Озвучка недоступна на этом устройстве'); return; }
  const ss = speechSynthesis;
  if (!esVoice) pickVoice();
  const busy = ss.speaking || ss.pending;
  if (busy) ss.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'es-ES'; u.rate = 0.9;
  if (esVoice) u.voice = esVoice;
  curUtter = u; // держим ссылку, иначе фраза может потеряться
  let started = false;
  u.onstart = () => { started = true; speechOk = true; };
  u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') noSound(); };
  const go = () => { try { ss.resume(); ss.speak(u); } catch (e) { noSound(); } };
  // после cancel() iOS иногда глотает следующую фразу — даём паузу
  if (busy) setTimeout(go, 120); else go();
  setTimeout(() => { if (!started && curUtter === u && !ss.speaking) noSound(); }, 2500);
}
function noSound() {
  if (speechOk) return; // звук уже работал — разовый сбой
  speechOk = false;
  if (view.tab === 'session' && session && session.cur && session.cur.mode === 'listen' && !session.cur.answered) renderSession();
  if (!speechWarned) { speechWarned = true; toast('Звук не воспроизводится. Проверьте громкость и беззвучный режим'); }
}

/* ---------- общий интерфейс ---------- */
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200);
}
function setFullscreen(on) { document.body.classList.toggle('fullscreen', !!on); }
function go(tab) {
  view = { tab };
  session = null;
  setFullscreen(false);
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const r = { home: renderHome, sort: renderSort, add: renderAdd, stats: renderStats, session: renderSession, done: renderDone, finished: renderFinished }[view.tab];
  r();
}
document.getElementById('tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });

/* ---------- Сегодня ---------- */
function greeting() { const h = new Date().getHours(); return h < 6 ? 'buenas noches' : h < 13 ? 'buenos días' : h < 21 ? 'buenas tardes' : 'buenas noches'; }
function goalBlock() {
  const d = today();
  const m = Math.floor(d.sec / 60);
  const pct = Math.min(100, Math.round((d.sec / goalSec()) * 100));
  const label = d.sec >= goalSec() ? `Готово: ${mins(m)}` : `${m} из ${S.settings.goal} минут`;
  return `<div class="card stack" style="margin-top:14px;padding:16px 18px">
    <div class="row between" style="font-size:14px"><b>Цель дня</b><span class="muted">${label}</span></div>
    <div class="bar"><div style="width:${pct}%"></div></div></div>`;
}
function weekStrip() {
  const { free } = streakInfo();
  const now = new Date(); now.setHours(12, 0, 0, 0);
  const wd = (now.getDay() + 6) % 7;
  const start = new Date(now); start.setDate(now.getDate() - wd);
  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = dkey(d);
    const isToday = i === wd;
    const done = dayDone(k);
    let mark = '<span class="mark"></span>';
    if (done) mark = `<span class="mark">${ICON.check}</span>`;
    else if (free.has(k)) mark = '<span class="mark faint" style="font-size:10px">выходной</span>';
    else if (isToday) mark = '<span class="mark"><span class="dot"></span></span>';
    html += `<div class="day ${done ? 'done' : ''} ${isToday ? 'today' : ''}"><span>${WEEKDAYS[i]}</span>${mark}</div>`;
  }
  return `<div class="week">${html}</div>`;
}
function renderHome() {
  const c = counts();
  const due = dueReviews().length;
  const na = newAvailable();
  const newCount = na.started.length + na.fresh.length;
  const { count } = streakInfo();
  const tutorNew = na.fresh.some((id) => S.w[id].tutor);
  const parts = [];
  if (due) parts.push(`${due} ${plural(due, 'повторение', 'повторения', 'повторений')}`);
  if (newCount) parts.push(`${newCount} ${plural(newCount, 'новое слово', 'новых слова', 'новых слов')}`);
  let lessonCard;
  if (due || newCount) {
    lessonCard = `<div class="big-card dark lesson"><div class="label">Урок на сегодня</div><div class="title">${parts.join(' · ')}</div><div class="sub">${due > 20 && newCount < S.settings.newPerDay ? 'новых меньше: сегодня много повторений' : newCount && tutorNew ? 'есть слова с урока' : '&nbsp;'}</div><div class="spacer"></div><button class="pill" data-act="start-lesson">Начать урок</button></div>`;
  } else {
    lessonCard = `<div class="big-card dark lesson"><div class="label">Урок на сегодня</div><div class="title">На сегодня всё</div><div class="sub" style="color:#A8A8A4">${na.freshTotal ? 'можно взять ещё новых слов' : 'разберите базу или добавьте слова'}</div><div class="spacer"></div>${na.freshTotal ? '<button class="pill" data-act="more-new">Ещё 5 новых</button>' : '<button class="pill" data-act="tab" data-tab="sort">Разобрать</button>'}</div>`;
  }
  $app.innerHTML = `<div class="fade-in">
    <div class="row between">
      <div class="row streak" title="Дней подряд с выполненной целью">${ICON.flame}<span>${count}</span></div>
      <h1 class="h1" style="font-size:22px">${greeting()}</h1>
      <div style="width:56px"></div>
    </div>
    ${weekStrip()}
    <div style="margin-top:16px">${lessonCard}</div>
    ${goalBlock()}
    <div class="h2">Мои слова</div>
    <div class="grid3">
      <div class="stat"><b>${c.known}</b><span>знаю</span></div>
      <div class="stat"><b>${c.learning}</b><span>учу</span></div>
      <div class="stat"><b>${c.mastered}</b><span>выучено</span></div>
    </div>
    ${c.unsorted ? `<button class="card row between" data-act="tab" data-tab="sort" style="width:100%;border:0;margin-top:10px;text-align:left"><span><b>Разобрать базу</b><br><span class="muted" style="font-size:14px">осталось ${words(c.unsorted)} из ${BASE.length}</span></span><span aria-hidden="true">→</span></button>` : ''}
  </div>`;
  $app.querySelector('[data-act="start-lesson"]')?.addEventListener('click', () => startSession('mix'));
  $app.querySelector('[data-act="more-new"]')?.addEventListener('click', () => { today().extra = (today().extra || 0) + 5; save(); startSession('mix'); });
  $app.querySelectorAll('[data-act="tab"]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
}

/* ---------- Сортировка (свайпы) ---------- */
function curTopic() { return localStorage.getItem('repe-topic') || ''; }
function unsortedList(all) { const t = all ? '' : curTopic(); return BASE.filter((w) => !S.w[w.id] && (!t || w.t === t)); }
function topicBar() {
  const t = curTopic();
  const left = {}; let total = 0;
  for (const w of BASE) if (!S.w[w.id]) { left[w.t] = (left[w.t] || 0) + 1; total++; }
  const topics = window.REPE_TOPICS || [];
  const chip = (id, label, n) => `<button class="tchip ${t === id ? 'on' : ''}" data-topic="${id}">${esc(label)} <span>${n}</span></button>`;
  return `<div class="tbar" id="tbar">${chip('', 'Все темы', total)}${topics.filter(([id]) => left[id] || id === t).map(([id, label]) => chip(id, label, left[id] || 0)).join('')}</div>`;
}
function bindTopicBar() {
  const bar = document.getElementById('tbar'); if (!bar) return;
  const on = bar.querySelector('.on'); if (on && on.dataset.topic) bar.scrollLeft = on.offsetLeft - 20;
  bar.querySelectorAll('[data-topic]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('repe-topic', b.dataset.topic); fastSel = new Set(); renderSort(); }));
}
function cardFace(w, opts = {}) {
  const long = w.es.length > 11 ? 'long' : '';
  const back = opts.revealed ? `<div class="tr">${trHtml(w)}</div>${w.ex ? `<div class="ex"><i>${esc(w.ex)}</i><br>${esc(w.exRu)}</div>` : ''}` : `<div class="hint">${opts.hint || 'нажмите, чтобы увидеть перевод'}</div>`;
  return `<div class="art">${esc(w.art)}</div><div class="word ${long}">${esc(w.es)}</div>${back}`;
}
let fastSel = new Set();
function sortMode() { return localStorage.getItem('repe-sortmode') || 'fast'; }
function modeToggle() {
  const m = sortMode();
  return `<div class="seg" role="tablist"><button data-mode="fast" class="${m === 'fast' ? 'on' : ''}">Быстро</button><button data-mode="swipe" class="${m === 'swipe' ? 'on' : ''}">По одному</button></div>`;
}
function bindModeToggle() {
  $app.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('repe-sortmode', b.dataset.mode); fastSel = new Set(); renderSort(); }));
}
function undoSort() {
  const last = sortUndo.pop(); if (!last) return;
  for (const id of [].concat(last)) delete S.w[id];
  save(); renderSort();
}
function renderFast() {
  const list = unsortedList();
  const sorted = BASE.length - unsortedList(true).length;
  const pct = BASE.length ? Math.round((sorted / BASE.length) * 100) : 0;
  const group = list.slice(0, 12);
  const c = counts();
  $app.innerHTML = `<div class="fade-in">
    <div class="row between">
      <button class="icon-btn" data-act="undo" aria-label="Отменить" ${sortUndo.length ? '' : 'disabled style="opacity:.35"'}>${ICON.undo}</button>
      ${modeToggle()}
      <div style="width:44px"></div>
    </div>
    ${topicBar()}
    <div class="row between muted" style="font-size:13px;margin-top:12px"><span>Разобрано ${sorted} из ${BASE.length}</span><span>учу: ${c.learning}</span></div>
    <div class="bar thin" style="margin-top:8px"><div style="width:${pct}%"></div></div>
    <p class="muted center" style="font-size:14px;line-height:1.5;margin:16px 8px">Нажмите на слова, которые <b style="color:var(--ink)">не знаете</b>. Остальные отметятся как «знаю».</p>
    <div class="fastgrid">${group.map((w) => {
      const on = fastSel.has(w.id);
      return `<button class="fchip ${on ? 'on' : ''}" data-id="${w.id}" aria-pressed="${on}"><b>${esc(full(w))}</b>${on ? `<span>${esc(w.ru)}</span>` : ''}</button>`;
    }).join('')}</div>
    <button class="pill block" data-act="next" style="margin-top:16px">${fastSel.size ? `Учить ${words(fastSel.size)}, остальные знаю` : 'Все знаю — дальше'}</button>
    ${c.learning ? `<button class="link" data-act="study" style="display:block;margin:6px auto 0">Учу ${words(c.learning)} → к занятию</button>` : ''}
  </div>`;
  bindModeToggle(); bindTopicBar();
  $app.querySelector('[data-act="undo"]').onclick = undoSort;
  $app.querySelector('[data-act="study"]')?.addEventListener('click', () => startSession('new'));
  $app.querySelectorAll('.fchip').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.id;
    if (fastSel.has(id)) fastSel.delete(id); else { fastSel.add(id); speak(full(BYID.get(id))); }
    renderFast();
  }));
  $app.querySelector('[data-act="next"]').onclick = () => {
    const ids = group.map((w) => w.id);
    for (const id of ids) { if (fastSel.has(id)) markLearn(id, false); else S.w[id] = { s: 'known' }; }
    sortUndo.push(ids); if (sortUndo.length > 50) sortUndo.shift();
    fastSel = new Set(); save(); renderSort(); window.scrollTo(0, 0);
  };
}
function renderTopicDone() {
  const label = ((window.REPE_TOPICS || []).find(([id]) => id === curTopic()) || [, ''])[1];
  $app.innerHTML = `<div class="done-wrap fade-in" style="min-height:70vh"><div>${ICON.sun}</div><div class="done-title">Тема «${esc(label)}»<br><b>разобрана!</b></div>
    <div class="stack" style="width:100%;max-width:340px"><button class="pill block" data-act="all">Другие темы</button><button class="pill light block" data-act="study">К занятию</button></div></div>`;
  $app.querySelector('[data-act="all"]').onclick = () => { localStorage.setItem('repe-topic', ''); renderSort(); };
  $app.querySelector('[data-act="study"]').onclick = () => startSession('new');
}
function renderSort() {
  if (!unsortedList().length && curTopic() && unsortedList(true).length) { renderTopicDone(); return; }
  if (sortMode() === 'fast' && unsortedList().length) { renderFast(); return; }
  const list = unsortedList();
  const c = counts();
  const sorted = BASE.length - unsortedList(true).length;
  const pct = BASE.length ? Math.round((sorted / BASE.length) * 100) : 0;
  if (!list.length) {
    $app.innerHTML = `<div class="done-wrap fade-in"><div>${ICON.sun}</div><div class="done-title">Вся база <b>разобрана!</b></div><div class="muted">Знаю: ${c.known}. Учу: ${c.learning + c.mastered}.</div><button class="pill" data-act="home">На главную</button></div>`;
    $app.querySelector('[data-act="home"]').onclick = () => go('home');
    return;
  }
  const w = list[0], next = list[1];
  $app.innerHTML = `<div class="fade-in">
    <div class="row between">
      <button class="icon-btn" data-act="undo" aria-label="Отменить" ${sortUndo.length ? '' : 'disabled style="opacity:.35"'}>${ICON.undo}</button>
      ${modeToggle()}
      <button class="icon-btn" data-act="speak" aria-label="Послушать">${ICON.speak}</button>
    </div>
    ${topicBar()}
    <div class="row between muted" style="font-size:13px;margin-top:12px"><span>Разобрано ${sorted} из ${BASE.length}</span><span>учу: ${c.learning}</span>
    </div>
    <div class="bar thin" style="margin-top:8px"><div style="width:${pct}%"></div></div>
    <div class="stage">
      ${next ? `<div class="wcard behind" aria-hidden="true">${cardFace(next)}</div>` : ''}
      <div class="wcard" id="top" role="button" tabindex="0" aria-label="${esc(full(w))}">
        <span class="tag l">ЗНАЮ</span><span class="tag r">УЧИТЬ</span>${cardFace(w)}
      </div>
    </div>
    <div class="center muted" style="font-size:14px;margin-bottom:6px">свайп влево — знаю, вправо — учить</div>
    ${c.learning ? `<button class="link" data-act="study" style="display:block;margin:6px auto 0">Учу ${words(c.learning)} → к занятию</button>` : ''}
  </div>`;
  const top = document.getElementById('top');
  let revealed = false;
  const decide = (dir) => {
    top.style.transform = `translateX(${dir * 600}px) rotate(${dir * 20}deg)`;
    top.style.opacity = '0';
    setTimeout(() => {
      if (dir < 0) S.w[w.id] = { s: 'known' }; else markLearn(w.id, false);
      sortUndo.push(w.id); if (sortUndo.length > 50) sortUndo.shift();
      save(); renderSort();
    }, 180);
  };
  $app.querySelector('[data-act="speak"]').onclick = () => speak(full(w));
  $app.querySelector('[data-act="study"]')?.addEventListener('click', () => startSession('new'));
  $app.querySelector('[data-act="undo"]').onclick = undoSort;
  bindModeToggle(); bindTopicBar();
  const flip = () => { revealed = !revealed; top.innerHTML = `<span class="tag l">ЗНАЮ</span><span class="tag r">УЧИТЬ</span>${cardFace(w, { revealed })}`; };
  top.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } if (e.key === 'ArrowLeft') decide(-1); if (e.key === 'ArrowRight') decide(1); });
  // свайп
  let x0 = 0, y0 = 0, dx = 0, dragging = false;
  top.addEventListener('pointerdown', (e) => { dragging = true; x0 = e.clientX; y0 = e.clientY; dx = 0; top.setPointerCapture(e.pointerId); top.classList.add('dragging'); });
  top.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dx = e.clientX - x0;
    top.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
    top.querySelector('.tag.l').style.opacity = Math.min(1, Math.max(0, -dx / 90));
    top.querySelector('.tag.r').style.opacity = Math.min(1, Math.max(0, dx / 90));
  });
  const end = (e) => {
    if (!dragging) return; dragging = false; top.classList.remove('dragging');
    const dy = Math.abs((e.clientY || y0) - y0);
    if (Math.abs(dx) > 100) decide(dx < 0 ? -1 : 1);
    else {
      top.style.transform = ''; top.querySelectorAll('.tag').forEach((t) => (t.style.opacity = 0));
      if (Math.abs(dx) < 8 && dy < 8 && e.type === 'pointerup') flip();
    }
  };
  top.addEventListener('pointerup', end);
  top.addEventListener('pointercancel', end);
}

/* ---------- Занятие ---------- */
function startSession(first) {
  const due = dueReviews();
  const na = newAvailable();
  const reviews = due.map((id) => ({ id, kind: 'review' }));
  const news = [];
  for (const id of [...na.started, ...na.fresh]) news.push({ id, kind: 'learn' });
  let queue;
  if (first === 'rev') queue = [...reviews, ...news];
  else if (first === 'new') queue = [...news, ...reviews];
  else { // урок: вперемешку — два повторения, одно новое
    queue = [];
    let r = 0, n = 0;
    while (r < reviews.length || n < news.length) {
      for (let k = 0; k < 2 && r < reviews.length; k++) queue.push(reviews[r++]);
      if (n < news.length) queue.push(news[n++]);
    }
  }
  if (!queue.length) { toast('Сейчас нечего повторять'); return; }
  session = { queue, cur: null, done: 0, sinceP: 0, recent: [] };
  view = { tab: 'session' };
  setFullscreen(true);
  nextCard();
}
function insertLater(item, gap) {
  const pos = Math.min(session.queue.length, gap);
  session.queue.splice(pos, 0, item);
}
function nextCard() {
  if (goalReachedPending) { goalReachedPending = false; view = { tab: 'done' }; render(); return; }
  // каждые ~8 карточек — разминка «Пары»
  if (session.sinceP >= 8 && session.queue.length) {
    const pw = pairsPool();
    if (pw.length >= 4) { session.sinceP = 0; session.cur = { mode: 'pairs', pairs: pw, sel: null, done: new Set() }; render(); return; }
  }
  const item = session.queue.shift();
  if (!item) { view = { tab: 'finished' }; render(); return; }
  const w = BYID.get(item.id);
  const st = S.w[item.id];
  if (!w || !st) return nextCard();
  const pick = (a) => { a = a.filter(Boolean); return a[Math.floor(Math.random() * a.length)]; };
  const canListen = 'speechSynthesis' in window && speechOk !== false;
  const clz = clozeOf(w);
  let mode;
  if (item.kind === 'review') mode = pick(['es2ru', 'ru2es', canListen && 'listen', 'tf', clz && 'cloze', clz && 'cloze']);
  else if (item.kind === 'again') mode = 'es2ru';
  else mode = [() => 'quiz', () => pick(['es2ru', canListen && 'listen']), () => pick(['ru2es', clz && 'cloze'])][Math.min(st.st, 2)]();
  if (item.kind === 'learn' && !st.intro) { st.intro = todayKey(); save(); }
  session.sinceP++;
  if (!session.recent.includes(w.id)) { session.recent.push(w.id); if (session.recent.length > 12) session.recent.shift(); }
  session.cur = { item, w, mode, revealed: false, answered: false, clz };
  if (mode === 'listen' || mode === 'cloze') session.cur.opts = shuffle([w, ...distractors(w)]);
  if (mode === 'tf') { const d0 = distractors(w)[0]; session.cur.tfTrue = !d0 || Math.random() < 0.5; session.cur.tfRu = session.cur.tfTrue ? w.ru : d0.ru; }
  render();
  if (mode === 'listen') setTimeout(() => speak(full(w)), 250);
}
function distractors(w) {
  // для слов с английским переводом варианты — испанские слова; для остальных — русские переводы
  const pool = [];
  const isNoun = !!w.art;
  const byEs = w.lang === 'en';
  const all = shuffle([...BYID.values()]);
  for (const o of all) {
    if (o.id === w.id || !o.ru || o.pending) continue;
    if (!byEs && (o.lang === 'en' || o.ru === w.ru)) continue;
    if (byEs && norm(o.es) === norm(w.es)) continue;
    if (!!o.art !== isNoun) continue;
    const key = byEs ? norm(o.es) : o.ru;
    if (pool.some((p) => (byEs ? norm(p.es) : p.ru) === key)) continue;
    pool.push(o); if (pool.length === 3) break;
  }
  return pool;
}
function clozeOf(w) {
  if (!w.ex) return null;
  const base = w.es.split('/')[0].replace(/\s+(el|la)$/, '').trim();
  const lo = w.ex.toLowerCase();
  let i = lo.indexOf(base.toLowerCase()), len = base.length;
  if (i < 0 && !base.includes(' ')) {
    // глагол или изменённая форма: ищем слово с тем же началом
    let stem = base.toLowerCase().replace(/se$/, '');
    stem = /(ar|er|ir)$/.test(stem) ? stem.slice(0, -2) : stem.replace(/[oa]$/, '');
    if (stem.length >= 3) {
      const m = new RegExp('(^|[^a-záéíóúüñ])(' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[a-záéíóúüñ]*)', 'i').exec(w.ex);
      if (m) { i = m.index + m[1].length; len = m[2].length; }
    }
  }
  if (i < 0) return null;
  while (/[a-záéíóúüñ]/i.test(w.ex[i + len] || '') && len < base.length + 3) len++; // множественное число
  const before = w.ex.slice(0, i), after = w.ex.slice(i + len);
  if (/[a-záéíóúüñ]$/i.test(before) || /^[a-záéíóúüñ]/i.test(after)) return null;
  return { before, after, word: w.ex.slice(i, i + len) };
}
function pairsPool() {
  const seen = new Set(), seenRu = new Set(), out = [];
  const cand = [...session.recent, ...shuffle(Object.keys(S.w).filter((id) => S.w[id].s === 'learn' && (S.w[id].st >= 1)))];
  for (const id of cand) {
    const w = BYID.get(id); if (!w || !usable(id) || seen.has(id) || seenRu.has(w.ru) || w.lang === 'en') continue;
    seen.add(id); seenRu.add(w.ru); out.push(w); if (out.length === 5) break;
  }
  return out;
}
function renderPairs() {
  const c = session.cur;
  if (!c.left) { c.left = shuffle([...c.pairs]); c.right = shuffle([...c.pairs]); }
  const btn = (w, side) => `<button class="opt pair" data-side="${side}" data-id="${esc(w.id)}">${esc(side === 'l' ? full(w) : w.ru)}</button>`;
  $app.innerHTML = `<div class="fade-in">
    <div class="row between"><button class="icon-btn" data-act="close" aria-label="Закрыть">${ICON.close}</button><div class="muted" style="font-size:14px">Пары · соедините слово и перевод</div><span style="width:44px"></span></div>
    <div class="pairs">${c.left.map((w) => btn(w, 'l')).join('')}${c.right.map((w) => btn(w, 'r')).join('')}</div>
  </div>`;
  $app.querySelector('[data-act="close"]').onclick = () => go('home');
  const all = [...$app.querySelectorAll('.pair')];
  // обновляем только классы, без перерисовки — так нажатия на iPhone не теряются
  const paint = () => all.forEach((b) => {
    const id = b.dataset.id, side = b.dataset.side;
    b.classList.toggle('gone', c.done.has(id));
    b.classList.toggle('sel', !!(c.sel && c.sel.side === side && c.sel.id === id));
    b.disabled = c.done.has(id);
  });
  all.forEach((b) => b.addEventListener('click', () => {
    const side = b.dataset.side, id = b.dataset.id;
    if (c.done.has(id)) return;
    if (side === 'l') speak(full(BYID.get(id)));
    if (!c.sel || c.sel.side === side) { c.sel = (c.sel && c.sel.side === side && c.sel.id === id) ? null : { side, id }; paint(); return; }
    if (c.sel.id === id) {
      c.done.add(id); c.sel = null; paint();
      if (c.done.size === c.pairs.length) setTimeout(nextCard, 600);
    } else {
      const other = all.find((x) => x.dataset.side === c.sel.side && x.dataset.id === c.sel.id);
      c.sel = null; paint();
      [b, other].forEach((x) => x && x.classList.add('miss'));
      setTimeout(() => [b, other].forEach((x) => x && x.classList.remove('miss')), 500);
    }
  }));
  paint();
}
function renderSession() {
  const s = session; if (!s || !s.cur) return;
  if (s.cur.mode === 'pairs') return renderPairs();
  const { w, mode } = s.cur;
  const left = s.queue.length + 1;
  const d = today();
  const pct = Math.min(100, Math.round((d.sec / goalSec()) * 100));
  const head = `<div class="row between">
      <button class="icon-btn" data-act="close" aria-label="Закрыть">${ICON.close}</button>
      <div class="muted" style="font-size:14px">${mode === 'quiz' ? 'Новое слово' : mode === 'listen' ? 'На слух' : mode === 'cloze' ? 'Слово в примере' : mode === 'tf' ? 'Верно или нет' : s.cur.item.kind === 'review' ? 'Повторение' : 'Закрепляем'} · осталось ${left}</div>
      <button class="icon-btn" data-act="speak" aria-label="Послушать">${ICON.speak}</button>
    </div>
    <div class="bar thin" style="margin-top:14px" title="Цель дня"><div style="width:${pct}%"></div></div>`;
  let body = '';
  if (mode === 'quiz') {
    if (!s.cur.opts) s.cur.opts = shuffle([w, ...distractors(w)]);
    const byEs = w.lang === 'en';
    const face = byEs
      ? `<div class="art">как сказать по-испански?</div><div class="word long" style="font-size:30px;letter-spacing:-0.4px">${trHtml(w)}</div><div class="hint">выберите испанское слово</div>`
      : cardFace(w, { hint: 'выберите перевод' });
    body = `<div class="wcard" style="position:relative;height:auto;min-height:220px;margin:18px 0">${face}</div>
      <div class="options">${s.cur.opts.map((o, i) => `<button class="opt" data-opt="${i}">${byEs ? esc(full(o)) : esc(o.ru)}</button>`).join('')}</div>`;
  } else if (mode === 'listen') {
    const shown = s.cur.answered || speechOk === false;
    body = `<div class="wcard" style="position:relative;height:auto;min-height:220px;margin:18px 0">
        ${shown ? `<div class="art">${esc(w.art)}</div><div class="word ${w.es.length > 11 ? 'long' : ''}">${esc(w.es)}</div>` : `<button class="icon-btn listen-big" data-act="replay" aria-label="Послушать ещё раз">${ICON.speak}</button><div class="hint">послушайте и выберите перевод</div>`}
      </div>
      <div class="options">${s.cur.opts.map((o, i) => `<button class="opt" data-opt="${i}">${esc(o.ru)}</button>`).join('')}</div>`;
  } else if (mode === 'cloze') {
    const c = s.cur.clz;
    const gap = s.cur.answered ? `<b class="gap filled">${esc(c.word)}</b>` : '<span class="gap">&nbsp;</span>';
    body = `<div class="wcard" style="position:relative;height:auto;min-height:220px;margin:18px 0;padding:28px 22px">
        <div class="cloze">${esc(c.before)}${gap}${esc(c.after)}</div>
        <div class="hint" style="margin-top:14px">${s.cur.answered ? esc(w.exRu) : 'какое слово пропущено?'}</div>
      </div>
      <div class="options">${s.cur.opts.map((o, i) => `<button class="opt" data-opt="${i}">${esc(full(o))}</button>`).join('')}</div>`;
  } else if (mode === 'tf') {
    body = `<div class="wcard" style="position:relative;height:auto;min-height:260px;margin:18px 0">
        <div class="art">${esc(w.art)}</div><div class="word ${w.es.length > 11 ? 'long' : ''}">${esc(w.es)}</div>
        <div class="tr" style="margin-top:14px">= ${esc(s.cur.tfRu)}</div>
        ${s.cur.answered ? `<div class="hint">${s.cur.tfTrue ? 'да, верно' : 'правильно: ' + esc(w.ru)}</div>` : '<div class="hint">это правильный перевод?</div>'}
      </div>
      <div class="row"><button class="pill light block" data-tf="0">Неверно</button><button class="pill block" data-tf="1">Верно</button></div>`;
  } else {
    const showEs = mode === 'es2ru';
    const front = showEs
      ? `<div class="art">${esc(w.art)}</div><div class="word ${w.es.length > 11 ? 'long' : ''}">${esc(w.es)}</div>`
      : `<div class="art">как сказать по-испански?</div><div class="word long" style="font-size:30px;letter-spacing:-0.4px">${trHtml(w)}</div>`;
    const back = s.cur.revealed
      ? (showEs ? `<div class="tr">${trHtml(w)}</div>` : `<div class="tr" style="font-size:30px;font-weight:800">${esc(full(w))}</div>`) + (w.ex ? `<div class="ex"><i>${esc(w.ex)}</i><br>${esc(w.exRu)}</div>` : '')
      : '<div class="hint">вспомните и нажмите «Показать»</div>';
    body = `<div class="stage"><div class="wcard" id="fc" role="button" tabindex="0">${front}${back}</div></div>
      ${s.cur.revealed
        ? '<div class="row"><button class="pill light block" data-act="forgot">Не помню</button><button class="pill block" data-act="remember">Помню</button></div>'
        : '<button class="pill block" data-act="reveal">Показать</button>'}`;
  }
  $app.innerHTML = `<div class="fade-in">${head}${body}</div>`;
  $app.querySelector('[data-act="close"]').onclick = () => go('home');
  $app.querySelector('[data-act="speak"]').onclick = () => speak(full(w));
  if (mode === 'quiz') {
    $app.querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => answerQuiz(+b.dataset.opt)));
  } else if (mode === 'listen' || mode === 'cloze') {
    $app.querySelector('[data-act="replay"]')?.addEventListener('click', () => speak(full(w)));
    $app.querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => answerChoice(+b.dataset.opt)));
  } else if (mode === 'tf') {
    $app.querySelectorAll('[data-tf]').forEach((b) => b.addEventListener('click', () => answerTF(b.dataset.tf === '1')));
  } else {
    const reveal = () => { if (!s.cur.revealed) { s.cur.revealed = true; if (mode === 'ru2es') speak(full(w)); renderSession(); } };
    $app.querySelector('[data-act="reveal"]')?.addEventListener('click', reveal);
    document.getElementById('fc').addEventListener('click', reveal);
    $app.querySelector('[data-act="remember"]')?.addEventListener('click', () => answerCard(true));
    $app.querySelector('[data-act="forgot"]')?.addEventListener('click', () => answerCard(false));
  }
}
function answerQuiz(i) {
  const s = session; if (s.cur.answered) return; s.cur.answered = true;
  const { w, opts, item } = s.cur;
  const ok = opts[i].id === w.id;
  $app.querySelectorAll('[data-opt]').forEach((b) => {
    const o = opts[+b.dataset.opt];
    if (o.id === w.id) b.classList.add('right'); else if (+b.dataset.opt === i) b.classList.add('wrong');
    b.disabled = true;
  });
  speak(full(w));
  const st = S.w[w.id];
  if (ok) { st.st = 1; insertLater({ id: w.id, kind: 'learn' }, 3); }
  else insertLater({ id: w.id, kind: 'learn' }, 3);
  save();
  setTimeout(nextCard, ok ? 900 : 1700);
}
function answerChoice(i) {
  const s = session; if (s.cur.answered) return; s.cur.answered = true;
  const { w, opts, mode } = s.cur;
  const ok = opts[i].id === w.id;
  renderSession();
  $app.querySelectorAll('[data-opt]').forEach((b) => {
    const o = opts[+b.dataset.opt];
    if (o.id === w.id) b.classList.add('right'); else if (+b.dataset.opt === i) b.classList.add('wrong');
    b.disabled = true;
  });
  speak(mode === 'cloze' ? w.ex : full(w));
  setTimeout(() => { s.cur.answered = false; answerCard(ok); }, ok ? (mode === 'cloze' ? 1800 : 1000) : 2400);
}
function answerTF(said) {
  const s = session; if (s.cur.answered) return; s.cur.answered = true;
  const ok = said === s.cur.tfTrue;
  renderSession();
  $app.querySelectorAll('[data-tf]').forEach((b) => { b.disabled = true; if ((b.dataset.tf === '1') === s.cur.tfTrue) b.classList.add('pick'); });
  speak(full(s.cur.w));
  setTimeout(() => { s.cur.answered = false; answerCard(ok); }, ok ? 900 : 2200);
}
function answerCard(ok) {
  const s = session; if (s.cur.answered) return; s.cur.answered = true;
  const { w, item } = s.cur;
  const st = S.w[w.id];
  const d = today();
  if (item.kind === 'review') {
    d.rev++;
    if (ok) { st.lvl = Math.min((st.lvl ?? 0) + 1, INTERVALS.length - 1); }
    else { st.lvl = 0; st.lapses = (st.lapses || 0) + 1; insertLater({ id: w.id, kind: 'again' }, 4); }
    st.due = dayStart(Date.now()) + INTERVALS[Math.max(0, st.lvl)] * DAY;
  } else if (item.kind === 'learn') {
    if (ok) {
      if (st.st === 1) { st.st = 2; insertLater({ id: w.id, kind: 'learn' }, 3); }
      else { st.st = 3; st.lvl = 0; st.due = dayStart(Date.now()) + DAY; d.neu++; d.learned.push(w.id); }
    } else insertLater({ id: w.id, kind: 'learn' }, 3);
  }
  // 'again' — просто ещё раз посмотреть, без изменения интервала
  save();
  nextCard();
}
function wordsOfDay() {
  const d = today();
  const ids = [...new Set(d.learned)].slice(-3);
  return ids.map((id) => BYID.get(id)).filter(Boolean);
}
function renderDone() {
  setFullscreen(true);
  const d = today();
  const wod = wordsOfDay();
  $app.innerHTML = `<div class="done-wrap fade-in">
    <div>${ICON.sun}</div>
    <div class="done-title">Цель на сегодня<br><b>выполнена!</b></div>
    <div class="row" style="flex-wrap:wrap;justify-content:center">
      <span class="chip">${mins(Math.floor(d.sec / 60))}</span><span class="chip">${d.rev} повторено</span><span class="chip">${d.neu} ${plural(d.neu, 'новое', 'новых', 'новых')}</span>
    </div>
    ${wod.length ? `<div class="muted" style="font-size:15px">Слова дня</div><div class="row" style="justify-content:center">${wod.map((w, i) => `<div class="wod ${i === 1 ? 'dark' : ''}"><b>${esc(full(w))}</b><span>${esc(w.ru)}</span></div>`).join('')}</div>` : ''}
    <div class="stack" style="width:100%;max-width:340px">
      ${session && session.queue.length ? '<button class="pill light block" data-act="continue">Продолжить</button>' : ''}
      <button class="pill block" data-act="home">Готово</button>
    </div>
  </div>`;
  $app.querySelector('[data-act="home"]').onclick = () => go('home');
  $app.querySelector('[data-act="continue"]')?.addEventListener('click', () => { view = { tab: 'session' }; nextCard(); });
}
function renderFinished() {
  setFullscreen(true);
  const d = today();
  const left = Math.max(0, S.settings.goal - Math.floor(d.sec / 60));
  const na = newAvailable();
  const c = counts();
  const reached = d.sec >= goalSec();
  $app.innerHTML = `<div class="done-wrap fade-in">
    <div>${ICON.sun}</div>
    <div class="done-title">${reached ? 'Отличное занятие!' : 'Карточки на сейчас<br><b>закончились</b>'}</div>
    <div class="muted" style="max-width:320px;line-height:1.5">${reached ? 'Цель дня уже выполнена.' : `До цели дня осталось ${mins(left)}. Можно взять ещё новых слов или разобрать базу.`}</div>
    <div class="stack" style="width:100%;max-width:340px">
      ${na.freshTotal ? '<button class="pill block" data-act="more">Ещё 5 новых слов</button>' : ''}
      ${c.unsorted ? '<button class="pill light block" data-act="sort">Разобрать базу</button>' : ''}
      <button class="pill light block" data-act="home">На главную</button>
    </div>
  </div>`;
  $app.querySelector('[data-act="home"]').onclick = () => go('home');
  $app.querySelector('[data-act="sort"]')?.addEventListener('click', () => go('sort'));
  $app.querySelector('[data-act="more"]')?.addEventListener('click', () => { today().extra = (today().extra || 0) + 5; save(); startSession('new'); });
}

/* ---------- Добавить слова ---------- */
const SEPS = [' — ', ' – ', ' - ', '—', '–', '\t', ' = ', '=', ' : ', ':', ' -', ';', ','];
const HEADERS = ['spanish', 'español', 'espanol', 'palabra', 'word', 'es', 'spanish word'];
function parseLines(text) {
  const out = [];
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(\d+[.)]\s*|[-•*]\s+)/, '');
    if (!line) continue;
    let es = null, ru = null;
    for (const sep of SEPS) { const i = line.indexOf(sep); if (i > 0) { es = line.slice(0, i).trim(); ru = line.slice(i + sep.length).trim(); break; } }
    if (es) es = es.replace(/^["']|["']$/g, '');
    if (ru) ru = ru.replace(/^["']|["']$/g, '');
    if (es && HEADERS.includes(es.toLowerCase())) continue;
    let ex = '', exRu = '';
    if (ru && ru.includes('|')) { const parts = ru.split('|').map((t) => t.trim()); ru = parts[0]; ex = parts[1] || ''; exRu = parts[2] || ''; }
    if (!es || !ru) { out.push({ bad: true, raw: line }); continue; }
    let art = '';
    const m = es.match(/^(el|la|los|las|un|una)\s+(.+)$/i);
    if (m) { const a = m[1].toLowerCase(); art = a === 'un' ? 'el' : a === 'una' ? 'la' : a; es = m[2].trim(); }
    const lang = /[а-яё]/i.test(ru) ? 'ru' : 'en';
    out.push({ es, art, ru, lang, ex, exRu });
  }
  return out;
}
function findBase(es, art) {
  const k = es.toLowerCase();
  const exact = BASE.find((w) => w.es.toLowerCase() === k && (!art || !w.art || w.art === art));
  if (exact) return exact;
  const n = norm(es); // без учёта ударений: репетитор мог написать «telefono»
  return BASE.find((w) => norm(w.es) === n && (!art || !w.art || w.art === art));
}
function classify(items) {
  const res = { fresh: [], inBase: [], known: [], already: [], fill: [], bad: [] };
  const seen = new Set();
  for (const x of items) {
    if (x.bad) { res.bad.push(x); continue; }
    const key = norm(x.es);
    if (seen.has(key)) continue;
    seen.add(key);
    const b = findBase(x.es, x.art);
    if (b) { const st = S.w[b.id]; (st && st.s === 'known' ? res.known : res.inBase).push({ ...x, base: b }); continue; }
    const ex = S.custom.find((c) => norm(c.es) === key);
    if (ex) { if (ex.pending && x.lang === 'ru') res.fill.push({ ...x, target: ex }); else res.already.push(x); continue; }
    res.fresh.push(x);
  }
  return res;
}
function topicOf(w) { return w.t || (window.REPE_LESSON_TOPICS || {})[w.es] || ''; }
let addTopic = '';
function lessonTopicBar(all) {
  const cnt = {}; for (const id of all) { const t = topicOf(BYID.get(id)) || 'none'; cnt[t] = (cnt[t] || 0) + 1; }
  const chip = (id, label, n) => `<button class="tchip ${addTopic === id ? 'on' : ''}" data-atopic="${id}">${esc(label)} <span>${n}</span></button>`;
  const list = (window.REPE_TOPICS || []).filter(([id]) => cnt[id]);
  if (cnt.none) list.push(['none', 'Без темы']);
  return `<div class="tbar" id="abar" style="margin-bottom:10px">${chip('', 'Все', all.length)}${list.map(([id, label]) => chip(id, label, cnt[id])).join('')}</div>`;
}
function renderAdd(summary) {
  const mineAll = Object.keys(S.w).filter((id) => S.w[id].tutor && BYID.has(id) && !BYID.get(id).pending).sort((a, b) => (S.w[b].order || 0) - (S.w[a].order || 0));
  if (addTopic && !mineAll.some((id) => (topicOf(BYID.get(id)) || 'none') === addTopic)) addTopic = '';
  const mine = addTopic ? mineAll.filter((id) => (topicOf(BYID.get(id)) || 'none') === addTopic) : mineAll;
  const pending = S.custom.filter((c) => c.pending);
  $app.innerHTML = `<div class="fade-in">
    <h1 class="h1">Слова с урока</h1>
    <p class="muted" style="line-height:1.5;margin:8px 0 14px">Вставьте список целиком, по слову на строку: <b>palabra — перевод</b>. Можно с английским переводом от репетитора: слова из базы сразу получат русский перевод, а остальные попадут в «Ждут перевода». Можно и загрузить файл .txt или .csv.</p>
    <textarea id="input" placeholder="madrugar — вставать рано&#10;la sobremesa — беседа после еды&#10;majo — милый, славный"></textarea>
    <div id="preview" class="muted" style="font-size:14px;margin:10px 2px;min-height:20px;line-height:1.5"></div>
    <div class="row"><button class="pill light" id="fileBtn" style="flex:0 0 auto">Файл</button><button class="pill block" id="addBtn" disabled>Добавить</button></div>
    <input type="file" id="file" accept=".txt,.csv,.tsv,text/plain,text/csv" hidden>
    ${summary ? `<div class="card" style="margin-top:14px;line-height:1.6">${summary}</div>` : ''}
    ${pending.length ? `<div class="h2">Ждут перевода · ${pending.length}</div>
      <div class="card stack">
        <div class="muted" style="font-size:14px;line-height:1.5">Этих слов нет в базе. Нажмите «Скопировать» и вставьте в чат с Claude: он пришлёт русский перевод с артиклем и примером. Ответ вставьте сюда, в поле выше, и слова начнут учиться.</div>
        <div style="font-weight:700;line-height:1.6">${pending.map((c) => esc(full(c))).join(', ')}</div>
        <button class="pill small" id="copyBtn">Скопировать для перевода</button>
      </div>` : ''}
    ${mineAll.length ? `<div class="h2">Добавлено с уроков · ${mineAll.length}</div>${lessonTopicBar(mineAll)}<div class="card" style="padding:4px 18px">${mine.map((id) => {
      const w = BYID.get(id); const st = S.w[id];
      const badge = isMastered(st) ? 'выучено' : st.st === 3 ? 'повторяю' : st.intro ? 'учу' : 'в очереди';
      return `<div class="list-item"><div class="grow"><div class="es">${esc(full(w))}</div><div class="ru">${esc(w.ru)}</div></div><span class="badge">${badge}</span>${String(id).startsWith('c') ? `<button class="icon-btn" data-del="${esc(id)}" aria-label="Удалить ${esc(w.es)}">${ICON.close}</button>` : ''}</div>`;
    }).join('')}</div>` : ''}
  </div>`;
  const input = document.getElementById('input');
  const prev = document.getElementById('preview');
  const btn = document.getElementById('addBtn');
  const upd = () => {
    const r = classify(parseLines(input.value));
    const total = r.fresh.length + r.inBase.length + r.fill.length;
    btn.disabled = !total;
    btn.textContent = total ? `Добавить ${words(total)}` : 'Добавить';
    const parts = [];
    const needTr = r.fresh.filter((x) => x.lang !== 'ru').length;
    if (r.fresh.length) parts.push(`новых: ${r.fresh.length}${needTr ? ` (без русского перевода: ${needTr})` : ''}`);
    if (r.fill.length) parts.push(`получат перевод: ${r.fill.length}`);
    if (r.inBase.length) parts.push(`уже в базе: ${r.inBase.length} (поставлю в «учу»)`);
    if (r.known.length) parts.push(`вы их уже знаете: ${r.known.length}`);
    if (r.already.length) parts.push(`уже добавлены раньше: ${r.already.length}`);
    if (r.bad.length) parts.push(`не понял строк: ${r.bad.length} (нужно «слово — перевод»)`);
    prev.innerHTML = parts.join(' · ');
  };
  input.addEventListener('input', upd);
  document.getElementById('fileBtn').onclick = () => document.getElementById('file').click();
  document.getElementById('file').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => { input.value = String(rd.result); upd(); };
    rd.readAsText(f);
  };
  btn.onclick = () => {
    const r = classify(parseLines(input.value));
    for (const x of r.inBase) markLearn(x.base.id, true);
    for (const x of r.fill) { Object.assign(x.target, { ru: x.ru, art: x.art || x.target.art, ex: x.ex || '', exRu: x.exRu || '', pending: false }); markLearn(x.target.id, true); }
    let pend = 0;
    for (const x of r.fresh) {
      const id = 'c' + S.nextCustom++;
      const isRu = x.lang === 'ru';
      const w = { id, es: x.es, art: x.art, ru: isRu ? x.ru : '', en: isRu ? '' : x.ru, ex: x.ex || '', exRu: x.exRu || '', added: todayKey(), pending: !isRu };
      if (!isRu) pend++;
      S.custom.push(w); BYID.set(id, w); markLearn(id, true);
    }
    save(true);
    const lines = [];
    if (r.fresh.length - pend) lines.push(`Добавлено новых слов: <b>${r.fresh.length - pend}</b>`);
    if (r.fill.length) lines.push(`Получили русский перевод: <b>${r.fill.length}</b>`);
    if (r.inBase.length) lines.push(`Уже были в базе, поставлены в «учу»: <b>${r.inBase.length}</b> (${r.inBase.map((x) => esc(x.base.es)).join(', ')})`);
    if (pend) lines.push(`Ждут русского перевода: <b>${pend}</b> (см. ниже)`);
    if (r.known.length) lines.push(`Вы их уже знаете, пропущены: ${r.known.map((x) => esc(x.base.es)).join(', ')}`);
    if (r.already.length) lines.push(`Уже добавлены раньше: ${r.already.map((x) => esc(x.es)).join(', ')}`);
    renderAdd(lines.join('<br>'));
  };
  document.getElementById('copyBtn')?.addEventListener('click', async () => {
    const text = 'Переведи для repe на русский (испанский Испании). Формат строки: palabra — перевод | пример по-испански | перевод примера. Для существительных добавь артикль.\n' +
      pending.map((c) => `${full(c)} — ${c.en}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast('Скопировано. Вставьте в чат с Claude'); }
    catch (e) { input.value = text; input.select(); toast('Скопируйте текст из поля'); }
  });
  const abar = document.getElementById('abar');
  if (abar) {
    const on = abar.querySelector('.on'); if (on && on.dataset.atopic) abar.scrollLeft = on.offsetLeft - 20;
    abar.querySelectorAll('[data-atopic]').forEach((b) => b.addEventListener('click', () => {
      const y = window.scrollY; addTopic = b.dataset.atopic; renderAdd(); window.scrollTo(0, y);
    }));
  }
  $app.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.armed) {
      const id = b.dataset.del;
      S.custom = S.custom.filter((c) => c.id !== id); delete S.w[id]; BYID.delete(id); save(); renderAdd();
    } else { b.dataset.armed = '1'; b.style.background = '#111'; b.style.color = '#fff'; b.setAttribute('aria-label', 'Нажмите ещё раз, чтобы удалить'); toast('Нажмите ещё раз, чтобы удалить'); }
  }));
}

/* ---------- Прогресс ---------- */
function renderStats() {
  const c = counts();
  const { count, free } = streakInfo();
  // неделя
  const now = new Date(); now.setHours(12, 0, 0, 0);
  const wd = (now.getDay() + 6) % 7;
  const monday = new Date(now); monday.setDate(now.getDate() - wd);
  let wkSec = 0, wkNew = 0, wkRev = 0;
  for (let i = 0; i <= wd; i++) { const d = new Date(monday); d.setDate(monday.getDate() + i); const x = S.days[dkey(d)]; if (x) { wkSec += x.sec; wkNew += x.neu; wkRev += x.rev; } }
  // календарь: 5 недель
  const start = new Date(monday); start.setDate(monday.getDate() - 28);
  let cal = WEEKDAYS.map((x) => `<div class="hd">${x}</div>`).join('');
  for (let i = 0; i < 35; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = dkey(d); const x = S.days[k];
    let cls = '';
    if (d > now) cls = 'future';
    else if (dayDone(k)) cls = 'full';
    else if (free.has(k)) cls = 'free';
    else if (x && x.sec > 0) cls = 'part';
    cal += `<div class="c ${cls}">${d.getDate()}</div>`;
  }
  $app.innerHTML = `<div class="fade-in">
    <h1 class="h1">Прогресс</h1>
    <div class="grid3" style="margin-top:16px">
      <div class="stat"><b>${count}</b><span>${plural(count, 'день', 'дня', 'дней')} подряд</span></div>
      <div class="stat"><b>${Math.round(wkSec / 60)}</b><span>мин за неделю</span></div>
      <div class="stat"><b>${wkNew}</b><span>новых за неделю</span></div>
    </div>
    <div class="grid3" style="margin-top:10px">
      <div class="stat"><b>${c.known}</b><span>знаю</span></div>
      <div class="stat"><b>${c.learning}</b><span>учу</span></div>
      <div class="stat"><b>${c.mastered}</b><span>выучено</span></div>
    </div>
    <div class="h2">Календарь</div>
    <div class="card"><div class="cal">${cal}</div>
      <div class="muted" style="font-size:13px;margin-top:12px;line-height:1.5">Чёрный — цель выполнена, серый — занимались меньше цели, сиреневый — выходной (один в неделю, серия не прерывается).</div></div>
    <div class="h2">Настройки</div>
    <div class="card" style="padding:6px 18px">
      <div class="setting"><span>Цель в день</span><div class="stepper"><button class="icon-btn outline" data-step="goal:-5" aria-label="Меньше">−</button><span>${S.settings.goal} мин</span><button class="icon-btn outline" data-step="goal:5" aria-label="Больше">+</button></div></div>
      <div class="setting"><span>Новых слов в день</span><div class="stepper"><button class="icon-btn outline" data-step="newPerDay:-5" aria-label="Меньше">−</button><span>${S.settings.newPerDay}</span><button class="icon-btn outline" data-step="newPerDay:5" aria-label="Больше">+</button></div></div>
    </div>
    <div class="h2">Напоминание</div>
    <div class="card stack" id="remind"><div class="muted">Проверяю…</div></div>
    <div class="h2">Синхронизация</div>
    <div class="card stack">
      <div class="muted" style="font-size:14px;line-height:1.5" id="syncLabel">${Sync.label()}</div>
      <div class="muted" style="font-size:14px;line-height:1.5">Прогресс хранится на сервере под вашим личным ключом. Чтобы продолжить на другом телефоне, скопируйте ключ и введите его там.</div>
      <div class="row"><button class="pill small light" id="copyKey">Скопировать ключ</button><button class="pill small light" id="enterKey">Ввести ключ</button></div>
      <div id="keyForm" hidden class="stack"><input id="keyInput" placeholder="Вставьте ключ" style="height:48px;border:1px solid var(--line);border-radius:14px;padding:0 14px;background:#fff"><button class="pill small" id="useKey">Подключить</button></div>
    </div>
    <details class="card" style="margin-top:10px"><summary style="font-weight:700;cursor:pointer">Резервная копия в файл</summary>
      <div class="row" style="margin-top:12px"><button class="pill small light" id="exp">Сохранить копию</button><button class="pill small light" id="impBtn">Загрузить копию</button></div>
      <input type="file" id="imp" accept="application/json,.json" hidden>
    </details>
    <button class="link" id="reset" style="margin-top:14px;color:#8A8A86">Сбросить весь прогресс</button>
  </div>`;
  $app.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    const [k, v] = b.dataset.step.split(':');
    const lim = k === 'goal' ? [5, 60] : [5, 30];
    S.settings[k] = Math.min(lim[1], Math.max(lim[0], S.settings[k] + +v));
    save(); renderStats();
  }));
  document.getElementById('exp').onclick = exportBackup;
  renderRemind();
  document.getElementById('copyKey').onclick = async () => {
    try { await navigator.clipboard.writeText(Sync.key()); toast('Ключ скопирован. Храните его в надёжном месте'); }
    catch (e) { const i = document.getElementById('keyInput'); document.getElementById('keyForm').hidden = false; i.value = Sync.key(); i.select(); toast('Скопируйте ключ из поля'); }
  };
  document.getElementById('enterKey').onclick = () => { document.getElementById('keyForm').hidden = false; document.getElementById('keyInput').value = ''; document.getElementById('keyInput').focus(); };
  document.getElementById('useKey').onclick = async () => {
    const k = document.getElementById('keyInput').value.trim();
    if (k.length < 32) { toast('Ключ слишком короткий'); return; }
    if (k === Sync.key()) { toast('Это ключ этого устройства'); return; }
    const old = Sync.key();
    Sync.setKey(k);
    const remote = await Sync.pull();
    if (!remote || !remote.state) { Sync.setKey(old); toast(remote === undefined ? 'Нет связи с сервером' : 'По этому ключу ничего не найдено'); return; }
    S = remote.state; normalize(); localStorage.setItem(STORE, JSON.stringify(S)); rebuildIndex();
    toast('Прогресс загружен'); go('home');
  };
  document.getElementById('impBtn').onclick = () => document.getElementById('imp').click();
  document.getElementById('imp').onchange = importBackup;
  const reset = document.getElementById('reset');
  reset.onclick = () => {
    if (reset.dataset.armed) { S = freshState(); rebuildIndex(); save(true); toast('Прогресс сброшен'); go('home'); }
    else { reset.dataset.armed = '1'; reset.textContent = 'Точно сбросить? Нажмите ещё раз'; reset.style.color = '#111'; }
  };
}
async function exportBackup() {
  const name = `repe-копия-${todayKey()}.json`;
  const blob = new Blob([JSON.stringify(S)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'repe: резервная копия' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function importBackup(e) {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (!data || data.v !== 1 || typeof data.w !== 'object') throw new Error('bad');
      S = Object.assign(freshState(), data); S.settings = Object.assign({ newPerDay: 10, goal: 15 }, data.settings || {}); rebuildIndex(); save(true);
      toast('Копия загружена'); go('home');
    } catch (err) { toast('Это не похоже на копию repe'); }
  };
  r.readAsText(f);
}

async function renderRemind() {
  const box = document.getElementById('remind'); if (!box) return;
  const hour = S.settings.remindHour ?? 20;
  const stepper = `<div class="setting" style="padding:0"><span>Время</span><div class="stepper"><button class="icon-btn outline" data-hour="-1" aria-label="Раньше">−</button><span>${hour}:00</span><button class="icon-btn outline" data-hour="1" aria-label="Позже">+</button></div></div>`;
  if (!Push.supported() || (Push.isIOS() && !Push.standalone())) {
    box.innerHTML = `<div class="muted" style="font-size:14px;line-height:1.5">${Push.isIOS() ? 'На iPhone уведомления работают, только если repe открыт с экрана «Домой»: в Safari нажмите «Поделиться» → «На экран "Домой"» и откройте repe с иконки.' : 'Этот браузер не поддерживает уведомления.'}</div>`;
    return;
  }
  const sub = await Push.current();
  if (sub && Notification.permission === 'granted') {
    box.innerHTML = `<div style="font-weight:700">Напоминание включено</div><div class="muted" style="font-size:14px;line-height:1.5">Придёт в ${hour}:00, только если цель дня ещё не выполнена.</div>${stepper}<button class="link" id="pushOff" style="align-self:flex-start;color:#8A8A86">Выключить</button>`;
  } else {
    box.innerHTML = `<div class="muted" style="font-size:14px;line-height:1.5">Одно спокойное уведомление в день, если 15 минут ещё не набраны.</div>${stepper}<button class="pill small" id="pushOn">Включить напоминание</button>`;
  }
  box.querySelectorAll('[data-hour]').forEach((b) => b.addEventListener('click', async () => {
    S.settings.remindHour = (hour + +b.dataset.hour + 24) % 24; save();
    if (sub) { try { await Push.setHour(S.settings.remindHour); } catch (e) { toast('Не удалось сохранить время, проверьте интернет'); } }
    renderRemind();
  }));
  document.getElementById('pushOn')?.addEventListener('click', async () => {
    try { await Push.enable(hour); toast('Напоминание включено'); }
    catch (e) { toast(e.message === 'denied' ? 'Уведомления запрещены в настройках iPhone' : 'Не получилось включить, попробуйте ещё раз'); }
    renderRemind();
  });
  document.getElementById('pushOff')?.addEventListener('click', async () => { await Push.disable(); toast('Напоминание выключено'); renderRemind(); });
}

/* ---------- таймер активного времени ---------- */
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => { lastInteraction = Date.now(); }, { passive: true }));
let tick = 0;
setInterval(() => {
  if (document.hidden) return;
  if (!['session', 'sort'].includes(view.tab)) return;
  if (Date.now() - lastInteraction > 45000) return;
  const d = today();
  const before = d.sec;
  d.sec++;
  if (before < goalSec() && d.sec >= goalSec() && !d.goalShown) { d.goalShown = true; if (view.tab === 'session') goalReachedPending = true; else toast('Цель на сегодня выполнена!'); save(true); }
  if (++tick % 5 === 0) save();
}, 1000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} Sync.flush(() => S); }
  else if (view.tab !== 'session') syncOnStart();
});

/* ---------- запуск ---------- */
async function init() {
  load();
  try {
    const data = window.REPE_WORDS;
    if (!Array.isArray(data)) throw new Error('no words');
    BASE = data.map((w) => ({ ...w, id: 'b' + w.id }));
  } catch (e) {
    $app.innerHTML = '<p class="muted">Не удалось загрузить слова. Проверьте подключение и обновите страницу.</p>';
    return;
  }
  rebuildIndex();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  go('home');
  syncOnStart();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
