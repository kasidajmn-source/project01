// 1.0.23 สถานะเครือข่าย: แยก "ไม่มีสัญญาณ" ออกจากข้อผิดพลาดอื่น (ใช้ตัดสินว่าเก็บรายงานไว้รอส่งได้หรือไม่)
export const OFFLINE_MSG = 'ยังไม่มีสัญญาณอินเทอร์เน็ต — ลองใหม่เมื่อเชื่อมต่อได้';

/** อุปกรณ์รายงานว่าไม่มีเครือข่าย */
export const isDeviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** ข้อผิดพลาดที่เกิดจากส่งคำขอไม่ถึงเซิร์ฟเวอร์ (ไม่ใช่เซิร์ฟเวอร์ปฏิเสธ) */
export function isOfflineError(e) {
  if (!e) return false;
  if (e.code === 'offline') return true;
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message || '')) return true;
  return isDeviceOffline() && !e.code;
}

/** ข้อผิดพลาดแบบไม่มีสัญญาณ (code = offline) */
export function offlineError(msg = OFFLINE_MSG) {
  const e = new Error(msg);
  e.code = 'offline';
  return e;
}
