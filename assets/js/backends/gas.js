// ที่เก็บข้อมูลแบบ Google: Google Sheet + Google Drive ผ่าน Google Apps Script Web App
// ตั้งแต่ 1.0.1 ผู้ใช้เข้าสู่ระบบด้วยอีเมล + รหัสยืนยัน 6 หลัก (OTP) ที่ส่งทางอีเมล
// เซิร์ฟเวอร์ตรวจสิทธิ์ทุกคำสั่งและส่งอีเมลแจ้งเตือนเอง
import { conf, saveConf } from '../config.js';
import { readAsBase64 } from '../ui.js';
import { isDeviceOffline, offlineError } from '../net.js';

/** คำสั่งที่เรียกเองเป็นระยะ/ตอนเปิดระบบ — หมดอายุแล้วให้ขั้นตอนดึงข้อมูลตามปกติจัดการ (ไม่ใช่การกระทำของผู้ใช้) */
const QUIET_ACTIONS = ['getAll', 'ping', 'chatSince', 'requestOtp', 'verifyOtp', 'requestAccess', 'accessInfo', 'auditFile', 'logout'];

/** 1.0.36 รายการสำคัญ: เซิร์ฟเวอร์ขอให้ยืนยันรหัสทางอีเมลอีกครั้ง → เปิดหน้าต่างยืนยัน แล้วส่งคำสั่งเดิมซ้ำครั้งเดียว */
async function api(action, payload = {}, opts = {}) {
  try {
    return await api0(action, payload, opts);
  } catch (e) {
    if (e.code !== 'stepup' || opts.noStepUp) throw e;
    const { stepUp } = await import('../stepup.js');
    const ok = await stepUp({
      what: e.message,
      request: () => api0('stepUpRequest', { what: String(e.message || '').replace(/^.*\(([^)]*)\)\s*$/, '$1') }),
      verify: (code) => api0('stepUpVerify', { code }),
    });
    if (!ok) { const c = new Error('ยกเลิกแล้ว — ยังไม่ได้ทำรายการนี้'); c.code = 'cancelled'; throw c; }
    return api0(action, payload, opts);
  }
}

