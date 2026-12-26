// 1.0.46 ข้อมูลประกอบการตรวจรับ — เรื่อง "ส่งมอบงาน/ขอตรวจรับงวดงาน" (คณะกรรมการตรวจรับ/เจ้าของโครงการ)
// รวมสิ่งที่ต้องเปิดดูหลายแท็บไว้ที่เดียว: ผลงานเทียบงวด · รายการแก้ไขงานค้าง · ผลตรวจงานไม่ผ่าน · เอกสารตามสัญญาเลยกำหนด · ความปลอดภัย
import { store } from '../store.js';
import { esc, fmt, icon } from '../ui.js';

const R = globalThis.PTRules;

const thaiDay = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(0, 10) : ''; };
const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const nextDay = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
/** วันทำการ (จ.–ศ.) ถัดจากวันที่ d ไป n วัน — วันที่ทราบไม่นับ */
export function addWorkDays(d, n) { let x = d; for (let k = 0; k < n;) { x = nextDay(x); if (dow(x) !== 0 && dow(x) !== 6) k++; } return x; }
/** จำนวนวันทำการหลังวันนี้ถึงวันครบกำหนด (ครบกำหนดวันนี้ = 0) */
export function workDaysBetween(a, b) { let n = 0; for (let x = a; x < b; ) { x = nextDay(x); if (dow(x) !== 0 && dow(x) !== 6) n++; if (n > 60) break; } return n; }

export function isAcceptSub(sub) {
  return /ตรวจรับ|ส่งมอบ|งวดงาน|งวดที่/.test(`${sub?.category || ''} ${sub?.title || ''}`);
}
const instNo = (sub) => { const m = /งวด(?:ที่)?\s*(\d{1,2})/.exec(sub?.title || ''); return m ? +m[1] : null; };

/** โครง (เติมข้อมูลภายหลังเพราะรายการแก้ไข/ตรวจงานโหลดแยก) */
export function acceptPanelHTML(p, sub) {
  if (!isAcceptSub(sub) || sub.status !== 'pending') return '';
  return `<section class="panel sub-accept" id="sub-accept" aria-live="polite">
    <header class="panel-head"><h2>${icon('clipboard')}ข้อมูลประกอบการตรวจรับ</h2></header>
    <ul class="acc-list"><li class="muted">กำลังรวบรวม…</li></ul>
    <p class="hint">ข้อมูล ณ ตอนเปิดหน้านี้ — ดูรายละเอียดได้จากลิงก์แต่ละข้อ</p>
  </section>`;
}

