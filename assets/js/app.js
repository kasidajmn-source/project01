// จุดเริ่มต้นของแอป: โครงหน้าจอ, เส้นทาง (hash router), การเชื่อมต่อ
import './datefix.js'; // 1.0.45 ปี พ.ศ. ในช่องวันที่
import './annotate.js'; // 1.0.14 มาร์ค/โน้ตบนรูป และลายมือชื่อ (window.PTAnnotate)
import { store, conf, saveConf, testConnection, backendFor, gasUrlProblem, spSiteProblem, msIdProblem } from './store.js';
import { SHARED_IDLE_MIN } from './config.js';
import { icon, esc, toast, runCleanups, guard, openModal, setBusy, emptyArt } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderProjects } from './views/projects.js';
import { applyTheme } from './theme.js';
import { inboxCount } from './views/inbox-count.js';
import { notifications, unreadCount, lastSeen, markSeen, deskSupported, deskOn, setDesk, deskNotify } from './notify.js';
import { bindSearchKeys, rememberVisit } from './search.js';
import { showIntro } from './views/intro.js';
import { applyMotion, enterView, bindPointerFx, replayNext, syncTabIndicator } from './motion.js';
import { mountGuide, maybeOffer } from './guide.js';
import { loadMascotPack } from './mascot.js';
import { loadBrand, applyBrand } from './brand.js';
import { openLogin } from './views/login.js';
import { loadDemoData } from './views/common.js';
import { msAuth } from './backends/ms-auth.js';
import { spScopes } from './backends/sharepoint.js';
import { odScopes } from './backends/onedrive.js';
import { load as loadOutbox, flush as flushOutbox, pendingCount, pending as outboxPending, flushing as outboxBusy } from './outbox.js';
import { isDeviceOffline, isOfflineError } from './net.js';
import { APP_VERSION } from './defaults.js';

const view = document.getElementById('view');

const NAV = [
  ['home', '#/', 'home', 'หน้าหลัก'],
  ['inbox', '#/inbox', 'inbox', 'งานของฉัน'],
  ['projects', '#/projects', 'grid', 'โครงการ'],
  ['chat', '#/chat', 'message', 'สนทนา'],
  ['summary', '#/summary', 'chart', 'สรุปผู้บริหาร', '', 'สรุป'],
  ['calendar', '#/calendar', 'calendar', 'ปฏิทินงาน', 'side'],
  ['library', '#/library', 'clipboard', 'แบบฟอร์มและระเบียบ', 'side'],
  ['settings', '#/settings', 'sliders', 'ตั้งค่า'],
  ['help', '#/help', 'book', 'คู่มือ', 'side'],
];

const BRAND = `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
  <rect x="10" y="2" width="12" height="28" rx="1.5" class="bm-staff"/>
  <path class="bm-e" d="M10 5h6v1.6h-6zM10 8.2h4v1.6h-4zM10 11.4h6v1.6h-6zM16 14.6h6v1.6h-6zM18 17.8h4v1.6h-4zM16 21h6v1.6h-6zM10 24.2h6v1.6h-6z"/>
</svg>`;

function renderShell() {
  document.getElementById('side').innerHTML = `
    <a class="brand" href="#/">${BRAND}<span class="brand-text"><b>ติดตามโครงการ</b><small id="brand-org"></small></span></a>
    <div class="side-tools"><button type="button" class="side-search" data-search title="ค้นหาทั้งระบบ">${icon('search')}<span>ค้นหา</span><kbd>${/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'}</kbd></button>
    <button type="button" class="side-bell" data-act="notif" aria-label="การแจ้งเตือน" title="การแจ้งเตือน">${icon('bell')}</button></div>
    <nav class="nav" aria-label="เมนูหลัก">${NAV.map(([k, h, ic, l]) => `<a href="${h}" data-nav="${k}">${icon(ic)}<span>${l}</span></a>`).join('')}</nav>
    <div class="side-foot"><a href="#/settings" id="conn" class="conn"></a></div>`;
  applyBrand(document.getElementById('side'));
  document.querySelector('#side [data-act="notif"]').addEventListener('click', openNotifications);
  document.getElementById('tabbar').innerHTML = NAV.filter((n) => n[4] !== 'side').map(([k, h, ic, l, , sh]) => `<a href="${h}" data-nav="${k}">${icon(ic)}<span>${sh || l}</span></a>`).join('');
  updateConn();
}

function updateConn() {
  const c = document.getElementById('conn');
  if (!c) return;
  const cloud = store.cloud;
  const me = store.me;
  const who = me.email ? `${me.name && me.name !== me.email ? `${me.name} · ` : ''}${me.email}` : (conf.user || 'ยังไม่ได้ระบุอีเมล');
  c.className = `conn ${cloud ? (store.online ? 'is-on' : 'is-off') : 'is-local'}`;
  c.title = `${who}${me.isAdmin ? ' (ผู้ดูแลระบบ)' : ''}`;
  const state = store.needLogin ? `${store.backendLabel} · ยังไม่ได้เข้าสู่ระบบ` : store.online ? store.backendLabel : `${store.backendLabel} (ออฟไลน์)`;
  c.innerHTML = `${icon(cloud ? 'cloud' : 'device')}<span><b>${cloud ? state : 'โหมดทดลอง'}</b><small>${esc(store.needLogin ? 'กดเพื่อตั้งค่าการเชื่อมต่อ' : who)}</small></span>`;
  const org = document.getElementById('brand-org');
  if (org) org.textContent = store.settings.orgName || 'เอกสารและความคืบหน้างานก่อสร้าง';
  updateBadges();
  // แถบแจ้งเมื่อทดลองใช้งานในนามผู้อื่น (โหมดทดลอง)
  let pill = document.getElementById('actas');
  if (!cloud && conf.actAs) {
    if (!pill) { pill = document.createElement('div'); pill.id = 'actas'; pill.className = 'actas'; document.body.appendChild(pill); }
    pill.innerHTML = `${icon('user')}<span>ทดลองในนาม <b>${esc(me.name || me.email)}</b></span><button class="btn btn-sm" data-act="me">กลับเป็นตัวเอง</button>`;
    pill.querySelector('[data-act="me"]').onclick = () => { conf.actAs = ''; saveConf(); updateConn(); route(); };
  } else pill?.remove();
}
window.addEventListener('pt:conn', updateConn);
window.addEventListener('pt:data', () => updateBadges());
window.addEventListener('pt:chat', () => updateBadges());
window.addEventListener('pt:rerender', () => route());
// ข้อความใหม่ระหว่างที่ไม่ได้เปิดห้องสนทนา (ทุก 1 นาที ขณะเปิดหน้าเว็บอยู่)
setInterval(async () => {
  if (document.hidden || !store.cloud || store.needLogin || (location.hash || '').startsWith('#/chat')) return;
  try { if (await store.pollChat()) updateBadges(); } catch { /* ออฟไลน์ชั่วคราว */ }
}, 60000);

window.addEventListener('pt:work', () => updateBadges()); // 1.0.40 ตัวเลขรวมงานที่โหลดตามหลัง
function updateBadges() {
  let n = 0, c = 0;
  try { n = inboxCount(); } catch { n = 0; }
  try { c = store.unreadTotal(); } catch { c = 0; }
  const put = (nav, count) => document.querySelectorAll(`[data-nav="${nav}"]`).forEach((a) => {
    let b = a.querySelector('.nav-badge');
    if (!count) { b?.remove(); return; }
    if (!b) { b = document.createElement('em'); b.className = 'nav-badge'; a.appendChild(b); }
    b.textContent = count > 99 ? '99+' : String(count);
  });
  put('inbox', n);
  put('chat', c);
  // 1.0.37 กระดิ่งแจ้งเตือน
  const bell = document.querySelector('#side .side-bell');
  if (bell) {
    let u = 0;
    try { if (!lastSeen() && store.me?.email && !store.legacy) markSeen(); u = unreadCount(); } catch { u = 0; }
    let bb = bell.querySelector('.nav-badge');
    if (!u) bb?.remove();
    else { if (!bb) { bb = document.createElement('em'); bb.className = 'nav-badge'; bell.appendChild(bb); } bb.textContent = u > 99 ? '99+' : String(u); }
    bell.setAttribute('aria-label', u ? `การแจ้งเตือน ใหม่ ${u > 99 ? '99+' : u} รายการ` : 'การแจ้งเตือน'); // 1.0.43 ตัวเลขที่เห็นอยู่ในชื่อปุ่มเป็นคำแยก (axe label-content-name-mismatch)
    if (u) deskNotify().catch(() => {});
  }
  // 1.0.35 จำนวนเรื่องที่รอคุณ แสดงหน้าชื่อแท็บเบราว์เซอร์ เช่น "(3) ภาพรวมโครงการ — ติดตามโครงการ" (เห็นได้แม้อยู่แท็บอื่น)
  if (n !== titleCount) { titleCount = n; setTitle(); }
  // 1.0.39 ตัวเลขบนไอคอนแอป (ติดตั้งเป็นแอปบนมือถือ/คอม) = เรื่องที่รอคุณ + ข้อความใหม่ — เหมือนแอปแชต/อีเมล
  const appN = n + c;
  if (appN !== badgeCount && 'setAppBadge' in navigator) {
    badgeCount = appN;
    (appN ? navigator.setAppBadge(Math.min(appN, 99)) : navigator.clearAppBadge()).catch(() => {});
  }
}
let titleCount = 0;
let badgeCount = -1;