async function api0(action, payload = {}, { url = conf.url, key = conf.key, timeout = 90000 } = {}) {
  if (isDeviceOffline()) throw offlineError(); // 1.0.23 ไม่มีสัญญาณ: ไม่ต้องรอให้คำขอล้มเหลว
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    // ใช้ text/plain เพื่อให้เป็น "simple request" — Apps Script ไม่รองรับ CORS preflight
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, key, token: conf.token || '', user: conf.user, appUrl: location.href.split('#')[0], api: url, ...payload }),
      signal: ctrl.signal,
      redirect: 'follow',
    });
    const text = await res.text();
    let j;
    try { j = JSON.parse(text); } catch {
      throw new Error('เซิร์ฟเวอร์ตอบกลับไม่ใช่ข้อมูลของระบบ — ตรวจสอบว่า Deploy เป็น Web app และตั้ง "Who has access" เป็น Anyone');
    }
    if (!j.ok) {
      const e = new Error(j.error || 'เกิดข้อผิดพลาดที่เซิร์ฟเวอร์');
      e.code = j.code;
      if (j.code === 'login' && conf.token) {
        conf.token = ''; saveConf();
        // 1.0.35 เซสชันหมดอายุระหว่างทำงาน (กดบันทึก/ส่ง) → ให้หน้าเว็บขอเข้าสู่ระบบอีกครั้งโดยไม่ล้างข้อมูลที่กรอกค้างไว้
        if (!QUIET_ACTIONS.includes(action)) window.dispatchEvent(new CustomEvent('pt:session-expired', { detail: { action } }));
      }
      throw e;
    }
    return j.data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('หมดเวลาเชื่อมต่อ ลองใหม่อีกครั้ง');
    if (e instanceof TypeError) {
      if (isDeviceOffline()) throw offlineError();
      const err = new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสอบ URL ของ Web app และอินเทอร์เน็ต');
      err.code = 'offline'; // ส่งคำขอไม่ถึงเซิร์ฟเวอร์ (เน็ตหลุด/สัญญาณอ่อน)
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/**
 * 1.0.29 เนื้อไฟล์ที่ได้จากระบบ (base64) → ลิงก์ในเครื่อง — PDF/รูปเปิดดูได้ · ชนิดอื่นดาวน์โหลด (ไม่เปิดเป็นหน้าเว็บ)
 */
function blobUrls(r, rec) {
  if (!r?.base64) return null;
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const name = String(r.name || rec?.name || '');
  const mime = String(r.mime || rec?.mime || '');
  const type = /pdf/i.test(mime) || /\.pdf$/i.test(name) ? 'application/pdf' : /^image\/(png|jpe?g|gif|webp)$/i.test(mime) ? mime : /^video\/(mp4|webm)$/i.test(mime) ? mime : 'application/octet-stream';
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  return { preview: url, download: url, blob, local: true };
}

export const gasBackend = {
  id: 'gas',
  label: 'Google Drive',
  fileHost: 'Google Drive',
  maxUploadMB: 25,

  configured() { return !!conf.url; },
  test({ url, key }) { return api('ping', {}, { url, key, timeout: 30000 }); },

  // ---------- เข้าสู่ระบบ ----------
  signedIn() { return !!conf.token; },
  requestOtp: (email, opts) => api('requestOtp', { email }, opts),
  async verifyOtp(email, code, name, opts, shared = false) {
    const r = await api('verifyOtp', { email, code, name, ...(shared ? { shared: true } : {}) }, opts);
    // 1.0.15 อีเมลที่ยังไม่มีสิทธิ์: ได้ตั๋วลงทะเบียน (ไม่ใช่การเข้าสู่ระบบ) — ไม่เก็บเป็นรหัสเข้าใช้
    if (r.register) return r;
    conf.shared = !!shared; // 1.0.34 เครื่องที่ใช้ร่วมกัน
    if (shared) { try { localStorage.removeItem('pt.cache.gas.v1'); } catch { /* ignore */ } } // 1.0.35 ไม่เหลือข้อมูลในเครื่อง
    conf.token = r.token;
    conf.email = r.me?.email || email;
    if (r.me?.name) conf.user = r.me.name;
    saveConf();
    return r;
  },
  updateMe: (name) => api('updateMe', { name }),
  // ---------- 1.0.15 ลงทะเบียนขอสิทธิ์ ----------
  requestAccess: (ticket, request) => api('requestAccess', { ticket, request }),
  accessInfo: (id, atok) => api('accessInfo', { id, atok }),
  decideAccess: ({ id, decision, reason = '', atok = '' }) => api('decideAccess', { id, decision, reason, ...(atok ? { atok } : {}) }),
  // ---------- 1.0.26 ขอสิทธิ์/เปลี่ยนบทบาทหลังเข้าสู่ระบบ ----------
  accessOptions: () => api('accessOptions'),
  requestRole: (request) => api('requestRole', { request }),
  cancelAccess: (id) => api('cancelAccess', { id }),
  // 1.0.27 ส่งทดสอบรูปแบบอีเมลถึงตัวเอง · ทีมงานโครงการ
  testReport: (kind, { projectId = '', date = '' } = {}) => api('testReport', { kind, projectId, date }, { timeout: 300000 }),
  saveTeam: (projectId, team) => api('saveTeam', { projectId, team }),
  // 1.0.28 รูปและข้อมูลของบัญชีผู้ใช้
  avatars: (emails) => api('avatars', { emails }),
  saveProfile: (profile) => api('saveProfile', { profile }),
  accounts: () => api('accounts'),
  async logout() {
    try { if (conf.token) await api('logout', {}, { timeout: 15000 }); } catch { /* ignore */ }
    conf.token = '';
    saveConf();
  },
  /** 1.0.8: ออกจากระบบทุกเครื่องของตัวเอง */
  async logoutAll() {
    const r = await api('logoutAll', {}, { timeout: 20000 });
    conf.token = '';
    saveConf();
    return r;
  },
  /** 1.0.35: ออกจากระบบเครื่องอื่นทั้งหมด (เครื่องนี้ยังใช้ต่อได้) */
  logoutOthers: () => api('logoutOthers', {}, { timeout: 20000 }),
  /** 1.0.8: ผู้ดูแลระบบบังคับออกจากระบบ/ปลดล็อกอีเมลหนึ่ง */
  revokeSessions: (email) => api('revokeSessions', { email }),
  // 1.0.33 ความปลอดภัย
  securityReport: () => api('securityReport', {}, { timeout: 60000 }),
  systemHealth: (opts = {}) => api('systemHealth', opts, { timeout: 60000 }),
  reactivateUser: (email) => api('reactivateUser', { email }),
  auditFile: (id) => api('auditFile', { id }, { timeout: 20000 }),
  myLogins: () => api('myLogins', {}, { timeout: 30000 }),

  async getAll() {
    const d = await api('getAll');
    if (d.meta?.maxUploadMB) this.maxUploadMB = +d.meta.maxUploadMB;
    return d;
  },

  saveProject: (p, { invite = true } = {}) => api('saveProject', { project: p, invite }),
  transferOwner: (projectId, email) => api('transferOwner', { projectId, email }),
  deleteProject: (id) => api('deleteProject', { id }),
  restoreProject: (id) => api('restoreProject', { id }), // 1.0.20 ถังขยะ (ผู้ดูแลระบบ)
  purgeProject: (id) => api('purgeProject', { id }),
  saveBoq: (pid, items) => api('saveBoq', { projectId: pid, items }),
  saveUpdate: (u, opts = {}) => api('saveUpdate', { update: u, ...opts }),
  deleteUpdate: (id) => api('deleteUpdate', { id }),

  async uploadFile({ projectId, category, file, note = '', updateId = '', subId = '', id = '', chat = '', refId = '', dailyId = '', team = false, punchId = '', qcId = '', planId = '', sign = false }) {
    const base64 = await readAsBase64(file);
    return api('uploadFile', {
      projectId, category, note, updateId, subId, fileId: id, chat, refId, dailyId, ...(team ? { team: true } : {}), ...(punchId ? { punchId } : {}), ...(qcId ? { qcId } : {}), ...(planId ? { planId } : {}), ...(sign ? { sign: true } : {}),
      name: file.name, mime: file.type || 'application/octet-stream', base64,
    }, { timeout: 300000 });
  },
  addLink: ({ projectId, category, name, url, note }) => api('addLink', { projectId, category, name, url, note }),
  updateFile: (id, changes) => api('updateFile', { id, changes }),
  deleteFile: (id) => api('deleteFile', { id }),
  scanDrive: (pid) => api('scanDrive', { projectId: pid }, { timeout: 180000 }),
  saveSettings: (s) => api('saveSettings', { settings: s }),
  importAll: (data) => api('importAll', { data }, { timeout: 300000 }),

  // ---------- ห้องสนทนา / ประชุม ----------
  postMessage: (message) => api('postMessage', { message }),
  deleteMessage: (id) => api('deleteMessage', { id }),
  chatSince: (since) => api('chatSince', { since }),
  saveMeeting: (meeting, notify) => api('saveMeeting', { meeting, notify }),
  toggleAction: (id, actionId, done) => api('toggleAction', { id, actionId, done }),

  // ---------- รายงานประจำวัน คลังแบบฟอร์ม อีเมลรายงาน (1.0.5) ----------
  saveDaily: (daily, { notify = false, alert = false } = {}) => api('saveDaily', { daily, notify, ...(alert ? { alert: typeof alert === 'string' ? alert : true } : {}) }),
  dailyReqAck: (b) => api('dailyReqAck', b), // 1.0.42
  // 1.0.18 ค่า K — เซิร์ฟเวอร์ตรวจสิทธิ์ (เฉพาะเจ้าของโครงการ ผู้ควบคุมงาน คณะกรรมการตรวจรับ)
  kGet: (projectId) => api('kGet', { projectId }),
  kSave: (o) => api('kSave', o),
  punchList: (projectId) => api('punchList', { projectId }),
  punchSave: (projectId, item) => api('punchSave', { projectId, item }),
  punchDelete: (id) => api('punchDelete', { id }),
  punchMine: () => api('punchMine', {}),
  qcList: (projectId) => api('qcList', { projectId }),
  qcSave: (projectId, item) => api('qcSave', { projectId, item }),
  qcDelete: (id) => api('qcDelete', { id }),
  qcTplSave: (projectId, templates) => api('qcTplSave', { projectId, templates }),
  qualityAll: () => api('qualityAll', {}),
  extrasList: (projectId) => api('extrasList', { projectId }),
  chgList: (projectId) => api('chgList', { projectId }),
  chgSave: (projectId, item) => api('chgSave', { projectId, item }),
  chgDelete: (id) => api('chgDelete', { id }),
  kIndexSave: (rows) => api('kIndexSave', { rows }),
  // 1.0.19 ดึงดัชนีจาก Open API ของ สนค. ผ่านระบบหลังบ้าน (UrlFetchApp)
  kIndexFetch: (months, overwrite = false) => api('kIndexFetch', { months, overwrite }),
  kTpsoProbe: () => api('kTpsoProbe', {}),
  deleteDaily: (id) => api('deleteDaily', { id }),
  async uploadLibraryFile(file, onProgress, { private: priv = false } = {}) {
    const base64 = await readAsBase64(file);
    return api('uploadLibraryFile', { name: file.name, mime: file.type || 'application/octet-stream', base64, ...(priv ? { private: true } : {}) }, { timeout: 300000 });
  },
  saveLibrary: (item) => api('saveLibrary', { item }),
  revokeContractorDrive: () => api('revokeContractorDrive', {}, { timeout: 300000 }),
  /** 1.0.29 เอกสารในคลังที่ไม่ได้แชร์ลิงก์ (ห้องเอกสารแผนก/ระเบียบ) */
  libraryFileUrls: async (it) => blobUrls(await api('libraryFile', { id: it.id }, { timeout: 180000 }), it.file || {}),
  deleteLibrary: (id) => api('deleteLibrary', { id }),
  /** kind: reminders | daily | weekly | monthly — send = false ดูตัวอย่าง */
  report: (kind, { projectId = '', date = '', month = '', send = false } = {}) => api('report', { kind, projectId, date, month, send }, { timeout: 300000 }),
  jobs: (op = 'status') => api('jobs', { op }),

  // ---------- เรื่องขออนุมัติ ----------
  createSubmission: (payload) => api('createSubmission', payload, { timeout: 120000 }),
  // ชื่อ action ใช้เป็นชื่อคำสั่งของ API อยู่แล้ว จึงส่งการดำเนินการในชื่อ op
  actSubmission: ({ action: op, ...rest }) => api('actSubmission', { op, ...rest }, { timeout: 120000 }),
  saveRequired: (pid, items) => api('saveRequired', { projectId: pid, items }),

  async fileUrls(rec, { viaApi = false } = {}) {
    if (!rec.driveId) return { open: rec.url, preview: rec.url, download: rec.url };
    // 1.0.29 ผู้รับจ้าง: เปิดไฟล์ผ่านระบบ (ไม่ได้รับสิทธิ์โฟลเดอร์ Drive ของโครงการ)
    if (viaApi) return blobUrls(await api('fileData', { id: rec.id, raw: true }, { timeout: 180000 }), rec);
    // 1.0.29 ไฟล์ที่ไม่ได้แชร์ลิงก์ (ห้องแผนก) — ดึงผ่านระบบ (ตรวจสิทธิ์รายไฟล์) แล้วเปิดในเครื่อง
    if (!rec.projectId && rec.category === 'ห้องแผนก') return blobUrls(await api('fileData', { id: rec.id, raw: true }, { timeout: 180000 }), rec);
    return {
      preview: `https://drive.google.com/file/d/${rec.driveId}/preview`,
      download: `https://drive.google.com/uc?export=download&id=${rec.driveId}`,
      open: rec.url || `https://drive.google.com/file/d/${rec.driveId}/view`,
    };
  },
  async thumbUrl(rec) {
    return rec.driveId ? `https://drive.google.com/thumbnail?id=${rec.driveId}&sz=w480` : '';
  },
  /** 1.0.15 แปลงหน้าแบบฟอร์ม (HTML) เป็น PDF บน Google แล้วเก็บในหมวดรายงานประจำวัน */
  htmlToPdf: (o) => api('dailyPdf', o, { timeout: 300000 }),
  /** 1.0.15 เนื้อรูปภาพจาก Drive (ใส่ในไฟล์ PDF รายงานประจำวัน) */
  async fileBlob(rec, { thumb = false } = {}) {
    if (!rec?.driveId) return null;
    const r = await api('fileData', thumb ? { id: rec.id, thumb: true } : { id: rec.id }, { timeout: 120000 });
    if (!r?.base64) return null;
    const bin = atob(r.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: /^image\/[\w.+-]+$/.test(r.mime || '') ? r.mime : 'image/jpeg' });
  },
};
