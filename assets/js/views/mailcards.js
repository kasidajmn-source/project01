// 1.0.27 การ์ดตั้งค่าอีเมลอัตโนมัติ (ใช้ทั้งหน้าตั้งค่าระบบและตั้งค่าของแต่ละโครงการ) + ปุ่มส่งทดสอบถึงตัวเอง
import { store } from '../store.js';
import { esc, icon, toast, confirmBox, setBusy, openModal } from '../ui.js';
import { REPORT_KINDS, lastSentText, openReportDialog } from './reports.js';

const R = globalThis.PTRules;
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const hours = (v) => Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === v ? 'selected' : ''}>${String(h).padStart(2, '0')}:00 น.</option>`).join('');

/**
 * r = ค่าตั้งที่ใช้จริง (R.mailRules) · kinds = ชนิดที่แสดง · pid = โครงการ (ตั้งค่าแยกรายโครงการ)
 * inherit = { daily: true } ชนิดที่โครงการใช้ค่าเริ่มต้นของระบบ (แสดงค่าเริ่มต้น แก้ไม่ได้จนกว่าจะเลือก "กำหนดเอง")
 */
export function mailCardsHTML(r, { kinds = R.MAIL_KINDS, pid = '', inherit = {} } = {}) {
  const days = (k, sel) => `<div class="mj-days" role="group" aria-label="วันที่ส่ง">${DAY_ORDER.map((d) => `<label class="mj-chip" title="${esc(R.WEEKDAYS[d])}"><input type="checkbox" data-mj-day="${k}" value="${d}" ${sel.includes(d) ? 'checked' : ''}><span>${SHORT[d]}</span></label>`).join('')}
    ${k !== 'weekly' ? `<span class="mj-presets"><button type="button" class="link-btn" data-mj-preset="${k}" data-v="0,1,2,3,4,5,6">ทุกวัน</button><button type="button" class="link-btn" data-mj-preset="${k}" data-v="1,2,3,4,5">จ–ศ</button><button type="button" class="link-btn" data-mj-preset="${k}" data-v="1,2,3,4,5,6">จ–ส</button></span>` : ''}</div>`;
  const hourSel = (k, v) => `<select data-mj-hour="${k}" aria-label="เวลาส่ง">${hours(v)}</select>`;
  const toChips = (k, sel) => `<div class="mj-to" role="group" aria-label="ผู้รับ">${R.MAIL_TO_KINDS[k].map((t) => `<label class="mj-chip mj-chip-w"><input type="checkbox" data-mj-to="${k}" value="${t}" ${sel.includes(t) ? 'checked' : ''}><span>${esc(R.MAIL_TO[t].label)}${t === 'owner' && k === 'monthly' ? ' (เฉพาะโครงการของตน)' : ''}</span></label>`).join('')}</div>`;
  const extra = (k, v) => `<label class="field mj-extra"><span>อีเมลเพิ่มเติม <small class="muted">คั่นด้วยจุลภาค (สูงสุด 30)</small></span><input data-mj-extra="${k}" value="${esc(v.join(', '))}" placeholder="chief@egat.co.th"></label>`;
  const photoSel = (k, v, max = 6) => `<label class="field field-inline"><span>รูปถ่าย</span><select data-mj-photos="${k}">${Array.from({ length: max + 1 }, (_, n) => `<option value="${n}" ${n === v ? 'selected' : ''}>${n ? `${n} รูป` : 'ไม่แนบรูป'}</option>`).join('')}</select></label>`;
  const test = (k) => (store.canTestReport(k, pid) ? `<button type="button" class="link-btn" data-job-test="${k}" title="ส่งอีเมลจริงแบบนี้ถึงอีเมลของคุณคนเดียว (${esc(store.me.email || '')}) เพื่อดูรูปแบบ — ผู้รับคนอื่นไม่ได้รับ">${icon('send')}ส่งทดสอบถึงฉัน</button>` : '');
  const card = (k, x, body, who) => {
    const inh = !!(pid && inherit[k]);
    return `<article class="mj-card${x.on ? '' : ' is-off'}${inh ? ' is-inherit' : ''}" data-mj="${k}">
    <header class="mj-head">${pid ? `<select class="mj-mode" data-mj-mode="${k}" aria-label="ใช้ค่าตั้งแบบไหน"><option value="inherit" ${inh ? 'selected' : ''}>ใช้ค่าเริ่มต้นของระบบ</option><option value="custom" ${inh ? '' : 'selected'}>กำหนดเองสำหรับโครงการนี้</option></select>` : ''}
      <label class="check mj-on"><input type="checkbox" data-job-on="${k}" ${x.on ? 'checked' : ''}><b>${esc(REPORT_KINDS[k].label)}</b></label>
      <span class="mj-when" data-mj-sum="${k}">${esc(x.on ? R.scheduleText(x, k) : 'ปิดอยู่')}</span>
      ${pid ? '' : `<span class="small muted nowrap">${esc(lastSentText(k))}</span>`}
      <span class="mj-acts"><button type="button" class="link-btn" data-job-preview="${k}">${icon('eye')}ดูตัวอย่าง/ส่ง</button>${test(k)}</span></header>
    <fieldset class="mj-body" ${inh ? 'disabled' : ''}>${body}${who ? `<p class="hint mj-who">${who}</p>` : ''}</fieldset></article>`;
  };
  const all = {
    reminders: () => card('reminders', r.reminders, `<div class="mj-row"><span class="mj-k">วันที่ส่ง</span>${days('reminders', r.reminders.days)}</div><div class="mj-row"><span class="mj-k">เวลา</span>${hourSel('reminders', r.reminders.hour)}</div>`,
      'ผู้รับตามเรื่อง: ผู้พิจารณาที่มีเรื่องค้างถึงรอบ (เหลือง/แดง/เกินกำหนด) · ผู้รับจ้าง: เอกสารใกล้/เลยกำหนดส่ง และเรื่องที่ถูกตีกลับ 7/14 วัน · ผู้เข้าประชุมวันพรุ่งนี้ · ผู้รับผิดชอบงานจากการประชุมที่เลยกำหนด'),
    daily: () => card('daily', r.daily, `<div class="mj-row"><span class="mj-k">วันที่ส่ง</span>${days('daily', r.daily.days)}</div><div class="mj-row"><span class="mj-k">เวลา</span>${hourSel('daily', r.daily.hour)}</div>
      <div class="mj-row"><span class="mj-k">ส่งถึง</span>${toChips('daily', r.daily.to)}</div>
      <div class="mj-row"><span class="mj-k">เนื้อหา</span><div class="mj-to">${Object.keys(R.DAILY_PARTS).map((t) => `<label class="mj-chip mj-chip-w"><input type="checkbox" data-mj-part="daily" value="${t}" ${r.daily.parts.includes(t) ? 'checked' : ''}><span>${esc(R.DAILY_PARTS[t])}</span></label>`).join('')}</div></div>
      <div class="mj-row"><span class="mj-k"></span><div class="mj-inline">${photoSel('daily', r.daily.photos)}<label class="check"><input type="checkbox" data-mj-missing="daily" ${r.daily.missing ? 'checked' : ''}><span>ถ้ายังไม่บันทึกรายงาน เตือนผู้ควบคุมงานและเจ้าของโครงการแทน (เว้นวันอาทิตย์)</span></label></div></div>
      ${extra('daily', r.daily.extra)}`, 'ค่าเริ่มต้นแบบกระชับ: การดำเนินงาน เวลาเข้า–ออกงาน ผลงานเทียบแผน รูป 3 รูป และปัญหาเมื่อมี · ไม่ส่งถึงผู้บันทึกและผู้รับจ้าง'),
    weekly: () => card('weekly', r.weekly, `<div class="mj-row"><span class="mj-k">วันที่ส่ง</span>${days('weekly', r.weekly.days)}</div><div class="mj-row"><span class="mj-k">เวลา</span>${hourSel('weekly', r.weekly.hour)}</div>
      <div class="mj-row"><span class="mj-k">ส่งถึง</span>${toChips('weekly', r.weekly.to)}</div>
      <div class="mj-row"><span class="mj-k">เนื้อหา</span><span class="small">S-Curve ณ วันที่ส่ง · ตารางแผนงานเทียบผลงาน (แถบตามหมวดงาน) · ปัญหาและอุปสรรค · ลิงก์พิมพ์ทั้งฉบับเป็น PDF</span></div>
      <div class="mj-row"><span class="mj-k"></span>${photoSel('weekly', r.weekly.photos)}</div>
      ${extra('weekly', r.weekly.extra)}`, 'คณะกรรมการตรวจรับพัสดุควรได้รับทุกสัปดาห์ตามระเบียบฯ ข้อ 178 · ไม่ส่งถึงผู้รับจ้าง'),
    monthly: () => card('monthly', r.monthly, `<div class="mj-row"><span class="mj-k">วันที่ส่ง</span><div class="mj-inline"><select data-mj-dom="monthly" aria-label="วันที่ของเดือน">${Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}" ${i + 1 === r.monthly.dom ? 'selected' : ''}>วันที่ ${i + 1}</option>`).join('')}</select><span class="small muted">ของทุกเดือน (สรุปเดือนก่อน)</span></div></div>
      <div class="mj-row"><span class="mj-k">เวลา</span>${hourSel('monthly', r.monthly.hour)}</div>
      <div class="mj-row"><span class="mj-k">ส่งถึง</span>${toChips('monthly', r.monthly.to)}</div>
      ${extra('monthly', r.monthly.extra)}`, 'ผู้ดูแลระบบ/ผู้บริหาร/คนในแผนก/อีเมลเพิ่มเติม ได้สรุปทุกโครงการ · เจ้าของโครงการได้เฉพาะโครงการของตน'),
  };
  return `<div class="mj-list">${kinds.map((k) => all[k]()).join('')}</div>`;
}

/** อ่านค่าจากการ์ด → { kind: {...} } (โครงการ: ชนิดที่เลือก "ใช้ค่าเริ่มต้น" ไม่อยู่ในผลลัพธ์) */
export function readMailCards(root, kinds = R.MAIL_KINDS) {
  const out = {};
  for (const k of kinds) {
    const c = root.querySelector(`[data-mj="${k}"]`);
    if (!c) continue;
    if (c.querySelector(`[data-mj-mode="${k}"]`)?.value === 'inherit') continue;
    const x = { on: c.querySelector(`[data-job-on="${k}"]`).checked, hour: +(c.querySelector(`[data-mj-hour="${k}"]`)?.value ?? 8) };
    if (k === 'monthly') x.dom = +c.querySelector('[data-mj-dom="monthly"]').value;
    else x.days = [...c.querySelectorAll(`[data-mj-day="${k}"]:checked`)].map((i) => +i.value);
    if (k !== 'reminders') {
      x.to = [...c.querySelectorAll(`[data-mj-to="${k}"]:checked`)].map((i) => i.value);
      x.extra = R.parseList(c.querySelector(`[data-mj-extra="${k}"]`)?.value || '');
    }
    if (k === 'daily') { x.parts = [...c.querySelectorAll('[data-mj-part="daily"]:checked')].map((i) => i.value); x.missing = c.querySelector('[data-mj-missing="daily"]').checked; }
    if (k === 'daily' || k === 'weekly') x.photos = +c.querySelector(`[data-mj-photos="${k}"]`).value;
    out[k] = x;
  }
  return out;
}

/** ตรวจก่อนบันทึก (อีเมลผิด · ไม่ได้เลือกวัน · ไม่มีผู้รับ · ไม่ส่งถึงคณะกรรมการ) → true = บันทึกต่อได้ */
export async function checkMailCards(root, raw) {
  for (const k of ['daily', 'weekly', 'monthly']) {
    const bad = (raw[k]?.extra || []).find((x) => !R.validEmail(x));
    if (bad) { toast(`"${bad}" ไม่ใช่อีเมลที่ถูกต้อง`, 'bad'); root.querySelector(`[data-mj-extra="${k}"]`)?.focus(); return false; }
  }
  const off = ['reminders', 'daily', 'weekly'].find((k) => raw[k]?.on && !raw[k].days.length);
  if (off) { toast(`เลือกวันที่ส่ง${REPORT_KINDS[off].label}อย่างน้อย 1 วัน หรือปิดอีเมลนั้น`, 'bad'); return false; }
  const noTo = ['daily', 'weekly', 'monthly'].find((k) => raw[k]?.on && !raw[k].to.length && !raw[k].extra.length);
  if (noTo && !(await confirmBox({ title: 'ยังไม่ได้เลือกผู้รับ', message: `${REPORT_KINDS[noTo].label}ยังไม่มีผู้รับ (จะมีเฉพาะผู้ที่ตั้งรับอีเมล "ทุกเรื่อง" เอง) — บันทึกต่อ?`, ok: 'บันทึก' }))) return false;
  if (raw.weekly?.on && !raw.weekly.to.includes('committee') && !(await confirmBox({ title: 'ไม่ส่งรายงานประจำสัปดาห์ถึงคณะกรรมการ', message: 'ระเบียบฯ ข้อ 178 ให้ผู้ควบคุมงานรายงานคณะกรรมการตรวจรับพัสดุทุกสัปดาห์ — ยืนยันไม่ส่งถึงคณะกรรมการ?', ok: 'ยืนยัน', danger: true }))) return false;
  return true;
}

/**
 * ผูกปุ่มและสรุปของการ์ด — opts = { pid, kinds, base (ค่าเริ่มต้นของระบบ — โครงการเลือกกลับไปใช้ค่าเริ่มต้น), isDirty(), save() }
 * ส่งทดสอบใช้ค่าที่บันทึกแล้ว — มีการแก้ที่ยังไม่บันทึกจะถามให้บันทึกก่อน
 */
export function bindMailCards(root, { pid = '', kinds = R.MAIL_KINDS, base = null, isDirty = () => false, save = null } = {}) {
  const refresh = () => {
    let rules;
    try { rules = R.mailRules({ mailRules: readMailCards(root, kinds) }); } catch { return; }
    for (const k of kinds) {
      const c = root.querySelector(`[data-mj="${k}"]`);
      if (!c) continue;
      const inh = c.querySelector(`[data-mj-mode="${k}"]`)?.value === 'inherit';
      const x = inh && base ? base[k] : rules[k];
      c.classList.toggle('is-off', !x.on);
      c.classList.toggle('is-inherit', inh);
      const fs = c.querySelector('.mj-body');
      if (fs) fs.disabled = inh;
      const on = c.querySelector(`[data-job-on="${k}"]`);
      if (on) on.disabled = inh;
      const sum = c.querySelector(`[data-mj-sum="${k}"]`);
      if (sum) sum.textContent = x.on ? R.scheduleText(x, k) : 'ปิดอยู่';
    }
  };
  root.querySelectorAll('[data-mj-preset]').forEach((b) => b.addEventListener('click', () => {
    const want = b.dataset.v.split(',');
    root.querySelectorAll(`[data-mj-day="${b.dataset.mjPreset}"]`).forEach((i) => { i.checked = want.includes(i.value); });
    refresh();
  }));
  root.querySelectorAll('.mj-list').forEach((l) => l.addEventListener('change', refresh));
  refresh();
  root.querySelectorAll('[data-job-preview]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.jobPreview;
    openReportDialog(k, k === 'monthly' ? (pid ? { projectId: pid } : {}) : { date: store.thaiNow().date, ...(pid ? { projectId: pid } : {}) });
  }));
  root.querySelectorAll('[data-job-test]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.jobTest;
    if (isDirty()) {
      if (!save || !(await confirmBox({ title: 'บันทึกก่อนส่งทดสอบ', message: 'การส่งทดสอบใช้ค่าที่บันทึกแล้ว — บันทึกการเปลี่ยนแปลงตอนนี้แล้วส่งทดสอบ?', ok: 'บันทึกแล้วส่ง' }))) return;
      if (!(await save())) return;
    }
    setBusy(b, true, 'กำลังส่ง…');
    try {
      const r = await store.testReport(k, { projectId: pid, date: store.thaiNow().date });
      if (r.none) toast(k === 'reminders' ? 'วันนี้ไม่มีงานค้างที่ถึงรอบเตือน — ยังไม่มีตัวอย่างให้ส่ง' : 'ยังไม่มีข้อมูลให้สร้างอีเมลนี้ (เช่น ไม่มีโครงการที่กำลังดำเนินการ)', 'info', 7000);
      else if (r.skipped) toast('ยังไม่ได้เปิดการส่งอีเมลผ่าน Microsoft 365 ที่หน้าตั้งค่า', 'bad', 7000);
      else toast(store.mode === 'local' ? `สร้างอีเมลทดสอบแล้ว ${r.subjects?.length || 1} ฉบับ — ดูที่ ตั้งค่า › กล่องอีเมลจำลอง` : `ส่งทดสอบแล้ว ${r.subjects?.length || 1} ฉบับถึง ${r.to || store.me.email} — ตรวจกล่องอีเมล (อาจอยู่ในจดหมายขยะ)`, 'ok', 8000);
    } catch (ex) { toast(ex.message, 'bad', 7000); }
    setBusy(b, false);
  }));
  return refresh;
}

/** หน้าต่างตั้งค่าอีเมลของโครงการ (ใช้จากหน้าตั้งค่าระบบ) */
export function openProjectMail(pid, onDone) {
  const p = store.project(pid);
  if (!p) return;
  const m = openModal({ title: `อีเมลอัตโนมัติ — ${p.code ? `${p.code} ` : ''}${p.name}`, size: 'xl', body: `<div id="pm-cards">${projectMailCards(p)}</div>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-act="pm-save">บันทึก</button>' });
  const root = m.el.querySelector('#pm-cards');
  const ctl = bindProjectMail(root, p, () => { m.close(); onDone?.(); });
  m.el.querySelector('[data-act="pm-save"]').addEventListener('click', (e) => ctl.save(e.currentTarget));
}
/** การ์ดของโครงการ (รายงานประจำวัน/สัปดาห์) — ใช้ทั้งหน้าต่างด้านบนและแท็บตั้งค่าโครงการ */
export function projectMailCards(p) {
  const kinds = R.PROJECT_MAIL_KINDS;
  const inherit = Object.fromEntries(kinds.map((k) => [k, !R.isCustomMail(p, k)]));
  // 1.0.46 อีเมลแจ้งเหตุเพิ่มของโครงการนี้ (รวมกับผู้รับที่ผู้ดูแลระบบตั้ง)
  const pr = (() => { try { const v = typeof p.mailRules === 'string' ? JSON.parse(p.mailRules || '{}') : (p.mailRules || {}); return v && typeof v === 'object' ? v : {}; } catch { return {}; } })();
  const incX = Array.isArray(pr.incident?.extra) ? pr.incident.extra : [];
  return `${mailCardsHTML(R.mailRules(store.settings, p), { kinds, pid: p.id, inherit })}
    <article class="mj-card mj-inc" data-pm-inc><header class="mj-head"><b>${icon('alert')}แจ้งเหตุด้านความปลอดภัย</b><span class="mj-when">ส่งทันทีที่แจ้งเหตุบาดเจ็บ/ทรัพย์สินเสียหาย</span></header>
      <div class="mj-body"><label class="field mj-extra"><span>อีเมลเพิ่มเติมของโครงการนี้ <small class="muted">เช่น เจ้าหน้าที่ความปลอดภัยประจำไซต์ · รวมกับผู้รับที่ผู้ดูแลระบบตั้ง</small></span><input data-pm-incx value="${esc(incX.join(', '))}" placeholder="site.safety@egat.co.th"></label></div></article>
    <p class="hint">${icon('help')}"ใช้ค่าเริ่มต้นของระบบ" = ตามที่ผู้ดูแลระบบตั้งไว้ (เปลี่ยนตามเมื่อผู้ดูแลแก้) · "กำหนดเอง" = ใช้ค่าของโครงการนี้เท่านั้น · รายงานประจำเดือนและอีเมลเตือนงานค้างตั้งได้ที่หน้าตั้งค่าระบบ</p>`;
}
export function bindProjectMail(root, p, onSaved) {
  const kinds = R.PROJECT_MAIL_KINDS;
  const incx = () => R.parseList(root.querySelector('[data-pm-incx]')?.value || '');
  const snap = () => JSON.stringify([readMailCards(root, kinds), [...root.querySelectorAll('[data-mj-mode]')].map((x) => x.value), incx()]);
  let start = snap();
  const save = async (btn) => {
    const raw = readMailCards(root, kinds);
    if (!(await checkMailCards(root, raw))) return false;
    const ix = incx();
    const badI = ix.find((x) => !R.validEmail(x));
    if (badI) { toast(`"${badI}" ไม่ใช่อีเมลที่ถูกต้อง`, 'bad'); root.querySelector('[data-pm-incx]')?.focus(); return false; }
    if (ix.length) raw.incident = { extra: ix };
    if (btn) setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveProjectMail(p.id, Object.keys(raw).length ? raw : '');
      start = snap();
      toast('บันทึกการตั้งค่าอีเมลของโครงการแล้ว');
      onSaved?.();
      return true;
    } catch (ex) { toast(ex.message, 'bad', 6000); return false; } finally { if (btn) setBusy(btn, false); }
  };
  bindMailCards(root, { pid: p.id, kinds, base: R.mailRules(store.settings), isDirty: () => snap() !== start, save: () => save(null) });
  return { save, dirty: () => snap() !== start };
}

