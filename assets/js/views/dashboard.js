// หน้าหลัก: ภาพรวมความคืบหน้าทุกโครงการ
import { store } from '../store.js';
import { portfolio, STATUS_ORDER, todayISO } from '../calc.js';
import { esc, fmt, icon, gauge, emptyState, moneyHTML } from '../ui.js';
import { projectRow, deltaHTML, pageHead, loadDemoData } from './common.js';
import { openProjectForm } from './project-form.js';
import { openReportDialog, REPORT_KINDS } from './reports.js';
import { conf } from '../config.js';
import { mascot, greetDue, greetDone, greetWord } from '../mascot.js';
import { offerPending } from '../guide.js';
import { recent } from '../search.js';
import { starredIds } from '../stars.js';
import { whatsNewCard, bindWhatsNew } from '../whatsnew.js';
import { incidentProjects, reportFromHome } from './incident.js'; // 1.0.46
import { aheadList } from './ahead.js'; // 1.0.46 งานที่เริ่มตามแผนพรุ่งนี้
// คำนวณงานตามแผนครั้งเดียวต่อผลวิเคราะห์ (ตารางวันนี้ + ต้องติดตามใช้ร่วมกัน · ข้อมูลเปลี่ยน = ผลวิเคราะห์ใหม่)
const aheadMemo = new WeakMap();
const aheadOf = (p, a) => { if (!a) return []; let v = aheadMemo.get(a); if (!v) { try { v = aheadList(p, store.boqOf(p.id), a, store.attendanceOf(p.id)); } catch { v = []; } aheadMemo.set(a, v); } return v; };

const R = globalThis.PTRules;


/** 1.0.15 คำขอสิทธิ์ที่รอฉันอนุมัติ */
function accessBanner() {
  if (store.mode !== 'gas') return '';
  const q = store.accessQueue();
  if (!q.length) return '';
  const adminN = q.filter((x) => x.by === 'admin').length;
  const pids = [...new Set(q.filter((x) => x.projectId).map((x) => x.projectId))];
  const href = adminN ? '#/settings' : `#/p/${encodeURIComponent(pids[0])}/members`;
  return `<p class="notice notice-warn dash-access" id="dash-access">${icon('users')}<span><b>มีคำขอสิทธิ์รอคุณอนุมัติ ${q.length} รายการ</b> — ${esc(q.slice(0, 3).map((x) => `${x.name || x.email} (${x.roleLabel})`).join(', '))}${q.length > 3 ? ' …' : ''}</span><a class="btn btn-sm" href="${href}">พิจารณา</a></p>`;
}

/** 1.0.15 โหมดทดลอง: บอกว่าข้อมูลไม่ได้แชร์กับทีม (ปิดได้) */
function localHint() {
  if (store.cloud) return '';
  try { if (localStorage.getItem('pt.localhint') === '0') return ''; } catch { /* แสดงตามปกติ */ }
  return `<p class="notice dash-local" id="dash-local">${icon('device')}<span><b>โหมดทดลอง</b> — ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น ทีมของคุณไม่เห็น · ทำงานร่วมกับทีม: เชื่อมต่อฐานข้อมูลที่ <a class="link" href="#/settings">ตั้งค่า</a> แล้วส่ง "ลิงก์เชิญทีม" (ลิงก์เว็บธรรมดาเปิดเป็นโหมดทดลองแยกกันทุกเครื่อง)</span><button type="button" class="icon-btn" data-act="hide-local" aria-label="ปิดข้อความนี้">${icon('x')}</button></p>`;
}