export async function fillAcceptPanel(el, p, sub) {
  const box = el.querySelector('#sub-accept .acc-list');
  if (!box) return;
  const pid = encodeURIComponent(p.id);
  const today = store.thaiNow().date;
  const rows = [];
  const row = (tone, ic, html, href) => rows.push(`<li class="acc-${tone}">${icon(ic)}<span>${href ? `<a class="link" href="${href}">${html}</a>` : html}</span></li>`);
  // 1.0.46 กำหนดตรวจรับ: ระเบียบฯ ข้อ 176 (5) ตรวจผลงานภายใน 3 วันทำการนับแต่ประธานกรรมการทราบการส่งมอบ
  const step = (sub.steps || [])[sub.currentStep || 0];
  if (step && step.role === 'committee') {
    const from = thaiDay(sub.stepStartedAt || sub.submittedAt);
    if (from) {
      const due = addWorkDays(from, 3);
      const left = workDaysBetween(today, due);
      const tone = today > due ? 'bad' : left <= 1 ? 'warn' : 'info';
      row(tone, 'clock', `ตรวจผลงานภายใน 3 วันทำการ (ระเบียบฯ ข้อ 176 (5)) — นับจากเรื่องถึงคณะกรรมการ ${fmt.date(from)} → <b>ภายใน ${fmt.date(due)}</b>${today > due ? ' (เลยกำหนดแล้ว)' : left === 0 ? ' (วันนี้)' : ` (อีก ${left} วันทำการ)`} <small class="muted">ไม่ได้หักวันหยุดนักขัตฤกษ์</small>`);
    }
  }
  // ผลงานเทียบงวด
  const a = store.analysis(p.id);
  const n = instNo(sub);
  const ins = Array.isArray(p.installments) ? p.installments : [];
  const target = n && ins[n - 1] && ins[n - 1].workPct !== '' ? +ins[n - 1].workPct : null;
  if (a && a.actual != null) {
    const act = a.actual * 100;
    if (target != null) row(act + 0.05 >= target ? 'ok' : 'bad', act + 0.05 >= target ? 'check' : 'alert', `ผลงานสะสม <b>${act.toFixed(1)}%</b> · งวดที่ ${n} กำหนดผลงาน ${target}%${act + 0.05 >= target ? ' — ถึงเกณฑ์' : ` — <b>ยังขาด ${(target - act).toFixed(1)}%</b>`}`, `#/p/${pid}/k`);
    else row('info', 'chart', `ผลงานสะสม <b>${act.toFixed(1)}%</b>${a.plan != null ? ` · แผน ${(a.plan * 100).toFixed(1)}%` : ''}${n ? ` · ยังไม่ได้ตั้งเกณฑ์ผลงานของงวดที่ ${n}` : ''}`, `#/p/${pid}/k`);
  }
  // รายการแก้ไขงานค้าง
  if (store.punchSupported?.()) {
    try {
      const pl = await store.punchLoad(p.id);
      const s = R.punchSummary(pl, today);
      const open = s.open + s.fixed;
      row(open ? 'warn' : 'ok', open ? 'flag' : 'check', open ? `รายการแก้ไขงานยังไม่ปิด <b>${open}</b> รายการ (รอแก้ ${s.open} · รอตรวจ ${s.fixed}${s.overdue ? ` · เกินกำหนด ${s.overdue}` : ''})` : 'รายการแก้ไขงานปิดครบแล้ว', `#/p/${pid}/punch`);
    } catch { row('muted', 'flag', 'เปิดรายการแก้ไขงานไม่ได้ (ลองใหม่ภายหลัง)'); }
  }
  // ผลตรวจงานไม่ผ่านที่ยังไม่มีการตรวจซ้ำผ่าน
  if (store.qcSupported?.()) {
    try {
      const ql = await store.qcLoad(p.id);
      const done = ql.filter((r) => r.status === 'done');
      const passedRe = new Set(done.filter((r) => r.reOf && r.result !== 'fail').map((r) => r.reOf));
      const bad = done.filter((r) => r.result === 'fail' && !passedRe.has(r.id));
      row(bad.length ? 'bad' : 'ok', bad.length ? 'alert' : 'check', bad.length ? `ผลตรวจงานไม่ผ่านที่ยังไม่ตรวจซ้ำผ่าน <b>${bad.length}</b> รายการ${bad.length <= 3 ? `: ${bad.map((r) => esc(`QC-${String(r.no).padStart(3, '0')} ${r.title}`)).join(', ')}` : ''}` : `ผลตรวจงาน ${done.length} ครั้ง ไม่มีรายการไม่ผ่านค้าง`, `#/p/${pid}/qc`);
    } catch { row('muted', 'check', 'เปิดผลตรวจงานไม่ได้ (ลองใหม่ภายหลัง)'); }
  }
  // เอกสารตามสัญญาเลยกำหนด
  const subs = store.subsOf(p.id);
  const late = store.reqsOf(p.id).map((r) => R.reqStatus(r, p, subs, today)).filter((x) => x.overdueDays > 0);
  row(late.length ? 'warn' : 'ok', late.length ? 'clock' : 'check', late.length ? `เอกสารตามสัญญาเลยกำหนด <b>${late.length}</b> รายการ` : 'เอกสารตามสัญญาไม่มีรายการเลยกำหนด', `#/p/${pid}/subs/required`);
  // เรื่องอื่นที่ยังค้าง
  const other = subs.filter((x) => x.status === 'pending' && x.id !== sub.id).length;
  if (other) row('info', 'shield', `เรื่องขออนุมัติอื่นที่ยังค้างพิจารณา ${other} เรื่อง`, `#/p/${pid}/subs`);
  // ความปลอดภัย
  const ds = store.data.daily.filter((d) => d.projectId === p.id);
  if (ds.length) {
    const sd = R.safeDays(p, ds, today);
    const inc = R.incidentLog(ds, R.addDaysIso(today, -29), today).list.filter((e) => R.INCIDENT_ALERT[e.type]).length; // 1.0.46 นับเหตุแต่ละครั้ง
    if (sd) row(inc ? 'warn' : 'ok', 'shield', `ปลอดอุบัติเหตุ ${fmt.num(sd.days, 0)} วัน${inc ? ` · 30 วันล่าสุดมีผู้บาดเจ็บ/เสียหาย ${inc} ครั้ง` : ''}`, `#/p/${pid}/daily/stats`);
  }
  if (!box.isConnected) return;
  box.innerHTML = rows.join('') || '<li class="muted">ไม่มีข้อมูลประกอบ</li>';
  // 1.0.46 เปิดใบส่งงวดงาน (F-04-03-09) ของงวดนี้ได้จากแผงเลย
  const hint0 = el.querySelector('#sub-accept .hint');
  if (n && ins[n - 1] && hint0 && !el.querySelector('#sub-accept [data-act="acc-pay"]')) {
    hint0.insertAdjacentHTML('beforebegin', `<p class="acc-copy"><button type="button" class="btn btn-sm btn-ghost" data-act="acc-pay">${icon('print')}ใบส่งงวดงาน งวดที่ ${n} (F-04-03-09)</button></p>`);
    el.querySelector('#sub-accept [data-act="acc-pay"]').addEventListener('click', async () => { const { openForm } = await import('../forms.js'); openForm('pay', { p, inst: n }); });
  }
  // ผู้พิจารณา: ใส่สรุปนี้ลงช่องความเห็น (แก้ต่อได้) — บันทึกไว้กับผลการพิจารณา
  const ta = el.querySelector('#d-comment');
  const hint = el.querySelector('#sub-accept .hint');
  if (ta && rows.length && hint && !el.querySelector('#sub-accept [data-act="acc-copy"]')) {
    hint.insertAdjacentHTML('beforebegin', `<p class="acc-copy"><button type="button" class="btn btn-sm" data-act="acc-copy">${icon('edit')}ใส่ข้อมูลนี้ลงช่องความเห็น</button></p>`);
    el.querySelector('#sub-accept [data-act="acc-copy"]').addEventListener('click', () => {
      const lines = [...box.querySelectorAll('li')].map((li) => `- ${li.textContent.replace(/\s+/g, ' ').trim()}`);
      const txt = `ข้อมูลประกอบการตรวจรับ ณ ${fmt.date(today)}:\n${lines.join('\n')}`;
      ta.value = ta.value.trim() ? `${ta.value.trim()}\n\n${txt}` : txt;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.focus({ preventScroll: false });
      ta.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    });
  }
}
