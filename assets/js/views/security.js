// 1.0.33 หน้าตรวจความปลอดภัย (ผู้ดูแลระบบ · ระบบหลังบ้าน Google)
// สรุปสิ่งที่ควรตรวจ · บัญชีผู้ใช้ (ใช้งานล่าสุด เครื่องที่เข้าสู่ระบบอยู่) · บันทึกการเข้าสู่ระบบ/เปิดไฟล์/เปลี่ยนสิทธิ์
import { store } from '../store.js';
import { esc, icon, toast, confirmBox, setBusy, fmt, emptyArt } from '../ui.js';
import { pageHead } from './common.js';
import { exportWorkbook } from '../excel.js';
import { APP_VERSION } from '../defaults.js';

const R = globalThis.PTRules;
const st = { rep: null, acc: 'all', q: '', act: 'all', aq: '', limit: 100, busy: false, err: '' };

const AUDIT_GROUPS = {
  all: ['ทั้งหมด', null],
  login: ['เข้าสู่ระบบ', ['login', 'login_fail', 'login_locked', 'login_blocked', 'logout_all', 'logout_others', 'stepup', 'stepup_fail', 'revoke', 'reactivate', 'rate_limit']],
  file: ['เปิดไฟล์', ['file_open']],
  perm: ['สิทธิ์และสมาชิก', ['members', 'transfer', 'settings']],
  project: ['โครงการ', ['project_close', 'project_open', 'project_delete', 'project_restore', 'project_purge']],
};
const BAD_ACTS = ['login_fail', 'login_locked', 'login_blocked', 'project_purge', 'rate_limit', 'stepup_fail'];

const ago = (iso) => {
  const t = Date.parse(iso || '');
  if (!isFinite(t)) return 'ยังไม่เคย';
  const d = Math.floor((Date.now() - t) / 864e5);
  return d <= 0 ? 'วันนี้' : d === 1 ? 'เมื่อวาน' : `${d} วันก่อน`;
};
const when = (iso) => (iso ? `${fmt.date(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}` : '–');

export async function renderSecurity(el) {
  if (!store.me.isAdmin) {
    el.innerHTML = `${pageHead('ตรวจความปลอดภัย')}<section class="panel"><div class="empty">${emptyArt('lock')}<h3>เฉพาะผู้ดูแลระบบ</h3><p>หน้านี้แสดงบัญชีผู้ใช้และบันทึกการเข้าสู่ระบบของทุกคน</p><a class="btn" href="#/settings">กลับหน้าตั้งค่า</a></div></section>`;
    return;
  }
  if (store.mode !== 'gas' || store.serverOutdated('1.0.33')) {
    const why = store.mode !== 'gas'
      ? 'หน้าตรวจความปลอดภัยใช้กับระบบหลังบ้าน Google (Apps Script) ซึ่งบันทึกการเข้าสู่ระบบและเปิดไฟล์ไว้ที่ฝั่งเซิร์ฟเวอร์ — โหมดนี้ยังไม่มีบันทึกดังกล่าว'
      : 'Code.gs บนเซิร์ฟเวอร์ยังเป็นรุ่นเก่า — push เวอร์ชัน 1.0.33 ขึ้น GitHub แล้วรอให้ระบบ Deploy เสร็จ';
    el.innerHTML = `${pageHead('ตรวจความปลอดภัย')}<section class="panel"><div class="empty">${emptyArt('shield')}<h3>ยังใช้หน้านี้ไม่ได้</h3><p>${why}</p><a class="btn" href="#/settings">กลับหน้าตั้งค่า</a></div></section>`;
    return;
  }
  if (!st.rep && !st.busy) load(el);
  draw(el);
}

async function load(el) {
  st.busy = true; st.err = '';
  draw(el);
  const [rep, health] = await Promise.allSettled([store.backend.securityReport(), store.backend.systemHealth ? store.backend.systemHealth() : Promise.resolve(null)]);
  if (rep.status === 'fulfilled') st.rep = rep.value; else st.err = rep.reason?.message || 'ตรวจไม่สำเร็จ';
  st.health = health.status === 'fulfilled' ? health.value : null; // Code.gs รุ่นก่อน 1.0.36 ไม่มีคำสั่งนี้ — ข้าม
  st.busy = false;
  if (document.body.contains(el)) draw(el);
}