/** 1.0.37 กล่องแจ้งเตือน: เรื่องที่เกี่ยวกับฉัน 30 วัน — รายการที่ยังไม่อ่านมีจุดและพื้นเน้น · เปิดแล้วนับว่าอ่านแล้ว */
function openNotifications() {
  const seen = lastSeen();
  const list = notifications();
  const fresh = list.filter((x) => x.at > seen).length;
  const when = (iso) => { const d = new Date(iso); return `${fmtShort(iso)} ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}`; };
  const m = openModal({
    title: 'การแจ้งเตือน', size: 'md',
    body: list.length ? `<div class="nt-top"><p class="hint nt-sum">${fresh ? `ใหม่ ${fresh} รายการ` : 'ไม่มีรายการใหม่'} · เรื่องที่เกี่ยวกับคุณใน 30 วัน</p>
      <div class="seg seg-sm nt-tabs" role="group" aria-label="แสดง">${[['all', 'ทั้งหมด'], ['new', `ใหม่${fresh ? ` (${fresh})` : ''}`], ['act', 'ต้องทำ']].map(([k, l], i) => `<button type="button" data-nt="${k}" class="${i ? '' : 'is-on'}" aria-pressed="${!i}">${l}</button>`).join('')}</div></div>
      <div class="nt-body">${ntGroups(list, seen, when)}</div>`
      : `<div class="empty">${emptyArt('check')}<h3>ยังไม่มีการแจ้งเตือน</h3><p>เมื่อมีเรื่องส่งมาให้คุณพิจารณา ผลการพิจารณาเรื่องของคุณ ความเห็นใหม่ หรือเชิญประชุม จะแสดงที่นี่</p></div>`,
  });
  // 1.0.39 แท็บ ทั้งหมด/ใหม่/ต้องทำ และจัดกลุ่มตามวัน (แนวคิดจากกล่องแจ้งเตือนของ GitHub/Slack)
  const bindLinks = () => m.el.querySelectorAll('.nt-list a').forEach((a) => a.addEventListener('click', () => m.close()));
  m.el.querySelectorAll('[data-nt]').forEach((b) => b.addEventListener('click', () => {
    m.el.querySelectorAll('[data-nt]').forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    const f = b.dataset.nt;
    const xs = f === 'new' ? list.filter((x) => x.at > seen) : f === 'act' ? list.filter((x) => x.tone === 'warn') : list;
    m.el.querySelector('.nt-body').innerHTML = xs.length ? ntGroups(xs, seen, when) : `<p class="muted nt-none">${f === 'new' ? 'ไม่มีรายการใหม่ — อ่านครบแล้ว' : 'ไม่มีเรื่องที่ต้องทำ'}</p>`;
    bindLinks();
  }));
  bindLinks();
  // 1.0.37 แจ้งเตือนบนเครื่องนี้ (เปิดระบบค้างไว้แต่อยู่แท็บ/แอปอื่น)
  if (deskSupported()) {
    const box = document.createElement('label');
    box.className = 'check nt-desk';
    box.innerHTML = `<input type="checkbox" ${deskOn() ? 'checked' : ''}><span>แจ้งเตือนบนเครื่องนี้เมื่อมีเรื่องใหม่ <small class="muted">ขณะเปิดระบบค้างไว้แต่ดูแท็บ/แอปอื่นอยู่ · ชื่อเรื่องอาจแสดงบนหน้าจอล็อก</small></span>`;
    m.el.querySelector('.modal-body').prepend(box);
    const cb = box.querySelector('input');
    cb.addEventListener('change', async () => {
      try { const on = await setDesk(cb.checked); cb.checked = on; toast(on ? 'เปิดการแจ้งเตือนบนเครื่องนี้แล้ว' : 'ปิดการแจ้งเตือนบนเครื่องนี้แล้ว', on ? 'ok' : 'info'); } catch (e) { cb.checked = false; toast(e.message, 'bad', 7000); }
    });
  }
  // นาฬิกาของเซิร์ฟเวอร์อาจเร็วกว่าเครื่อง → นับว่าอ่านถึงรายการล่าสุดที่เห็นด้วย
  const now = new Date().toISOString();
  markSeen(list[0]?.at > now ? list[0].at : now);
  updateBadges();
}
/** แจ้งเตือนแยกกลุ่ม วันนี้ / เมื่อวาน / 7 วันที่ผ่านมา / ก่อนหน้านั้น (ตามเวลาไทย) */
function ntGroups(list, seen, when) {
  const day = (iso) => new Date(Date.parse(iso) + 7 * 3600e3).toISOString().slice(0, 10);
  const today = day(new Date().toISOString());
  const yest = day(new Date(Date.now() - 864e5).toISOString());
  const week = day(new Date(Date.now() - 7 * 864e5).toISOString());
  const label = (iso) => { const d = day(iso); return d >= today ? 'วันนี้' : d === yest ? 'เมื่อวาน' : d > week ? '7 วันที่ผ่านมา' : 'ก่อนหน้านั้น'; };
  const groups = [];
  for (const x of list) { const l = label(x.at); if (!groups.length || groups[groups.length - 1][0] !== l) groups.push([l, []]); groups[groups.length - 1][1].push(x); }
  return groups.map(([l, xs]) => `<h3 class="nt-h">${l}</h3><ul class="nt-list">${xs.map((x) => `<li class="${x.at > seen ? 'is-new' : ''}${x.tone ? ` t-${x.tone}` : ''}"><a href="${esc(x.href)}">${icon(x.ic)}<span><b>${esc(x.title)}</b><small>${esc(x.sub)}</small><time>${esc(when(x.at))}${x.who ? ` · ${esc(x.who)}` : ''}</time></span>${x.at > seen ? '<i class="nt-dot" aria-label="ใหม่"></i>' : ''}</a></li>`).join('')}</ul>`).join('');
}
const fmtShort = (iso) => { try { return new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(iso)); } catch { return ''; } };

// 1.0.35 ชื่อแท็บของเบราว์เซอร์ตามหน้าที่เปิด (แยกแท็บ/ประวัติ/บุ๊กมาร์กได้ และโปรแกรมอ่านหน้าจอบอกชื่อหน้า)
const APP_TITLE = 'ติดตามโครงการ';
function setTitle() {
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const proj = view.querySelector('.proj-head');
  let t = '';
  if (proj) {
    const code = clean(proj.querySelector('.ph-code, .code')?.textContent);
    const name = clean(proj.querySelector('h1')?.textContent);
    const tab = clean(view.querySelector('.tabs a.is-on span')?.textContent);
    t = [code || name, tab].filter(Boolean).join(' · ');
  } else t = clean(view.querySelector('.page-head h1, h1')?.textContent);
  const base = t ? `${t.slice(0, 80)} — ${APP_TITLE}` : `${APP_TITLE} — เอกสารและความคืบหน้างานก่อสร้าง`;
  document.title = titleCount > 0 ? `(${titleCount > 99 ? '99+' : titleCount}) ${base}` : base;
}