export function renderDashboard(el) {
  const S = store.settings;
  const rows = store.rows();
  const today = todayISO();
  const sub = `ข้อมูล ณ วันที่ ${fmt.dateLong(today)}${S.orgName ? ` <span class="sep"></span>${esc(S.orgName)}` : ''}`;
  const me = store.me;
  const newBtn = me.canCreate ? `<button class="btn btn-primary" data-act="new">${icon('plus')}สร้างโครงการ</button>` : '';

  if (!rows.length) {
    const hidden = store.data.projects.length && !store.cloud;
    el.innerHTML = `${pageHead('ภาพรวมโครงการ', sub)}${accessBanner()}
      <section class="panel">${emptyState({
        ic: 'grid',
        title: me.canCreate || !store.cloud ? 'ยังไม่มีโครงการ' : 'ยังไม่มีโครงการที่คุณเป็นสมาชิก',
        text: hidden
          ? `มีโครงการในเครื่องนี้ ${store.data.projects.length} โครงการ แต่ ${esc(me.email)} ไม่ได้เป็นสมาชิก — กลับเป็นตัวเองได้ที่หน้าตั้งค่า`
          : me.canCreate
            ? 'สร้างโครงการแรก ใส่รายการ BOQ แล้วบันทึกความคืบหน้าทุกสัปดาห์ ระบบจะคำนวณเปอร์เซ็นต์และวาด S-Curve ให้'
            : `ให้เจ้าของโครงการเพิ่มอีเมล ${esc(me.email)} เป็นสมาชิก แล้วโครงการจะแสดงที่นี่`,
        actions: `${newBtn}${store.cloud || hidden ? '' : '<button class="btn" data-act="demo">ลองดูด้วยข้อมูลตัวอย่าง</button>'}`,
      })}</section>`;
    bind(el);
    return;
  }

  const pf = portfolio(rows);
  const sorted = [...rows].sort((x, y) =>
    STATUS_ORDER.indexOf(x.a.status) - STATUS_ORDER.indexOf(y.a.status) || x.p.name.localeCompare(y.p.name, 'th'));
  const current = sorted.filter((r) => !['done', 'cancelled'].includes(r.p.status));
  const closed = sorted.filter((r) => ['done', 'cancelled'].includes(r.p.status));

  // รายการที่ต้องติดตาม
  const watch = [];
  for (const { p, a } of current) {
    if (a.status === 'behind') watch.push({ p, tone: 'bad', text: a.overdue ? `เกินกำหนดสัญญา ${fmt.num(-a.daysLeft, 0)} วัน ผลงาน ${fmt.pct(a.actual)}` : `ตามหลังแผน ${fmt.signed(a.diff)}%` });
    else if (a.status === 'watch') watch.push({ p, tone: 'warn', text: `ตามหลังแผน ${fmt.signed(a.diff)}% เริ่มต้องเฝ้าระวัง` });
    else if (a.status === 'nodata') watch.push({ p, tone: 'warn', text: `ยังไม่ได้บันทึกความคืบหน้าครั้งแรก — แผน ณ วันนี้ ${fmt.pct(a.plan)}` });
    if (a.status !== 'nodata' && p.status === 'active' && a.started && a.staleDays != null && a.staleDays > S.staleDays) watch.push({ p, tone: 'muted', text: `ไม่ได้บันทึกความคืบหน้ามา ${fmt.num(a.staleDays, 0)} วัน` });
    if (a.daysLeft != null && a.daysLeft >= 0 && a.daysLeft <= 30 && a.actual < 0.999 && a.started) watch.push({ p, tone: 'warn', text: `ใกล้ครบสัญญา (อีก ${a.daysLeft} วัน) ผลงาน ${fmt.pct(a.actual)}` });
  }
  // 1.0.46 งานตามแผนที่เลยกำหนดแล้วยังไม่เสร็จ (ตารางแผนงานรายการ BOQ)
  for (const { p, a } of current) {
    if (p.status !== 'active') continue;
    let late = [];
    late = aheadOf(p, a).filter((x) => x.state === 'late');
    if (late.length) watch.push({ p, tone: 'warn', text: `งานตามแผนเลยกำหนด ${late.length} รายการ: ${late.slice(0, 2).map((x) => x.it.desc || '').join(', ')}${late.length > 2 ? ' …' : ''}`, href: `#/p/${encodeURIComponent(p.id)}/overview?focus=ahead` });
  }
  // 1.0.46 เหตุบาดเจ็บ/ทรัพย์สินเสียหายใน 7 วันล่าสุด (ทุกรายงานประจำวันของโครงการ)
  {
    const t = todayISO();
    const from = R.addDaysIso(t, -6);
    const byP = new Map();
    for (const d of store.data.daily) if (d.date >= from && d.date <= t && R.INCIDENT_ALERT?.[d.incident]) { if (!byP.has(d.projectId)) byP.set(d.projectId, []); byP.get(d.projectId).push(d); }
    for (const { p } of current) {
      const ds = byP.get(p.id);
      if (!ds) continue;
      const c = R.incidentLog(store.data.daily.filter((d) => d.projectId === p.id), from, t).counts;
      const parts = [['lti', 'บาดเจ็บถึงหยุดงาน'], ['first', 'บาดเจ็บเล็กน้อย'], ['prop', 'ทรัพย์สินเสียหาย']].filter(([k]) => c[k]).map(([k, l]) => `${l} ${c[k]}`);
      if (parts.length) watch.push({ p, tone: c.lti ? 'bad' : 'warn', text: `เหตุความปลอดภัย 7 วันล่าสุด: ${parts.join(' · ')}`, href: `#/p/${encodeURIComponent(p.id)}/daily/stats` });
    }
  }

  // บันทึกล่าสุดทุกโครงการ
  const feed = [...store.data.updates]
    .filter((u) => u.date <= today)
    .sort((x, y) => String(y.date).localeCompare(String(x.date)) || String(y.createdAt).localeCompare(String(x.createdAt)))
    .slice(0, 6)
    .map((u) => ({ u, p: store.project(u.projectId) }))
    .filter((x) => x.p && store.canView(x.p));

  el.innerHTML = `
  <header class="page-head page-hero">
    <div class="ph-text"><h1>ภาพรวมโครงการ</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
    ${newBtn ? `<div class="head-actions">${newBtn}</div>` : ''}
  </header>
  ${greeting(pf)}
  ${whatsNewCard()}
  ${recentStrip()}
  ${accessBanner()}${localHint()}
  ${jobsNotice()}
  ${myWork('mw-top')}
  <section class="portfolio panel">
    <div class="pf-figure">
      <span class="pf-label">ผลงานรวมทุกโครงการ</span>
      <div class="big-num num">${fmt.pctNum(pf.actual)}<i>%</i></div>
      <div class="pf-plan">แผน ${fmt.pct(pf.plan)} ${deltaHTML(pf.diff)}</div>
    </div>
    <div class="pf-gauge">
      ${gauge(pf.actual, pf.plan, { size: 'lg', scale: true })}
      <p class="pf-note">ถ่วงน้ำหนักด้วยมูลค่าสัญญา <span class="legend"><i class="lg-a"></i>ผลงานจริง</span><span class="legend"><i class="lg-p"></i>แผนงาน</span><span class="legend"><i class="lg-g"></i>ส่วนที่ตามหลังแผน</span></p>
    </div>
    <dl class="pf-stats">
      <div><dt>มูลค่าสัญญารวม</dt><dd class="num">${moneyHTML(pf.value)}</dd></div>
      <div><dt>ผลงานคิดเป็นเงิน</dt><dd class="num">${moneyHTML(pf.earned)}</dd></div>
      <div><dt>กำลังดำเนินการ</dt><dd class="num">${pf.active} <small>จาก ${pf.total} โครงการ</small></dd></div>
      <div><dt>ล่าช้ากว่าแผน</dt><dd class="num ${pf.behind ? 'is-bad' : ''}">${pf.behind} <small>${pf.watch ? `เฝ้าระวังอีก ${pf.watch}` : 'โครงการ'}</small></dd></div>
    </dl>
  </section>

  <div class="dash-grid">
    <section class="panel panel-flush">
      <header class="panel-head"><h2>โครงการที่ดำเนินอยู่</h2><a class="link" href="#/projects">ดูทั้งหมด</a></header>
      <div class="prow-list">${current.length ? current.map((r) => projectRow(r.p, r.a, { showType: true })).join('') : '<p class="muted pad">ไม่มีโครงการที่ดำเนินอยู่</p>'}</div>
      ${closed.length ? `<details class="closed"><summary>แล้วเสร็จ/ยกเลิก (${closed.length})</summary><div class="prow-list">${closed.map((r) => projectRow(r.p, r.a, { showType: true })).join('')}</div></details>` : ''}
    </section>
    <div class="dash-side">
      ${myWork('mw-side')}
      ${pendingPanel(current)}
      <a class="panel lib-link" href="#/library">${icon('clipboard')}<span><b>แบบฟอร์มและระเบียบ</b><small>แบบ กฟผ. FM-001/002 · PT-F01–F07 กรอกบนเว็บได้${store.libraryItems().length ? ` · เอกสารในคลัง ${store.libraryItems().length} รายการ` : ''}</small></span>${icon('chevR')}</a>
      <section class="panel">
        <header class="panel-head"><h2>ต้องติดตาม</h2><span class="count">${watch.length}</span></header>
        ${watch.length ? `<ul class="watch">${watch.map((w) => `
          <li class="w-${w.tone}"><a href="${esc(w.href || `#/p/${encodeURIComponent(w.p.id)}`)}"><b>${esc(w.p.name)}</b><span>${esc(w.text)}</span></a></li>`).join('')}</ul>`
          : `<p class="ok-note">${icon('check')}ทุกโครงการเป็นไปตามแผน</p>`}
      </section>
      <section class="panel">
        <header class="panel-head"><h2>บันทึกล่าสุด</h2></header>
        ${feed.length ? `<ul class="feed">${feed.map(({ u, p }) => `
          <li><a href="#/p/${encodeURIComponent(p.id)}/updates">
            <span class="f-date">${fmt.date(u.date)}</span>
            <span class="f-body"><b>${esc(p.name)}</b><span>${esc(u.note || 'บันทึกความคืบหน้า')}</span>${u.issues ? `<span class="f-issue">${icon('alert')}${esc(u.issues)}</span>` : ''}</span>
          </a></li>`).join('')}</ul>` : '<p class="muted">ยังไม่มีการบันทึกความคืบหน้า</p>'}
      </section>
    </div>
  </div>`;
  bind(el);
  paintAgenda(el); // 1.0.44 ตารางวันนี้ (ประชุม — รายการตรวจงานเติมเมื่อโหลดงานของฉันแล้ว)
  // 1.0.38 รายการแก้ไขงานที่รอฉัน → เพิ่มในการ์ด "งานของฉัน" (โหลดตามหลัง)
  if (store.punchSupported() && store.me?.email) {
    const paint = (items) => {
      const w = store._pmine || {};
      const qc = w.qc || []; const chg = w.chg || [];
      if (!el.isConnected) return;
      if (!items.length && !qc.length && !chg.length) { el.querySelectorAll('.mw-punch, .mw-top.mw-auto').forEach((x) => x.remove()); return; }
      const nVer = items.filter((x) => x.need === 'verify').length;
      const nFix = items.length - nVer;
      const late = items.some((x) => x.due && x.due < todayISO());
      const nq = (k) => qc.filter((x) => x.need === k).length;
      // 1.0.40 + แบบตรวจงาน (รับทราบ/ร่าง/คำขอตรวจ) และแก้ไขสัญญาที่ยังไม่ปรับ
      const li = [[nVer, 'รายการแก้ไขงานที่รอคุณตรวจ', 'check', late], [nFix, 'รายการแก้ไขงานที่ต้องแก้ไข', 'pin', late],
        [nq('inspect'), 'คำขอตรวจงานที่รอคุณ', 'calendar', false], [nq('ack'), 'ผลการตรวจงานที่รอคุณรับทราบ', 'check', false], [nq('finish'), 'แบบตรวจงานที่ยังไม่สรุปผล', 'edit', false],
        [chg.length, 'แก้ไขสัญญาที่ยังไม่ปรับเข้าสัญญา', 'edit', false]].filter((x) => x[0])
        .map(([n, label, ic, bad]) => `<li class="mw-${bad ? 'bad' : 'warn'} mw-punch"><a href="#/inbox">${icon(ic)}<span>${label}</span><b class="num">${n}</b></a></li>`).join('');
      // 1.0.41 คำทักทายที่แสดงอยู่ยังไม่รู้งานกลุ่มนี้ (โหลดตามหลัง) → บอกงานที่รอแทนข้อความทั่วไป
      const g = el.querySelector('.greet[data-rank="2"]'); const wl = workLine();
      if (g && wl.n) { g.dataset.rank = '1'; const sp = g.querySelector('.greet-bubble span'); if (sp) sp.textContent = wl.line; g.querySelectorAll(':scope > a.btn').forEach((x) => x.remove()); g.querySelector('.greet-bubble')?.insertAdjacentHTML('afterend', '<a class="btn btn-sm" href="#/inbox">เปิดงานของฉัน</a>'); }
      paintAgenda(el);
      const lists = el.querySelectorAll('.mywork .mw-list');
      if (lists.length) lists.forEach((ul) => { ul.querySelectorAll('.mw-punch').forEach((x) => x.remove()); ul.insertAdjacentHTML('afterbegin', li); });
      else { el.querySelector('.mw-top.mw-auto')?.remove(); el.querySelector('.portfolio')?.insertAdjacentHTML('beforebegin', `<section class="panel mywork mw-top mw-auto"><header class="panel-head"><h2>งานของฉัน</h2><span class="mw-links"><a class="link" href="#/inbox">เปิดทั้งหมด</a></span></header><ul class="mw-list">${li}</ul></section>`); }
    };
    // 1.0.41 แสดงจากที่จำไว้ก่อน แล้วดึงล่าสุดเบื้องหลัง
    store.punchMine({ maxAge: 10000 }).then((items) => paint(items)).catch(() => {}); // 1.0.41 ไม่เกิน 10 วินาที ไม่งั้นดึงใหม่
  }
}

/** 1.0.44 "ตารางวันนี้" (แนวคิด My Day ของ Outlook / Today ของ Google Calendar · Procore My Day)
 *  นัดตรวจงาน ประชุม รายการแก้ไขที่ครบกำหนดวันนี้ และคำขอทำงานที่ต้องอนุญาตก่อนเริ่มงาน — เรียงตามเวลา */
/** รหัสโครงการไม่ตัดบรรทัดกลางรหัส (ยัติภังค์ไม่ตัดคำ) */
const nb = (s) => String(s || '').replace(/-/g, '\u2011');
function agendaItems() {
  const today = todayISO();
  const me = String(store.me?.email || '').toLowerCase();
  const out = [];
  const enc = encodeURIComponent;
  const pc = (id) => { const p = store.project(id); return p ? p.code || p.name : ''; };
  const no = (r) => `QC-${String(r.no).padStart(3, '0')}`;
  const dq = store.dailyReqsForMe().filter((d) => d.date >= R.addDaysIso(today, -1));
  if (dq.length) out.push({ t: '', when: 'ก่อนเริ่มงาน', ic: 'users', title: `อนุญาตคำขอทำงาน ${dq.length} รายงาน`, sub: dq.map((d) => pc(d.projectId)).filter((x, i, a) => a.indexOf(x) === i).join(' · '), href: '#/inbox', tone: 'warn' });
  for (const m of store.meetingsVisible()) {
    if (m.status === 'cancelled' || String(m.startAt || '').slice(0, 10) !== today) continue;
    if (!(m.attendees || []).map((x) => String(x).toLowerCase()).includes(me) && String(m.createdBy || '').toLowerCase() !== me) continue;
    out.push({ t: String(m.startAt).slice(11, 16), ic: 'calendar', title: `ประชุม: ${m.title}`, sub: [m.projectId ? pc(m.projectId) : 'แผนก', m.place].filter(Boolean).join(' · '), href: `#/meetings/${enc(m.id)}` });
  }
  const w = store._pmine && store._pmine.who === store.me?.email ? store._pmine : { items: [], qc: [] };
  const seen = new Set();
  for (const r of w.qc || []) {
    if (r.date !== today || !['inspect', 'finish'].includes(r.need)) continue;
    seen.add(r.id);
    out.push({ t: r.time || '', ic: 'check', title: `${r.need === 'finish' ? 'สรุปผลตรวจ' : 'ตรวจงาน'} ${no(r)} ${r.title}`, sub: [pc(r.projectId), r.location, r.requestedBy?.by ? `ขอโดย ${r.requestedBy.by}` : ''].filter(Boolean).join(' · '), href: `#/p/${enc(r.projectId)}/qc/${enc(r.id)}`, tone: 'warn' });
  }
  // ผู้รับจ้าง: นัดที่ฉันขอไว้ (จากแท็บที่โหลดแล้ว)
  for (const list of store.qcCache.values()) for (const r of list) {
    if (seen.has(r.id) || r.date !== today || !['request', 'draft'].includes(r.status) || String(r.requestedBy?.byEmail || '').toLowerCase() !== me) continue;
    out.push({ t: r.time || '', ic: 'calendar', title: `นัดตรวจงาน ${no(r)} ${r.title}`, sub: [pc(r.projectId), r.location, r.status === 'draft' ? 'กำลังตรวจ' : 'รอผู้ตรวจ'].filter(Boolean).join(' · '), href: `#/p/${enc(r.projectId)}/qc/${enc(r.id)}` });
  }
  for (const r of w.items || []) {
    if (r.due !== today) continue;
    out.push({ t: '', when: 'ภายในวันนี้', ic: 'pin', title: `${r.need === 'verify' ? 'ตรวจรายการแก้ไข' : 'แก้ไขให้เสร็จ'} #${r.no} ${r.title}`, sub: [pc(r.projectId), r.location].filter(Boolean).join(' · '), href: `#/p/${enc(r.projectId)}/punch/${enc(r.id)}`, tone: 'bad' });
  }
  // ผู้รับจ้าง: Daily Report & Request ของวันนี้ที่ยังไม่ส่ง (โครงการในช่วงสัญญา · ไม่นับวันอาทิตย์)
  if (!store.legacy && new Date(`${today}T00:00:00Z`).getUTCDay() !== 0) {
    for (const p of store.visibleProjects()) {
      if (R.roleOf(p, store.me?.email) !== 'contractor' || !R.projectActive(p, today) || !store.canWriteDaily(p, 'contractor') || store.dailyAt(p.id, today, 'contractor')) continue;
      out.push({ t: '', when: 'ภายในวันนี้', ic: 'clipboard', title: `ส่ง Daily Report ${nb(p.code || p.name)}`, sub: `ยังไม่ส่งของวันนี้${store.dailyReqOn ? ' · ใส่งานที่ขอทำพรุ่งนี้ด้วย' : ''}`, href: `#/p/${enc(p.id)}/daily/c/${today}/edit` });
    }
  }
  // ผู้ควบคุมงาน: รายงานประจำวันของวันนี้ที่ยังไม่บันทึก (เดียวกับงานของฉัน)
  try {
    for (const x of store.myQueue().daily || []) out.push({ t: '', when: 'ภายในวันนี้', ic: 'clipboard', title: `รายงานประจำวัน ${nb(x.p.code || x.p.name)}`, sub: `ยังไม่บันทึกของวันนี้${x.last ? ` · ล่าสุด ${fmt.date(x.last)}` : ''}`, href: `#/p/${enc(x.p.id)}/daily` });
  } catch { /* ข้าม */ }
  // กำหนดวันนี้จากปฏิทินงาน (เฉพาะที่เกี่ยวกับฉัน): ครบกำหนดพิจารณา · เอกสารตามสัญญา · งานจากประชุม · งวดงาน · สิ้นสุดสัญญา
  if (calMod) {
    const LBL = { req: 'ส่งเอกสาร: ', action: 'งานจากประชุม: ', install: 'ครบกำหนด', end: '', sla: '' };
    const IC = { sla: 'shield', req: 'clipboard', action: 'check', install: 'award', end: 'flag' };
    try {
      for (const x of calMod.collectEvents(today, today, { mine: true })) {
        if (!(x.kind in LBL) || x.tone === 'cancel') continue;
        out.push({ t: '', when: 'ภายในวันนี้', ic: IC[x.kind], title: `${LBL[x.kind]}${x.title}`, sub: x.sub || '', href: x.href, tone: x.tone === 'bad' ? 'bad' : x.tone === 'warn' ? 'warn' : '' });
      }
    } catch { /* ข้าม */ }
  }
  // 1.0.46 เหตุด้านความปลอดภัยวันนี้ในโครงการที่ฉันเป็นเจ้าของ/พิจารณา (บนสุด)
  for (const d of store.data.daily) {
    if (d.date !== today || !R.INCIDENT?.[d.incident] || String(d.createdByEmail || '').toLowerCase() === me) continue;
    const p = store.project(d.projectId);
    if (!p || !(R.isOwner(p, store.me) || store.can(p, 'approve'))) continue;
    out.push({ t: '', when: 'เหตุวันนี้', ic: 'alert', tone: R.INCIDENT_ALERT[d.incident] ? 'bad' : 'warn', title: `เหตุด้านความปลอดภัย: ${R.INCIDENT[d.incident]}`, sub: `${p.code || p.name} · ${d.createdBy || d.createdByEmail || ''}`, href: `#/p/${enc(p.id)}/daily/${d.kind === 'contractor' ? 'c/' : ''}${d.date}` });
  }
  // 1.0.46 ผู้รับจ้าง/ผู้ควบคุมงาน: งานที่เริ่มตามแผนพรุ่งนี้ (เตรียมคน วัสดุ และนัดตรวจ)
  const tmr = R.addDaysIso(today, 1);
  for (const p of store.visibleProjects()) {
    const role = R.roleOf(p, store.me?.email);
    if (!(role === 'contractor' || role === 'supervisor' || (R.isOwner(p, store.me) && store.can(p, 'approve'))) || !R.projectActive(p, tmr)) continue;
    let xs = [];
    xs = aheadOf(p, store.analysis(p.id)).filter((x) => x.state === 'start' && x.start === tmr);
    if (!xs.length) continue;
    out.push({ t: '', when: 'เตรียมพรุ่งนี้', ic: 'calendar', title: `พรุ่งนี้เริ่มตามแผน: ${xs[0].it.desc || ''}${xs.length > 1 ? ` และอีก ${xs.length - 1} รายการ` : ''}`, sub: `${p.code || p.name}${role === 'contractor' ? ' · เตรียมคน/วัสดุ' : ' · นัดตรวจงาน'}`, href: `#/p/${encodeURIComponent(p.id)}/overview?focus=ahead` });
  }
  const rank = (x) => (x.when === 'เหตุวันนี้' ? '00' : x.when === 'ก่อนเริ่มงาน' ? '0' : x.t ? `1${x.t}` : x.when === 'เตรียมพรุ่งนี้' ? '3' : '2');
  return out.sort((a, b) => rank(a).localeCompare(rank(b)));
}
/** 1.0.44 ทีมงานที่ไม่อยู่วันนี้ (โครงการที่ฉันเป็นเจ้าของหรือพิจารณา) */
function teamAway() {
  const me = R.norm(store.me?.email || '');
  const seen = new Map();
  for (const p of store.data.projects) {
    if (!store.canView(p) || p.status === 'done' || p.status === 'cancelled') continue;
    if (!(R.isOwner(p, store.me) || store.can(p, 'approve'))) continue;
    for (const m of R.members(p)) {
      const e = R.norm(m.email);
      if (!e || e === me || seen.has(e)) continue;
      const a = store.awayOf(e);
      if (a) seen.set(e, { e, a, name: store.personName(e) || m.name || R.memberName(p, e) || e, wait: 0 });
    }
  }
  // เรื่องที่รอคนที่ไม่อยู่พิจารณา (เห็นคอขวด — เจ้าของโครงการเปลี่ยนผู้พิจารณาได้)
  if (seen.size) {
    for (const p of store.data.projects) {
      if (!store.canView(p) || !(R.isOwner(p, store.me) || store.can(p, 'approve'))) continue;
      for (const sub of store.subsOf(p.id)) {
        if (sub.status !== 'pending') continue;
        for (const e of R.currentApprovers(sub, p)) { const x = seen.get(R.norm(e)); if (x) x.wait++; }
      }
    }
  }
  return [...seen.values()].sort((x, y) => String(x.a.until).localeCompare(String(y.a.until)));
}
/** พรุ่งนี้มีอะไร (บรรทัดท้ายการ์ด) — นัดตรวจงานและประชุม */
function agendaTomorrow() {
  const tm = R.addDaysIso(todayISO(), 1);
  const me = String(store.me?.email || '').toLowerCase();
  const w = store._pmine && store._pmine.who === store.me?.email ? store._pmine : { qc: [] };
  const ids = new Set((w.qc || []).filter((r) => r.need === 'inspect' && r.date === tm).map((r) => r.id));
  for (const list of store.qcCache.values()) for (const r of list) if (r.date === tm && r.status === 'request' && String(r.requestedBy?.byEmail || '').toLowerCase() === me) ids.add(r.id);
  const mt = store.meetingsVisible().filter((m) => m.status !== 'cancelled' && String(m.startAt || '').slice(0, 10) === tm && ((m.attendees || []).map((x) => String(x).toLowerCase()).includes(me) || String(m.createdBy || '').toLowerCase() === me)).length;
  const parts = [ids.size && `นัดตรวจงาน ${ids.size} รายการ`, mt && `ประชุม ${mt} ครั้ง`].filter(Boolean);
  return parts.length ? `พรุ่งนี้: ${parts.join(' · ')}` : '';
}
let calMod = null; // ปฏิทินงาน (โหลดทีหลัง ไม่ถ่วงหน้าแรก)
function paintAgenda(el) {
  if (!el.isConnected || !store.me?.email) return;
  if (!calMod) import('./calendar.js').then((m) => { calMod = m; if (el.isConnected) paintAgenda(el); }).catch(() => { /* ไม่มีกำหนดจากปฏิทิน */ });
  const list = agendaItems();
  const tmr = agendaTomorrow();
  const away = store.awayOf(store.me?.email); // 1.0.44 เตือนตัวเองว่ายังตั้งสถานะไม่อยู่อยู่
  const tAway = store.awayOn || store.mode === 'gas' ? teamAway() : [];
  const incOk = incidentProjects().length > 0; // 1.0.46 แจ้งเหตุด่วนจากหน้าแรก
  const old = el.querySelector('#today-ag');
  if (!list.length && !tmr && !away && !tAway.length && !incOk) { old?.remove(); return; }
  const html = `<section class="panel today-ag" id="today-ag" aria-label="ตารางวันนี้">
    <header class="panel-head"><h2>${icon('calendar')}ตารางวันนี้ <small class="muted">${esc(fmt.dateLong(todayISO()))}</small></h2>${list.length ? `<span class="count">${list.length}</span>` : ''}${incOk ? `<button type="button" class="btn btn-sm btn-alarm ag-inc" data-act="incident" title="เกิดเหตุแล้วแจ้งทันที — บันทึกลงรายงานวันนี้และแจ้งเจ้าของโครงการ">${icon('alert')}แจ้งเหตุ</button>` : ''}</header>
    ${away ? `<p class="ag-away">${icon('clock')}<span>คุณตั้งสถานะ<b>ไม่อยู่ถึง ${esc(fmt.date(away.until))}</b> — สมาชิกโครงการเห็นข้อความนี้</span><a class="link" href="#/settings">แก้ไข</a></p>` : ''}
    ${list.length ? '' : '<p class="muted ag-none">วันนี้ไม่มีนัดหรืองานที่ครบกำหนด</p>'}
    <ol class="ag-list">${list.slice(0, 8).map((x) => `<li class="${x.tone ? `ag-${x.tone}` : ''}"><a href="${esc(x.href)}"><span class="ag-t">${esc(x.t || x.when || '')}</span>${icon(x.ic)}<span class="ag-b"><b>${esc(x.title)}</b>${x.sub ? `<small class="muted">${esc(x.sub)}</small>` : ''}</span></a></li>`).join('')}</ol>
    ${list.length > 8 ? `<a class="link" href="#/calendar">ดูทั้งหมด ${list.length} รายการในปฏิทิน</a>` : ''}
    ${tmr ? `<p class="ag-tmr"><a class="link" href="#/calendar">${icon('calendar')}${esc(tmr)}</a></p>` : ''}
    ${tAway.length ? `<p class="ag-tmr ag-team-away">${icon('clock')}<span>ไม่อยู่วันนี้: ${tAway.slice(0, 3).map((x) => `<b>${esc(x.name)}</b> (ถึง ${esc(fmt.date(x.a.until))}${x.a.backup ? ` · ติดต่อ ${esc(store.personName(x.a.backup) || x.a.backup)}` : ''}${x.wait ? ` · <b class="ag-wait">รอพิจารณา ${x.wait} เรื่อง</b>` : ''})`).join(', ')}${tAway.length > 3 ? ` และอีก ${tAway.length - 3} คน` : ''}</span></p>` : ''}
  </section>`;
  if (old) old.outerHTML = html;
  else { const anchor = el.querySelector('.mw-top, .portfolio'); if (anchor) anchor.insertAdjacentHTML('beforebegin', html); }
  el.querySelector('#today-ag [data-act="incident"]')?.addEventListener('click', () => reportFromHome());
}

