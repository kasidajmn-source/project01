// 1.0.19 ตัวช่วยกรอกแบบผนวกท้ายสัญญา ก่อนพิมพ์
//  F-04-03-07 ตารางแผนงานก่อสร้าง · F-04-03-08 ตารางแผนงานความปลอดภัย · F-04-03-09 ใบส่งงวดงาน
//  เลือกโครงการ → ข้อมูลมาเอง · ลากบาร์บนตารางเดือน (ยาวตามวันจริง) · เพิ่ม/ลดแถว เดือน ผู้ลงนาม · ร้อยละ/ราคาคิดให้ · บันทึกกลับเข้าโครงการได้
// ร่างเก็บในเบราว์เซอร์เครื่องนี้ (แยกตามแบบฟอร์มและโครงการ)
import { store } from './store.js';
import { esc, icon, fmt, toast, confirmBox, promptBox, setBusy, openModal } from './ui.js';
import { FORMS, openForm, annexDefaults, annexCalc, annexMonths, annexCols, cleanBars, cellFill, payCalc, planRowsFrom, planRowCounts, ymAdd } from './forms.js';
import { DEFAULTS } from './vocab.js';
import { num, dayOf, hasPlan, diffDays } from './calc.js';

const R = globalThis.PTRules;
const KEY = 'pt.annex.v1';
const MAX_ROWS = 80;
const MAX_BOX = 6;
const SHORT_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const clone = (o) => JSON.parse(JSON.stringify(o));
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pctTxt = (v) => (v || v === 0 ? (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }) : '');

// ---------- ร่างในเครื่อง ----------
function drafts() { try { const d = JSON.parse(localStorage.getItem(KEY) || '{}'); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; } }
function loadDraft(kind, pid) { const d = drafts()[`${kind}:${pid || '-'}`]; return d && d.kind === kind && d.v === 1 ? d : null; }
function saveDraft(a) {
  try {
    const all = drafts();
    all[`${a.kind}:${a.h.pid || '-'}`] = { ...a, at: Date.now() };
    const keys = Object.keys(all).sort((x, y) => (all[y].at || 0) - (all[x].at || 0));
    keys.slice(30).forEach((k) => delete all[k]);
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* พื้นที่เต็ม: ใช้ต่อได้แต่ไม่จำร่าง */ }
}
function dropDraft(kind, pid) { try { const all = drafts(); delete all[`${kind}:${pid || '-'}`]; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* ignore */ } }

/** ลบช่วง [a, b] ออกจากบาร์ */
function subtract(bars, a, b) {
  const out = [];
  for (const x of cleanBars(bars)) {
    if (x.to < a || x.from > b) { out.push(x); continue; }
    if (x.from < a) out.push({ from: x.from, to: R.addDaysIso(a, -1) });
    if (x.to > b) out.push({ from: R.addDaysIso(b, 1), to: x.to });
  }
  return cleanBars(out);
}

