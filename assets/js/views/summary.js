// สรุปผู้บริหาร: ภาพรวมทุกโครงการสำหรับรายงานแผนก (ส่งออก Excel / พิมพ์ PDF / โหมดนำเสนอ)
import { store } from '../store.js';
import { portfolio, STATUS, STATUS_ORDER, todayISO, groupBreakdown, METHODS } from '../calc.js';
import { esc, fmt, icon, gauge, chip, emptyState, moneyHTML, daysText, toast, menu, shareText } from '../ui.js';
import { deltaHTML, pageHead } from './common.js';
import { exportWorkbook } from '../excel.js';
import { startPresentation } from './present.js';
import { PROJECT_STATUS } from '../defaults.js';
import { openReportDialog } from './reports.js';
import { faceHTML, fillFaces, fillPhotos, openTeamEditor, teamView } from './team.js';

const R = globalThis.PTRules;

const st = { type: '', scope: 'current', photos: 3 };

export function filteredRows() {
  return store.rows()
    .filter(({ p }) => (!st.type || p.type === st.type))
    .filter(({ p }) => (st.scope === 'all' ? true : st.scope === 'current' ? !['done', 'cancelled'].includes(p.status) : p.status === st.scope))
    .sort((x, y) => STATUS_ORDER.indexOf(x.a.status) - STATUS_ORDER.indexOf(y.a.status) || x.p.name.localeCompare(y.p.name, 'th'));
}

function latestIssue(pid) {
  const ups = store.updatesOf(pid).filter((u) => u.date <= todayISO());
  for (let i = ups.length - 1; i >= 0; i--) if (ups[i].issues) return ups[i];
  return null;
}

