// ค่าตั้งค่าของเครื่องนี้ (เก็บใน localStorage)
export function readJSON(k, fallback = null) {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
export function writeJSON(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
}

const K_CONF = 'pt.conf.v1';

/**
 * mode: 'local' (โหมดทดลอง) | 'gas' (Google Drive ผ่าน Apps Script) | 'sharepoint' (Microsoft 365) | 'onedrive' (OneDrive)
 * sp: { tenant, clientId, site, folder, scopeMode: 'all' | 'selected' }
 */
export const conf = Object.assign(
  {
    mode: 'local', url: '', key: '', user: '', email: '', theme: 'auto', onboarded: false,
    motion: 'auto', // ภาพเคลื่อนไหว: auto (ตามการตั้งค่าเครื่อง) | full | off
    // token: รหัสเข้าสู่ระบบของ Google (ได้จากการยืนยันรหัส OTP ทางอีเมล)
    // actAs: (เฉพาะโหมดทดลอง) สลับเป็นผู้ใช้อื่นเพื่อทดสอบสิทธิ์
    token: '', actAs: '',
    sp: { tenant: '', clientId: '', site: '', folder: 'ProjectTracker', scopeMode: 'all', mail: false },
    od: { tenant: 'organizations', clientId: '', folder: 'ProjectTracker', driveId: '', itemId: '', mail: false },
  },
  readJSON(K_CONF, {}),
);
if (conf.mode === 'cloud') conf.mode = 'gas'; // ค่าจากเวอร์ชันแรก
conf.sp = { tenant: '', clientId: '', site: '', folder: 'ProjectTracker', scopeMode: 'all', mail: false, ...(conf.sp || {}) };
conf.od = { tenant: 'organizations', clientId: '', folder: 'ProjectTracker', driveId: '', itemId: '', mail: false, ...(conf.od || {}) };

/**
 * 1.0.34 เครื่องที่ใช้ร่วมกับผู้อื่น (conf.shared): รหัสเข้าสู่ระบบเก็บเฉพาะในแท็บนี้ (sessionStorage)
 * ปิดเบราว์เซอร์/แท็บแล้วต้องเข้าสู่ระบบใหม่ · ไม่ได้ใช้งาน 30 นาทีออกจากระบบเอง (app.js)
 */
const K_TAB_TOKEN = 'pt.token.tab';
export const SHARED_IDLE_MIN = 30;
if (conf.shared) { try { conf.token = sessionStorage.getItem(K_TAB_TOKEN) || ''; } catch { conf.token = ''; } }

/** 1.0.35 ที่เก็บข้อความส่วนตัวชั่วคราว (ร่างที่พิมพ์ค้าง คำค้นล่าสุด) — เครื่องที่ใช้ร่วมกับผู้อื่นเก็บเฉพาะในแท็บนี้ ปิดเบราว์เซอร์แล้วหาย */
export function privateStore() {
  try { return conf.shared ? sessionStorage : localStorage; } catch { return null; }
}

/** 1.0.35 ข้อมูลส่วนตัวที่เครื่องจำไว้ (ร่างที่พิมพ์ค้าง ร่างแบบฟอร์ม ลายเซ็น คำค้นล่าสุด) */
export const PRIVATE_KEYS = /^(pt-fdraft:|pt\.dy\.draft\.|pt\.fd\.|pt\.sig|pt\.qr\.|pt-search-recent)/;
/** ล้างข้อมูลส่วนตัวออกจากที่เก็บถาวรของเครื่อง (เปิดโหมดเครื่องที่ใช้ร่วมกับผู้อื่น) — store: localStorage | sessionStorage */
export function purgePrivate(which = 'local') {
  try { const S = which === 'session' ? sessionStorage : localStorage; Object.keys(S).filter((k) => PRIVATE_KEYS.test(k)).forEach((k) => S.removeItem(k)); } catch { /* ignore */ }
}

export function saveConf() {
  if (conf.shared) {
    try { if (conf.token) sessionStorage.setItem(K_TAB_TOKEN, conf.token); else sessionStorage.removeItem(K_TAB_TOKEN); } catch { /* ignore */ }
    writeJSON(K_CONF, { ...conf, token: '' });
    return;
  }
  try { sessionStorage.removeItem(K_TAB_TOKEN); } catch { /* ignore */ }
  writeJSON(K_CONF, conf);
}