/** เปิดตัวช่วยกรอก — kind: plan | safety | pay · ctx: { p, inst } */
export function openAnnex(kind, ctx = {}) {
  const f = FORMS[kind];
  let p = ctx.p || null;
  let a = loadDraft(kind, p?.id) || annexDefaults(kind, p, ctx);
  if (kind === 'pay' && ctx.inst) a.cur = +ctx.inst;
  let paint = null;
  let saveT = 0;
  const m = openModal({
    title: `${f.title} (${f.code}) — ตัวช่วยกรอก`,
    size: 'xl',
    dismissable: false,
    onClose: () => stop(),
    body: '<div class="ax" id="ax"></div>',
    footer: `<span class="ax-foot-l muted small" id="ax-note"></span>
      <button type="button" class="btn btn-ghost" data-ax-act="reset">${icon('refresh')}เริ่มใหม่จากข้อมูลโครงการ</button>
      <button type="button" class="btn" data-ax-act="apply" hidden>${icon('upload')}<span></span></button>
      <button type="button" class="btn" data-close>ปิด</button>
      <button type="button" class="btn btn-primary" data-ax-act="print">${icon('print')}พิมพ์ / บันทึก PDF</button>`,
  });
  m.el.classList.add('modal-annex');
  const root = m.el.querySelector('#ax');
  const foot = m.el.querySelector('.modal-foot');

  const touch = () => { clearTimeout(saveT); saveT = setTimeout(() => saveDraft(a), 250); };
  // วาดใหม่โดยคงช่องที่โฟกัสอยู่ (ช่องกรอกตาม data-kf · ปุ่มตาม data-*)
  const keyOf = (el) => {
    if (!el || !root.contains(el)) return null;
    const kf = el.getAttribute('data-kf');
    if (kf) return `[data-kf="${CSS.escape(kf)}"]`;
    if (el.tagName !== 'BUTTON') return null;
    const ds = Object.entries(el.dataset).map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v)}"]`).join('');
    return ds ? `button${ds}` : null;
  };
  const redraw = () => {
    clearTimeout(laterT); pending = false;
    const sel = keyOf(document.activeElement);
    const sx = root.querySelector('.ax-gwrap')?.scrollLeft || 0;
    draw();
    const g = root.querySelector('.ax-gwrap');
    if (g) g.scrollLeft = sx;
    if (sel) root.querySelector(sel)?.focus({ preventScroll: true });
  };
  // หลังแก้ช่องกรอก: รอให้โฟกัส/คลิกถัดไปเสร็จก่อนวาดใหม่ (ไม่ให้คลิกหายเพราะปุ่มถูกวาดใหม่ระหว่างกด)
  let laterT = 0, pending = false, pressing = false;
  const later = () => { if (pressing) { pending = true; return; } clearTimeout(laterT); laterT = setTimeout(redraw, 0); };
  const onDown = () => { pressing = true; };
  const onRelease = () => { setTimeout(() => { pressing = false; if (pending) redraw(); }, 0); };
  m.el.addEventListener('pointerdown', onDown, true);

  function draw() {
    root.innerHTML = `${topBar()}${headFields()}${kind === 'pay' ? payTable() : gridTable()}${signers()}`;
    // ปุ่มบันทึกกลับเข้าโครงการ
    const ap = foot.querySelector('[data-ax-act="apply"]');
    const can = canApply();
    ap.hidden = !can.show;
    ap.disabled = !can.ok;
    ap.title = can.why || '';
    ap.querySelector('span').textContent = kind === 'pay' ? 'บันทึกงวดงานเข้าโครงการ' : 'บันทึกแผนนี้เข้าโครงการ';
    foot.querySelector('#ax-note').textContent = p ? `ร่างจำไว้ในเครื่องนี้ · ${p.code || ''} ${p.name || ''}` : 'ร่างจำไว้ในเครื่องนี้ · ไม่ได้ผูกโครงการ';
  }

  function canApply() {
    if (kind === 'safety' || !p) return { show: false };
    if (kind === 'pay') return store.can(p, 'editProject') ? { show: true, ok: a.inst.length > 0 } : { show: true, ok: false, why: 'ต้องมีสิทธิ์แก้ไขข้อมูลโครงการ' };
    if (!store.can(p, 'editBoq')) return { show: true, ok: false, why: 'ต้องมีสิทธิ์แก้ไข BOQ/แผนงาน' };
    return { show: true, ok: a.rows.some((r) => r.src && cleanBars(r.bars).length) && !!p.startDate, why: p.startDate ? '' : 'โครงการยังไม่มีวันเริ่มสัญญา' };
  }

  // 1.0.31 ดึงแถวจาก BOQ: เลือกได้ชัด ๆ ว่าเอาเฉพาะหมวดงาน ทุกรายการงาน หรือหมวด + รายการ (บอกจำนวนแถว)
  const LEVELS = [['group', 'เฉพาะหมวดงาน'], ['item', 'ทุกรายการงาน'], ['both', 'หมวดงาน + รายการในหมวด']];
  function levelPick() {
    const n = planRowCounts(p);
    const cur = LEVELS.some(([v]) => v === a.level) ? a.level : 'group';
    return `<fieldset class="field ax-level"><legend>แถวที่ดึงจาก BOQ</legend><div class="ax-lv">${LEVELS.map(([v, l]) => `<label class="ax-lvo${v === cur ? ' is-on' : ''}"><input type="radio" name="ax-level" data-ax="level" data-kf="level|${v}" value="${v}"${v === cur ? ' checked' : ''}><span>${l}</span><small>${n[v]} แถว</small></label>`).join('')}</div></fieldset>`;
  }

  // ---------- ส่วนบน: เลือกโครงการ ----------
  function topBar() {
    const projects = store.data.projects.slice().sort((x, y) => String(x.code || x.name).localeCompare(String(y.code || y.name), 'th'));
    return `<div class="ax-top">
      <label class="field ax-proj"><span>งาน (โครงการ) — เลือกแล้วข้อมูลอื่นมาเอง</span>
        <select data-ax="pid" data-kf="pid"><option value="">— ไม่ผูกโครงการ (กรอกเอง) —</option>${projects.map((x) => `<option value="${esc(x.id)}"${x.id === a.h.pid ? ' selected' : ''}>${esc(`${x.code ? `${x.code} · ` : ''}${x.name}`)}</option>`).join('')}</select></label>
      ${kind === 'plan' && p ? levelPick() : ''}
    </div>`;
  }

  // ---------- หัวกระดาษ ----------
  function headFields() {
    const h = a.h;
    const inp = (k, label, type = 'text', extra = '') => `<label class="field"><span>${label}</span><input type="${type}" data-axh="${k}" data-kf="h.${k}" value="${esc(k === 'contractValue' && h[k] !== '' && h[k] != null ? fmt.money(h[k]) : h[k] ?? '')}" ${extra}></label>`;
    return `<details class="ax-head"${a._headOpen ?? window.innerWidth > 700 ? ' open' : ''}><summary>ข้อมูลหัวกระดาษ <small class="muted">${esc([h.contractNo, h.contractor].filter(Boolean).join(' · ') || 'กรอกเองได้ทุกช่อง')}</small></summary>
      <div class="form-grid ax-hgrid">
        ${inp('to', kind === 'pay' ? 'เรียน' : 'เรียน')}${inp('date', 'วันที่', 'date')}${inp('name', 'งาน')}${inp('location', 'สถานที่')}
        ${inp('contractNo', 'สัญญาเลขที่')}${inp('contractValue', 'ราคางาน (บาท)', 'text', 'inputmode="decimal"')}${inp('startDate', 'เริ่มสัญญา', 'date')}${inp('endDate', 'สิ้นสุดสัญญา', 'date')}
        ${inp('contractor', 'ผู้รับจ้าง (บริษัท/ห้าง/ร้าน)')}
        ${kind === 'plan' ? inp('rep', 'มอบอำนาจให้ (ผู้แทนควบคุมงานประจำ)') : ''}
        ${kind === 'safety' ? inp('jp', 'เจ้าหน้าที่ความปลอดภัย (จป.)') : ''}
        ${kind === 'pay' ? `${inp('endDate2', 'สิ้นสุดสัญญาหลังแก้ไขสัญญา', 'date')}${inp('budget', 'รหัสงบประมาณ')}` : ''}
        ${inp('sheet', 'แผ่นที่', 'text', 'inputmode="numeric"')}${inp('sheets', 'รวม (แผ่น)', 'text', 'inputmode="numeric"')}
      </div></details>`;
  }

  // ---------- ตารางแผนงาน / ความปลอดภัย ----------
  function gridTable() {
    const c = annexCalc(a);
    const { months, cols, spans } = c;
    const isPlan = kind === 'plan';
    const years = [];
    months.forEach((mo, j) => { const l = years[years.length - 1]; if (l && l.y === mo.y) l.n += spans[j]; else years.push({ y: mo.y, n: spans[j] }); });
    // 1.0.24 แถวหัวสัปดาห์: วันที่เริ่มของแต่ละช่อง (สัปดาห์จริง จันทร์–อาทิตย์)
    const wkRow = c.per === 7 && cols.length > 0;
    const rs = wkRow ? 3 : 2;
    const lead = isPlan ? 4 : 2;
    const rows = a.rows.map((r, i) => {
      const bars = cleanBars(r.bars);
      const from = bars[0]?.from || '', to = bars[bars.length - 1]?.to || '';
      const hasVal = !r.head && num(r.value) > 0;
      return `<tr data-r="${i}"${r.head ? ' class="ax-hrow"' : ''}>
        <td class="c ax-no">${i + 1}</td>
        <td class="ax-desc"><input data-axr="desc" data-i="${i}" data-kf="d|${i}" value="${esc(r.desc)}" placeholder="${isPlan ? 'รายการงาน' : 'กิจกรรมความปลอดภัย'}" ${isPlan ? '' : 'list="ax-safety"'} aria-label="รายละเอียดแถวที่ ${i + 1}"></td>
        ${isPlan && r.head ? '<td colspan="2" class="c muted small ax-hnote">หัวข้อหมวด (ไม่คิดร้อยละ)</td>' : isPlan ? `<td class="r ax-val"><input data-axr="value" data-i="${i}" data-kf="v|${i}" value="${esc(hasVal ? fmt.money(r.value) : '')}" inputmode="decimal" class="r" placeholder="–" aria-label="มูลค่าแถวที่ ${i + 1}"></td>
        <td class="r ax-pct">${hasVal ? `<b class="num">${pctTxt(r2(c.pcts[i]))}</b>` : `<input data-axr="pct" data-i="${i}" data-kf="p|${i}" value="${esc(r.pct ?? '')}" inputmode="decimal" class="r" placeholder="%" aria-label="ร้อยละแถวที่ ${i + 1}">`}</td>` : ''}
        ${cols.map((col, ci) => `<td class="axc${col.mi % 2 ? ' odd' : ''}${col.last ? ' mend' : ''}" data-r="${i}" data-c="${ci}">${cellFill(bars, col).map((x) => `<i style="left:${x.l.toFixed(2)}%;width:${x.w.toFixed(2)}%"></i>`).join('')}</td>`).join('')}
        <td><input type="date" data-axr="from" data-i="${i}" data-kf="f|${i}" value="${esc(from)}" aria-label="เริ่มแถวที่ ${i + 1}"></td>
        <td><input type="date" data-axr="to" data-i="${i}" data-kf="t|${i}" value="${esc(to)}" aria-label="สิ้นสุดแถวที่ ${i + 1}"></td>
        <td class="row-tools"><button type="button" class="icon-btn" data-axmv="${i}" data-dir="-1" aria-label="เลื่อนขึ้น">${icon('arrowUp')}</button><button type="button" class="icon-btn" data-axmv="${i}" data-dir="1" aria-label="เลื่อนลง">${icon('arrowDown')}</button><button type="button" class="icon-btn danger" data-axdel="${i}" aria-label="ลบแถว">${icon('trash')}</button></td>
      </tr>`;
    }).join('');
    // 1.0.24 % รายช่องและสะสม ซอยตามช่องของบาร์ (ตัวเลขแนวตั้งเมื่อช่องแคบ)
    const vert = cols.length > 20;
    const colsRow = (vals, cls = '', f = null) => cols.map((col, k) => `<td class="ax-cv${vert || (f && cols.length > 8) ? ' is-v' : ''}${col.last ? ' mend' : ''} ${cls}" title="${esc(`${fmt.date(col.start)} – ${fmt.date(col.end)}: ${f ? `${f(vals[k]) || 0} บาท` : `${vals[k] ? pctTxt(vals[k]) : 0}%`}`)}"><span>${f ? f(vals[k]) : vals[k] ? pctTxt(vals[k]) : ''}</span></td>`).join('');
    const unit = c.per === 7 || c.per === 4 ? 'แต่ละสัปดาห์' : c.per === 2 ? 'แต่ละครึ่งเดือน' : 'แต่ละเดือน';
    const foot = isPlan ? `<tfoot>
        <tr class="ax-cvrow"><td colspan="${lead}" class="r">ราคางาน${unit} (บาท)</td>${colsRow(c.colAmt, 'ax-amt', (v) => (v ? fmt.money(v) : ''))}<td colspan="3"></td></tr>
        <tr class="ax-cvrow"><td colspan="${lead}" class="r">% ผลงานที่คาดหมาย ${unit}</td>${colsRow(c.col)}<td colspan="3"></td></tr>
        <tr class="ax-cvrow"><td colspan="${lead}" class="r">% สะสม</td>${colsRow(c.colCum, 'ax-cum')}<td colspan="3"></td></tr>
      </tfoot>` : '';
    const warn = [];
    if (isPlan && a.rows.length && Math.abs(c.total - 100) > 0.01) warn.push(`ร้อยละรวม ${pctTxt(c.total)}% (ควรเป็น 100%) — ใส่มูลค่าทุกแถว หรือแก้ร้อยละที่กรอกเอง`);
    if (isPlan && c.noBar) warn.push(`${c.noBar} แถวยังไม่มีบาร์ — ไม่ถูกนับใน % รายเดือน`);
    if (c.outside > 0.005) warn.push(`ผลงาน ${pctTxt(c.outside)}% อยู่นอกช่วงเดือนในตาราง — ขยายช่วงเดือน`);
    return `<section class="ax-sec">
      <div class="ax-ctl">
        <label class="field field-inline"><span>เดือนแรก</span><input type="month" data-ax="tl.from" data-kf="tl.from" value="${esc(a.tl.from)}"></label>
        <span class="ax-step"><button type="button" class="btn btn-sm" data-ax-act="m-" data-end="from" title="เพิ่มเดือนก่อนหน้า">+ เดือน</button><button type="button" class="btn btn-sm btn-ghost" data-ax-act="m+" data-end="from" title="ตัดเดือนแรกออก"${months.length < 2 ? ' disabled' : ''}>− เดือน</button></span>
        <label class="field field-inline"><span>เดือนสุดท้าย</span><input type="month" data-ax="tl.to" data-kf="tl.to" value="${esc(a.tl.to)}"></label>
        <span class="ax-step"><button type="button" class="btn btn-sm btn-ghost" data-ax-act="m-" data-end="to" title="ตัดเดือนสุดท้ายออก"${months.length < 2 ? ' disabled' : ''}>− เดือน</button><button type="button" class="btn btn-sm" data-ax-act="m+" data-end="to" title="เพิ่มเดือนถัดไป"${months.length >= 48 ? ' disabled' : ''}>+ เดือน</button></span>
        <label class="field field-inline"><span>ช่องย่อย</span><select data-ax="tl.per" data-kf="tl.per">${[[0, 'อัตโนมัติ'], [1, 'เดือนละ 1 ช่อง'], [2, 'ครึ่งเดือน'], [4, 'รายสัปดาห์'], [7, 'สัปดาห์จริง (เดือนละ 4–5 ช่อง)']].map(([v, l]) => `<option value="${v}"${+a.tl.per === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <span class="muted small">${months.length} เดือน · ${cols.length} ช่อง${+a.tl.per ? '' : ` (อัตโนมัติ: ${c.per === 4 ? 'รายสัปดาห์' : c.per === 2 ? 'ครึ่งเดือน' : 'เดือนละ 1 ช่อง'})`}</span>
      </div>
      <p class="hint ax-how">${icon('edit')}<span><b>ลากบนช่องเดือน</b>เพื่อวาดบาร์ · เริ่มลากบนบาร์เดิมเพื่อลบช่วงนั้น · ใส่วันที่เริ่ม–สิ้นสุดเพื่อความแม่นยำ — บาร์ยาวตามจำนวนวันจริง${isPlan ? ` และ % รายช่อง/สะสมกระจายตามความยาวบาร์ · ร้อยละของงาน = มูลค่าแถว ÷ มูลค่ารวม` : ''}${c.per === 7 ? ' · ตัวเลขใต้ชื่อเดือน = วันที่เริ่มของสัปดาห์ (จันทร์–อาทิตย์)' : ''}</span></p>
      <div class="ax-gwrap table-wrap"><table class="ax-grid${isPlan ? ' is-plan' : ''}">
        <thead><tr><th rowspan="${rs}" class="ax-no">ที่</th><th rowspan="${rs}">รายละเอียด</th>${isPlan ? `<th rowspan="${rs}" class="r">มูลค่า (บาท)</th><th rowspan="${rs}" class="r">ร้อยละ<br>ของงาน</th>` : ''}
          ${years.map((x) => `<th colspan="${x.n}" class="ax-y">${x.y + 543}</th>`).join('') || '<th></th>'}<th rowspan="${rs}">เริ่ม</th><th rowspan="${rs}">สิ้นสุด</th><th rowspan="${rs}"></th></tr>
          <tr>${months.map((mo, j) => `<th colspan="${spans[j]}" class="ax-m">${SHORT_M[mo.m - 1]}</th>`).join('') || '<th></th>'}</tr>
          ${wkRow ? `<tr class="ax-wk">${cols.map((col) => `<th class="${col.last ? 'mend' : ''}" title="${esc(`${SHORT_M[cols.length && months[col.mi] ? months[col.mi].m - 1 : 0]} สัปดาห์ที่ ${col.wk}: ${fmt.date(col.start)} – ${fmt.date(col.end)}`)}">${+col.start.slice(8, 10)}</th>`).join('')}</tr>` : ''}</thead>
        <tbody>${rows || `<tr><td colspan="${lead + cols.length + 3}" class="muted c">ยังไม่มีแถว — กด "เพิ่มแถว"</td></tr>`}</tbody>
        ${foot}
      </table></div>
      ${isPlan ? `<p class="ax-total">ร้อยละรวม <b class="num ${Math.abs(c.total - 100) > 0.01 ? 'is-bad' : 'is-ok'}">${pctTxt(c.total)}%</b>${num(a.h.contractValue) ? ` · ราคางาน <b class="num">${fmt.money(a.h.contractValue)}</b> บาท` : ''}${c.cum.length ? ` · สะสมสิ้นสุดตาราง <b class="num">${pctTxt(c.cum[c.cum.length - 1])}%</b>` : ''}</p>` : ''}
      ${warn.length ? `<ul class="ax-warn">${warn.map((x) => `<li>${icon('alert')}${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="row-actions">
        <button type="button" class="btn btn-sm" data-ax-act="addrow"${a.rows.length >= MAX_ROWS ? ' disabled' : ''}>${icon('plus')}เพิ่มแถว</button>
        ${kind === 'safety' ? `<button type="button" class="btn btn-sm btn-ghost" data-ax-act="seed">${icon('plus')}เพิ่มรายการแนะนำ</button>` : ''}
        ${isPlan && p ? `<button type="button" class="btn btn-sm btn-ghost" data-ax-act="reboq">${icon('refresh')}ดึงแถวจาก BOQ อีกครั้ง</button>` : ''}
      </div>
      ${kind === 'safety' ? `<datalist id="ax-safety">${(DEFAULTS.safety || []).map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}
    </section>`;
  }

  // ---------- ใบส่งงวดงาน ----------
  function payTable() {
    const c = payCalc(a);
    const cv = num(a.h.contractValue);
    const rows = c.rows.map((r, i) => `<tr${r.no === c.k ? ' class="is-cur"' : ''}>
      <td class="c">${r.no}</td>
      <td><input data-axi="desc" data-i="${i}" data-kf="pd|${i}" value="${esc(a.inst[i].desc)}" placeholder="รายละเอียดงวด" aria-label="รายละเอียดงวดที่ ${r.no}"></td>
      <td><input data-axi="workPct" data-i="${i}" data-kf="pw|${i}" value="${esc(a.inst[i].workPct ?? '')}" inputmode="decimal" class="r" aria-label="ร้อยละของงานงวดที่ ${r.no}"></td>
      <td><input data-axi="payPct" data-i="${i}" data-kf="pp|${i}" value="${esc(a.inst[i].payPct === '' || a.inst[i].payPct == null ? '' : +(+a.inst[i].payPct).toFixed(4))}" inputmode="decimal" class="r" placeholder="${esc(a.inst[i].workPct ?? '')}" aria-label="ร้อยละการเบิกงวดที่ ${r.no}"></td>
      <td><input data-axi="amount" data-i="${i}" data-kf="pa|${i}" value="${esc(cv ? fmt.money(r.amount) : '')}" inputmode="decimal" class="r"${cv ? '' : ' disabled title="ใส่ราคางานก่อน"'} aria-label="ราคาต่องวดที่ ${r.no}"></td>
      <td class="r num">${cv ? fmt.money(r.cum) : '–'}</td>
      <td><input type="date" data-axi="due" data-i="${i}" data-kf="pu|${i}" value="${esc(a.inst[i].due || '')}" aria-label="วันที่ถึงเกณฑ์งวดที่ ${r.no}"></td>
      <td class="row-tools"><button type="button" class="icon-btn" data-axmv="${i}" data-dir="-1" aria-label="เลื่อนขึ้น">${icon('arrowUp')}</button><button type="button" class="icon-btn" data-axmv="${i}" data-dir="1" aria-label="เลื่อนลง">${icon('arrowDown')}</button><button type="button" class="icon-btn danger" data-axdel="${i}" aria-label="ลบงวด">${icon('trash')}</button></td></tr>`).join('');
    const bad = (v) => (Math.abs(v - 100) > 0.01 ? 'is-bad' : 'is-ok');
    return `<section class="ax-sec">
      <div class="table-wrap"><table class="pp ax-pay"><thead><tr><th>งวด</th><th>รายละเอียด</th><th class="r">ร้อยละของงาน</th><th class="r">ร้อยละการเบิก</th><th class="r">ราคาต่องวด (บาท)</th><th class="r">ราคางานสะสม (บาท)</th><th>วันที่ถึงเกณฑ์</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="muted c">ยังไม่มีงวดงาน — กด "เพิ่มงวด"</td></tr>'}</tbody>
        ${c.rows.length ? `<tfoot><tr><td colspan="2" class="r">รวม</td><td class="r num ${bad(c.sumWork)}">${pctTxt(c.sumWork)}</td><td class="r num ${bad(c.sumPay || c.sumWork)}">${pctTxt(c.sumPay || c.sumWork)}</td><td class="r num">${cv ? fmt.money(c.sumAmount) : '–'}</td><td colspan="3" class="muted small">${cv && Math.abs(c.sumAmount - cv) > 1 ? `<span class="is-bad">ต่างจากราคางาน ${fmt.money(r2(cv - c.sumAmount))} บาท</span>` : ''}</td></tr></tfoot>` : ''}</table></div>
      <div class="row-actions"><button type="button" class="btn btn-sm" data-ax-act="addinst"${a.inst.length >= 60 ? ' disabled' : ''}>${icon('plus')}เพิ่มงวด</button><button type="button" class="btn btn-sm btn-ghost" data-ax-act="split">${icon('calc')}แบ่งงวดเท่า ๆ กัน</button><span class="muted small">ใส่ร้อยละการเบิก หรือราคาต่องวด อย่างใดอย่างหนึ่ง ระบบคิดอีกช่องให้ · ร้อยละการเบิกว่าง = เท่าร้อยละของงาน</span></div>
      <div class="ax-paysum">
        <label class="field field-inline"><span>ส่งงานงวดที่</span><select data-ax="cur" data-kf="cur">${c.rows.map((r) => `<option value="${r.no}"${r.no === c.k ? ' selected' : ''}>${r.no}${r.no === c.rows.length ? ' (งวดสุดท้าย)' : ''}</option>`).join('') || '<option>–</option>'}</select></label>
        <label class="field field-inline"><span>หัก (%)</span><input data-ax="ret" data-kf="ret" value="${esc(a.ret)}" inputmode="decimal" class="r" style="width:70px"></label>
        <dl class="ax-dl">
          <div><dt>ผลงานครั้งนี้</dt><dd class="num">${c.cur ? `${pctTxt(c.cur.workPct)}%` : '–'}</dd></div>
          <div><dt>รวมทั้งสิ้น</dt><dd class="num">${c.amt == null ? '–' : fmt.money(c.amt)}</dd></div>
          <div><dt>หัก ${pctTxt(c.ret)}%</dt><dd class="num">${c.retAmt == null ? '–' : fmt.money(c.retAmt)}</dd></div>
          <div><dt>คงเหลือเบิก</dt><dd class="num"><b>${c.net == null ? '–' : fmt.money(c.net)}</b></dd></div>
          <div><dt>เบิกสะสม (รวมครั้งนี้)</dt><dd class="num">${c.cur ? fmt.money(c.cur.cum) : '–'}</dd></div>
        </dl>
      </div>
    </section>`;
  }

  // ---------- ผู้ลงนาม ----------
  function signers() {
    if (kind === 'pay') {
      const list = (key, title, max, extra = null) => `<div class="ax-slist"><h4>${title}</h4>${a[key].map((x, i) => `<div class="ax-srow">
        <input data-axs="${key}" data-i="${i}" data-f="name" data-kf="${key}|${i}" value="${esc(x.name)}" placeholder="ชื่อ-สกุล" aria-label="${esc(title)} คนที่ ${i + 1}">
        ${extra ? `<input data-axs="${key}" data-i="${i}" data-f="${extra.f}" data-kf="${key}${extra.f}|${i}" value="${esc(x[extra.f] || '')}" placeholder="${extra.ph}" class="ax-unit" aria-label="${extra.label} คนที่ ${i + 1}">` : ''}
        <button type="button" class="icon-btn danger" data-axsdel="${key}" data-i="${i}" aria-label="ลบผู้ลงนาม"${a[key].length <= 1 ? ' disabled' : ''}>${icon('trash')}</button></div>`).join('')}
        <button type="button" class="btn btn-sm btn-ghost" data-axsadd="${key}"${a[key].length >= max ? ' disabled' : ''}>${icon('plus')}เพิ่ม</button></div>`;
      return `<section class="ax-sec"><h3>ผู้ลงนาม (เพิ่ม/ลดได้)</h3><div class="ax-signs">
        ${list('sups', 'ผู้ควบคุมงาน', 4)}${list('checks', 'ผู้ตรวจสอบ (แผนก/กอง)', 4, { f: 'unit', ph: 'หน่วย เช่น แผนก', label: 'หน่วยงาน' })}${list('com', 'คณะกรรมการตรวจรับ', 7, { f: 'label', ph: 'ประธานกรรมการ/กรรมการ', label: 'ตำแหน่งในคณะกรรมการ' })}</div></section>`;
    }
    return `<section class="ax-sec"><h3>ผู้ลงนามฝ่าย กฟผ. (เพิ่ม/ลดได้)</h3>
      <div class="ax-boxes">${a.boxes.map((b, i) => `<div class="ax-box">
        <input data-axb="head" data-i="${i}" data-kf="bh|${i}" value="${esc(b.head)}" placeholder="หัวข้อ เช่น เห็นควรอนุมัติ" class="ax-bh" aria-label="หัวข้อกล่องที่ ${i + 1}">
        <input data-axb="name" data-i="${i}" data-kf="bn|${i}" value="${esc(b.name)}" placeholder="ชื่อ-สกุล" aria-label="ชื่อผู้ลงนามกล่องที่ ${i + 1}">
        <input data-axb="title" data-i="${i}" data-kf="bt|${i}" value="${esc(b.title)}" placeholder="ตำแหน่ง" aria-label="ตำแหน่งกล่องที่ ${i + 1}">
        <span class="ax-btools"><button type="button" class="icon-btn" data-axbmv="${i}" data-dir="-1" aria-label="เลื่อนขึ้น"${i === 0 ? ' disabled' : ''}>${icon('arrowUp')}</button><button type="button" class="icon-btn danger" data-axbdel="${i}" aria-label="ลบกล่อง"${a.boxes.length <= 1 ? ' disabled' : ''}>${icon('trash')}</button></span></div>`).join('')}</div>
      <button type="button" class="btn btn-sm btn-ghost" data-ax-act="addbox"${a.boxes.length >= MAX_BOX ? ' disabled' : ''}>${icon('plus')}เพิ่มผู้ลงนาม</button>
    </section>`;
  }

  // ---------- เหตุการณ์ ----------
  // ช่องวันที่/เดือน: ใช้ค่าเมื่อออกจากช่อง (ระหว่างพิมพ์ทีละส่วน ค่าครึ่ง ๆ กลาง ๆ ยังไม่ใช้)
  const deferred = (t) => t.matches?.('input[type="date"], input[type="month"]');
  root.addEventListener('change', (e) => { if (deferred(e.target)) { e.target.dataset.dirty = '1'; return; } onChange(e.target); });
  root.addEventListener('focusout', (e) => { const t = e.target; if (deferred(t) && t.dataset.dirty) { delete t.dataset.dirty; onChange(t); } });
  root.addEventListener('keydown', (e) => { const t = e.target; if (e.key === 'Enter' && deferred(t) && t.dataset.dirty) { e.preventDefault(); delete t.dataset.dirty; onChange(t); } });
  const badDate = (v) => v && !/^(19|2\d)\d{2}-\d{2}(-\d{2})?$/.test(v);
  async function onChange(t) {
    const i = +t.dataset.i;
    if (deferred(t) && badDate(t.value)) { toast('วันที่ไม่ถูกต้อง', 'warn'); later(); return; }
    if (t.dataset.ax === 'pid') {
      const np = store.project(t.value) || null;
      if (!(await confirmBox({ title: np ? `ใช้ข้อมูลของ ${np.code || np.name}` : 'ไม่ผูกโครงการ', message: 'ข้อมูลในตัวช่วยกรอกจะเปลี่ยนเป็นของโครงการที่เลือก (ร่างของโครงการเดิมยังจำไว้)', ok: 'เปลี่ยน' }))) { t.value = a.h.pid; return; }
      saveDraft(a);
      p = np;
      a = loadDraft(kind, p?.id) || annexDefaults(kind, p, ctx);
      redraw(); return;
    }
    if (t.dataset.ax === 'level') {
      const lab = (LEVELS.find(([v]) => v === t.value) || [])[1] || '';
      const keep = a.level;
      if (!(await confirmBox({ title: `ดึงแถวจาก BOQ: ${lab}`, message: `แถว ${planRowCounts(p)[t.value] ?? ''} แถวจะถูกดึงจาก BOQ ใหม่แทนแถวเดิม (บาร์จะเป็นตามแผนรายรายการของโครงการ — แถวที่เพิ่มหรือแก้เองจะหายไป)`, ok: 'ดึงใหม่' }))) { a.level = keep; redraw(); return; }
      a.level = t.value; a.rows = planRowsFrom(p, a.level); touch(); redraw(); return;
    }
    if (t.dataset.ax === 'tl.from' || t.dataset.ax === 'tl.to') {
      if (/^\d{4}-\d{2}$/.test(t.value)) {
        a.tl[t.dataset.ax.slice(3)] = t.value;
        if (a.tl.to < a.tl.from) [a.tl.from, a.tl.to] = [a.tl.to, a.tl.from];
        if (annexMonths(a.tl).length === 48 && ymAdd(a.tl.from, 47) < a.tl.to) { a.tl.to = ymAdd(a.tl.from, 47); toast('แสดงได้สูงสุด 48 เดือน', 'warn'); }
      }
      touch(); later(); return;
    }
    if (t.dataset.ax === 'tl.per') { a.tl.per = +t.value; touch(); later(); return; }
    if (t.dataset.ax === 'cur') { a.cur = +t.value; touch(); later(); return; }
    if (t.dataset.ax === 'ret') { const v = num(t.value); a.ret = v >= 0 && v <= 100 ? v : 10; touch(); later(); return; }
    if (t.dataset.axh) {
      const k = t.dataset.axh;
      a.h[k] = k === 'contractValue' ? (t.value.trim() === '' ? '' : r2(num(t.value))) : t.value;
      if ((k === 'startDate' || k === 'endDate') && t.value && kind !== 'pay') {
        // ขยายช่วงเดือนให้ครอบคลุมสัญญา
        const ym = t.value.slice(0, 7);
        if (k === 'startDate' && ym < a.tl.from) a.tl.from = ym;
        if (k === 'endDate' && ym > a.tl.to) a.tl.to = ym;
      }
      touch(); later(); return;
    }
    if (t.dataset.axr) {
      const r = a.rows[i]; if (!r) return;
      const f = t.dataset.axr;
      if (f === 'value') r.value = t.value.trim() === '' ? '' : r2(num(t.value));
      else if (f === 'pct') r.pct = t.value.trim() === '' ? '' : Math.min(100, Math.max(0, r2(num(t.value))));
      else if (f === 'from' || f === 'to') {
        const bars = cleanBars(r.bars);
        let from = f === 'from' ? t.value : bars[0]?.from || t.value;
        let to = f === 'to' ? t.value : bars[bars.length - 1]?.to || t.value;
        if (!from && !to) r.bars = [];
        else { if (!from) from = to; if (!to) to = from; r.bars = cleanBars([{ from, to }]); }
      } else { r[f] = t.value; touch(); return; }
      touch(); later(); return;
    }
    if (t.dataset.axi) {
      const x = a.inst[i]; if (!x) return;
      const f = t.dataset.axi;
      const cv = num(a.h.contractValue);
      // ราคาต่องวดที่พิมพ์ → ร้อยละการเบิก (ละเอียดพอให้ได้ราคาเท่าที่พิมพ์ทุกสตางค์)
      if (f === 'amount') x.payPct = t.value.trim() === '' || !cv ? '' : Math.min(100, Math.max(0, Math.round((num(t.value) / cv) * 1e10) / 1e8));
      else if (f === 'workPct' || f === 'payPct') x[f] = t.value.trim() === '' ? '' : Math.min(100, Math.max(0, Math.round(num(t.value) * 1e8) / 1e8));
      else if (f === 'desc') { x.desc = t.value; touch(); return; } else x[f] = t.value;
      touch(); later(); return;
    }
    if (t.dataset.axs) { const x = a[t.dataset.axs]?.[i]; if (x) { x[t.dataset.f] = t.value; touch(); } return; }
    if (t.dataset.axb) { const b = a.boxes[i]; if (b) { b[t.dataset.axb] = t.value; touch(); } }
  }
  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.axr === 'desc' && a.rows[+t.dataset.i]) { a.rows[+t.dataset.i].desc = t.value; touch(); }
    if (t.dataset.axi === 'desc' && a.inst[+t.dataset.i]) { a.inst[+t.dataset.i].desc = t.value; touch(); }
    if (t.dataset.axs) { const x = a[t.dataset.axs]?.[+t.dataset.i]; if (x) { x[t.dataset.f] = t.value; touch(); } }
    if (t.dataset.axb) { const b = a.boxes[+t.dataset.i]; if (b) { b[t.dataset.axb] = t.value; touch(); } }
  });
  root.addEventListener('toggle', (e) => { if (e.target.matches?.('details.ax-head')) a._headOpen = e.target.open; }, true);
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const list = kind === 'pay' ? a.inst : a.rows;
    if (b.dataset.axmv != null) { const i = +b.dataset.axmv, j = i + +b.dataset.dir; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; if (kind === 'pay' && a.cur === i + 1) a.cur = j + 1; touch(); redraw(); return; }
    if (b.dataset.axdel != null) { list.splice(+b.dataset.axdel, 1); if (kind === 'pay') a.cur = Math.min(a.cur, Math.max(1, a.inst.length)); touch(); redraw(); return; }
    if (b.dataset.axsadd) { const k = b.dataset.axsadd; a[k].push(k === 'checks' ? { name: '', unit: '' } : k === 'com' ? { name: '', label: 'กรรมการ' } : { name: '' }); touch(); redraw(); return; }
    if (b.dataset.axsdel) { a[b.dataset.axsdel].splice(+b.dataset.i, 1); touch(); redraw(); return; }
    if (b.dataset.axbdel != null) { a.boxes.splice(+b.dataset.axbdel, 1); touch(); redraw(); return; }
    if (b.dataset.axbmv != null) { const i = +b.dataset.axbmv; if (i > 0) { [a.boxes[i - 1], a.boxes[i]] = [a.boxes[i], a.boxes[i - 1]]; touch(); redraw(); } return; }
    const act = b.dataset.axAct;
    if (act === 'addrow') { a.rows.push({ desc: '', value: '', pct: '', bars: [], src: '' }); touch(); redraw(); root.querySelector(`[data-kf="d|${a.rows.length - 1}"]`)?.focus(); return; }
    if (act === 'seed') {
      const have = new Set(a.rows.map((r) => r.desc));
      const whole = a.h.startDate && a.h.endDate ? [{ from: a.h.startDate, to: a.h.endDate }] : [];
      (DEFAULTS.safety || []).filter((x) => !have.has(x)).forEach((desc) => { if (a.rows.length < MAX_ROWS) a.rows.push({ desc, value: '', pct: '', bars: clone(whole), src: '' }); });
      touch(); redraw(); return;
    }
    if (act === 'reboq') { confirmBox({ title: 'ดึงแถวจาก BOQ อีกครั้ง', message: 'แถวและบาร์จะเป็นตาม BOQ และแผนรายรายการปัจจุบันของโครงการ', ok: 'ดึงใหม่' }).then((y) => { if (y) { a.rows = planRowsFrom(p, a.level); touch(); redraw(); } }); return; }
    if (act === 'split') { splitInst(); return; }
    if (act === 'addinst') { a.inst.push({ desc: `งวดที่ ${a.inst.length + 1}`, workPct: '', payPct: '', due: '' }); touch(); redraw(); return; }
    if (act === 'addbox') { a.boxes.push({ head: 'อนุมัติ', name: '', title: '' }); touch(); redraw(); return; }
    if (act === 'm-' || act === 'm+') {
      const end = b.dataset.end;
      const n = annexMonths(a.tl).length;
      if (end === 'from') a.tl.from = ymAdd(a.tl.from, act === 'm-' ? -1 : (n > 1 ? 1 : 0));
      else a.tl.to = ymAdd(a.tl.to, act === 'm+' ? (n < 48 ? 1 : 0) : (n > 1 ? -1 : 0));
      touch(); redraw();
    }
  });

  // วาดบาร์ด้วยการลาก
  root.addEventListener('pointerdown', (e) => {
    const td = e.target.closest('td.axc');
    if (!td || e.button > 0) return;
    e.preventDefault();
    const r = +td.dataset.r, c0 = +td.dataset.c;
    paint = { r, c0, c1: c0, erase: !!td.querySelector('i') };
    root.querySelector('.ax-grid')?.classList.add(paint.erase ? 'is-erasing' : 'is-painting');
    mark();
  });
  const onMove = (e) => {
    if (!paint) return;
    const td = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(`td.axc[data-r="${paint.r}"]`);
    if (td && +td.dataset.c !== paint.c1) { paint.c1 = +td.dataset.c; mark(); }
  };
  const onUp = () => {
    if (!paint) return;
    const { r, c0, c1, erase } = paint;
    paint = null;
    const { cols } = annexCols(annexMonths(a.tl), a.tl.per);
    const lo = cols[Math.min(c0, c1)], hi = cols[Math.max(c0, c1)];
    const row = a.rows[r];
    if (row && lo && hi) row.bars = erase ? subtract(row.bars, lo.start, hi.end) : cleanBars([...(row.bars || []), { from: lo.start, to: hi.end }]);
    touch(); redraw();
  };
  function mark() {
    root.querySelectorAll('td.axc.sel').forEach((x) => x.classList.remove('sel'));
    const lo = Math.min(paint.c0, paint.c1), hi = Math.max(paint.c0, paint.c1);
    root.querySelectorAll(`td.axc[data-r="${paint.r}"]`).forEach((x) => { const c = +x.dataset.c; if (c >= lo && c <= hi) x.classList.add('sel'); });
  }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointerup', onRelease, true);
  window.addEventListener('pointercancel', onRelease, true);

  // ปุ่มด้านล่าง
  foot.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.axAct;
    if (act === 'print') {
      saveDraft(a);
      const x = { p, annex: clone(a) };
      if (/^\d{4}-\d{2}-\d{2}$/.test(a.h.date || '')) x.today = a.h.date;
      if (kind === 'pay') x.inst = payCalc(a).k || null;
      openForm(kind, x);
      return;
    }
    if (act === 'reset') {
      if (!(await confirmBox({ title: 'เริ่มใหม่จากข้อมูลโครงการ', message: 'สิ่งที่แก้ในตัวช่วยกรอกนี้จะหายไป', ok: 'เริ่มใหม่', danger: true }))) return;
      dropDraft(kind, p?.id);
      a = annexDefaults(kind, p, ctx);
      redraw(); return;
    }
    if (act === 'apply') { if (kind === 'pay') await applyPay(b); else await applyPlan(b); }
  });

  /** แบ่งงวดเท่า ๆ กัน: ร้อยละรวม 100 (งวดสุดท้ายรับเศษ) · วันที่ถึงเกณฑ์กระจายตั้งแต่เริ่มถึงสิ้นสุดสัญญา */
  async function splitInst() {
    const v = await promptBox({ title: 'แบ่งงวดเท่า ๆ กัน', label: 'จำนวนงวด (2–60)', value: String(a.inst.length || 4), ok: 'แบ่งงวด' });
    const n = Math.round(num(v));
    if (!v) return;
    if (!(n >= 1 && n <= 60)) { toast('ใส่จำนวนงวด 1–60', 'warn'); return; }
    if (a.inst.length && !(await confirmBox({ title: 'แทนที่งวดเดิม', message: `ตารางงวดเดิม ${a.inst.length} งวดจะถูกแทนที่ด้วย ${n} งวดเท่า ๆ กัน`, ok: 'แทนที่' }))) return;
    const each = Math.floor((100 / n) * 100) / 100;
    const s0 = a.h.startDate, e0 = a.h.endDate;
    const span = s0 && e0 && e0 > s0 ? diffDays(s0, e0) : 0;
    a.inst = Array.from({ length: n }, (_, i) => ({
      desc: `งวดที่ ${i + 1}${i === n - 1 ? ' (งวดสุดท้าย)' : ''}`,
      workPct: i === n - 1 ? r2(100 - each * (n - 1)) : each, payPct: '',
      due: span ? R.addDaysIso(s0, Math.round((span * (i + 1)) / n)) : '',
    }));
    a.cur = Math.min(a.cur || 1, n);
    touch(); redraw();
  }

  async function applyPlan(btn) {
    if (!p?.startDate) { toast('โครงการยังไม่มีวันเริ่มสัญญา', 'bad'); return; }
    const items = store.boqOf(p.id).map((x) => ({ ...x }));
    let touched = 0, multi = 0;
    const manual = a.rows.filter((r) => !r.src).length;
    for (const r of a.rows) {
      const bars = cleanBars(r.bars);
      // 1.0.31 หัวข้อหมวด (แบบหมวด + รายการ): ใช้บาร์ของรายการแต่ละแถวแทน
      if (!bars.length || !r.src || r.head) continue;
      if (bars.length > 1) multi++;
      const ns = Math.max(1, dayOf(p, bars[0].from)), ne = Math.max(ns, dayOf(p, bars[bars.length - 1].to));
      if (r.src.startsWith('i:')) {
        const it = items.find((x) => x.id === r.src.slice(2));
        if (it) { it.ps = ns; it.pe = ne; touched++; }
        continue;
      }
      const g = r.src.slice(2);
      const list = items.filter((x) => (x.group || '') === g);
      const pl = list.filter(hasPlan);
      const os = pl.length ? Math.min(...pl.map((x) => num(x.ps))) : 0, oe = pl.length ? Math.max(...pl.map((x) => num(x.pe))) : 0;
      list.forEach((it) => {
        // รายการที่มีแผนอยู่แล้ว: ย่อ/ขยายตามช่วงใหม่ของหมวด (คงลำดับงานภายในหมวด) · ยังไม่มีแผน: ใช้ช่วงของหมวด
        if (hasPlan(it) && oe > os) { const k = (ne - ns) / (oe - os); it.ps = Math.max(1, Math.round(ns + (num(it.ps) - os) * k)); it.pe = Math.max(it.ps, Math.round(ns + (num(it.pe) - os) * k)); } else { it.ps = ns; it.pe = ne; }
        touched++;
      });
    }
    if (!touched) { toast('ไม่มีแถวที่ผูกกับ BOQ และมีบาร์', 'warn'); return; }
    const ok = await confirmBox({
      title: 'บันทึกแผนนี้เข้าโครงการ',
      message: `ปรับวันเริ่ม–สิ้นสุดตามแผนของ ${touched} รายการ BOQ${multi ? ` · ${multi} แถวมีบาร์หลายช่วง จะใช้ตั้งแต่วันแรกถึงวันสุดท้าย` : ''}${manual ? ` · ${manual} แถวที่เพิ่มเองไม่ได้ผูกกับ BOQ จะไม่ถูกบันทึก` : ''} — และใช้แผนรายรายการเป็นเส้นแผนใน S-Curve`,
      ok: 'บันทึกเข้าโครงการ',
    });
    if (!ok) return;
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveBoq(p.id, items);
      if (p.planMode !== 'boq' && store.can(p, 'editProject')) await store.saveProject({ ...store.project(p.id), planMode: 'boq' });
      p = store.project(p.id) || p;
      toast('บันทึกแผนงานเข้าโครงการแล้ว — ดูได้ที่ BOQ และแผนงาน › แผนงานเทียบผลงาน');
    } catch (ex) { toast(ex.message, 'bad', 7000); } finally { setBusy(btn, false); redraw(); }
  }

  async function applyPay(btn) {
    const list = a.inst.filter((x) => String(x.desc || '').trim() || x.workPct !== '' || x.payPct !== '');
    const ok = await confirmBox({ title: 'บันทึกงวดงานเข้าโครงการ', message: `ตารางงวดงานของโครงการ (ตั้งค่าโครงการ › งวดงาน) จะเป็นตามนี้ ${list.length} งวด — ใช้กับใบส่งงวดงานและการคิดค่า K`, ok: 'บันทึกเข้าโครงการ' });
    if (!ok) return;
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveProject({ ...store.project(p.id), installments: list.map((x) => ({ desc: x.desc, workPct: x.workPct, payPct: x.payPct, due: x.due })) });
      p = store.project(p.id) || p;
      toast('บันทึกงวดงานเข้าโครงการแล้ว');
    } catch (ex) { toast(ex.message, 'bad', 7000); } finally { setBusy(btn, false); redraw(); }
  }

  // ปิดหน้าต่าง (ปุ่มปิด/Esc): เก็บร่าง เลิกฟังเหตุการณ์
  function stop() {
    clearTimeout(saveT); clearTimeout(laterT); saveDraft(a);
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointerup', onRelease, true); window.removeEventListener('pointercancel', onRelease, true);
  }
  draw();
  return m;
}
