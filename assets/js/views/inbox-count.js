// 1.0.35 ตัวเลขบนเมนู "งานของฉัน" (แยกจาก inbox.js เพื่อให้หน้าแรกโหลดไฟล์น้อยลง)
import { store } from '../store.js';

export function inboxCount() {
  if (store.legacy) return 0;
  const q = store.myQueue();
  // 1.0.40 + รายการแก้ไขงาน/แบบตรวจงาน/แก้ไขสัญญาที่รอฉัน (ถ้าโหลดมาแล้ว — ไม่เรียกหลังบ้านเพิ่ม)
  const w = store._pmine && store._pmine.who === store.me?.email ? store._pmine : null;
  const extra = w ? (w.items || []).length + (w.qc || []).filter((x) => x.need !== 'finish').length + (w.chg || []).length : 0;
  // 1.0.42 + คำขอทำงานวันถัดไปที่รอฉันอนุญาต
  return q.decide.length + q.vote.length + q.resubmit.length + q.reqs.filter((x) => x.st.overdueDays > 0 || x.st.leftDays <= 3).length + extra + store.dailyReqsForMe().length;
}
