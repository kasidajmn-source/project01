// 1.0.37 รายการแก้ไขงาน (Punch list) — แนวคิดจาก Fieldwire/Procore
// ผู้ควบคุมงานจดสิ่งที่ต้องแก้พร้อมรูปและตำแหน่ง → ผู้รับจ้างแจ้งว่าแก้แล้วพร้อมรูปหลังแก้ → ผู้ควบคุมงานตรวจผ่าน/ให้แก้ใหม่
import { store } from '../store.js';
import { esc, icon, emptyState, fmt, toast, openModal, setBusy, undoable, menu, shareLink, fieldError, revalidate, confirmBox } from '../ui.js';
import { advance } from '../autoadvance.js';
import { attachQuickReplies, rememberReply } from '../quickreply.js';
import { openViewer } from './tab-photos.js';
import { printHtml } from '../printhtml.js';
import { queuePunch, pending as outboxPending, drop as outboxDrop, flush as outboxFlush } from '../outbox.js';
import { isDeviceOffline, isOfflineError } from '../net.js';

const R = globalThis.PTRules;
const st = { pid: '', status: 'active', q: '', cat: '', who: '', sort: 'no', sel: new Set() };
// 1.0.39 มุมมอง: รายการ / บอร์ด / แบบแปลน (จำไว้ในเครื่อง)
const VIEWS = { list: ['รายการ', 'list'], board: ['บอร์ด', 'grid'], plan: ['แบบแปลน', 'pin'] };
let view = (() => { try { const v = localStorage.getItem('pt.punch.view'); return VIEWS[v] ? v : 'list'; } catch { return 'list'; } })();
const loadViews = () => import('./punch-views.js');
// 1.0.38 การเรียง
const SORTS = { no: 'เลขที่ล่าสุด', due: 'กำหนดเสร็จ', pri: 'ความเร่งด่วน', loc: 'ตำแหน่ง' };
const PRI_RANK = { high: 0, normal: 1, low: 2 };
const sorter = (k) => ({
  no: (a, b) => b.no - a.no,
  due: (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.no - b.no,
  pri: (a, b) => (PRI_RANK[a.priority] ?? 1) - (PRI_RANK[b.priority] ?? 1) || (a.due || '9999').localeCompare(b.due || '9999'),
  loc: (a, b) => (a.location ? 0 : 1) - (b.location ? 0 : 1) || String(a.location || '').localeCompare(String(b.location || ''), 'th') || a.no - b.no,
}[k] || ((a, b) => b.no - a.no));
const FILTERS = { active: 'ยังไม่ปิด', open: 'รอแก้ไข', fixed: 'แก้แล้ว รอตรวจ', overdue: 'เกินกำหนด', closed: 'ตรวจผ่านแล้ว', all: 'ทั้งหมด' };
const TONE = { open: 'warn', fixed: 'done', closed: 'ok' };
const PRI_TONE = { high: 'bad', normal: '', low: 'muted' };
const noTxt = (r) => `#${r.no}`;

function matches(r, today, status = st.status) {
  if (status === 'active' && r.status === 'closed') return false;
  if (['open', 'fixed', 'closed'].includes(status) && r.status !== status) return false;
  if (status === 'overdue' && !(r.status !== 'closed' && r.due && r.due < today)) return false;
  if (st.cat && r.cat !== st.cat) return false;
  if (st.who && (r.assignee || '') !== st.who) return false;
  const q = st.q.trim().toLowerCase();
  return !q || `${noTxt(r)} ${r.title} ${r.location} ${r.cat} ${r.assignee} ${r.note}`.toLowerCase().includes(q);
}

export async function renderPunch(el, ctx, sub = '') {
  const { p } = ctx;
  if (st.pid !== p.id) Object.assign(st, { pid: p.id, status: 'active', q: '', cat: '', who: '', sort: 'no', sel: new Set() });
  if (!store.punchSupported()) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'flag', title: 'รายการแก้ไขงานยังไม่รองรับระบบนี้', text: 'ใช้ได้กับระบบหลังบ้าน Google (Code.gs 1.0.37 ขึ้นไป) และโหมดทดลอง — ระหว่างนี้ใช้ "ข้อสั่งการ" ในรายงานประจำวันแทน' })}</section>`;
    return;
  }
  el.innerHTML = `<section class="panel pu-load" aria-hidden="true"><div class="skel"></div><div class="skel"></div><div class="skel"></div></section>`;
  el.setAttribute('aria-busy', 'true');
  let list;
  const wasCached = store.punchCache.has(p.id);
  try {
    list = await store.punchLoad(p.id);
    // 1.0.41 ลิงก์จากงานของฉัน/อีเมลไปยังรายการที่เพิ่งเพิ่ม (ยังไม่อยู่ในที่จำไว้) → ดึงล่าสุดก่อน
    // (และรายการที่จำไว้อาจเป็นสถานะเก่า เช่น คำขอที่ผู้ตรวจสรุปผลไปแล้ว) — ลิงก์ตรงไปที่รายการ ดึงล่าสุดเสมอ
    if (sub && !['new', 'request'].includes(sub) && !sub.startsWith('from-') && wasCached) list = await store.punchLoad(p.id, { fresh: true });
  } catch (e) {
    el.removeAttribute('aria-busy');
    // 1.0.45 ไม่มีสัญญาณ: ผู้ตรวจยังจดรายการใหม่ (พร้อมรูป) ได้ — เก็บไว้ส่งเมื่อมีสัญญาณ
    const off = isOfflineError(e) || isDeviceOffline();
    const ob = off ? outboxPending({ type: 'punch', projectId: p.id }) : [];
    el.innerHTML = `<section class="panel">${emptyState({ ic: off ? 'cloud' : 'alert', title: off ? 'ไม่มีสัญญาณ — เปิดรายการแก้ไขงานไม่ได้' : 'เปิดรายการแก้ไขงานไม่ได้', text: off ? 'จดรายการใหม่พร้อมรูปได้ ระบบเก็บไว้ในเครื่องและส่งให้เองเมื่อมีสัญญาณ' : esc(e.message || '') })}
      ${off && store.canPunchInspect(p.id) ? `<p class="center"><button type="button" class="btn btn-primary" data-act="new">${icon('plus')}เพิ่มรายการ</button></p>` : ''}
      ${ob.length ? `<p class="center muted">รอส่ง ${ob.length} รายการ: ${ob.map((x) => esc(x.opts?.label || x.input.data.title || '')).join(' · ')}</p>` : ''}</section>`;
    el.querySelector('[data-act="new"]')?.addEventListener('click', () => editItem(p, null, () => renderPunch(el, ctx)));
    return;
  }
  el.removeAttribute('aria-busy');
  draw(el, p, list);
  // 1.0.40 ดึงข้อมูลล่าสุดเบื้องหลัง (เห็นรายการที่คนอื่นเพิ่ม/แก้โดยไม่ต้องรีเฟรชหน้า)
  revalidate(el, wasCached && !sub, async () => { const b = store.punchCache.get(p.id) || []; return [b, await store.punchLoad(p.id, { fresh: true })]; }, (fresh) => draw(el, store.project(p.id) || p, fresh));
  // เปิดจากเมนูคำสั่ง "เพิ่มรายการแก้ไขงาน" (#/p/<id>/punch/new)
  if (sub === 'new') {
    history.replaceState(null, '', `#/p/${encodeURIComponent(p.id)}/punch`);
    let pre = null;
    try { pre = JSON.parse(sessionStorage.getItem('pt.punch.prefill') || 'null'); sessionStorage.removeItem('pt.punch.prefill'); } catch { pre = null; }
    if (store.canPunchInspect(p.id)) editItem(p, null, () => draw(el, p, store.punchCache.get(p.id) || []), pre);
  } else if (sub) {
    // 1.0.38 ลิงก์ตรงไปที่รายการ (#/p/<id>/punch/<itemId>) จากงานของฉัน/อีเมล
    history.replaceState(null, '', `#/p/${encodeURIComponent(p.id)}/punch`);
    const r = list.find((x) => x.id === sub);
    if (r) openItem(p, r, () => draw(el, p, store.punchCache.get(p.id) || []), { autoFix: true });
    else toast('ไม่พบรายการนี้ (อาจถูกลบไปแล้ว)', 'info');
  }
}