function bind(el) {
  bindWhatsNew(el);
  el.querySelector('[data-act="new"]')?.addEventListener('click', openProjectForm);
  el.querySelector('[data-act="hide-local"]')?.addEventListener('click', (e) => { try { localStorage.setItem('pt.localhint', '0'); } catch { /* ignore */ } e.currentTarget.closest('.dash-local')?.remove(); });
  el.querySelector('[data-act="greet-x"]')?.addEventListener('click', (e) => {
    const g = e.currentTarget.closest('.greet');
    greetClosed = true;
    g.classList.add('is-out');
    setTimeout(() => g.remove(), 220);
  });
  el.querySelectorAll('[data-job]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.job;
    openReportDialog(k, k === 'monthly' ? {} : { date: store.thaiNow().date });
  }));
  const onJobs = () => { if (el.isConnected && (location.hash || '#/') === '#/') renderDashboard(el); };
  window.removeEventListener('pt:jobs', bind.onJobs || (() => {}));
  bind.onJobs = onJobs;
  window.addEventListener('pt:jobs', onJobs);
  el.querySelector('[data-act="demo"]')?.addEventListener('click', () => {
    loadDemoData();
    renderDashboard(el);
  });
}

/** อีเมลอัตโนมัติที่ถึงเวลาแต่ยังไม่ได้ส่ง (ผู้ดูแลระบบ — SharePoint/OneDrive/โหมดทดลอง) */
function jobsNotice() {
  let due = [];
  try { due = store.pendingJobs(); } catch { due = []; }
  if (!due.length) return '';
  return `<div class="notice notice-warn jobs-notice">${icon('mail')}<div><b>อีเมลตามรอบที่ถึงเวลาส่งแล้ว</b><span>${store.mode === 'local' ? 'โหมดทดลอง: อีเมลจะเก็บในกล่องอีเมลจำลอง' : 'ระบบที่เก็บข้อมูลใน Microsoft 365 ส่งอีเมลจากบัญชีของผู้ดูแลระบบ — กดเพื่อดูตัวอย่างและส่ง'}</span></div>
    ${due.map((k) => `<button class="btn btn-sm" data-job="${k}">${icon(REPORT_KINDS[k].ic)}${esc(REPORT_KINDS[k].label)}</button>`).join('')}</div>`;
}