function checks(r) {
  const out = [];
  const shared = (r.sharing || []).filter((x) => /ANYONE/.test(x.access));
  out.push(shared.length
    ? { tone: 'bad', t: 'ไฟล์ระบบถูกแชร์แบบ "ทุกคนที่มีลิงก์"', d: `${shared.map((x) => esc(x.what)).join(' และ ')} เปิดให้คนนอกเห็นได้ — เปิด Google Drive › คลิกขวา › แชร์ › "การเข้าถึงทั่วไป" เปลี่ยนเป็น "จำกัด"` }
    : { tone: 'ok', t: 'ฐานข้อมูลและโฟลเดอร์หลักไม่ได้แชร์ให้คนทั่วไป', d: (r.sharing || []).length ? 'ตรวจจากการตั้งค่าการแชร์ใน Google Drive' : 'ตรวจการแชร์ไม่ได้ (บัญชีที่ติดตั้งไม่มีสิทธิ์อ่านค่า) — ลองเปิดดูใน Google Drive เอง' });
  out.push(r.admins.length > 3
    ? { tone: 'warn', t: `ผู้ดูแลระบบ ${r.admins.length} คน — มากกว่าที่จำเป็น`, d: `ผู้ดูแลระบบเห็นและแก้ได้ทุกอย่าง ควรมี 1–3 คน: ${r.admins.map(esc).join(', ')} — แก้ที่ ตั้งค่า › ผู้ใช้และสิทธิ์` }
    : { tone: 'ok', t: `ผู้ดูแลระบบ ${r.admins.length} คน`, d: r.admins.map(esc).join(', ') });
  // 1.0.35 ผู้ดูแลระบบใช้อีเมลสาธารณะ (ถ้าบัญชีถูกเจาะ = เข้าได้ทุกอย่าง) · รายชื่อผู้ดูแลเปลี่ยนเมื่อเร็ว ๆ นี้
  const pubAdmins = r.admins.filter((e) => /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|msn|aol|proton(mail)?)\./i.test(e));
  if (pubAdmins.length) out.push({ tone: 'bad', t: `ผู้ดูแลระบบใช้อีเมลสาธารณะ ${pubAdmins.length} บัญชี`, d: `${pubAdmins.map(esc).join(', ')} — ผู้ดูแลระบบเห็นและแก้ได้ทุกอย่าง ควรใช้อีเมลองค์กร (มีการควบคุมบัญชีและกู้คืนได้) แก้ที่ ตั้งค่า › ผู้ใช้และสิทธิ์` });
  const since30 = Date.now() - 30 * 864e5;
  const adminChg = (r.audit || []).filter((x) => x.action === 'settings' && /(^|· )admins:/.test(x.detail || '') && Date.parse(x.at) > since30);
  if (adminChg.length) out.push({ tone: 'info', t: `รายชื่อผู้ดูแลระบบเปลี่ยน ${adminChg.length} ครั้งใน 30 วัน`, d: `ล่าสุดโดย ${esc(adminChg[0].email)} — ${esc((adminChg[0].detail.match(/admins: ([^·]*)/) || [])[1] || '')} · ตรวจว่าเป็นการเปลี่ยนที่ตั้งใจ`, f: 'perm' });
  out.push(r.policy.approval
    ? { tone: 'ok', t: 'ผู้ใช้ใหม่ต้องลงทะเบียนและได้รับอนุมัติก่อน', d: 'คนที่ได้ลิงก์ไปเข้าระบบเองไม่ได้' }
    : { tone: 'warn', t: 'ยังไม่ได้เปิดการลงทะเบียนแบบต้องอนุมัติ', d: 'แนะนำให้ติ๊ก "ผู้ใช้ใหม่ต้องลงทะเบียนและได้รับอนุมัติก่อน" ที่ ตั้งค่า › ผู้ใช้และสิทธิ์' });
  const idle = r.accounts.filter((a) => !a.admin && a.projects.length && a.idleDays != null && a.idleDays > 90);
  out.push(r.policy.inactiveDays
    ? { tone: 'ok', t: `ระงับบัญชีที่ไม่ได้ใช้งานเกิน ${r.policy.inactiveDays} วัน`, d: `ตอนนี้ถูกระงับ ${r.accounts.filter((a) => a.blocked).length} บัญชี` }
    : { tone: idle.length ? 'warn' : 'info', t: idle.length ? `${idle.length} บัญชีไม่ได้ใช้งานเกิน 90 วันแต่ยังเป็นสมาชิกโครงการ` : 'ยังไม่ได้ตั้งการระงับบัญชีที่ไม่ได้ใช้งาน', d: 'ตั้งได้ที่ ตั้งค่า › ความปลอดภัย (แนะนำ 90 วัน) — หรือให้เจ้าของโครงการถอดสมาชิกที่พ้นหน้าที่แล้ว', f: 'idle' });
  const co = r.closedOutside || [];
  out.push(!co.length
    ? { tone: 'ok', t: 'ไม่มีผู้รับจ้างค้างอยู่ในโครงการที่ปิดแล้ว', d: '' }
    : r.policy.closedGraceDays
      ? { tone: 'ok', t: `ผู้รับจ้างหมดสิทธิ์ ${r.policy.closedGraceDays} วันหลังปิดโครงการ`, d: `ในโครงการที่ปิดแล้ว ${co.length} รายการ · หมดสิทธิ์แล้ว ${co.filter((x) => x.locked).length}` }
      : { tone: 'warn', t: `ผู้รับจ้าง ${co.length} รายการยังเปิดดูโครงการที่ปิดแล้วได้`, d: `${[...new Set(co.map((x) => x.code || x.project))].map(esc).join(', ')} — ตั้ง "ผู้รับจ้างดูโครงการที่ปิดแล้วได้อีก" ที่ ตั้งค่า › ความปลอดภัย` });
  const os = r.outsideStaff || [];
  if (os.length) out.push({ tone: 'warn', t: `อีเมลสาธารณะ ${os.length} รายการมีบทบาทฝั่ง กฟผ.`, d: `${os.slice(0, 6).map((x) => `${esc(x.email)} (${esc(R.ROLES[x.role]?.label || x.role)} · ${esc(x.code || x.project)})`).join(', ')} — ตรวจว่าตั้งใจหรือไม่ ควรใช้อีเมลองค์กร` });
  const rh = r.rateHits || [];
  if (rh.length) out.push({ tone: 'bad', t: `ดึงไฟล์มากผิดปกติ ${rh.length} ครั้งใน 30 วัน`, d: `${[...new Set(rh.map((x) => x.email))].map(esc).join(', ')} เปิดไฟล์ผ่านระบบเกิน ${esc(r.downloadsPerHour)} ไฟล์ในชั่วโมงเดียว (ระบบหยุดให้ชั่วคราวแล้ว) — ตรวจว่าเป็นการใช้งานปกติหรือไม่ ถ้าไม่ใช่ กด "ให้ออกจากระบบ"`, f: 'login' });
  out.push(r.failCount >= 10
    ? { tone: 'warn', t: `ใส่รหัสผิด/ถูกระงับ ${r.failCount} ครั้งใน 30 วัน`, d: 'ดูรายละเอียดในบันทึกด้านล่าง (กลุ่ม "เข้าสู่ระบบ") — ถ้ามาจากอีเมลเดียวซ้ำ ๆ อาจมีคนพยายามเข้าบัญชี', f: 'login' }
    : { tone: 'ok', t: `ใส่รหัสผิด/ถูกระงับ ${r.failCount} ครั้งใน 30 วัน`, d: 'อยู่ในระดับปกติ', f: 'login' });
  return out;
}

