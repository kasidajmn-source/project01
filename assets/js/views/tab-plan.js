// แผนงานรายรายการ BOQ (Gantt): กำหนดวันเริ่ม–วันจบของแต่ละรายการ แล้วเทียบแผนกับผลงานจริง
import { store } from '../store.js';
import {
  contractDays, dayOf, dayToIso, hasPlan, hasSchedule, itemPlanFrac, groupBreakdown, itemRatioFn, num, todayISO,
} from '../calc.js';
import { esc, fmt, icon, emptyState, toast, confirmBox, setBusy, guard } from '../ui.js';
import { annexMonths, annexCols, cellFill, planVsActual, pvaTable, openForm } from '../forms.js';

const st = { pid: null, editing: false, draft: [], per: 0, pvaPer: 0, pvaLevel: 'group' };
window.addEventListener('pt:discard', () => { st.editing = false; st.draft = []; st.off?.(); });

export function renderPlan(el, ctx) {
  const { p } = ctx;
  if (st.pid !== p.id) { st.pid = p.id; st.editing = false; st.draft = []; }
  const pid = encodeURIComponent(p.id);
  const items = store.boqOf(p.id);
  if (!p.startDate || !p.endDate) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'calendar', title: 'ยังไม่ได้ระบุระยะเวลาสัญญา', text: 'ระบุวันเริ่มและวันสิ้นสุดสัญญาที่แท็บตั้งค่าโครงการก่อน แล้วจึงวางแผนงานรายรายการ', actions: store.can(p.id, 'editProject') ? `<a class="btn btn-primary" href="#/p/${pid}/settings">ไปที่ตั้งค่าโครงการ</a>` : '' })}</section>`;
    return;
  }
  if (!items.length) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'list', title: 'ยังไม่มีรายการ BOQ', text: 'เพิ่มรายการ BOQ ก่อน แล้วจึงกำหนดวันทำงานของแต่ละรายการ', actions: `<a class="btn btn-primary" href="#/p/${pid}/boq">ไปที่รายการ BOQ</a>` })}</section>`;
    return;
  }
  if (st.editing) renderEdit(el, ctx); else renderGantt(el, ctx);
}

function startEdit(el, ctx) {
  st.editing = true;
  st.draft = store.boqOf(ctx.p.id).map((x) => ({ ...x }));
  renderEdit(el, ctx);
}