/** โครงการที่ฉันต้องบันทึกรายงานประจำวันแต่ยังไม่ได้บันทึก */
/** รายงานประจำวันของวันนี้ที่ยังไม่ได้บันทึก (1.0.35 ใช้เกณฑ์เดียวกับหน้างานของฉัน — store.myQueue().daily) */
function dailyMissing() {
  return store.myQueue().daily.map((x) => x.p);
}

/** 1.0.41 งานที่รอฉันจากรายการแก้ไขงาน/ตรวจงาน/แก้ไขสัญญา เป็นประโยคเดียว (คำทักทาย) */
function workLine() {
  const w = store._pmine && store._pmine.who === store.me.email ? store._pmine : { items: [], qc: [], chg: [] };
  const fix = (w.items || []).filter((x) => x.need === 'fix').length, ver = (w.items || []).length - fix;
  const ack = (w.qc || []).filter((x) => x.need === 'ack').length, insp = (w.qc || []).filter((x) => x.need === 'inspect').length, chg = (w.chg || []).length;
  const dq = store.dailyReqsForMe().length; // 1.0.42
  const parts = [dq && `คำขอทำงานวันถัดไปรออนุญาต ${dq} รายการ`, ver && `รายการแก้ไขงานรอคุณตรวจ ${ver} รายการ`, insp && `คำขอตรวจงาน ${insp} เรื่อง`, fix && `รายการแก้ไขงานที่ต้องแก้ ${fix} รายการ`, ack && `ผลการตรวจรอรับทราบ ${ack} เรื่อง`, chg && `แก้ไขสัญญารอปรับ ${chg} รายการ`].filter(Boolean);
  return { n: parts.length, line: `มี${parts.slice(0, 2).join(' และ')}` };
}