const TONE_IC = { ok: 'check', warn: 'alert', bad: 'alert', info: 'shield' };

/** 1.0.36 สถานะระบบ: เวอร์ชัน ตัวตั้งเวลา อีเมล สำรองข้อมูล เขตเวลา พื้นที่เก็บค่า ขนาดฐานข้อมูล */
function healthChecks(h) {
  if (!h) return [];
  const out = [];
  const ver = (v) => String(v || '0').split('.').map((n) => +n || 0);
  const lt = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
  out.push(lt(h.version, APP_VERSION)
    ? { tone: 'warn', t: `Code.gs ${esc(h.version)} เก่ากว่าหน้าเว็บ ${esc(APP_VERSION)}`, d: 'รอ GitHub Actions Deploy ให้เสร็จ (แท็บ Actions ใน GitHub ต้องเป็นสีเขียว) — ถ้าเป็นสีแดง เปิดดูข้อความผิดพลาด' }
    : { tone: 'ok', t: `Code.gs ${esc(h.version)} ตรงกับหน้าเว็บ`, d: '' });
  const ageH = h.hourlyAt ? (Date.now() - Date.parse(h.hourlyAt)) / 3600e3 : null;
  out.push(h.hourly === false
    ? { tone: 'bad', t: 'ไม่มีตัวตั้งเวลารายชั่วโมง', d: 'อีเมลเตือนงานค้าง รายงานอัตโนมัติ สำรองข้อมูล และล้างถังขยะจะไม่ทำงาน — เปิด Apps Script แล้วรันฟังก์ชัน setup อีกครั้ง' }
    : ageH != null && ageH > 3
      ? { tone: 'bad', t: `ตัวตั้งเวลาไม่ได้ทำงานมา ${Math.floor(ageH)} ชั่วโมง`, d: 'ตรวจใน Apps Script › ตัวทริกเกอร์ (Triggers) ว่ามี hourlyJobs และไม่มีข้อผิดพลาดซ้ำ ๆ — หรือรัน setup อีกครั้ง' }
      : { tone: 'ok', t: 'ตัวตั้งเวลารายชั่วโมงทำงานอยู่', d: h.hourlyAt ? `ทำงานล่าสุด ${esc(when(h.hourlyAt))}` : 'ยังไม่มีบันทึกการทำงาน (เริ่มบันทึกตั้งแต่ 1.0.36)' });
  if (h.mailLeft != null) out.push(h.mailLeft < 20
    ? { tone: h.mailLeft < 5 ? 'bad' : 'warn', t: `โควตาอีเมลวันนี้เหลือ ${h.mailLeft} ฉบับ`, d: 'Google จำกัดจำนวนอีเมลต่อวัน (บัญชีทั่วไป 100 · Workspace 1,500) — ถ้าหมด รหัสเข้าสู่ระบบและอีเมลแจ้งเตือนจะส่งไม่ได้จนถึงพรุ่งนี้' }
    : { tone: 'ok', t: `โควตาอีเมลวันนี้เหลือ ${h.mailLeft} ฉบับ`, d: '' });
  const b = h.backup || {};
  const bAge = b.at ? (Date.now() - Date.parse(b.at)) / 864e5 : null;
  out.push(b.error
    ? { tone: 'bad', t: 'สำรองข้อมูลครั้งล่าสุดไม่สำเร็จ', d: `${esc(b.error)} — ระบบลองใหม่ในชั่วโมงถัดไป · กด "สำรองข้อมูลตอนนี้" ที่ ตั้งค่า › อีเมลอัตโนมัติ เพื่อดูสาเหตุ` }
    : bAge == null
      ? { tone: 'warn', t: 'ยังไม่มีการสำรองข้อมูลอัตโนมัติ', d: `ระบบสำรองทุกวันเวลา ${esc(h.backupHour)}:00 น. (ต้องมีตัวตั้งเวลา) — สำรองครั้งแรกได้ที่ ตั้งค่า › อีเมลอัตโนมัติ` }
      : bAge > 2
        ? { tone: 'warn', t: `สำรองข้อมูลล่าสุดเมื่อ ${Math.floor(bAge)} วันก่อน`, d: 'ปกติสำรองทุกวัน — ตรวจตัวตั้งเวลา' }
        : { tone: 'ok', t: 'สำรองข้อมูลอัตโนมัติเป็นปกติ', d: `ล่าสุด ${esc(when(b.at))}${b.count ? ` · เก็บไว้ ${esc(b.count)} ชุด` : ''}` });
  if (h.tz && h.tz !== 'Asia/Bangkok') out.push({ tone: 'warn', t: `เขตเวลาของ Apps Script เป็น ${esc(h.tz)}`, d: 'ควรเป็น Asia/Bangkok — วันที่ในรายงานและเวลาส่งอีเมลอาจคลาดเคลื่อน (แก้ใน appsscript.json หรือ Project Settings ของ Apps Script)' });
  const pp = h.props || {};
  const pct = pp.limit ? Math.round((pp.bytes / pp.limit) * 100) : 0;
  out.push({ tone: pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'ok', t: `พื้นที่เก็บค่าระบบใช้ไป ${pct}%`, d: `${Math.round(pp.bytes / 1024)} จาก ${Math.round(pp.limit / 1024)} KB · การเข้าสู่ระบบที่เก็บไว้ ${esc(pp.sessions)} รายการ (ยังใช้ได้ ${esc(pp.live)})${pp.sessions > pp.live ? ' — ระบบล้างรายการที่หมดอายุทุกชั่วโมง หรือกดล้างตอนนี้' : ''}`, f: pp.sessions > pp.live ? 'purge' : '' });
  const cpct = h.cellsLimit ? Math.round((h.cells / h.cellsLimit) * 100) : 0;
  const big = [...(h.sheets || [])].sort((a, b2) => b2.rows - a.rows).slice(0, 4).map((x) => `${esc(x.name)} ${x.rows.toLocaleString('th-TH')} แถว`).join(' · ');
  out.push({ tone: cpct >= 85 ? 'bad' : cpct >= 60 ? 'warn' : 'ok', t: `ฐานข้อมูลใช้ ${cpct}% ของขนาดสูงสุดของ Google Sheet`, d: `${(h.cells || 0).toLocaleString('th-TH')} จาก 10 ล้านช่อง · ตารางที่ใหญ่ที่สุด: ${big || '–'}` });
  return out;
}