// ---------- มุมมองแผนภูมิ ----------
function renderGantt(el, ctx) {
  const { p, a } = ctx;
  const items = store.boqOf(p.id);
  const N = contractDays(p);
  const today = todayISO();
  const tDay = dayOf(p, today);
  const canEdit = store.can(p.id, 'editBoq');
  const scheduled = hasSchedule(items);
  const att = store.attendanceOf(p.id);
  const groups = groupBreakdown(p, items, a.cum, today, att);
  const rf = itemRatioFn(p, items, a.cum, att, today);
  const pos = (d) => `${(Math.max(0, Math.min(N, d)) / N * 100).toFixed(3)}%`;

  // ป้ายเดือนบนแกนเวลา
  const months = [];
  const start = new Date(`${p.startDate}T00:00:00`);
  const cur = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  while (true) {
    const iso = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-01`;
    const d = dayOf(p, iso);
    if (d > N) break;
    months.push({ d, label: (cur.getMonth() === 0 || !months.length) ? fmt.monthYear(cur) : fmt.month(cur) });
    cur.setMonth(cur.getMonth() + 1);
  }
  // ป้ายเดือนแรก (เดือนที่เริ่มสัญญา) ถ้าไม่ชิดป้ายถัดไปเกินไป
  if (!months.length || (months[0].d - 1) / N > 0.07) months.unshift({ d: 1, label: fmt.monthYear(start) });
  const step = Math.max(1, Math.ceil(months.length / 12));
  const axis = `<div class="gt-axis">${months.map((m, i) => `<span class="gt-m" style="left:${pos(m.d - 1)}">${i % step === 0 ? esc(m.label) : ''}</span>`).join('')}${tDay >= 1 && tDay <= N ? `<span class="gt-tm" style="left:${pos(tDay - 0.5)}">วันนี้</span>` : ''}</div>`;
  const grid = `<div class="gt-lines" aria-hidden="true">${months.map((m) => `<i style="left:${pos(m.d - 1)}"></i>`).join('')}${tDay >= 1 && tDay <= N ? `<b class="gt-today" style="left:${pos(tDay - 0.5)}"><em>วันนี้</em></b>` : ''}</div>`;

  const bar = (ps, pe, actualR, planR, cls = '') => {
    if (!(ps > 0 && pe > 0)) return '<span class="gt-none">ยังไม่กำหนด</span>';
    const e = Math.max(ps, pe);
    const behind = planR != null && planR - actualR > 0.05;
    const done = actualR >= 0.999;
    return `<div class="gt-bar ${cls} ${done ? 'is-done' : behind ? 'is-behind' : ''}" style="left:${pos(ps - 1)};width:${pos(e - ps + 1)}"
      title="วันที่ ${ps}–${e} (${fmt.date(dayToIso(p, ps))} – ${fmt.date(dayToIso(p, e))})">
      <span class="gt-fill" style="width:${Math.min(100, actualR * 100).toFixed(1)}%"></span></div>`;
  };
  const nums = (planR, actualR) => `<div class="gt-nums"><span>แผน ${planR == null ? '–' : fmt.pct(planR, 0)}</span><b class="${planR != null && planR - actualR > 0.05 ? 'is-bad' : ''}">จริง ${fmt.pct(actualR, 0)}</b></div>`;

  let rows = '';
  for (const g of groups) {
    rows += `<div class="gt-row gt-group">
      <div class="gt-label"><b>${esc(g.name)}</b><small>${g.ps ? `วันที่ ${g.ps}–${g.pe}` : 'ยังไม่วางแผน'}</small></div>
      <div class="gt-track">${bar(g.ps, g.pe, g.pct, g.planPct, 'gt-bar-group')}</div>
      ${nums(g.planPct, g.pct)}
    </div>`;
    for (const it of items.filter((i) => (i.group || 'ไม่ระบุหมวด') === g.name)) {
      const r = rf(it);
      const pr = itemPlanFrac(p, it, today);
      rows += `<div class="gt-row${r >= 0.999 ? ' is-fin' : ''}">
        <div class="gt-label"><span>${it.no ? `<i>${esc(it.no)}</i> ` : ''}${esc(it.desc)}${r >= 0.999 ? ` <span class="tag tag-done">${icon('check')}เสร็จแล้ว</span>` : ''}</span>${hasPlan(it) ? `<small>วันที่ ${num(it.ps)}–${Math.max(num(it.pe), num(it.ps))} (${Math.max(num(it.pe), num(it.ps)) - num(it.ps) + 1} วัน)</small>` : ''}</div>
        <div class="gt-track">${bar(num(it.ps), num(it.pe), r, pr)}</div>
        ${nums(pr, r)}
      </div>`;
    }
  }

  el.innerHTML = `
  <div class="toolbar">
    <div class="tb-info">วันที่ 1 = ${fmt.date(p.startDate)} (เริ่มสัญญา) <span class="sep"></span> วันที่ ${N} = ${fmt.date(p.endDate)} (สิ้นสุดสัญญา)${tDay >= 1 && tDay <= N ? ` <span class="sep"></span> วันนี้คือวันที่ <b>${tDay}</b>` : ''}</div>
    <div class="tb-actions">${canEdit ? `<button class="btn btn-primary" data-act="edit">${icon('edit')}${scheduled ? 'แก้ไขแผนงาน' : 'กำหนดแผนงาน'}</button>` : ''}</div>
  </div>
  ${scheduled && ['linear', 'custom'].includes(p.planMode) && store.can(p.id, 'editProject') ? `<div class="notice">${icon('chart')}<div><b>ใช้แผนงานนี้เป็นเส้นแผนใน S-Curve</b><span>ตอนนี้เส้นแผนคำนวณแบบ "${p.planMode === 'linear' ? 'เส้นตรง' : 'กำหนดจุดเอง'}" ที่เลือกไว้ในตั้งค่าโครงการ กดเพื่อให้ S-Curve อิงตารางแผนงานนี้</span></div><button class="btn" data-act="use">ใช้แผนนี้</button></div>` : ''}
  ${!scheduled ? `<section class="panel">${emptyState({ ic: 'calendar', title: 'ยังไม่ได้กำหนดแผนงาน', text: `กำหนดว่าแต่ละรายการทำวันที่เท่าไรถึงเท่าไรของสัญญา เช่น ระยะเวลา ${N} วัน เทคอนกรีตวันที่ 3–5 ระบบจะเทียบแผนกับผลงานจริงให้`, actions: canEdit ? `<button class="btn btn-primary" data-act="edit2">${icon('edit')}กำหนดแผนงาน</button>` : '' })}</section>` : `
  <section class="panel panel-flush gantt-panel">
    <div class="gt-legend"><span><i class="lg-plan"></i>ช่วงเวลาตามแผน</span><span><i class="lg-a"></i>ผลงานจริง</span><span><i class="lg-behind"></i>ตามหลังแผนเกิน 5%</span><span><i class="lg-today"></i>วันนี้</span></div>
    <div class="gantt-scroll">
      <div class="gantt">
        <div class="gt-row gt-head"><div class="gt-label"><b>รายการ</b></div><div class="gt-track">${axis}</div><div class="gt-nums"><span>ณ วันนี้</span></div></div>
        <div class="gt-body">${grid}${rows}</div>
      </div>
    </div>
  </section>`}
  ${pvaPanel(p)}`;

  el.querySelector('[data-act="pva-per"]')?.addEventListener('change', (e) => { st.pvaPer = +e.target.value; renderGantt(el, ctx); });
  el.querySelector('[data-act="pva-weekly"]')?.addEventListener('click', () => openForm('weekly', { p, today: todayISO() }));
  el.querySelector('[data-act="pva-level"]')?.addEventListener('change', (e) => { st.pvaLevel = e.target.value === 'item' ? 'item' : 'group'; renderGantt(el, ctx); });
  el.querySelector('[data-act="pva-print"]')?.addEventListener('click', () => openForm('pva', { p, today: todayISO(), date: pvaDate(), per: st.pvaPer || 0, level: st.pvaLevel }));
  // 1.0.26 เปิดจากลิงก์ในอีเมล (…/boq/plan?pva=วันที่) → เลื่อนมาที่ตารางและเน้นปุ่มพิมพ์
  if (/[?&]pva=/.test(location.hash)) {
    const box = el.querySelector('#pva');
    if (box) { box.scrollIntoView({ block: 'start' }); box.classList.add('is-focus'); box.querySelector('[data-act="pva-print"]')?.focus(); }
  }
  el.querySelector('[data-act="edit"]')?.addEventListener('click', () => startEdit(el, ctx));
  el.querySelector('[data-act="edit2"]')?.addEventListener('click', () => startEdit(el, ctx));
  el.querySelector('[data-act="use"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังบันทึก…');
    try { await store.saveProject({ ...p, planMode: 'boq' }); toast('เส้นแผนใน S-Curve ใช้แผนงานรายรายการแล้ว'); ctx.rerender(); }
    catch (ex) { toast(ex.message, 'bad'); setBusy(btn, false); }
  });
}

// ---------- 1.0.24 ตารางแผนงานเทียบผลงาน (รูปแบบ F-04-03-07) ----------
/** วันที่จากลิงก์ในอีเมล (…?pva=YYYY-MM-DD) — ไม่ใช่อนาคต · ไม่มี = วันนี้ */
function pvaDate() {
  const m = /[?&]pva=(\d{4}-\d{2}-\d{2})/.exec(location.hash);
  const t = todayISO();
  return m && m[1] <= t ? m[1] : t;
}
function pvaPanel(p) {
  const asOf = pvaDate();
  const x = planVsActual(p, { per: st.pvaPer || 0, level: st.pvaLevel, today: asOf });
  if (!x || !x.rows.length) return '';
  const opts = [[0, 'อัตโนมัติ'], [1, 'เดือนละ 1 ช่อง'], [2, 'ครึ่งเดือน'], [4, 'รายสัปดาห์'], [7, 'สัปดาห์จริง']];
  return `<section class="panel pva-panel" id="pva">
    <header class="panel-head"><h2>${icon('table')}ตารางแผนงานเทียบผลงาน</h2>
      <span class="pva-sum">${asOf === todayISO() ? 'ณ วันนี้' : `ณ ${esc(fmt.date(asOf))}`} แผน <b class="num">${x.plan.toLocaleString('th-TH', { maximumFractionDigits: 2 })}%</b> · จริง <b class="num ${x.actual < x.plan - 0.05 ? 'is-bad' : 'is-ok'}">${x.actual.toLocaleString('th-TH', { maximumFractionDigits: 2 })}%</b></span></header>
    <div class="pva-tools">
      <label class="field field-inline"><span>แสดง</span><select data-act="pva-level"><option value="group"${st.pvaLevel !== 'item' ? ' selected' : ''}>ตามหมวดงาน</option><option value="item"${st.pvaLevel === 'item' ? ' selected' : ''}>ตามรายการ BOQ</option></select></label>
      <label class="field field-inline"><span>ช่องย่อย</span><select data-act="pva-per">${opts.map(([v, l]) => `<option value="${v}"${+(st.pvaPer || 0) === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <span class="pva-lg"><i class="lg-pb"></i>ช่วงเวลาตามแผน</span><span class="pva-lg"><i class="lg-ab"></i>ผลงานที่ทำได้</span><span class="pva-lg"><i class="lg-pl"></i>แผนงานสะสม</span><span class="pva-lg"><i class="lg-al"></i>ผลงานสะสม</span><span class="pva-lg"><i class="lg-now"></i>ช่วงของวันนี้</span>
      ${globalThis.PTRules.canUseStaffForms(store.me, p) ? `<span class="pva-btns"><button type="button" class="btn btn-sm btn-primary" data-act="pva-print" title="แบบ PT-F09 แนวนอน ตาราง + S-Curve ไม่มีช่องลงนาม">${icon('print')}พิมพ์ / บันทึก PDF</button>
      <button type="button" class="btn btn-sm" data-act="pva-weekly">${icon('list')}ในรายงานประจำสัปดาห์ (PT-F03)</button></span>` : ''}
    </div>
    <p class="hint">${x.scheduled ? 'แผนคิดจากตารางแผนงาน (วันเริ่ม–วันเสร็จของแต่ละรายการ ถ่วงตามมูลค่า) — ตรงกับเส้นแผนใน S-Curve ของโครงการ' : 'ยังไม่ได้กำหนดตารางแผนงาน — เส้นแผนเป็น S-Curve มาตรฐาน กด "กำหนดแผนงาน" ด้านบนเพื่อให้เทียบตามแผนจริง'} · ผลงานจริงจากบันทึกความคืบหน้าและรายงานประจำวัน · ตารางนี้อยู่ในรายงานประจำสัปดาห์ด้วย</p>
    <div class="table-wrap pva-scroll" tabindex="0" role="region" aria-label="ตารางแผนงานเทียบผลงาน (เลื่อนดูด้านข้างได้)">${pvaTable(x, { vertAt: 24, curve: true })}</div>
  </section>`;
}

// ---------- แก้ไขแผนงาน (1.0.20: กรอกแบบตารางแผนงาน) ----------
// แต่ละรายการ: วันเริ่ม + จำนวนวัน หรือ วันเริ่ม + วันเสร็จ (คิดอีกช่องให้) หรือลากบนช่องเดือน · เก็บเป็นวันที่ของสัญญา (ps/pe) เหมือนเดิม
const SHORT_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const ISO_RE = /^(19|2\d)\d{2}-\d{2}-\d{2}$/;
function renderEdit(el, ctx) {
  const { p } = ctx;
  st.off?.();
  const N = contractDays(p);
  const groups = [];
  for (const it of st.draft) { const g = it.group || 'ไม่ระบุหมวด'; if (!groups.includes(g)) groups.push(g); }
  const iso = (d) => (num(d) ? dayToIso(p, num(d)) : '');
  // ช่วงเดือนในตาราง: ตั้งแต่เดือนเริ่มสัญญาถึงเดือนสิ้นสุด (ขยายถ้ามีแผนเกินสัญญา)
  const maxPe = Math.max(N, ...st.draft.map((x) => num(x.pe) || 0));
  const tl = { from: p.startDate.slice(0, 7), to: dayToIso(p, maxPe).slice(0, 7), per: st.per || 0 };
  const months = annexMonths(tl);
  const { per, cols, spans } = annexCols(months, tl.per);
  const years = [];
  months.forEach((mo, j) => { const l = years[years.length - 1]; if (l && l.y === mo.y) l.n += spans[j]; else years.push({ y: mo.y, n: spans[j] }); });
  // 1.0.24 สัปดาห์จริง (จันทร์–อาทิตย์ เดือนละ 4–5 ช่อง) + แถวหัวบอกวันที่เริ่มของแต่ละสัปดาห์
  const wkRow = per === 7;
  const rs = wkRow ? 3 : 2;
  const outCol = cols.map((c) => c.end < p.startDate || c.start > p.endDate);
  const cells = (ps, pe, attrs, cls = '') => cols.map((col, ci) => {
    const bars = num(ps) > 0 && num(pe) >= num(ps) ? [{ from: iso(ps), to: iso(pe) }] : [];
    return `<td class="axc${col.mi % 2 ? ' odd' : ''}${col.last ? ' mend' : ''}${outCol[ci] ? ' out' : ''}${cls}" ${attrs} data-c="${ci}">${cellFill(bars, col).map((x) => `<i style="left:${x.l.toFixed(2)}%;width:${x.w.toFixed(2)}%"></i>`).join('')}</td>`;
  }).join('');
  const has = (v) => v !== '' && v != null && Number.isFinite(Number(v));
  const durOf = (it) => (has(it.ps) && has(it.pe) && num(it.pe) >= num(it.ps) ? num(it.pe) - num(it.ps) + 1 : num(it._dur) || '');
  const gSpan = (g) => {
    const list = st.draft.filter((x) => (x.group || 'ไม่ระบุหมวด') === g && hasPlan(x));
    return list.length ? { ps: Math.min(...list.map((x) => num(x.ps))), pe: Math.max(...list.map((x) => num(x.pe))) } : { ps: '', pe: '' };
  };
  const planned = st.draft.filter(hasPlan).length;
  el.innerHTML = `
  <div class="toolbar sticky-bar">
    <div class="tb-info">กำหนดแผนงาน <span class="sep"></span> สัญญา ${fmt.date(p.startDate)} – ${fmt.date(p.endDate)} (วันที่ 1–${N}) <span class="sep"></span> วางแผนแล้ว <b id="pe-count">${planned}</b>/${st.draft.length} รายการ</div>
    <div class="tb-actions">
      <label class="field field-inline"><span>ช่องย่อย</span><select data-act="per">${[[0, 'อัตโนมัติ'], [1, 'เดือนละ 1 ช่อง'], [2, 'ครึ่งเดือน'], [4, 'รายสัปดาห์'], [7, 'สัปดาห์จริง (เดือนละ 4–5 ช่อง)']].map(([v, l]) => `<option value="${v}"${+tl.per === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn" data-act="cancel">ยกเลิก</button>
      <button class="btn btn-primary" data-act="save">${icon('check')}บันทึกแผนงาน</button>
    </div>
  </div>
  <p class="hint ax-how">${icon('calendar')}<span>ใส่<b>วันเริ่ม</b> แล้วใส่<b>จำนวนวัน</b>หรือ<b>วันเสร็จ</b> อย่างใดอย่างหนึ่ง ระบบคิดอีกช่องให้ (นับวันเริ่มเป็นวันที่ 1 ของงาน) · หรือ<b>ลากบนช่องเดือน</b>เพื่อวาดช่วงงาน · กรอกที่แถวหมวดแล้วกด "ใช้กับทุกรายการในหมวด" เพื่อกรอกทีเดียวทั้งหมวด</span></p>
  <section class="panel panel-flush ax">
    <div class="ax-gwrap table-wrap"><table class="ax-grid pe-grid plan-edit">
      <thead><tr><th rowspan="${rs}" class="ax-no">ลำดับ</th><th rowspan="${rs}">รายการ</th><th rowspan="${rs}">วันเริ่ม</th><th rowspan="${rs}" class="r">จำนวนวัน</th><th rowspan="${rs}">วันเสร็จ</th><th rowspan="${rs}">วันที่ของสัญญา</th>
        ${years.map((x) => `<th colspan="${x.n}" class="ax-y">${x.y + 543}</th>`).join('')}<th rowspan="${rs}"></th></tr>
        <tr>${months.map((mo, j) => `<th colspan="${spans[j]}" class="ax-m">${SHORT_M[mo.m - 1]}</th>`).join('')}</tr>
        ${wkRow ? `<tr class="ax-wk">${cols.map((col) => `<th class="${col.last ? 'mend' : ''}" title="${esc(`${SHORT_M[months[col.mi].m - 1]} สัปดาห์ที่ ${col.wk}: ${fmt.date(col.start)} – ${fmt.date(col.end)}`)}">${+col.start.slice(8, 10)}</th>`).join('')}</tr>` : ''}</thead>
      ${groups.map((g, gi) => { const gs = gSpan(g); return `<tbody>
        <tr class="grp">
          <td colspan="2" class="pe-desc"><b>${esc(g)}</b></td>
          <td><input type="date" data-gs="${gi}" aria-label="วันเริ่มของหมวด ${esc(g)}"></td>
          <td><input type="number" min="1" step="1" class="r pe-dur" data-gd="${gi}" placeholder="วัน" aria-label="จำนวนวันของหมวด ${esc(g)}"></td>
          <td><input type="date" data-ge="${gi}" aria-label="วันเสร็จของหมวด ${esc(g)}"></td>
          <td><button type="button" class="btn btn-sm" data-apply="${gi}">ใช้กับทุกรายการในหมวด</button></td>
          ${cells(gs.ps, gs.pe, `data-g="${gi}"`, ' is-grp')}<td></td></tr>
        ${st.draft.map((it, i) => ((it.group || 'ไม่ระบุหมวด') === g ? `<tr data-row="${i}">
          <td class="c ax-no">${esc(it.no)}</td>
          <td class="ax-desc pe-desc" title="${esc(it.desc)}">${esc(it.desc)}</td>
          <td><input type="date" data-i="${i}" data-f="from" value="${esc(iso(it.ps))}" aria-label="วันเริ่ม ${esc(it.desc)}"></td>
          <td><input type="number" min="1" step="1" class="r pe-dur" data-i="${i}" data-f="dur" value="${durOf(it)}" placeholder="–" aria-label="จำนวนวัน ${esc(it.desc)}"></td>
          <td><input type="date" data-i="${i}" data-f="to" value="${esc(iso(it.pe))}" aria-label="วันเสร็จ ${esc(it.desc)}"></td>
          <td class="nowrap small" data-span="${i}"></td>
          ${cells(it.ps, it.pe, `data-r="${i}"`)}
          <td class="row-tools"><button type="button" class="icon-btn" data-clear="${i}" aria-label="ล้างแผนของ ${esc(it.desc)}" title="ล้างแผนของรายการนี้">${icon('x')}</button></td>
        </tr>` : '')).join('')}
      </tbody>`; }).join('')}
    </table></div>
  </section>`;

  const row = (i) => el.querySelector(`tr[data-row="${i}"]`);
  // อัปเดตแถวเดียวโดยไม่สร้างช่องกรอกใหม่ (โฟกัสไม่หลุด)
  const refresh = (i, skip = null) => {
    const it = st.draft[i];
    const tr = row(i);
    if (!tr) return;
    const s = num(it.ps), e = num(it.pe);
    // ช่องที่ผู้ใช้กำลังพิมพ์ (skip) ไม่เขียนทับ
    const set = (f, v) => { const x = tr.querySelector(`[data-f="${f}"]`); if (x && x !== skip && String(x.value) !== String(v)) x.value = v; };
    set('from', iso(s)); set('to', iso(e)); set('dur', durOf(it));
    const span = tr.querySelector(`[data-span="${i}"]`);
    const bad = s > 0 && e > 0 && e < s;
    const before = (it.ps !== '' && it.ps != null && s < 1) || (it.pe !== '' && it.pe != null && e < 1);
    span.textContent = before ? 'ก่อนวันเริ่มสัญญา' : bad ? 'วันเสร็จอยู่ก่อนวันเริ่ม' : s > 0 && e > 0 ? `วันที่ ${s}–${e}${e > N ? ' (เกินสัญญา)' : ''}` : s > 0 || e > 0 ? 'ใส่จำนวนวันหรือวันเสร็จ' : '';
    span.className = `nowrap small${before || bad || e > N ? ' is-bad' : s > 0 !== e > 0 ? ' is-warn' : ' muted'}`;
    const ok = s > 0 && e >= s;
    tr.querySelectorAll('td.axc').forEach((td) => {
      const col = cols[+td.dataset.c];
      td.innerHTML = ok ? cellFill([{ from: iso(s), to: iso(e) }], col).map((x) => `<i style="left:${x.l.toFixed(2)}%;width:${x.w.toFixed(2)}%"></i>`).join('') : '';
    });
    // แถวหมวด
    const g = it.group || 'ไม่ระบุหมวด';
    const gi = groups.indexOf(g);
    const gs = gSpan(g);
    el.querySelectorAll(`td.axc[data-g="${gi}"]`).forEach((td) => {
      const col = cols[+td.dataset.c];
      td.innerHTML = gs.ps ? cellFill([{ from: iso(gs.ps), to: iso(gs.pe) }], col).map((x) => `<i style="left:${x.l.toFixed(2)}%;width:${x.w.toFixed(2)}%"></i>`).join('') : '';
    });
    const cnt = el.querySelector('#pe-count');
    if (cnt) cnt.textContent = st.draft.filter(hasPlan).length;
  };
  st.draft.forEach((_, i) => refresh(i));

  /** ตั้งช่วงของรายการจาก วันเริ่ม/จำนวนวัน/วันเสร็จ ที่เพิ่งแก้ */
  const apply = (it, f, v) => {
    const s = num(it.ps) || 0, e = num(it.pe) || 0;
    const dur = has(it.ps) && has(it.pe) && e >= s ? e - s + 1 : num(it._dur) || 0;
    if (f === 'from') {
      if (!v) { it.ps = ''; return; }
      const ns = dayOf(p, v);
      it.ps = ns;
      if (dur > 0) it.pe = ns + dur - 1;
    } else if (f === 'to') {
      if (!v) { it.pe = ''; return; }
      const ne = dayOf(p, v);
      it.pe = ne;
      if (!has(it.ps) && dur > 0) it.ps = ne - dur + 1;
    } else if (f === 'dur') {
      const n = Math.round(num(v));
      it._dur = n > 0 ? n : '';
      if (!(n > 0)) return;
      if (has(it.ps)) it.pe = s + n - 1; else if (has(it.pe)) it.ps = e - n + 1;
    }
    if (has(it.ps) && has(it.pe) && num(it.pe) >= num(it.ps)) it._dur = '';
  };
  const tbl = el.querySelector('table.plan-edit');
  // ช่องจำนวนวันคิดทันทีที่พิมพ์ · ช่องวันที่คิดเมื่อได้วันที่ครบ (input/change ซ้ำกันได้ ผลเท่าเดิม)
  const onField = (e) => {
    const t = e.target;
    if (t.dataset.i == null || !t.dataset.f) return;
    if (t.type === 'date' && t.value && !ISO_RE.test(t.value)) return; // ระหว่างพิมพ์ปี
    guard.dirty = true;
    apply(st.draft[+t.dataset.i], t.dataset.f, t.value);
    refresh(+t.dataset.i, t);
  };
  tbl.addEventListener('input', onField);
  tbl.addEventListener('change', onField);
  // ช่องหมวด: ใส่ 2 ใน 3 ช่อง แล้วคิดช่องที่เหลือให้
  tbl.addEventListener('input', (e) => {
    const t = e.target;
    const gi = t.dataset.gs ?? t.dataset.gd ?? t.dataset.ge;
    if (gi == null) return;
    const gsI = el.querySelector(`[data-gs="${gi}"]`), gdI = el.querySelector(`[data-gd="${gi}"]`), geI = el.querySelector(`[data-ge="${gi}"]`);
    const s = ISO_RE.test(gsI.value) ? dayOf(p, gsI.value) : 0, d = Math.round(num(gdI.value)), en = ISO_RE.test(geI.value) ? dayOf(p, geI.value) : 0;
    if (t === gdI && s && d > 0) geI.value = dayToIso(p, s + d - 1);
    else if (t === gsI && s && d > 0) geI.value = dayToIso(p, s + d - 1);
    else if (t === geI && s && en >= s) gdI.value = en - s + 1;
    else if (t === geI && !s && en && d > 0) gsI.value = dayToIso(p, en - d + 1);
  });
  el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
    const gi = b.dataset.apply;
    const sv = el.querySelector(`[data-gs="${gi}"]`).value, ev = el.querySelector(`[data-ge="${gi}"]`).value;
    const s = ISO_RE.test(sv) ? dayOf(p, sv) : 0, e = ISO_RE.test(ev) ? dayOf(p, ev) : 0;
    if (!s || !e) { toast('ใส่วันเริ่ม และจำนวนวันหรือวันเสร็จของหมวดก่อน', 'bad'); return; }
    if (e < s) { toast('วันเสร็จของหมวดอยู่ก่อนวันเริ่ม', 'bad'); return; }
    if (s < 1) { toast('วันเริ่มของหมวดอยู่ก่อนวันเริ่มสัญญา', 'bad'); return; }
    st.draft.forEach((it, i) => { if ((it.group || 'ไม่ระบุหมวด') === groups[+gi]) { it.ps = s; it.pe = e; it._dur = ''; refresh(i); } });
    guard.dirty = true;
  }));
  tbl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-clear]');
    if (!b) return;
    const it = st.draft[+b.dataset.clear];
    it.ps = ''; it.pe = ''; it._dur = '';
    row(+b.dataset.clear).querySelectorAll('input').forEach((x) => { x.value = ''; });
    guard.dirty = true;
    refresh(+b.dataset.clear);
  });
  // ลากบนช่องเดือนเพื่อวาดช่วงงานของรายการ
  let paint = null;
  const mark = () => {
    el.querySelectorAll('td.axc.sel').forEach((x) => x.classList.remove('sel'));
    const lo = Math.min(paint.c0, paint.c1), hi = Math.max(paint.c0, paint.c1);
    row(paint.r).querySelectorAll('td.axc').forEach((x) => { const c = +x.dataset.c; if (c >= lo && c <= hi) x.classList.add('sel'); });
  };
  tbl.addEventListener('pointerdown', (e) => {
    const td = e.target.closest('td.axc[data-r]');
    if (!td || e.button > 0) return;
    e.preventDefault();
    paint = { r: +td.dataset.r, c0: +td.dataset.c, c1: +td.dataset.c };
    tbl.classList.add('is-painting');
    mark();
  });
  const onMove = (e) => {
    if (!paint) return;
    const td = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(`tr[data-row="${paint.r}"] td.axc`);
    if (td && +td.dataset.c !== paint.c1) { paint.c1 = +td.dataset.c; mark(); }
  };
  const onUp = () => {
    if (!paint) return;
    const { r, c0, c1 } = paint;
    paint = null;
    tbl.classList.remove('is-painting');
    el.querySelectorAll('td.axc.sel').forEach((x) => x.classList.remove('sel'));
    const lo = cols[Math.min(c0, c1)], hi = cols[Math.max(c0, c1)];
    const it = st.draft[r];
    if (!it || !lo || !hi) return;
    const from = lo.start < p.startDate ? p.startDate : lo.start;
    if (hi.end < from) return;
    it.ps = dayOf(p, from); it.pe = dayOf(p, hi.end); it._dur = '';
    guard.dirty = true;
    refresh(r);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  const off = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); st.off = null; };
  st.off = off;

  el.querySelector('[data-act="per"]').addEventListener('change', (e) => { st.per = +e.target.value; off(); renderEdit(el, ctx); });
  el.querySelector('[data-act="cancel"]').addEventListener('click', async () => {
    if (guard.dirty && !(await confirmBox({ title: 'ยกเลิกการแก้ไข', message: 'การแก้ไขแผนงานที่ยังไม่บันทึกจะหายไป', ok: 'ยกเลิกการแก้ไข', danger: true }))) return;
    off(); guard.dirty = false; st.editing = false; renderGantt(el, ctx);
  });
  el.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    // ช่องวันที่ที่ยังโฟกัสอยู่: ใช้ค่าล่าสุด
    const bad = st.draft.find((it) => num(it.ps) > 0 && num(it.pe) > 0 && num(it.pe) < num(it.ps));
    if (bad) { toast(`"${bad.desc}" วันเสร็จอยู่ก่อนวันเริ่ม`, 'bad'); return; }
    const early = st.draft.find((it) => (it.ps !== '' && it.ps != null && num(it.ps) < 1) || (it.pe !== '' && it.pe != null && num(it.pe) < 1));
    if (early) { toast(`"${early.desc}" อยู่ก่อนวันเริ่มสัญญา (${fmt.date(p.startDate)})`, 'bad'); return; }
    const half = st.draft.find((it) => (num(it.ps) > 0) !== (num(it.pe) > 0));
    if (half) { toast(`"${half.desc}" ต้องมีทั้งวันเริ่มและวันเสร็จ (หรือจำนวนวัน) หรือเว้นว่างทั้งคู่`, 'bad'); return; }
    const outside = st.draft.filter((it) => num(it.pe) > N);
    if (outside.length && !(await confirmBox({ title: 'แผนงานเกินระยะเวลาสัญญา', message: `มี ${outside.length} รายการที่วางแผนเสร็จหลังวันสิ้นสุดสัญญา (${fmt.date(p.endDate)}) ต้องการบันทึกต่อหรือไม่`, ok: 'บันทึกต่อ' }))) return;
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      const items = st.draft.map(({ _dur, ...x }) => ({ ...x, ps: num(x.ps) > 0 ? num(x.ps) : '', pe: num(x.pe) > 0 ? num(x.pe) : '' }));
      await store.saveBoq(p.id, items, (n, t) => { btn.innerHTML = `<span class="spin"></span>กำลังบันทึก ${n}/${t}…`; });
      off();
      guard.dirty = false;
      st.editing = false;
      toast('บันทึกแผนงานแล้ว');
      ctx.rerender();
    } catch (ex) { toast(ex.message, 'bad', 6000); setBusy(btn, false); }
  });
}
