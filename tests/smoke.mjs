// ทดสอบเปิดทุกหน้าในโหมดทดลอง (ข้อมูลตัวอย่าง) ทั้งจอคอมและจอมือถือ
// ผ่านเมื่อ: ไม่มีข้อผิดพลาดของหน้าเว็บ · ไม่มีหน้า "แสดงหน้านี้ไม่ได้" · มือถือไม่ล้นจอด้านข้าง · แต่ละหน้าเปิดได้ภายในเวลาที่กำหนด
// รันเอง:  npm install --no-save playwright@1 && npx playwright install chromium && node tests/smoke.mjs
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'test-results');
const SLOW_MS = 5000;
const { chromium } = await import('playwright');

// ---------- เว็บเซิร์ฟเวอร์ชั่วคราว (ไฟล์ในโฟลเดอร์นี้) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf', '.csv': 'text/csv; charset=utf-8', '.woff2': 'font/woff2', '.gs': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const server = createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    if (path.includes('..')) throw new Error('bad path');
    const file = join(root, path || 'index.html');
    const body = await readFile(file.endsWith('/') ? join(file, 'index.html') : file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

// ---------- หน้าที่จะเปิด ----------
const browser = await chromium.launch();
const failures = [];
const timings = [];

async function run(label, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'th-TH', timezoneId: 'Asia/Bangkok', serviceWorkers: 'block' });
  // ไม่ออกอินเทอร์เน็ต: ฟอนต์/รูปจากเว็บอื่นตอบเป็นไฟล์ว่าง (ผลทดสอบไม่ขึ้นกับเครือข่าย)
  await ctx.route((url) => !url.href.startsWith(BASE) && !/^(data|blob|about):/.test(url.href), (r) => {
    const css = /fonts\.googleapis|\.css(\?|$)/.test(r.request().url());
    return r.fulfill({ status: 200, contentType: css ? 'text/css' : 'text/plain', body: '' });
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('pt.guide.auto', '0'); } catch { /* ignore */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));

  // เริ่มใช้งานแบบโหมดทดลอง
  await page.goto(BASE);
  await page.waitForSelector('#wc-email', { timeout: 20000 });
  await page.fill('#wc-name', 'นายช่างทดสอบ');
  await page.fill('#wc-email', 'tester@egat.co.th');
  await page.click('[data-pick="demo"]');
  await page.waitForSelector('.portfolio', { timeout: 20000 });
  const info = await page.evaluate(async () => {
    const { store } = await import('./assets/js/store.js');
    const p = store.data.projects.find((x) => x.code === 'CN-69-014') || store.data.projects[0];
    const d = store.dailyOf(p.id, '')[0];
    const m = store.data.meetings[0];
    return { pid: encodeURIComponent(p.id), daily: d?.date || '', meeting: m ? encodeURIComponent(m.id) : '' };
  });
  const P = `#/p/${info.pid}`;
  const routes = [
    '#/', '#/inbox', '#/projects', '#/summary', '#/chat', '#/meetings', '#/activity', '#/library', '#/settings', '#/help',
    `${P}/overview`, `${P}/boq`, `${P}/boq/plan`, `${P}/updates`, `${P}/updates/new`,
    `${P}/daily`, `${P}/daily/new`, `${P}/daily/c`, info.daily && `${P}/daily/${info.daily}`,
    // 1.0.37
    `${P}/photos`, `${P}/punch`, `${P}/punch/new`, `${P}/qc`, `${P}/qc/new`, `${P}/changes`, `${P}/changes/new`, `${P}/daily/stats`, `${P}/daily/c/stats`, `${P}/subs/new?tpl=incident`, '#/calendar', '#/projects?type=%E0%B8%AD%E0%B8%B2%E0%B8%84%E0%B8%B2%E0%B8%A3',
    `${P}/subs`, `${P}/docs`, `${P}/chat`, `${P}/chat/internal`, `${P}/chat/meetings`, `${P}/k`, `${P}/members`, `${P}/settings`,
    `${P}/weekly`, // 1.0.27 รายงานประจำสัปดาห์ฉบับพิมพ์
    info.meeting && `#/meetings/${info.meeting}`,
    '#/ไม่มีหน้านี้',
  ].filter(Boolean);

  for (const h of routes) {
    const before = errors.length;
    const t0 = Date.now();
    await page.evaluate((x) => { location.hash = x.slice(1); }, h);
    try {
      await page.waitForFunction(() => { const v = document.getElementById('view'); return v && v.childElementCount > 0 && !v.querySelector(':scope > .loading'); }, null, { timeout: SLOW_MS * 2 });
    } catch { /* ตรวจด้านล่าง */ }
    await page.waitForTimeout(150);
    const ms = Date.now() - t0;
    const state = await page.evaluate(() => {
      const v = document.getElementById('view');
      const txt = v?.innerText || '';
      return { broken: /แสดงหน้านี้ไม่ได้/.test(txt), notFound: /ไม่พบหน้าที่ต้องการ/.test(txt), empty: !txt.trim(), over: document.documentElement.scrollWidth - window.innerWidth };
    });
    timings.push({ label, h, ms });
    const why = [];
    if (errors.length > before) why.push(errors.slice(before).join(' | '));
    if (state.broken) why.push('หน้าแสดงข้อความ "แสดงหน้านี้ไม่ได้"');
    if (state.empty) why.push('หน้าว่าง');
    if (state.notFound && !h.includes('ไม่มีหน้านี้')) why.push('ไม่พบหน้า');
    if (h.includes('ไม่มีหน้านี้') && !state.notFound) why.push('หน้าที่ไม่มีอยู่ควรบอกว่า "ไม่พบหน้าที่ต้องการ"');
    if (viewport.width < 500 && state.over > 1) why.push(`ล้นจอด้านข้าง ${state.over}px`);
    if (ms > SLOW_MS) why.push(`ช้า ${ms} ms`);
    if (why.length) {
      failures.push(`[${label}] ${h}: ${why.join(' · ')}`);
      await mkdir(OUT, { recursive: true });
      await page.screenshot({ path: join(OUT, `${label}-${failures.length}.png`), fullPage: true }).catch(() => {});
    }
    // ฟอร์มที่กรอกค้างไม่ให้ขวางหน้าถัดไป
    await page.evaluate(async () => { const ui = await import('./assets/js/ui.js'); ui.guard.dirty = false; document.querySelectorAll('.modal-wrap').forEach((m) => m.remove()); });
  }
  await ctx.close();
}

try {
  await run('desktop', { width: 1366, height: 900 });
  await run('mobile', { width: 390, height: 844 });
} finally {
  await browser.close();
  server.close();
}

const slow = [...timings].sort((a, b) => b.ms - a.ms).slice(0, 5);
console.log(`เปิดแล้ว ${timings.length} หน้า (คอม + มือถือ) · ช้าที่สุด: ${slow.map((x) => `${x.h} ${x.ms}ms`).join(', ')}`);
if (failures.length) {
  console.error(`\nไม่ผ่าน ${failures.length} หน้า:\n${failures.map((f) => `- ${f}`).join('\n')}\n(ภาพหน้าจออยู่ในโฟลเดอร์ test-results)`);
  process.exit(1);
}
console.log('ผ่านทุกหน้า');
