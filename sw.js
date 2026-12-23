/* Service worker ของระบบติดตามโครงการ (1.0.23) — เปิดแอปได้ตอนไม่มีอินเทอร์เน็ต
 * - ไฟล์ของระบบ (หน้าเว็บ สคริปต์ สไตล์ รูป): ใช้จากเครือข่ายก่อน (ได้เวอร์ชันล่าสุดเสมอ แล้วเก็บไว้)
 *   ไม่มีสัญญาณหรือช้าเกิน 6 วินาที → ใช้ฉบับที่เก็บไว้ในเครื่อง
 * - ฟอนต์ Google และไลบรารี Excel: ใช้ฉบับที่เก็บไว้ก่อน แล้วอัปเดตเบื้องหลัง
 * - ไม่ยุ่งกับคำขอไปที่เก็บข้อมูล (Apps Script / Microsoft Graph / Google Drive) — ข้อมูลออฟไลน์และรายงานรอส่งจัดการในแอป
 * รายการไฟล์ด้านล่างสร้างโดย  node tools/sync-rules.mjs  (อย่าแก้เอง)
 */
'use strict';
// SW BEGIN
const VERSION = '1.0.33';
const FILES = [
  'assets/brand/brand.json',
  'assets/css/styles.css',
  'assets/favicon.svg',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/js/annex.js',
  'assets/js/annotate.js',
  'assets/js/app.js',
  'assets/js/backends/gas.js',
  'assets/js/backends/ms-auth.js',
  'assets/js/backends/onedrive.js',
  'assets/js/backends/sharepoint.js',
  'assets/js/boq-parse.js',
  'assets/js/brand.js',
  'assets/js/calc.js',
  'assets/js/charts.js',
  'assets/js/config.js',
  'assets/js/daily-pdf.js',
  'assets/js/defaults.js',
  'assets/js/demo.js',
  'assets/js/excel.js',
  'assets/js/form-editor.js',
  'assets/js/forms.js',
  'assets/js/guide.js',
  'assets/js/kcalc.js',
  'assets/js/lessons.js',
  'assets/js/mailchart.js',
  'assets/js/mascot.js',
  'assets/js/motion.js',
  'assets/js/net.js',
  'assets/js/outbox.js',
  'assets/js/pdf-grid.js',
  'assets/js/pdf-import.js',
  'assets/js/pdf-ocr.js',
  'assets/js/pdf-table.js',
  'assets/js/pdf.js',
  'assets/js/printhtml.js',
  'assets/js/rules.js',
  'assets/js/sheetimg.js',
  'assets/js/sigfile.js',
  'assets/js/sign.js',
  'assets/js/store.js',
  'assets/js/theme-init.js',
  'assets/js/ui.js',
  'assets/js/views/access.js',
  'assets/js/views/activity.js',
  'assets/js/views/boq-import.js',
  'assets/js/views/chat.js',
  'assets/js/views/common.js',
  'assets/js/views/dashboard.js',
  'assets/js/views/help.js',
  'assets/js/views/inbox.js',
  'assets/js/views/intro.js',
  'assets/js/views/library.js',
  'assets/js/views/login.js',
  'assets/js/views/mailcards.js',
  'assets/js/views/meetings.js',
  'assets/js/views/myaccess.js',
  'assets/js/views/present.js',
  'assets/js/views/profile.js',
  'assets/js/views/project-form.js',
  'assets/js/views/project.js',
  'assets/js/views/projects.js',
  'assets/js/views/reports.js',
  'assets/js/views/room.js',
  'assets/js/views/security.js',
  'assets/js/views/settings.js',
  'assets/js/views/summary.js',
  'assets/js/views/tab-boq.js',
  'assets/js/views/tab-daily.js',
  'assets/js/views/tab-docs.js',
  'assets/js/views/tab-k.js',
  'assets/js/views/tab-members.js',
  'assets/js/views/tab-overview.js',
  'assets/js/views/tab-plan.js',
  'assets/js/views/tab-settings.js',
  'assets/js/views/tab-subs.js',
  'assets/js/views/tab-updates.js',
  'assets/js/views/team.js',
  'assets/js/views/vote.js',
  'assets/js/views/weekly.js',
  'assets/js/vocab.js',
  'assets/mascot/custom/engy-busy.webp',
  'assets/mascot/custom/engy-cheer.webp',
  'assets/mascot/custom/engy-idle.webp',
  'assets/mascot/custom/engy-love.webp',
  'assets/mascot/custom/engy-ok.webp',
  'assets/mascot/custom/engy-oops.webp',
  'assets/mascot/custom/engy-point.webp',
  'assets/mascot/custom/engy-present.webp',
  'assets/mascot/custom/engy-relax.webp',
  'assets/mascot/custom/engy-ribbon-idle.webp',
  'assets/mascot/custom/engy-ribbon-ok.webp',
  'assets/mascot/custom/engy-ribbon-point.webp',
  'assets/mascot/custom/engy-ribbon-wave.webp',
  'assets/mascot/custom/engy-ribbon-welcome.webp',
  'assets/mascot/custom/engy-search.webp',
  'assets/mascot/custom/engy-strong.webp',
  'assets/mascot/custom/engy-think.webp',
  'assets/mascot/custom/engy-wai.webp',
  'assets/mascot/custom/engy-wave.webp',
  'assets/mascot/custom/engy-welcome.webp',
  'assets/mascot/custom/mascot.json',
  'index.html',
  'manifest.webmanifest',
];
// SW END
const SHELL = `pt-shell-${VERSION}`;
const RUNTIME = 'pt-runtime-v1';
const EXTERNAL = 'pt-external-v1';
const SCOPE = new URL('./', self.location.href);
const WAIT_MS = 6000;
const RUNTIME_MAX = 120;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // ทีละไฟล์ (ไฟล์ไหนโหลดไม่ได้ ไม่ทำให้ทั้งชุดล้ม) · no-cache = ตรวจกับเซิร์ฟเวอร์ ได้ฉบับล่าสุด
    await Promise.all(FILES.map(async (f) => {
      const url = new URL(f, SCOPE).href;
      try { const r = await fetch(new Request(url, { cache: 'no-cache' })); if (r.ok) await cache.put(url, r); } catch { /* ไว้เก็บตอนใช้งานจริง */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pt-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'version') e.source?.postMessage({ type: 'sw-version', version: VERSION });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === SCOPE.origin) {
    if (!url.pathname.startsWith(SCOPE.pathname)) return;
    e.respondWith(networkFirst(e, req, url));
  } else if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname) || url.hostname === 'cdn.sheetjs.com') {
    e.respondWith(cacheFirst(e, req, url));
  }
});

