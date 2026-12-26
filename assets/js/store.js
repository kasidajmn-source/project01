// ชั้นข้อมูล: ทำงานได้ 3 แบบ
//  - local      : เก็บในเบราว์เซอร์นี้ (localStorage + IndexedDB) สำหรับทดลองใช้
//  - gas        : Google Sheet + Google Drive ผ่าน Google Apps Script   (backends/gas.js)
//  - sharepoint : SharePoint List + Document Library ผ่าน Microsoft Graph (backends/sharepoint.js)
//
// สิทธิ์และขั้นตอนอนุมัติใช้กฎกลางใน rules.js (globalThis.PTRules) ร่วมกับ Apps Script
//  - Google  : เซิร์ฟเวอร์ตรวจสิทธิ์ ส่งอีเมล และกรองให้เห็นเฉพาะโครงการที่มีสิทธิ์
//  - SharePoint / โหมดทดลอง : ตรวจสิทธิ์และสร้างอีเมลที่หน้าเว็บ (สิทธิ์จริงของไฟล์คุมด้วยสิทธิ์ของไซต์)
import { DEFAULT_SETTINGS, SUB_FILE_CATEGORY } from './defaults.js';
import { analyze, sortUpdates, progressAt, weeklyCurve, lookaheadRows } from './calc.js';
import { uid, fmt } from './ui.js';
import { conf, saveConf, readJSON, writeJSON, purgePrivate } from './config.js';
import { gasBackend } from './backends/gas.js';
import { shrinkImage } from './pdf.js';
import { prepSitePhoto } from './photostamp.js';
import { spBackend } from './backends/sharepoint.js';
import { odBackend } from './backends/onedrive.js';
import { isOfflineError } from './net.js';

export { conf, saveConf };

const R = globalThis.PTRules;
const K_DATA = 'pt.data.v1';
const K_MAIL = 'pt.mail.v1';
const cacheKey = () => `pt.cache.${conf.mode}.v1`;
/** 1.0.35 ที่เก็บข้อมูลชั่วคราวของแท็บ (เครื่องที่ใช้ร่วมกัน) — เต็มก็ไม่เป็นไร (ดึงใหม่จากเซิร์ฟเวอร์) */
const tabCache = {
  read() { try { const v = sessionStorage.getItem(cacheKey()); return v ? JSON.parse(v) : null; } catch { return null; } },
  write(v) { try { sessionStorage.setItem(cacheKey(), JSON.stringify(v)); } catch { /* เต็ม */ } return true; },
};
const nowIso = () => new Date().toISOString();

const BACKENDS = { gas: gasBackend, sharepoint: spBackend, onedrive: odBackend };
/** ฟิลด์ที่เจ้าของโครงการเท่านั้นเปลี่ยนได้ */
const OWNER_ONLY_FIELDS = ['ownerEmail', 'ownerName', 'ownerRole', 'ownerSeat', 'members', 'rolePerms', 'workflow', 'slaWarnDays', 'slaLateDays'];
/** ลำดับกรรมการ 0 (ประธาน) – 9 ; ค่าอื่น = '' */
function seatValue(v) {
  if (v === '' || v == null || !Number.isFinite(+v)) return '';
  const n = Math.round(+v);
  return n >= 0 && n <= R.MAX_SEAT ? n : '';
}
/** ตัวเลือกโหวตที่อ้างไฟล์ตามลำดับที่แนบ (fileIdx) → รหัสไฟล์ที่อัปโหลดแล้ว */
function voteWithFiles(vote, fileIds) {
  return {
    question: vote.question || '',
    options: (vote.options || []).map((o) => ({
      label: o.label, detail: o.detail || '',
      fileId: o.fileId || (o.fileIdx != null && fileIds[o.fileIdx] ? fileIds[o.fileIdx] : ''),
    })),
  };
}
export function backendFor(mode = conf.mode) { return BACKENDS[mode] || null; }

/** 1.0.8: ตรวจปลายทางก่อนเชื่อมต่อ (กันลิงก์เชิญปลอมที่ชี้ไปเซิร์ฟเวอร์อื่นเพื่อหลอกเอารหัสเข้าสู่ระบบ) — คืนข้อความปัญหา หรือ '' ถ้าใช้ได้ */
const devHost = () => typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export function gasUrlProblem(url) {
  const u = String(url || '').trim();
  if (/^https:\/\/script\.google\.com\/(a\/macros\/[^/\s]+|macros)\/s\/[A-Za-z0-9_-]{10,}\/(exec|dev)$/.test(u)) return '';
  if (devHost() && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/[^\s]*$/.test(u)) return '';
  return 'URL ต้องเป็นเว็บแอป Google Apps Script รูปแบบ https://script.google.com/macros/s/…/exec';
}
export function spSiteProblem(site) {
  const u = String(site || '').trim();
  if (/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.sharepoint\.(com|us|de|cn)(\/[^\s]*)?$/i.test(u)) return '';
  return 'ที่อยู่ไซต์ต้องเป็น https://<ชื่อองค์กร>.sharepoint.com/sites/…';
}
export const msIdProblem = (v, what) => (/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|organizations|common|consumers|[a-z0-9-]+(\.[a-z0-9-]+)+)$/i.test(String(v || '').trim()) ? '' : `${what}ไม่ถูกต้อง`);
export async function testConnection(url, key) {
  const bad = gasUrlProblem(url);
  if (bad) throw new Error(bad);
  return gasBackend.test({ url, key });
}

const TABLES = ['projects', 'boq', 'updates', 'files', 'subs', 'reqs', 'msgs', 'meetings', 'daily', 'library'];
const emptyData = () => ({ projects: [], boq: [], updates: [], files: [], subs: [], reqs: [], msgs: [], meetings: [], daily: [], library: [], settings: {}, attend: {}, access: [], trash: [], trashBin: {}, profiles: [] });
/** 1.0.20 ตารางที่ผูกกับโครงการ (ย้ายเข้า/ออกถังขยะพร้อมโครงการ) */
const PROJECT_TABLES = ['boq', 'updates', 'files', 'subs', 'reqs', 'msgs', 'meetings', 'daily'];
/** ข้อมูลโครงการในถังขยะสำหรับหน้าผู้ดูแลระบบ */
const trashInfo = (p) => ({ id: p.id, code: p.code || '', name: p.name || '', contractor: p.contractor || '', ownerEmail: p.ownerEmail || '', ownerName: p.ownerName || '',
  deletedAt: p.deletedAt, deletedBy: p.deletedBy || '', purgeAt: R.trashPurgeAt(p.deletedAt) });
const DAILY_FILE_CATEGORY = 'รูปถ่ายความคืบหน้า';
/** 1.0.15 ไฟล์ PDF ของรายงานประจำวันเก็บในหมวดนี้ของแท็บเอกสาร */
export const DAILY_DOC_CATEGORY = 'รายงานประจำวัน/สัปดาห์';
/** "รายละเอียด<TAB>ปริมาณ หน่วย" — รูปแบบเดียวกับ vocab.joinLine (ข้อความงานที่ทำในรายงานประจำวัน) */
const joinWork = (desc, qty, unit) => {
  const d = String(desc || '').replace(/\s+/g, ' ').trim();
  const q = String(qty || '').trim();
  if (!d) return '';
  return q ? `${d}\t${q}${String(unit || '').trim() ? ` ${String(unit).trim()}` : ''}` : d;
};
/** วันที่และชั่วโมงตามเวลาประเทศไทย */
const thaiNow = () => { const d = new Date(Date.now() + 7 * 3600e3); return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() }; };
const K_READ = 'pt.read.v1';
// 1.0.18 ค่า K เมื่อไม่ได้ใช้ระบบของทีมบน Google (โหมดทดลอง / SharePoint / OneDrive): เก็บในเครื่องนี้เท่านั้น
const K_LOCAL = 'pt.k.v1';
const K_FORBID = 'ระบบค่า K ใช้ได้เฉพาะผู้ควบคุมงานและคณะกรรมการตรวจรับของโครงการนี้';
const kLocalKey = () => (backendFor()?.configured() ? `${K_LOCAL}:${backendFor().id}` : K_LOCAL);
function kLocal() {
  const db = readJSON(kLocalKey(), null);
  return db && typeof db === 'object' && !Array.isArray(db) ? { recs: db.recs && typeof db.recs === 'object' ? db.recs : {}, index: db.index && typeof db.index === 'object' ? db.index : {} } : { recs: {}, index: {} };
}
const CHAT_FILE_CATEGORY = 'ไฟล์จากห้องสนทนา';

/** แยกผลการส่งอีเมล (_mail) ออกจากระเบียน ให้อ่านได้แต่ไม่ถูกบันทึก */
function detachMail(rec, mail) {
  const m = mail !== undefined ? mail : rec?._mail;
  if (rec && '_mail' in rec) delete rec._mail;
  if (rec && m) Object.defineProperty(rec, '_mail', { value: m, enumerable: false, configurable: true });
  return rec;
}

function permError(msg = 'คุณไม่มีสิทธิ์ทำรายการนี้ในโครงการนี้') {
  const e = new Error(msg);
  e.code = 'forbidden';
  return e;
}