/** คำทักทายจากมาสคอต วันละครั้งต่อผู้ใช้ — บอกเรื่องที่สำคัญที่สุดของวันนี้เรื่องเดียว */
let greetFor = null; // ผู้ใช้ที่ได้รับคำทักทายในรอบนี้ (หน้าหลักวาดใหม่ได้หลายครั้ง)
let greetClosed = false;
function greeting(pf) {
  const who = R.norm(store.me.email || conf.email) || 'me';
  // ระหว่างหน้าแนะนำหรือบทเรียน ยังไม่ทักทาย (ไม่ให้หน้าขยับ และให้ผู้ใช้เห็นคำทักทายจริงๆ ในครั้งถัดไป)
  if (greetFor !== who && (document.querySelector('.intro, .tour, .intro-backdrop') || offerPending())) return '';
  if (greetDue(who)) { greetFor = who; greetClosed = false; }
  if (greetFor !== who || greetClosed) return '';
  const q = store.legacy || !store.me.email ? null : store.myQueue();
  const miss = store.legacy || !store.me.email ? [] : dailyMissing();
  const name = store.me.name && store.me.name !== store.me.email ? store.me.name : conf.user;
  const work = workLine();
  // ท่าตามเรื่องของวันนี้: งานรอ = ยุ่ง · ยังไม่บันทึก = ชี้ทาง · ล่าช้า = สู้ๆ · เรียบร้อย = โอเค · วันอาทิตย์ไม่มีงาน = พักผ่อน
  let pose, line, act = '';
  if (q && q.decide.length) {
    line = `มีเรื่องรอคุณพิจารณา ${q.decide.length} เรื่อง`;
    act = '<a class="btn btn-sm" href="#/inbox">ดูเรื่องที่รอ</a>';
    pose = 'busy';
  } else if (work.n) {
    // 1.0.41 งานที่รอฉันจากรายการแก้ไขงาน/ตรวจงาน/แก้ไขสัญญา (เดิมผู้รับจ้างได้ "ทุกโครงการเป็นไปตามแผน" ทั้งที่มีงานต้องแก้)
    line = work.line;
    act = '<a class="btn btn-sm" href="#/inbox">เปิดงานของฉัน</a>';
    pose = 'busy';
  } else if (q && q.resubmit.length) {
    line = `มีเรื่องไม่ผ่านที่ต้องแก้ไขและส่งใหม่ ${q.resubmit.length} เรื่อง`;
    act = '<a class="btn btn-sm" href="#/inbox">ดูเรื่อง</a>';
    pose = 'busy';
  } else if (miss.length) {
    line = `วันนี้ยังไม่ได้บันทึกรายงานประจำวัน ${miss.length} โครงการ`;
    act = `<a class="btn btn-sm" href="#/p/${encodeURIComponent(miss[0].id)}/daily">บันทึกรายงาน</a>`;
    pose = 'present';
  } else if (pf.behind) {
    line = `มีโครงการล่าช้ากว่าแผน ${pf.behind} โครงการ ดูได้ในส่วน "ต้องติดตาม" สู้ๆ นะครับ`;
    pose = 'strong';
  } else if (pf.nodata) {
    line = `ยังไม่มีการบันทึกความคืบหน้า ${pf.nodata} โครงการ`;
    pose = 'present';
  } else if (new Date(Date.now() + 7 * 3600e3).getUTCDay() === 0) {
    line = 'ทุกโครงการเป็นไปตามแผน วันอาทิตย์พักผ่อนบ้างนะครับ';
    pose = 'relax';
  } else {
    line = 'ทุกโครงการเป็นไปตามแผน';
    pose = 'ok';
  }
  const art = mascot({ pose, size: 'sm', hang: true });
  if (!art) return '';
  greetDone(who);
  const rank = q && q.decide.length ? 0 : work.n ? 1 : 2;
  return `<aside class="greet" data-rank="${rank}" aria-label="คำทักทาย">${art}<div class="greet-bubble"><b>${esc(greetWord())}${name ? ` ${esc(name)}` : ''}</b><span>${esc(line)}</span></div>${act}<button type="button" class="icon-btn greet-x" data-act="greet-x" aria-label="ปิดคำทักทาย">${icon('x')}</button></aside>`;
}