const isNav = (req) => req.mode === 'navigate';
const INDEX = new URL('index.html', SCOPE).href;
/** หน้าแอปหลัก (/, /index.html, ?demo=1 ฯลฯ) ใช้ไฟล์ index.html ชุดเดียว */
const isApp = (url) => url.pathname === SCOPE.pathname || url.pathname === new URL(INDEX).pathname;
const keyOf = (url) => {
  if (isApp(url)) return INDEX;
  const u = new URL(url.href);
  u.search = ''; u.hash = '';
  return u.href;
};

async function fromCache(req, url) {
  const hit = (await caches.match(keyOf(url))) || (await caches.match(req));
  if (hit) return hit;
  return isNav(req) ? caches.match(INDEX) : undefined;
}

async function store(req, url, res) {
  if (!res || !res.ok || res.type === 'opaque' || res.status === 206 || res.redirected) return;
  try {
    const key = keyOf(url);
    const shell = await caches.open(SHELL);
    if (key === INDEX || (await shell.match(key))) { await shell.put(key, res); return; }
    const rt = await caches.open(RUNTIME);
    await rt.put(key, res);
    const keys = await rt.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - RUNTIME_MAX))) await rt.delete(k);
  } catch { /* พื้นที่เต็ม — ใช้งานต่อได้ */ }
}

async function networkFirst(e, req, url) {
  const net = fetch(req).then((res) => { e.waitUntil(store(req, url, res.clone())); return res; });
  const timer = new Promise((r) => setTimeout(r, WAIT_MS, 'slow'));
  try {
    const first = await Promise.race([net, timer]);
    if (first !== 'slow') return first;
    const cached = await fromCache(req, url);
    if (cached) { e.waitUntil(net.catch(() => {})); return cached; }
    return await net;
  } catch {
    const cached = await fromCache(req, url);
    if (cached) return cached;
    if (isNav(req)) return new Response('<!doctype html><meta charset="utf-8"><title>ออฟไลน์</title><p style="font:16px sans-serif;padding:24px">ยังไม่มีสัญญาณอินเทอร์เน็ต และเครื่องนี้ยังไม่เคยเปิดระบบ — เชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return Response.error();
  }
}

async function cacheFirst(e, req, url) {
  const cache = await caches.open(EXTERNAL);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res && (res.ok || res.type === 'opaque')) e.waitUntil(cache.put(req, res.clone())); return res; });
  if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
  try { return await net; } catch {
    // ฟอนต์โหลดไม่ได้ → ใช้ฟอนต์ในเครื่องแทน (ไม่ให้หน้าเว็บแสดงข้อผิดพลาด)
    if (/fonts\.googleapis\.com$/.test(url.hostname)) return new Response('', { headers: { 'Content-Type': 'text/css' } });
    return Response.error();
  }
}