// ---------- เส้นทาง ----------
// 1.0.35 หน้าที่ไม่ใช่หน้าแรกโหลดเมื่อเปิดครั้งแรก (หน้าแรกโหลดไฟล์น้อยลงราวครึ่งหนึ่ง) แล้วทยอยโหลดล่วงหน้าตอนว่าง
let routeSeq = 0;
const LAZY = {
  project: () => import('./views/project.js'), summary: () => import('./views/summary.js'), settings: () => import('./views/settings.js'),
  inbox: () => import('./views/inbox.js'), help: () => import('./views/help.js'), security: () => import('./views/security.js'),
  chat: () => import('./views/chat.js'), meetings: () => import('./views/meetings.js'), activity: () => import('./views/activity.js'),
  library: () => import('./views/library.js'), access: () => import('./views/access.js'),
  calendar: () => import('./views/calendar.js'),
};
const lazyMods = {};
function lazyView(key, name) {
  return (...args) => {
    if (lazyMods[key]) return lazyMods[key][name](...args);
    const seq = routeSeq;
    return LAZY[key]().then((m) => { lazyMods[key] = m; if (seq === routeSeq) return m[name](...args); return undefined; });
  };
}
const renderProject = lazyView('project', 'renderProject');
const renderSummary = lazyView('summary', 'renderSummary');
const renderSettings = lazyView('settings', 'renderSettings');
const renderInbox = lazyView('inbox', 'renderInbox');
const renderHelp = lazyView('help', 'renderHelp');
const renderSecurity = lazyView('security', 'renderSecurity');
const renderChat = lazyView('chat', 'renderChat');
const renderMeetings = lazyView('meetings', 'renderMeetings');
const renderActivity = lazyView('activity', 'renderActivity');
const renderLibrary = lazyView('library', 'renderLibrary');
const renderAccess = lazyView('access', 'renderAccess');
const renderCalendar = lazyView('calendar', 'renderCalendar');
/** โหลดหน้าที่เหลือล่วงหน้าตอนเครื่องว่าง (ทีละไฟล์ ไม่แย่งหน้าที่กำลังใช้) — เปลี่ยนหน้าครั้งแรกจึงไม่ต้องรอ */
function prefetchViews() {
  const keys = ['project', 'inbox', 'settings', 'help', 'chat', 'meetings', 'calendar', 'library', 'summary', 'activity', 'security', 'access'];
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  const next = () => {
    const k = keys.shift();
    if (!k) return;
    if (lazyMods[k] || navigator.connection?.saveData) { next(); return; }
    LAZY[k]().then((m) => { lazyMods[k] = m; }).catch(() => {}).finally(() => idle(next, { timeout: 4000 }));
  };
  setTimeout(() => idle(next, { timeout: 4000 }), 2500);
}