let puCur = null;
window.addEventListener('pt:outbox', () => {
  if (!puCur?.el?.isConnected || puCur.el.dataset.obTab !== `punch:${puCur.p.id}` || !puCur.el.querySelector('.pu-head')) return;
  draw(puCur.el, store.project(puCur.p.id) || puCur.p, store.punchCache.get(puCur.p.id) || []);
});
function draw(el, p, list) {
  const today = store.thaiNow().date;
  const insp = store.canPunchInspect(p.id);
  const fixer = store.canPunchFix(p.id);
  const sum = R.punchSummary(list, today);
  const shown = list.filter((r) => matches(r, today)).sort(sorter(st.sort));
  // 1.0.38 เลือกหลายรายการ (ผู้ตรวจ) — เก็บเฉพาะที่ยังแสดงอยู่
  for (const id of st.sel) if (!shown.some((r) => r.id === id)) st.sel.delete(id);
  const whos = [...new Set(list.map((r) => r.assignee).filter(Boolean))];
  const cnt = { active: sum.open + sum.fixed, open: sum.open, fixed: sum.fixed, overdue: sum.overdue, closed: sum.closed, all: sum.total };
  const pct = sum.total ? Math.round((sum.closed / sum.total) * 100) : 0;
  const cats = [...new Set(list.map((r) => r.cat).filter(Boolean))];
  const ob = outboxPending({ type: 'punch', projectId: p.id });
  el.innerHTML = `
  ${ob.length ? `<section class="panel qc-ob pu-ob" aria-label="รายการที่รอส่ง">
    <header class="panel-head"><h2>${icon('clock')}รอส่ง (บันทึกตอนไม่มีสัญญาณ)</h2><span class="count">${ob.length}</span></header>
    <ul class="qc-req-list">${ob.map((x) => `<li><div class="qc-req-main"><b>${esc(x.opts?.label || x.input.data.title || '')}</b>
      <small class="muted">${x.input.data.location ? `${esc(x.input.data.location)} · ` : ''}${x.files?.length ? 'มีรูป · ' : ''}บันทึก ${esc(fmt.dateTime(x.at))}</small>
      ${x.error ? `<p class="qc-req-note t-issue">${icon('alert')}ส่งไม่สำเร็จ: ${esc(x.error)}</p>` : ''}</div>
      <div class="qc-req-acts"><button type="button" class="btn btn-sm" data-ob-send="${esc(x.id)}">${icon('send')}ส่งตอนนี้</button><button type="button" class="btn btn-sm btn-ghost" data-ob-del="${esc(x.id)}">${icon('x')}ทิ้ง</button></div></li>`).join('')}</ul>
  </section>` : ''}
  <section class="panel pu-head">
    <div class="pu-sum">
      <div><b class="num">${sum.open}</b><span>รอแก้ไข</span></div>
      <div><b class="num">${sum.fixed}</b><span>แก้แล้ว รอตรวจ</span></div>
      <div class="${sum.overdue ? 'is-bad' : ''}"><b class="num">${sum.overdue}</b><span>เกินกำหนด</span></div>
      <div><b class="num">${sum.closed}<small>/${sum.total}</small></b><span>ตรวจผ่านแล้ว</span></div>
    </div>
    <div class="pu-bar" role="img" aria-label="ปิดแล้ว ${pct}%"><i style="width:${pct}%"></i></div>
    <p class="muted pu-who">${insp ? 'คุณเพิ่ม แก้ไข และตรวจรายการได้' : fixer ? 'ผู้รับจ้าง: กดรายการแล้ว "แจ้งว่าแก้ไขแล้ว" พร้อมรูปหลังแก้ — ผู้ควบคุมงานจะตรวจและปิดรายการ' : 'ดูได้อย่างเดียว'}</p>
  </section>
  <div class="toolbar pu-bar2">
    <div class="chips" role="group" aria-label="สถานะ">${Object.entries(FILTERS).map(([k, l]) => `<button type="button" class="chip-btn ${st.status === k ? 'is-on' : ''}" aria-pressed="${st.status === k}" data-st="${k}">${l} <b class="num">${cnt[k]}</b></button>`).join('')}</div>
    <div class="pu-tools">
      <div class="seg seg-sm pu-views" role="group" aria-label="มุมมอง">${Object.entries(VIEWS).map(([k, [l, ic]]) => `<button type="button" data-view="${k}" class="${view === k ? 'is-on' : ''}" aria-pressed="${view === k}">${icon(ic)}${l}</button>`).join('')}</div>
      <label class="search">${icon('search')}<input type="search" value="${esc(st.q)}" placeholder="ค้นเลขที่ สิ่งที่ต้องแก้ ตำแหน่ง" aria-label="ค้นหารายการแก้ไขงาน"></label>
      ${cats.length > 1 ? `<select aria-label="หมวดงาน" data-cat><option value="">ทุกหมวด</option>${cats.map((c) => `<option ${st.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
      ${whos.length > 1 ? `<select aria-label="ผู้รับผิดชอบ" data-who><option value="">ทุกผู้รับผิดชอบ</option>${whos.map((c) => `<option ${st.who === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>` : ''}
      ${list.length > 1 ? `<select aria-label="เรียงตาม" data-sort>${Object.entries(SORTS).map(([k, l]) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>เรียง: ${l}</option>`).join('')}</select>` : ''}
      ${list.length ? menu({ label: 'พิมพ์/ส่งออก', icon: 'print', btnCls: 'btn', title: 'พิมพ์หรือส่งออกรายการที่แสดงอยู่', items: [
        { label: 'พิมพ์รายการ (ตาราง)', sub: 'ใบรายการพร้อมช่องลงชื่อ', icon: 'print', act: 'print' },
        { label: 'พิมพ์พร้อมรูปก่อน/หลังแก้', sub: 'เหมาะแนบรายงานตรวจรับ', icon: 'image', act: 'print-ph' },
        { label: 'ส่งออก Excel', icon: 'download', act: 'xlsx' },
      ] }) : ''}
      ${insp ? `<label class="btn pu-snap" title="ถ่ายรูปจุดที่ต้องแก้ก่อน แล้วค่อยกรอกรายละเอียด">${icon('image')}ถ่ายรูปแล้วจด<input type="file" accept="image/*" capture="environment" data-snap hidden></label><button type="button" class="btn pu-paste" data-act="paste" title="วางหลายรายการจาก Excel หรือ LINE ทีเดียว">${icon('copy')}วางหลายรายการ</button><button type="button" class="btn btn-primary" data-act="new">${icon('plus')}เพิ่มรายการ</button>` : ''}
    </div>
  </div>
  ${view !== 'list' && (list.length || view === 'plan') ? '<div class="pu-alt" aria-live="polite"></div>' : !list.length ? `<section class="panel">${emptyState({ ic: 'flag', title: 'ยังไม่มีรายการแก้ไขงาน', text: insp ? 'จดสิ่งที่ผู้รับจ้างต้องแก้ไขระหว่างตรวจงาน พร้อมรูปและตำแหน่ง — ผู้รับจ้างเห็นทันทีและแจ้งกลับเมื่อแก้เสร็จ' : 'เมื่อผู้ควบคุมงานจดรายการที่ต้องแก้ไข จะแสดงที่นี่' })}</section>`
    : !shown.length ? `<section class="panel">${emptyState({ ic: 'search', title: 'ไม่พบรายการตามเงื่อนไข', text: 'ลองเลือกสถานะอื่นหรือล้างคำค้น' })}</section>`
      : `${insp ? `<div class="pu-bulk" ${st.sel.size ? '' : 'hidden'} role="region" aria-label="ทำกับรายการที่เลือก">
          <b>เลือก <span class="num">${st.sel.size}</span> รายการ</b>
          <button type="button" class="btn btn-sm btn-primary" data-bulk="close">${icon('check')}ตรวจผ่าน/ปิดทั้งหมด</button>
          <label class="pu-bdue"><span>เลื่อนกำหนดเสร็จเป็น</span><input type="date" data-bulk-due></label>
          <button type="button" class="btn btn-sm" data-bulk="due">${icon('calendar')}เลื่อนกำหนด</button>
          <button type="button" class="btn btn-sm btn-ghost" data-bulk="clear">${icon('x')}ยกเลิกการเลือก</button>
        </div>
        <label class="check pu-all"><input type="checkbox" data-selall ${st.sel.size && st.sel.size === shown.length ? 'checked' : ''}>เลือกทั้งหมดที่แสดง (${shown.length})</label>` : ''}
      <ul class="pu-list ${insp ? 'has-sel' : ''}">${shown.map((r, i) => {
        const late = r.status !== 'closed' && r.due && r.due < today;
        // 1.0.39 เรียงตามตำแหน่ง → แบ่งกลุ่มตามตำแหน่ง
        const grp = st.sort === 'loc' && (i === 0 || (shown[i - 1].location || '') !== (r.location || '')) ? `<li class="pu-grp" role="presentation"><span>${icon('pin')}${esc(r.location || 'ไม่ระบุตำแหน่ง')}</span><b class="num">${shown.filter((x) => (x.location || '') === (r.location || '')).length}</b></li>` : '';
        return `${grp}<li>${insp ? `<label class="pu-chk" title="เลือก ${noTxt(r)}"><input type="checkbox" data-sel="${esc(r.id)}" ${st.sel.has(r.id) ? 'checked' : ''} aria-label="เลือก ${noTxt(r)} ${esc(r.title)}"></label>` : ''}<button type="button" class="pu-row" data-id="${esc(r.id)}">
          <span class="pu-no num">${noTxt(r)}</span>
          <span class="pu-main"><b>${esc(r.title)}</b><small class="muted">${[r.location, r.cat].filter(Boolean).map(esc).join(' · ')}</small></span>
          <span class="pu-meta">${r.priority !== 'normal' ? `<span class="tag tag-${PRI_TONE[r.priority] || ''}">${esc(R.PUNCH_PRIORITY[r.priority] || '')}</span>` : ''}
            ${r.due ? `<span class="pu-due ${late ? 'is-late' : ''}">${icon('clock')}${late ? 'เลยกำหนด ' : 'กำหนด '}${esc(fmt.date(r.due))}</span>` : ''}
            ${r.photo || r.fixPhoto ? `<span class="pu-ph" title="มีรูป">${icon('image')}</span>` : ''}
            <span class="chip chip-${TONE[r.status] || 'warn'}">${esc(R.PUNCH_STATUS[r.status] || '')}</span></span>
        </button></li>`;
      }).join('')}</ul>`}`;

  el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => { st.status = b.dataset.st; draw(el, p, list); }));
  const qi = el.querySelector('.pu-bar2 input[type="search"]');
  qi?.addEventListener('input', () => { st.q = qi.value; const pos = qi.selectionStart; draw(el, p, list); const n = el.querySelector('.pu-bar2 input[type="search"]'); n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* ไม่รองรับ */ } });
  el.querySelector('[data-cat]')?.addEventListener('change', (e) => { st.cat = e.target.value; draw(el, p, list); });
  el.querySelector('[data-who]')?.addEventListener('change', (e) => { st.who = e.target.value; draw(el, p, list); });
  el.querySelector('[data-sort]')?.addEventListener('change', (e) => { st.sort = e.target.value; draw(el, p, list); });
  // 1.0.38 เลือกหลายรายการ → ปิด/เลื่อนกำหนดพร้อมกัน (แบบ Linear)
  const bulk = el.querySelector('.pu-bulk');
  const syncBulk = () => { if (!bulk) return; bulk.hidden = !st.sel.size; bulk.querySelector('.num').textContent = st.sel.size; const all = el.querySelector('[data-selall]'); if (all) { all.checked = st.sel.size === shown.length; all.indeterminate = st.sel.size > 0 && st.sel.size < shown.length; } };
  el.querySelectorAll('[data-sel]').forEach((c) => c.addEventListener('change', () => { if (c.checked) st.sel.add(c.dataset.sel); else st.sel.delete(c.dataset.sel); syncBulk(); }));
  el.querySelector('[data-selall]')?.addEventListener('change', (e) => { st.sel = new Set(e.target.checked ? shown.map((r) => r.id) : []); el.querySelectorAll('[data-sel]').forEach((c) => { c.checked = e.target.checked; }); syncBulk(); });
  syncBulk();
  bulk?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bulk]');
    if (!b) return;
    if (b.dataset.bulk === 'clear') { st.sel.clear(); draw(el, p, list); return; }
    const picked = list.filter((r) => st.sel.has(r.id));
    let todo, make, msg;
    if (b.dataset.bulk === 'close') {
      todo = picked.filter((r) => r.status !== 'closed');
      make = (r) => ({ id: r.id, act: 'close', updatedAt: r.updatedAt });
      msg = (n) => `ตรวจผ่าน/ปิด ${n} รายการแล้ว`;
    } else {
      const due = bulk.querySelector('[data-bulk-due]').value;
      if (!due) { toast('เลือกวันที่กำหนดเสร็จใหม่ก่อน', 'bad'); bulk.querySelector('[data-bulk-due]').focus(); return; }
      todo = picked.filter((r) => r.status !== 'closed');
      make = (r) => ({ id: r.id, act: 'edit', updatedAt: r.updatedAt, title: r.title, location: r.location, cat: r.cat, priority: r.priority, due, assignee: r.assignee, note: r.note });
      msg = (n) => `เลื่อนกำหนดเสร็จ ${n} รายการเป็น ${fmt.date(due)} แล้ว`;
    }
    if (!todo.length) { toast('รายการที่เลือกปิดแล้วทั้งหมด', 'info'); return; }
    setBusy(b, true, `กำลังบันทึก ${todo.length} รายการ…`);
    let done = 0; const bad = [];
    for (const r of todo) {
      try { await store.punchSave(p.id, make(r)); done++; } catch (err) { bad.push(`${noTxt(r)}: ${err.message}`); }
    }
    st.sel.clear();
    if (done) toast(msg(done), 'ok');
    if (bad.length) toast(`ทำไม่สำเร็จ ${bad.length} รายการ — ${bad[0]}`, 'bad', 8000);
    draw(el, p, store.punchCache.get(p.id) || list);
  });
  const refresh = (next) => draw(el, p, next || store.punchCache.get(p.id) || []);
  el.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; try { localStorage.setItem('pt.punch.view', view); } catch { /* ไม่เป็นไร */ } draw(el, p, store.punchCache.get(p.id) || list); }));
  const alt = el.querySelector('.pu-alt');
  if (alt) {
    alt.innerHTML = '<div class="skel"></div>';
    loadViews().then((m) => {
      if (!alt.isConnected) return;
      const opts = { openItem: (r) => openItem(p, r, refresh), newAt: (pre) => editItem(p, null, refresh, pre), refresh: () => refresh() };
      if (view === 'plan') m.drawPlan(alt, p, shown, list, opts);
      // บอร์ด: ตัวกรอง "ยังไม่ปิด" (ค่าเริ่มต้น) ยังแสดงคอลัมน์ตรวจผ่านแล้ว เพื่อเห็นภาพรวมครบ 3 ช่อง
      else m.drawBoard(alt, p, st.status === 'active' ? list.filter((r) => matches(r, today, 'all')).sort(sorter(st.sort)) : shown, opts);
    }).catch(() => { alt.innerHTML = '<p class="muted">เปิดมุมมองนี้ไม่ได้ — รีเฟรชหน้าแล้วลองใหม่</p>'; });
  }
  el.querySelector('[data-act="new"]')?.addEventListener('click', () => editItem(p, null, refresh));
  // 1.0.45 รายการที่รอส่ง
  puCur = { el, p };
  el.dataset.obTab = `punch:${p.id}`;
  el.querySelectorAll('.pu-ob [data-ob-send]').forEach((b) => b.addEventListener('click', async () => {
    setBusy(b, true, 'กำลังส่ง…');
    const res = await outboxFlush({ only: b.dataset.obSend });
    if (res.sent) toast('ส่งรายการแก้ไขงานแล้ว');
    else if (res.offline) toast('ยังไม่มีสัญญาณ — ลองใหม่เมื่อมีสัญญาณ (ระบบจะส่งให้เองด้วย)', 'bad', 6000);
    else toast(outboxPending({ type: 'punch' }).find((x) => x.id === b.dataset.obSend)?.error || 'ส่งไม่สำเร็จ', 'bad', 8000);
    if (el.isConnected) refresh();
  }));
  el.querySelectorAll('.pu-ob [data-ob-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ทิ้งรายการที่รอส่ง', message: 'รายการนี้ยังไม่ถูกส่ง — ทิ้งเลยหรือไม่?', ok: 'ทิ้งรายการ', danger: true }))) return;
    await outboxDrop(b.dataset.obDel);
    if (el.isConnected) refresh();
  }));
  el.querySelector('[data-act="paste"]')?.addEventListener('click', () => pasteItems(p, refresh));
  // 1.0.39 ถ่ายรูปก่อนแล้วจด (แนวคิด photo-first ของ Fieldwire): รูปใส่ช่อง "รูปก่อนแก้" ให้เลย พร้อมปุ่มวาดบนรูป
  el.querySelector('[data-snap]')?.addEventListener('change', (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) editItem(p, null, refresh, { file: f }); });
  el.querySelector('[data-act="print"]')?.addEventListener('click', () => printList(p, shown.length ? shown : list));
  el.querySelector('[data-act="print-ph"]')?.addEventListener('click', () => printList(p, shown.length ? shown : list, { photos: true }));
  el.querySelector('[data-act="xlsx"]')?.addEventListener('click', () => exportXlsx(p, shown.length ? shown : list));
  el.querySelectorAll('.pu-row').forEach((b) => b.addEventListener('click', () => {
    const r = list.find((x) => x.id === b.dataset.id);
    if (r) openItem(p, r, refresh);
  }));
}

