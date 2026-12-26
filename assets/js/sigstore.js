// 1.0.35 ลายมือชื่อที่จำไว้ในเครื่อง: ผูกกับอีเมลของผู้ใช้ (ผู้ใช้อื่นที่เข้าสู่ระบบเครื่องเดียวกันไม่เห็น/ใช้ไม่ได้)
// · เครื่องที่ใช้ร่วมกับผู้อื่น: เก็บเฉพาะในแท็บนี้ ปิดเบราว์เซอร์แล้วหาย
import { store } from './store.js';
import { conf, privateStore } from './config.js';

const LEGACY = 'pt.sig'; // ก่อน 1.0.35: ลายเซ็นเดียวต่อเครื่อง ไม่ระบุว่าเป็นของใคร
const who = () => String(store.me?.email || conf.email || '').trim().toLowerCase();

/** ชื่อช่องเก็บลายเซ็นของผู้ใช้ปัจจุบัน ('' = ยังไม่รู้ว่าเป็นใคร → ไม่จำ/ไม่ใช้) */
export function sigKey() { const e = who(); return e ? `pt.sig:${e}` : ''; }
/** เก็บแบบเฉพาะแท็บไหม (หน้าต่างแบบฟอร์มใช้ตาม) */
export const sigSession = () => !!conf.shared;

/** ย้ายลายเซ็นแบบเดิมให้เจ้าของเครื่อง (เครื่องส่วนตัวเท่านั้น) — เครื่องที่ใช้ร่วมกับผู้อื่นทิ้งไป */
function migrate() {
  try {
    const v = localStorage.getItem(LEGACY);
    if (!v) return;
    if (conf.shared) { localStorage.removeItem(LEGACY); localStorage.removeItem('pt.sig.remember'); return; }
    const k = sigKey();
    if (!k) return; // ยังไม่รู้ว่าเป็นใคร — รอครั้งหน้า
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    localStorage.removeItem(LEGACY);
  } catch { /* ignore */ }
}

export function readSig() {
  migrate();
  const k = sigKey();
  if (!k) return '';
  try { return privateStore()?.getItem(k) || ''; } catch { return ''; }
}
export function writeSig(dataUrl) {
  const k = sigKey();
  const S = privateStore();
  if (!k || !S) return false;
  try { if (dataUrl) S.setItem(k, dataUrl); else S.removeItem(k); return true; } catch { return false; }
}
