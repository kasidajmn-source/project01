// รายการโครงการทั้งหมด พร้อมค้นหาและกรองตามประเภท/สถานะ
import { store } from '../store.js';
import { STATUS, STATUS_ORDER } from '../calc.js';
import { esc, icon, emptyState, debounce, toast, promptBox } from '../ui.js';
import { conf, privateStore } from '../config.js';
import { projectRow, pageHead } from './common.js';
import { starredIds } from '../stars.js';
import { openProjectForm } from './project-form.js';
import { roleRequestReady, openRoleRequest } from './myaccess.js';

const state = { q: '', type: '', status: '', sort: 'status', group: true };
// 1.0.39 มุมมอง รายการ/ไทม์ไลน์ (จำไว้ในเครื่อง)
const readLayout = () => { try { return localStorage.getItem('pt.plist.layout') === 'tl' ? 'tl' : 'list'; } catch { return 'list'; } };
let layout = readLayout();
const DEF = { q: '', type: '', status: '', sort: 'status', group: true };

// ---------- 1.0.37 มุมมองที่บันทึกไว้ (แนวคิดจาก Linear/Jira saved views) — ของแต่ละผู้ใช้ จำในเครื่องนี้ ----------
const VKEY = () => `pt.pviews:${String(store.me?.email || conf.email || '').trim().toLowerCase()}`;
const pick = (v) => ({ q: String(v.q || '').slice(0, 100), type: String(v.type || '').slice(0, 100), status: String(v.status || '').slice(0, 30), sort: String(v.sort || 'status').slice(0, 20), group: v.group !== false });
export function savedViews() {
  try { const v = JSON.parse(privateStore()?.getItem(VKEY()) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string').slice(0, 12).map((x) => ({ name: x.name.slice(0, 40), ...pick(x) })) : []; } catch { return []; }
}
function writeViews(list) { try { privateStore()?.setItem(VKEY(), JSON.stringify(list.slice(0, 12))); } catch { /* ไม่จำ */ } }
const sameView = (a, b) => ['q', 'type', 'status', 'sort', 'group'].every((k) => a[k] === b[k]);
const isDefault = () => sameView(state, DEF);
/** ลิงก์ของมุมมอง: #/projects?q=…&type=…&status=…&sort=…&group=0 */
export function viewHash(v) {
  const u = new URLSearchParams();
  if (v.q) u.set('q', v.q); if (v.type) u.set('type', v.type); if (v.status) u.set('status', v.status);
  if (v.sort && v.sort !== 'status') u.set('sort', v.sort); if (v.group === false) u.set('group', '0');
  const qs = u.toString();
  return `#/projects${qs ? `?${qs}` : ''}`;
}

export function renderProjects(el) {
  layout = readLayout();
  // ตัวกรองจากลิงก์ (มุมมองที่บันทึก/คัดลอกลิงก์)
  const qs = location.hash.split('?')[1];
  if (qs) {
    const u = new URLSearchParams(qs);
    Object.assign(state, pick({ q: u.get('q') || '', type: u.get('type') || '', status: u.get('status') || '', sort: u.get('sort') || 'status', group: u.get('group') !== '0' }));
    history.replaceState(null, '', '#/projects');
  }
  const rows = store.rows();
  const types = [...new Set(rows.map((r) => r.p.type).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));

  el.innerHTML = `
  ${pageHead('โครงการทั้งหมด', `${rows.length} โครงการ`, store.me.canCreate ? `<button class="btn btn-primary" data-act="new">${icon('plus')}สร้างโครงการ</button>` : '')}
  <div class="toolbar">
    <label class="search">${icon('search')}<input type="search" placeholder="ค้นหาชื่อ รหัส ผู้รับจ้าง เลขที่สัญญา" value="${esc(state.q)}" data-f="q" aria-label="ค้นหาโครงการ"></label>
    <select data-f="type" aria-label="กรองตามประเภท"><option value="">ทุกประเภท</option>${types.map((t) => `<option ${state.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
    <select data-f="status" aria-label="กรองตามสถานะ"><option value="">ทุกสถานะ</option>${STATUS_ORDER.map((s) => `<option value="${s}" ${state.status === s ? 'selected' : ''}>${STATUS[s].label}</option>`).join('')}</select>
    <select data-f="sort" aria-label="เรียงลำดับ">
      <option value="status" ${state.sort === 'status' ? 'selected' : ''}>เรียงตามสถานะ</option>
      <option value="name" ${state.sort === 'name' ? 'selected' : ''}>เรียงตามชื่อ</option>
      <option value="progress" ${state.sort === 'progress' ? 'selected' : ''}>เรียงตามความคืบหน้า</option>
      <option value="end" ${state.sort === 'end' ? 'selected' : ''}>เรียงตามวันสิ้นสุด</option>
      <option value="value" ${state.sort === 'value' ? 'selected' : ''}>เรียงตามมูลค่า</option>
    </select>
    <label class="check pl-group" ${layout === 'tl' ? 'hidden' : ''}><input type="checkbox" data-f="group" ${state.group ? 'checked' : ''}>แยกตามประเภท</label>
    <div class="seg seg-sm" role="group" aria-label="มุมมอง"><button type="button" data-layout="list" class="${layout === 'list' ? 'is-on' : ''}" aria-pressed="${layout === 'list'}">${icon('list')}รายการ</button><button type="button" data-layout="tl" class="${layout === 'tl' ? 'is-on' : ''}" aria-pressed="${layout === 'tl'}">${icon('gantt')}ไทม์ไลน์</button></div>
  </div>
  <div class="pv-row" id="pviews" role="group" aria-label="มุมมองที่บันทึกไว้"></div>
  <div id="plist"></div>`;

  const list = el.querySelector('#plist');
  let draw = () => {
    const q = state.q.toLowerCase();
    let r = rows.filter(({ p, a }) =>
      (!state.type || p.type === state.type) &&
      (!state.status || a.status === state.status) &&
      (!q || [p.name, p.code, p.contractor, p.contractNo, p.location, p.manager, ...(p.tags || [])].join(' ').toLowerCase().includes(q)));
    const cmp = {
      status: (x, y) => STATUS_ORDER.indexOf(x.a.status) - STATUS_ORDER.indexOf(y.a.status),
      name: (x, y) => x.p.name.localeCompare(y.p.name, 'th'),
      progress: (x, y) => y.a.actual - x.a.actual,
      end: (x, y) => String(x.p.endDate || '9').localeCompare(String(y.p.endDate || '9')),
      value: (x, y) => y.a.value - x.a.value,
    }[state.sort];
    r = r.sort((x, y) => cmp(x, y) || x.p.name.localeCompare(y.p.name, 'th'));
    // 1.0.35 โครงการที่ติดดาวขึ้นก่อน (กลุ่ม "ติดดาว" เมื่อแยกตามประเภท)
    const stars = new Set(starredIds());
    const starRows = r.filter((x) => stars.has(x.p.id));
    if (!rows.length) {
      const can = store.me.canCreate;
      const askRole = !can && roleRequestReady(); // 1.0.26 ขอเข้าร่วมโครงการจากหน้านี้ได้เลย
      list.innerHTML = `<section class="panel">${emptyState({ ic: 'grid', title: can ? 'ยังไม่มีโครงการ' : 'ยังไม่มีโครงการที่คุณเป็นสมาชิก', text: can ? 'เริ่มจากสร้างโครงการแรก' : askRole ? 'ขอเข้าร่วมโครงการ (เจ้าของโครงการอนุมัติ) หรือให้เจ้าของโครงการเพิ่มอีเมลของคุณเป็นสมาชิก' : `ให้เจ้าของโครงการเพิ่มอีเมล ${esc(store.me.email)} เป็นสมาชิก`, actions: can ? `<button class="btn btn-primary" data-act="new2">${icon('plus')}สร้างโครงการ</button>` : askRole ? `<button class="btn btn-primary" data-act="ask-role">${icon('plus')}ขอเข้าร่วมโครงการ / ขอสิทธิ์</button>` : '' })}</section>`;
      list.querySelector('[data-act="ask-role"]')?.addEventListener('click', () => openRoleRequest({ role: 'viewer' }));
      list.querySelector('[data-act="new2"]')?.addEventListener('click', openProjectForm);
      return;
    }
    if (!r.length) { list.innerHTML = `<section class="panel">${emptyState({ ic: 'search', title: 'ไม่พบโครงการที่ตรงกับเงื่อนไข', text: 'ลองเปลี่ยนคำค้นหรือตัวกรอง' })}</section>`; return; }
    if (layout === 'tl') {
      const ordered = [...starRows, ...r.filter((x) => !stars.has(x.p.id))];
      import('./ptimeline.js').then((m) => { if (list.isConnected) list.innerHTML = m.timelineHTML(ordered, store.thaiNow().date); }).catch(() => { list.innerHTML = '<p class="muted">เปิดไทม์ไลน์ไม่ได้ — รีเฟรชหน้าแล้วลองใหม่</p>'; });
      return;
    }
    if (state.group) {
      const groups = new Map();
      if (starRows.length) groups.set('★', starRows);
      for (const x of r) { if (stars.has(x.p.id)) continue; const k = x.p.type || 'ไม่ระบุประเภท'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
      list.innerHTML = [...groups].map(([k, xs]) => `
        <section class="panel panel-flush pgroup${k === '★' ? ' pgroup-star' : ''}">
          <header class="panel-head"><h2>${k === '★' ? `${icon('star')}ติดดาว` : esc(k)}</h2><span class="count">${xs.length}</span></header>
          <div class="prow-list">${xs.map((x) => projectRow(x.p, x.a)).join('')}</div>
        </section>`).join('');
    } else {
      const ordered = [...starRows, ...r.filter((x) => !stars.has(x.p.id))];
      list.innerHTML = `<section class="panel panel-flush"><div class="prow-list">${ordered.map((x) => projectRow(x.p, x.a, { showType: true })).join('')}</div></section>`;
    }
  };
  const vbox = el.querySelector('#pviews');
  const drawViews = () => {
    const vs = savedViews();
    const cur = vs.find((v) => sameView(v, state));
    vbox.innerHTML = `${vs.map((v, i) => `<span class="pv-chip ${cur === v ? 'is-on' : ''}"><button type="button" data-v="${i}" aria-pressed="${cur === v}">${icon('sliders')}${esc(v.name)}</button><button type="button" class="pv-x" data-vx="${i}" aria-label="ลบมุมมอง ${esc(v.name)}" title="ลบมุมมองนี้">${icon('x')}</button></span>`).join('')}
      ${!isDefault() && !cur ? `<button type="button" class="btn btn-sm btn-ghost" data-act="vsave">${icon('plus')}บันทึกตัวกรองนี้เป็นมุมมอง</button>` : ''}
      ${!isDefault() ? `<button type="button" class="btn btn-sm btn-ghost" data-act="vlink" title="คัดลอกลิงก์ที่เปิดแล้วได้ตัวกรองนี้">${icon('link')}คัดลอกลิงก์</button><button type="button" class="btn btn-sm btn-ghost" data-act="vclear">${icon('x')}ล้างตัวกรอง</button>` : ''}`;
    vbox.hidden = !vbox.innerHTML.trim();
  };
  const sync = () => {
    el.querySelector('[data-f="q"]').value = state.q;
    for (const k of ['type', 'status', 'sort']) el.querySelector(`[data-f="${k}"]`).value = state[k];
    el.querySelector('[data-f="group"]').checked = state.group;
  };
  vbox.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const vs = savedViews();
    if (b.dataset.v != null) { Object.assign(state, pick(vs[+b.dataset.v] || DEF)); sync(); draw(); drawViews(); return; }
    if (b.dataset.vx != null) { const v = vs[+b.dataset.vx]; writeViews(vs.filter((_, i) => i !== +b.dataset.vx)); drawViews(); toast(`ลบมุมมอง "${v?.name || ''}" แล้ว`, 'info'); return; }
    if (b.dataset.act === 'vclear') { Object.assign(state, DEF); sync(); draw(); drawViews(); return; }
    if (b.dataset.act === 'vlink') {
      const url = `${location.origin}${location.pathname}${viewHash(state)}`;
      try { await navigator.clipboard.writeText(url); toast('คัดลอกลิงก์มุมมองนี้แล้ว — ผู้ที่เปิดจะเห็นเฉพาะโครงการที่ตนมีสิทธิ์'); } catch { toast(url, 'info', 8000); }
      return;
    }
    if (b.dataset.act === 'vsave') {
      const name = await promptBox({ title: 'บันทึกมุมมอง', label: 'ชื่อมุมมอง', placeholder: 'เช่น งานอาคารที่ล่าช้า', ok: 'บันทึก' });
      if (!name) return;
      writeViews([...vs.filter((v) => v.name !== name), { name: name.slice(0, 40), ...pick(state) }]);
      drawViews();
      toast(`บันทึกมุมมอง "${name}" แล้ว — กดชื่อมุมมองเพื่อกรองครั้งถัดไป`);
    }
  });
  const redraw = draw;
  draw = () => { redraw(); drawViews(); };
  draw();

  el.querySelector('[data-act="new"]')?.addEventListener('click', openProjectForm);
  const q = el.querySelector('[data-f="q"]');
  q.addEventListener('input', debounce(() => { state.q = q.value; draw(); }, 150));
  for (const k of ['type', 'status', 'sort']) {
    el.querySelector(`[data-f="${k}"]`).addEventListener('change', (e) => { state[k] = e.target.value; draw(); });
  }
  el.querySelector('[data-f="group"]').addEventListener('change', (e) => { state.group = e.target.checked; draw(); });
  el.querySelectorAll('[data-layout]').forEach((b) => b.addEventListener('click', () => {
    layout = b.dataset.layout;
    try { localStorage.setItem('pt.plist.layout', layout); } catch { /* ไม่จำ */ }
    el.querySelectorAll('[data-layout]').forEach((x) => { const on = x.dataset.layout === layout; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    el.querySelector('.pl-group').hidden = layout === 'tl';
    draw();
  }));
}