export function renderSummary(el) {
  const S = store.settings;
  const all = store.rows();
  if (!all.length) {
    el.innerHTML = `${pageHead('สรุปผู้บริหาร')}<section class="panel">${emptyState({ ic: 'chart', title: 'ยังไม่มีโครงการให้สรุป', text: 'สร้างโครงการและบันทึกความคืบหน้าก่อน หน้านี้จะสรุปให้อัตโนมัติ' })}</section>`;
    return;
  }
  const types = [...new Set(all.map((r) => r.p.type).filter(Boolean))];
  const rows = filteredRows();
  const pf = portfolio(rows);
  const today = todayISO();
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, rows.filter((r) => r.a.status === s).length]));
  const pend = new Map(rows.map(({ p }) => [p.id, store.pendingSummary(p.id)]));
  const pendTotal = [...pend.values()].reduce((t, x) => ({ n: t.n + x.pending, late: t.late + x.late, warn: t.warn + x.warn, req: t.req + x.overdueReqs }), { n: 0, late: 0, warn: 0, req: 0 });
  const showPend = !store.legacy;

  el.innerHTML = `
  ${pageHead('สรุปผู้บริหาร', `ภาพรวมโครงการสำหรับรายงานแผนก${S.orgName ? ` <span class="sep"></span>${esc(S.orgName)}` : ''}`, `
    ${menu({ label: 'ส่งออก', icon: 'download', items: [
      { act: 'xlsx', icon: 'table', label: 'ส่งออก Excel', sub: 'ตารางสรุปทุกโครงการ' },
      { act: 'print', icon: 'print', label: 'พิมพ์ / บันทึก PDF' },
      !store.legacy && store.canSendReport('monthly') && { sep: true },
      !store.legacy && store.canSendReport('monthly') && { act: 'monthly', icon: 'mail', label: 'ส่งรายงานประจำเดือน', sub: 'สรุปเดือนที่แล้ว ส่งให้ผู้บริหาร/สมาชิกแผนก' },
    ] })}
    <button class="btn" data-act="share-pf" title="สรุปภาพรวมทุกโครงการที่แสดงเป็นข้อความ ส่งในกลุ่ม LINE/Teams ผู้บริหาร">${icon('share')}ส่งสรุป</button>
    <button class="btn btn-primary" data-act="present">${icon('present')}โหมดนำเสนอ</button>`)}
  <div class="toolbar no-print">
    <select data-f="scope" aria-label="ขอบเขต">
      <option value="current" ${st.scope === 'current' ? 'selected' : ''}>โครงการที่ยังไม่ปิด</option>
      <option value="active" ${st.scope === 'active' ? 'selected' : ''}>เฉพาะกำลังดำเนินการ</option>
      <option value="all" ${st.scope === 'all' ? 'selected' : ''}>ทุกโครงการ</option>
      <option value="done" ${st.scope === 'done' ? 'selected' : ''}>เฉพาะแล้วเสร็จ</option>
    </select>
    <select data-f="type" aria-label="ประเภท"><option value="">ทุกประเภท</option>${types.map((t) => `<option ${st.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <label class="field field-inline"><span>รูปต่อโครงการ</span><select data-f="photos" aria-label="จำนวนรูปต่อโครงการ">${[0, 1, 2, 3].map((n) => `<option value="${n}" ${st.photos === n ? 'selected' : ''}>${n ? `${n} รูป` : 'ไม่แสดงรูป'}</option>`).join('')}</select></label>
    <span class="muted">${rows.length} โครงการ</span>
  </div>

  <article class="report">
    <header class="rep-title">
      <h2>สรุปความคืบหน้าโครงการ${S.orgName ? ` ${esc(S.orgName)}` : ''}</h2>
      <p>ข้อมูล ณ วันที่ ${fmt.dateLong(today)}</p>
    </header>

    <section class="panel rep-kpi">
      <div class="rk-main">
        <span class="lbl">ผลงานรวม (ถ่วงน้ำหนักตามมูลค่า)</span>
        <div class="big-num num">${fmt.pctNum(pf.actual)}<i>%</i></div>
        <div class="pf-plan">แผน ${fmt.pct(pf.plan)} ${deltaHTML(pf.diff)}</div>
        ${gauge(pf.actual, pf.plan, { size: 'md' })}
      </div>
      <dl class="rk-stats">
        <div><dt>จำนวนโครงการ</dt><dd class="num">${rows.length}</dd></div>
        <div><dt>มูลค่าสัญญารวม</dt><dd class="num">${moneyHTML(pf.value)}</dd></div>
        <div><dt>ผลงานคิดเป็นเงิน</dt><dd class="num">${moneyHTML(pf.earned)}</dd></div>
        ${showPend ? `<div><dt>เรื่องขออนุมัติรอพิจารณา</dt><dd class="num ${pendTotal.late ? 'is-bad' : ''}">${pendTotal.n} <small>${pendTotal.late ? `ค้างนาน ${pendTotal.late}` : pendTotal.warn ? `ใกล้เกินกำหนด ${pendTotal.warn}` : 'เรื่อง'}</small></dd></div>` : ''}
      </dl>
      <ul class="rk-status">${['behind', 'watch', 'nodata', 'ontrack', 'ahead', 'notstarted', 'done'].filter((s) => counts[s]).map((s) => `<li>${chip(s)}<b class="num">${counts[s]}</b></li>`).join('')}</ul>
    </section>

    <section class="panel">
      <header class="panel-head"><h2>แผนเทียบผลงานรายโครงการ</h2>
        <div class="chart-legend"><span><i class="lg-a"></i>ผลงานจริง</span><span><i class="lg-p"></i>แผน</span><span><i class="lg-g"></i>ตามหลังแผน</span></div></header>
      <div class="cmp">${rows.map(({ p, a }) => `
        <a class="cmp-row" href="#/p/${encodeURIComponent(p.id)}">
          <span class="cmp-name"><b>${esc(p.name)}</b><small>${esc(p.code || '')}</small></span>
          ${gauge(a.actual, a.plan, { size: 'md' })}
          <span class="cmp-num"><b class="num">${fmt.pct(a.actual)}</b><small>แผน ${fmt.pct(a.plan)}</small></span>
          ${deltaHTML(a.diff)}
        </a>`).join('')}</div>
    </section>

    ${teamSection(rows)}

    <section class="panel panel-flush">
      <header class="panel-head pad-x"><h2>รายละเอียดโครงการ</h2></header>
      <div class="table-wrap">
        <table class="sumtable">
          <thead><tr><th>#</th><th>โครงการ</th><th>ผู้รับจ้าง</th><th class="r">มูลค่าสัญญา (บาท)</th><th>สิ้นสุดสัญญา</th><th class="r">แผน</th><th class="r">ผลงาน</th><th class="r">ต่าง</th><th>สถานะ</th>${showPend ? '<th>เรื่องค้างพิจารณา</th>' : ''}<th>บันทึกล่าสุด</th></tr></thead>
          <tbody>${rows.map(({ p, a }, i) => `<tr>
            <td class="num">${i + 1}</td>
            <td><a class="link" href="#/p/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b></a><small>${esc([p.code, p.type].filter(Boolean).join(' / '))}</small></td>
            <td>${esc(p.contractor || '–')}</td>
            <td class="r num">${a.value ? fmt.money(a.value) : '–'}</td>
            <td class="nowrap">${fmt.date(p.endDate)}<small class="${a.overdue ? 'is-bad' : ''}">${esc(daysText(p, a))}</small></td>
            <td class="r num">${fmt.pct(a.plan)}</td>
            <td class="r num"><b>${fmt.pct(a.actual)}</b></td>
            <td class="r">${deltaHTML(a.diff)}</td>
            <td>${chip(a.status)}</td>
            ${showPend ? `<td class="nowrap">${pendCell(pend.get(p.id))}</td>` : ''}
            <td class="nowrap">${a.last ? fmt.date(a.last.date) : '–'}</td>
          </tr>`).join('')}</tbody>
          <tfoot><tr><td></td><td colspan="2">รวม ${rows.length} โครงการ</td><td class="r num">${fmt.money(pf.value)}</td><td></td><td class="r num">${fmt.pct(pf.plan)}</td><td class="r num"><b>${fmt.pct(pf.actual)}</b></td><td class="r">${deltaHTML(pf.diff)}</td><td colspan="${showPend ? 3 : 2}"></td></tr></tfoot>
        </table>
      </div>
    </section>

    ${lateHTML(rows)}
    ${safetyHTML(rows)}
    <div id="sum-quality"></div>
    <section class="panel">
      <header class="panel-head"><h2>ปัญหาและอุปสรรคล่าสุด</h2></header>
      ${(() => {
        const list = rows.map(({ p }) => ({ p, u: latestIssue(p.id) })).filter((x) => x.u);
        return list.length
          ? `<ul class="issues">${list.map(({ p, u }) => `<li><span>${fmt.date(u.date)}</span><b>${esc(p.name)}</b> ${esc(u.issues)}</li>`).join('')}</ul>`
          : '<p class="muted">ไม่มีรายงานปัญหาและอุปสรรค</p>';
      })()}
    </section>
  </article>`;

  el.querySelectorAll('[data-f]').forEach((s) => s.addEventListener('change', () => { st[s.dataset.f] = s.dataset.f === 'photos' ? +s.value : s.value; renderSummary(el); }));
  // 1.0.43 ส่งเตือนผู้พิจารณาจากรายการเรื่องค้างเกินกำหนด
  el.querySelector('#sum-late')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-nudge]');
    if (!b) return;
    b.disabled = true; b.innerHTML = '<span class="spin"></span>กำลังส่ง…';
    try {
      const res = await store.actSubmission(b.dataset.nudge, 'nudge', { comment: '' });
      b.outerHTML = `<span class="muted">${icon('check')}ส่งเตือนแล้ว</span>`;
      toast(`ส่งเตือนผู้พิจารณาแล้ว${res.mail?.error ? ' — ส่งอีเมลไม่สำเร็จ' : ''}`, res.mail?.error ? 'bad' : 'ok');
    } catch (ex) { toast(ex.message || 'ส่งเตือนไม่สำเร็จ', 'bad', 6000); b.disabled = false; b.innerHTML = `${icon('bell')}ส่งเตือน`; }
  });
  // 1.0.40 คุณภาพงานรายผู้รับจ้าง (โหลดตามหลัง)
  qualitySection(el, rows);
  // 1.0.27 ทีมงาน (รูปผู้ควบคุมงาน/ผู้ช่วยงาน) และรูปความคืบหน้า
  const ts = el.querySelector('#sum-team');
  if (ts) { fillFaces(ts); fillPhotos(ts); }
  el.querySelectorAll('[data-helper]').forEach((b) => b.addEventListener('click', () => {
    const p = store.project(b.dataset.helper);
    if (p) openTeamEditor(p, { focus: b.dataset.mode === 'add' ? 'helper' : '', onDone: () => renderSummary(el) });
  }));
  el.querySelector('[data-act="print"]').addEventListener('click', () => window.print());
  el.querySelector('[data-act="present"]').addEventListener('click', () => {
    if (!rows.length) { toast('ไม่มีโครงการตามตัวกรองนี้', 'bad'); return; }
    startPresentation(rows, pf, { photos: st.photos });
  });
  el.querySelector('[data-act="xlsx"]').addEventListener('click', () => exportSummary(rows, pf));
  el.querySelector('[data-act="share-pf"]')?.addEventListener('click', () => shareText({ title: 'สรุปผู้บริหาร', text: portfolioText(rows, pf, pendTotal) })); // 1.0.45
  el.querySelector('[data-act="monthly"]')?.addEventListener('click', () => openReportDialog('monthly', {}));
}

async function exportSummary(rows, pf) {
  const S = store.settings;
  const today = todayISO();
  const head = ['ลำดับ', 'รหัส', 'โครงการ', 'ประเภท', 'สถานะโครงการ', 'ผู้รับจ้าง', 'เลขที่สัญญา', 'ผู้ควบคุมงาน', 'มูลค่าสัญญา (บาท)',
    'วันเริ่มสัญญา', 'วันสิ้นสุดสัญญา', 'คงเหลือ (วัน)', 'แผน %', 'ผลงาน %', 'ต่างจากแผน %', 'สถานะเทียบแผน', 'ผลงานคิดเป็นเงิน (บาท)',
    'บันทึกล่าสุด', 'ผลการดำเนินงานล่าสุด', 'ปัญหา/อุปสรรคล่าสุด', 'วิธีคำนวณ',
    'เรื่องรอพิจารณา', 'ค้างเกินเกณฑ์สีเหลือง', 'ค้างเกินเกณฑ์สีแดง', 'เอกสารเลยกำหนดส่ง'];
  const r2 = (x) => Math.round(x * 100) / 100;
  const body = rows.map(({ p, a }, i) => [
    i + 1, p.code, p.name, p.type, PROJECT_STATUS[p.status] || p.status, p.contractor, p.contractNo, p.manager, r2(a.value),
    p.startDate, p.endDate, a.daysLeft, r2(a.plan * 100), r2(a.actual * 100), r2(a.diff), STATUS[a.status].label, r2(a.earned),
    a.last?.date || '', a.last?.note || '', latestIssue(p.id)?.issues || '', METHODS[p.progressMethod || 'boq_value'].label,
    ...(() => { const x = store.pendingSummary(p.id); return [x.pending, x.warn, x.late, x.overdueReqs]; })(),
  ]);
  const groups = [['โครงการ', 'หมวดงาน', 'มูลค่าเทียบเท่าสัญญา (บาท)', 'สัดส่วน %', 'ผลงาน %', 'รายการเสร็จ', 'รายการทั้งหมด']];
  for (const { p, a } of rows) {
    for (const g of groupBreakdown(p, store.boqOf(p.id), a.cum, undefined, store.attendanceOf(p.id))) {
      groups.push([p.name, g.name, r2(g.amount), a.boqContract ? r2((g.amount / a.boqContract) * 100) : '', r2(g.pct * 100), g.done, g.count]);
    }
  }
  const how = await exportWorkbook(`Project-Summary_${today}`, [
    {
      name: 'สรุปโครงการ',
      rows: [[`สรุปความคืบหน้าโครงการ ${S.orgName || ''}`.trim()], [`ข้อมูล ณ วันที่ ${fmt.dateLong(today)}`],
        [`ผลงานรวม ${fmt.pct(pf.actual)} แผน ${fmt.pct(pf.plan)} มูลค่าสัญญารวม ${fmt.money(pf.value)} บาท`], [], head, ...body],
      cols: [6, 12, 44, 16, 14, 28, 14, 18, 16, 12, 12, 10, 8, 8, 10, 14, 16, 12, 40, 40, 20, 12, 12, 12, 12],
    },
    { name: 'แยกหมวดงาน', rows: groups, cols: [44, 32, 16, 10, 10, 10, 10] },
  ]);
  toast(how === 'xlsx' ? 'ส่งออกไฟล์ Excel แล้ว' : 'ส่งออกเป็น CSV แล้ว');
}

function pendCell(x) {
  if (!x || (!x.pending && !x.overdueReqs)) return '<span class="muted">–</span>';
  return `${x.pending ? `<b class="num">${x.pending}</b> เรื่อง` : ''}${x.late ? ` <span class="age age-late">แดง ${x.late}</span>` : ''}${x.warn ? ` <span class="age age-warn">เหลือง ${x.warn}</span>` : ''}${x.overdueReqs ? `<small class="is-bad">เอกสารเลยกำหนด ${x.overdueReqs}</small>` : ''}`;
}

/** 1.0.27 ทีมงานและภาพความคืบหน้ารายโครงการ — ผู้ควบคุมงาน (รูปหน้า) ผู้ช่วยงานจากแผนก (มาช่วยทำอะไร) และรูปความคืบหน้าล่าสุด 1–3 รูป */
function teamSection(rows) {
  if (store.legacy || !rows.length) return '';
  const card = ({ p, a }) => {
    const team = teamView(p).filter((x) => x.show);
    const sups = team.filter((x) => x.role === 'supervisor' || (x.role === 'owner' && x.acts === 'supervisor'));
    const helpers = team.filter((x) => x.role === 'helper');
    const photos = store.progressPhotos(p.id, st.photos);
    const rights = store.teamRights(p.id);
    const canHelp = (rights.full || rights.helpers) && !(store.mode === 'gas' && store.serverOutdated('1.0.27'));
    const person = (x, note) => `<li>${faceHTML(x, 44)}<span><b>${esc(x.name)}</b>${x.title ? `<small>${esc(x.title)}</small>` : ''}${note && x.note ? `<small class="st-note">${esc(x.note)}</small>` : ''}</span></li>`;
    return `<article class="st-card">
      <header><a class="link" href="#/p/${encodeURIComponent(p.id)}"><b>${esc(p.name)}</b></a><small>${esc([p.code, p.contractor].filter(Boolean).join(' · '))}</small>
        <span class="st-pct">${chip(a.status)}<b class="num">${fmt.pct(a.actual)}</b><small>แผน ${fmt.pct(a.plan)}</small></span></header>
      <div class="st-people">
        <div><h4>ผู้ควบคุมงาน</h4>${sups.length ? `<ul class="st-faces">${sups.map((x) => person(x)).join('')}</ul>` : `<p class="muted small">${esc(p.manager || 'ยังไม่ได้กำหนด')}</p>`}</div>
        ${helpers.length || canHelp ? `<div><h4>ผู้ช่วยงาน</h4>${helpers.length ? `<ul class="st-faces">${helpers.map((x) => person(x, true)).join('')}</ul>` : '<p class="muted small">—</p>'}</div>` : ''}
      </div>
      ${photos.length ? `<div class="st-photos st-n${photos.length}">${photos.map((f) => `<figure><img alt="${esc(f.note || f.name || 'รูปความคืบหน้า')}" data-photo="${esc(f.id)}"><figcaption>${esc(fmt.date(String(f.uploadedAt || '').slice(0, 10)))}</figcaption></figure>`).join('')}</div>` : ''}
      ${canHelp ? `<div class="st-acts no-print"><button type="button" class="btn btn-sm" data-helper="${esc(p.id)}" data-mode="add">${icon('plus')}เพิ่มผู้ช่วยงาน</button><button type="button" class="btn btn-sm btn-ghost" data-helper="${esc(p.id)}">${icon('edit')}ทีมงาน/รูป</button></div>` : ''}
    </article>`;
  };
  return `<section class="panel" id="sum-team">
    <header class="panel-head"><h2>ผู้รับผิดชอบและภาพความคืบหน้า</h2><span class="muted small no-print">ผู้ควบคุมงาน ผู้ช่วยงานจากแผนก และรูปล่าสุด — แสดงในโหมดนำเสนอด้วย</span></header>
    <div class="st-grid">${rows.map(card).join('')}</div>
  </section>`;
}

/** 1.0.40 คุณภาพงานและผู้รับจ้าง: รวมรายการแก้ไขงาน แบบตรวจงาน และแก้ไขสัญญาของทุกโครงการที่แสดง — เทียบผู้รับจ้างได้ในตารางเดียว */
/** 1.0.43 เรื่องขออนุมัติที่ค้างเกินกำหนด (ทุกโครงการที่แสดง) ค้างนานสุดก่อน 8 เรื่อง + ส่งเตือนผู้พิจารณาได้ทันที */
/** 1.0.45 สรุปภาพรวมเป็นข้อความ (กลุ่ม LINE/Teams ผู้บริหาร) */
export function portfolioText(rows, pf, pendTotal) {
  const today = todayISO();
  const L = [`สรุปโครงการ ณ ${fmt.dateLong(today)}${store.settings.orgName ? ` — ${store.settings.orgName}` : ''}`];
  L.push(`${rows.length} โครงการ · มูลค่ารวม ${fmt.money(pf.value)} บาท · ผลงานรวม ${fmt.pct(pf.actual)} (แผน ${fmt.pct(pf.plan)})`);
  const by = (st) => rows.filter((r) => r.a.status === st);
  const late = by('behind').sort((x, y) => (x.a.diff ?? 0) - (y.a.diff ?? 0));
  if (late.length) {
    L.push(`ล่าช้ากว่าแผน ${late.length} โครงการ:`);
    late.slice(0, 8).forEach(({ p, a }) => L.push(`• ${p.code || p.name} ${a.diff != null ? `${a.diff.toFixed(1)}%` : ''}${a.overdue ? ' (เลยกำหนดสัญญา)' : ''}`.trim()));
    if (late.length > 8) L.push(`… อีก ${late.length - 8} โครงการ`);
  }
  const watch = by('watch');
  if (watch.length) L.push(`เฝ้าระวัง ${watch.length}: ${watch.slice(0, 6).map(({ p }) => p.code || p.name).join(', ')}${watch.length > 6 ? ' …' : ''}`);
  const ok = rows.filter((r) => r.a.status === 'ontrack' || r.a.status === 'ahead').length;
  if (ok) L.push(`ตามแผน/เร็วกว่าแผน ${ok} โครงการ`);
  const soon = rows.filter(({ p, a }) => p.endDate && !a.overdue && p.endDate >= today && p.endDate <= R.addDaysIso(today, 30) && p.status !== 'done');
  if (soon.length) L.push(`ครบสัญญาใน 30 วัน: ${soon.map(({ p }) => `${p.code || p.name} (${fmt.date(p.endDate)})`).join(', ')}`);
  if (pendTotal && pendTotal.n) L.push(`เรื่องรอพิจารณา ${pendTotal.n} เรื่อง${pendTotal.late ? ` · เกินกำหนด ${pendTotal.late}` : ''}`);
  // ความปลอดภัย 30 วัน
  const from = R.addDaysIso(today, -29);
  const ids = new Set(rows.map(({ p }) => p.id));
  // 1.0.46 นับเหตุแต่ละครั้ง (วันหนึ่งอาจมีหลายเหตุ)
  const inc = R.incidentLog(store.data.daily.filter((d) => ids.has(d.projectId)), from, today).list;
  if (store.data.daily.some((d) => ids.has(d.projectId))) {
    const c = (k) => inc.filter((e) => e.type === k).length;
    L.push(inc.length ? `ความปลอดภัย 30 วัน: บาดเจ็บถึงหยุดงาน ${c('lti')} · บาดเจ็บเล็กน้อย ${c('first')} · ทรัพย์สินเสียหาย ${c('prop')} · เกือบเกิด ${c('near')}` : 'ความปลอดภัย 30 วัน: ไม่มีเหตุ');
  }
  L.push(`ดูรายละเอียด: ${location.origin}${location.pathname}#/summary`);
  return L.join('\n');
}
/** 1.0.45 ความปลอดภัย 30 วันล่าสุด (จากรายงานประจำวัน) — ผู้บริหารเห็นโครงการที่มีเหตุ และวันปลอดอุบัติเหตุ */
function safetyHTML(rows) {
  const today = todayISO();
  const from = R.addDaysIso(today, -29);
  const byP = new Map();
  for (const d of store.data.daily) { if (!byP.has(d.projectId)) byP.set(d.projectId, []); byP.get(d.projectId).push(d); }
  const list = rows.map(({ p }) => {
    const ds = byP.get(p.id) || [];
    if (!ds.length) return null;
    const s = R.safeDays(p, ds, today);
    const L = R.incidentLog(ds, from, today); // 1.0.46 นับเหตุแต่ละครั้ง
    const c = L.counts;
    return s ? { p, s, c, n: L.list.length } : null;
  }).filter(Boolean);
  if (!list.length) return '';
  const hit = list.filter((x) => x.n).sort((x, y) => (y.c.lti - x.c.lti) || (y.c.first + y.c.prop - x.c.first - x.c.prop) || (y.n - x.n));
  const best = [...list].sort((x, y) => y.s.days - x.s.days)[0];
  return `<section class="panel panel-flush" id="sum-safety">
    <header class="panel-head pad-x"><h2>${icon('shield')}ความปลอดภัย 30 วันล่าสุด</h2><span class="muted small">จากรายงานประจำวัน</span></header>
    ${hit.length ? `<div class="table-wrap"><table class="sumtable"><thead><tr><th>โครงการ</th><th class="r">บาดเจ็บถึงหยุดงาน</th><th class="r">บาดเจ็บเล็กน้อย</th><th class="r">ทรัพย์สินเสียหาย</th><th class="r">เกือบเกิด</th><th class="r">ปลอดอุบัติเหตุ</th></tr></thead>
      <tbody>${hit.map((x) => `<tr><td><a class="link" href="#/p/${encodeURIComponent(x.p.id)}/daily/stats" title="ทะเบียนเหตุรายเดือนของโครงการนี้"><b>${esc(x.p.code || x.p.name)}</b></a><small>${esc(x.p.name)}</small></td>
        <td class="r num">${x.c.lti ? `<b class="is-bad">${x.c.lti}</b>` : '–'}</td><td class="r num">${x.c.first || '–'}</td><td class="r num">${x.c.prop || '–'}</td><td class="r num">${x.c.near || '–'}</td><td class="r num">${fmt.num(x.s.days, 0)} วัน</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="pad-x muted">${icon('check')}ไม่มีเหตุด้านความปลอดภัยในรายงานประจำวัน 30 วันล่าสุด</p>`}
    ${best ? `<p class="pad-x small muted">ปลอดอุบัติเหตุนานที่สุด: <b>${esc(best.p.code || best.p.name)}</b> ${fmt.num(best.s.days, 0)} วัน</p>` : ''}
  </section>`;
}
function lateHTML(rows) {
  const now = new Date().toISOString();
  const me = store.me;
  const list = [];
  for (const { p } of rows) for (const s of store.subsOf(p.id)) {
    if (s.status !== 'pending') continue;
    const sla = R.subSla(s, p, store.settings, now);
    if (sla.tone !== 'late') continue;
    list.push({ p, s, sla });
  }
  if (!list.length) return '';
  list.sort((a, b) => b.sla.age - a.sla.age);
  const can = !(store.mode === 'gas' && store.serverOutdated('1.0.43'));
  return `<section class="panel panel-flush" id="sum-late">
    <header class="panel-head pad-x"><h2>${icon('alert')}เรื่องขออนุมัติค้างนาน (สีแดง)</h2><span class="count">${list.length}</span></header>
    <ul class="late-list">${list.slice(0, 8).map(({ p, s, sla }) => {
      const who = R.currentApprovers(s, p).map((e) => R.memberName(p, e) || e).join(', ');
      const n = can ? R.nudgeInfo(s, p, me, now) : { can: false };
      return `<li><div class="ll-main"><a class="link" href="#/p/${encodeURIComponent(p.id)}/subs/${encodeURIComponent(s.id)}">${esc(R.subNo(s))} ${esc(s.title)}</a>
          <small class="muted"><span class="tag">${esc(p.code || p.name)}</span> รอ ${esc(who)}</small></div>
        <div class="ll-age"><b class="num is-bad">${Math.floor(sla.age)} วัน</b>${sla.overdue >= 1 ? `<small class="muted">เกินกำหนด ${Math.floor(sla.overdue)} วัน</small>` : ''}</div>
        <div class="ll-act">${n.can ? `<button type="button" class="btn btn-sm" data-nudge="${esc(s.id)}">${icon('bell')}ส่งเตือน</button>` : n.last ? `<small class="muted">เตือนแล้ว ${esc(fmt.date(String(n.last).slice(0, 10)))}</small>` : ''}</div></li>`;
    }).join('')}</ul>
    ${list.length > 8 ? `<p class="muted pad-x">และอีก ${list.length - 8} เรื่อง</p>` : ''}
  </section>`;
}

function qualitySection(el, rows) {
  const slot = el.querySelector('#sum-quality');
  if (!slot || !store.qcSupported()) return;
  const show = new Set(rows.map(({ p }) => p.id));
  store.qualityAll().then((items) => {
    const xs = items.filter((r) => show.has(r.id));
    if (!xs.length || !slot.isConnected) return;
    const sc = R.contractorScores(xs);
    // 1.0.46 เหตุด้านความปลอดภัยรายผู้รับจ้าง (ทุกรายงานประจำวันของโครงการนั้น — นับเหตุแต่ละครั้ง)
    const incBy = new Map();
    for (const r of xs) {
      const k = r.contractor || 'ไม่ระบุผู้รับจ้าง';
      const c = R.incidentLog(store.data.daily.filter((d) => d.projectId === r.id)).counts;
      const o = incBy.get(k) || { lti: 0, first: 0, prop: 0, near: 0 };
      for (const t of Object.keys(o)) o[t] += c[t] || 0;
      incBy.set(k, o);
    }
    const incCell = (name) => { const c = incBy.get(name); if (!c || !(c.lti + c.first + c.prop + c.near)) return '<span class="muted">–</span>'; return `${c.lti ? `<b class="sq-bad">LTI ${c.lti}</b> ` : ''}${c.first ? `บาดเจ็บ ${c.first} ` : ''}${c.prop ? `เสียหาย ${c.prop} ` : ''}${c.near ? `<small class="muted">เกือบเกิด ${c.near}</small>` : ''}`.trim(); };
    const n = (v, suf = '') => (v == null ? '<span class="muted">–</span>' : `${esc(String(v))}${suf}`);
    slot.outerHTML = `<section class="panel panel-flush" id="sum-q">
      <header class="panel-head pad-x"><h2>คุณภาพงานรายผู้รับจ้าง</h2><span class="muted small no-print">จากรายการแก้ไขงาน แบบตรวจงาน และทะเบียนแก้ไขสัญญาของโครงการที่แสดง</span></header>
      <div class="table-wrap" tabindex="0" role="region" aria-label="ตารางคุณภาพงานรายผู้รับจ้าง (เลื่อนได้)"><table class="sumtable sq-tbl">
        <thead><tr><th>ผู้รับจ้าง</th><th class="r">โครงการ</th><th class="r">รายการแก้ไขค้าง</th><th class="r">เกินกำหนด</th><th class="r">แจ้งแก้เฉลี่ย (วัน)</th><th class="r">ผ่านโดยไม่แก้ซ้ำ</th><th class="r">ตรวจงานผ่าน</th><th class="r">รอรับทราบ</th><th class="r">งานเพิ่ม-ลด (บาท)</th><th class="r">ขยายเวลา (วัน)</th><th class="r">เหตุความปลอดภัย</th></tr></thead>
        <tbody>${sc.map((o) => `<tr><td><b>${esc(o.name)}</b></td><td class="r num">${o.projects}</td><td class="r num">${o.open}</td><td class="r num ${o.overdue ? 'sq-bad' : ''}">${o.overdue}</td><td class="r num">${n(o.fixDays)}</td><td class="r num">${n(o.firstPass, '%')}</td><td class="r num ${o.qcRate != null && o.qcRate < 80 ? 'sq-bad' : ''}">${o.qcRate == null ? n(null) : `${o.qcRate}% <small class="muted">(${o.qcDone})</small>`}</td><td class="r num">${o.unack || 0}</td><td class="r num">${o.chgAmt ? `${o.chgAmt > 0 ? '+' : '−'}${fmt.money(Math.abs(o.chgAmt))}` : '–'}</td><td class="r num">${o.chgDays ? `+${o.chgDays}` : '–'}</td><td class="r nowrap">${incCell(o.name)}</td></tr>`).join('')}</tbody>
      </table></div>
    </section>`;
  }).catch(() => {});
}
