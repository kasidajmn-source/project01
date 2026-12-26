// 1.0.27 รายงานประจำสัปดาห์ในระบบ: ดูทั้งฉบับ (เหมือนอีเมล — S-Curve ตารางแผนเทียบผลงาน ปัญหาอุปสรรค รูปถ่าย) แล้วพิมพ์/บันทึก PDF
// ลิงก์ในอีเมลรายงานประจำสัปดาห์เปิดหน้านี้ (#/p/<โครงการ>/weekly/<วันที่>)
import { store } from '../store.js';
import { esc, icon, toast, setBusy, emptyState, fmt } from '../ui.js';
import { openReportDialog } from './reports.js';
import { FRAME_SANDBOX, emailDoc, printHtml } from '../printhtml.js';

const R = globalThis.PTRules;

export function renderWeekly(el, ctx, sub = '') {
  const { p } = ctx;
  if (!store.canSeeWeekly(p.id)) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'lock', title: 'รายงานประจำสัปดาห์เป็นรายงานภายใน', text: 'สำหรับเจ้าของโครงการ ผู้ควบคุมงาน คณะกรรมการ และผู้ติดตามงาน' })}</section>`;
    return;
  }
  // 1.0.38 โหลดรายการแก้ไขงานก่อน (ใช้สรุปในรายงาน) แล้วแสดงใหม่
  // 1.0.39 + แบบตรวจงาน และทะเบียนแก้ไขสัญญา
  const need = (store.punchSupported() && !store.punchCache.has(p.id)) || (store.qcSupported() && !store.qcCache.has(p.id)) || (store.chgSupported() && !store.chgCache.has(p.id));
  const pre = need ? [store.loadExtras(p.id)] : [];
  if (pre.length && !el.dataset.punchTried) {
    el.dataset.punchTried = '1';
    Promise.allSettled(pre).then(() => { if (el.isConnected) renderWeekly(el, ctx, sub); });
  }
  const today = store.thaiNow().date;
  let to = /^\d{4}-\d{2}-\d{2}$/.test(sub) && sub <= today ? sub : today;
  const pid = encodeURIComponent(p.id);
  el.innerHTML = `
  <section class="panel wk-bar">
    <div class="wk-tools">
      <a class="btn btn-ghost btn-sm" href="#/p/${pid}/daily">${icon('chevL')}รายงานประจำวัน</a>
      <label class="field field-inline"><span>สัปดาห์ที่สิ้นสุดวันที่</span><input type="date" id="wk-to" value="${esc(to)}" max="${esc(today)}"${p.startDate ? ` min="${esc(p.startDate)}"` : ''}></label>
      <span class="muted small" id="wk-range"></span>
      <span class="wk-acts">
        <button type="button" class="btn btn-primary" data-act="print" disabled>${icon('print')}พิมพ์ / บันทึก PDF</button>
        ${R.canUseStaffForms(store.me, p) ? `<button type="button" class="btn" data-act="f03" title="บันทึกรายงานประจำสัปดาห์ (จาก/เรียน/เรื่อง/วันที่) ตาราง % งาน ลงนาม แผ่น S-Curve แนวนอน และรูปดำเนินงาน — กรอก/แก้ได้ก่อนพิมพ์">${icon('edit')}แบบบันทึก PT-F03</button>` : ''}
        ${store.canSendReport('weekly', p.id) ? `<button type="button" class="btn" data-act="mail">${icon('mail')}ส่งอีเมล…</button>` : ''}
        ${store.canTestReport('weekly', p.id) ? `<button type="button" class="btn btn-ghost" data-act="test" title="ส่งอีเมลฉบับนี้ถึงอีเมลของคุณคนเดียว">${icon('send')}ส่งทดสอบถึงฉัน</button>` : ''}
      </span>
    </div>
    <p class="hint">รายงานฉบับเดียวกับที่ส่งทางอีเมล (ข้อมูล ณ วันที่เลือก ย้อนหลัง 7 วัน) — กด "พิมพ์ / บันทึก PDF" แล้วเลือกเครื่องพิมพ์ "บันทึกเป็น PDF" ได้ทั้งฉบับ</p>
  </section>
  <div class="wk-doc" id="wk-doc"><p class="muted"><span class="spin"></span> กำลังสร้างรายงาน…</p></div>`;
  const doc = el.querySelector('#wk-doc');
  const printBtn = el.querySelector('[data-act="print"]');
  let cur = null;
  const load = async () => {
    printBtn.disabled = true;
    doc.innerHTML = '<p class="muted"><span class="spin"></span> กำลังสร้างรายงาน (S-Curve และรูปถ่าย)…</p>';
    el.querySelector('#wk-range').textContent = `${fmt.date(R.addDaysIso(to, -6))} – ${fmt.date(to)}`;
    try {
      cur = await store.weeklyPrint(p.id, to);
    } catch (ex) { doc.innerHTML = `<p class="notice notice-bad">${icon('alert')}<span>${esc(ex.message)}</span></p>`; return; }
    if (!cur) { doc.innerHTML = `<section class="panel">${emptyState({ ic: 'calendar', title: 'ยังไม่มีข้อมูลสำหรับรายงาน', text: 'ตรวจวันเริ่มสัญญาของโครงการ' })}</section>`; return; }
    doc.innerHTML = `<iframe class="wk-frame" title="รายงานประจำสัปดาห์" sandbox="${FRAME_SANDBOX}"></iframe>`;
    const fr = doc.querySelector('iframe');
    fr.addEventListener('load', () => {
      const fit = () => { try { fr.style.height = `${fr.contentDocument.documentElement.scrollHeight + 8}px`; } catch { /* ขนาดเดิม */ } };
      fit();
      [...(fr.contentDocument?.images || [])].forEach((i) => i.addEventListener('load', fit));
    });
    fr.srcdoc = emailDoc(cur.html, cur.subject);
    printBtn.disabled = false;
  };
  el.querySelector('#wk-to').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v > today) return;
    to = v;
    history.replaceState(null, '', `#/p/${pid}/weekly/${to}`);
    load();
  });
  printBtn.addEventListener('click', () => { if (cur) printHtml(cur.html, cur.subject); });
  el.querySelector('[data-act="mail"]')?.addEventListener('click', () => openReportDialog('weekly', { projectId: p.id, date: to }));
  // 1.0.29 แบบบันทึก PT-F03 ของสัปดาห์ที่สิ้นสุดวันที่เลือก
  el.querySelector('[data-act="f03"]')?.addEventListener('click', () => import('../forms.js').then((F) => F.openForm('weekly', { p, to, today: store.thaiNow().date })));
  el.querySelector('[data-act="test"]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    setBusy(b, true, 'กำลังส่ง…');
    try {
      const r = await store.testReport('weekly', { projectId: p.id, date: to });
      toast(r.none ? 'ยังสร้างรายงานนี้ไม่ได้' : store.mode === 'local' ? 'สร้างอีเมลทดสอบแล้ว — ดูที่ ตั้งค่า › กล่องอีเมลจำลอง' : `ส่งทดสอบแล้วถึง ${r.to || store.me.email}`, r.none ? 'info' : 'ok', 7000);
    } catch (ex) { toast(ex.message, 'bad', 7000); }
    setBusy(b, false);
  });
  load();
}
