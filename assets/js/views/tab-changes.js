// 1.0.39 ทะเบียนแก้ไขสัญญา — งานเพิ่ม-ลด · ขยายเวลา · งด/ลดค่าปรับ (แนวคิดจาก Procore/Buildertrend Change Orders)
// จดทุกการเปลี่ยนแปลงสัญญาไว้ที่เดียว เห็นมูลค่าสัญญาเดิม → ปัจจุบัน และวันสิ้นสุดที่ขยายแล้ว
// รายการที่อนุมัติแล้ว กด "ปรับสัญญาตามนี้" → ระบบแก้มูลค่าสัญญา/วันสิ้นสุดในข้อมูลโครงการให้ และเก็บค่าก่อน-หลังเป็นหลักฐาน
import { store } from '../store.js';
import { esc, icon, emptyState, fmt, toast, openModal, setBusy, undoable, confirmBox, menu, fieldError, revalidate } from '../ui.js';
import { advance } from '../autoadvance.js';
import { printHtml } from '../printhtml.js';

const R = globalThis.PTRules;
const st = { pid: '', f: 'all' };
const FILTERS = { all: 'ทั้งหมด', pending: 'รอพิจารณา', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ' };
const STONE = { pending: 'warn', approved: 'ok', rejected: 'bad' };
const noTxt = (r) => `แก้ไขที่ ${r.no}`;
const money = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt.money(Math.abs(n))}`;

export async function renderChanges(el, ctx, sub = '') {
  const { p } = ctx;
  if (st.pid !== p.id) Object.assign(st, { pid: p.id, f: 'all' });
  if (!store.chgSupported()) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'edit', title: 'ทะเบียนแก้ไขสัญญายังไม่รองรับระบบนี้', text: 'ใช้ได้กับระบบหลังบ้าน Google (Code.gs 1.0.39 ขึ้นไป) และโหมดทดลอง' })}</section>`;
    return;
  }
  el.innerHTML = '<section class="panel pu-load" aria-hidden="true"><div class="skel"></div><div class="skel"></div></section>';
  el.setAttribute('aria-busy', 'true');
  let list;
  const wasCached = store.chgCache.has(p.id);
  try {
    list = await store.chgLoad(p.id);
    // 1.0.41 ลิงก์จากงานของฉัน/อีเมลไปยังรายการที่เพิ่งเพิ่ม (ยังไม่อยู่ในที่จำไว้) → ดึงล่าสุดก่อน
    // (และรายการที่จำไว้อาจเป็นสถานะเก่า เช่น คำขอที่ผู้ตรวจสรุปผลไปแล้ว) — ลิงก์ตรงไปที่รายการ ดึงล่าสุดเสมอ
    if (sub && !['new', 'request'].includes(sub) && !sub.startsWith('from-') && wasCached) list = await store.chgLoad(p.id, { fresh: true });
  } catch (e) {
    el.removeAttribute('aria-busy');
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'alert', title: 'เปิดทะเบียนแก้ไขสัญญาไม่ได้', text: esc(e.message || '') })}</section>`;
    return;
  }
  el.removeAttribute('aria-busy');
  const refresh = () => draw(el, store.project(p.id) || p, store.chgCache.get(p.id) || []);
  draw(el, p, list);
  // 1.0.40 ดึงข้อมูลล่าสุดเบื้องหลัง (เห็นรายการที่คนอื่นเพิ่ม/แก้โดยไม่ต้องรีเฟรชหน้า)
  revalidate(el, wasCached && !sub, async () => { const b = store.chgCache.get(p.id) || []; return [b, await store.chgLoad(p.id, { fresh: true })]; }, (fresh) => draw(el, store.project(p.id) || p, fresh));
  if (sub) {
    history.replaceState(null, '', `#/p/${encodeURIComponent(p.id)}/changes`);
    if ((sub === 'new' || sub.startsWith('from-')) && store.canEditContract(p.id)) {
      // จากเรื่องขออนุมัติที่อนุมัติแล้ว (#/p/<id>/changes/from-<subId>) → เติมเรื่อง/เหตุผล/ลิงก์ให้
      const s0 = sub.startsWith('from-') ? store.data.subs.find((x) => x.id === sub.slice(5) && x.projectId === p.id) : null;
      const m0 = s0 && /(\d+)\s*วัน/.exec(`${s0.title} ${s0.detail || ''}`);
      editChange(p, null, refresh, s0 ? { title: s0.title, subId: s0.id, reason: s0.detail || '', kind: /ขยาย/.test(s0.title) ? 'time' : 'vo', days: m0 ? m0[1] : '' } : null);
    } else { const r = list.find((x) => x.id === sub); if (r) openChange(p, r, refresh); }
  }
}

