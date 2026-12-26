// 1.0.35 โครงการที่ติดดาว (ของแต่ละผู้ใช้ จำในเครื่องนี้) — แสดงที่หน้าหลัก บนสุดของรายการโครงการ และในผลค้นหา
import { store } from './store.js';
import { conf, privateStore } from './config.js';

const MAX = 30;
const key = () => `pt.stars:${String(store.me?.email || conf.email || '').trim().toLowerCase()}`;
function read() {
  try { const v = JSON.parse(privateStore()?.getItem(key()) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, MAX) : []; } catch { return []; }
}
/** รหัสโครงการที่ติดดาว (เฉพาะโครงการที่ยังเห็นได้) เรียงตามที่ติดล่าสุดก่อน */
export function starredIds() {
  const vis = new Set(store.visibleProjects().map((p) => p.id));
  return read().filter((id) => vis.has(id));
}
export function isStarred(id) { return read().includes(id); }
/** สลับติดดาว → คืนค่าสถานะใหม่ */
export function toggleStar(id) {
  const list = read();
  const on = !list.includes(id);
  const next = on ? [id, ...list].slice(0, MAX) : list.filter((x) => x !== id);
  try { privateStore()?.setItem(key(), JSON.stringify(next)); } catch { /* ไม่จำ */ }
  window.dispatchEvent(new CustomEvent('pt:stars', { detail: { id, on } }));
  return on;
}
