// 1.0.41 ข้อความด่วนใต้ช่องความเห็น (แนวคิด Smart Reply ของ Gmail / Saved replies ของ GitHub)
// กดแล้วใส่ข้อความให้ — ไม่ต้องพิมพ์ประโยคเดิมซ้ำทุกเรื่อง · จำประโยคที่ผู้ใช้พิมพ์เองล่าสุด 4 ประโยคไว้ในเครื่องนี้ (ล้างเมื่อออกจากระบบ)
import { esc } from './ui.js';
import { privateStore } from './config.js';

export const QR = {
  approve: ['เห็นควรอนุมัติ', 'อนุมัติตามเสนอ', 'อนุมัติ โดยให้ปฏิบัติตามข้อกำหนดของสัญญา', 'ตรวจสอบแล้ว ถูกต้องตามแบบ'],
  reject: ['เอกสารไม่ครบถ้วน กรุณาแนบเพิ่มเติม', 'ไม่เป็นไปตามแบบ/ข้อกำหนด กรุณาแก้ไข', 'ขอรายละเอียด/ผลทดสอบเพิ่มเติม'],
  fix: ['แก้ไขตามที่แจ้งแล้ว', 'ซ่อมแล้ว พร้อมให้ตรวจ', 'เปลี่ยนวัสดุใหม่แล้ว', 'ทำความสะอาดพื้นที่แล้ว'],
  reopen: ['ยังแก้ไขไม่เรียบร้อย', 'ยังพบจุดบกพร่องเดิม', 'ขอให้แก้ไขเพิ่มเติมตามที่ระบุ'],
  ack: ['รับทราบ จะดำเนินการแก้ไขตามรายการ', 'รับทราบ', 'รับทราบ จะแก้ไขให้แล้วเสร็จภายในกำหนด'],
  decline: ['งานยังไม่พร้อมให้ตรวจ', 'ขอเลื่อนเป็นวันทำการถัดไป', 'ติดภารกิจ ขอนัดใหม่'],
  resubmit: ['แก้ไขตามความเห็นแล้ว', 'แนบเอกสารเพิ่มเติมครบแล้ว', 'ปรับรายละเอียดตามที่แจ้งแล้ว'],
  dreq: ['อนุญาตตามที่ขอ', 'ให้ประสานผู้ควบคุมงานก่อนเริ่มงาน', 'ให้จัดผู้ควบคุมความปลอดภัยประจำจุด'],
  dreqno: ['ยังไม่อนุญาต ให้ส่งผลทดสอบวัสดุก่อน', 'ยังไม่อนุญาต งานก่อนหน้ายังไม่ผ่านการตรวจ'],
};
const K = (key) => `pt.qr.${key}`;
const mine = (key) => { try { const v = JSON.parse(privateStore()?.getItem(K(key)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, 4) : []; } catch { return []; } };

/** จำประโยคที่ส่งจริง (ไม่จำข้อความยาว/หลายบรรทัด และไม่จำประโยคที่มีอยู่แล้วในชุดเริ่มต้น) */
export function rememberReply(key, text) {
  const t = String(text || '').trim();
  if (!t || t.length > 120 || /\n/.test(t) || (QR[key] || []).includes(t)) return;
  try { privateStore()?.setItem(K(key), JSON.stringify([t, ...mine(key).filter((x) => x !== t)].slice(0, 4))); } catch { /* ที่เก็บเต็ม/ปิดไว้ */ }
}

/**
 * ติดปุ่มข้อความด่วนใต้ช่อง (ta) · keys = ชุดข้อความ (เช่น ['approve','reject'])
 * กด = ใส่ข้อความ (ช่องว่างอยู่ → ใส่แทน · มีข้อความแล้ว → ต่อท้าย) แล้ววางเคอร์เซอร์ท้ายข้อความ
 */
export function attachQuickReplies(ta, keys) {
  if (!ta || ta.dataset.qr) return;
  ta.dataset.qr = '1';
  const list = [];
  for (const k of [].concat(keys)) for (const t of [...mine(k), ...(QR[k] || [])]) if (!list.includes(t)) list.push(t);
  if (!list.length) return;
  const box = document.createElement('div');
  box.className = 'qr-chips';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'ข้อความด่วน — กดเพื่อใส่ในช่อง');
  box.innerHTML = list.slice(0, 7).map((t) => `<button type="button" class="qr-chip">${esc(t)}</button>`).join('');
  (ta.closest('.dict-wrap') || ta).after(box);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.qr-chip');
    if (!b) return;
    const t = b.textContent;
    const v = ta.value.trim();
    ta.value = !v ? t : v.includes(t) ? ta.value : `${ta.value.replace(/\s+$/, '')} ${t}`;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus({ preventScroll: true });
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch { /* ไม่รองรับ */ }
  });
}