const routes = [
  [/^#\/?$/, () => renderDashboard(view), 'home'],
  [/^#\/inbox\/?$/, () => renderInbox(view), 'inbox'],
  [/^#\/projects\/?(\?.*)?$/, () => renderProjects(view), 'projects'], // 1.0.37 ตัวกรองในลิงก์ ?type=…
  [/^#\/p\/([^/?]+)(?:\/([^/?]+))?(?:\/([^?]+))?/, (m) => renderProject(view, m[1], m[2], m[3]), 'projects'],
  [/^#\/summary\/?$/, () => renderSummary(view), 'summary'],
  [/^#\/settings\/?$/, () => renderSettings(view), 'settings'],
  [/^#\/security\/?$/, () => renderSecurity(view), 'settings'], // 1.0.33 ตรวจความปลอดภัย (ผู้ดูแลระบบ)
  [/^#\/help\/?$/, () => renderHelp(view), 'help'],
  [/^#\/chat(?:\/([^?]+))?\/?$/, (m) => renderChat(view, m[1] || ''), 'chat'],
  [/^#\/meetings(?:\/([^/?]+))?\/?$/, (m) => renderMeetings(view, m[1] || ''), 'chat'],
  [/^#\/activity(?:\/([^/?]+))?\/?$/, (m) => renderActivity(view, m && m[1] ? decodeURIComponent(m[1]) : ''), 'chat'],
  [/^#\/library\/?$/, () => renderLibrary(view), 'library'],
  [/^#\/calendar\/?$/, () => renderCalendar(view), 'calendar'], // 1.0.36 ปฏิทินงาน
  // 1.0.15 พิจารณาคำขอสิทธิ์จากลิงก์ในอีเมล (ไม่ต้องเข้าสู่ระบบ — ใช้รหัสในลิงก์)
  [/^#\/access\/([A-Za-z0-9_-]{1,64})(?:\/([a-f0-9]{40}))?\/?$/, (m) => renderAccess(view, m[1], m[2] || ''), 'settings'],
];

const baseOf = (h) => (h || '#/').split('/').slice(0, 3).join('/');
let current = location.hash || '#/';

// 1.0.11: ข้อมูลในแท็บที่เปิดค้างไว้นานอาจเก่า (เช่น ผู้รับจ้างเพิ่งส่งเรื่อง)
// · เปิดหน้าโครงการ/เรื่องที่ยังไม่มีในเครื่อง → ดึงข้อมูลล่าสุดก่อนแสดง (ครั้งเดียวต่อหน้า)
// · เปิดหน้าหลัก/งานของฉัน/รายการโครงการ เมื่อดึงข้อมูลครั้งล่าสุดเกิน 1 นาที → แสดงข้อมูลเดิมก่อน แล้วอัปเดตเบื้องหลัง
const freshTried = new Set();
let freshening = null;
function needsFresh(h) {
  if (!store.cloud || store.needLogin || guard.dirty || isDeviceOffline()) return '';
  const m = h.match(/^#\/p\/([^/?]+)(?:\/subs\/([^/?]+))?/);
  if (m) {
    const pid = decodeURIComponent(m[1]);
    const missing = !store.project(pid) || (m[2] && m[2] !== 'new' && m[2] !== 'required' && !store.data.subs.some((x) => x.id === decodeURIComponent(m[2])));
    const age = store.lastSync ? Date.now() - new Date(store.lastSync).getTime() : Infinity;
    if (missing) return !freshTried.has(h) ? 'wait' : '';
    // หน้าเรื่องขออนุมัติ: สถานะอาจเปลี่ยนแล้ว (ผ่าน/ตีกลับโดยคนอื่น) → อัปเดตเบื้องหลัง
    return m[2] && !/^(new|required)$/.test(m[2]) && age > 10000 ? 'background' : '';
  }
  const age = store.lastSync ? Date.now() - new Date(store.lastSync).getTime() : Infinity;
  // งานของฉัน = หน้าที่ต้องสดที่สุด (1.0.41: กลับมาที่หน้านี้เกิน 5 วินาทีดึงใหม่ แบบกล่องจดหมาย — เดิม 15 วินาที เรื่องที่เพิ่งส่งมาไม่ขึ้น) · ห้องสนทนา 15 วินาที · หน้าหลัก 1 นาที
  return (h === '#/inbox' && age > 5000) || (h === '#/chat' && age > 15000) || ((h === '#/' || h === '') && age > 60000) ? 'background' : '';
}
/** 1.0.41 งานของฉัน/หน้าหลักที่เปิดค้างไว้ อัปเดตเอง (แบบกล่องจดหมาย Gmail/Outlook) — ทุก 45 วินาที ขณะเห็นหน้าจอและยังใช้งานอยู่ใน 15 นาที
 * มีข้อมูลใหม่ระหว่างกำลังกด/เลื่อน → ขึ้นปุ่ม "มีงานใหม่ — แสดง" แทนวาดใหม่ทันที (ไม่ให้รายการกระโดดใต้นิ้ว) */
let lastInput = Date.now();
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((t) => document.addEventListener(t, () => { lastInput = Date.now(); }, { passive: true, capture: true }));
const LIVE = (h) => h === '#/inbox' || h === '#/' || h === '';
function livePoll(minAge) {
  const h = location.hash || '#/';
  if (!LIVE(h) || document.hidden || !store.cloud || store.needLogin || guard.dirty || isDeviceOffline() || freshening) return;
  if (Date.now() - lastInput > 15 * 60000) return; // ไม่ได้ใช้งานนาน → ไม่ดึง (ประหยัดโควตา Google)
  const age = store.lastSync ? Date.now() - new Date(store.lastSync).getTime() : Infinity;
  if (age < minAge) return;
  const before = dataSig();
  freshening = store.refresh().then(() => { updateConn(); return true; }, () => false).finally(() => { freshening = null; });
  freshening.then((ok) => {
    window.dispatchEvent(new Event('pt:poll'));
    if (!ok || (location.hash || '#/') !== h || dataSig() === before) return;
    const busy = Date.now() - lastInput < 4000 || document.querySelector('.modal-wrap, .srch-wrap') || hasUnsaved();
    if (!busy) { route(); return; }
    if (view.querySelector('.live-new')) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn btn-sm ib-new live-new'; b.setAttribute('aria-live', 'polite');
    b.innerHTML = `${icon('refresh')}มีข้อมูลใหม่ — แสดง`;
    b.addEventListener('click', () => { b.remove(); route(); });
    view.prepend(b);
  });
}
setInterval(() => livePoll(40000), 45000);
// 1.0.41 กดเมนูของหน้าที่เปิดอยู่ซ้ำ = เลื่อนขึ้นบนสุด + ดึงข้อมูลล่าสุด (แบบแท็บของแอปมือถือ X/Instagram/LINE)
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-nav]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  const h = location.hash || '#/';
  if (a.getAttribute('href') !== h) return;
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  if (!store.cloud || store.needLogin || guard.dirty || isDeviceOffline() || hasUnsaved()) { route(); return; }
  view.setAttribute('aria-busy', 'true');
  freshen(h, true).finally(() => { view.removeAttribute('aria-busy'); window.dispatchEvent(new Event('pt:poll')); });
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => livePoll(10000), 400); });
/** ลายนิ้วมือข้อมูลอย่างย่อ — อัปเดตเบื้องหลังแล้วไม่มีอะไรเปลี่ยน ไม่ต้องวาดหน้าใหม่ (ไม่กระพริบ) */
const dataSig = () => {
  const d = store.data;
  // 1.0.42 + รายงานประจำวันที่ถูกแก้/คำขอทำงานที่พิจารณาแล้ว (เดิมนับแค่จำนวน — แก้รายงานแล้วงานของฉันไม่อัปเดต)
  return [d.projects.length, d.updates.length, d.daily?.length || 0, d.files?.length || 0,
    (d.daily || []).map((x) => `${x.updatedAt || ''}${x.reqAck ? `:${x.reqAck.at}` : ''}`).join(','),
    d.subs.map((x) => `${x.id}:${x.status}:${x.step ?? ''}:${(x.history || x.log || []).length}`).join(','),
    d.projects.map((x) => `${x.id}:${x.updatedAt || ''}:${(x.members || []).length}`).join(',')].join('|');
};
function freshen(h, wait) {
  freshTried.add(h);
  const before = dataSig();
  if (!freshening) {
    freshening = store.refresh().then(() => { updateConn(); return true; }, (e) => {
      if (e.code === 'login') window.dispatchEvent(new Event('pt:relogin'));
      return false;
    }).finally(() => { freshening = null; });
  }
  return freshening.then((ok) => {
    // 1.0.23 ดึงข้อมูลไม่ได้ (เช่น ไม่มีสัญญาณ) ขณะหน้ารอโหลด → แสดงจากข้อมูลที่มีในเครื่อง (ไม่ค้างที่หน้ากำลังโหลด)
    if (!ok && wait && (location.hash || '#/') === h && view.querySelector(':scope > .loading')) { route(); return; }
    if (!ok || (location.hash || '#/') !== h || guard.dirty || document.querySelector('.modal-wrap')) return;
    // กำลังพิมพ์ความเห็น/ข้อความอยู่ → ไม่วาดหน้าใหม่ทับ
    if (!wait && [...view.querySelectorAll('textarea, input[type="text"], input:not([type])')].some((x) => x.value && x.value !== x.defaultValue)) return;
    if (wait || view.querySelector('.loading') || dataSig() !== before) route();
  });
}

function route() {
  runCleanups();
  const h = location.hash || '#/';
  const fresh = needsFresh(h);
  if (fresh === 'wait') {
    view.innerHTML = `<div class="loading"><span class="spin"></span>กำลังดึงข้อมูลล่าสุดจาก ${esc(store.backendLabel)}…</div>`;
    freshen(h, true);
    return;
  }
  if (fresh === 'background') setTimeout(() => freshen(h, false), 0);
  if (store.needLogin && store.mode === 'gas' && !h.startsWith('#/settings') && !h.startsWith('#/help') && !h.startsWith('#/access/')) {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.remove('is-on'));
    window.dispatchEvent(new Event('pt:login-cancel'));
    return;
  }
  for (const [re, fn, nav] of routes) {
    const m = h.match(re);
    if (!m) continue;
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('is-on', a.dataset.nav === nav));
    syncTabIndicator(); // ตัวชี้เมนูมือถือย้ายทันที (ไม่รอหน้าโหลดเสร็จ — กันตัวหนังสือขาวบนพื้นขาว)
    const seq = ++routeSeq;
    const done = () => { enterView(view); maybeOffer(); if (nav === 'projects') rememberVisit(h); setTitle(); };
    const failed = (e) => {
      console.error(e);
      view.removeAttribute('aria-busy');
      // โหลดไฟล์ของหน้าไม่ได้ (ออฟไลน์ครั้งแรก / เพิ่งอัปเดตเวอร์ชัน) — บอกวิธีแก้ ไม่ใช่ข้อความทางเทคนิค
      const msg = String(e?.message || '');
      // ไฟล์ของหน้าเป็นเวอร์ชันใหม่กว่าที่เปิดค้างไว้ (เพิ่งอัปเดตระหว่างใช้งาน) → ต้องโหลดหน้าเว็บใหม่
      const skew = /does not provide an export|doesn't provide an export|export named|import not found/i.test(msg);
      const load = skew || /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(msg);
      if (skew) window.__ptCheckVersion?.();
      view.innerHTML = skew
        ? `<section class="panel"><div class="empty">${emptyArt('alert')}<h3>ระบบเพิ่งอัปเดตเป็นเวอร์ชันใหม่</h3><p>หน้านี้ต้องใช้ไฟล์ชุดใหม่ — กด "โหลดหน้าเว็บใหม่" (ข้อมูลที่บันทึกแล้วไม่หาย)</p><p class="empty-acts"><button type="button" class="btn btn-primary" data-act="reload-app">โหลดหน้าเว็บใหม่</button></p></div></section>`
        : load
          ? `<section class="panel"><div class="empty">${emptyArt('alert')}<h3>เปิดหน้านี้ไม่ได้</h3><p>โหลดไฟล์ของหน้านี้ไม่สำเร็จ — ตรวจการเชื่อมต่ออินเทอร์เน็ต แล้วกด "ลองใหม่" (ถ้าเพิ่งมีการอัปเดต ให้โหลดหน้าเว็บใหม่)</p><p class="empty-acts"><button type="button" class="btn btn-primary" data-act="retry-view">ลองใหม่</button><button type="button" class="btn" data-act="reload-app">โหลดหน้าเว็บใหม่</button></p></div></section>`
          : `<section class="panel"><div class="empty">${emptyArt('alert')}<h3>แสดงหน้านี้ไม่ได้</h3><p>${esc(msg)}</p><a class="btn" href="#/">กลับหน้าหลัก</a></div></section>`;
      view.querySelector('[data-act="retry-view"]')?.addEventListener('click', () => route());
      view.querySelector('[data-act="reload-app"]')?.addEventListener('click', () => location.reload());
    };
    try {
      const r = fn(m);
      if (r && typeof r.then === 'function') {
        // ระหว่างรอไฟล์ของหน้า: หน้าเดิมกดไม่ได้ (กันกดซ้ำ/กดผิดหน้า) · ยังไม่มาภายใน 150 มิลลิวินาที → แสดงสถานะกำลังเปิด (เน็ตเร็วจะไม่เห็นเลย)
        view.setAttribute('aria-busy', 'true');
        const t = setTimeout(() => { if (seq === routeSeq) view.innerHTML = '<div class="loading loading-view"><span class="spin"></span>กำลังเปิดหน้า…</div>'; }, 150);
        const end = () => { clearTimeout(t); if (seq === routeSeq) view.removeAttribute('aria-busy'); };
        r.then(() => { end(); if (seq === routeSeq) { done(); updateBadges(); } }, (e) => { end(); if (seq === routeSeq) failed(e); });
      } else { view.removeAttribute('aria-busy'); done(); }
    } catch (e) { failed(e); }
    updateBadges();
    return;
  }
  document.querySelectorAll('[data-nav]').forEach((x) => x.classList.remove('is-on'));
  syncTabIndicator();
  view.innerHTML = `<section class="panel"><div class="empty">${emptyArt('search')}<h3>ไม่พบหน้าที่ต้องการ</h3><p>ลิงก์อาจพิมพ์ไม่ครบ หรือหน้านี้ถูกย้ายไปแล้ว</p><a class="btn" href="#/">กลับหน้าหลัก</a></div></section>`;
}

// โหลดชุดภาพมาสคอตเสร็จ → วาดหน้าตั้งค่า/คู่มือใหม่ครั้งเดียว (มีชื่อมาสคอต) เว้นแต่กำลังแก้ข้อมูลค้างอยู่
window.addEventListener('pt:mascot-pack', () => { if (/^#\/(settings|help)/.test(location.hash) && !guard.dirty && !store.needLogin && view.firstElementChild && !view.querySelector('.loading')) route(); });
window.addEventListener('hashchange', () => {
  const next = location.hash || '#/';
  if (next.startsWith('#/connect')) { handleConnect(); return; }
  if (guard.dirty && next !== current) {
    // eslint-disable-next-line no-alert
    if (!window.confirm('มีข้อมูลที่ยังไม่ได้บันทึก ต้องการออกจากหน้านี้หรือไม่?')) {
      history.replaceState(null, '', current);
      return;
    }
    guard.dirty = false;
    window.dispatchEvent(new Event('pt:discard'));
  }
  const jump = baseOf(next) !== baseOf(current);
  current = next;
  route();
  if (jump) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
});
window.addEventListener('beforeunload', (e) => { if (guard.dirty) { e.preventDefault(); e.returnValue = ''; } });

// 1.0.11: ช่องวันที่ของเบราว์เซอร์ใช้ปี ค.ศ. — ถ้าพิมพ์ปี พ.ศ. (เช่น 2569) แปลงให้อัตโนมัติ ไม่ให้สัญญายาว 543 ปี
document.addEventListener('change', (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || t.type !== 'date' || !/^\d{4}-\d{2}-\d{2}$/.test(t.value)) return;
  const y = +t.value.slice(0, 4);
  if (y < 2400 || y > 2700) return;
  t.value = `${y - 543}${t.value.slice(4)}`;
  t.dispatchEvent(new Event('input', { bubbles: true })); // ให้ช่องที่คำนวณต่อ (เช่น วันสิ้นสุดสัญญา) ใช้ค่าที่แปลงแล้ว
  toast(`ช่องวันที่ใช้ปี ค.ศ. — แปลงปี พ.ศ. ${y} เป็น ค.ศ. ${y - 543} ให้แล้ว`, 'info', 5000);
}, true);

// ---------- ลิงก์เชิญ ----------
// Google:     #/connect?u=<URL เว็บแอป>&k=<รหัส>
// SharePoint: #/connect?sp=1&t=<tenant>&c=<client id>&s=<site url>&f=<โฟลเดอร์>&m=<all|selected>
// OneDrive:   #/connect?od=1&t=<tenant>&c=<client id>&d=<drive id>&i=<item id>&n=<ชื่อโฟลเดอร์>&f=<ลิงก์โฟลเดอร์>
// 1.0.11: to=<หน้า> — เปิดหน้านั้นหลังเชื่อมต่อ (ลิงก์ในอีเมลแจ้งเตือน) · รับเฉพาะหน้าในระบบ
const CONNECT_TO = /^\/(?:p\/[A-Za-z0-9_-]{1,64}(?:\/(?:overview|boq|updates|daily|subs|docs|chat|members|settings)(?:\/[A-Za-z0-9_-]{1,64})?)?|meetings\/[A-Za-z0-9_-]{1,64}|access\/[A-Za-z0-9_-]{1,64}\/[a-f0-9]{40}|inbox|summary|projects)$/;
async function handleConnect() {
  const q = new URLSearchParams((location.hash.split('?')[1] || ''));
  const isOd = q.get('od') === '1';
  const isSp = q.get('sp') === '1' || isOd;
  const url = q.get('u'), key = q.get('k') || '';
  const to = CONNECT_TO.test(q.get('to') || '') ? `#${q.get('to')}` : '#/';
  window.dispatchEvent(new Event('pt:intro-close')); // หน้าแนะนำระบบเปิดอยู่ → ปิดก่อน ไม่ให้บังหน้าต่างเชื่อมต่อ
  history.replaceState(null, '', `${location.pathname}#/`);
  current = '#/';
  if (!isSp && !url) { route(); return; }
  // เชื่อมต่อระบบเดียวกันอยู่แล้ว (เช่น กดลิงก์ในอีเมลฉบับถัดไป) → ไปหน้านั้นเลย ไม่ถามซ้ำ
  const same = isOd ? conf.mode === 'onedrive' && !!conf.od.itemId && conf.od.itemId === q.get('i')
    : isSp ? conf.mode === 'sharepoint' && !!conf.sp.site && conf.sp.site === q.get('s')
      : conf.mode === 'gas' && conf.url === url;
  if (same) {
    if (!isSp && key && key !== conf.key) {
      try { await testConnection(url, key); conf.key = key; saveConf(); } catch { /* รหัสในลิงก์ใช้ไม่ได้ — ใช้รหัสเดิม */ }
    }
    history.replaceState(null, '', `${location.pathname}${to}`);
    current = to;
    if (to.startsWith('#/access/')) { await initQuiet(); updateConn(); route(); return; }
    try { await initWithLogin(); } catch (e) { if (e.code !== 'login') toast(e.message, 'bad', 8000); }
    updateConn();
    route();
    return;
  }
  // ตรวจลิงก์เชิญก่อน: ปลายทางต้องเป็น Google Apps Script / SharePoint / Microsoft จริงเท่านั้น
  const problem = isOd
    ? msIdProblem(q.get('t') || 'organizations', 'รหัสองค์กร (tenant) ') || msIdProblem(q.get('c'), 'Client ID ') || (/^[A-Za-z0-9!_.-]{2,200}$/.test(q.get('d') || '') && /^[A-Za-z0-9!_.-]{2,200}$/.test(q.get('i') || '') ? '' : 'รหัสโฟลเดอร์ OneDrive ไม่ถูกต้อง')
    : isSp
      ? spSiteProblem(q.get('s')) || msIdProblem(q.get('t'), 'รหัสองค์กร (tenant) ') || msIdProblem(q.get('c'), 'Client ID ')
      : gasUrlProblem(url);
  if (problem) {
    const bad = openModal({
      title: 'ลิงก์เชิญไม่ถูกต้อง',
      body: `<p class="notice notice-warn">${icon('alert')}<span><b>ไม่เชื่อมต่อ</b> — ${esc(problem)}</span></p>
        <p>ลิงก์อาจพิมพ์ผิด ถูกตัดทอน หรือถูกแก้ไขให้ชี้ไปยังเซิร์ฟเวอร์อื่น ขอลิงก์ใหม่จากผู้ดูแลระบบของทีมโดยตรง และอย่ากรอกรหัสเข้าสู่ระบบในหน้าที่ไม่แน่ใจ</p>`,
      footer: '<button class="btn btn-primary" data-close>ตกลง</button>',
    });
    bad.el.querySelector('[data-close]')?.addEventListener('click', () => route());
    route();
    return;
  }
  const dest = isOd ? 'OneDrive (Microsoft 365)' : isSp ? (() => { try { return new URL(q.get('s')).host; } catch { return ''; } })() : (() => { try { return new URL(url).host; } catch { return ''; } })();
  const where = isOd ? `OneDrive (โฟลเดอร์ ${q.get('n') || 'ที่แชร์ให้คุณ'})` : isSp ? 'SharePoint (Microsoft 365)' : 'Google Drive';
  const m = openModal({
    title: 'เชื่อมต่อฐานข้อมูลของทีม',
    dismissable: false,
    body: `<p>ลิงก์นี้จะเชื่อมต่อแอปบนเครื่องนี้กับข้อมูลโครงการของทีมใน ${esc(where)}</p>
      ${dest ? `<p class="hint">${icon('shield')}ปลายทาง: <b>${esc(dest)}</b> — ตรวจว่าได้รับลิงก์จากผู้ดูแลระบบของทีมจริง</p>` : ''}
      ${isOd ? '<p class="hint">กด "เชื่อมต่อ" แล้วลงชื่อเข้าใช้ด้วยบัญชี Microsoft ที่ได้รับแชร์โฟลเดอร์ — ใช้อีเมลเดียวกับที่เจ้าของโครงการแต่งตั้งไว้</p>'
        : isSp ? '<p class="hint">กด "เชื่อมต่อ" แล้วลงชื่อเข้าใช้ด้วยบัญชีองค์กรในหน้าต่างของ Microsoft — คุณต้องเป็นสมาชิกของไซต์ SharePoint นั้น</p>' : ''}
      <label class="field"><span>ชื่อของคุณ (แสดงในบันทึกที่คุณสร้าง)</span><input id="cn-name" value="${esc(conf.user)}" placeholder="เช่น นายช่างสมชาย" autofocus></label>`,
    footer: '<button class="btn" data-close>ไม่เชื่อมต่อ</button><button class="btn btn-primary" data-go>เชื่อมต่อ</button>',
  });
  const go = m.el.querySelector('[data-go]');
  go.addEventListener('click', async () => {
    const name = m.el.querySelector('#cn-name').value.trim() || conf.user;
    setBusy(go, true, 'กำลังเชื่อมต่อ…');
    try {
      if (isOd) {
        const prev = { mode: conf.mode, od: { ...conf.od } };
        Object.assign(conf.od, {
          tenant: q.get('t') || 'organizations', clientId: q.get('c') || '', driveId: q.get('d') || '', itemId: q.get('i') || '',
          folder: q.get('f') || 'ProjectTracker',
        });
        const odb = backendFor('onedrive');
        try {
          odb.account();
          const login = msAuth.signedIn() && msAuth.hasScopes(odScopes()) ? null : msAuth.loginPopup(odScopes(), { prompt: 'select_account' });
          if (login) await login;
          const info = await odb.probe();
          if (!info.ready) throw new Error('โฟลเดอร์นี้ยังไม่ได้ตั้งค่า — ให้ผู้ดูแลเชื่อมต่อและกด "สร้างโฟลเดอร์ข้อมูล" ก่อน');
        } catch (e) { Object.assign(conf, prev); throw e; }
        Object.assign(conf, { mode: 'onedrive', user: name, onboarded: true });
      } else if (isSp) {
        const prev = { mode: conf.mode, sp: { ...conf.sp } };
        Object.assign(conf.sp, {
          tenant: q.get('t') || '', clientId: q.get('c') || '', site: q.get('s') || '',
          folder: q.get('f') || 'ProjectTracker', scopeMode: q.get('m') === 'selected' ? 'selected' : 'all',
        });
        const sp = backendFor('sharepoint');
        try {
          sp.account(); // ตั้งค่าตัวลงชื่อเข้าใช้ตาม tenant/client id ใหม่
          // เปิด pop-up ทันทีในจังหวะคลิก (ถ้ามี await ก่อนหน้า เบราว์เซอร์จะบล็อก)
          const login = msAuth.signedIn() ? null : msAuth.loginPopup(spScopes(), { prompt: 'select_account' });
          if (login) await login;
          const info = await sp.probe();
          if (info.missing.length) throw new Error('ไซต์นี้ยังไม่ได้ตั้งค่ารายการข้อมูล — ให้ผู้ดูแลเปิดหน้าตั้งค่าแล้วกด "สร้างรายการข้อมูลในไซต์" ก่อน');
        } catch (e) { Object.assign(conf, prev); throw e; }
        Object.assign(conf, { mode: 'sharepoint', user: name, onboarded: true });
      } else {
        await testConnection(url, key);
        if (conf.url !== url) conf.token = '';
        Object.assign(conf, { mode: 'gas', url, key, user: name, onboarded: true });
      }
      saveConf();
      m.close();
      if (to.startsWith('#/access/')) {
        history.replaceState(null, '', `${location.pathname}${to}`); current = to;
        await initQuiet(); updateConn(); route(); return;
      }
      await initWithLogin();
      updateConn();
      if (conf.mode !== 'gas') toast('เชื่อมต่อข้อมูลของทีมแล้ว'); // Google: ข้อความต้อนรับหลังยืนยัน OTP บอกอยู่แล้ว
      if (to !== '#/') { history.replaceState(null, '', `${location.pathname}${to}`); current = to; }
      route();
    } catch (e) {
      toast(e.message, 'bad', 8000);
      setBusy(go, false);
    }
  });
  m.el.querySelector('[data-close]')?.addEventListener('click', () => route());
}

/** 1.0.15 โหลดข้อมูลโดยไม่บังคับเข้าสู่ระบบ (หน้าพิจารณาคำขอสิทธิ์จากลิงก์ในอีเมล) */
async function initQuiet() {
  try { await store.init(); store.needLogin = false; } catch (e) {
    if (e.code === 'login') { store.forget(); store.needLogin = true; } else toast(e.message, 'bad', 8000);
  }
}
/** โหลดข้อมูล — ถ้าเซิร์ฟเวอร์ต้องการให้เข้าสู่ระบบ (Google 1.0.1) จะเปิดหน้าต่างเข้าสู่ระบบก่อน */
async function initWithLogin({ fast = false } = {}) {
  try {
    await store.init({ fast });
  } catch (e) {
    if (e.code !== 'login') throw e;
    store.forget();
    store.needLogin = true;
    updateConn();
    view.innerHTML = `<div class="loading">${icon('lock')}กรุณาเข้าสู่ระบบ</div>`;
    await openLogin();
    view.innerHTML = `<div class="loading"><span class="spin"></span>กำลังโหลดข้อมูล…</div>`;
    await store.init();
  }
  store.needLogin = false;
}
window.addEventListener('pt:login-cancel', () => {
  // 1.0.35 ปิดหน้าต่างเข้าสู่ระบบระหว่างกรอกงานค้าง → คงหน้าเดิมไว้ (ยังบันทึกไม่ได้จนกว่าจะเข้าสู่ระบบ)
  if (relogging) { relogging = null; toast('ยังไม่ได้เข้าสู่ระบบ — ข้อมูลที่กรอกยังอยู่ในหน้านี้ แต่บันทึกได้หลังเข้าสู่ระบบ', 'info', 7000); return; }
  view.innerHTML = `<section class="panel"><div class="empty">${emptyArt('lock')}<h3>ยังไม่ได้เข้าสู่ระบบ</h3>
    <p>ข้อมูลโครงการของทีมเก็บใน Google Drive ต้องยืนยันอีเมลก่อนจึงจะเห็นโครงการที่คุณเป็นสมาชิก</p>
    <div class="empty-actions"><button class="btn btn-primary" data-act="login">${icon('mail')}เข้าสู่ระบบด้วยอีเมล</button><a class="btn" href="#/settings">ตั้งค่าการเชื่อมต่อ</a></div></div></section>`;
  view.querySelector('[data-act="login"]').addEventListener('click', () => window.dispatchEvent(new Event('pt:relogin')));
});
/** มีข้อความที่ผู้ใช้กรอกค้างในหน้าไหม (ยังไม่ได้บันทึก) */
const hasUnsaved = () => guard.dirty || [...view.querySelectorAll('textarea, input[type="text"], input[type="number"], input:not([type])')].some((x) => x.value && x.value !== x.defaultValue);
window.addEventListener('pt:relogin', async () => {
  if (hasUnsaved()) { reloginInPlace(); return; } // 1.0.35 กำลังกรอกอยู่ → ไม่ล้างหน้า
  try { await initWithLogin(); updateConn(); route(); } catch (e) { toast(e.message, 'bad', 8000); }
});
// 1.0.35 เซสชันหมดอายุระหว่างทำงาน: เข้าสู่ระบบอีกครั้งในหน้าเดิม — ข้อความ/รูปที่กรอกค้างไว้ยังอยู่ กดบันทึกซ้ำได้เลย
let relogging = null;
function reloginInPlace() {
  if (relogging) return relogging;
  const before = String(store.me?.email || conf.email || '').trim().toLowerCase();
  store.needLogin = true;
  updateConn();
  relogging = openLogin({ reason: 'เซสชันหมดอายุ — เข้าสู่ระบบอีกครั้ง ข้อมูลที่กรอกค้างไว้ในหน้านี้ยังอยู่' })
    .then(async (r) => {
      const now = String(r?.me?.email || conf.email || '').trim().toLowerCase();
      if (before && now !== before) {
        // เป็นผู้ใช้อื่น → ไม่ใช้ข้อมูลของคนก่อน
        store.forget(); await store.init(); store.needLogin = false; updateConn(); route(); return;
      }
      store.needLogin = false;
      updateConn();
      toast('เข้าสู่ระบบอีกครั้งแล้ว — ข้อมูลที่กรอกยังอยู่ กดบันทึก/ส่งอีกครั้งได้เลย', 'ok', 6000);
      store.refresh().then(() => updateConn()).catch(() => { /* ดึงรอบหน้า */ });
    })
    .catch((e) => toast(e.message, 'bad', 8000))
    .finally(() => { relogging = null; });
  return relogging;
}
window.addEventListener('pt:session-expired', () => { if (store.mode === 'gas') reloginInPlace(); });
// 1.0.37 คำสั่ง "ดึงข้อมูลล่าสุด" จากหน้าต่างค้นหา → วาดหน้าใหม่ (ถ้าไม่ได้กรอกค้าง)
window.addEventListener('pt:refreshed', () => { updateConn(); if (!hasUnsaved()) route(); });
// 1.0.37 กดการแจ้งเตือนบนเครื่อง (ผ่าน service worker) → ไปหน้าที่เกี่ยวข้อง
navigator.serviceWorker?.addEventListener?.('message', (e) => { const h = e.data?.type === 'pt-open' ? String(e.data.href || '') : ''; if (/^#\/[\w/%.\-?=&]*$/.test(h)) location.hash = h; });
// 1.0.38 ดึงลงเพื่อรีเฟรช (จอสัมผัส)
if (matchMedia('(pointer: coarse)').matches) import('./pull.js').then((m) => m.initPull()).catch(() => {});
// 1.0.37 พูดแทนพิมพ์ — โหลดเฉพาะเบราว์เซอร์ที่รองรับ
if (globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition) import('./dictate.js').then((m) => m.init()).catch(() => {});

// 1.0.34 เครื่องที่ใช้ร่วมกับผู้อื่น: ไม่ได้ใช้งาน 30 นาที → ออกจากระบบเอง (ข้อมูลที่ดึงมาและข้อความค้างถูกล้าง)
let lastActive = Date.now();
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true }));
async function idleCheck() {
  if (!conf.shared || !conf.token || store.mode !== 'gas') { lastActive = Math.max(lastActive, Date.now() - 1000); return; }
  if (Date.now() - lastActive < SHARED_IDLE_MIN * 60000) return;
  lastActive = Date.now();
  guard.dirty = false;
  try { await store.backend.logout(); } catch { /* ออฟไลน์ — รหัสในแท็บถูกลบแล้ว */ }
  conf.token = ''; saveConf();
  store.forget();
  document.querySelectorAll('.modal-wrap, .srch-wrap').forEach((x) => x.remove());
  document.body.classList.remove('has-modal');
  runCleanups();
  view.innerHTML = `<div class="loading">${icon('lock')}ออกจากระบบแล้ว</div>`; // ล้างหน้าที่เปิดค้าง (คนถัดไปไม่เห็นงานที่กรอกค้าง)
  toast(`ออกจากระบบอัตโนมัติ เพราะไม่ได้ใช้งาน ${SHARED_IDLE_MIN} นาที (เครื่องที่ใช้ร่วมกัน)`, 'info', 10000);
  window.dispatchEvent(new Event('pt:relogin'));
}
setInterval(idleCheck, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });
window.__ptIdleCheck = idleCheck; // สำหรับทดสอบ

// ---------- ต้อนรับผู้ใช้ใหม่ ----------
function welcome() {
  showIntro({
    onPick: (pick, { name, email }) => {
      conf.user = name || conf.user;
      if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) conf.email = email;
      conf.onboarded = true;
      saveConf();
      updateConn();
      if (pick === 'demo') { loadDemoData(); location.hash = '#/'; replayNext(); route(); }
      else if (pick === 'cloud') location.hash = '#/settings';
      else { replayNext(); route(); }
    },
  });
}
window.addEventListener('pt:intro', () => showIntro({ tour: true }));
// 1.0.29 ตั้งรูป/ข้อมูลบัญชีแล้ว → หน้าที่เปิดอยู่ (แผนผังทีมงาน สรุปผู้บริหาร ฯลฯ) วาดใหม่ทันทีเมื่อไม่มีหน้าต่างค้าง/งานที่ยังไม่บันทึก
window.addEventListener('pt:profile', () => setTimeout(() => { if (!guard.dirty && !document.querySelector('.modal-wrap, .present')) route(); }, 260));

// ---------- ซิงก์อัตโนมัติเมื่อกลับมาที่แท็บ ----------
let syncing = false;
async function autoSync() {
  if (!store.cloud || syncing || guard.dirty || document.querySelector('.modal-wrap, .present')) return;
  if (store.lastSync && Date.now() - store.lastSync < 30000) return; // 1.0.11: กลับมาที่แท็บหลัง 30 วินาที → ดึงข้อมูลล่าสุด
  syncing = true;
  try { await store.refresh(); updateConn(); if (!guard.dirty) route(); sendPending(); } catch (e) {
    if (e.code === 'login') { syncing = false; window.dispatchEvent(new Event('pt:relogin')); return; }
    store.online = false; updateConn();
  }
  syncing = false;
}

// ---------- 1.0.23 ออฟไลน์: แถบสถานะ · ส่งรายงานที่รอส่งเมื่อกลับมาออนไลน์ ----------
// 1.0.45 รอส่งมีทั้งรายงานประจำวันและคำขอให้ตรวจงาน → "รายการ" · มีแต่รายงาน → "รายงาน" (ข้อความเดิม)
let obLastUnit = 'รายงาน';
function obUnit(last = false) {
  if (last) return obLastUnit;
  const list = outboxPending();
  obLastUnit = list.length && list.every((x) => (x.type || 'daily') === 'daily') ? 'รายงาน' : list.length ? 'รายการ' : obLastUnit;
  return obLastUnit;
}
function updateNetbar() {
  const n = pendingCount();
  const off = isDeviceOffline() || (store.cloud && !store.online && !store.needLogin);
  let bar = document.getElementById('netbar');
  if (!off && !n) { bar?.remove(); document.body.classList.remove('has-netbar'); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'netbar'; bar.className = 'netbar'; bar.setAttribute('role', 'status'); document.body.prepend(bar); }
  document.body.classList.add('has-netbar');
  const at = store.lastSync || store.cachedAt;
  const when = at ? new Date(at).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  bar.classList.toggle('is-off', off);
  bar.innerHTML = off
    ? `${icon('cloud')}<span><b>ออฟไลน์</b> · ${store.cloud ? `ข้อมูล${when ? `เมื่อ ${esc(when)}` : 'ล่าสุดในเครื่อง'}<span class="nb-more"> · บันทึกรายงานประจำวันและขอให้ตรวจงานได้ ระบบจะส่งให้เมื่อมีสัญญาณ</span>` : 'โหมดทดลองใช้งานได้ตามปกติ'}${n ? ` · <b>รอส่ง ${n} ${obUnit()}</b>` : ''}</span>`
    : `${icon('clock')}<span>${outboxBusy() ? 'กำลังส่งรายงานที่รอส่ง…' : `<b>รอส่ง ${n} ${obUnit()}</b> (บันทึกตอนไม่มีสัญญาณ)`}</span>${outboxBusy() ? '' : '<button type="button" class="btn btn-sm" data-act="ob-send">ส่งตอนนี้</button>'}`;
  bar.querySelector('[data-act="ob-send"]')?.addEventListener('click', () => sendPending(true));
}
async function sendPending(manual = false) {
  if (!pendingCount() || isDeviceOffline() || !store.cloud || store.needLogin) { updateNetbar(); return; }
  const p = flushOutbox();
  updateNetbar();
  const r = await p;
  if (r.sent) toast(`ส่ง${obUnit() === 'รายงาน' ? 'รายงาน' : 'รายการ'}ที่บันทึกตอนไม่มีสัญญาณแล้ว ${r.sent} ${obUnit(true)}`, 'ok', 6000);
  if (r.failed) toast(`ส่งรายงานที่รอส่งไม่สำเร็จ ${r.failed} รายงาน — ดูเหตุผลที่หน้ารายงานประจำวันของโครงการ`, 'bad', 9000);
  else if (manual && r.offline) toast('ยังไม่มีสัญญาณ — ระบบจะส่งให้เองเมื่อกลับมาออนไลน์', 'info');
  updateNetbar();
  if ((r.sent || r.failed) && !guard.dirty && !document.querySelector('.modal-wrap')) route();
}
window.addEventListener('pt:outbox', updateNetbar);
window.addEventListener('pt:conn', updateNetbar);
window.addEventListener('offline', () => { store.online = false; updateConn(); updateNetbar(); });
window.addEventListener('online', async () => {
  updateNetbar();
  if (!store.cloud || store.needLogin) return;
  try { await store.refresh(); updateConn(); } catch (e) { if (e.code === 'login') { window.dispatchEvent(new Event('pt:relogin')); return; } }
  updateNetbar();
  await sendPending();
  if (!guard.dirty && !document.querySelector('.modal-wrap')) route();
});

// ปุ่ม "ติดตั้งบนเครื่องนี้" ในหน้าคู่มือ (Chrome/Edge/Android)
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__ptInstall = e; });
window.addEventListener('appinstalled', () => { window.__ptInstall = null; });

/** service worker: เปิดแอปได้ตอนไม่มีอินเทอร์เน็ต (เว็บจริงเป็น https · เครื่องทดสอบเปิดด้วย localStorage pt.sw = 1) */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  let on = location.protocol === 'https:';
  try { if (localStorage.getItem('pt.sw') === '1') on = true; if (localStorage.getItem('pt.sw') === '0') on = false; } catch { /* ใช้ค่าเริ่มต้น */ }
  if (!on) return;
  navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`).catch(() => { /* ใช้งานต่อได้แบบออนไลน์ */ });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoSync(); });

// 1.0.35 มีเวอร์ชันใหม่บนเว็บแล้ว (ผู้ดูแลเพิ่ง push) — แจ้งให้กดโหลดใหม่ แทนการรอ/กด Ctrl+Shift+R เอง
let newVer = '';
async function checkNewVersion() {
  if (newVer || document.hidden || !navigator.onLine) return;
  try {
    const r = await fetch(`assets/js/defaults.js?check=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const m = /APP_VERSION\s*=\s*'([\d.]+)'/.exec(await r.text());
    if (!m || m[1] === APP_VERSION) return;
    const cmp = (x, y) => { const a = x.split('.').map(Number), b = y.split('.').map(Number); for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
    if (cmp(m[1], APP_VERSION) <= 0) return;
    newVer = m[1];
    const bar = document.createElement('div');
    bar.className = 'update-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = `${icon('refresh')}<span>มีเวอร์ชันใหม่ ${esc(newVer)} — โหลดใหม่เพื่อใช้ความสามารถล่าสุด</span><button type="button" class="btn btn-sm btn-primary" data-act="reload-app">โหลดใหม่</button><button type="button" class="icon-btn" data-act="later" aria-label="ไว้ทีหลัง">${icon('x')}</button>`;
    document.body.appendChild(bar);
    bar.querySelector('[data-act="reload-app"]').addEventListener('click', async () => {
      if (guard.dirty && !window.confirm('มีข้อมูลที่ยังไม่ได้บันทึก ต้องการโหลดใหม่หรือไม่?')) return;
      guard.dirty = false;
      try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch { /* ignore */ }
      location.reload();
    });
    bar.querySelector('[data-act="later"]').addEventListener('click', () => bar.remove());
  } catch { /* ออฟไลน์ */ }
}
setInterval(checkNewVersion, 20 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(checkNewVersion, 3000); });
window.__ptCheckVersion = checkNewVersion; // สำหรับทดสอบ

// ---------- เริ่มต้น ----------
// 1.0.35 ข้อผิดพลาดที่ไม่คาดคิดในหน้าเว็บ: แจ้งผู้ใช้สั้น ๆ (ไม่เกินทุก 15 วินาที) และเก็บ 20 รายการล่าสุดไว้ในแท็บนี้ สำหรับ "คัดลอกข้อมูลสำหรับแจ้งปัญหา"
const ERR_KEY = 'pt.errlog';
let lastErrToast = 0;
function logError(msg, src) {
  const text = String(msg || '').slice(0, 300);
  if (!text || /ResizeObserver loop|AbortError|The user aborted|Load failed|NetworkError|Failed to fetch/i.test(text)) return;
  try {
    const list = JSON.parse(sessionStorage.getItem(ERR_KEY) || '[]');
    list.push({ at: new Date().toISOString(), msg: text, src: String(src || '').slice(0, 160), route: location.hash.split('?')[0].slice(0, 80) });
    sessionStorage.setItem(ERR_KEY, JSON.stringify(list.slice(-20)));
  } catch { /* ignore */ }
  if (Date.now() - lastErrToast < 15000) return;
  lastErrToast = Date.now();
  toast('เกิดข้อผิดพลาดในหน้าเว็บ — ลองกด Ctrl+Shift+R (Mac: Cmd+Shift+R) ถ้ายังเกิดซ้ำ: ตั้งค่า › "คัดลอกข้อมูลสำหรับแจ้งปัญหา" แล้วส่งให้ผู้ดูแลระบบ', 'bad', 9000);
}
window.addEventListener('error', (e) => {
  // เฉพาะสคริปต์ของระบบ (ไม่รวมส่วนขยายของเบราว์เซอร์ หรือรูป/ไฟล์ที่โหลดไม่ได้)
  if (!e.message || (e.filename && !e.filename.startsWith(location.origin))) return;
  logError(e.message, `${(e.filename || '').replace(location.origin, '')}:${e.lineno || ''}`);
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  if (r && (r.code === 'login' || r.code === 'offline' || r.name === 'AbortError')) return;
  logError(r?.message || r, r?.stack?.split('\n')[1]?.trim() || '');
});

/**
 * 1.0.32 กันการฝังหน้าระบบในเว็บอื่น (clickjacking) — GitHub Pages ตั้ง header กันไม่ได้ จึงตรวจในหน้าเว็บ
 * ฝังจากหน้าเว็บเดียวกัน (เช่น ตัวอย่างไฟล์) ใช้ได้ตามปกติ · ฝังจากเว็บอื่น → ไม่แสดงระบบ ให้กดเปิดในแท็บของตัวเอง
 */
function foreignFrame() {
  if (window.top === window.self) return false;
  try { return window.top.location.origin !== location.origin; } catch { return true; }
}

async function boot() {
  if (!foreignFrame()) bindSearchKeys(); // 1.0.34 ค้นหาทั้งระบบ Ctrl+K / ⌘K / "/"
  if (foreignFrame()) {
    document.body.innerHTML = `<main style="max-width:520px;margin:12vh auto;padding:24px;font:16px/1.6 system-ui,sans-serif;text-align:center">
      <h1 style="font-size:20px">เปิดระบบติดตามโครงการในหน้าต่างของตัวเอง</h1>
      <p>เพื่อความปลอดภัย ระบบไม่ทำงานเมื่อถูกฝังอยู่ในหน้าเว็บอื่น</p>
      <p><a href="${esc(location.href)}" target="_blank" rel="noopener" style="display:inline-block;padding:10px 18px;background:#1D4F91;color:#fff;text-decoration:none;border-radius:3px">เปิดในแท็บใหม่</a></p></main>`;
    return;
  }
  registerSW();
  const outboxReady = loadOutbox().catch(() => {}); // รายงานที่รอส่ง (IndexedDB) — โหลดก่อนแสดงหน้าแรก
  applyTheme();
  applyMotion();
  bindPointerFx();
  loadMascotPack();
  loadBrand();
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', applyMotion);
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
  renderShell();
  mountGuide();
  prefetchViews();
  if ((location.hash || '').startsWith('#/connect')) {
    try { await store.init(); } catch { /* ignore */ }
    updateConn();
    handleConnect();
    return;
  }
  // 1.0.36 โครงร่างหน้า (skeleton) ระหว่างดึงข้อมูลครั้งแรก — เห็นว่าหน้ากำลังมา ไม่ใช่จอว่าง
  if (store.cloud) view.innerHTML = `<div class="loading loading-skel" role="status"><span class="sr-only">กำลังโหลดข้อมูลจาก ${esc(store.backendLabel)}…</span>
    <div class="skel skel-h1"></div><div class="skel skel-sub"></div>
    <div class="skel-tiles"><div class="skel skel-tile"></div><div class="skel skel-tile"></div><div class="skel skel-tile"></div><div class="skel skel-tile"></div></div>
    <div class="skel-rows">${'<div class="skel skel-row"></div>'.repeat(4)}</div>
    <p class="skel-note"><span class="spin"></span>กำลังโหลดข้อมูลจาก ${esc(store.backendLabel)}…</p></div>`;
  if ((location.hash || '').startsWith('#/access/')) {
    await initQuiet(); updateConn(); current = location.hash; route(); return;
  }
  try {
    await initWithLogin({ fast: true });
  } catch (e) {
    if (e.code === 'setup_required' || e.code === 'auth_required') {
      toast(e.message, 'bad', 9000);
      if (!location.hash.startsWith('#/settings')) location.hash = '#/settings';
    } else if (e.code === 'login_required') {
      toast('ยังไม่ได้ลงชื่อเข้าใช้ Microsoft — แสดงข้อมูลที่บันทึกไว้ล่าสุด กด "ดึงข้อมูลล่าสุด" ที่หน้าตั้งค่าเพื่อลงชื่อเข้าใช้', 'info', 9000);
    } else if (isOfflineError(e)) {
      toast('ยังไม่มีสัญญาณอินเทอร์เน็ต และเครื่องนี้ยังไม่เคยโหลดข้อมูลของทีม — เชื่อมต่ออินเทอร์เน็ตแล้วเปิดใหม่', 'bad', 9000);
    } else {
      toast(`${e.message} — แสดงข้อมูลที่บันทึกไว้ล่าสุดแทน`, 'bad', 8000);
    }
  }
  updateConn();
  await outboxReady;
  updateNetbar();
  current = location.hash || '#/';
  route();
  // 1.0.36 เปิดจากข้อมูลในเครื่อง → ดึงข้อมูลล่าสุดเบื้องหลัง (มีอะไรเปลี่ยนจึงวาดหน้าใหม่ · ไม่ทับข้อความที่กำลังพิมพ์)
  if (store.fromCache) freshen(current, false);
  if (store.online) sendPending();
  if (!conf.onboarded && !store.cloud && !store.data.projects.length) welcome();
  autoJobs();
}

/** Microsoft 365: ส่งอีเมลตามรอบเมื่อผู้ดูแลระบบเปิดแอป (ถ้าผู้ดูแลเปิดตัวเลือกนี้) */
async function autoJobs() {
  try {
    if (!store.direct || !store.online || !store.settings.clientAutoSend || !store.settings.spMail) return;
    const due = store.pendingJobs();
    if (!due.length) return;
    const res = await store.runPendingJobs();
    const sent = Object.values(res).reduce((n, r) => n + (r.sent || 0), 0);
    toast(`ส่งอีเมลตามรอบแล้ว (${due.length} รายการ ถึง ${sent} คน)`, 'ok', 6000);
    window.dispatchEvent(new Event('pt:jobs'));
  } catch (e) { toast(`ส่งอีเมลตามรอบไม่สำเร็จ: ${e.message}`, 'bad', 8000); }
}

boot();