/** มูลค่า/วันสิ้นสุดเดิม (ก่อนปรับครั้งแรก) จากหลักฐานการปรับในทะเบียน */
function baseline(p, list) {
  const applied = list.filter((r) => r.applied).sort((a, b) => String(a.applied.at).localeCompare(String(b.applied.at)));
  const v0 = applied.find((r) => r.applied.value);
  const e0 = applied.find((r) => r.applied.end);
  return { value: v0 ? v0.applied.value[0] : +p.contractValue || 0, end: e0 ? e0.applied.end[0] : p.endDate || '' };
}

function draw(el, p, list) {
  const edit = store.canEditContract(p.id);
  const sm = R.chgSummary(list);
  const base = baseline(p, list);
  const curV = +p.contractValue || 0;
  const dv = curV - base.value;
  const dDays = base.end && p.endDate ? R.daysBetween(base.end, p.endDate) : 0;
  const shown = list.filter((r) => st.f === 'all' || r.status === st.f);
  const cnt = { all: sm.total, pending: sm.pending, approved: list.filter((r) => r.status === 'approved').length, rejected: sm.rejected };
  el.innerHTML = `
  <section class="panel chg-head">
    <div class="chg-cards">
      <div><span>มูลค่าสัญญาปัจจุบัน</span><b class="num">${fmt.money(curV)}</b><small>${dv ? `เดิม ${fmt.money(base.value)} · ${money(dv)} บาท${base.value ? ` (${dv > 0 ? '+' : '−'}${fmt.num(Math.abs(dv / base.value) * 100, 2)}%)` : ''}` : 'ยังไม่มีการปรับมูลค่า'}</small></div>
      <div><span>วันสิ้นสุดสัญญา</span><b>${p.endDate ? esc(fmt.date(p.endDate)) : '–'}</b><small>${dDays ? `เดิม ${esc(fmt.date(base.end))} · ขยาย ${dDays > 0 ? '+' : ''}${dDays} วัน` : 'ยังไม่มีการขยายเวลา'}</small></div>
      <div class="${sm.pending ? 'is-warn' : ''}"><span>รอพิจารณา</span><b class="num">${sm.pending}</b><small>${sm.pendingAmt ? `มูลค่า ${money(sm.pendingAmt)} บาท` : 'รายการ'}</small></div>
      <div><span>งด/ลดค่าปรับที่อนุมัติ</span><b class="num">${sm.fineDays}</b><small>วัน</small></div>
    </div>
    ${edit && sm.toApply ? `<p class="notice chg-apply-n">${icon('alert')}<span>มี ${sm.toApply} รายการที่อนุมัติแล้วแต่ยังไม่ได้ปรับเข้าสัญญา — เปิดรายการแล้วกด <b>ปรับสัญญาตามนี้</b> เพื่อให้แผนงาน S-Curve วันคงเหลือ และงวดงานถูกต้อง</span></p>` : ''}
  </section>
  <div class="toolbar pu-bar2">
    <div class="chips" role="group" aria-label="กรองสถานะ">${Object.entries(FILTERS).map(([k, l]) => `<button type="button" class="chip-btn ${st.f === k ? 'is-on' : ''}" aria-pressed="${st.f === k}" data-f="${k}">${l} <b class="num">${cnt[k]}</b></button>`).join('')}</div>
    <div class="pu-tools">
      ${list.length ? menu({ label: 'พิมพ์/ส่งออก', icon: 'print', btnCls: 'btn', items: [{ label: 'พิมพ์ทะเบียน', icon: 'print', act: 'print' }, { label: 'ส่งออก Excel', icon: 'download', act: 'xlsx' }] }) : ''}
      ${edit ? `<button type="button" class="btn btn-primary" data-act="new">${icon('plus')}บันทึกการแก้ไขสัญญา</button>` : ''}
    </div>
  </div>
  ${!list.length ? `<section class="panel">${emptyState({ ic: 'edit', title: 'ยังไม่มีการแก้ไขสัญญา', text: edit ? 'จดงานเพิ่ม-ลด การขยายเวลา และการงด/ลดค่าปรับไว้ที่เดียว พร้อมเลขที่หนังสืออนุมัติ — เมื่ออนุมัติแล้วกดปุ่มเดียวให้ระบบปรับมูลค่าสัญญาและวันสิ้นสุดให้' : 'เมื่อมีการแก้ไขสัญญา จะแสดงที่นี่' })}</section>`
    : !shown.length ? `<section class="panel">${emptyState({ ic: 'search', title: 'ไม่มีรายการในสถานะนี้', text: 'เลือกตัวกรองอื่น' })}</section>`
      : `<div class="tbl-wrap panel chg-tbl-w"><table class="hist chg-tbl"><thead><tr><th>ที่</th><th>ประเภท</th><th>เรื่อง</th><th class="r">มูลค่า (บาท)</th><th class="r">วัน</th><th>สถานะ</th></tr></thead><tbody>
        ${shown.map((r) => `<tr data-id="${esc(r.id)}" tabindex="0" class="chg-row" aria-label="${esc(noTxt(r))} ${esc(r.title)}">
          <td class="num">${r.no}</td><td><span class="tag">${esc(R.CHG_KINDS[r.kind] || '')}</span></td>
          <td><b>${esc(r.title)}</b>${r.ref ? `<br><small class="muted">${esc(r.ref)}</small>` : ''}</td>
          <td class="r num ${+r.amount < 0 ? 'chg-neg' : ''}">${+r.amount ? money(+r.amount) : '–'}</td>
          <td class="r num">${+r.days ? `${r.kind === 'fine' ? '' : '+'}${r.days}` : '–'}</td>
          <td><span class="chip chip-${STONE[r.status] || 'warn'}">${esc(R.CHG_STATUS[r.status] || '')}</span>${r.applied ? ' <span class="tag tag-ok" title="ปรับเข้าข้อมูลสัญญาแล้ว">ปรับแล้ว</span>' : ''}</td>
        </tr>`).join('')}
      </tbody><tfoot><tr><td colspan="3">รวมที่อนุมัติแล้ว</td><td class="r num">${money(sm.approvedAmt)}</td><td class="r num">+${sm.approvedDays}</td><td></td></tr></tfoot></table></div>`}`;
  const refresh = () => draw(el, store.project(p.id) || p, store.chgCache.get(p.id) || []);
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { st.f = b.dataset.f; draw(el, p, list); }));
  el.querySelector('[data-act="new"]')?.addEventListener('click', () => editChange(p, null, refresh));
  el.querySelector('[data-act="print"]')?.addEventListener('click', () => printReg(p, list));
  el.querySelector('[data-act="xlsx"]')?.addEventListener('click', () => exportReg(p, list));
  el.querySelectorAll('.chg-row').forEach((tr) => {
    const go = () => { const r = list.find((x) => x.id === tr.dataset.id); if (r) openChange(p, r, refresh); };
    tr.addEventListener('click', go);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });
}