/** อัปโหลดรูปจากช่องเลือกไฟล์ (ถ้ามี) → รหัสไฟล์ */
async function photoFrom(p, input, note) {
  const f = input?._marked || input?.files?.[0];
  if (!f) return undefined;
  const rec = await store.uploadPunchPhoto(p.id, f, note);
  return rec.id;
}

function photoField(name, label) {
  return `<div class="field pu-file"><label><span>${label}</span><input type="file" name="${name}" accept="image/*" capture="environment" data-mkable></label>
    <div class="pu-mk" hidden><img alt="ตัวอย่างรูปที่เลือก"><button type="button" class="btn btn-sm" data-mk>${icon('edit')}วาด/ทำเครื่องหมายบนรูป</button></div></div>`;
}

/** 1.0.38 หลังเลือกรูป: แสดงตัวอย่าง + ปุ่มวาดลูกศร/วงกลม/ข้อความบนรูป (เครื่องมือมาร์คเดียวกับรายงานประจำวัน) */
function wireMarkup(root) {
  root.querySelectorAll('input[data-mkable]').forEach((inp) => {
    const box = inp.closest('.pu-file').querySelector('.pu-mk');
    const img = box.querySelector('img');
    const show = (f) => { if (img.dataset.url) URL.revokeObjectURL(img.dataset.url); img.dataset.url = f ? URL.createObjectURL(f) : ''; img.src = img.dataset.url; box.hidden = !f; };
    inp.addEventListener('change', () => { inp._marked = null; const f = inp.files?.[0]; show(f && /^image\//.test(f.type) ? f : null); });
    box.querySelector('[data-mk]').addEventListener('click', async () => {
      const src = inp._marked || inp.files?.[0];
      if (!src) return;
      try {
        if (!window.PTAnnotate) throw new Error('เปิดเครื่องมือวาดไม่ได้ — รีเฟรชหน้าแล้วลองใหม่');
        const out = await window.PTAnnotate.annotateFile(src, { title: 'วาด/ทำเครื่องหมายบนรูป (ลูกศร วงกลม ข้อความ)' });
        if (out && out !== src) { inp._marked = out; show(out); toast('ใช้รูปที่วาดแล้ว — จะอัปโหลดเมื่อบันทึก'); }
      } catch (e) { toast(e.message || 'เปิดรูปไม่ได้', 'bad'); }
    });
  });
}

// 1.0.46 สิ่งที่พบบ่อยตามหมวดงาน (กดใส่ชื่อรายการ) + ชื่อที่โครงการนี้ใช้บ่อย — ผู้ตรวจไม่ต้องพิมพ์ประโยคเดิมซ้ำ
export const PUNCH_COMMON = {
  'งานโครงสร้าง': ['ผิวคอนกรีตเป็นโพรง', 'คอนกรีตแตกร้าว', 'ระยะหุ้มเหล็กเสริมไม่พอ', 'เหล็กเสริมโผล่/เป็นสนิม', 'แบบหล่อไม่ได้ดิ่ง/โก่ง'],
  'งานสถาปัตยกรรม': ['ผนังฉาบแตกร้าว', 'กระเบื้องร่อน/โก่ง', 'สีไม่เรียบ/ด่าง', 'ยาแนวไม่เรียบร้อย', 'ประตู/หน้าต่างปิดไม่สนิท'],
  'งานระบบไฟฟ้า': ['สายไฟไม่ร้อยท่อ', 'ไม่ได้ต่อสายดิน', 'เต้ารับ/สวิตช์ไม่ได้ระดับ', 'ป้ายวงจรในตู้ไฟไม่ครบ'],
  'งานประปา/สุขาภิบาล': ['ท่อรั่วซึม', 'พื้นลาดเอียงไม่พอ น้ำขัง', 'สุขภัณฑ์ยึดไม่แน่น'],
  'งานระบบปรับอากาศ': ['ท่อน้ำทิ้งแอร์รั่ว', 'ฉนวนหุ้มท่อขาด/ไม่ครบ'],
  'งานถนน/ภายนอกอาคาร': ['ผิวถนนแตก/ทรุด', 'รางระบายน้ำอุดตัน', 'ขอบคันหินแตก'],
  'ความปลอดภัย': ['ไม่สวมหมวกนิรภัย', 'ไม่ใช้เข็มขัดนิรภัยเมื่อทำงานบนที่สูง', 'นั่งร้านไม่สมบูรณ์ (ราวกันตก/แผ่นพื้น)', 'ช่องเปิดไม่มีราวกันตก/ฝาปิด', 'สายไฟชั่วคราวชำรุด/วางบนพื้นเปียก', 'ไม่มีป้ายเตือน/แผงกั้นพื้นที่อันตราย', 'ถังดับเพลิงไม่พร้อมใช้'],
};
export function punchSuggest(list, cat, max = 7) {
  const cnt = new Map();
  for (const x of list || []) {
    if (!x || (cat && x.cat !== cat)) continue;
    const t = String(x.title || '').trim().replace(/\s+(ชั้น|เสา|แนว|ห้อง|บริเวณ|อาคาร|รอบ|ตำแหน่ง)\s*\S*.*$/, '').trim();
    if (t && t.length <= 60) cnt.set(t, (cnt.get(t) || 0) + 1);
  }
  const used = [...cnt.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 3);
  const out = [];
  for (const t of [...used, ...(PUNCH_COMMON[cat] || [])]) if (!out.includes(t)) out.push(t);
  return out.slice(0, max);
}

function editItem(p, r, refresh, pre = null) {
  const isNew = !r;
  const v = r || { title: String(pre?.title || ''), location: String(pre?.location || ''), cat: pre?.cat || '', priority: pre?.priority || 'normal', due: '', assignee: pre?.assignee ?? (p.contractor || ''), note: String(pre?.note || '') };
  const R2 = globalThis.PTRules;
  let pin = r ? r.pin || null : R2.cleanPin(pre?.pin);
  const m = openModal({
    title: isNew ? 'เพิ่มรายการแก้ไขงาน' : `แก้ไขรายการ ${noTxt(r)}`,
    body: `<form class="form-grid pu-form" novalidate>
      <label class="field span-2"><span>สิ่งที่ต้องแก้ไข <em>*</em></span><input name="title" value="${esc(v.title)}" maxlength="200" required placeholder="เช่น ผิวคอนกรีตเป็นโพรง เสา C3" autofocus></label>
      ${isNew ? '<div class="qr-chips pu-common span-2" role="group" aria-label="สิ่งที่พบบ่อยในหมวดนี้ — กดเพื่อใส่ชื่อรายการ"></div>' : ''}
      <label class="field"><span>ตำแหน่ง</span><input name="location" value="${esc(v.location)}" maxlength="200" placeholder="เช่น อาคาร A ชั้น 2 แนว 3/C"></label>
      <label class="field"><span>หมวดงาน</span><select name="cat">${R.PUNCH_CATS.map((c) => `<option ${v.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <div class="field"><span>ความเร่งด่วน</span><div class="seg" role="radiogroup" aria-label="ความเร่งด่วน">${Object.entries(R.PUNCH_PRIORITY).map(([k, l]) => `<label><input type="radio" name="priority" value="${k}" ${v.priority === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field"><label><span>แก้ให้เสร็จภายใน</span><input type="date" name="due" value="${esc(v.due)}"></label>
        <span class="due-chips" role="group" aria-label="กำหนดเร็ว">${[[3, '+3 วัน'], [7, '+7 วัน'], [14, '+14 วัน'], [30, '+30 วัน']].map(([n, l]) => `<button type="button" class="chip-btn" data-due="${n}">${l}</button>`).join('')}</span></div>
      <label class="field"><span>ผู้รับผิดชอบ</span><input name="assignee" value="${esc(v.assignee)}" maxlength="120" placeholder="เช่น ผู้รับจ้าง / ชื่อช่าง"></label>
      ${photoField('photo', v.photo ? 'เปลี่ยนรูปก่อนแก้' : 'รูปก่อนแก้ (ถ่ายจากมือถือได้)')}
      <p class="field span-2 pu-pinf" ${pin ? '' : 'hidden'}>${icon('pin')}<span>ปักหมุดบนแบบแปลนแล้ว</span> <label class="check"><input type="checkbox" name="nopin">เอาหมุดออก</label></p>
      <label class="field span-2"><span>รายละเอียด/วิธีแก้ที่ต้องการ</span><textarea name="note" rows="3" maxlength="2000" placeholder="เช่น สกัดส่วนที่เป็นโพรงออก แล้วซ่อมด้วยนอนชริงค์เกราต์">${esc(v.note)}</textarea></label>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('check')}${isNew ? 'เพิ่มรายการ' : 'บันทึก'}</button>`,
  });
  const form = m.el.querySelector('form');
  wireMarkup(form);
  if (pre?.file instanceof File) {
    try { const dt = new DataTransfer(); dt.items.add(pre.file); form.elements.photo.files = dt.files; form.elements.photo.dispatchEvent(new Event('change')); } catch { /* เบราว์เซอร์เก่า: เลือกรูปเองอีกครั้ง */ }
  }
  // 1.0.46 สิ่งที่พบบ่อยตามหมวดงานที่เลือก
  const common = form.querySelector('.pu-common');
  if (common) {
    const draw = () => {
      const xs = punchSuggest(store.punchCache.get(p.id) || [], form.elements.cat.value);
      common.hidden = !xs.length;
      common.innerHTML = xs.map((t) => `<button type="button" class="qr-chip">${esc(t)}</button>`).join('');
    };
    draw();
    form.elements.cat.addEventListener('change', draw);
    common.addEventListener('click', (e) => {
      const b = e.target.closest('.qr-chip');
      if (!b) return;
      const ti = form.elements.title;
      const cur = ti.value.trim();
      // ขึ้นต้นด้วยข้อความจากชิปอยู่แล้ว → แทนส่วนนั้น (คงตำแหน่งที่พิมพ์ต่อท้าย เช่น "… เสา C3") · ว่าง → ใส่เลย · อื่น ๆ → ใส่ไว้หน้า
      const known = [...new Set([...[...common.querySelectorAll('.qr-chip')].map((x) => x.textContent), ...Object.values(PUNCH_COMMON).flat()])].sort((x, y) => y.length - x.length);
      const head = known.find((k) => cur === k || cur.startsWith(`${k} `));
      ti.value = (!cur ? b.textContent : head ? `${b.textContent}${cur.slice(head.length)}` : `${b.textContent} ${cur}`).slice(0, 200);
      ti.dispatchEvent(new Event('input', { bubbles: true }));
      ti.focus({ preventScroll: true });
      try { ti.setSelectionRange(ti.value.length, ti.value.length); } catch { /* ไม่รองรับ */ }
    });
  }
  form.querySelectorAll('[data-due]').forEach((b) => b.addEventListener('click', () => {
    const d = new Date(`${store.thaiNow().date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + +b.dataset.due);
    form.elements.due.value = d.toISOString().slice(0, 10);
  }));
  m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
    const f = form.elements;
    if (!f.title.value.trim()) { fieldError(f.title, 'ใส่สิ่งที่ต้องแก้ไข'); return; }
    setBusy(e.currentTarget, true, 'กำลังบันทึก…');
    // 1.0.45 ไม่มีสัญญาณ: รายการใหม่เก็บไว้ในเครื่อง (พร้อมรูป) ส่งเองเมื่อมีสัญญาณ
    const pf = f.photo?._marked || f.photo?.files?.[0] || null;
    const base = () => ({ title: f.title.value, location: f.location.value, cat: f.cat.value, priority: form.querySelector('[name="priority"]:checked')?.value || 'normal', due: f.due.value, assignee: f.assignee.value, note: f.note.value, ...(isNew && pin && !f.nopin?.checked ? { pin } : {}) });
    const keep = async (why) => { await queuePunch(p.id, base(), pf, `รายการแก้ไขงาน: ${f.title.value.trim()}`); m.close(); toast(`${why} — เก็บรายการไว้ในเครื่องแล้ว${pf ? ' (พร้อมรูป)' : ''} ระบบจะส่งให้เองเมื่อมีสัญญาณ`, 'info', 7000); refresh(); };
    if (isNew && isDeviceOffline()) { await keep('ไม่มีสัญญาณ'); return; }
    try {
      const photo = await photoFrom(p, f.photo, `รายการแก้ไขงาน: ${f.title.value.trim()}`);
      const item = {
        ...(r ? { id: r.id, act: 'edit', updatedAt: r.updatedAt } : {}),
        title: f.title.value, location: f.location.value, cat: f.cat.value, priority: form.querySelector('[name="priority"]:checked')?.value || 'normal',
        due: f.due.value, assignee: f.assignee.value, note: f.note.value, ...(photo !== undefined ? { photo } : {}),
        ...(f.nopin?.checked ? { pin: null } : isNew && pin ? { pin } : {}),
      };
      const rec = await store.punchSave(p.id, item);
      m.close();
      toast(isNew ? `เพิ่มรายการ ${noTxt(rec)} แล้ว` : `บันทึกรายการ ${noTxt(rec)} แล้ว`);
      refresh();
    } catch (err) {
      if (isNew && isOfflineError(err)) { await keep('สัญญาณหลุด'); return; }
      toast(err.message || 'บันทึกไม่สำเร็จ', 'bad', 6000); setBusy(e.currentTarget, false);
    }
  });
}

function openItem(p, r, refresh, opts = {}) {
  const insp = store.canPunchInspect(p.id);
  const fixer = store.canPunchFix(p.id);
  const acts = [];
  if (r.status === 'open' && fixer) acts.push(`<button type="button" class="btn btn-primary" data-a="fix">${icon('check')}แจ้งว่าแก้ไขแล้ว</button>`);
  if (r.status === 'fixed' && insp) acts.push(`<button type="button" class="btn btn-primary" data-a="close">${icon('check')}ตรวจผ่าน</button>`, `<button type="button" class="btn" data-a="reopen">${icon('refresh')}ให้แก้ใหม่</button>`);
  if (r.status === 'open' && insp) acts.push(`<button type="button" class="btn" data-a="close">${icon('check')}ปิดรายการ</button>`);
  if (r.status === 'closed' && insp) acts.push(`<button type="button" class="btn" data-a="reopen">${icon('refresh')}เปิดใหม่</button>`);
  acts.push(`<button type="button" class="btn btn-ghost" data-a="share" title="ส่งลิงก์รายการนี้ทาง LINE/Teams/อีเมล">${icon('share')}ส่งลิงก์</button>`);
  if (insp) acts.push(`<button type="button" class="btn btn-ghost" data-a="dup" title="สร้างรายการใหม่จากรายการนี้ (เช่น จุดเดียวกันชั้นอื่น)">${icon('copy')}ทำสำเนา</button>`, `<button type="button" class="btn btn-ghost" data-a="edit">${icon('edit')}แก้ไข</button>`, `<button type="button" class="btn btn-ghost pu-del" data-a="del">${icon('trash')}ลบ</button>`);
  const today = store.thaiNow().date;
  const late = r.status !== 'closed' && r.due && r.due < today;
  const m = openModal({
    title: `รายการแก้ไขงาน ${noTxt(r)}`, size: 'lg',
    body: `<div class="pu-detail">
      <p class="pu-title"><b>${esc(r.title)}</b> <span class="chip chip-${TONE[r.status] || 'warn'}">${esc(R.PUNCH_STATUS[r.status] || '')}</span></p>
      <dl class="pu-dl">
        ${r.location ? `<div><dt>ตำแหน่ง</dt><dd>${esc(r.location)}</dd></div>` : ''}
        <div><dt>หมวดงาน</dt><dd>${esc(r.cat || '-')}</dd></div>
        <div><dt>ความเร่งด่วน</dt><dd>${esc(R.PUNCH_PRIORITY[r.priority] || '')}</dd></div>
        <div><dt>กำหนดแก้เสร็จ</dt><dd class="${late ? 'is-late' : ''}">${r.due ? esc(fmt.date(r.due)) + (late ? ' (เลยกำหนด)' : '') : '-'}</dd></div>
        ${r.assignee ? `<div><dt>ผู้รับผิดชอบ</dt><dd>${esc(r.assignee)}</dd></div>` : ''}
        <div><dt>จดโดย</dt><dd>${esc(r.createdBy)} · ${esc(fmt.dateTime(r.createdAt))}</dd></div>
      </dl>
      ${r.note ? `<p class="pu-note">${esc(r.note)}</p>` : ''}
      <div class="pu-photos">
        <figure><figcaption>ก่อนแก้</figcaption>${r.photo ? `<button type="button" class="pu-img" data-ph="${esc(r.photo)}" aria-label="ดูรูปก่อนแก้"><span class="spin"></span></button>` : '<p class="muted">ไม่มีรูป</p>'}</figure>
        <figure><figcaption>หลังแก้</figcaption>${r.fixPhoto ? `<button type="button" class="pu-img" data-ph="${esc(r.fixPhoto)}" aria-label="ดูรูปหลังแก้"><span class="spin"></span></button>` : `<p class="muted">${r.status === 'open' ? 'รอผู้รับจ้างแจ้งแก้' : 'ไม่มีรูป'}</p>`}</figure>
      </div>
      ${r.fixNote ? `<p class="pu-fix"><b>การแก้ไข:</b> ${esc(r.fixNote)}</p>` : ''}
      ${r.pin ? `<figure class="pu-onplan"><div data-pinprev></div><button type="button" class="link-btn" data-a="onplan">${icon('pin')}เปิดในมุมมองแบบแปลน</button></figure>` : ''}
      ${fixer ? `<div class="pu-cmt"><label class="field"><span>ความเห็น/สอบถาม <small class="muted">อีกฝ่ายได้รับอีเมล</small></span><textarea rows="2" maxlength="500" data-cmt placeholder="เช่น ขอเลื่อนเป็นวันศุกร์ เพราะรอวัสดุ"></textarea></label><button type="button" class="btn btn-sm" data-a="comment">${icon('send')}ส่งความเห็น</button></div>` : ''}
      <h3 class="sub-h">ประวัติ</h3>
      <ol class="pu-hist">${(r.history || []).slice().reverse().map((h) => `<li><b>${esc(R.PUNCH_ACTS[h.act] || h.act)}</b> — ${esc(h.by)} · <span class="muted">${esc(fmt.dateTime(h.at))}</span>${h.note ? `<br><span>${esc(h.note)}</span>` : ''}</li>`).join('')}</ol>
    </div>`,
    footer: acts.length ? acts.join('') : '<button type="button" class="btn" data-close>ปิด</button>',
  });
  if (r.pin) loadViews().then((v) => { const d = m.el.querySelector('[data-pinprev]'); if (d) v.pinPreview(d, p, r); }).catch(() => {});
  // รูปก่อน/หลังแก้
  m.el.querySelectorAll('.pu-img').forEach(async (b) => {
    const rec = store.data.files.find((f) => f.id === b.dataset.ph);
    if (!rec) { b.outerHTML = '<p class="muted">รูปถูกลบไปแล้ว</p>'; return; }
    const item = { f: rec, date: String(rec.uploadedAt || '').slice(0, 10), src: 'punch', caption: `${noTxt(r)} ${b.getAttribute('aria-label').replace('ดู', '')}`, href: `#/p/${encodeURIComponent(p.id)}/punch` };
    b.addEventListener('click', () => openViewer([item], 0, b));
    const url = await store.photoSrc(rec, { max: 900 }).catch(() => '');
    if (b.isConnected) b.innerHTML = url ? `<img src="${esc(url)}" alt="">` : `<span class="muted">${icon('image')} เปิดรูปไม่ได้</span>`;
  });
  const done = (msg, act) => { m.close(); toast(msg); refresh(); if (act !== 'comment') advance(); };
  const save = async (btn, item, msg) => {
    setBusy(btn, true, 'กำลังบันทึก…');
    try { const rec = await store.punchSave(p.id, { id: r.id, updatedAt: r.updatedAt, ...item }); done(msg.replace('{no}', noTxt(rec)), item.act); } catch (e) {
      if (store.cloud && isOfflineError(e) && item.act === 'fix') { await queuePunch(p.id, { id: r.id, ...item }, null, '', { label: `แจ้งแก้ ${noTxt(r)} ${r.title}` }); m.close(); toast(`สัญญาณหลุด — เก็บการแจ้งแก้ ${noTxt(r)} ไว้ในเครื่องแล้ว ระบบจะส่งให้เองเมื่อมีสัญญาณ`, 'info', 7000); refresh(); return; } toast(e.message || 'บันทึกไม่สำเร็จ', 'bad', 6000); setBusy(btn, false); }
  };
  m.el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.a;
    if (a === 'share') { shareLink({ title: `รายการแก้ไขงาน ${noTxt(r)}`, text: `${p.code || p.name} · รายการแก้ไขงาน ${noTxt(r)} ${r.title}${r.location ? ` (${r.location})` : ''} — ${R.PUNCH_STATUS[r.status] || ''}`, hash: `#/p/${encodeURIComponent(p.id)}/punch/${encodeURIComponent(r.id)}` }); return; }
    if (a === 'onplan') { m.close(); const v2 = await loadViews(); v2.showOnPlan(p.id, r.pin.f); view = 'plan'; refresh(); return; }
    if (a === 'edit') { m.close(); editItem(p, r, refresh); return; }
    if (a === 'dup') { m.close(); editItem(p, null, refresh, { title: r.title, location: r.location, cat: r.cat, priority: r.priority, assignee: r.assignee, note: r.note }); return; }
    if (a === 'comment') {
      const ta = m.el.querySelector('[data-cmt]');
      if (!ta.value.trim()) { toast('พิมพ์ความเห็น', 'bad'); ta.focus(); return; }
      save(b, { act: 'comment', msg: ta.value }, 'ส่งความเห็นใน {no} แล้ว');
      return;
    }
    if (a === 'close') { save(b, { act: 'close' }, 'ตรวจผ่าน {no} แล้ว'); return; }
    if (a === 'del') {
      // 1.0.37 ลบแบบเลิกทำได้ 6 วินาที
      m.close();
      const row = document.querySelector(`.pu-row[data-id="${CSS.escape(r.id)}"]`)?.closest('li');
      undoable({
        message: `ลบรายการ ${noTxt(r)} แล้ว`,
        hide: () => { if (row) row.hidden = true; },
        restore: () => { if (row) row.hidden = false; },
        commit: async () => { await store.punchDelete(p.id, r.id); if (row?.isConnected) refresh(); },
      });
      return;
    }
    if (a === 'reopen') {
      const box = m.el.querySelector('.modal-foot');
      box.innerHTML = `<label class="field pu-reason"><span>เหตุผลที่ให้แก้ใหม่ <em>*</em></span><textarea rows="2" maxlength="500" placeholder="เช่น ยังเห็นรอยร้าวที่มุมเสา"></textarea></label><button type="button" class="btn btn-primary" data-go>${icon('refresh')}ส่งกลับให้แก้ใหม่</button>`;
      const ta = box.querySelector('textarea'); ta.focus();
      attachQuickReplies(ta, ['reopen']);
      box.querySelector('[data-go]').addEventListener('click', (e) => { if (!ta.value.trim()) { toast('ใส่เหตุผลที่ให้แก้ใหม่', 'bad'); ta.focus(); return; } rememberReply('reopen', ta.value); save(e.currentTarget, { act: 'reopen', msg: ta.value }, 'ส่ง {no} กลับให้แก้ใหม่แล้ว'); });
      return;
    }
    if (a === 'fix') {
      const box = m.el.querySelector('.modal-foot');
      box.innerHTML = `<div class="pu-fixform">${photoField('fixPhoto', 'รูปหลังแก้')}<label class="field"><span>แก้ไขอย่างไร</span><textarea rows="2" maxlength="1000" placeholder="เช่น สกัดและซ่อมด้วยนอนชริงค์เกราต์แล้ว"></textarea></label></div><button type="button" class="btn btn-primary" data-go>${icon('send')}แจ้งว่าแก้ไขแล้ว</button>`;
      const ta = box.querySelector('textarea');
      wireMarkup(box);
      attachQuickReplies(ta, ['fix']);
      box.querySelector('[data-go]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const fileIn = box.querySelector('input[type="file"]');
        if (!ta.value.trim() && !fileIn.files.length) { toast('ใส่รูปหลังแก้หรือรายละเอียดการแก้ไข อย่างน้อย 1 อย่าง', 'bad'); ta.focus(); return; }
        setBusy(btn, true, 'กำลังส่ง…');
        // 1.0.46 ไม่มีสัญญาณ (แก้งานในชั้นใต้ดิน): เก็บการแจ้งแก้ + รูปหลังแก้ไว้ในเครื่อง ส่งเองเมื่อมีสัญญาณ
        const keepFix = async (why) => {
          await queuePunch(p.id, { id: r.id, act: 'fix', fixNote: ta.value }, fileIn._marked || fileIn.files?.[0] || null, `รายการแก้ไขงาน ${noTxt(r)} หลังแก้`, { photoField: 'fixPhoto', label: `แจ้งแก้ ${noTxt(r)} ${r.title}` });
          rememberReply('fix', ta.value);
          m.close(); toast(`${why} — เก็บการแจ้งแก้ ${noTxt(r)} ไว้ในเครื่องแล้ว ระบบจะส่งให้เองเมื่อมีสัญญาณ`, 'info', 7000); refresh();
        };
        if (store.cloud && isDeviceOffline()) { await keepFix('ไม่มีสัญญาณ'); return; }
        try {
          const fixPhoto = await photoFrom(p, fileIn, `รายการแก้ไขงาน ${noTxt(r)} หลังแก้`);
          setBusy(btn, false);
          rememberReply('fix', ta.value);
          save(btn, { act: 'fix', fixNote: ta.value, ...(fixPhoto !== undefined ? { fixPhoto } : {}) }, 'แจ้งแก้ {no} แล้ว — รอผู้ควบคุมงานตรวจ');
        } catch (err) {
          if (store.cloud && isOfflineError(err)) { await keepFix('สัญญาณหลุด'); return; }
          toast(err.message || 'อัปโหลดรูปไม่สำเร็จ', 'bad', 6000); setBusy(btn, false);
        }
      });
    }
  }));
  // 1.0.41 เปิดจากงานของฉัน/อีเมลเพื่อ "แจ้งแก้" → แสดงช่องแจ้งแก้เลย (ไม่ต้องกดอีกครั้ง — แบบปุ่ม Complete ของ Fieldwire)
  if (opts.autoFix && r.status === 'open' && fixer && !insp) m.el.querySelector('[data-a="fix"]')?.click();
}

/** 1.0.38 ส่งออก Excel ของรายการที่แสดงอยู่ */
async function exportXlsx(p, list) {
  try {
    const { exportWorkbook } = await import('../excel.js');
    const today = store.thaiNow().date;
    const rows = [['เลขที่', 'สิ่งที่ต้องแก้ไข', 'ตำแหน่ง', 'หมวดงาน', 'ความเร่งด่วน', 'กำหนดแก้เสร็จ', 'เลยกำหนด', 'ผู้รับผิดชอบ', 'สถานะ', 'รายละเอียด', 'การแก้ไข', 'จดโดย', 'วันที่จด', 'แก้ไขล่าสุด', 'ประวัติ']];
    for (const r of list.slice().sort((a, b) => a.no - b.no)) {
      rows.push([r.no, r.title, r.location || '', r.cat || '', R.PUNCH_PRIORITY[r.priority] || '', r.due || '', r.status !== 'closed' && r.due && r.due < today ? 'ใช่' : '',
        r.assignee || '', R.PUNCH_STATUS[r.status] || '', r.note || '', r.fixNote || '', r.createdBy || '', String(r.createdAt || '').slice(0, 10), String(r.updatedAt || '').slice(0, 10),
        (r.history || []).map((h) => `${String(h.at || '').slice(0, 10)} ${R.PUNCH_ACTS[h.act] || h.act} (${h.by})${h.note ? `: ${h.note}` : ''}`).join(' | ')]);
    }
    const safe = String(p.code || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    const k = await exportWorkbook(`Punch-List_${safe}_${today}`, [{ name: 'รายการแก้ไขงาน', rows, cols: [7, 40, 24, 16, 11, 12, 9, 20, 14, 40, 32, 18, 11, 11, 60] }]);
    toast(k === 'xlsx' ? 'ส่งออก Excel แล้ว' : 'โหลดตัวสร้าง Excel ไม่ได้ — ส่งออกเป็น CSV แทน', k === 'xlsx' ? 'ok' : 'info');
  } catch (e) { toast(e.message || 'ส่งออกไม่สำเร็จ', 'bad'); }
}

/** พิมพ์ "ใบรายการแก้ไขงาน" ส่งผู้รับจ้าง (หน้าต่างพิมพ์ของเบราว์เซอร์ — บันทึกเป็น PDF ได้) */
async function printList(p, list, { photos = false } = {}) {
  const sorted = list.slice().sort((a, b) => a.no - b.no);
  // 1.0.38 พิมพ์พร้อมรูปก่อน/หลังแก้ (ย่อรูปก่อนใส่)
  const pics = new Map();
  if (photos) {
    toast('กำลังเตรียมรูป…', 'info', 2500);
    for (const r of sorted) {
      for (const k of ['photo', 'fixPhoto']) {
        const f = r[k] && store.data.files.find((x) => x.id === r[k]);
        if (f) { const url = await store.photoSrc(f, { max: 600 }).catch(() => ''); if (url) pics.set(`${r.id}:${k}`, url); }
      }
    }
  }

  const ph = (r) => (photos ? `<td class="ph">${['photo', 'fixPhoto'].map((k) => (pics.get(`${r.id}:${k}`) ? `<figure><img src="${esc(pics.get(`${r.id}:${k}`))}" alt=""><figcaption>${k === 'photo' ? 'ก่อนแก้' : 'หลังแก้'}</figcaption></figure>` : '')).join('')}</td>` : '');
  const rows = sorted.map((r) => `<tr><td class="c">${r.no}</td><td>${esc(r.title)}${r.note ? `<br><small>${esc(r.note)}</small>` : ''}${r.fixNote ? `<br><small>การแก้ไข: ${esc(r.fixNote)}</small>` : ''}</td><td>${esc(r.location || '')}</td><td>${esc(r.cat || '')}</td><td class="c">${r.due ? esc(fmt.date(r.due)) : ''}</td><td class="c">${esc(R.PUNCH_STATUS[r.status] || '')}</td>${ph(r)}<td></td></tr>`).join('');
  const html = `<style>.pl{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:14px;color:#000}.pl h1{font-size:18px;margin:0 0 4px}.pl p{margin:0 0 10px}.pl table{width:100%;border-collapse:collapse}.pl th,.pl td{border:1px solid #444;padding:5px 6px;vertical-align:top}.pl th{background:#eee}.pl .c{text-align:center;white-space:nowrap}.pl small{color:#333}.pl .sig{margin-top:28px;display:flex;justify-content:space-between}.pl .sig div{width:45%;text-align:center}.pl td.ph{width:46%}.pl td.ph figure{display:inline-block;width:48%;margin:0 1% 4px;vertical-align:top;text-align:center}.pl td.ph img{width:100%;height:120px;object-fit:cover;border:1px solid #999}.pl td.ph figcaption{font-size:11px}.pl tr{page-break-inside:avoid}</style>
    <div class="pl"><h1>รายการแก้ไขงาน</h1><p>โครงการ ${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}${p.contractor ? ` · ผู้รับจ้าง ${esc(p.contractor)}` : ''} · ณ วันที่ ${esc(fmt.dateLong(store.thaiNow().date))} · ${sorted.length} รายการ</p>
    <table><thead><tr><th>ที่</th><th>สิ่งที่ต้องแก้ไข</th><th>ตำแหน่ง</th><th>หมวดงาน</th><th>กำหนดเสร็จ</th><th>สถานะ</th>${photos ? '<th>รูป</th>' : ''}<th>หมายเหตุ</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="sig"><div>ลงชื่อ ......................................<br>ผู้ควบคุมงาน</div><div>ลงชื่อ ......................................<br>ผู้รับจ้าง (รับทราบ)</div></div></div>`;
  printHtml(html, `รายการแก้ไขงาน ${p.code || p.name}`);
}

/** 1.0.40 เพิ่มหลายรายการจากการวาง (Excel/Google Sheets/LINE) — ดูตัวอย่างก่อนบันทึก (แนวคิดจาก Fieldwire bulk create) */
function pasteItems(p, refresh) {
  const R2 = globalThis.PTRules;
  const m = openModal({
    title: 'วางหลายรายการ', size: 'lg',
    body: `<div class="pz">
      <p class="muted">คัดลอกตารางจาก Excel/Google Sheets มาวาง (คอลัมน์: <b>สิ่งที่ต้องแก้</b> · ตำแหน่ง · กำหนดเสร็จ · ผู้รับผิดชอบ) หรือพิมพ์บรรทัดละ 1 รายการ</p>
      <label class="field"><span>วางที่นี่</span><textarea name="paste" rows="7" placeholder="ผิวคอนกรีตเป็นโพรง&#9;เสา C3 ชั้น 1&#9;31/12/2569&#9;บจก. ผู้รับจ้าง&#10;ท่อน้ำทิ้งรั่ว&#9;ห้องน้ำชาย ชั้น 2"></textarea></label>
      <div class="form-grid pz-def">
        <label class="field"><span>หมวด (ทุกรายการ)</span><select name="cat">${R2.PUNCH_CATS.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
        <label class="field"><span>ความสำคัญ</span><select name="priority">${Object.entries(R2.PUNCH_PRIORITY).map(([k, l]) => `<option value="${k}" ${k === 'normal' ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label class="field"><span>กำหนดเสร็จ (ถ้าไม่ได้ระบุในแถว)</span><input type="date" name="due"></label>
        <label class="field"><span>ผู้รับผิดชอบ (ถ้าไม่ได้ระบุ)</span><input name="assignee" value="${esc(p.contractor || '')}" maxlength="120"></label>
      </div>
      <div class="pz-prev" aria-live="polite"></div>
    </div>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok disabled>${icon('plus')}เพิ่มรายการ</button>`,
  });
  const f = m.el.querySelector('.pz');
  const ta = f.querySelector('[name="paste"]');
  const okBtn = m.el.querySelector('[data-ok]');
  let rows = [];
  const preview = () => {
    rows = R2.parsePunchPaste(ta.value);
    const good = rows.filter((r) => !r.bad);
    okBtn.disabled = !good.length;
    okBtn.innerHTML = `${icon('plus')}เพิ่ม ${good.length} รายการ`;
    f.querySelector('.pz-prev').innerHTML = rows.length ? `<table class="hist pz-tbl"><thead><tr><th>#</th><th>สิ่งที่ต้องแก้</th><th>ตำแหน่ง</th><th>กำหนดเสร็จ</th><th>ผู้รับผิดชอบ</th></tr></thead><tbody>${rows.slice(0, 200).map((r, i) => `<tr class="${r.bad ? 'is-bad' : ''}"><td class="num">${i + 1}</td><td>${esc(r.title)}${r.bad ? ` <b class="t-issue">— ${esc(r.bad)}</b>` : ''}</td><td>${esc(r.location)}</td><td>${r.due ? esc(fmt.date(r.due)) : r.dueRaw ? `<s>${esc(r.dueRaw)}</s>` : '<span class="muted">ค่าเริ่มต้น</span>'}</td><td>${esc(r.assignee) || '<span class="muted">ค่าเริ่มต้น</span>'}</td></tr>`).join('')}</tbody></table>
      <p class="muted">${good.length} รายการพร้อมเพิ่ม${rows.length - good.length ? ` · ข้าม ${rows.length - good.length} แถวที่มีปัญหา` : ''}</p>` : '';
  };
  ta.addEventListener('input', preview);
  okBtn.addEventListener('click', async () => {
    const good = rows.filter((r) => !r.bad);
    const d = { cat: f.querySelector('[name="cat"]').value, priority: f.querySelector('[name="priority"]').value, due: f.querySelector('[name="due"]').value, assignee: f.querySelector('[name="assignee"]').value };
    okBtn.disabled = true; let n = 0; let err = '';
    for (const r of good) {
      okBtn.innerHTML = `<span class="spin"></span>กำลังเพิ่ม ${n + 1}/${good.length}…`;
      try { await store.punchSave(p.id, { title: r.title, location: r.location, cat: d.cat, priority: d.priority, due: r.due || d.due, assignee: r.assignee || d.assignee }); n++; } catch (e) { err = e.message; break; }
    }
    m.close();
    toast(err ? `เพิ่มได้ ${n} รายการ แล้วหยุด: ${err}` : `เพิ่ม ${n} รายการแล้ว — ผู้รับจ้างได้รับแจ้ง`, err ? 'bad' : 'ok', 7000);
    refresh();
  });
  setTimeout(() => ta.focus(), 50);
}