function accRows(r) {
  const q = st.q.trim().toLowerCase();
  return r.accounts.filter((a) => {
    if (st.acc === 'outside' && !a.outside) return false;
    if (st.acc === 'idle' && !(a.idleDays != null && a.idleDays > 90)) return false;
    if (st.acc === 'blocked' && !a.blocked) return false;
    if (st.acc === 'online' && !a.sessions) return false;
    if (st.acc === 'staff' && !(a.admin || a.exec)) return false;
    return !q || `${a.email} ${a.name} ${a.projects.map((p) => p.code).join(' ')}`.toLowerCase().includes(q);
  });
}

function auditRows(r) {
  const g = AUDIT_GROUPS[st.act]?.[1];
  const q = st.aq.trim().toLowerCase();
  const code = Object.fromEntries(store.data.projects.map((p) => [p.id, p.code || p.name]));
  return r.audit.filter((x) => (!g || g.includes(x.action)) && (!q || `${x.email} ${x.label} ${x.target} ${x.detail} ${code[x.projectId] || ''}`.toLowerCase().includes(q)))
    .map((x) => ({ ...x, code: code[x.projectId] || '' }));
}

function draw(el) {
  const r = st.rep;
  const head = pageHead('ตรวจความปลอดภัย', 'สำหรับผู้ดูแลระบบ — บัญชีผู้ใช้ การแชร์ไฟล์ และบันทึกการเข้าสู่ระบบ/เปิดไฟล์/เปลี่ยนสิทธิ์',
    `<button class="btn" data-act="reload" ${st.busy ? 'disabled' : ''}>${icon('refresh')}ตรวจอีกครั้ง</button>${r ? `<button class="btn" data-act="xls">${icon('download')}ส่งออกบันทึก (Excel)</button>` : ''}`);
  if (!r) {
    el.innerHTML = `${head}<section class="panel"><div class="empty">${st.err ? `${emptyArt('alert')}<h3>ตรวจไม่สำเร็จ</h3><p>${esc(st.err)}</p>` : `<span class="spin"></span><p>กำลังตรวจ…</p>`}</div></section>`;
    bind(el);
    return;
  }
  const outside = r.accounts.filter((a) => a.outside).length;
  const online = r.accounts.filter((a) => a.sessions).length;
  const cs = checks(r);
  const warnN = cs.concat(healthChecks(st.health)).filter((c) => c.tone === 'warn' || c.tone === 'bad').length;
  const acc = accRows(r);
  const aud = auditRows(r);
  el.innerHTML = `${head}
  <section class="sec-sum" aria-label="สรุป">
    <div class="sec-tile ${warnN ? 'is-warn' : 'is-ok'}"><span>${icon(warnN ? 'alert' : 'shield')}ผลการตรวจ</span><b>${warnN ? `ควรแก้ ${warnN} ข้อ` : 'ไม่พบปัญหา'}</b><small>ตรวจเมื่อ ${esc(when(r.at))}</small></div>
    <div class="sec-tile"><span>ผู้ดูแลระบบ / ผู้บริหาร</span><b class="num">${r.admins.length} / ${r.execs.length}</b><small>สิทธิ์สูงสุด เห็นทุกโครงการ</small></div>
    <div class="sec-tile"><span>บัญชีนอกองค์กร</span><b class="num">${outside}</b><small>เข้าสู่ระบบได้ครั้งละ ${esc(r.policy.sessionDaysOutside)} วัน</small></div>
    <div class="sec-tile"><span>เข้าสู่ระบบอยู่</span><b class="num">${online}</b><small>บัญชีที่มีเครื่องเข้าสู่ระบบค้างอยู่</small></div>
  </section>

  <section class="panel">
    <header class="panel-head"><h2>${icon('shield')}สิ่งที่ควรตรวจ</h2></header>
    <ul class="sec-checks">${cs.map((c) => `<li class="sec-c tone-${c.tone}">${icon(TONE_IC[c.tone])}<div><b>${c.t}</b>${c.d ? `<p>${c.d}</p>` : ''}</div>${c.f ? `<button class="btn btn-sm btn-ghost" data-jump="${c.f}">ดูรายการ</button>` : ''}</li>`).join('')}</ul>
    <p class="hint sec-pol">${icon('sliders')}นโยบายตอนนี้: เข้าสู่ระบบครั้งละ ${esc(r.policy.sessionDays)} วัน (นอกองค์กร ${esc(r.policy.sessionDaysOutside)} วัน) · ระงับบัญชีไม่ได้ใช้งาน: ${r.policy.inactiveDays ? `${esc(r.policy.inactiveDays)} วัน` : 'ปิด'} · ผู้รับจ้างหลังปิดโครงการ: ${r.policy.closedGraceDays ? `${esc(r.policy.closedGraceDays)} วัน` : 'ไม่จำกัด'} — <a class="link" href="#/settings" data-to="sys-security">เปลี่ยนนโยบาย</a></p>
  </section>

  ${st.health ? `<section class="panel" id="sec-health">
    <header class="panel-head"><h2>${icon('database')}สถานะระบบ</h2><span class="muted">ตรวจเมื่อ ${esc(when(st.health.at))}</span></header>
    <ul class="sec-checks">${healthChecks(st.health).map((c) => `<li class="sec-c tone-${c.tone}">${icon(TONE_IC[c.tone])}<div><b>${c.t}</b>${c.d ? `<p>${c.d}</p>` : ''}</div>${c.f === 'purge' ? '<button class="btn btn-sm btn-ghost" data-act="purge-sess">ล้างตอนนี้</button>' : ''}</li>`).join('')}</ul>
  </section>` : ''}

  <section class="panel" id="sec-acc">
    <header class="panel-head"><h2>${icon('users')}บัญชีผู้ใช้ <small class="muted">${r.accounts.length} บัญชี</small></h2></header>
    <div class="sec-tools">
      <div class="chips" role="tablist" aria-label="กรองบัญชี">${[['all', 'ทั้งหมด'], ['staff', 'ผู้ดูแล/ผู้บริหาร'], ['outside', 'นอกองค์กร'], ['online', 'เข้าสู่ระบบอยู่'], ['idle', 'ไม่ได้ใช้เกิน 90 วัน'], ['blocked', 'ถูกระงับ']].map(([k, l]) => `<button class="chip-btn ${st.acc === k ? 'is-on' : ''}" role="tab" aria-selected="${st.acc === k}" data-acc="${k}">${l}</button>`).join('')}</div>
      <label class="search sec-q">${icon('search')}<input type="search" data-q="acc" value="${esc(st.q)}" placeholder="ค้นหาอีเมล ชื่อ หรือรหัสโครงการ" aria-label="ค้นหาบัญชี"></label>
    </div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="ตารางบัญชีผู้ใช้">
      <table class="hist sec-tbl">
        <thead><tr><th>บัญชี</th><th>กลุ่ม</th><th>ใช้งานล่าสุด</th><th class="r">เครื่องที่เข้าอยู่</th><th>โครงการ</th><th></th></tr></thead>
        <tbody>${acc.length ? acc.map((a) => `<tr${a.blocked ? ' class="is-blocked"' : ''}>
          <td><b>${esc(a.name || a.email.split('@')[0])}</b><small class="muted d-block">${esc(a.email)}</small></td>
          <td>${[a.admin && '<span class="tag tag-bad">ผู้ดูแลระบบ</span>', a.exec && '<span class="tag">ผู้บริหาร</span>', a.dept && '<span class="tag">แผนก</span>', a.outside && '<span class="tag tag-ghost">นอกองค์กร</span>', a.blocked && '<span class="tag tag-bad">ถูกระงับ</span>'].filter(Boolean).join(' ') || '<span class="muted">สมาชิกโครงการ</span>'}</td>
          <td class="nowrap"${a.idleDays > 90 ? ' data-idle' : ''}>${esc(ago(a.lastAt))}</td>
          <td class="r num">${a.sessions || '–'}</td>
          <td>${a.projects.length ? a.projects.slice(0, 3).map((p) => `<span class="tag" title="${esc(`${p.name} · ${R.ROLES[p.role]?.label || p.role}`)}">${esc(p.code || p.name)}</span>`).join(' ') + (a.projects.length > 3 ? ` <small class="muted">+${a.projects.length - 3}</small>` : '') : '<span class="muted">–</span>'}</td>
          <td class="row-tools">${a.blocked ? `<button class="btn btn-sm" data-reactivate="${esc(a.email)}">${icon('check')}เปิดใช้อีกครั้ง</button>` : ''}${a.sessions && a.email !== store.me.email ? `<button class="btn btn-sm btn-ghost" data-revoke="${esc(a.email)}" title="ให้ออกจากระบบทุกเครื่อง และปลดล็อกการขอรหัส">${icon('logout')}ให้ออกจากระบบ</button>` : ''}</td>
        </tr>`).join('') : '<tr><td colspan="6" class="muted c">ไม่มีบัญชีตามเงื่อนไขนี้</td></tr>'}</tbody>
      </table>
    </div>
  </section>

  <section class="panel" id="sec-audit">
    <header class="panel-head"><h2>${icon('list')}บันทึกความปลอดภัย <small class="muted">ล่าสุด ${r.audit.length} รายการ (ระบบเก็บ 6,000 รายการล่าสุด)</small></h2></header>
    <div class="sec-tools">
      <div class="chips" role="tablist" aria-label="กรองบันทึก">${Object.entries(AUDIT_GROUPS).map(([k, [l]]) => `<button class="chip-btn ${st.act === k ? 'is-on' : ''}" role="tab" aria-selected="${st.act === k}" data-act-g="${k}">${l}</button>`).join('')}</div>
      <label class="search sec-q">${icon('search')}<input type="search" data-q="aud" value="${esc(st.aq)}" placeholder="ค้นหาอีเมล ไฟล์ หรือโครงการ" aria-label="ค้นหาบันทึก"></label>
    </div>
    ${aud.length ? `<ol class="sec-log">${aud.slice(0, st.limit).map((x) => `<li class="${BAD_ACTS.includes(x.action) ? 'is-bad' : ''}">
      <time datetime="${esc(x.at)}">${esc(when(x.at))}</time>
      <span class="sl-act">${esc(x.label)}</span>
      <span class="sl-who">${esc(x.email || '–')}</span>
      <span class="sl-what">${x.code ? `<span class="tag">${esc(x.code)}</span> ` : ''}${esc(x.target)}${x.detail ? `<small class="muted"> · ${esc(x.detail)}</small>` : ''}</span>
    </li>`).join('')}</ol>${aud.length > st.limit ? `<div class="c"><button class="btn btn-ghost" data-more>แสดงเพิ่ม (${aud.length - st.limit})</button></div>` : ''}`
    : `<div class="empty">${emptyArt('search')}<p>${r.audit.length ? 'ไม่มีบันทึกตามเงื่อนไขนี้' : 'ยังไม่มีบันทึก — ระบบเริ่มบันทึกตั้งแต่อัปเดต Code.gs เป็น 1.0.33'}</p></div>`}
  </section>`;
  bind(el);
}