function editChange(p, r, refresh, pre = null) {
  const isNew = !r;
  const v = r || { kind: pre?.kind || 'vo', title: String(pre?.title || ''), amount: '', days: pre?.days || '', status: 'pending', reason: String(pre?.reason || ''), ref: '', date: '', subId: pre?.subId || '' };
  const subs = store.data.subs.filter((s) => s.projectId === p.id).slice(0, 80);
  const locked = !!r?.applied;
  const m = openModal({
    title: isNew ? 'บันทึกการแก้ไขสัญญา' : `แก้ไข ${noTxt(r)}`,
    body: `<form class="form-grid chg-form" novalidate>
      <div class="field span-2"><span>ประเภท</span><div class="seg seg-sm" role="radiogroup" aria-label="ประเภท">${Object.entries(R.CHG_KINDS).map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''} ${locked ? 'disabled' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <label class="field span-2"><span>เรื่อง <em>*</em></span><input name="title" value="${esc(v.title)}" maxlength="200" required placeholder="เช่น เพิ่มงานรั้วด้านทิศเหนือ / ขยายเวลาเนื่องจากฝนตก"></label>
      <label class="field chg-amt"><span>มูลค่า (บาท) <small class="muted">ลดงานใส่ค่าติดลบ</small></span><input name="amount" type="number" step="0.01" inputmode="decimal" value="${esc(v.amount)}" ${locked ? 'disabled' : ''} placeholder="เช่น 125000 หรือ -40000"></label>
      <label class="field"><span class="chg-dl">จำนวนวัน</span><input name="days" type="number" min="0" max="3650" step="1" inputmode="numeric" value="${esc(v.days)}" ${locked ? 'disabled' : ''}></label>
      <label class="field"><span>สถานะ</span><select name="status" ${locked ? 'disabled' : ''}>${Object.entries(R.CHG_STATUS).map(([k, l]) => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>วันที่อนุมัติ/ลงนาม</span><input type="date" name="date" value="${esc(v.date)}"></label>
      <label class="field span-2"><span>เลขที่หนังสือ/บันทึกอนุมัติ</span><input name="ref" value="${esc(v.ref)}" maxlength="200" placeholder="เช่น บันทึกแก้ไขสัญญาครั้งที่ 1 ลงวันที่ …"></label>
      ${subs.length ? `<label class="field span-2"><span>เรื่องขออนุมัติที่เกี่ยวข้อง</span><select name="subId"><option value="">— ไม่ระบุ —</option>${subs.map((s) => `<option value="${esc(s.id)}" ${v.subId === s.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select></label>` : ''}
      <label class="field span-2"><span>เหตุผล/รายละเอียด</span><textarea name="reason" rows="3" maxlength="2000">${esc(v.reason)}</textarea></label>
      ${locked ? `<p class="muted span-2">${icon('lock')}ปรับเข้าสัญญาแล้ว — แก้ได้เฉพาะเรื่อง เลขที่หนังสือ และเหตุผล</p>` : ''}
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('check')}บันทึก</button>`,
  });
  const form = m.el.querySelector('form');
  const sync = () => {
    const k = form.querySelector('[name="kind"]:checked')?.value || 'vo';
    form.querySelector('.chg-amt').hidden = k !== 'vo';
    form.querySelector('.chg-dl').textContent = k === 'vo' ? 'ขยายเวลาด้วย (วัน ถ้ามี)' : k === 'time' ? 'ขยายเวลา (วัน) *' : 'งด/ลดค่าปรับ (วัน) *';
  };
  sync();
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') sync(); });
  m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
    const f = form.elements;
    if (!f.title.value.trim()) { fieldError(f.title, 'ใส่เรื่อง'); return; }
    const k = form.querySelector('[name="kind"]:checked')?.value || 'vo';
    if (k === 'vo' && !+f.amount.value && !+f.days.value) { fieldError(f.amount, 'ใส่มูลค่างานเพิ่ม (+) หรือลด (−) หรือจำนวนวันที่ขยาย'); return; }
    if (k !== 'vo' && !(+f.days.value > 0)) { fieldError(f.days, 'ใส่จำนวนวัน'); return; }
    setBusy(e.currentTarget, true, 'กำลังบันทึก…');
    try {
      const rec = await store.chgSave(p.id, {
        ...(r ? { id: r.id, act: 'edit', updatedAt: r.updatedAt } : {}),
        kind: form.querySelector('[name="kind"]:checked')?.value || 'vo', title: f.title.value, amount: f.amount.value, days: f.days.value,
        status: f.status.value, date: f.date.value, ref: f.ref.value, reason: f.reason.value, subId: f.subId?.value || '',
      });
      m.close();
      toast(`บันทึก${noTxt(rec)}แล้ว`);
      refresh();
      if (rec.status === 'approved' && !rec.applied && rec.kind !== 'fine' && store.canEditContract(p.id)) applyChange(p, rec, refresh);
    } catch (err) { toast(err.message || 'บันทึกไม่สำเร็จ', 'bad', 6000); setBusy(e.currentTarget, false); }
  });
}

function openChange(p, r, refresh) {
  const edit = store.canEditContract(p.id);
  const sub = r.subId ? store.data.subs.find((s) => s.id === r.subId) : null;
  const acts = [];
  if (edit && r.status === 'approved' && !r.applied && r.kind !== 'fine') acts.push(`<button type="button" class="btn btn-primary" data-a="apply">${icon('check')}ปรับสัญญาตามนี้</button>`);
  if (edit) acts.push(`<button type="button" class="btn btn-ghost" data-a="edit">${icon('edit')}แก้ไข</button>`);
  if (edit && !r.applied) acts.push(`<button type="button" class="btn btn-ghost pu-del" data-a="del">${icon('trash')}ลบ</button>`);
  const m = openModal({
    title: `${noTxt(r)}: ${r.title}`,
    body: `<dl class="pu-dl">
      <div><dt>ประเภท</dt><dd>${esc(R.CHG_KINDS[r.kind] || '')}</dd></div>
      <div><dt>สถานะ</dt><dd><span class="chip chip-${STONE[r.status] || 'warn'}">${esc(R.CHG_STATUS[r.status] || '')}</span></dd></div>
      ${+r.amount ? `<div><dt>มูลค่า</dt><dd class="num">${money(+r.amount)} บาท</dd></div>` : ''}
      ${+r.days ? `<div><dt>${r.kind === 'fine' ? 'งด/ลดค่าปรับ' : 'ขยายเวลา'}</dt><dd>${r.days} วัน</dd></div>` : ''}
      ${r.date ? `<div><dt>วันที่อนุมัติ</dt><dd>${esc(fmt.date(r.date))}</dd></div>` : ''}
      ${r.ref ? `<div><dt>หนังสือ/บันทึก</dt><dd>${esc(r.ref)}</dd></div>` : ''}
      ${sub ? `<div><dt>เรื่องขออนุมัติ</dt><dd><a class="link" href="#/p/${encodeURIComponent(p.id)}/subs/${encodeURIComponent(sub.id)}">${esc(sub.title)}</a></dd></div>` : ''}
      ${r.applied ? `<div><dt>ปรับเข้าสัญญา</dt><dd>${r.applied.value ? `มูลค่า ${fmt.money(r.applied.value[0])} → ${fmt.money(r.applied.value[1])}` : ''}${r.applied.value && r.applied.end ? '<br>' : ''}${r.applied.end ? `สิ้นสุด ${esc(fmt.date(r.applied.end[0]))} → ${esc(fmt.date(r.applied.end[1]))}` : ''}<br><small class="muted">${esc(r.applied.by)} · ${esc(fmt.dateTime(r.applied.at))}</small></dd></div>` : ''}
    </dl>
    ${r.reason ? `<p class="pu-note">${esc(r.reason)}</p>` : ''}
    <h3 class="sub-h">ประวัติ</h3><ol class="pu-hist">${(r.history || []).slice().reverse().map((h) => `<li><b>${h.act === 'create' ? 'บันทึก' : h.act === 'applied' ? 'ปรับสัญญา' : 'แก้ไข'}</b>${h.note ? ` (${esc(h.note)})` : ''} — ${esc(h.by)} · <span class="muted">${esc(fmt.dateTime(h.at))}</span></li>`).join('')}</ol>`,
    footer: acts.length ? acts.join('') : '<button type="button" class="btn" data-close>ปิด</button>',
  });
  m.el.querySelector('a.link')?.addEventListener('click', () => m.close());
  m.el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
    const a = b.dataset.a;
    m.close();
    if (a === 'edit') editChange(p, r, refresh);
    if (a === 'apply') applyChange(p, r, refresh);
    if (a === 'del') {
      const row = document.querySelector(`.chg-row[data-id="${CSS.escape(r.id)}"]`);
      undoable({ message: `ลบ${noTxt(r)}แล้ว`, hide: () => { if (row) row.hidden = true; }, restore: () => { if (row) row.hidden = false; }, commit: async () => { await store.chgDelete(p.id, r.id); if (row?.isConnected) refresh(); } });
    }
  }));
}

/** ปรับข้อมูลโครงการตามรายการที่อนุมัติ: มูลค่าสัญญา ± และวันสิ้นสุด + วัน → เก็บค่าก่อน-หลังในทะเบียน */
async function applyChange(p0, r, refresh) {
  const p = store.project(p0.id) || p0;
  const v0 = +p.contractValue || 0;
  const v1 = Math.round((v0 + (+r.amount || 0)) * 100) / 100;
  const e0 = p.endDate || '';
  const e1 = e0 && +r.days ? R.addDaysIso(e0, +r.days) : e0;
  const changeV = +r.amount ? true : false;
  const changeE = !!(e0 && e1 !== e0);
  if (!changeV && !changeE) { toast('รายการนี้ไม่มีมูลค่าหรือวันที่ต้องปรับ (หรือโครงการยังไม่มีวันสิ้นสุดสัญญา)', 'info', 6000); return; }
  const ok = await confirmBox({
    title: 'ปรับข้อมูลสัญญาตามรายการนี้?',
    message: `${changeV ? `มูลค่าสัญญา <b>${fmt.money(v0)} → ${fmt.money(v1)}</b> บาท` : ''}${changeV && changeE ? '<br>' : ''}${changeE ? `วันสิ้นสุดสัญญา <b>${esc(fmt.date(e0))} → ${esc(fmt.date(e1))}</b> (+${r.days} วัน)` : ''}<br><small class="muted">แผนงาน S-Curve วันคงเหลือ และงวดงานจะคำนวณใหม่ตามค่าใหม่</small>`,
    ok: 'ปรับสัญญา',
  });
  if (!ok) return;
  try {
    // 1.0.40 เก็บค่าเดิมก่อนแก้ไขสัญญาครั้งแรกไว้ในโครงการ (ไทม์ไลน์/สรุป 1 หน้าแสดงช่วงที่ขยาย)
    const base = { ...(changeE && !p.baseEnd ? { baseEnd: e0 } : {}), ...(changeV && (p.baseValue === '' || p.baseValue == null) ? { baseValue: v0 } : {}) };
    await store.saveProject({ ...p, ...base, ...(changeV ? { contractValue: v1 } : {}), ...(changeE ? { endDate: e1 } : {}) }, { invite: false });
    await store.chgSave(p.id, { id: r.id, act: 'applied', applied: { value: changeV ? [v0, v1] : null, end: changeE ? [e0, e1] : null } });
    toast(`ปรับสัญญาตาม${noTxt(r)}แล้ว`, 'ok', 5000);
    advance();
  } catch (e) { toast(e.message || 'ปรับสัญญาไม่สำเร็จ', 'bad', 8000); }
  refresh();
}

function rowsOf(list) {
  return list.slice().sort((a, b) => a.no - b.no).map((r) => [r.no, R.CHG_KINDS[r.kind] || '', r.title, +r.amount || 0, +r.days || 0, R.CHG_STATUS[r.status] || '', r.date || '', r.ref || '', r.applied ? 'ปรับแล้ว' : '']);
}

async function exportReg(p, list) {
  try {
    const { exportWorkbook } = await import('../excel.js');
    await exportWorkbook(`Contract-Changes_${(p.code || 'project').replace(/[^\w-]+/g, '-')}_${store.thaiNow().date}`, [{ name: 'ทะเบียนแก้ไขสัญญา', rows: [['ที่', 'ประเภท', 'เรื่อง', 'มูลค่า (บาท)', 'วัน', 'สถานะ', 'วันที่อนุมัติ', 'หนังสือ/บันทึก', 'ปรับเข้าสัญญา'], ...rowsOf(list)] }]);
  } catch (e) { toast(e.message || 'ส่งออกไม่สำเร็จ', 'bad'); }
}

function printReg(p, list) {
  const sm = R.chgSummary(list);
  const base = baseline(p, list);
  printHtml(`<style>.cr{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:14px;color:#000}.cr h1{font-size:18px;margin:0 0 4px}.cr p{margin:0 0 6px}.cr table{width:100%;border-collapse:collapse;margin-top:8px}.cr th,.cr td{border:1px solid #444;padding:4px 6px;vertical-align:top}.cr th{background:#eee}.cr .r{text-align:right;white-space:nowrap}</style>
  <div class="cr"><h1>ทะเบียนแก้ไขสัญญา</h1>
  <p>โครงการ ${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}${p.contractNo ? ` · สัญญาเลขที่ ${esc(p.contractNo)}` : ''}${p.contractor ? ` · ${esc(p.contractor)}` : ''}</p>
  <p>มูลค่าสัญญาเดิม ${fmt.money(base.value)} บาท · ปัจจุบัน ${fmt.money(+p.contractValue || 0)} บาท · วันสิ้นสุดเดิม ${esc(fmt.date(base.end))} · ปัจจุบัน ${esc(fmt.date(p.endDate))}</p>
  <table><thead><tr><th>ที่</th><th>ประเภท</th><th>เรื่อง</th><th>มูลค่า (บาท)</th><th>วัน</th><th>สถานะ</th><th>วันที่อนุมัติ</th><th>หนังสือ/บันทึก</th></tr></thead><tbody>
  ${rowsOf(list).map((x) => `<tr><td class="r">${x[0]}</td><td>${esc(x[1])}</td><td>${esc(x[2])}</td><td class="r">${x[3] ? money(x[3]) : '–'}</td><td class="r">${x[4] || '–'}</td><td>${esc(x[5])}${x[8] ? ' (ปรับแล้ว)' : ''}</td><td>${x[6] ? esc(fmt.date(x[6])) : ''}</td><td>${esc(x[7])}</td></tr>`).join('')}
  <tr><td colspan="3"><b>รวมที่อนุมัติแล้ว</b></td><td class="r"><b>${money(sm.approvedAmt)}</b></td><td class="r"><b>+${sm.approvedDays}</b></td><td colspan="3">งด/ลดค่าปรับ ${sm.fineDays} วัน</td></tr>
  </tbody></table></div>`, `ทะเบียนแก้ไขสัญญา ${p.code || ''}`);
}
