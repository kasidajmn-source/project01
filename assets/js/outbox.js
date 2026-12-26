// 1.0.23 กล่องรอส่ง: รายงานประจำวันที่บันทึกตอนไม่มีสัญญาณ เก็บไว้ในเครื่องนี้ (IndexedDB รวมรูปถ่าย) แล้วส่งเองเมื่อกลับมาออนไลน์
// - ส่งตามลำดับที่บันทึก · ไม่มีสัญญาณระหว่างส่ง → หยุดไว้ก่อน ลองใหม่รอบถัดไป
// - เซิร์ฟเวอร์ปฏิเสธ (เช่น มีรายงานของวันนั้นแล้ว / สิทธิ์เปลี่ยน) → เก็บไว้พร้อมเหตุผล ให้ผู้ใช้เลือกส่งใหม่หรือทิ้ง
// - เก็บแยกตามการเชื่อมต่อ (ระบบหลังบ้าน + บัญชี) — เปลี่ยนบัญชีแล้วไม่ส่งในนามบัญชีใหม่
import { store } from './store.js';
import { conf } from './config.js';
import { isOfflineError, isDeviceOffline } from './net.js';

const DB = 'pt-outbox';
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('items', mode);
    const req = fn(t.objectStore('items'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('บันทึกในเครื่องไม่สำเร็จ'));
  });
}

/** การเชื่อมต่อปัจจุบัน (ใช้จับคู่รายการรอส่งกับบัญชีที่บันทึก) */
export function connKey() {
  const who = String(store.me?.email || conf.email || '').toLowerCase();
  const where = conf.mode === 'gas' ? conf.url || '' : conf.mode === 'sharepoint' ? `${conf.sp?.site || ''}/${conf.sp?.folder || ''}` : conf.mode === 'onedrive' ? `${conf.od?.folder || ''}` : '';
  return `${conf.mode}|${where}|${who}`;
}

let cache = [];
const notify = () => window.dispatchEvent(new Event('pt:outbox'));

/** รายการรอส่งทั้งหมดของการเชื่อมต่อนี้ (เรียงตามเวลาที่บันทึก) */
export function pending(filter = {}) {
  const k = connKey();
  // 1.0.45 ชนิด: daily (รายงานประจำวัน) · qcreq (คำขอให้ตรวจงาน) — กรองตาม kind = เฉพาะรายงานประจำวัน
  const typeOk = (x) => (filter.type ? (x.type || 'daily') === filter.type : filter.kind == null || (x.type || 'daily') === 'daily');
  return cache.filter((x) => x.conn === k && typeOk(x) && (!filter.projectId || x.input.projectId === filter.projectId)
    && (filter.kind == null || (x.input.kind || '') === filter.kind));
}
export const pendingCount = () => pending().length;

export async function load() {
  try { cache = ((await tx('readonly', (s) => s.getAll())) || []).sort((a, b) => String(a.at).localeCompare(String(b.at))); } catch { cache = []; }
  notify();
  return cache;
}

/** เก็บรายงานไว้รอส่ง — files = File/Blob ของรูปใหม่ (ลำดับตาม token new:N ใน input.files) */
export async function queueDaily(input, files, opts = {}) {
  const rec = {
    id: `OB${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    type: 'daily', conn: connKey(), at: new Date().toISOString(), tries: 0, error: '',
    input: JSON.parse(JSON.stringify(input)),
    files: [...files].map((f) => (f instanceof File ? f : new File([f], f.name || 'photo.jpg', { type: f.type || 'image/jpeg' }))),
    opts: { notify: !!opts.notify, pdf: !!opts.pdf, sign: opts.sign || '', alert: typeof opts.alert === 'string' ? opts.alert : !!opts.alert },
  };
  await tx('readwrite', (s) => s.put(rec));
  cache.push(rec);
  notify();
  return rec;
}

/** 1.0.45 คำขอให้ตรวจงาน (qcreq) / รายการแก้ไขงานใหม่ (punch) ที่บันทึกตอนไม่มีสัญญาณ (ชั้นใต้ดิน/อุโมงค์/หน้าเขื่อน) */
export async function queueQcReq(projectId, data) { return queueItem('qcreq', projectId, data); }
export async function queuePunch(projectId, data, photo = null, note = '', { photoField = 'photo', label = '' } = {}) { return queueItem('punch', projectId, data, photo ? [photo] : [], { note, photoField, label }); }
async function queueItem(type, projectId, data, files = [], opts = {}) {
  const rec = {
    id: `OB${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    type, conn: connKey(), at: new Date().toISOString(), tries: 0, error: '',
    input: { projectId, data: JSON.parse(JSON.stringify(data)) },
    files: files.map((f) => (f instanceof File ? f : new File([f], f.name || 'photo.jpg', { type: f.type || 'image/jpeg' }))), opts,
  };
  await tx('readwrite', (s) => s.put(rec));
  cache.push(rec);
  notify();
  return rec;
}

export async function drop(id) {
  await tx('readwrite', (s) => s.delete(id));
  cache = cache.filter((x) => x.id !== id);
  notify();
}

async function save(rec) {
  await tx('readwrite', (s) => s.put(rec));
  cache = cache.map((x) => (x.id === rec.id ? rec : x));
}

let running = null;
/** ส่งรายการที่รอส่ง — คืน { sent, failed, offline } · onSent(rec, saved) เรียกหลังส่งแต่ละรายการสำเร็จ */
export function flush({ onSent, only } = {}) {
  if (running) return running;
  running = (async () => {
    const res = { sent: 0, failed: 0, offline: false };
    if (!store.cloud || store.needLogin) return res;
    const k = connKey();
    for (const rec of cache.filter((x) => x.conn === k)) {
      if (only && rec.id !== only) continue;
      if (isDeviceOffline()) { res.offline = true; break; }
      try {
        let saved;
        if (rec.type === 'qcreq') saved = await store.qcSave(rec.input.projectId, { ...rec.input.data });
        else if (rec.type === 'punch') {
          const data = { ...rec.input.data };
          // รูปอัปโหลดแล้ว (ส่งครั้งก่อนสะดุดหลังอัปโหลด) → ใช้รหัสเดิม ไม่อัปโหลดซ้ำ
          if (rec.files?.[0] && !rec.photoId) { rec.photoId = (await store.uploadPunchPhoto(rec.input.projectId, rec.files[0], rec.opts?.note || '')).id; await save(rec).catch(() => {}); }
          if (rec.photoId) data[rec.opts?.photoField === 'fixPhoto' ? 'fixPhoto' : 'photo'] = rec.photoId;
          saved = await store.punchSave(rec.input.projectId, data);
        } else saved = await store.saveDaily({ ...rec.input }, rec.files, { notify: rec.opts.notify, alert: rec.opts.alert || false });
        await drop(rec.id);
        res.sent++;
        try { onSent?.(rec, saved); } catch { /* ไม่กระทบการส่งรายการถัดไป */ }
        window.dispatchEvent(new CustomEvent('pt:outbox-sent', { detail: { rec, saved } }));
      } catch (e) {
        if (isOfflineError(e)) { res.offline = true; break; }
        rec.tries = (rec.tries || 0) + 1;
        rec.error = e.message || String(e);
        rec.errorCode = e.code || '';
        await save(rec).catch(() => {});
        res.failed++;
      }
    }
    notify();
    return res;
  })().finally(() => { running = null; });
  return running;
}
export const flushing = () => !!running;