// ---------- IndexedDB สำหรับไฟล์ในโหมดทดลอง ----------
const idb = {
  _db: null,
  open() {
    if (!this._db) {
      this._db = new Promise((res, rej) => {
        const r = indexedDB.open('pt-files', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('blobs');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
    }
    return this._db;
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction('blobs', mode);
      const req = fn(tx.objectStore('blobs'));
      tx.oncomplete = () => res(req?.result);
      tx.onerror = () => rej(tx.error);
    });
  },
  put(k, v) { return this.run('readwrite', (s) => s.put(v, k)); },
  get(k) { return this.run('readonly', (s) => s.get(k)); },
  del(k) { return this.run('readwrite', (s) => s.delete(k)); },
  clear() { return this.run('readwrite', (s) => s.clear()); },
};

// ---------- store ----------
let version = 0;
const analysisCache = new Map();
const attendCache = new Map();
/** รูปที่อัปโหลดในเครื่องนี้ระหว่างใช้งาน (รหัสไฟล์ → Blob) — ใช้ใส่รูปในไฟล์ PDF โดยไม่ต้องดาวน์โหลดกลับ */
const blobCache = new Map();
/** 1.0.21 รูปที่แปลงเป็น data URL แล้ว (ใช้ซ้ำในแบบฟอร์ม/รายงาน/รูปย่อ) */
const photoCache = new Map();
/** 1.0.28 รูปบัญชีผู้ใช้ (อีเมล|รุ่น → data URL) · จำในแท็บนี้ (sessionStorage) ไม่ค้างในเครื่องหลังปิดแท็บ */
const avatarMem = new Map();
const AV_KEY = 'pt.av.';
let avQueue = [];
let avTimer = 0;

export const store = {
  data: emptyData(),
  meta: { rootFolderUrl: '', maxUploadMB: 25 },
  online: true,
  lastSync: null,
  /** 1.0.15 ข้อผิดพลาดล่าสุดตอนดึงข้อมูลจากระบบหลังบ้าน { message, code } */
  lastError: null,
  /** อีเมลที่ระบบสร้างในโหมดทดลอง (กล่องจดหมายจำลอง) */
  outbox: readJSON(K_MAIL, []),

  /** ตัวเชื่อมที่ใช้อยู่ (null = โหมดทดลอง) */
  get backend() { const b = backendFor(); return b && b.configured() ? b : null; },
  get cloud() { return !!this.backend; },
  get backendLabel() { return this.backend?.label || 'โหมดทดลอง'; },
  /** ชื่อที่เก็บไฟล์ สำหรับข้อความบนหน้าจอ */
  get fileHost() { return this.backend?.fileHost || 'เบราว์เซอร์'; },
  get settings() { return { ...DEFAULT_SETTINGS, ...(this.data.settings || {}) }; },
  get mode() { return this.cloud ? this.backend.id : 'local'; },
  /** ตัวเชื่อมที่แอปเขียนข้อมูลเองโดยตรง (Microsoft Graph) — ตรวจสิทธิ์ตามกฎในแอปก่อนบันทึก */
  get direct() { return this.mode === 'sharepoint' || this.mode === 'onedrive'; },
  /** การตั้งค่าอีเมลของตัวเชื่อม Microsoft ที่ใช้อยู่ */
  get msConf() { return this.mode === 'onedrive' ? conf.od : conf.sp; },

  /** Apps Script รุ่นเก่า (1.0.0) ที่ยังไม่รองรับผู้ใช้ สิทธิ์ และเรื่องขออนุมัติ */
  // 1.0.15 เซิร์ฟเวอร์รุ่น 1.0.0 = ดึงข้อมูลสำเร็จแต่ไม่มีข้อมูลผู้ใช้ (ดึงไม่สำเร็จไม่ถือว่าเป็นรุ่นเก่า)
  get legacy() { return this.mode === 'gas' && !!this.meta.loaded && !this.meta.me && !this.needLogin; },
  /** Google 1.0.1: ยังไม่ได้เข้าสู่ระบบ */
  needLogin: false,
  /** เซิร์ฟเวอร์ตรวจสิทธิ์และส่งอีเมลเอง (Google Apps Script 1.0.1 ขึ้นไป) */
  get serverRules() { return this.mode === 'gas' && !!this.meta.me; },

  /** ผู้ใช้ปัจจุบัน: { email, name, isAdmin, isExec, canCreate } */
  get me() {
    const s = this.settings;
    const admins = R.parseList(s.admins);
    if (this.mode === 'gas') {
      if (this.meta.me) return this.meta.me;
      if (this.needLogin) return { email: '', name: '', isAdmin: false, isExec: false, canCreate: false };
      return { email: R.norm(conf.email), name: conf.user, isAdmin: true, isExec: false, canCreate: true, legacy: true };
    }
    let email; let name; let isAdmin;
    if (this.mode === 'sharepoint') {
      const acc = this.backend.account?.() || null;
      email = R.norm(acc?.username || conf.email);
      name = conf.user || acc?.name || email;
      // ยังไม่กำหนดผู้ดูแลระบบ = ทุกคนเป็นผู้ดูแล (เหมือนเวอร์ชัน 1.0.0) — ผู้ที่สร้างรายการข้อมูลในไซต์จะถูกบันทึกเป็นผู้ดูแลอัตโนมัติ
      isAdmin = !admins.length || R.listHas(admins, email);
    } else if (this.mode === 'onedrive') {
      const acc = this.backend.account?.() || null;
      email = R.norm(acc?.username || conf.email);
      name = conf.user || acc?.name || email;
      // เจ้าของ OneDrive ที่เก็บโฟลเดอร์หลัก เป็นผู้ดูแลระบบเสมอ
      isAdmin = this.backend.isDriveOwner() || R.listHas(admins, email);
    } else if (conf.actAs) {
      email = R.norm(conf.actAs);
      name = this.nameOf(email) || email;
      isAdmin = R.listHas(admins, email);
    } else {
      email = R.norm(conf.email);
      name = conf.user || email;
      isAdmin = true; // เจ้าของเครื่องในโหมดทดลอง
    }
    const me = { email, name, isAdmin, isExec: R.listHas(s.executives, email) };
    me.isDept = R.isDept(s, me);
    me.canCreate = R.canCreateProject(s, me) || (!email && isAdmin);
    return me;
  },

  /** ชื่อของอีเมลนี้จากรายชื่อสมาชิกทุกโครงการ */
  nameOf(email) {
    const e = R.norm(email);
    if (!e) return '';
    for (const p of this.data.projects) {
      if (R.norm(p.ownerEmail) === e && p.ownerName) return p.ownerName;
      const m = (p.members || []).find((x) => R.norm(x.email) === e && x.name);
      if (m) return m.name;
    }
    return '';
  },

  async init({ fast = false } = {}) {
    this.fromCache = false;
    if (this.cloud) {
      // 1.0.35 เครื่องที่ใช้ร่วมกับผู้อื่น: ข้อมูลที่ดึงมาเก็บเฉพาะในแท็บนี้ (ปิดเบราว์เซอร์แล้วไม่เหลือในเครื่อง)
      if (conf.shared) { try { localStorage.removeItem(cacheKey()); } catch { /* ignore */ } }
      let cached = conf.shared ? tabCache.read() : readJSON(cacheKey());
      // 1.0.35 ข้อมูลที่เครื่องจำไว้ไม่ได้ดึงใหม่เกิน 31 วัน (นานกว่าอายุการเข้าสู่ระบบสูงสุด) → เซสชันหมดแน่นอน ไม่แสดง (แม้ออฟไลน์) และลบทิ้ง
      if (this.mode === 'gas' && cached?.at && Date.now() - Date.parse(cached.at) > 31 * 864e5) {
        cached = null;
        try { localStorage.removeItem(cacheKey()); sessionStorage.removeItem(cacheKey()); } catch { /* ignore */ }
      }
      this.data = { ...emptyData(), ...(cached?.data || {}) };
      if (cached?.meta) this.meta = { ...this.meta, ...cached.meta };
      this.cachedAt = cached?.at || '';
      this.touch();
      // 1.0.36 เปิดเร็ว (Google): มีข้อมูลที่เครื่องจำไว้และยังเข้าสู่ระบบอยู่ → แสดงจากเครื่องทันที แล้วดึงข้อมูลล่าสุดเบื้องหลัง
      // (Apps Script ตอบช้า 2–5 วินาที) — ถ้าเซสชันหมดอายุ การดึงเบื้องหลังจะขอให้เข้าสู่ระบบตามปกติ
      if (fast && this.mode === 'gas' && conf.token && cached?.meta?.me?.email && (cached.data?.projects || []).length) {
        this.fromCache = true;
        this.online = true;
        return;
      }
      try {
        await this.refresh();
      } catch (e) {
        this.online = false;
        // 1.0.23 ไม่มีสัญญาณ แต่มีข้อมูลที่เคยโหลดไว้ในเครื่องนี้ → ใช้งานแบบออฟไลน์ (ดูข้อมูลได้ · รายงานประจำวันเก็บรอส่ง)
        if (isOfflineError(e) && cached?.data && (cached.data.projects || []).length) { this.touch(); return; }
        throw e;
      }
    } else {
      this.data = { ...emptyData(), ...(readJSON(K_DATA) || {}) };
      this._purgeLocalTrash();
    }
    this.touch();
  },

  async refresh() {
    if (!this.cloud) return;
    let d;
    try { d = await this.backend.getAll(); } catch (e) {
      if (e.code !== 'login') this.lastError = { message: e.message, code: e.code || '' };
      throw e;
    }
    this.data = emptyData();
    for (const t of TABLES) this.data[t] = d[t] || [];
    this.data.settings = d.settings || {};
    this.data.attend = d.attend && typeof d.attend === 'object' && !Array.isArray(d.attend) ? d.attend : {};
    this.data.access = Array.isArray(d.access) ? d.access.filter((x) => x && typeof x === 'object' && typeof x.id === 'string') : [];
    this.meta = { rootFolderUrl: '', maxUploadMB: this.meta.maxUploadMB, ...(d.meta || {}), loaded: true };
    // 1.0.20 ถังขยะ: Google ส่งรายการมาให้ผู้ดูแลระบบ · SharePoint/OneDrive แยกจากโครงการที่มี deletedAt
    this.data.trash = Array.isArray(d.trash) ? d.trash.filter((x) => R.isPlainObj(x) && typeof x.id === 'string') : [];
    // 1.0.28 ข้อมูลบัญชีผู้ใช้ (ไม่มีรูป — ดึงรูปด้วย avatarSrc)
    this.data.profiles = Array.isArray(d.profiles) ? d.profiles.filter((x) => R.isPlainObj(x) && typeof x.email === 'string' && R.validEmail(x.email)) : [];
    if (this.direct) this._splitTrash();
    this.lastError = null;
    if (this.direct) {
      const want = !!this.data.settings.spMail;
      if (this.msConf.mail !== want) { this.msConf.mail = want; saveConf(); }
    }
    this.online = true;
    this.fromCache = false;
    this.lastSync = new Date();
    this.persist();
    this.touch();
  },

  persist() {
    const ok = this.cloud
      ? (conf.shared ? tabCache.write({ data: this.data, meta: { ...this.meta }, at: new Date().toISOString() })
        : writeJSON(cacheKey(), { data: this.data, meta: { ...this.meta }, at: new Date().toISOString() }))
      : writeJSON(K_DATA, this.data);
    if (!ok && !this.cloud) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม — ย้ายไปใช้ Google Drive หรือ SharePoint เพื่อเก็บข้อมูลได้มากขึ้น');
  },

  /** ล้างข้อมูลที่จำไว้ (เมื่อออกจากระบบ) */
  forget() {
    // 1.0.34 ออกจากระบบ/เปลี่ยนผู้ใช้: ล้างข้อความที่พิมพ์ค้างไว้ในเครื่อง (เครื่องที่ใช้ร่วมกัน)
    try { Object.keys(localStorage).filter((k) => k.startsWith('pt-fdraft:') || k.startsWith('pt.dy.draft.') || k.startsWith('pt.qr.') || k === 'pt-search-recent').forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
    // 1.0.35 ข้อมูลเฉพาะแท็บ (เครื่องที่ใช้ร่วมกับผู้อื่น): ร่าง ร่างแบบฟอร์ม ลายเซ็น คำค้นล่าสุด — ล้างทั้งหมด
    purgePrivate('session');
    this.kCache.clear();
    this.punchCache.clear();
    this.qcCache.clear();
    this.chgCache.clear();
    this.data = emptyData();
    this.meta = { rootFolderUrl: '', maxUploadMB: this.meta.maxUploadMB };
    try { localStorage.removeItem(cacheKey()); sessionStorage.removeItem(cacheKey()); } catch { /* ignore */ }
    this.touch();
  },

  touch() { version++; analysisCache.clear(); attendCache.clear(); },

  // ---------- สิทธิ์ ----------
  canView(p) {
    if (!p) return false;
    if (this.legacy) return true;
    return R.canView(p, this.me);
  },
  /** perm: editProject | editBoq | recordProgress | uploadDocs | submit | approve | manageRequired | manageMembers | transferOwner | deleteProject */
  can(pid, perm) {
    const p = typeof pid === 'object' ? pid : this.project(pid);
    if (!p) return false;
    if (this.legacy) return !['submit', 'approve', 'manageRequired', 'manageMembers', 'transferOwner'].includes(perm);
    return R.can(p, this.me, perm);
  },
  roleOf(p) {
    if (!p) return null;
    const r = R.roleOf(p, this.me.email);
    if (r) return r;
    return R.isOwner(p, this.me) && p.ownerEmail ? 'owner' : null;
  },
  /** ป้ายบทบาทของผู้ใช้ปัจจุบันในโครงการ */
  roleLabel(p) {
    const r = this.roleOf(p);
    if (r) return R.ROLES[r].label;
    if (this.me.isAdmin) return 'ผู้ดูแลระบบ';
    if (this.me.isExec) return 'ผู้บริหาร';
    return '';
  },

  // ---------- อ่านข้อมูล ----------
  project(id) { return this.data.projects.find((p) => p.id === id); },
  visibleProjects() { return this.data.projects.filter((p) => this.canView(p)); },
  boqOf(pid) {
    return this.data.boq.filter((b) => b.projectId === pid)
      .sort((a, b) => (+a.order || 0) - (+b.order || 0));
  },
  updatesOf(pid) { return sortUpdates(this.data.updates.filter((u) => u.projectId === pid)); },
  filesOf(pid) {
    // 1.0.29 ผู้รับจ้างไม่เห็นเอกสารที่ผู้ควบคุมงานออก (Google: เซิร์ฟเวอร์กรองให้แล้ว · ระบบอื่นกรองในเครื่อง)
    const p = this.project(pid);
    const see = this.mode === 'gas' || this.legacy || !p ? null : this._fileRefs();
    return this.data.files.filter((f) => f.projectId === pid && (!see || R.canSeeFileRec(f, p, this.me, see)))
      .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
  },
  _fileRefs() {
    if (this._frV === version && this._fr) return this._fr;
    const refs = { daily: Object.create(null), chat: Object.create(null) };
    for (const d of this.data.daily || []) refs.daily[d.id] = d;
    for (const m of this.data.msgs || []) for (const id of m.files || []) refs.chat[id] = m.channel;
    this._fr = refs; this._frV = version;
    return refs;
  },
  /** 1.0.29 แนบไฟล์ในห้องแผนกได้: Google Drive (Code.gs 1.0.29) และโหมดทดลอง */
  get deptFilesOn() { return !this.legacy && (this.mode === 'local' || (this.mode === 'gas' && !this.serverOutdated('1.0.29'))); },
  /** 1.0.27 ไฟล์ในคลังเอกสาร (ไม่รวมรูปทีมงาน — แสดงในแผงทีมงาน) */
  docsOf(pid) { return this.filesOf(pid).filter((f) => f.category !== R.TEAM_FILE_CATEGORY); },
  subsOf(pid) {
    return this.data.subs.filter((s) => s.projectId === pid)
      .sort((a, b) => (+b.no || 0) - (+a.no || 0));
  },
  sub(id) { return this.data.subs.find((s) => s.id === id); },
  reqsOf(pid) {
    return this.data.reqs.filter((r) => r.projectId === pid)
      .sort((a, b) => (+a.order || 0) - (+b.order || 0));
  },
  analysis(pid) {
    if (!analysisCache.has(pid)) {
      const p = this.project(pid);
      if (!p) return null;
      analysisCache.set(pid, analyze(p, this.boqOf(pid), this.updatesOf(pid), this.settings, undefined, this.attendanceOf(pid)));
    }
    return analysisCache.get(pid);
  },
  rows() { return this.visibleProjects().map((p) => ({ p, a: this.analysis(p.id) })); },
  /**
   * 1.0.15 วันที่มีคนเข้างาน (จากรายงานประจำวันทุกชนิด) — ใช้คิดรายการค่าที่พัก/ค่าเดินทางใน BOQ
   * null = โครงการยังไม่มีรายงานประจำวันเลย (ระบบใช้เวลาที่ผ่านไปของสัญญาแทน)
   */
  attendanceOf(pid) {
    if (!attendCache.has(pid)) {
      const mine = this.data.daily.filter((d) => d.projectId === pid);
      const srvMap = this.data.attend && typeof this.data.attend === 'object' ? this.data.attend : {};
      const srv = Object.prototype.hasOwnProperty.call(srvMap, pid) && Array.isArray(srvMap[pid]) ? srvMap[pid] : null;
      const local = R.attendanceDates(mine);
      let out = null;
      if (local || srv) {
        const set = new Set(local || []);
        (srv || []).forEach((x) => { if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)) set.add(x); });
        out = [...set].sort();
      }
      attendCache.set(pid, out);
    }
    return attendCache.get(pid);
  },

  /** งานของผู้ใช้ปัจจุบัน: รอพิจารณา / เรื่องที่ส่งไป / เรื่องที่ต้องแก้ไข / เอกสารใกล้ครบกำหนด */
  myQueue() {
    const me = this.me;
    const now = nowIso();
    const today = now.slice(0, 10);
    const s = this.settings;
    const out = { decide: [], mine: [], resubmit: [], reqs: [], vote: [], meetings: [], actions: [], daily: [] };
    if (this.legacy || !me.email) return out;
    // 1.0.35 รายงานประจำวันของวันนี้ที่ยังไม่ได้ทำ (ผู้ควบคุมงาน · โครงการที่อยู่ในช่วงสัญญา · เว้นวันอาทิตย์) — ใช้ทั้งหน้าหลักและงานของฉัน
    const tday = this.thaiNow().date;
    if (new Date(`${tday}T00:00:00Z`).getUTCDay() !== 0) {
      for (const p of this.visibleProjects()) {
        if (!this.can(p, 'recordProgress') || !R.projectActive(p, tday) || this.dailyAt(p.id, tday)) continue;
        if (!(R.roleOf(p, me.email) === 'supervisor' || (R.isOwner(p, me) && R.ownerActsAs(p) === 'supervisor'))) continue;
        out.daily.push({ p, last: this.dailyOf(p.id)[0]?.date || '', date: tday });
      }
    }
    // ประชุมที่กำลังจะถึงภายใน 7 วัน และงานที่มอบหมายให้ฉันที่ยังไม่เสร็จ
    const nowLocal = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16);
    const week = new Date(Date.now() + 7 * 3600e3 + 7 * 864e5).toISOString().slice(0, 16);
    for (const m of this.meetingsVisible()) {
      if (m.status === 'scheduled' && m.startAt >= nowLocal.slice(0, 10) && m.startAt <= week && (m.attendees || []).includes(me.email)) out.meetings.push(m);
      for (const a of m.actions || []) if (!a.done && a.owner === me.email) out.actions.push({ m, a });
    }
    for (const p of this.visibleProjects()) {
      const subs = this.subsOf(p.id);
      for (const sub of subs) {
        const row = { p, sub, sla: R.subSla(sub, p, s, now) };
        if (R.currentApprovers(sub, p).includes(me.email)) out.decide.push(row);
        if (R.canVote(sub, p, me) && !R.ballotOf(sub, me.email)) out.vote.push(row);
        else if (sub.vote?.status === 'open' && sub.status === 'pending' && R.canCloseVote(sub, p, me) && R.tally(sub, p).leaders.length > 1 && !R.tally(sub, p).missing.length) out.vote.push(row);
        if (R.norm(sub.submittedBy) === me.email) {
          if (sub.status === 'pending') out.mine.push(row);
          else if (R.canResubmit(sub, p, me) && !subs.some((x) => x.requiredId && x.requiredId === sub.requiredId && x.no > sub.no)) out.resubmit.push(row);
        }
      }
      if (this.roleOf(p) === 'contractor') {
        for (const req of this.reqsOf(p.id)) {
          const st = R.reqStatus(req, p, subs, today);
          if (st.state === 'none' && st.due && st.leftDays != null && st.leftDays <= 14) out.reqs.push({ p, req, st });
        }
      }
    }
    const byAge = (a, b) => b.sla.age - a.sla.age;
    out.decide.sort(byAge); out.mine.sort(byAge);
    out.reqs.sort((a, b) => a.st.leftDays - b.st.leftDays);
    return out;
  },

  /** สรุปเรื่องค้างของโครงการ: { pending, warn, late, overdueReqs } */
  pendingSummary(pid) {
    const p = this.project(pid);
    const res = { pending: 0, warn: 0, late: 0, overdueReqs: 0 };
    if (!p) return res;
    const s = this.settings;
    const now = nowIso();
    const subs = this.subsOf(pid);
    for (const sub of subs) {
      if (sub.status !== 'pending') continue;
      res.pending++;
      const t = R.subSla(sub, p, s, now).tone;
      if (t === 'late') res.late++; else if (t === 'warn') res.warn++;
    }
    const today = now.slice(0, 10);
    for (const req of this.reqsOf(pid)) if (R.reqStatus(req, p, subs, today).overdueDays > 0) res.overdueReqs++;
    return res;
  },

  // ---------- ช่วยแก้ข้อมูลในหน่วยความจำ ----------
  _upsert(table, obj) {
    const arr = this.data[table];
    const i = arr.findIndex((x) => x.id === obj.id);
    if (i >= 0) arr[i] = obj; else arr.push(obj);
  },
  _commit() {
    this.persist();
    this.touch();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pt:data'));
  },
  _need(pid, perm, msg) { if (!this.can(pid, perm)) throw permError(msg); },

  // ---------- อีเมลแจ้งเตือน (โหมดทดลอง / SharePoint) ----------
  /** 1.0.11 ข้อมูลเชื่อมต่อในลิงก์เชิญ/ลิงก์ในอีเมล — SharePoint/OneDrive ไม่มีรหัสลับ · Google มีรหัสเข้าใช้งาน (ยังต้องยืนยัน OTP) */
  connectQuery() {
    if (conf.mode === 'onedrive') {
      const ref = this.backend?.rootRef?.() || null;
      return new URLSearchParams({ od: '1', t: conf.od.tenant, c: conf.od.clientId, d: ref?.driveId || conf.od.driveId, i: ref?.itemId || conf.od.itemId, n: ref?.name || '', f: ref?.webUrl || conf.od.folder }).toString();
    }
    if (conf.mode === 'sharepoint') return new URLSearchParams({ sp: '1', t: conf.sp.tenant, c: conf.sp.clientId, s: conf.sp.site, f: conf.sp.folder, m: conf.sp.scopeMode }).toString();
    if (conf.mode === 'gas' && conf.url) return `u=${encodeURIComponent(conf.url)}&k=${encodeURIComponent(conf.key)}`;
    return '';
  },
  /** ลิงก์ของระบบที่ใส่ในอีเมล (SharePoint/OneDrive ส่งจากเครื่อง — แนบข้อมูลเชื่อมต่อให้ผู้รับที่ยังไม่เคยเปิดระบบ) */
  appUrl() {
    const base = (this.settings.appUrl || location.href).split('#')[0];
    const q = this.direct ? this.connectQuery() : '';
    return q ? `${base}#/connect?${q}` : base;
  },
  async _mail(messages) {
    const list = (messages || []).filter((m) => m && m.to && m.to.length);
    if (!list.length || this.serverRules) return { sent: 0 };
    if (this.direct) {
      if (!this.settings.spMail) return { sent: 0, skipped: true };
      let sent = 0;
      const errors = [];
      for (const m0 of list) {
        try {
          // 1.0.25 รูป S-Curve และรูปถ่ายแนบแบบ inline
          let m = m0;
          if (m0.inline?.length) { const r = await this._inlineResolve(m0); const { inline, ...rest } = m0; m = { ...rest, html: r.html, images: r.images }; }
          await this.backend.sendMail(m); sent += m.to.length;
        } catch (e) { errors.push(e.message); }
      }
      if (errors.length) {
        const e = new Error(`บันทึกแล้ว แต่ส่งอีเมลแจ้งเตือนไม่สำเร็จ: ${errors[0]}`);
        e.code = 'mail_failed';
        throw e;
      }
      return { sent };
    }
    // โหมดทดลอง: เก็บไว้ในกล่องจดหมายจำลอง
    const me = this.me;
    for (const m0 of list) {
      let m = m0;
      if (m0.inline?.length) { const r = await this._inlineResolve(m0, { budget: 1.2 * 1048576 }).catch(() => null); const { inline, ...rest } = m0; m = { ...rest, html: r ? R.inlineToSrc(r.html, r.map) : m0.html, images: r ? r.images.length : 0 }; }
      this.outbox.unshift({ id: uid('M'), at: nowIso(), from: me.email, fromName: me.name, ...m });
    }
    // 1.0.25 เก็บรูปไว้เฉพาะอีเมลล่าสุด 5 ฉบับ (กันพื้นที่เก็บข้อมูลของเบราว์เซอร์เต็ม)
    this.outbox = this.outbox.slice(0, 200).map((x, i) => (i >= 5 && /src="data:image/.test(x.html || '') ? { ...x, html: x.html.replace(/<img[^>]+src="data:image[^"]*"[^>]*>/g, '<span style="color:#737D90">[รูปภาพ]</span>') } : x));
    writeJSON(K_MAIL, this.outbox);
    return { sent: list.reduce((n, m) => n + m.to.length, 0), simulated: true };
  },
  clearOutbox() { this.outbox = []; writeJSON(K_MAIL, []); },

  subMails(p, event, sub) {
    return R.mailPlan(p, event, sub, this.me, this.appUrl(), this.settings);
  },

  // ---------- โครงการ ----------
  async saveProject(p, { invite = true } = {}) {
    const me = this.me;
    const old = p.id ? this.project(p.id) : null;
    if (old) {
      if (!this.can(old, 'editProject') && !this.can(old, 'manageMembers')) throw permError('คุณไม่มีสิทธิ์แก้ไขข้อมูลโครงการนี้');
    } else if (!this.legacy && !me.canCreate) throw permError('บัญชีนี้ยังไม่ได้รับสิทธิ์สร้างโครงการ — ติดต่อผู้ดูแลระบบ');
    const rec = { ...p };
    rec.qcTpl = old ? (old.qcTpl || []) : R.cleanQcTpl(rec.qcTpl); // 1.0.40 แก้ผ่าน qcTplSave เท่านั้น
    // 1.0.31 ผู้สร้างโครงการ (ใช้กับสิทธิ์ลบโครงการ) — กำหนดตอนสร้างเท่านั้น
    if (old) rec.createdByEmail = old.createdByEmail || ''; else if (me.email) rec.createdByEmail = R.norm(me.email);
    if (!old && !this.legacy && !this.serverRules) {
      rec.ownerEmail = rec.ownerEmail || me.email;
      rec.ownerName = rec.ownerName || me.name;
      rec.members = rec.members || [];
    }
    if (this.mode === 'gas' && !me.isAdmin) { // เปลี่ยนโฟลเดอร์ Drive ได้เฉพาะผู้ดูแลระบบ (เซิร์ฟเวอร์ตรวจซ้ำ)
      if (old) { rec.folderId = old.folderId; rec.folderUrl = old.folderUrl; } else { rec.folderId = ''; rec.folderUrl = ''; }
    }
    // เฉพาะเจ้าของโครงการเปลี่ยนสมาชิก สิทธิ์ และขั้นตอนพิจารณาได้
    if (old && !this.legacy && !R.isOwner(old, me)) {
      for (const k of OWNER_ONLY_FIELDS) {
        if (old[k] === undefined) delete rec[k]; else rec[k] = old[k];
      }
    } else if (Array.isArray(rec.members)) {
      // 1.0.8: อีเมลต้องถูกต้อง ไม่ซ้ำ ลำดับกรรมการไม่ซ้ำ (กฎเดียวกับเซิร์ฟเวอร์)
      rec.members = R.cleanMembers(rec.members, rec.ownerEmail || old?.ownerEmail);
    }
    R.checkProject(rec);
    let saved;
    if (this.cloud) {
      saved = detachMail(await this.backend.saveProject(rec, { invite, by: me.name }));
    } else {
      const now = nowIso();
      saved = {
        ...rec,
        id: rec.id || uid('P'),
        createdAt: old?.createdAt || now,
        createdBy: old?.createdBy || me.name,
        createdByEmail: old ? (old.createdByEmail || '') : R.norm(me.email || ''),
        updatedAt: now,
      };
    }
    this._upsert('projects', saved);
    this._commit();
    // แจ้งสมาชิกที่ได้รับแต่งตั้งใหม่
    if (invite && !this.serverRules && !this.legacy) {
      const before = new Set(R.members(old || {}).map((m) => m.email));
      const added = R.members(saved).filter((m) => m.role !== 'owner' && !before.has(m.email));
      if (added.length) {
        const mail = await this._mail(added.map((m) => ({ to: [m.email], kind: 'invite', event: 'invite', ...R.inviteEmail(saved, m, me, this.appUrl(), this.mode) })))
          .catch((e) => ({ error: e.message }));
        detachMail(saved, mail);
      }
    }
    return saved;
  },

  // ---------- 1.0.27 ทีมงานโครงการ ----------
  teamOf(pid) { const p = this.project(pid); return p ? R.teamOf(p) : []; },
  teamRights(pid) { const p = this.project(pid); return p && !this.legacy ? R.teamRights(p, this.me) : {}; },
  teamFile(id) { return id ? this.data.files.find((f) => f.id === id && f.category === R.TEAM_FILE_CATEGORY) || null : null; },
  /** รูปทีมงาน: ย่อเหลือไม่เกิน 480 จุด (JPEG) ก่อนอัปโหลด */
  async uploadTeamPhoto(pid, file) {
    if (!/^image\//.test(file?.type || '')) throw new Error('เลือกไฟล์รูปภาพ (JPG/PNG)');
    if (this.mode === 'gas' && this.serverOutdated('1.0.27')) throw new Error('เพิ่มรูปทีมงานได้หลังอัปเดต Code.gs เป็น 1.0.27');
    const url = await shrinkImage(file, 480);
    // data URL → ไฟล์ (ไม่ใช้ fetch — CSP ของแอปไม่อนุญาต data:)
    const mt = /^data:(image\/[\w.+-]+);base64,(.*)$/.exec(url || '');
    if (!mt) throw new Error('เปิดรูปนี้ไม่ได้ — ลองไฟล์ JPG/PNG อื่น');
    const bin = atob(mt[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const type = /png/.test(mt[1]) ? 'image/png' : 'image/jpeg';
    const f = new File([bytes], `team-${Date.now()}.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
    return this.uploadFile(pid, R.TEAM_FILE_CATEGORY, f, { team: true, note: 'รูปทีมงานโครงการ' });
  },
  // ---------- 1.0.28 รูปและข้อมูลของบัญชีผู้ใช้ ----------
  /** ใช้ได้: Google Drive (Code.gs 1.0.28 ขึ้นไป) และโหมดทดลอง · SharePoint/OneDrive ยังไม่รองรับ */
  get profilesOn() { return !this.legacy && (this.mode === 'local' || (this.mode === 'gas' && !this.serverOutdated('1.0.28'))); },
  profileOf(email) {
    const e = R.norm(email);
    if (!e) return null;
    // 1.0.44 ดัชนีตามอีเมล (หน้าที่ถามซ้ำหลายพันครั้ง เช่น ปฏิทิน/งานของฉัน) — สร้างใหม่เมื่อรายการเปลี่ยน
    const list = this.data.profiles || [];
    if (!this._pfIdx || this._pfIdx.list !== list || this._pfIdx.n !== list.length) {
      const m = new Map();
      for (const x of list) { const k = R.norm(x.email); if (k && !m.has(k)) m.set(k, x); }
      this._pfIdx = { list, n: list.length, m };
    }
    return this._pfIdx.m.get(e) || null;
  },
  /** ชื่อที่รู้จักของอีเมล (บัญชี › สมาชิกโครงการ) */
  personName(email) { return this.profileOf(email)?.name || this.nameOf?.(email) || ''; },
  /** รูปของบัญชี (data URL) หรือ '' — รวมคำขอหลายรูปเป็นครั้งเดียว */
  async avatarSrc(email) {
    const e = R.norm(email);
    const pf = this.profileOf(e);
    if (!pf || !pf.v || !this.profilesOn) return '';
    if (this.mode === 'local') return R.validProfilePhoto(pf.photo) ? pf.photo : '';
    const k = `${e}|${pf.v}`;
    if (avatarMem.has(k)) return avatarMem.get(k);
    try {
      const c = JSON.parse(sessionStorage.getItem(AV_KEY + e) || 'null');
      if (c && c.v === pf.v && R.validProfilePhoto(c.url)) { avatarMem.set(k, c.url); return c.url; }
    } catch { /* ไม่มีแคช */ }
    return new Promise((res) => {
      avQueue.push({ e, v: pf.v, res });
      clearTimeout(avTimer);
      avTimer = setTimeout(() => this._flushAvatars(), 30);
    });
  },
  async _flushAvatars() {
    const q = avQueue; avQueue = [];
    const want = [...new Set(q.map((x) => x.e))];
    const got = {};
    for (let i = 0; i < want.length; i += 80) {
      try {
        const r = await this.backend.avatars(want.slice(i, i + 80));
        for (const x of r?.list || []) {
          if (!R.validProfilePhoto(x.photo)) continue;
          got[R.norm(x.email)] = x;
          avatarMem.set(`${R.norm(x.email)}|${x.v}`, x.photo);
          try { sessionStorage.setItem(AV_KEY + R.norm(x.email), JSON.stringify({ v: x.v, url: x.photo })); } catch { /* เต็ม */ }
        }
      } catch { /* แสดงอักษรย่อแทน */ }
    }
    for (const x of q) x.res(got[x.e] ? got[x.e].photo : '');
  },
  /** บันทึกรูป/ตำแหน่ง/หน่วยงาน/โทรศัพท์ — photo: undefined = คงเดิม · '' = เอารูปออก */
  /** 1.0.44 สถานะไม่อยู่ที่มีผลวันนี้ของอีเมลนี้ (หรือ null) */
  awayOf(email) {
    if (!email) return null;
    return R.awayNow(this.profileOf(email)?.away, this.thaiNow().date);
  },
  /** ตั้งสถานะไม่อยู่ได้ (Google: Code.gs 1.0.44 ขึ้นไป) */
  get awayOn() { return this.profilesOn && (this.mode === 'local' || !this.serverOutdated('1.0.44')); },
  /** ตั้ง/ยกเลิกสถานะไม่อยู่ของตัวเอง — away = { from, until, note, backup } หรือ null */
  async setAway(away) {
    if (!this.awayOn) throw new Error('ตั้งสถานะไม่อยู่ได้หลังอัปเดต Code.gs เป็น 1.0.44');
    const pf = this.profileOf(this.me.email) || {};
    const a = R.cleanAway(away, this.thaiNow().date, this.me.email);
    return this.saveProfile({ email: this.me.email, title: pf.title || '', org: pf.org || '', phone: pf.phone || '', away: a });
  },
  async saveProfile(input) {
    const x = R.cleanProfile(input);
    if (!R.canEditProfile(this.me, x.email)) throw permError('แก้รูปและข้อมูลได้เฉพาะบัญชีของตัวเอง (ผู้ดูแลระบบแก้ได้ทุกบัญชี)');
    if (!this.profilesOn) throw new Error(this.mode === 'gas' ? 'ตั้งรูปบัญชีได้หลังอัปเดต Code.gs เป็น 1.0.28' : 'ระบบ SharePoint/OneDrive ยังไม่รองรับรูปบัญชีผู้ใช้ — ใช้รูปทีมงานของโครงการแทน');
    const list = (this.data.profiles || []).filter((p) => R.norm(p.email) !== x.email);
    const old = this.profileOf(x.email) || {};
    let rec;
    if (this.mode === 'gas') {
      rec = await this.backend.saveProfile(x);
      if (x.photo) { avatarMem.set(`${x.email}|${rec.v}`, x.photo); try { sessionStorage.setItem(AV_KEY + x.email, JSON.stringify({ v: rec.v, url: x.photo })); } catch { /* เต็ม */ } }
      if (x.photo === '') try { sessionStorage.removeItem(AV_KEY + x.email); } catch { /* ignore */ }
    } else {
      const photo = x.photo === undefined ? old.photo || '' : x.photo;
      if (x.away !== undefined) x.away = R.cleanAway(x.away, this.thaiNow().date, x.email);
      if (x.away) { const o = old.away; x.away.at = o?.at && ['from', 'until', 'note', 'backup'].every((k) => String(o[k] || '') === String(x.away[k] || '')) ? o.at : nowIso(); }
      rec = { email: x.email, name: old.name || this.nameOf?.(x.email) || '', title: x.title, org: x.org, phone: x.phone, photo, v: photo ? (x.photo ? String(Date.now()) : old.v) : '', away: x.away !== undefined ? x.away : old.away || null, updatedAt: nowIso(), updatedBy: this.me.email };
    }
    this.data.profiles = [...list, { ...old, ...rec }];
    this.persist();
    this.touch();
    return rec;
  },
  /** หลังบ้าน: ทุกบัญชี (ผู้ดูแลระบบ) — Google: ถามเซิร์ฟเวอร์ · โหมดทดลอง: จากสมาชิกโครงการ ค่ากลาง และข้อมูลบัญชี */
  async accounts() {
    if (!this.me.isAdmin && this.cloud) throw permError('ดูรายชื่อบัญชีทั้งหมดได้เฉพาะผู้ดูแลระบบ');
    if (this.mode === 'gas') return (await this.backend.accounts()).list || [];
    const by = {};
    const get = (email) => {
      const e = R.norm(email);
      if (!R.validEmail(e)) return null;
      by[e] ||= { email: e, name: '', lastLoginAt: '', createdAt: '', user: false, admin: false, exec: false, dept: false, creator: false, projects: [], title: '', org: '', phone: '', v: '' };
      return by[e];
    };
    const me = get(this.me.email || conf.email);
    if (me) { me.user = true; me.name = this.me.name || conf.user || ''; }
    for (const p of this.data.projects) {
      if (p.deletedAt) continue;
      for (const m of R.members(p)) { const a = get(m.email); if (a) { a.name ||= m.name; a.projects.push({ id: p.id, code: p.code || '', name: p.name || '', role: m.role }); } }
      for (const t of R.teamRaw(p)) if (t.role === 'helper' && t.email) { const a = get(t.email); if (a) { a.name ||= t.name; a.projects.push({ id: p.id, code: p.code || '', name: p.name || '', role: 'helper' }); } }
    }
    const S = this.settings;
    R.parseList(S.admins).forEach((e) => { const a = get(e); if (a) a.admin = true; });
    R.parseList(S.executives).forEach((e) => { const a = get(e); if (a) a.exec = true; });
    R.parseList(S.deptMembers).forEach((e) => { if (e[0] !== '@') { const a = get(e); if (a) a.dept = true; } });
    R.parseList(S.projectCreators).forEach((e) => { if (e[0] !== '@') { const a = get(e); if (a) a.creator = true; } });
    for (const x of this.data.profiles || []) { const a = get(x.email); if (a) Object.assign(a, { title: x.title || '', org: x.org || '', phone: x.phone || '', v: x.v || '', away: x.away || null }); }
    return Object.values(by).sort((a, b) => b.user - a.user || a.email.localeCompare(b.email));
  },
  /** บันทึกทีมงาน — สิทธิ์ตาม R.teamRights (เซิร์ฟเวอร์ตรวจซ้ำ) */
  async saveTeam(pid, team) {
    const p = this.project(pid);
    const rights = this.teamRights(pid);
    if (!rights.full && !rights.helpers && !rights.self) throw permError('คุณไม่มีสิทธิ์แก้ไขทีมงานของโครงการนี้');
    if (this.mode === 'gas') {
      if (this.serverOutdated('1.0.27')) throw new Error('แก้ทีมงานได้หลังอัปเดต Code.gs เป็น 1.0.27');
      const r = await this.backend.saveTeam(pid, team);
      this._upsert('projects', { ...p, team: r.team, updatedAt: r.updatedAt });
      this._commit();
      return r.team;
    }
    const photos = Object.fromEntries(this.data.files.filter((f) => f.projectId === pid && f.category === R.TEAM_FILE_CATEGORY).map((f) => [f.id, true]));
    const next = R.cleanTeam(team, photos, () => uid('T'));
    const err = R.teamDiffAllowed(R.teamRaw(p), next, rights, this.me);
    if (err) throw permError(err);
    let rec = { ...p, team: next, updatedAt: nowIso() };
    if (this.cloud) rec = { ...rec, ...(await this.backend.saveProject(rec, { invite: false, by: this.me.name })), team: next };
    this._upsert('projects', rec);
    this._commit();
    return next;
  },
  /** รูปความคืบหน้าล่าสุดของโครงการ (สำหรับรายงานผู้บริหาร) — รูปจากรายงานประจำวัน/บันทึกความคืบหน้าก่อน ไม่รวมรูปทีมงาน/ห้องสนทนา */
  progressPhotos(pid, n = 3) {
    const imgs = this.filesOf(pid).filter((f) => (/^image\//.test(f.mime || '') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name || '')) && f.category !== R.TEAM_FILE_CATEGORY && f.category !== CHAT_FILE_CATEGORY && !f.subId);
    const prog = imgs.filter((f) => f.category === DAILY_FILE_CATEGORY || f.updateId);
    return [...prog, ...imgs.filter((f) => !prog.includes(f))].slice(0, Math.max(0, n));
  },

  /** 1.0.27 ตั้งค่าอีเมลรายงานประจำวัน/สัปดาห์ของโครงการ (ว่าง = ใช้ค่าเริ่มต้นของระบบ) — เจ้าของโครงการหรือผู้ดูแลระบบ */
  canEditProjectMail(pid) {
    const p = this.project(pid);
    return !!p && !this.legacy && (R.isOwner(p, this.me) || !!this.me.isAdmin);
  },
  async saveProjectMail(pid, rules) {
    const p = this.project(pid);
    if (!this.canEditProjectMail(pid)) throw permError('เฉพาะเจ้าของโครงการหรือผู้ดูแลระบบเท่านั้นที่ตั้งค่าอีเมลของโครงการได้');
    if (this.serverRules && this.serverOutdated('1.0.27')) throw new Error('ตั้งค่าอีเมลแยกรายโครงการได้หลังอัปเดต Code.gs เป็น 1.0.27');
    const mailRules = R.cleanProjectMailRules(rules);
    return this.saveProject({ ...p, mailRules }, { invite: false });
  },

  /** บันทึกสมาชิก สิทธิ์ และขั้นตอนพิจารณา (เฉพาะเจ้าของโครงการ) */
  async saveMembers(pid, patch, opts = {}) {
    const p = this.project(pid);
    if (!this.can(p, 'manageMembers')) throw permError('เฉพาะเจ้าของโครงการเท่านั้นที่แต่งตั้งหรือถอดถอนสมาชิกได้');
    const members = (patch.members || p.members || []).map((m) => {
      const role = R.ROLES[m.role] && m.role !== 'owner' ? m.role : 'viewer';
      const rec = {
        email: R.norm(m.email), name: String(m.name || '').trim(), role,
        notify: R.NOTIFY[m.notify] ? m.notify : (R.DEFAULT_NOTIFY[role] || 'mine'),
      };
      const seat = seatValue(m.seat);
      if (role === 'committee' && seat !== '') rec.seat = seat;
      return rec;
    });
    const seen = new Set();
    const seats = new Map();
    const ownerRole = patch.ownerRole || p.ownerRole;
    const ownerSeat = ownerRole === 'committee' ? seatValue(patch.ownerSeat ?? p.ownerSeat) : '';
    if (ownerSeat !== '') seats.set(ownerSeat, R.norm(p.ownerEmail));
    for (const m of members) {
      if (!R.validEmail(m.email)) throw new Error(`อีเมล "${m.email || '(ว่าง)'}" ไม่ถูกต้อง`);
      if (seen.has(m.email)) throw new Error(`อีเมล ${m.email} ซ้ำกัน`);
      if (m.email === R.norm(p.ownerEmail)) throw new Error(`${m.email} เป็นเจ้าของโครงการอยู่แล้ว`);
      seen.add(m.email);
      if (m.seat !== undefined) {
        if (seats.has(m.seat)) throw new Error(`ลำดับ "${R.seatLabel(m.seat)}" ถูกกำหนดให้มากกว่า 1 คน`);
        seats.set(m.seat, m.email);
      }
    }
    return this.saveProject({ ...p, ...patch, ownerSeat, members }, opts);
  },

  async transferOwner(pid, email) {
    const p = this.project(pid);
    if (!this.can(p, 'transferOwner')) throw permError('เฉพาะเจ้าของโครงการหรือผู้ดูแลระบบเท่านั้นที่โอนความเป็นเจ้าของได้');
    const e = R.norm(email);
    if (!R.validEmail(e)) throw new Error('อีเมลไม่ถูกต้อง');
    let saved;
    if (this.serverRules) {
      saved = await this.backend.transferOwner(pid, e);
    } else {
      const target = (p.members || []).find((m) => R.norm(m.email) === e);
      const members = (p.members || []).filter((m) => R.norm(m.email) !== e);
      if (p.ownerEmail && R.norm(p.ownerEmail) !== e) {
        members.push({ email: R.norm(p.ownerEmail), name: p.ownerName || '', role: 'supervisor', notify: 'all' });
      }
      const next = { ...p, ownerEmail: e, ownerName: target?.name || this.nameOf(e) || '', members };
      saved = this.cloud ? await this.backend.saveProject(next, { invite: false }) : { ...next, updatedAt: nowIso() };
    }
    this._upsert('projects', saved);
    this._commit();
    return saved;
  },

  // ---------- 1.0.20 ลบโครงการ = ย้ายเข้าถังขยะ (ผู้ใช้ไม่เห็นทันที · ผู้ดูแลระบบกู้คืนได้ภายใน 3 วัน · เกินนั้นลบถาวร) ----------
  /** ระบบที่ใช้อยู่รองรับถังขยะ (Google ต้องเป็น Code.gs 1.0.20 ขึ้นไป — รุ่นเก่าลบถาวรทันที) */
  get trashOn() { return this.mode !== 'gas' || (!this.legacy && !this.serverOutdated('1.0.20')); },
  /** ผู้ดูแลระบบ (โหมดทดลอง = เจ้าของเครื่อง) เห็นและกู้คืนถังขยะได้ */
  get canTrash() { return !this.cloud || !!this.me.isAdmin; },
  get trash() { return this.canTrash ? (this.data.trash || []) : []; },
  async deleteProject(id) {
    this._need(id, 'deleteProject', 'เฉพาะเจ้าของโครงการ ผู้สร้างโครงการ หรือผู้ดูแลระบบเท่านั้นที่ลบโครงการได้');
    const p = this.project(id);
    const me = this.me;
    const by = (me.name && me.name !== me.email && me.email ? `${me.name} (${me.email})` : me.email || me.name || conf.user || '').slice(0, 200);
    let at = nowIso();
    const soft = this.trashOn;
    if (this.mode === 'gas') { const r = await this.backend.deleteProject(id); if (r?.deletedAt) at = r.deletedAt; }
    else if (this.cloud) await this.backend.saveProject({ ...p, deletedAt: at, deletedBy: by }, { invite: false });
    else {
      // โหมดทดลอง: เก็บโครงการและข้อมูลที่ผูกไว้ทั้งชุด (ไฟล์ในเบราว์เซอร์ยังไม่ลบจนกว่าจะลบถาวร)
      const rows = {};
      for (const t of PROJECT_TABLES) rows[t] = this.data[t].filter((x) => x.projectId === id);
      const db = kLocal();
      this.data.trashBin = { ...(this.data.trashBin || {}), [id]: { project: { ...p, deletedAt: at, deletedBy: by }, rows, k: db.recs[id] || null } };
      if (db.recs[id]) { delete db.recs[id]; writeJSON(kLocalKey(), db); }
    }
    this.data.projects = this.data.projects.filter((x) => x.id !== id);
    for (const t of PROJECT_TABLES) this.data[t] = this.data[t].filter((x) => x.projectId !== id);
    this.kCache.delete(id);
    this.punchCache.delete(id);
    this.qcCache.delete(id);
    this.chgCache.delete(id);
    if (soft && this.canTrash) {
      const info = { ...trashInfo({ ...p, deletedAt: at, deletedBy: by }), ...(this.direct ? { project: { ...p, deletedAt: at, deletedBy: by } } : {}) };
      this.data.trash = [info, ...(this.data.trash || []).filter((x) => x.id !== id)];
    }
    this._commit();
    return { soft, purgeAt: soft ? R.trashPurgeAt(at) : '' };
  },
  /** กู้คืนจากถังขยะ (ผู้ดูแลระบบ) */
  async restoreProject(id) {
    if (!this.canTrash) throw permError('เฉพาะผู้ดูแลระบบเท่านั้นที่กู้คืนโครงการได้');
    const t = (this.data.trash || []).find((x) => x.id === id);
    if (!t) throw new Error('ไม่พบโครงการนี้ในถังขยะ');
    if (R.trashExpired(t.deletedAt)) { await this.purgeProject(id).catch(() => {}); throw new Error('เกิน 3 วันแล้ว — โครงการนี้ถูกลบถาวร'); }
    if (this.mode === 'gas') { await this.backend.restoreProject(id); await this.refresh(); return; }
    if (this.cloud) {
      if (!t.project) throw new Error('ไม่พบข้อมูลโครงการ — กดรีเฟรชแล้วลองใหม่');
      await this.backend.saveProject({ ...t.project, deletedAt: '', deletedBy: '' }, { invite: false });
      await this.refresh();
      return;
    }
    const b = (this.data.trashBin || {})[id];
    if (!b) throw new Error('ไม่พบข้อมูลโครงการในถังขยะ');
    this.data.projects.push({ ...b.project, deletedAt: '', deletedBy: '', updatedAt: nowIso() });
    for (const tb of PROJECT_TABLES) this.data[tb].push(...(b.rows?.[tb] || []));
    if (b.k) { const db = kLocal(); db.recs[id] = b.k; writeJSON(kLocalKey(), db); }
    const bin = { ...this.data.trashBin }; delete bin[id]; this.data.trashBin = bin;
    this.data.trash = this.data.trash.filter((x) => x.id !== id);
    this._commit();
  },
  /** ลบถาวรทันที (ผู้ดูแลระบบ) */
  async purgeProject(id) {
    if (!this.canTrash) throw permError('เฉพาะผู้ดูแลระบบเท่านั้นที่ลบโครงการถาวรได้');
    if (this.mode === 'gas') await this.backend.purgeProject(id);
    else if (this.cloud) await this.backend.deleteProject(id);
    else {
      const b = (this.data.trashBin || {})[id];
      for (const f of b?.rows?.files || []) idb.del(f.id).catch(() => {});
      const bin = { ...this.data.trashBin }; delete bin[id]; this.data.trashBin = bin;
    }
    this.data.trash = (this.data.trash || []).filter((x) => x.id !== id);
    this._commit();
  },
  /** SharePoint/OneDrive: แยกโครงการที่ถูกลบออกจากข้อมูล (ผู้ใช้ไม่เห็น) · เครื่องของผู้ดูแลระบบลบถาวรเมื่อเกิน 3 วัน */
  _splitTrash() {
    const dead = this.data.projects.filter((p) => p.deletedAt);
    if (!dead.length) return;
    const ids = new Set(dead.map((p) => p.id));
    this.data.projects = this.data.projects.filter((p) => !p.deletedAt);
    for (const t of PROJECT_TABLES) this.data[t] = this.data[t].filter((x) => !ids.has(x.projectId));
    const admin = !!this.me.isAdmin;
    this.data.trash = admin ? dead.filter((p) => !R.trashExpired(p.deletedAt)).map((p) => ({ ...trashInfo(p), project: p })) : [];
    if (admin) for (const p of dead.filter((x) => R.trashExpired(x.deletedAt))) this.backend.deleteProject(p.id).catch(() => {});
  },
  /** โหมดทดลอง: ลบถาวรชุดที่เกิน 3 วัน */
  _purgeLocalTrash() {
    const bin = this.data.trashBin || {};
    const gone = Object.keys(bin).filter((id) => !bin[id]?.project || R.trashExpired(bin[id].project.deletedAt));
    if (!gone.length) return;
    for (const id of gone) { for (const f of bin[id]?.rows?.files || []) idb.del(f.id).catch(() => {}); delete bin[id]; }
    this.data.trashBin = { ...bin };
    this.data.trash = (this.data.trash || []).filter((x) => !gone.includes(x.id));
    try { this.persist(); } catch { /* ignore */ }
  },

  // ---------- 1.0.18 ค่า K (ข้อมูลภายใน: เจ้าของโครงการ ผู้ควบคุมงาน คณะกรรมการตรวจรับ) ----------
  /** ข้อมูลที่ดึงมาแล้ว (ในหน่วยความจำเท่านั้น ไม่เก็บลงเครื่อง — ล้างเมื่อออกจากระบบ) */
  kCache: new Map(),
  punchCache: new Map(),
  qcCache: new Map(),
  chgCache: new Map(),
  canK(pid) {
    const p = typeof pid === 'object' ? pid : this.project(pid);
    if (!p || this.legacy) return false;
    return R.canK(p, this.me);
  },
  /** ที่เก็บข้อมูลค่า K: server = ระบบของทีมบน Google (เซิร์ฟเวอร์ตรวจสิทธิ์ทุกครั้ง) · device = เบราว์เซอร์เครื่องนี้ */
  get kWhere() { return this.mode === 'gas' ? 'server' : 'device'; },
  // ---------- 1.0.37 รายการแก้ไขงาน (Punch list) — Google: ดึงเมื่อเปิดแท็บ · โหมดทดลอง: เก็บในเบราว์เซอร์ ----------
  punchSupported() { return this.mode === 'gas' ? !this.legacy && !this.serverOutdated('1.0.37') : !this.cloud; },
  canPunchInspect(pid) { return R.canPunchInspect(this.project(pid), this.me); },
  canPunchFix(pid) { return R.canPunchFix(this.project(pid), this.me); },
  _punchLocal() { const k = `pt.punch:${backendFor()?.configured() ? backendFor().id : 'local'}`; const db = readJSON(k, {}); return { k, db: db && typeof db === 'object' ? db : {} }; },
  async punchLoad(pid, { fresh = false } = {}) {
    const p = this.project(pid);
    if (!R.canView(p, this.me)) throw permError('คุณไม่มีสิทธิ์ดูโครงการนี้');
    if (!this.punchSupported()) throw new Error('รายการแก้ไขงานใช้ได้กับระบบหลังบ้าน Google และโหมดทดลอง');
    if (!fresh && this.punchCache.has(pid)) return this.punchCache.get(pid);
    let items;
    if (this.mode === 'gas') {
      this._assertNewServer('1.0.37', 'รายการแก้ไขงาน');
      items = (await this.backend.punchList(pid)).items || [];
    } else items = Object.values(this._punchLocal().db).filter((r) => r && r.projectId === pid);
    items.sort((a, b) => (+b.no || 0) - (+a.no || 0));
    this.punchCache.set(pid, items);
    return items;
  },
  async punchSave(pid, item) {
    const p = this.project(pid);
    const list = await this.punchLoad(pid);
    const old = item.id ? list.find((x) => x.id === item.id) : null;
    let rec;
    if (this.mode === 'gas') rec = await this.backend.punchSave(pid, item);
    else {
      const { k, db } = this._punchLocal();
      const cur = old ? db[old.id] || old : null;
      rec = R.cleanPunch({ ...item }, p, this.me, nowIso(), cur, Object.values(db));
      if (!cur) rec.id = uid('Q');
      db[rec.id] = rec;
      if (!writeJSON(k, db)) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม');
    }
    const next = list.filter((x) => x.id !== rec.id).concat(rec).sort((a, b) => (+b.no || 0) - (+a.no || 0));
    this.punchCache.set(pid, next);
    this._pmine = null;
    return rec;
  },
  // ---------- 1.0.39 แบบตรวจงาน (QC) — Google: ดึงเมื่อเปิดแท็บ · โหมดทดลอง: เก็บในเบราว์เซอร์ ----------
  qcSupported() { return this.mode === 'gas' ? !this.legacy && !this.serverOutdated('1.0.39') : !this.cloud; },
  /** 1.0.40 คำขอตรวจงานจากผู้รับจ้าง (ต้องใช้ Code.gs 1.0.40) */
  qcRequestSupported() { return this.mode === 'gas' ? !this.legacy && !this.serverOutdated('1.0.40') : !this.cloud; },
  _qcLocal() { const k = `pt.qc:${backendFor()?.configured() ? backendFor().id : 'local'}`; const db = readJSON(k, {}); return { k, db: db && typeof db === 'object' ? db : {} }; },
  async qcLoad(pid, { fresh = false } = {}) {
    const p = this.project(pid);
    if (!R.canView(p, this.me)) throw permError('คุณไม่มีสิทธิ์ดูโครงการนี้');
    if (!this.qcSupported()) throw new Error('แบบตรวจงานใช้ได้กับระบบหลังบ้าน Google (Code.gs 1.0.39) และโหมดทดลอง');
    if (!fresh && this.qcCache.has(pid)) return this.qcCache.get(pid);
    const items = this.mode === 'gas' ? ((await this.backend.qcList(pid)).items || []) : Object.values(this._qcLocal().db).filter((r) => r && r.projectId === pid);
    items.sort((a, b) => (+b.no || 0) - (+a.no || 0));
    this.qcCache.set(pid, items);
    return items;
  },
  async qcSave(pid, item) {
    const p = this.project(pid);
    const list = await this.qcLoad(pid);
    let rec;
    if (this.mode === 'gas') rec = await this.backend.qcSave(pid, item);
    else {
      const { k, db } = this._qcLocal();
      const cur = item.id ? db[item.id] || list.find((x) => x.id === item.id) : null;
      if (item.id && !cur) throw new Error('ไม่พบแบบตรวจงานนี้ (อาจถูกลบไปแล้ว)');
      rec = R.cleanInspection({ ...item }, p, this.me, nowIso(), cur, Object.values(db));
      if (!cur) rec.id = uid('C');
      db[rec.id] = rec;
      if (!writeJSON(k, db)) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม');
    }
    this.qcCache.set(pid, list.filter((x) => x.id !== rec.id).concat(rec).sort((a, b) => (+b.no || 0) - (+a.no || 0)));
    this._pmine = null;
    return rec;
  },
  async qcDelete(pid, id) {
    const cur = (this.qcCache.get(pid) || []).find((x) => x.id === id);
    const ownReq = cur && cur.status === 'request' && R.norm(cur.createdByEmail) === R.norm(this.me?.email);
    if (!ownReq && !this.canPunchInspect(pid)) throw permError('ลบแบบตรวจงานได้เฉพาะผู้ควบคุมงาน คณะกรรมการตรวจรับ และเจ้าของโครงการ');
    if (this.mode === 'gas') await this.backend.qcDelete(id);
    else { const { k, db } = this._qcLocal(); delete db[id]; writeJSON(k, db); }
    this.qcCache.set(pid, (this.qcCache.get(pid) || []).filter((x) => x.id !== id));
    this._pmine = null;
  },
  // ---------- 1.0.39 ทะเบียนแก้ไขสัญญา (งานเพิ่ม-ลด ขยายเวลา งด/ลดค่าปรับ) ----------
  chgSupported() { return this.qcSupported(); },
  canEditContract(pid) { return R.canEditContract(this.project(pid), this.me); },
  _chgLocal() { const k = `pt.chg:${backendFor()?.configured() ? backendFor().id : 'local'}`; const db = readJSON(k, {}); return { k, db: db && typeof db === 'object' ? db : {} }; },
  async chgLoad(pid, { fresh = false } = {}) {
    const p = this.project(pid);
    if (!R.canView(p, this.me)) throw permError('คุณไม่มีสิทธิ์ดูโครงการนี้');
    if (!this.chgSupported()) throw new Error('ทะเบียนแก้ไขสัญญาใช้ได้กับระบบหลังบ้าน Google (Code.gs 1.0.39) และโหมดทดลอง');
    if (!fresh && this.chgCache.has(pid)) return this.chgCache.get(pid);
    const items = this.mode === 'gas' ? ((await this.backend.chgList(pid)).items || []) : Object.values(this._chgLocal().db).filter((r) => r && r.projectId === pid);
    items.sort((a, b) => (+b.no || 0) - (+a.no || 0));
    this.chgCache.set(pid, items);
    return items;
  },
  async chgSave(pid, item) {
    const p = this.project(pid);
    const list = await this.chgLoad(pid);
    let rec;
    if (this.mode === 'gas') rec = await this.backend.chgSave(pid, item);
    else {
      const { k, db } = this._chgLocal();
      const cur = item.id ? db[item.id] || list.find((x) => x.id === item.id) : null;
      if (item.id && !cur) throw new Error('ไม่พบรายการนี้ (อาจถูกลบไปแล้ว)');
      rec = R.cleanChange({ ...item }, p, this.me, nowIso(), cur, Object.values(db));
      if (!cur) rec.id = uid('V');
      db[rec.id] = rec;
      if (!writeJSON(k, db)) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม');
    }
    this.chgCache.set(pid, list.filter((x) => x.id !== rec.id).concat(rec).sort((a, b) => (+b.no || 0) - (+a.no || 0)));
    this._pmine = null;
    return rec;
  },
  async chgDelete(pid, id) {
    if (!this.canEditContract(pid)) throw permError('คุณไม่มีสิทธิ์แก้ทะเบียนแก้ไขสัญญาของโครงการนี้');
    if (this.mode === 'gas') await this.backend.chgDelete(id);
    else { const { k, db } = this._chgLocal(); if (db[id]?.applied) throw new Error('รายการที่ปรับเข้าสัญญาแล้วลบไม่ได้ (เก็บเป็นหลักฐาน)'); delete db[id]; writeJSON(k, db); }
    this.chgCache.set(pid, (this.chgCache.get(pid) || []).filter((x) => x.id !== id));
  },
  /** 1.0.38 รายการแก้ไขงานที่รอฉันทุกโครงการ (เก็บไว้ 60 วินาที) */
  async punchMine({ fresh = false, maxAge = 60000 } = {}) {
    if (!this.punchSupported() || !this.me?.email) return [];
    if (!fresh && this._pmine && this._pmine.who === this.me.email && Date.now() - this._pmine.at < maxAge) return this._pmine.items;
    let items; let qc = []; let chg = [];
    if (this.mode === 'gas') {
      if (this.serverOutdated('1.0.38')) return [];
      const r = await this.backend.punchMine();
      items = r.items || []; qc = r.qc || []; chg = r.chg || [];
    } else {
      const byId = new Map(this.data.projects.filter((p) => R.canView(p, this.me)).map((p) => [p.id, p]));
      items = Object.values(this._punchLocal().db).filter((r) => r && byId.has(r.projectId))
        .map((r) => ({ ...r, need: R.punchNeedsMe(r, byId.get(r.projectId), this.me) })).filter((r) => r.need);
      // 1.0.40 แบบตรวจงาน/แก้ไขสัญญาที่รอฉัน
      qc = Object.values(this._qcLocal().db).filter((r) => r && byId.has(r.projectId)).map((r) => ({ ...r, need: R.qcNeedsMe(r, byId.get(r.projectId), this.me) })).filter((r) => r.need);
      chg = Object.values(this._chgLocal().db).filter((r) => r && byId.has(r.projectId)).map((r) => ({ ...r, need: R.chgNeedsMe(r, byId.get(r.projectId), this.me) })).filter((r) => r.need);
    }
    this._pmine = { at: Date.now(), items, qc, chg, who: this.me.email };
    try { window.dispatchEvent(new CustomEvent('pt:work')); } catch { /* ไม่มีหน้าต่าง */ }
    return items;
  },
  /** รูปก่อนแก้/หลังแก้: ย่อด้านยาวไม่เกิน 1600 จุด (JPEG) แล้วอัปโหลดเข้าหมวด "รูปรายการแก้ไขงาน" */
  /** 1.0.40 โหลดรายการแก้ไขงาน/แบบตรวจงาน/แก้ไขสัญญาของโครงการพร้อมกัน — หลังบ้าน Google ใช้คำขอเดียวแทน 3 → [punch, qc, chg] */
  async loadExtras(pid) {
    const has = [this.punchSupported() ? this.punchCache.has(pid) : true, this.qcSupported() ? this.qcCache.has(pid) : true, this.chgSupported() ? this.chgCache.has(pid) : true];
    if (this.mode === 'gas' && !has.every(Boolean) && !this.serverOutdated('1.0.40') && R.canView(this.project(pid), this.me)) {
      try {
        const r = await this.backend.extrasList(pid);
        const sorted = (xs) => (xs || []).sort((a, b) => (+b.no || 0) - (+a.no || 0));
        if (!has[0]) this.punchCache.set(pid, sorted(r.punch)); if (!has[1]) this.qcCache.set(pid, sorted(r.qc)); if (!has[2]) this.chgCache.set(pid, sorted(r.chg));
      } catch { /* ใช้ทางเดิมด้านล่าง */ }
    }
    const one = (ok, fn) => (ok ? fn().catch(() => []) : Promise.resolve([]));
    return Promise.all([one(this.punchSupported(), () => this.punchLoad(pid)), one(this.qcSupported(), () => this.qcLoad(pid)), one(this.chgSupported(), () => this.chgLoad(pid))]);
  },
  /** 1.0.40 ตัวชี้วัดคุณภาพทุกโครงการ (สรุปผู้บริหาร) — เก็บไว้ 2 นาที */
  async qualityAll() {
    if (!this.qcSupported()) return [];
    if (this._qall && this._qall.who === this.me?.email && Date.now() - this._qall.at < 120000) return this._qall.items;
    let items;
    if (this.mode === 'gas') { if (this.serverOutdated('1.0.40')) return []; items = (await this.backend.qualityAll()).items || []; }
    else {
      const today = this.thaiNow().date;
      const pick = (db, pid) => Object.values(db).filter((r) => r && r.projectId === pid);
      const pu = this._punchLocal().db; const qc = this._qcLocal().db; const ch = this._chgLocal().db;
      items = this.data.projects.filter((p) => !p.deletedAt && R.canView(p, this.me)).map((p) => R.qualityRow(p, pick(pu, p.id), pick(qc, p.id), pick(ch, p.id), today))
        .filter((r) => r.total || r.qcDone || r.chgAmt || r.chgDays || r.pending);
    }
    this._qall = { at: Date.now(), items, who: this.me?.email };
    return items;
  },
  /** 1.0.40 แม่แบบรายการตรวจของโครงการ: บันทึกทั้งชุด */
  async qcTplSave(pid, templates) {
    const p = this.project(pid);
    if (!R.canPunchInspect(p, this.me)) throw permError('จัดการแม่แบบรายการตรวจได้เฉพาะผู้ตรวจของโครงการ');
    let list;
    if (this.mode === 'gas') list = (await this.backend.qcTplSave(pid, templates)).qcTpl || [];
    else list = R.cleanQcTpl(templates);
    p.qcTpl = list;
    this.persist();
    return list;
  },
  /** 1.0.40 อัปโหลดลายมือชื่อ (PNG) ของแบบตรวจงาน → รหัสไฟล์ */
  async uploadSign(pid, blob, who = '') {
    const f = new File([blob], `sign-${Date.now()}.png`, { type: 'image/png' });
    return this.uploadFile(pid, R.QC_FILE_CATEGORY, f, { qcId: 'C', sign: true, note: `ลายมือชื่อ ${who}`.trim() });
  },
  async uploadPunchPhoto(pid, file, note = '', { qc = false, plan = false } = {}) {
    if (!/^image\//.test(file?.type || '')) throw new Error('เลือกไฟล์รูปภาพ (JPG/PNG)');
    if (!plan) { const pp = this.project(pid); file = await prepSitePhoto(file, { lines: [pp ? `${pp.code ? `${pp.code} · ` : ''}${pp.name}` : '', `${note ? `${note} · ` : ''}${this.me.name || this.me.email}`], max: 1600 }); } // 1.0.45
    const url = await shrinkImage(file, plan ? 2600 : 1600);
    const mt = /^data:(image\/[\w.+-]+);base64,(.*)$/.exec(url || '');
    if (!mt) throw new Error('เปิดรูปนี้ไม่ได้ — ลองไฟล์ JPG/PNG อื่น');
    const bin = atob(mt[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const type = /png/.test(mt[1]) ? 'image/png' : 'image/jpeg';
    const stem = String(file.name || '').replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || `punch-${Date.now()}`;
    const f = new File([bytes], `${stem}.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
    if (plan) return this.uploadFile(pid, R.PLAN_FILE_CATEGORY, f, { planId: 'P', note });
    return qc ? this.uploadFile(pid, R.QC_FILE_CATEGORY, f, { qcId: 'C', note }) : this.uploadFile(pid, R.PUNCH_FILE_CATEGORY, f, { punchId: 'Q', note });
  },
  async punchDelete(pid, id) {
    if (!this.canPunchInspect(pid)) throw permError('ลบรายการได้เฉพาะผู้ควบคุมงาน คณะกรรมการตรวจรับ และเจ้าของโครงการ');
    if (this.mode === 'gas') await this.backend.punchDelete(id);
    else { const { k, db } = this._punchLocal(); delete db[id]; writeJSON(k, db); }
    this.punchCache.set(pid, (this.punchCache.get(pid) || []).filter((x) => x.id !== id));
    this._pmine = null;
  },

  /** { rec: { data, rev, updatedAt, updatedBy, log } | null, index: { 'YYYY-MM': { values, updatedAt, updatedBy } } } */
  async kLoad(pid, { fresh = false } = {}) {
    const p = this.project(pid);
    if (!this.canK(p)) throw permError(K_FORBID);
    if (!fresh && this.kCache.has(pid)) return this.kCache.get(pid);
    let out;
    if (this.mode === 'gas') {
      this._assertNewServer('1.0.18', 'ระบบค่า K');
      const r = await this.backend.kGet(pid);
      out = { rec: r.rec || null, index: r.index && typeof r.index === 'object' ? r.index : {} };
    } else {
      const db = kLocal();
      const rec = db.recs[pid] || null;
      out = { rec: rec ? { ...rec, data: R.cleanK(rec.data) } : null, index: db.index };
    }
    this.kCache.set(pid, out);
    return out;
  },
  async kSave(pid, data, rev, what = '') {
    const p = this.project(pid);
    if (!this.canK(p)) throw permError(K_FORBID);
    const clean = R.cleanK(data);
    let rec;
    if (this.mode === 'gas') {
      this._assertNewServer('1.0.18', 'ระบบค่า K');
      rec = await this.backend.kSave({ projectId: pid, data: clean, rev, what });
    } else {
      const db = kLocal();
      const old = db.recs[pid];
      const cur = old ? +old.rev || 0 : 0;
      if (rev != null && +rev !== cur) { const e = new Error('ข้อมูลค่า K ถูกบันทึกจากหน้าต่างอื่นไปก่อนแล้ว — กด "โหลดข้อมูลล่าสุด" แล้วแก้อีกครั้ง'); e.code = 'conflict'; throw e; }
      const now = nowIso();
      const log = [...(old?.log || [])].slice(-29).concat({ at: now, by: this.me.name || this.me.email, what: what || 'บันทึกข้อมูลค่า K' });
      rec = { data: clean, rev: cur + 1, updatedAt: now, updatedBy: this.me.name || this.me.email, log };
      db.recs[pid] = rec;
      if (!writeJSON(kLocalKey(), db)) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม');
    }
    const prev = this.kCache.get(pid);
    this.kCache.set(pid, { rec, index: prev?.index || {} });
    return rec;
  },
  /**
   * 1.0.19 ดึงดัชนีจาก Open API ของ สนค. → { index, filled: { 'YYYY-MM': [ตัวย่อ] }, missing: [เดือน], errors }
   * Google: ระบบหลังบ้านดึงให้และบันทึกเป็นตารางกลาง · โหมดอื่น: ลองดึงจากเบราว์เซอร์ (ถ้า สนค. ไม่อนุญาตข้ามโดเมนจะดึงไม่ได้)
   */
  async kIndexFetch(months, { overwrite = false } = {}) {
    if (!this.me.isAdmin && !this.data.projects.some((p) => this.canK(p))) throw permError('ดึงดัชนีราคาได้เฉพาะผู้ควบคุมงานและคณะกรรมการตรวจรับ');
    const max = this.thaiNow().date.slice(0, 7);
    const list = [...new Set((months || []).filter((m) => R.K_MONTH_RE.test(m) && m <= max))].slice(0, 36);
    if (!list.length) return { index: null, filled: {}, missing: [], errors: [] };
    if (this.mode === 'gas') {
      this._assertNewServer('1.0.19', 'การดึงดัชนีจาก สนค.');
      const r = await this.backend.kIndexFetch(list, overwrite);
      this.kCache.forEach((v) => { v.index = r.index || v.index; });
      return r;
    }
    const get = async (url, body) => {
      const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) } : { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    };
    let plan;
    try { plan = R.kTpsoPlan(await get(`${R.K_TPSO_URL}/MasterData`)); } catch (e) {
      throw new Error('ดึงจากเบราว์เซอร์ไม่ได้ (เว็บไซต์ สนค. ไม่อนุญาตให้เรียกข้ามโดเมน) — ใช้ระบบของทีมบน Google เพื่อดึงอัตโนมัติ หรือคัดลอกตารางดัชนีมาวาง');
    }
    const rows = {}, errors = [];
    for (const mo of list) {
      for (const t of plan) {
        try {
          const got = R.kTpsoRows(await get(R.K_TPSO_URL, { yearBase: t.yearBase, year: +mo.slice(0, 4) + 543, month: +mo.slice(5, 7), type: t.type, commodities: [] }), mo)[mo];
          if (got) rows[mo] = { ...got, ...(rows[mo] || {}) };
        } catch (e) { errors.push(`${mo}: ${e.message}`); }
      }
    }
    const db = kLocal();
    const now = nowIso();
    const filled = {};
    Object.entries(rows).forEach(([m, v]) => {
      const cur = { ...(db.index[m]?.values || {}) };
      const keys = Object.keys(v).filter((k) => overwrite || cur[k] == null);
      if (!keys.length) return;
      keys.forEach((k) => { cur[k] = v[k]; });
      filled[m] = keys;
      db.index[m] = { values: R.cleanKIndexRow(cur), updatedAt: now, updatedBy: 'สนค. กระทรวงพาณิชย์ (ดึงอัตโนมัติ)' };
    });
    writeJSON(kLocalKey(), db);
    this.kCache.forEach((v) => { v.index = db.index; });
    return { index: db.index, filled, missing: list.filter((m) => !rows[m]), errors };
  },
  async kTpsoProbe() {
    if (this.mode !== 'gas') throw new Error('ตรวจการเชื่อมต่อได้เมื่อใช้ระบบของทีมบน Google');
    this._assertNewServer('1.0.19', 'การดึงดัชนีจาก สนค.');
    return this.backend.kTpsoProbe();
  },
  /** ดัชนีราคา (ใช้ร่วมทุกโครงการ): rows = { 'YYYY-MM': { I, C, ... } } — แถวว่าง = ลบเดือนนั้น */
  async kIndexSave(rows) {
    if (!this.me.isAdmin && !this.data.projects.some((p) => this.canK(p))) throw permError('บันทึกดัชนีราคาได้เฉพาะผู้ควบคุมงานและคณะกรรมการตรวจรับ');
    const clean = R.cleanKIndex(rows, this.thaiNow().date.slice(0, 7));
    if (!Object.keys(clean).length) throw new Error('ไม่มีข้อมูลดัชนีที่ถูกต้อง');
    let index;
    if (this.mode === 'gas') {
      this._assertNewServer('1.0.18', 'ระบบค่า K');
      index = (await this.backend.kIndexSave(clean)).index || {};
    } else {
      const db = kLocal();
      const now = nowIso();
      Object.entries(clean).forEach(([m, v]) => { if (Object.keys(v).length) db.index[m] = { values: v, updatedAt: now, updatedBy: this.me.name || this.me.email }; else delete db.index[m]; });
      if (!writeJSON(kLocalKey(), db)) throw new Error('พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม');
      index = db.index;
    }
    this.kCache.forEach((v) => { v.index = index; });
    return index;
  },

  // ---------- BOQ ----------
  async saveBoq(pid, items, onProgress) {
    this._need(pid, 'editBoq', 'คุณไม่มีสิทธิ์แก้ไข BOQ และแผนงานของโครงการนี้');
    const clean = items.map((it, i) => ({
      id: it.id || uid('B'), projectId: pid,
      group: it.group || '', no: it.no || '', desc: it.desc || '', unit: it.unit || '',
      qty: +it.qty || 0, mat: +it.mat || 0, labor: +it.labor || 0, weight: it.weight === '' || it.weight == null ? '' : +it.weight,
      ps: +it.ps > 0 ? Math.round(+it.ps) : '', pe: +it.pe > 0 ? Math.round(+it.pe) : '',
      auto: it.auto === 'attend' || it.auto === 'off' ? it.auto : '',
      order: i + 1,
    }));
    const saved = this.cloud ? await this.backend.saveBoq(pid, clean, onProgress) : clean;
    this.data.boq = this.data.boq.filter((b) => b.projectId !== pid).concat(saved);
    this._commit();
    return saved;
  },

  // ---------- บันทึกความคืบหน้า ----------
  /** opts.notify = แจ้งอีเมลหัวหน้า/ผู้ติดตามหลังบันทึก */
  async saveUpdate(uIn, { notify = false } = {}) {
    this._need(uIn.projectId, 'recordProgress', 'คุณไม่มีสิทธิ์บันทึกความคืบหน้าของโครงการนี้');
    // 1.0.9 ตรวจแบบเดียวกับเซิร์ฟเวอร์: วันที่ เปอร์เซ็นต์ ความยาวข้อความ และปริมาณงานเฉพาะรายการ BOQ ของโครงการ
    const u = R.checkUpdate(uIn);
    u.entries = R.cleanEntries(uIn.entries, this.data.boq.filter((b) => b.projectId === uIn.projectId).map((b) => b.id));
    const me = this.me;
    let saved;
    if (this.cloud) {
      saved = detachMail(await this.backend.saveUpdate(
        { ...u, createdBy: u.createdBy || me.name, createdByEmail: u.createdByEmail || me.email },
        notify && this.serverRules ? { notify: true, summary: this._progressAfter(u) } : {},
      ));
    } else {
      const now = nowIso();
      const old = u.id ? this.data.updates.find((x) => x.id === u.id) : null;
      saved = {
        ...u, id: u.id || uid('U'), createdAt: old?.createdAt || now, createdBy: old?.createdBy || me.name,
        createdByEmail: old?.createdByEmail || me.email, updatedAt: now,
      };
    }
    this._upsert('updates', saved);
    this._commit();
    let mail = null;
    if (notify && !this.serverRules && !this.legacy) {
      const p = this.project(saved.projectId);
      const rc = R.recipients(p, 'progress', null, me.email);
      if (rc.info.length) {
        const a = this.analysis(p.id);
        mail = await this._mail([{ to: rc.info, kind: 'info', event: 'progress', ...R.progressEmail(p, saved, me, this.appUrl(), { actual: a.actual, plan: a.plan }) }])
          .catch((e) => ({ error: e.message }));
      }
    }
    return mail ? detachMail(saved, mail) : saved;
  },
  /** ผลงาน/แผนหลังบันทึก (ส่งให้เซิร์ฟเวอร์ใช้ในอีเมล) */
  _progressAfter(u) {
    const p = this.project(u.projectId);
    const ups = this.updatesOf(p.id).filter((x) => x.id !== u.id).concat([{ ...u, id: u.id || '__new' }]);
    const a = analyze(p, this.boqOf(p.id), sortUpdates(ups), this.settings, undefined, this.attendanceOf(p.id));
    return { actual: a.actual, plan: a.plan };
  },

  async deleteUpdate(id) {
    const u = this.data.updates.find((x) => x.id === id);
    if (u) this._need(u.projectId, 'recordProgress', 'คุณไม่มีสิทธิ์ลบบันทึกความคืบหน้าของโครงการนี้');
    if (this.cloud) await this.backend.deleteUpdate(id, this.data.updates.find((x) => x.id === id)?.projectId);
    this.data.updates = this.data.updates.filter((x) => x.id !== id);
    this._commit();
  },

  // ---------- ไฟล์ ----------
  maxUploadBytes() {
    const mb = this.cloud ? (+this.meta.maxUploadMB || this.backend.maxUploadMB || 25) : 50;
    return mb * 1048576;
  },
  /** แก้ไข/ลบไฟล์นี้ได้ไหม (ไฟล์แนบของเรื่องขออนุมัติเก็บเป็นหลักฐาน แก้ได้เฉพาะเจ้าของโครงการ) */
  canEditFile(f) {
    if (!f) return false;
    const p = this.project(f.projectId);
    if (this.legacy) return true;
    if (f.subId) return R.isOwner(p, this.me);
    if (R.ownsDailyDoc(p, this.me, f)) return true;
    return this.can(p, 'uploadDocs');
  },

  async uploadFile(pid, category, file, { note = '', updateId = '', subId = '', onProgress, chat = '', refId = '', dailyId = '', team = false, punchId = '', qcId = '', planId = '', sign = false } = {}) {
    if (dailyId) { updateId = dailyId; subId = ''; chat = ''; }
    if (team) { updateId = ''; subId = ''; chat = ''; dailyId = ''; category = R.TEAM_FILE_CATEGORY; }
    if (punchId) { updateId = ''; subId = ''; chat = ''; dailyId = ''; team = false; category = R.PUNCH_FILE_CATEGORY; }
    if (qcId) { updateId = ''; subId = ''; chat = ''; dailyId = ''; team = false; punchId = ''; category = R.QC_FILE_CATEGORY; }
    if (planId) { updateId = ''; subId = ''; chat = ''; dailyId = ''; team = false; punchId = ''; qcId = ''; category = R.PLAN_FILE_CATEGORY; }
    // ไฟล์แนบของเรื่องขออนุมัติ รูปของบันทึกความคืบหน้า และไฟล์ในห้องสนทนา ใช้สิทธิ์ของงานนั้นแทนสิทธิ์คลังเอกสาร
    if (planId) {
      // 1.0.39 แบบแปลนสำหรับปักหมุด
      if (!R.canPunchInspect(this.project(pid), this.me)) throw permError('เพิ่มแบบแปลนได้เฉพาะผู้ตรวจ');
      if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new Error('แบบแปลนต้องเป็นไฟล์ภาพ JPG/PNG/WebP');
    } else if (qcId) {
      // 1.0.39 รูปแบบตรวจงาน · 1.0.40 ลายมือชื่อ (ผู้รับจ้างลงชื่อรับทราบได้)
      const pp = this.project(pid);
      if (!(R.canPunchInspect(pp, this.me) || (sign && R.canPunchFix(pp, this.me)))) throw permError('แนบรูปแบบตรวจงานได้เฉพาะผู้ตรวจ');
      if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new Error('ต้องเป็นไฟล์ภาพ JPG/PNG/WebP');
    } else if (punchId) {
      // 1.0.37 รูปของรายการแก้ไขงาน
      if (!R.canPunchFix(this.project(pid), this.me)) throw permError('คุณไม่มีสิทธิ์แนบรูปในรายการแก้ไขงานของโครงการนี้');
      if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new Error('รูปของรายการแก้ไขงานต้องเป็นไฟล์ภาพ JPG/PNG/WebP');
    } else if (team) {
      // 1.0.27 รูปทีมงาน: ผู้ที่แก้ทีมงานได้ · รูปภาพเท่านั้น
      if (!R.canEditTeam(this.project(pid), this.me)) throw permError('คุณไม่มีสิทธิ์เพิ่มรูปทีมงานของโครงการนี้');
      if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new Error('รูปทีมงานต้องเป็นไฟล์ภาพ JPG/PNG/WebP');
    } else if (chat) {
      if (!R.canPostChannel(chat, this.project(pid), this.me, chat === 'meeting' ? this.meeting(refId) : null)) throw permError('คุณไม่มีสิทธิ์แนบไฟล์ในห้องนี้');
      category = CHAT_FILE_CATEGORY;
      // 1.0.29 ห้องแผนก (ไม่ผูกโครงการ): เก็บในโฟลเดอร์ห้องแผนกที่ไม่แชร์ลิงก์
      if (!pid) {
        if (chat !== 'dept') throw new Error('ไม่ได้ระบุโครงการ');
        if (!this.deptFilesOn) throw new Error(this.mode === 'gas' ? 'แนบไฟล์ในห้องแผนกได้หลังอัปเดต Code.gs เป็น 1.0.29' : 'ระบบ SharePoint/OneDrive ยังแนบไฟล์ในห้องแผนกไม่ได้ — วางลิงก์แทน');
        category = R.DEPT_FILE_CATEGORY;
      }
    } else if (dailyId) {
      if (!R.canWriteDaily(this.project(pid), this.me, 'contractor')) throw permError('คุณไม่มีสิทธิ์แนบไฟล์ในรายงานประจำวันของโครงการนี้');
      const dref = this.data.daily.find((x) => x.id === dailyId);
      if (dref && (dref.projectId !== pid || !this._seeDaily(dref) || !this.canWriteDaily(pid, R.dailyKind(dref)))) throw permError('คุณไม่มีสิทธิ์แนบไฟล์ในรายงานนี้');
      category = category === DAILY_DOC_CATEGORY ? DAILY_DOC_CATEGORY : DAILY_FILE_CATEGORY;
    } else if (!subId && !(updateId && this.can(pid, 'recordProgress'))) this._need(pid, 'uploadDocs', 'คุณไม่มีสิทธิ์อัปโหลดเอกสารในคลังของโครงการนี้');
    if (file.size > this.maxUploadBytes()) {
      throw new Error(this.cloud
        ? `ไฟล์ "${file.name}" ใหญ่เกิน ${Math.round(this.maxUploadBytes() / 1048576)} MB — วางไฟล์ไว้ในโฟลเดอร์ ${this.fileHost} ของโครงการแล้วกด "ดึงไฟล์จาก ${this.fileHost}" แทน`
        : `ไฟล์ "${file.name}" ใหญ่เกิน 50 MB สำหรับโหมดทดลอง`);
    }
    const me = this.me;
    let rec;
    if (this.cloud) {
      rec = await this.backend.uploadFile({
        project: this.project(pid), projectId: pid, category, file, note, updateId, subId, by: me.name, byEmail: me.email, chat, refId, dailyId, team, punchId, qcId, planId, sign,
      }, onProgress);
    } else {
      rec = {
        id: uid('F'), projectId: pid, category, name: file.name,
        mime: file.type || 'application/octet-stream', size: file.size,
        driveId: '', url: '', note, updateId, subId, localBlob: true,
        uploadedBy: me.name, uploadedByEmail: me.email, uploadedAt: nowIso(),
      };
      await idb.put(rec.id, file);
      onProgress?.(1);
    }
    if (/^image\//.test(file.type || '') && file.size <= 15 * 1048576) {
      blobCache.set(rec.id, file);
      while (blobCache.size > 60) blobCache.delete(blobCache.keys().next().value);
    }
    this._upsert('files', rec);
    this._commit();
    return rec;
  },

  async addLink(pid, category, name, url, note = '') {
    this._need(pid, 'uploadDocs', 'คุณไม่มีสิทธิ์เพิ่มเอกสารในคลังของโครงการนี้');
    if (!/^https?:\/\/[^\s]+$/i.test(String(url || '').trim())) throw new Error('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://');
    const me = this.me;
    const rec = this.cloud
      ? await this.backend.addLink({ projectId: pid, category, name, url, note, by: me.name, byEmail: me.email })
      : {
        id: uid('F'), projectId: pid, category, name, url, mime: 'link', size: 0, driveId: '', note,
        uploadedBy: me.name, uploadedByEmail: me.email, uploadedAt: nowIso(),
      };
    this._upsert('files', rec);
    this._commit();
    return rec;
  },

  async updateFile(id, changes) {
    const old = this.data.files.find((f) => f.id === id);
    if (!this.canEditFile(old)) throw permError('คุณไม่มีสิทธิ์แก้ไขไฟล์นี้');
    const rec = this.cloud
      ? await this.backend.updateFile(id, changes, { old, project: old && this.project(old.projectId) })
      : { ...old, ...changes };
    this._upsert('files', rec);
    this._commit();
    return rec;
  },

  async deleteFile(id) {
    const rec = this.data.files.find((f) => f.id === id);
    if (!this.canEditFile(rec)) throw permError('คุณไม่มีสิทธิ์ลบไฟล์นี้');
    if (this.cloud) await this.backend.deleteFile(id, rec);
    else await idb.del(id).catch(() => {});
    this.data.files = this.data.files.filter((f) => f.id !== id);
    this._commit();
  },

  async scanDrive(pid) {
    this._need(pid, 'uploadDocs', 'คุณไม่มีสิทธิ์จัดการคลังเอกสารของโครงการนี้');
    const added = await this.backend.scanDrive(pid, this.project(pid), { by: this.me.name });
    for (const r of added) this._upsert('files', r);
    this._commit();
    return added;
  },

  /** คืน URL สำหรับดูตัวอย่างและดาวน์โหลด */
  async fileUrls(rec) {
    if (rec.localBlob) {
      const blob = await idb.get(rec.id);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      // ตัวอย่าง PDF แสดงใน iframe: บังคับชนิดเป็น PDF เสมอ กันไฟล์ HTML ที่ตั้งชื่อเป็น .pdf ทำงานในหน้าเว็บนี้
      const isPdf = /pdf/i.test(rec.mime || '') || /\.pdf$/i.test(rec.name || '');
      const preview = isPdf && blob.type !== 'application/pdf' ? URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })) : url;
      return { preview, download: url, blob, local: true };
    }
    // 1.0.29 ผู้รับจ้างของโครงการ (Google): ดึงไฟล์ผ่านระบบ — ตรวจสิทธิ์รายไฟล์ ไม่ต้องมีสิทธิ์โฟลเดอร์ Drive
    if (this.mode === 'gas' && rec.driveId && rec.projectId && !this.serverOutdated('1.0.29') && this.isContractorOf(rec.projectId) && !R.isOwner(this.project(rec.projectId), this.me)) return this.backend.fileUrls(rec, { viaApi: true });
    // 1.0.33 บันทึกการเปิดไฟล์ (Google: ไฟล์ที่เปิดผ่านลิงก์ Drive) — ไม่รอผล ไม่ขวางการเปิดไฟล์
    if (this.mode === 'gas' && rec.driveId && rec.id && !this.serverOutdated('1.0.33')) this.backend.auditFile?.(rec.id).catch(() => {});
    if (this.cloud && (rec.driveId || rec.mime !== 'link')) return this.backend.fileUrls(rec);
    // ลิงก์ที่ไม่ใช่ http(s) (เช่น javascript:) ไม่เปิดให้
    const u = /^https?:\/\//i.test(String(rec.url || '')) ? rec.url : '';
    return { open: u, preview: u, download: u };
  },

  // ---------- 1.0.15 คำขอสิทธิ์ (ลงทะเบียน) ----------
  /** คำขอที่ผู้ใช้อนุมัติได้และยังรออยู่ — scope: 'admin' (ผู้ควบคุมงาน/ผู้บริหาร) · pid (ตำแหน่งในโครงการ) · '' ทั้งหมด */
  accessQueue(scope = '') {
    const list = (this.data.access || []).filter((x) => x.status === 'pending' && R.norm(x.email) !== R.norm(this.me?.email));
    return list.filter((x) => {
      const p = x.projectId ? this.project(x.projectId) : null;
      if (!R.canDecideAccess(this.me, x, p)) return false;
      if (scope === 'admin') return x.by === 'admin';
      if (scope) return x.projectId === scope;
      return true;
    });
  },
  /** คำขอที่พิจารณาแล้วล่าสุด (แสดงประวัติสั้น ๆ) */
  accessDone(scope = '') {
    return (this.data.access || []).filter((x) => x.status !== 'pending' && (scope === 'admin' ? x.by === 'admin' : !scope || x.projectId === scope))
      .sort((a, b) => String(b.decidedAt || '').localeCompare(String(a.decidedAt || ''))).slice(0, 10);
  },
  /** 1.0.26 ขอสิทธิ์/เปลี่ยนบทบาท (ผู้ใช้ที่เข้าสู่ระบบแล้ว · Google) */
  async requestRole(req) {
    if (this.mode !== 'gas') throw new Error('ใช้ได้เมื่อเชื่อมต่อระบบหลังบ้าน Google');
    const r = await this.backend.requestRole(req);
    if (r?.request) this.data.access = [r.request, ...(this.data.access || []).filter((x) => x.id !== r.request.id)];
    return r;
  },
  async cancelAccess(id) {
    const r = await this.backend.cancelAccess(id);
    const i = (this.data.access || []).findIndex((x) => x.id === id);
    if (i >= 0) this.data.access[i] = r; else this.data.access = [r, ...(this.data.access || [])];
    return r;
  },
  async decideAccess(id, decision, reason = '') {
    if (this.mode !== 'gas') throw new Error('การลงทะเบียนขอสิทธิ์ใช้ได้กับระบบบน Google Drive');
    this._assertNewServer('1.0.15', 'การอนุมัติคำขอสิทธิ์');
    const r = await this.backend.decideAccess({ id, decision, reason });
    const i = (this.data.access || []).findIndex((x) => x.id === id);
    if (i >= 0) this.data.access[i] = r;
    try { await this.refresh(); } catch { this._commit(); }
    return r;
  },
  /** 1.0.15 ระบบหลังบ้าน (Google) แปลงหน้าแบบฟอร์ม HTML เป็นไฟล์ PDF เก็บในหมวดรายงานประจำวัน — ใช้เมื่อเบราว์เซอร์สร้าง PDF เองไม่ได้ */
  async dailyHtmlToPdf(pid, dailyId, name, html, note = '') {
    if (!R.canWriteDaily(this.project(pid), this.me, 'contractor')) throw permError('คุณไม่มีสิทธิ์บันทึกไฟล์ของรายงานประจำวันในโครงการนี้');
    const rec = await this.backend.htmlToPdf({ projectId: pid, dailyId, name, html, note });
    this._upsert('files', rec);
    this._commit();
    return rec;
  },
  /** 1.0.15 เนื้อไฟล์รูปภาพ (Blob) — ไม่ได้ = null */
  async fileBlob(rec) {
    if (!rec) return null;
    if (blobCache.has(rec.id)) return blobCache.get(rec.id);
    try {
      if (rec.localBlob) return (await idb.get(rec.id)) || null;
      if (this.cloud && this.backend.fileBlob && !(this.mode === 'gas' && this.serverOutdated('1.0.15'))) {
        const b = await this.backend.fileBlob(rec);
        if (b && b.size <= 15 * 1048576) { blobCache.set(rec.id, b); while (blobCache.size > 60) blobCache.delete(blobCache.keys().next().value); }
        return b || null;
      }
    } catch { /* ใช้รูปย่อแทน */ }
    return null;
  },
  /** 1.0.21 รูปที่แสดงได้แน่นอนในทุกเบราว์เซอร์ (แบบฟอร์ม รายงาน หน้าต่างพิมพ์ และรูปย่อที่โหลดไม่ขึ้น)
   *  ดึงเนื้อรูปผ่านระบบ (ไม่พึ่งการล็อกอิน Google/คุกกี้ในเบราว์เซอร์) แล้วย่อเป็น data URL · thumb = ขอรูปย่อจากระบบเพื่อความเร็ว · ไม่ได้ = รูปย่อเดิม */
  async photoSrc(rec, { max = 1600, thumb = false } = {}) {
    if (!rec) return '';
    const key = `${rec.id}|${max}|${thumb ? 't' : ''}`;
    if (photoCache.has(key)) return photoCache.get(key);
    let out = '';
    try {
      let b = null;
      if (thumb && !rec.localBlob && this.mode === 'gas' && !this.serverOutdated('1.0.21')) b = await this.backend.fileBlob(rec, { thumb: true }).catch(() => null);
      if (!b) b = await this.fileBlob(rec);
      if (b && /^image\//.test(b.type || '')) out = await shrinkImage(b, max);
    } catch { /* ใช้รูปย่อแทน */ }
    if (out) {
      photoCache.set(key, out);
      while (photoCache.size > 80) photoCache.delete(photoCache.keys().next().value);
      return out;
    }
    try { return await this.thumbUrl(rec); } catch { return ''; }
  },
  async thumbUrl(rec) {
    if (rec.localBlob) {
      const blob = await idb.get(rec.id).catch(() => null);
      return blob ? URL.createObjectURL(blob) : '';
    }
    return this.cloud ? this.backend.thumbUrl(rec) : '';
  },

  // ---------- เรื่องขออนุมัติ / แจ้งปัญหา ----------
  // =============================================================
  // ห้องสนทนา ประชุม และความเคลื่อนไหว (1.0.4)
  // =============================================================
  meeting(id) { return this.data.meetings.find((m) => m.id === id) || null; },
  /** ห้องที่ผู้ใช้อ่านได้: [{ key, channel, pid, refId, label, sub, canPost }] */
  channels() {
    const me = this.me;
    const out = [];
    if (this.legacy || !me.email) return out;
    if (R.canReadChannel('dept', null, me)) out.push({ key: 'dept:', channel: 'dept', pid: '', label: R.CHANNELS.dept.label, sub: 'ทั้งแผนก', canPost: R.canPostChannel('dept', null, me) });
    const mine = (p) => R.isOwner(p, me) || !!R.roleOf(p, me.email);
    const projects = this.visibleProjects().slice().sort((a, b) => (mine(b) - mine(a)) || String(a.code || a.name).localeCompare(String(b.code || b.name), 'th'));
    for (const p of projects) {
      for (const ch of ['project', 'internal']) {
        if (!R.canReadChannel(ch, p, me)) continue;
        out.push({ key: `${ch}:${p.id}`, channel: ch, pid: p.id, label: p.code || p.name, sub: R.CHANNELS[ch].label, project: p, mine: mine(p), canPost: R.canPostChannel(ch, p, me) });
      }
    }
    return out;
  },
  chatKey(m) { return `${m.channel}:${m.channel === 'meeting' ? m.refId : m.projectId || ''}`; },
  messagesOf(key) { return this.data.msgs.filter((m) => this.chatKey(m) === key).sort((a, b) => String(a.at).localeCompare(String(b.at))); },
  /** การประชุมที่ผู้ใช้เห็นได้ — pid = '' (แผนก) | รหัสโครงการ | undefined (ทั้งหมด) */
  meetingsVisible(pid) {
    const me = this.me;
    return this.data.meetings.filter((m) => (pid === undefined || (m.projectId || '') === pid) && R.canSeeMeeting(m, m.projectId ? this.project(m.projectId) : null, me))
      .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
  },
  readMarks() { return readJSON(K_READ, {}) || {}; },
  markRead(key) {
    const marks = this.readMarks();
    const last = this.messagesOf(key).pop();
    marks[`${R.norm(this.me.email)}|${key}`] = last ? last.at : nowIso();
    writeJSON(K_READ, marks);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pt:chat'));
  },
  /** 1.0.35 ทำเครื่องหมายว่าอ่านแล้วทุกห้องที่นับในตัวเลขรวม */
  markAllRead() {
    const marks = this.readMarks();
    const me = R.norm(this.me.email);
    const keys = [...this.channels().filter((c) => c.channel === 'dept' || c.mine).map((c) => c.key),
      ...this.meetingsVisible().map((m) => `meeting:${m.id}`)];
    for (const key of keys) { const last = this.messagesOf(key).pop(); if (last) marks[`${me}|${key}`] = last.at; }
    writeJSON(K_READ, marks);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pt:chat'));
  },
  unreadOf(key) {
    const me = R.norm(this.me.email);
    const since = this.readMarks()[`${me}|${key}`] || '';
    return this.messagesOf(key).filter((m) => !m.deleted && m.by !== me && String(m.at) > since).length;
  },
  /** ข้อความใหม่รวม — นับเฉพาะห้องที่เป็นสมาชิก (ห้องของโครงการอื่นที่อ่านได้ไม่นับ เพื่อไม่ให้ตัวเลขรก) */
  unreadTotal() {
    let n = 0;
    for (const c of this.channels()) if (c.channel === 'dept' || c.mine) n += this.unreadOf(c.key);
    for (const m of this.meetingsVisible()) if (R.isOwner(this.project(m.projectId) || {}, this.me) || (m.attendees || []).includes(R.norm(this.me.email))) n += this.unreadOf(`meeting:${m.id}`);
    return n;
  },
  _assertChat(t) {
    if (this.legacy) throw new Error('ต้องอัปเดตระบบหลังบ้าน (Code.gs) เป็นเวอร์ชัน 1.0.4 ก่อนใช้ห้องสนทนา');
    if (this.mode === 'sharepoint' && (this.meta.upgrade || []).includes(t)) {
      const e = new Error('ไซต์ SharePoint ยังไม่มีรายการข้อมูลของห้องสนทนา — ให้ผู้ดูแลกด "อัปเดตโครงสร้างข้อมูลในไซต์" ในหน้าตั้งค่า');
      e.code = 'upgrade_required';
      throw e;
    }
  },
  /** ส่งข้อความ: { channel, projectId, refId, text } + ไฟล์แนบ (เฉพาะห้องของโครงการ) */
  async postMessage(input, files = [], onProgress) {
    this._assertChat('msgs');
    const me = this.me;
    const meeting = input.channel === 'meeting' ? this.meeting(input.refId) : null;
    const pid = input.channel === 'dept' ? '' : (meeting ? meeting.projectId || '' : input.projectId);
    const p = pid ? this.project(pid) : null;
    const id = uid('M');
    R.newMessage({ ...input, id, files: files.length ? ['x'] : [] }, p, me, nowIso(), meeting);
    if (files.length && !p && !(input.channel === 'dept' && this.deptFilesOn)) throw new Error(input.channel === 'dept' ? 'ระบบนี้ยังแนบไฟล์ในห้องแผนกไม่ได้ — วางลิงก์แทน' : 'แนบไฟล์ได้เฉพาะห้องของโครงการ');
    const fileIds = [];
    let i = 0;
    for (const f of files) {
      i++;
      const n = i;
      const rec = await this.uploadFile(pid, CHAT_FILE_CATEGORY, f, { chat: input.channel, refId: input.refId || '', note: 'แนบในห้องสนทนา',
        onProgress: (x) => onProgress?.(`กำลังอัปโหลด ${n}/${files.length}`, (n - 1 + x) / files.length) });
      fileIds.push(rec.id);
    }
    let msg;
    if (this.serverRules) msg = await this.backend.postMessage({ id, channel: input.channel, projectId: pid, refId: input.refId || '', text: input.text, files: fileIds });
    else {
      msg = R.newMessage({ ...input, id, files: fileIds }, p, me, nowIso(), meeting);
      if (this.direct) await this.backend.postMessage(msg);
    }
    this._upsert('msgs', msg);
    this._commit();
    this.markRead(this.chatKey(msg));
    return msg;
  },
  async deleteMessage(id) {
    const m = this.data.msgs.find((x) => x.id === id);
    if (!m) return;
    if (!R.canDeleteMessage(m, this.me)) throw permError('ลบได้เฉพาะข้อความของตนเอง');
    let saved;
    if (this.serverRules) saved = await this.backend.deleteMessage(id);
    else {
      saved = { ...m, deleted: true, text: '', files: [], editedAt: nowIso() };
      if (this.direct) await this.backend.deleteMessage(saved);
    }
    this._upsert('msgs', saved);
    this._commit();
  },
  /** นัด/แก้ไขการประชุม — notify: false | true (เชิญ/แจ้งเปลี่ยนแปลง/ยกเลิก) | 'minutes' (ส่งบันทึกการประชุม) */
  async saveMeeting(input, { notify = false } = {}) {
    this._assertChat('meetings');
    const me = this.me;
    const old = input.id ? this.meeting(input.id) : null;
    const audience = old ? old.audience : input.audience;
    const pid = audience === 'dept' ? '' : (old ? old.projectId : input.projectId);
    const p = pid ? this.project(pid) : null;
    let m;
    if (this.serverRules) {
      m = detachMail(await this.backend.saveMeeting({ ...input, projectId: pid }, notify));
    } else {
      const fresh = old && this.direct && this.backend.getMeeting ? (await this.backend.getMeeting(old.id, old.projectId)) || old : old;
      m = R.cleanMeeting({ ...input, id: old ? old.id : uid('G') }, p, me, nowIso(), fresh);
      if (this.direct) await this.backend.saveMeeting(m, { isNew: !old });
      const kind = notify === 'minutes' ? 'minutes' : notify ? (!old ? 'invite' : m.status === 'cancelled' && old.status !== 'cancelled' ? 'cancel' : 'update') : '';
      const to = m.attendees.filter((e) => e !== R.norm(me.email));
      if (kind && to.length) {
        const mail = await this._mail([{ to, kind: 'action', event: `meeting-${kind}`, ...R.meetingEmail(kind, m, p, me, this.appUrl()) }]).catch((e) => ({ error: e.message }));
        detachMail(m, mail);
      } else if (kind) detachMail(m, { sent: 0, none: true }); // 1.0.22 ไม่มีผู้เข้าร่วมคนอื่นให้ส่ง
    }
    this._upsert('meetings', m);
    this._commit();
    return m;
  },
  async toggleMeetingAction(mid, actionId, done) {
    const m = this.meeting(mid);
    if (!m) throw new Error('ไม่พบการประชุมนี้');
    const p = m.projectId ? this.project(m.projectId) : null;
    let out;
    if (this.serverRules) out = await this.backend.toggleAction(mid, actionId, done);
    else {
      const fresh = this.direct && this.backend.getMeeting ? (await this.backend.getMeeting(mid, m.projectId)) || m : m;
      out = R.toggleAction(fresh, p, this.me, actionId, done, nowIso());
      if (this.direct) await this.backend.saveMeeting(out);
    }
    this._upsert('meetings', out);
    this._commit();
    return out;
  },
  /** ดึงข้อความ/การประชุมใหม่ (เรียกเป็นระยะเมื่อเปิดห้องสนทนา) — คืนจำนวนรายการที่เปลี่ยน */
  async pollChat() {
    if (!this.cloud || this.legacy || !this.backend.chatSince) return 0;
    if (this.mode === 'sharepoint' && (this.meta.upgrade || []).includes('msgs')) return 0;
    const since = this._chatAt || this.lastSync?.toISOString() || '';
    const started = nowIso();
    const r = await this.backend.chatSince(since);
    this._chatAt = r.at || started;
    let changed = 0;
    for (const m of r.msgs || []) {
      const cur = this.data.msgs.find((x) => x.id === m.id);
      if (!cur || JSON.stringify(cur) !== JSON.stringify(m)) { this._upsert('msgs', m); changed++; }
    }
    // 1.0.29 ไฟล์ที่แนบมากับข้อความใหม่ (เช่น รูปในห้องแผนก)
    for (const f of r.files || []) if (f?.id && !this.data.files.some((x) => x.id === f.id)) { this._upsert('files', f); changed++; }
    if (r.meetings) {
      for (const m of r.meetings) {
        const cur = this.meeting(m.id);
        if (!cur || cur.updatedAt !== m.updatedAt) { this._upsert('meetings', m); changed++; }
      }
    }
    if (changed) this._commit();
    return changed;
  },
  /** ความเคลื่อนไหวทุกโครงการที่ผู้ใช้ดูได้ (สร้างจากข้อมูลที่มีอยู่) — [{ at, p, type, icon, text, who, href }] */
  activity({ pid = '', days = 30 } = {}) {
    const me = this.me;
    const from = new Date(Date.now() - days * 864e5).toISOString();
    const out = [];
    const projects = pid ? [this.project(pid)].filter(Boolean) : this.visibleProjects();
    const base = (p) => `#/p/${encodeURIComponent(p.id)}`;
    // 1.0.43 รายงานประจำวันในช่วงเวลา จัดกลุ่มตามโครงการครั้งเดียว (เดิมวนทุกฉบับทุกโครงการ)
    const dByP = new Map();
    for (const d of this.data.daily) {
      if (String(d.createdAt || '') < from && !(d.reqAck && String(d.reqAck.at || '') >= from)) continue;
      if (!dByP.has(d.projectId)) dByP.set(d.projectId, []);
      dByP.get(d.projectId).push(d);
    }
    for (const p of projects) {
      for (const s of this.subsOf(p.id)) {
        for (const h of s.history || []) {
          if (String(h.at) < from || h.action === 'vote') continue;
          const verb = { submit: 'ส่งเรื่อง', resubmit: 'ส่งเรื่องใหม่', approve: s.status === 'approved' && h === s.history.filter((x) => x.action === 'approve').pop() ? 'อนุมัติ' : 'ผ่าน', reject: 'ตีกลับ', comment: 'แสดงความเห็นใน', cancel: 'ยกเลิก', openVote: 'เปิดโหวตใน', closeVote: 'ปิดโหวตใน' }[h.action] || h.action;
          out.push({ at: h.at, p, type: 'sub', icon: { approve: 'check', reject: 'xcircle', submit: 'send', resubmit: 'refresh' }[h.action] || 'message', tone: h.action === 'reject' ? 'bad' : h.action === 'approve' ? 'ok' : '', who: h.byName || h.by, text: `${verb} ${R.subNo(s)} ${s.title}`, href: `${base(p)}/subs/${encodeURIComponent(s.id)}` });
        }
      }
      for (const u of this.updatesOf(p.id)) {
        const at = u.updatedAt || u.createdAt || `${u.date}T00:00:00.000Z`;
        if (String(at) < from) continue;
        out.push({ at, p, type: 'update', icon: 'chart', who: u.createdBy, text: `บันทึกความคืบหน้า ${u.date ? `วันที่ ${fmt.date(u.date)}` : ''}${u.note ? ` — ${u.note}` : ''}`.slice(0, 220), tone: u.issues ? 'warn' : '', extra: u.issues || '', href: `${base(p)}/updates` });
      }
      for (const f of this.data.files.filter((x) => x.projectId === p.id && !x.subId && x.category !== CHAT_FILE_CATEGORY)) {
        if (String(f.uploadedAt) < from) continue;
        out.push({ at: f.uploadedAt, p, type: 'file', icon: 'file', who: f.uploadedBy, text: `เพิ่มเอกสาร "${f.name}" (${f.category})`, href: `${base(p)}/docs` });
      }
      // 1.0.42 รายงานประจำวัน · ผลอนุญาตคำขอทำงาน · ผลการตรวจงาน · รายการแก้ไขงานที่ปิด (เฉพาะที่โหลดมาแล้ว — ไม่เรียกหลังบ้านเพิ่ม)
      for (const d of (dByP.get(p.id) || []).filter((x) => this._seeDaily(x))) {
        if (String(d.createdAt || '') >= from) out.push({ at: d.createdAt, p, type: 'daily', icon: 'calendar', who: d.createdBy, text: `บันทึก${R.dailyKind(d) === 'contractor' ? ' Daily Report' : 'รายงานประจำวัน'} วันที่ ${fmt.date(d.date)}`, href: `${base(p)}/daily${R.dailyKind(d) === 'contractor' ? '/c' : ''}/${d.date}` });
        const ra = d.reqAck;
        if (ra && String(ra.at || '') >= from && R.dailyReqState(d) !== 'wait') out.push({ at: ra.at, p, type: 'daily', icon: ra.st === 'ok' ? 'check' : 'alert', tone: ra.st === 'ok' ? 'ok' : 'bad', who: ra.by, text: `${R.DAILY_REQ_STATE[ra.st]} คำขอทำงานต่อจาก Daily Report ${fmt.date(d.date)}`, href: `${base(p)}/daily/c/${d.date}` });
      }
      for (const q of this.qcCache.get(p.id) || []) {
        if (q.status === 'done' && String(q.doneAt || '') >= from) out.push({ at: q.doneAt, p, type: 'qc', icon: q.result === 'fail' ? 'xcircle' : 'check', tone: q.result === 'fail' ? 'bad' : 'ok', who: q.inspector || q.createdBy, text: `ตรวจงาน QC-${String(q.no).padStart(3, '0')} ${q.title}: ${R.QC_RESULT[q.result] || ''}`, href: `${base(p)}/qc/${encodeURIComponent(q.id)}` });
      }
      for (const r of this.punchCache.get(p.id) || []) {
        const h = r.status === 'closed' ? [...(r.history || [])].reverse().find((x) => x.act === 'close') : null;
        if (h && String(h.at || '') >= from) out.push({ at: h.at, p, type: 'punch', icon: 'flag', tone: 'ok', who: h.by, text: `ปิดรายการแก้ไขงาน #${r.no} ${r.title}`, href: `${base(p)}/punch/${encodeURIComponent(r.id)}` });
      }
    }
    for (const m of this.meetingsVisible(pid ? pid : undefined)) {
      const p = m.projectId ? this.project(m.projectId) : null;
      if (pid && !p) continue;
      if (String(m.createdAt) >= from) out.push({ at: m.createdAt, p, type: 'meeting', icon: 'calendar', who: m.createdByName || m.createdBy, text: `นัดประชุม "${m.title}" — ${R.meetingWhen(m)}`, href: `#/meetings/${encodeURIComponent(m.id)}` });
    }
    if (!pid) for (const c of this.channels().filter((x) => x.channel !== 'dept')) {
      const n = this.messagesOf(c.key).filter((m) => String(m.at) >= from && !m.deleted);
      const last = n[n.length - 1];
      if (last) out.push({ at: last.at, p: c.project, type: 'chat', icon: 'message', who: last.byName || last.by, text: `${c.sub}: ${last.text || 'ส่งไฟล์'}`.slice(0, 200), extra: n.length > 1 ? `และอีก ${n.length - 1} ข้อความใน ${days} วัน` : '', href: `#/chat/${encodeURIComponent(c.key)}` });
    }
    void me;
    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  },

  // =============================================================
  // รายงานประจำวัน คลังแบบฟอร์ม และอีเมลรายงาน (1.0.5)
  // =============================================================
  /** Code.gs ที่เชื่อมอยู่เก่ากว่าเวอร์ชันที่ต้องการหรือไม่ (เฉพาะ Google) */
  serverOutdated(min = '1.0.5') {
    if (this.mode !== 'gas' || !this.serverRules) return false;
    const v = String(this.meta.version || '0').split('.').map((x) => +x || 0);
    const m = min.split('.').map((x) => +x);
    for (let i = 0; i < 3; i++) if ((v[i] || 0) !== m[i]) return (v[i] || 0) < m[i];
    return false;
  },
  /** Code.gs ต้องเป็นเวอร์ชัน min ขึ้นไป (Google เท่านั้น) */
  _assertNewServer(min, label) {
    if (this.mode === 'gas' && (this.legacy || this.serverOutdated(min))) {
      throw new Error(`ระบบหลังบ้าน (Code.gs) ยังเป็นเวอร์ชัน ${this.meta.version || 'เก่า'} — ให้ผู้ดูแลวาง Code.gs ${min} รัน setup แล้ว Deploy เวอร์ชันใหม่ ก่อนใช้${label}`);
    }
  },
  _assertNew(t, label) {
    if (this.legacy || this.serverOutdated('1.0.5')) {
      throw new Error(`ระบบหลังบ้าน (Code.gs) ยังเป็นเวอร์ชัน ${this.meta.version || 'เก่า'} — ให้ผู้ดูแลวาง Code.gs 1.0.5 รัน setup แล้ว Deploy เวอร์ชันใหม่ ก่อนใช้${label}`);
    }
    if (this.mode === 'sharepoint' && (this.meta.upgrade || []).includes(t)) {
      const e = new Error(`ไซต์ SharePoint ยังไม่มีรายการข้อมูลของ${label} — ให้ผู้ดูแลกด "อัปเดตโครงสร้างข้อมูลในไซต์" ในหน้าตั้งค่า`);
      e.code = 'upgrade_required';
      throw e;
    }
  },
  canSeeDaily(pid) {
    const p = typeof pid === 'object' ? pid : this.project(pid);
    if (!p) return false;
    return this.legacy || R.canSeeDaily(p, this.me);
  },
  /** 1.0.15 ผู้ใช้บันทึกรายงานชนิดนี้ได้ไหม ('' = ผู้ควบคุมงาน · 'contractor' = Daily Report & Request ผู้รับจ้าง) */
  canWriteDaily(pid, kind = '') {
    const p = typeof pid === 'object' ? pid : this.project(pid);
    if (!p) return false;
    return this.legacy ? this.can(p, 'recordProgress') : R.canWriteDaily(p, this.me, kind);
  },
  /** ผู้ใช้เป็นผู้รับจ้างของโครงการ (เห็น/บันทึกเฉพาะรายงานของผู้รับจ้าง) */
  isContractorOf(pid) {
    const p = typeof pid === 'object' ? pid : this.project(pid);
    return !!p && R.roleOf(p, this.me?.email) === 'contractor';
  },
  _seeDaily(d) {
    const p = this.project(d.projectId);
    return this.legacy || (p && R.canSeeDailyRec(p, this.me, d));
  },
  /** รายงานประจำวันของโครงการ ชนิด kind (ใหม่ → เก่า) — kind = '*' ทุกชนิดที่ผู้ใช้เห็น */
  dailyOf(pid, kind = '') {
    return this.data.daily.filter((d) => d.projectId === pid && (kind === '*' || R.dailyKind(d) === kind) && this._seeDaily(d))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  },
  dailyAt(pid, date, kind = '') {
    return this.data.daily.find((d) => d.projectId === pid && d.date === date && R.dailyKind(d) === kind && this._seeDaily(d)) || null;
  },
  /** ไฟล์ PDF ของรายงาน (หมวดรายงานประจำวัน ผูกกับรายงาน) ใหม่ → เก่า */
  dailyDocs(d) {
    if (!d) return [];
    return this.data.files.filter((f) => f.projectId === d.projectId && f.updateId === d.id && f.category === DAILY_DOC_CATEGORY)
      .sort((a, b) => String(b.uploadedAt || '').localeCompare(String(a.uploadedAt || '')));
  },
  /** 1.0.14 บันทึกความคืบหน้า BOQ ที่กรอกพร้อมรายงานประจำวัน (รหัสผูกกับรายงาน) */
  dailyUpdateId(dailyId) { return `UD${String(dailyId || '').replace(/[^\w-]/g, '')}`.slice(0, 60); },
  dailyUpdate(d) { return d ? this.data.updates.find((u) => u.id === this.dailyUpdateId(d.id)) || null : null; },
  /**
   * บันทึกรายงานประจำวัน + รูปถ่าย — notify = ส่งอีเมลรายงานถึงผู้รับระดับ "ทุกเรื่อง" ทันที
   * 1.0.14: input.files เรียงลำดับรูปได้ — รูปใหม่ใช้ "new:<ลำดับใน files>" · input.captions = { รหัสรูป|new:i: คำบรรยาย }
   *         input.boq = { รหัสรายการ BOQ: ปริมาณ } → บันทึกความคืบหน้าของวันนั้น (ว่าง = ลบที่เคยบันทึกพร้อมรายงานนี้)
   */
  async saveDaily(input, files = [], { notify = false, onProgress, dryRun = false, alert = false } = {}) {
    this._assertNew('daily', 'รายงานประจำวัน');
    const p = this.project(input.projectId);
    const me = this.me;
    const old = input.id ? this.data.daily.find((x) => x.id === input.id) : null;
    if (old && !this._seeDaily(old)) throw permError('คุณไม่มีสิทธิ์แก้ไขรายงานนี้');
    const kind = old ? R.dailyKind(old) : R.dailyKind(input);
    if (kind === 'contractor') this._assertNewServer('1.0.15', 'Daily Report ของผู้รับจ้าง');
    // 1.0.15 แถวงานที่ทำ (เลือกหมวด/รายการ BOQ ได้) → ข้อความงานที่ทำ (ใช้ในอีเมลและแบบฟอร์ม) + ปริมาณงานตาม BOQ
    if (Array.isArray(input.rows)) {
      const items = this.boqOf(p.id);
      const rows = R.cleanWorkRows(input.rows).map((r) => (r.boq && !items.some((b) => b.id === r.boq) ? { ...r, boq: '' } : r));
      const descOf = (r) => r.w || (items.find((b) => b.id === r.boq)?.desc || '');
      input = { ...input, rows, work: rows.map((r) => joinWork(descOf(r), r.q, r.u)).filter(Boolean).join('\n') };
      if (kind === '' && !('boq' in input)) {
        const boq = {};
        rows.forEach((r) => { const q = parseFloat(String(r.q).replace(/,/g, '')); if (r.boq && Number.isFinite(q) && q) boq[r.boq] = (boq[r.boq] || 0) + q; });
        input.boq = boq;
      }
    }
    if (kind === 'contractor') delete input.boq;
    // 1.0.16 ความคืบหน้ารวม (%) ที่กรอกในรายงาน (โครงการที่คิดแบบกรอก % เอง) — เก็บในบันทึกความคืบหน้าที่ผูกกับรายงาน ไม่ใช่ในรายงาน
    const hasManual = kind === '' && Object.prototype.hasOwnProperty.call(input, 'manualPct');
    const manualPct = hasManual ? input.manualPct : undefined;
    if ('manualPct' in input) { input = { ...input }; delete input.manualPct; }
    if (hasManual && manualPct !== '' && !(Number.isFinite(+manualPct) && +manualPct >= 0 && +manualPct <= 100)) throw new Error('ความคืบหน้ารวมต้องเป็นตัวเลข 0–100');
    // ตรวจสิทธิ์และข้อมูลก่อนอัปโหลดรูป
    R.cleanDaily({ ...input, kind, id: old ? old.id : 'check' }, p, me, nowIso(), old);
    if (this.data.daily.some((x) => x.projectId === p.id && x.date === input.date && R.dailyKind(x) === kind && x.id !== old?.id)) {
      throw new Error('มีรายงานประจำวันของวันที่นี้แล้ว — เปิดรายงานเดิมเพื่อแก้ไข');
    }
    if (dryRun) return null; // 1.0.23 ตรวจอย่างเดียว (ก่อนเก็บรอส่งตอนออฟไลน์)
    const id = old ? old.id : uid('D');
    const tokens = [...(input.files || [])];
    const usesTokens = tokens.some((t) => /^new:\d+$/.test(String(t)));
    const newIds = [];
    let i = 0;
    for (const f0 of files) {
      i++;
      const n = i;
      onProgress?.(`กำลังเตรียมรูป ${n}/${files.length}`, (n - 1) / files.length);
      // 1.0.45 ย่อรูปจากกล้อง + ประทับวันเวลา/โครงการ (ปิดได้ที่ ตั้งค่า › บัญชีของฉัน)
      const f = await prepSitePhoto(f0, { lines: [`${p.code ? `${p.code} · ` : ''}${p.name}`, `รายงานประจำวัน ${fmt.date(input.date)}${R.dailyKind(input) === 'contractor' ? ' (ผู้รับจ้าง)' : ''} · ${this.me.name || this.me.email}`] });
      const rec = await this.uploadFile(p.id, DAILY_FILE_CATEGORY, f, { dailyId: id, note: `รายงานประจำวัน ${input.date}`,
        onProgress: (x) => onProgress?.(`กำลังอัปโหลดรูป ${n}/${files.length}`, (n - 1 + x) / files.length) });
      newIds.push(rec.id);
    }
    const realId = (t) => { const m = /^new:(\d+)$/.exec(String(t)); return m ? newIds[+m[1]] : t; };
    const fileIds = usesTokens ? tokens.map(realId).filter(Boolean) : tokens.concat(newIds);
    const captions = {};
    Object.entries(input.captions || {}).forEach(([k, v]) => { const rid = realId(k); if (rid && String(v || '').trim()) captions[rid] = String(v).trim(); });
    const boq = input.boq;
    input = { ...input, kind, captions };
    delete input.boq;
    let saved;
    if (this.serverRules) {
      saved = detachMail(await this.backend.saveDaily({ ...input, id, files: fileIds }, { notify: notify && kind === '', alert }));
    } else {
      const fresh = old && this.direct && this.backend.dailyOfProject ? (await this.backend.dailyOfProject(p.id)).find((x) => x.id === id) || old : old;
      saved = R.cleanDaily({ ...input, id, files: fileIds }, p, me, nowIso(), fresh);
      if (this.direct) await this.backend.saveDaily(saved, { isNew: !old });
      if (notify && kind === '') {
        const to = R.reportRecipients(p, 'daily', true, this.settings).filter((e) => e !== R.norm(me.email));
        if (to.length) {
          const rule = R.mailRules(this.settings).daily;
          const prog = this._progressMap([p], saved.date, R.addDaysIso(saved.date, -1))[p.id];
          // 1.0.26 รูปของวันนั้นตามจำนวนที่ตั้ง (ไฟล์เพิ่งอัปโหลดอยู่ใน this.data.files แล้ว)
          const ph = rule.parts.includes('photos') && rule.photos > 0 ? R.weeklyPhotos([saved], [], this.data.files.filter((f) => f.projectId === p.id), saved.date, saved.date, rule.photos) : { list: [], more: 0 };
          const photos = ph.list.map((x, i) => ({ cid: `ph${i + 1}`, date: x.date, caption: x.caption, src: x.src, file: { id: x.f.id, driveId: x.f.driveId || '', spDrive: x.f.spDrive || '', mime: x.f.mime, localBlob: !!x.f.localBlob } }));
          const m = R.dailyReportEmail({ p, daily: saved, subs: this.subsOf(p.id), reqs: this.reqsOf(p.id), settings: this.settings, today: saved.date, nowIso: nowIso(), appUrl: this.appUrl(), progress: prog, photos, photoMore: ph.more, parts: rule.parts });
          const msg = { to, kind: 'report', event: 'report-daily', ...m };
          if (photos.length) msg.inline = photos.map((x) => ({ cid: x.cid, file: x.file }));
          detachMail(saved, await this._mail([msg]).catch((e) => ({ error: e.message })));
        }
      }
    }
    this._upsert('daily', saved);
    this._commit();
    if (kind === '' && ((boq && typeof boq === 'object') || hasManual) && this.can(p, 'recordProgress')) {
      // ปริมาณงานตาม BOQ ของวันนั้น (และ % รวมที่กรอก) → บันทึกความคืบหน้า (กราฟ S-Curve รายงานประจำสัปดาห์ และแบบฟอร์มใช้ข้อมูลเดียวกัน)
      const uidLink = this.dailyUpdateId(saved.id);
      const prev = this.data.updates.find((u) => u.id === uidLink);
      const entries = boq && typeof boq === 'object' ? R.cleanEntries(boq, this.data.boq.filter((b) => b.projectId === p.id).map((b) => b.id)) : { ...(prev?.entries || {}) };
      const mp = hasManual ? (manualPct === '' ? '' : +manualPct) : (prev && prev.manualPct != null ? prev.manualPct : '');
      try {
        if (Object.keys(entries).length || mp !== '') {
          await this.saveUpdate({ ...(prev || {}), id: uidLink, projectId: p.id, date: saved.date, entries, manualPct: mp, note: prev?.note || `บันทึกพร้อมรายงานประจำวัน ${saved.date}`, issues: prev?.issues || '' });
        } else if (prev) {
          await this.deleteUpdate(uidLink);
        }
      } catch (ex) {
        saved._boqError = ex.message || String(ex);
      }
    }
    return saved;
  },
  /** 1.0.42 คำขอทำงานวันถัดไปของผู้รับจ้าง → ผู้ควบคุมงาน/เจ้าของโครงการอนุญาต (ทีละรายการ) · ผู้รับจ้างได้อีเมลผล */
  get dailyReqOn() { return !this.legacy && (this.mode !== 'gas' || !this.serverOutdated('1.0.42')); },
  async dailyReqAck(id, { rows, note } = {}) {
    const d = this.data.daily.find((x) => x.id === id);
    if (!d) throw new Error('ไม่พบรายงานนี้ (อาจถูกลบไปแล้ว)');
    if (!this._seeDaily(d)) throw permError('คุณไม่มีสิทธิ์ดูรายงานนี้');
    if (!this.dailyReqOn) throw new Error('อนุญาตคำขอทำงานในระบบได้หลังอัปเดต Code.gs เป็น 1.0.42');
    const p = this.project(d.projectId);
    let saved;
    if (this.serverRules) {
      saved = detachMail(await this.backend.dailyReqAck({ id, rows, note, updatedAt: d.updatedAt }));
    } else {
      saved = { ...d, reqAck: R.dailyReqAck(d, p, this.me, { rows, note }, nowIso()) };
      if (this.direct) await this.backend.saveDaily(saved, { isNew: false });
      const msgs = R.dailyReqMail(p, saved, this.me, this.appUrl());
      if (msgs.length) detachMail(saved, await this._mail(msgs).catch((e) => ({ error: e.message })));
    }
    this._upsert('daily', saved);
    this._commit();
    return saved;
  },
  /** 1.0.43 ผลคำขอทำงานที่ "ไม่อนุญาต/อนุญาตบางรายการ" ของรายงานที่ฉันเขียน (เมื่อวาน-วันนี้) — ผู้รับจ้างรู้ก่อนเริ่มงาน */
  dailyReqResultsForMe() {
    if (!this.dailyReqOn) return [];
    const from = R.addDaysIso(this.thaiNow().date, -1);
    const me = String(this.me?.email || '').toLowerCase();
    return this.data.daily.filter((d) => d.date >= from && d.kind === 'contractor' && String(d.createdByEmail || '').toLowerCase() === me && ['partial', 'no'].includes(R.dailyReqState(d)))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  },
  /** คำขอทำงานที่รอฉันอนุญาต (งานของฉัน/ตัวเลขบนเมนู) */
  dailyReqsForMe() {
    if (!this.dailyReqOn) return [];
    const today = this.thaiNow().date;
    const from = R.addDaysIso(today, -2); // 1.0.43 กรองวันที่ก่อน (รายงานหลายหมื่นฉบับ — ไม่ต้องคำนวณลายนิ้วมือคำขอทุกฉบับ)
    return this.data.daily.filter((d) => d.date >= from && d.kind === 'contractor' && (d.request || []).length && R.dailyReqNeedsMe(d, this.project(d.projectId), this.me, today) && this._seeDaily(d))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  },

  async deleteDaily(id) {
    const d = this.data.daily.find((x) => x.id === id);
    if (!d) return;
    this._assertNew('daily', 'รายงานประจำวัน');
    if (!this._seeDaily(d) || !this.canWriteDaily(d.projectId, R.dailyKind(d))) throw permError('คุณไม่มีสิทธิ์ลบรายงานประจำวันนี้');
    const linked = R.dailyKind(d) === '' ? this.dailyUpdate(d) : null;
    if (linked && this.can(d.projectId, 'recordProgress')) await this.deleteUpdate(linked.id);
    if (this.cloud) await this.backend.deleteDaily(id, d.projectId);
    this.data.daily = this.data.daily.filter((x) => x.id !== id);
    this._commit();
  },

  /** เอกสารในคลังที่ผู้ใช้เห็นได้ (ผู้ดูแลเห็นรายการที่ปิดใช้ด้วย) */
  libraryItems() {
    const kinds = Object.keys(R.LIB_KINDS);
    const me = this.me;
    const vis = this.visibleProjects();
    return this.data.library.filter((it) => this.legacy || R.canSeeLibrary(it, me, vis))
      .sort((a, b) => (kinds.indexOf(a.kind) - kinds.indexOf(b.kind)) || ((+a.order || 0) - (+b.order || 0)) || String(a.title).localeCompare(String(b.title), 'th'));
  },
  libraryFor(use, category = '', workType = '') { return R.libraryFor(this.libraryItems(), use, category, workType); },
  /** เพิ่ม/แก้ไขเอกสารในคลัง — file = ไฟล์ใหม่ (ถ้ามี) */
  async saveLibrary(input, file = null, onProgress) {
    this._assertNew('library', 'คลังแบบฟอร์ม');
    const me = this.me;
    const old = input.id ? this.data.library.find((x) => x.id === input.id) : null;
    // 1.0.29 ผู้ดูแลระบบ: ทุกรายการ · คนในแผนก: เพิ่มในห้องเอกสารแผนก (PDF) และแก้/ลบรายการที่ตนเพิ่ม
    if (!R.canManageLibrary(old, me)) throw permError(old ? 'แก้ไขได้เฉพาะเอกสารที่คุณเพิ่มในห้องเอกสารแผนก' : 'เฉพาะผู้ดูแลระบบและคนในแผนกเท่านั้นที่เพิ่มเอกสารในคลังได้');
    if (!me.isAdmin && this.mode === 'gas' && this.serverOutdated('1.0.29')) throw new Error('คนในแผนกเพิ่มเอกสารได้หลังอัปเดต Code.gs เป็น 1.0.29');
    if (!me.isAdmin && file && !(/pdf/i.test(file.type || '') || /\.pdf$/i.test(file.name || ''))) throw new Error('ห้องเอกสารแผนกรับไฟล์ PDF');
    const saving = R.cleanLibrary({ ...input, file: file ? { name: file.name, localBlob: true } : input.file }, me, nowIso(), old);
    const priv = R.libAudience(saving) === 'dept';
    let fileRec = input.file || null;
    if (file) {
      if (file.size > this.maxUploadBytes()) throw new Error(`ไฟล์ "${file.name}" ใหญ่เกิน ${Math.round(this.maxUploadBytes() / 1048576)} MB`);
      if (this.cloud) fileRec = await this.backend.uploadLibraryFile(file, onProgress, { private: priv });
      else {
        const fid = uid('LF');
        await idb.put(fid, file);
        fileRec = { id: fid, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, localBlob: true };
        if (old?.file?.localBlob && old.file.id) idb.del(old.file.id).catch(() => {});
      }
      onProgress?.(1);
    }
    let saved;
    if (this.serverRules) saved = await this.backend.saveLibrary({ ...input, file: fileRec });
    else {
      saved = R.cleanLibrary({ ...input, id: old ? old.id : uid('L'), file: fileRec }, me, nowIso(), old);
      if (this.direct) await this.backend.saveLibrary(saved, { isNew: !old });
    }
    this._upsert('library', saved);
    this._commit();
    return saved;
  },
  async deleteLibrary(id) {
    this._assertNew('library', 'คลังแบบฟอร์ม');
    const rec = this.data.library.find((x) => x.id === id);
    if (!R.canManageLibrary(rec || null, this.me)) throw permError('ลบได้เฉพาะเอกสารที่คุณเพิ่มในห้องเอกสารแผนก (ผู้ดูแลระบบลบได้ทุกรายการ)');
    if (this.cloud) await this.backend.deleteLibrary(id, rec);
    else if (rec?.file?.localBlob) await idb.del(rec.file.id).catch(() => {});
    this.data.library = this.data.library.filter((x) => x.id !== id);
    this._commit();
  },
  /** ลิงก์เปิด/ดาวน์โหลดเอกสารในคลัง */
  async libraryUrls(it) {
    // 1.0.29 เอกสารที่ไม่ได้แชร์ลิงก์ (ห้องเอกสารแผนก/ระเบียบ) — ดึงผ่านระบบ ตรวจสิทธิ์ก่อนส่ง
    if (this.mode === 'gas' && it.file?.private && it.file.driveId) return this.backend.libraryFileUrls(it);
    if (it.file && (it.file.driveId || it.file.localBlob)) return this.fileUrls({ ...it.file, id: it.file.id || it.id });
    const u = /^https?:\/\//i.test(String(it.url || '')) ? it.url : '';
    return { open: u, preview: u, download: u };
  },

  // ---------- อีเมลรายงาน ----------
  /** ผลงาน/แผนของแต่ละโครงการ ณ วันที่ (prev = วันที่เทียบ) */
  _progressMap(projects, iso, prevIso) {
    const out = {};
    for (const p of projects) {
      const items = this.boqOf(p.id);
      const ups = this.updatesOf(p.id);
      const att = this.attendanceOf(p.id);
      const a = analyze(p, items, ups, this.settings, iso, att);
      out[p.id] = { actual: a.actual, plan: a.plan, daysLeft: a.daysLeft, status: a.status, prevActual: prevIso ? progressAt(p, items, ups, prevIso, att) : null };
    }
    return out;
  },
  /** สร้างอีเมลรายงานในหน้าเว็บ (SharePoint / OneDrive / โหมดทดลอง) */
  reportPlan(kind, { projectId = '', date = '', month = '', ids: only = null, testTo = '', force = false } = {}) {
    const today = date || thaiNow().date;
    const projects = projectId ? [this.project(projectId)].filter(Boolean) : this.visibleProjects();
    const ids = new Set(projects.map((p) => p.id));
    const of = (t) => this.data[t].filter((x) => !x.projectId ? !projectId : ids.has(x.projectId));
    const c = { projects, subs: of('subs'), reqs: of('reqs'), settings: this.settings, nowIso: nowIso(), today, appUrl: this.appUrl() };
    // 1.0.27 เฉพาะโครงการที่ถึงเวลา · ส่งทดสอบถึงคนเดียว · ฉบับพิมพ์ (ไม่ตรวจผู้รับ)
    if (only) c.ids = only;
    if (testTo) c.testTo = testTo;
    if (force) c.force = true;
    if (kind === 'reminders') { c.meetings = of('meetings'); return R.reminderPlan(c); }
    if (kind === 'daily') {
      c.daily = of('daily');
      // 1.0.26 ผลงานเทียบแผน ณ วันนี้ (เทียบเมื่อวาน) และรูปถ่ายของวันนี้
      const dp = [R.mailRules(this.settings).daily.parts, ...projects.map((p) => R.mailRules(this.settings, p).daily.parts)].flat();
      if (dp.includes('progress')) c.progress = this._progressMap(projects, today, R.addDaysIso(today, -1));
      if (dp.includes('photos')) c.files = of('files');
      return R.dailyPlan(c);
    }
    if (kind === 'weekly') {
      Object.assign(c, { daily: of('daily'), updates: of('updates'), meetings: of('meetings'), progress: this._progressMap(projects, today, R.addDaysIso(today, -7)) });
      // 1.0.25 S-Curve ณ วันที่ส่ง + รูปถ่ายของสัปดาห์
      c.curves = {};
      for (const p of projects) { try { c.curves[p.id] = weeklyCurve(p, this.boqOf(p.id), this.updatesOf(p.id), today, this.attendanceOf(p.id)); } catch { c.curves[p.id] = null; } }
      // 1.0.46 งานตามแผน 2 สัปดาห์ข้างหน้า
      c.ahead = {};
      for (const p of projects) { try { c.ahead[p.id] = lookaheadRows(p, this.boqOf(p.id), this.updatesOf(p.id), today, 14, this.attendanceOf(p.id)); } catch { c.ahead[p.id] = null; } }
      c.files = of('files');
      c.punch = [...this.punchCache.values()].flat(); // 1.0.38 สรุปรายการแก้ไขงาน (ที่โหลดไว้)
      c.qc = [...this.qcCache.values()].flat(); c.chg = [...this.chgCache.values()].flat(); // 1.0.39
      return R.weeklyPlan(c);
    }
    c.month = /^\d{4}-\d{2}$/.test(month) ? month : R.prevMonth(today);
    c.progress = this._progressMap(projects, R.monthEnd(c.month));
    c.daily = of('daily'); // 1.0.46 เหตุด้านความปลอดภัยของเดือน
    if (!projectId) return R.monthlyPlan(c).filter((m) => m.to.length);
    const p = projects[0];
    if (!p) return [];
    const m = R.monthlyReportEmail({ rows: [R.monthRow(p, c.progress[p.id], c.subs, c.reqs, c.settings, c.month, c.nowIso, c.daily)], month: c.month, settings: c.settings, appUrl: c.appUrl });
    return [{ to: [R.norm(p.ownerEmail)].filter(R.validEmail), kind: 'report', event: 'report-monthly', projectId: p.id, ...m }].filter((x) => x.to.length);
  },
  /** สิทธิ์สั่งส่งรายงาน (เหมือนเซิร์ฟเวอร์) */
  canSendReport(kind, projectId = '') {
    const me = this.me;
    const p = projectId ? this.project(projectId) : null;
    if (kind === 'reminders' || (!p && kind !== 'monthly')) return !!me.isAdmin;
    if (kind === 'monthly') return !!(me.isAdmin || me.isExec || (p && R.isOwner(p, me)));
    return !!p && (this.can(p, 'recordProgress') || R.isOwner(p, me) || me.isAdmin);
  },
  /** ดูตัวอย่างอีเมล: [{ to, subject, html, event }] — 1.0.25 รูป S-Curve/รูปถ่ายแสดงในตัวอย่างด้วย */
  async reportPreview(kind, opts = {}) {
    if (!this.canSendReport(kind, opts.projectId)) throw permError('คุณไม่มีสิทธิ์ดูหรือส่งรายงานนี้');
    this._assertNew('', 'อีเมลรายงาน');
    const msgs = this.serverRules ? (await this.backend.report(kind, { ...opts, send: false })).msgs || [] : this.reportPlan(kind, opts);
    const out = [];
    for (const m of msgs) {
      if (!m.inline?.length) { out.push(m); continue; }
      const r = await this._inlineResolve(m, { preview: true });
      const { inline, ...rest } = m;
      out.push({ ...rest, html: R.inlineToSrc(r.html, r.map), images: r.images.length });
    }
    return out;
  },
  /** 1.0.25 รูปในอีเมล (m.inline) → { html (รูปที่ไม่ได้ถูกแทนด้วยข้อความ), images:[{ cid, mime, base64, name }], map:{ cid: dataUrl } }
   *  preview = รูปเล็กสำหรับดูตัวอย่าง · ส่งจริงจำกัดขนาดรวม ~2.4 MB (Microsoft Graph รับคำสั่งส่งอีเมลได้ไม่เกิน 4 MB) */
  async _inlineResolve(m, { preview = false, budget = 2.4 * 1048576 } = {}) {
    let html = m.html;
    const images = [], map = {};
    let total = 0;
    for (const it of m.inline || []) {
      let url = '';
      try {
        if (it.sheet) {
          // 1.0.28 ภาพแผ่นแผนงาน (ตัววาดเดียวกับเซิร์ฟเวอร์)
          const S = await import('./sheetimg.js');
          url = `data:image/png;base64,${S.toBase64(S.sheetPng(it.sheet, it.geom).png)}`;
        } else if (it.chart) url = (await import('./mailchart.js')).curvePng(it.chart, { scale: preview ? 1.5 : 2 });
        else if (it.file) {
          const rec = this.data.files.find((f) => f.id === it.file.id) || it.file;
          url = await this.photoSrc(rec, { max: preview ? 480 : 1000, thumb: preview });
        }
      } catch { url = ''; }
      const mt = /^data:(image\/[\w.+-]+);base64,(.*)$/.exec(url || '');
      const bytes = mt ? Math.floor(mt[2].length * 0.75) : 0;
      if (!mt || (!preview && total + bytes > budget)) {
        html = R.dropInline(html, it.cid, it.chart || it.sheet ? '(สร้างภาพ S-Curve ไม่ได้ — ดูตัวเลขในตาราง)' : '(เปิดรูปนี้ไม่ได้ — ดูในระบบ)');
        continue;
      }
      total += bytes;
      map[it.cid] = url;
      images.push({ cid: it.cid, mime: mt[1], base64: mt[2], name: it.chart || it.sheet ? 's-curve.png' : `${it.cid}.${/png/.test(mt[1]) ? 'png' : 'jpg'}` });
    }
    return { html, images, map };
  },
  /** 1.0.27 ส่งทดสอบรูปแบบอีเมลถึงอีเมลของตัวเองเท่านั้น (ผู้ดูแลระบบ · เจ้าของโครงการสำหรับรายงานของโครงการตน) */
  canTestReport(kind, projectId = '') {
    const p = projectId ? this.project(projectId) : null;
    return !!this.me.isAdmin || (!!p && (kind === 'daily' || kind === 'weekly') && R.isOwner(p, this.me));
  },
  async testReport(kind, opts = {}) {
    if (!this.canTestReport(kind, opts.projectId)) throw permError('เฉพาะผู้ดูแลระบบ (หรือเจ้าของโครงการสำหรับรายงานของโครงการตน) เท่านั้นที่ส่งทดสอบได้');
    const me = R.norm(this.me.email);
    if (!R.validEmail(me)) throw new Error('ยังไม่ได้ระบุอีเมลของคุณ — ตั้งได้ที่หน้า ตั้งค่า');
    if (this.serverRules) {
      if (this.serverOutdated('1.0.27')) throw new Error('ส่งทดสอบได้หลังอัปเดต Code.gs เป็น 1.0.27');
      return this.backend.testReport(kind, opts);
    }
    let msgs = this.reportPlan(kind, { ...opts, testTo: me });
    if (kind === 'reminders' || kind === 'monthly') {
      msgs = msgs.slice(0, 2).map((m) => ({ ...m, to: [me], subject: `[ทดสอบ] ${m.subject}`, test: true,
        html: `<p style="margin:0 0 10px;padding:8px 12px;background:#FFF6D6;border:1px solid #F0D58C;border-radius:6px;font-size:13px;color:#7A5A00">อีเมลทดสอบรูปแบบ — ฉบับจริงส่งถึง ${m.to.length} คน</p>${m.html}` }));
    }
    msgs = msgs.filter((m) => m.to.length === 1 && m.to[0] === me).slice(0, kind === 'reminders' || kind === 'monthly' ? 2 : 1);
    if (!msgs.length) return { sent: 0, none: true };
    const r = await this._mail(msgs);
    return { sent: r.sent || 0, simulated: this.mode === 'local', subjects: msgs.map((m) => m.subject), to: me, skipped: !!r.skipped };
  },
  /** 1.0.27 รายงานประจำสัปดาห์ฉบับพิมพ์ (ทั้งฉบับ รวม S-Curve ตาราง และรูป) — ผู้ที่ดูโครงการได้และไม่ใช่ผู้รับจ้าง */
  canSeeWeekly(pid) {
    const p = this.project(pid);
    return !!p && this.canView(p) && (this.me.isAdmin || this.me.isExec || this.me.isDept || R.roleOf(p, this.me.email) !== 'contractor');
  },
  async weeklyPrint(pid, date) {
    if (!this.canSeeWeekly(pid)) throw permError('คุณไม่มีสิทธิ์ดูรายงานประจำสัปดาห์ของโครงการนี้');
    const m = this.reportPlan('weekly', { projectId: pid, date, force: true })[0];
    if (!m) return null;
    const r = m.inline?.length ? await this._inlineResolve(m, { budget: 8 * 1048576 }) : { html: m.html, map: {} };
    return { subject: m.subject, html: R.inlineToSrc(r.html, r.map) };
  },
  /** ส่งรายงานทันที — คืน { sent, failed, skipped } */
  async sendReport(kind, opts = {}) {
    if (!this.canSendReport(kind, opts.projectId)) throw permError('คุณไม่มีสิทธิ์ส่งรายงานนี้');
    this._assertNew('', 'อีเมลรายงาน');
    if (this.serverRules) {
      const r = await this.backend.report(kind, { ...opts, send: true });
      if (this.me.isAdmin && this.backend.jobs) this.meta.jobs = await this.backend.jobs('status').catch(() => this.meta.jobs);
      return r;
    }
    const msgs = this.reportPlan(kind, opts);
    const r = await this._mail(msgs);
    const res = { sent: r.sent || 0, failed: 0, skipped: r.skipped ? msgs.reduce((n, m) => n + m.to.length, 0) : 0, simulated: !!r.simulated, count: msgs.length };
    const today = thaiNow().date;
    const month = /^\d{4}-\d{2}$/.test(opts.month || '') ? opts.month : R.prevMonth(opts.date || today);
    if (!opts.projectId && this.me.isAdmin && !r.skipped && (kind === 'monthly' ? month === R.prevMonth(today) : (opts.date || today) === today)) {
      const log = { ...(this.settings.jobLog || {}) };
      log[kind] = kind === 'monthly' ? month : today;
      log[`${kind}At`] = nowIso();
      log[`${kind}Res`] = { sent: res.sent, failed: 0, skipped: res.skipped, by: this.me.email };
      if (kind === 'daily' || kind === 'weekly') {
        log.P = { ...(log.P || {}) };
        log.P[kind] = { ...(log.P[kind] || {}) };
        for (const m of msgs) if (m.projectId) log.P[kind][m.projectId] = log[kind];
      }
      await this.saveSettings({ jobLog: log }).catch(() => {});
    }
    return res;
  },
  /** อีเมลอัตโนมัติที่ถึงเวลาแต่ยังไม่ได้ส่ง (SharePoint / OneDrive / โหมดทดลอง — Google ส่งเองที่เซิร์ฟเวอร์) */
  pendingJobs() {
    if (this.serverRules || this.legacy || !this.me.isAdmin) return [];
    return R.dueJobs(this.settings, thaiNow(), this.settings.jobLog || {}, this.visibleProjects());
  },
  async runPendingJobs(onProgress) {
    const out = {};
    const now = thaiNow();
    for (const kind of this.pendingJobs()) {
      onProgress?.(kind);
      // 1.0.27 รายงานประจำวัน/สัปดาห์: เฉพาะโครงการที่ถึงเวลาตามค่าตั้งของโครงการ
      const ids = kind === 'daily' || kind === 'weekly' ? R.dueProjects(kind, this.settings, this.visibleProjects(), now, this.settings.jobLog || {}) : null;
      out[kind] = await this.sendReport(kind, { date: now.date, ...(ids ? { ids } : {}) });
      if (ids && ids.length) {
        const log = { ...(this.settings.jobLog || {}) };
        log.P = { ...(log.P || {}) };
        log.P[kind] = { ...(log.P[kind] || {}) };
        for (const id of ids) log.P[kind][id] = now.date;
        log[kind] = now.date;
        await this.saveSettings({ jobLog: log }).catch(() => {});
      }
    }
    return out;
  },
  thaiNow,

  _assertSubs() {
    if (this.legacy) throw new Error('ระบบหลังบ้าน (Code.gs) ยังเป็นเวอร์ชัน 1.0.0 — ให้ผู้ดูแลอัปเดต Code.gs เป็นเวอร์ชัน 1.0.1 ก่อนใช้งานเรื่องขออนุมัติ');
  },

  async _uploadAttachments(pid, subId, files, label, onProgress) {
    const ids = [];
    let i = 0;
    for (const file of files || []) {
      i++;
      const n = i;
      const rec = await this.uploadFile(pid, SUB_FILE_CATEGORY, file, {
        subId, note: label,
        onProgress: (f) => onProgress?.(`กำลังอัปโหลดไฟล์แนบ ${n}/${files.length}`, (n - 1 + f) / files.length),
      });
      ids.push(rec.id);
    }
    return ids;
  },

  /** ส่งเรื่องใหม่ — input: { category, title, detail, requiredId } */
  async createSubmission(pid, input, files = [], onProgress) {
    this._assertSubs();
    const p = this.project(pid);
    const me = this.me;
    if (!this.can(p, 'submit')) throw permError('คุณไม่มีสิทธิ์ส่งเรื่องในโครงการนี้');
    // ตรวจข้อมูลก่อนอัปโหลดไฟล์ (ไม่ให้มีไฟล์ค้างเมื่อข้อมูลไม่ครบ)
    R.createSubmission(p, { ...input, id: 'check' }, me, nowIso(), this.data.subs);
    const id = uid('S');
    const fileIds = await this._uploadAttachments(pid, id, files, `แนบกับเรื่อง: ${String(input.title || '').trim()}`, onProgress);
    if (input.vote) input = { ...input, vote: voteWithFiles(input.vote, fileIds) };
    onProgress?.('กำลังส่งเรื่อง…', 1);
    let res;
    if (this.serverRules) {
      res = await this.backend.createSubmission({ projectId: pid, id, input: { ...input, files: fileIds } });
    } else {
      const existing = this.direct ? await this.backend.subsOfProject(pid) : this.data.subs;
      const out = R.createSubmission(p, { ...input, id, files: fileIds }, me, nowIso(), existing);
      if (this.direct) await this.backend.saveSub(out.sub, { isNew: true });
      res = { sub: out.sub, event: out.event };
    }
    this._upsert('subs', res.sub);
    this._commit();
    if (!this.serverRules) res.mail = await this._mail(this.subMails(p, res.event, res.sub)).catch((e) => ({ error: e.message }));
    return res;
  },

  /** ทำรายการกับเรื่อง: approve | reject | resubmit | cancel | comment | openVote | vote | closeVote */
  async actSubmission(subId, action, { comment = '', changes = null, option = '', vote = null } = {}, files = [], onProgress) {
    this._assertSubs();
    const cur = this.sub(subId);
    if (!cur) throw new Error('ไม่พบเรื่องนี้ (อาจถูกลบไปแล้ว)');
    const p = this.project(cur.projectId);
    const me = this.me;
    const ch = changes || { comment };
    // ตรวจสิทธิ์และเหตุผลก่อนอัปโหลดไฟล์แนบ
    // ตรวจสิทธิ์ก่อน (ไฟล์ของตัวเลือกโหวตยังไม่มี id จึงตรวจแบบไม่ผูกไฟล์)
    const preVote = vote ? voteWithFiles(vote, []) : null;
    R.act(cur, p, me, action, { comment: comment || (files.length && action === 'comment' ? 'แนบไฟล์' : ''), changes: ch, option, vote: preVote }, nowIso());
    const fileIds = await this._uploadAttachments(p.id, subId, files, `แนบกับเรื่อง ${R.subNo(cur)} (${R.ACTIONS[action] || action})`, onProgress);
    if (vote) vote = voteWithFiles(vote, fileIds);
    onProgress?.('กำลังบันทึก…', 1);
    let res;
    if (this.serverRules) {
      res = await this.backend.actSubmission({ id: subId, action, comment, changes: ch, files: fileIds, option, vote });
    } else {
      const fresh = this.direct ? (await this.backend.getSub(subId, cur.projectId)) || cur : cur;
      const out = R.act(fresh, p, me, action, { comment, changes: ch, files: fileIds, option, vote }, nowIso());
      if (this.direct) await this.backend.saveSub(out.sub, { prev: fresh.updatedAt });
      res = { sub: out.sub, event: out.event };
    }
    this._upsert('subs', res.sub);
    this._commit();
    if (!this.serverRules) res.mail = await this._mail(this.subMails(p, res.event, res.sub)).catch((e) => ({ error: e.message }));
    return res;
  },

  // ---------- รายการเอกสารที่ต้องส่ง ----------
  async saveRequired(pid, list) {
    this._assertSubs();
    this._need(pid, 'manageRequired', 'คุณไม่มีสิทธิ์กำหนดรายการเอกสารที่ต้องส่ง');
    const clean = list.map((r, i) => ({
      id: r.id || uid('Q'), projectId: pid, title: String(r.title || '').trim(), category: r.category || '',
      dueType: R.DUE_TYPES[r.dueType] ? r.dueType : 'afterStart', dueDays: Math.max(0, Math.round(+r.dueDays || 0)),
      dueDate: r.dueType === 'date' ? (r.dueDate || '') : '', note: String(r.note || '').trim(), order: i + 1,
      doneDate: /^\d{4}-\d{2}-\d{2}$/.test(String(r.doneDate || '')) ? r.doneDate : '',
    })).filter((r) => r.title);
    const saved = this.cloud ? await this.backend.saveRequired(pid, clean) : clean;
    this.data.reqs = this.data.reqs.filter((r) => r.projectId !== pid).concat(saved);
    this._commit();
    return saved;
  },

  // ---------- OneDrive: สิทธิ์เข้าถึงโฟลเดอร์ ----------
  /** รายชื่อที่ต้องแชร์โฟลเดอร์หลักให้: write = ต้องบันทึกข้อมูลได้ (มีสิทธิ์ใดๆ ในโครงการ) / read = ดูอย่างเดียว */
  oneDriveAccessList() {
    const map = new Map();
    const add = (email, why, write) => {
      const e = R.norm(email);
      if (!R.validEmail(e)) return;
      const x = map.get(e) || { email: e, why: [], write: false };
      if (!x.why.includes(why)) x.why.push(why);
      x.write = x.write || write;
      map.set(e, x);
    };
    const s = this.settings;
    for (const e of R.parseList(s.admins)) if (!e.startsWith('@')) add(e, 'ผู้ดูแลระบบ', true);
    for (const e of R.parseList(s.executives)) if (!e.startsWith('@')) add(e, 'ผู้บริหาร', false);
    // สมาชิกแผนกต้องเขียนไฟล์ห้องแผนกได้ (และอ่านทุกโครงการ)
    for (const e of R.parseList(s.deptMembers)) if (!e.startsWith('@')) add(e, 'สมาชิกแผนก', true);
    for (const p of this.data.projects) {
      for (const m of R.members(p)) {
        const write = m.role === 'owner' || R.permsOf(p, m.role).length > 0;
        add(m.email, R.ROLES[m.role]?.label || m.role, write);
      }
    }
    const me = R.norm(this.me.email);
    return [...map.values()].filter((x) => x.email !== me).sort((a, b) => (b.write - a.write) || a.email.localeCompare(b.email));
  },
  async shareOneDrive(list, opts = {}) {
    if (this.mode !== 'onedrive') throw new Error('ใช้ได้เฉพาะเมื่อเก็บข้อมูลใน OneDrive');
    if (!this.me.isAdmin) throw permError('เฉพาะผู้ดูแลระบบเท่านั้นที่แชร์โฟลเดอร์ได้');
    return this.backend.shareRoot(list, { ...opts, message: `เชิญเข้าใช้ระบบติดตามโครงการ ${this.settings.orgName || ''}`.trim() });
  },

  // ---------- ตั้งค่า ----------
  async saveSettings(s) {
    if (!this.legacy && !this.me.isAdmin) throw permError('เฉพาะผู้ดูแลระบบเท่านั้นที่เปลี่ยนการตั้งค่ากลางได้');
    const merged = R.checkSettings({ ...this.data.settings, ...s });
    if (this.cloud) await this.backend.saveSettings(merged);
    this.data.settings = merged;
    if (this.direct) { this.msConf.mail = !!merged.spMail; saveConf(); }
    this._commit();
  },

  // ---------- สำรอง/ย้ายข้อมูล ----------
  exportBackup() {
    return {
      app: 'project-tracker', version: 2, exportedAt: nowIso(),
      data: { ...this.data, files: this.data.files.map((f) => ({ ...f })) },
    };
  },

  async importBackup(json, { replace = false, onProgress } = {}) {
    const src = json?.data || json;
    if (!src || !Array.isArray(src.projects)) throw new Error('ไฟล์สำรองไม่ถูกต้อง');
    // 1.0.9 ไฟล์สำรองที่ถูกแก้: รับเฉพาะอาร์เรย์ของออบเจกต์ที่มีรหัสปลอดภัย และค่ากลางที่ผ่านการตรวจ
    const d = {};
    for (const t of TABLES) {
      if (src[t] == null) continue;
      if (!Array.isArray(src[t])) throw new Error(`ไฟล์สำรองไม่ถูกต้อง (${t})`);
      d[t] = src[t].filter((r) => R.isPlainObj(r) && R.safeId(r.id, 1));
    }
    d.updates = (d.updates || []).filter((u) => R.validIsoDate(u.date)).map((u) => ({ ...u, entries: R.cleanEntries(u.entries) }));
    d.settings = R.isPlainObj(src.settings) ? R.checkSettings(src.settings) : {};
    if (!this.legacy && !this.me.isAdmin) throw permError('เฉพาะผู้ดูแลระบบเท่านั้นที่นำเข้าข้อมูลได้');
    if (this.cloud) {
      // ไฟล์จากที่เก็บอื่นใช้ข้ามระบบไม่ได้ ส่งไปเฉพาะลิงก์
      await this.backend.importAll({ ...d, files: (d.files || []).filter((f) => f.mime === 'link') }, onProgress);
      await this.refresh();
      return;
    }
    if (replace) this.data = { ...emptyData(), ...d };
    else {
      for (const t of TABLES) for (const x of d[t] || []) this._upsert(t, x);
      this.data.settings = { ...this.data.settings, ...(d.settings || {}) };
    }
    this._commit();
  },

  localCount() { return (readJSON(K_DATA) || {}).projects?.length || 0; },

  /** ย้ายข้อมูลจากโหมดทดลองขึ้นที่เก็บออนไลน์ที่เชื่อมต่ออยู่ */
  async migrateLocalToCloud(onProgress = () => {}) {
    const local = { ...emptyData(), ...(readJSON(K_DATA) || {}) };
    if (!local.projects.length) throw new Error('ไม่มีข้อมูลในโหมดทดลองให้ย้าย');
    onProgress('กำลังส่งข้อมูลโครงการ BOQ บันทึกความคืบหน้า และเรื่องขออนุมัติ…');
    const res = await this.backend.importAll({
      projects: local.projects, boq: local.boq, updates: local.updates, settings: local.settings,
      subs: local.subs, reqs: local.reqs, daily: local.daily || [], library: (local.library || []).filter((x) => x.url),
      files: local.files.filter((f) => f.mime === 'link'),
    }, onProgress);
    const idMap = res?.projectIds || {};
    await this.refresh();
    const blobs = local.files.filter((f) => f.localBlob);
    let i = 0;
    for (const f of blobs) {
      i++;
      onProgress(`กำลังอัปโหลดไฟล์ ${i}/${blobs.length}: ${f.name}`);
      const blob = await idb.get(f.id).catch(() => null);
      if (!blob) continue;
      const file = new File([blob], f.name, { type: f.mime });
      if (file.size > this.maxUploadBytes()) continue;
      const pid = idMap[f.projectId] || f.projectId;
      await this.backend.uploadFile({
        project: this.project(pid), projectId: pid, category: f.category, file, note: f.note || '',
        updateId: f.updateId || '', subId: f.subId || '', by: f.uploadedBy, byEmail: f.uploadedByEmail, id: f.id,
      });
    }
    // ไฟล์ในคลังแบบฟอร์ม (โหมดทดลองเก็บในเบราว์เซอร์) → อัปโหลดเข้าคลังของที่เก็บใหม่
    for (const it of (local.library || []).filter((x) => x.file?.localBlob)) {
      const blob = await idb.get(it.file.id).catch(() => null);
      if (!blob) continue;
      onProgress(`กำลังอัปโหลดแบบฟอร์ม: ${it.title}`);
      await this.saveLibrary({ ...it, id: '', file: null }, new File([blob], it.file.name, { type: it.file.mime })).catch(() => {});
    }
    await this.refresh();
  },

  /** โหลดข้อมูลตัวอย่าง (เฉพาะโหมดทดลอง) */
  loadDemo(demo) {
    for (const t of TABLES) if (demo[t]) this.data[t].push(...demo[t]);
    if (demo.settings) {
      const cur = R.parseList(this.data.settings?.deptMembers);
      this.data.settings = { ...(this.data.settings || {}), deptMembers: [...new Set([...cur, ...R.parseList(demo.settings.deptMembers)])].join(', ') };
    }
    this._commit();
  },

  clearLocal() {
    this.data = emptyData();
    this._commit();
    idb.clear().catch(() => {});
    this.clearOutbox();
  },
};

export { version as dataVersion };