/** งานของฉัน (สรุป) */
function myWork(cls = '') {
  if (store.legacy || !store.me.email) return '';
  const q = store.myQueue();
  const miss = dailyMissing();
  const items = [
    [q.decide.length, 'เรื่องรอคุณพิจารณา', 'shield', q.decide.some((x) => x.sla.tone === 'late') ? 'bad' : q.decide.some((x) => x.sla.tone === 'warn') ? 'warn' : ''],
    [q.vote.length, 'รอคุณโหวตเลือกรูปแบบ', 'users', 'warn'],
    [q.resubmit.length, 'เรื่องที่ต้องแก้ไขส่งใหม่', 'refresh', 'bad'],
    [q.reqs.length, 'เอกสารที่ต้องส่งเร็วๆ นี้', 'clipboard', q.reqs.some((x) => x.st.overdueDays) ? 'bad' : 'warn'],
    [q.actions.length, 'งานที่ได้รับมอบหมายจากการประชุม', 'check', 'warn'],
    [q.meetings.length, 'ประชุมใน 7 วันข้างหน้า', 'calendar', ''],
    [q.mine.length, 'เรื่องที่คุณส่ง รอผล', 'send', ''],
    [miss.length, 'รายงานประจำวันที่ยังไม่ได้บันทึก (วันนี้)', 'calendar', 'warn', miss.length === 1 ? `#/p/${encodeURIComponent(miss[0].id)}/daily` : '#/inbox'],
  ].filter((x) => x[0]);
  if (!items.length) return '';
  return `<section class="panel mywork ${cls}">
    <header class="panel-head"><h2>งานของฉัน</h2><span class="mw-links"><a class="link" href="#/calendar">ปฏิทิน</a><a class="link" href="#/inbox">เปิดทั้งหมด</a></span></header>
    <ul class="mw-list">${items.map(([n, label, ic, tone, href]) => `<li class="${tone ? `mw-${tone}` : ''}"><a href="${href || '#/inbox'}">${icon(ic)}<span>${label}</span><b class="num">${n}</b></a></li>`).join('')}</ul>
  </section>`;
}

