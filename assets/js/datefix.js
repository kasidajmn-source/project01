// 1.0.45 ช่องวันที่: ผู้ใช้ไทยพิมพ์ปี พ.ศ. (เช่น 2569) ลงช่องวันที่ของเบราว์เซอร์ซึ่งเป็น ค.ศ.
// → ได้ปี 2569 ค.ศ. (อีก 543 ปีข้างหน้า) โดยไม่รู้ตัว · ระบบแปลงเป็น ค.ศ. ให้ทันทีและบอกผู้ใช้
import { toast } from './ui.js';

const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** 'yyyy-mm-dd' ที่ปีเป็น พ.ศ. → ค.ศ. (ไม่ใช่ = null) */
export function fixBuddhistYear(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return null;
  const y = +m[1];
  if (y < 2400 || y > 2700) return null;
  const ce = `${y - 543}-${m[2]}-${m[3]}`;
  const d = new Date(`${ce}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== ce ? null : ce; // 29 ก.พ. ที่ไม่มีใน ค.ศ.
}

function onDate(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.type !== 'date' || el.dataset.noBe != null) return;
  const ce = fixBuddhistYear(el.value);
  if (!ce) return;
  el.value = ce;
  const [y, mo, d] = ce.split('-').map(Number);
  toast(`แปลงปี พ.ศ. เป็น ค.ศ. ให้แล้ว — ${d} ${TH_MONTH[mo - 1]} ${y + 543} (ช่องวันที่ของเครื่องใช้ปี ค.ศ.)`, 'info', 5000);
}

// จับก่อนตัวจัดการอื่นของฟอร์ม (capture) — ตัวจัดการอื่นจะเห็นวันที่ที่แก้แล้ว
document.addEventListener('change', onDate, true);
document.addEventListener('input', (e) => { if (e.target?.type === 'date' && /^(2[4-6]\d\d)-/.test(e.target.value)) onDate(e); }, true);
