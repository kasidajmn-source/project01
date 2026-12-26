// 1.0.41 ทำงานจาก "งานของฉัน" เสร็จ → กลับไปงานของฉันให้เอง (แนวคิด auto-advance ของ Gmail / Linear inbox)
// เปิดรายการจากงานของฉัน → จำไว้ · ไปหน้าอื่นเอง (เปลี่ยนหน้า) → ลืม · ทำขั้นที่จบงานแล้ว → กลับงานของฉัน พร้อมบอกงานที่เหลือ
// ปิดได้ที่ ตั้งค่า › การแสดงผล (เก็บในเครื่อง pt.autoadv = 0)
import { toast } from './ui.js';

const K = 'pt.ib.from';
const OFF = 'pt.autoadv';
export const autoAdvanceOn = () => { try { return localStorage.getItem(OFF) !== '0'; } catch { return true; } };
export function setAutoAdvance(on) { try { on ? localStorage.removeItem(OFF) : localStorage.setItem(OFF, '0'); } catch { /* ไม่มีที่เก็บ */ } }

const read = () => { try { return JSON.parse(sessionStorage.getItem(K) || 'null'); } catch { return null; } };
const forget = () => { try { sessionStorage.removeItem(K); } catch { /* ignore */ } };

/** กดลิงก์ในงานของฉัน */
export function markFromInbox(href) {
  try { sessionStorage.setItem(K, JSON.stringify({ at: Date.now(), href: String(href || '') })); } catch { /* ignore */ }
}

/** เปลี่ยนหน้าเอง (ไม่ใช่ไปยังรายการที่เพิ่งกด) → ไม่ต้องกลับ */
window.addEventListener('hashchange', () => {
  const v = read();
  if (!v) return;
  const h = location.hash || '#/';
  if (h === v.href || h === '#/inbox') return;
  forget();
});

/**
 * เรียกหลังทำงานที่จบเรื่องนั้นสำเร็จ (แจ้งแก้/ตรวจผ่าน/รับทราบ/สรุปผล/พิจารณา/ปรับสัญญา)
 * @returns {boolean} true = กำลังพากลับงานของฉัน
 */
export function advance({ delay = 700 } = {}) {
  const v = read();
  forget();
  if (!v || Date.now() - v.at > 30 * 60000 || !autoAdvanceOn()) return false;
  const from = location.hash;
  setTimeout(() => {
    if (document.querySelector('.modal-wrap')) return; // ยังมีหน้าต่างถามต่อ (เช่น สร้างรายการแก้ไขงาน?) → ไม่ดึงออก
    if (location.hash !== from) return; // 1.0.42 ผู้ใช้ไปหน้าอื่นเองระหว่างรอ → ไม่ดึงกลับ
    if ((location.hash || '#/') === '#/inbox') return;
    location.hash = '#/inbox';
    setTimeout(() => toast('กลับมาที่งานของฉันแล้ว — ทำงานถัดไปได้เลย', 'info', 2600), 250);
  }, delay);
  return true;
}