/** เรื่องขออนุมัติที่ค้างในแต่ละโครงการ */
function pendingPanel(rows) {
  if (store.legacy) return '';
  const list = rows.map(({ p }) => ({ p, s: store.pendingSummary(p.id) })).filter((x) => x.s.pending || x.s.overdueReqs);
  if (!list.length) return '';
  return `<section class="panel">
    <header class="panel-head"><h2>เรื่องค้างพิจารณา</h2><span class="count">${list.reduce((n, x) => n + x.s.pending, 0)}</span></header>
    <ul class="watch">${list.map(({ p, s }) => `<li class="w-${s.late ? 'bad' : s.warn || s.overdueReqs ? 'warn' : 'muted'}"><a href="#/p/${encodeURIComponent(p.id)}/subs">
      <b>${esc(p.name)}</b><span>${s.pending ? `รอพิจารณา ${s.pending} เรื่อง` : ''}${s.late ? ` · ค้างเกินกำหนด (แดง) ${s.late}` : ''}${s.warn ? ` · ใกล้เกิน (เหลือง) ${s.warn}` : ''}${s.overdueReqs ? `${s.pending ? ' · ' : ''}เอกสารเลยกำหนดส่ง ${s.overdueReqs}` : ''}</span></a></li>`).join('')}</ul>
  </section>`;
}