function bind(el) {
  el.querySelector('[data-act="reload"]')?.addEventListener('click', () => { st.rep = null; load(el); });
  el.querySelector('[data-act="xls"]')?.addEventListener('click', async () => {
    const r = st.rep;
    const aud = auditRows(r);
    const how = await exportWorkbook(`Security-Log_${new Date().toISOString().slice(0, 10)}`, [
      { name: 'บันทึก', cols: [18, 26, 30, 14, 40, 50], rows: [['เวลา', 'รายการ', 'อีเมล', 'โครงการ', 'เป้าหมาย', 'รายละเอียด'], ...aud.map((x) => [when(x.at), x.label, x.email, x.code, x.target, x.detail])] },
      { name: 'บัญชี', cols: [30, 30, 12, 12, 16, 10, 40], rows: [['อีเมล', 'ชื่อ', 'ผู้ดูแลระบบ', 'นอกองค์กร', 'ใช้งานล่าสุด', 'เครื่องที่เข้าอยู่', 'โครงการ'], ...r.accounts.map((a) => [a.email, a.name, a.admin ? 'ใช่' : '', a.outside ? 'ใช่' : '', a.lastAt ? when(a.lastAt) : 'ยังไม่เคย', a.sessions, a.projects.map((p) => p.code || p.name).join(', ')])] },
    ]);
    toast(how === 'csv' ? 'ส่งออกเป็น CSV แล้ว (โหลดตัวสร้าง Excel ไม่ได้)' : 'ส่งออกแล้ว');
  });
  el.querySelectorAll('[data-acc]').forEach((b) => b.addEventListener('click', () => { st.acc = b.dataset.acc; draw(el); }));
  el.querySelectorAll('[data-act-g]').forEach((b) => b.addEventListener('click', () => { st.act = b.dataset.actG; st.limit = 100; draw(el); }));
  el.querySelector('[data-more]')?.addEventListener('click', () => { st.limit += 200; draw(el); });
  el.querySelectorAll('[data-q]').forEach((inp) => {
    let t = 0;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (inp.dataset.q === 'acc') st.q = inp.value; else { st.aq = inp.value; st.limit = 100; }
        const pos = inp.selectionStart;
        draw(el);
        const again = el.querySelector(`[data-q="${inp.dataset.q}"]`);
        again?.focus(); again?.setSelectionRange(pos, pos);
      }, 200);
    });
  });
  el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
    const f = b.dataset.jump;
    if (f === 'login' || f === 'perm') { st.act = f; draw(el); el.querySelector('#sec-audit')?.scrollIntoView({ block: 'start' }); return; }
    st.acc = f; draw(el); el.querySelector('#sec-acc')?.scrollIntoView({ block: 'start' });
  }));
  el.querySelector('[data-act="purge-sess"]')?.addEventListener('click', async (e) => {
    setBusy(e.currentTarget, true, 'กำลังล้าง…');
    try { const h = await store.backend.systemHealth({ purgeSessions: true }); st.health = h; toast(`ล้างการเข้าสู่ระบบที่หมดอายุแล้ว ${h.purged || 0} รายการ`); draw(el); } catch (ex) { toast(ex.message, 'bad'); setBusy(e.currentTarget, false); }
  });
  el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
    const email = b.dataset.revoke;
    if (!(await confirmBox({ title: 'ให้ออกจากระบบทุกเครื่อง', message: `${esc(email)} จะต้องยืนยันอีเมลด้วยรหัสใหม่เมื่อเข้าใช้ครั้งถัดไป (เช่น ผู้รับจ้างที่พ้นสัญญา หรือมือถือหาย) — ถ้าถูกระงับการขอรหัสเพราะใส่ผิด จะปลดล็อกด้วย`, ok: 'ให้ออกจากระบบ', danger: true }))) return;
    setBusy(b, true, '…');
    try { const x = await store.backend.revokeSessions(email); toast(`ออกจากระบบแล้ว ${x.removed || 0} เครื่อง`); st.rep = null; load(el); } catch (e) { toast(e.message, 'bad'); setBusy(b, false); }
  }));
  el.querySelectorAll('[data-reactivate]').forEach((b) => b.addEventListener('click', async () => {
    const email = b.dataset.reactivate;
    setBusy(b, true, '…');
    try { await store.backend.reactivateUser(email); toast(`เปิดใช้ ${email} แล้ว — เข้าสู่ระบบได้ภายในกำหนดเดิมนับจากวันนี้`); st.rep = null; load(el); } catch (e) { toast(e.message, 'bad'); setBusy(b, false); }
  }));
  el.querySelector('[data-to="sys-security"]')?.addEventListener('click', () => { sessionStorage.setItem('pt-jump', 'sys-security'); });
}

/** เปลี่ยนผู้ใช้/ออกจากระบบ → ล้างรายงานที่ดึงไว้ */
window.addEventListener('pt:relogin', () => { st.rep = null; });