/** 1.0.34 เปิดล่าสุด: กลับไปทำงานต่อจากหน้าที่เปิดค้างไว้ได้ในคลิกเดียว (เก็บในเครื่องนี้ · ออกจากระบบแล้วล้าง) */
function recentStrip() {
  const list = recent().filter((x) => /^#\/p\//.test(x.go)).slice(0, 5);
  // 1.0.35 โครงการที่ติดดาว (แถวแรก) แล้วตามด้วยที่เปิดล่าสุด
  const stars = starredIds().map((id) => store.project(id)).filter(Boolean).slice(0, 8);
  if (!list.length && !stars.length) return '';
  const starNav = stars.length ? `<nav class="recent-strip rs-stars" aria-label="โครงการที่ติดดาว"><span class="rs-l">${icon('star')}ติดดาว</span>${stars.map((p) => `<a href="#/p/${encodeURIComponent(p.id)}" title="${esc(p.name)}">${icon('grid')}<span>${esc(p.code || p.name)}</span></a>`).join('')}${list.length ? '' : `<button type="button" class="rs-search" data-search>${icon('search')}ค้นหา…</button>`}</nav>` : '';
  const recentNav = list.length ? `<nav class="recent-strip" aria-label="เปิดล่าสุด"><span class="rs-l">${icon('clock')}เปิดล่าสุด</span>${list.map((x) => `<a href="${esc(x.go)}" title="${esc(x.sub || '')}">${icon(x.ic || 'grid')}<span>${esc(x.title)}</span></a>`).join('')}<button type="button" class="rs-search" data-search>${icon('search')}ค้นหา…</button></nav>` : '';
  return starNav + recentNav;
}
