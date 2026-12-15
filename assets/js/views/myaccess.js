// 1.0.26 บทบาทและคำขอสิทธิ์ของฉัน — ผู้ใช้ที่เข้าสู่ระบบแล้วขอสิทธิ์ใหม่/เปลี่ยนบทบาทได้ทุกเมื่อ (หมายเหตุไม่บังคับ)
import { store } from '../store.js';
import { esc, icon, toast, setBusy, fmt, openModal, confirmBox } from '../ui.js';

const R = globalThis.PTRules;
const NOTE_MAX = 1000;

/** ใช้ได้เมื่อระบบหลังบ้านเป็น Google และ Code.gs ≥ 1.0.26 */
export function roleRequestReady() {
  return store.mode === 'gas' && !store.legacy && !!store.me?.email && !store.serverOutdated('1.0.26');
}

function myProjects() {
  const me = store.me;
  return store.data.projects.map((p) => ({ p, role: R.roleOf(p, me.email) })).filter((x) => x.role)
    .sort((a, b) => String(a.p.code || a.p.name).localeCompare(String(b.p.code || b.p.name)));
}
function myRequests() {
  const e = R.norm(store.me?.email);
  return (store.data.access || []).filter((x) => R.norm(x.email) === e).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 10);
}

/** กล่องในหน้าตั้งค่า › บัญชีของฉัน */
export function myRolesBlock() {
  if (store.mode !== 'gas' || store.legacy || !store.me?.email) return '';
  const me = store.me;
  const sys = [me.isAdmin && 'ผู้ดูแลระบบ', me.isExec && 'ผู้บริหาร', me.isDept && 'คนในแผนก'].filter(Boolean);
  const ps = myProjects();
  const reqs = myRequests();
  const tone = { pending: 'tag-warn', approved: 'tag-ok', rejected: 'tag-bad', cancelled: 'tag-muted' };
  return `<div class="mr-box" id="my-roles">
    <h3 class="sub-h">${icon('users')}บทบาทและคำขอสิทธิ์ของฉัน</h3>
    <div class="mr-now">
      <div><span class="muted small">ระดับระบบ</span><div>${sys.length ? sys.map((x) => `<span class="tag">${esc(x)}</span>`).join(' ') : '<span class="muted">ผู้ใช้ทั่วไป</span>'}</div></div>
      <div><span class="muted small">ในโครงการ (${ps.length})</span><div class="mr-plist">${ps.length ? ps.slice(0, 12).map((x) => `<span class="mr-p"><b>${esc(x.p.code || x.p.name)}</b> ${esc(R.ROLES[x.role]?.label || x.role)}</span>`).join('') + (ps.length > 12 ? `<span class="muted small">และอีก ${ps.length - 12} โครงการ</span>` : '') : '<span class="muted">ยังไม่ได้เป็นสมาชิกโครงการใด</span>'}</div></div>
    </div>
    ${roleRequestReady() ? `<div class="row-actions"><button type="button" class="btn btn-primary" data-act="role-req">${icon('plus')}ขอสิทธิ์ / เปลี่ยนบทบาท</button><span class="muted small">เช่น ขอเข้าร่วมโครงการ ขอเป็นคนในแผนก หรือเปลี่ยนจากผู้ติดตามเป็นกรรมการ — ผู้ดูแลระบบหรือเจ้าของโครงการเป็นผู้อนุมัติ</span></div>`
    : store.serverOutdated('1.0.26') ? `<p class="hint">${icon('alert')}การขอเปลี่ยนบทบาทใช้ได้หลังอัปเดต Code.gs เป็น 1.0.26</p>` : ''}
    ${reqs.length ? `<ul class="mr-reqs">${reqs.map((x) => `<li><span class="tag ${tone[x.status] || ''}">${esc(R.ACCESS_STATUS[x.status] || x.status)}</span>
      <b>${esc(x.roleLabel || R.ACCESS_ROLES[x.role]?.label || x.role)}</b>${x.projectName ? ` · ${esc(x.projectCode ? `${x.projectCode} ` : '')}${esc(x.projectName)}` : ''}
      <small class="muted">${esc(fmt.dateTime(x.createdAt))}${x.reason ? ` — ${esc(x.reason)}` : ''}</small>
      ${x.status === 'pending' && roleRequestReady() ? `<button type="button" class="link-btn" data-cancel-acc="${esc(x.id)}">${icon('x')}ยกเลิกคำขอ</button>` : ''}</li>`).join('')}</ul>` : ''}
  </div>`;
}

export function bindMyRoles(el, onChange) {
  const box = el.querySelector('#my-roles');
  if (!box) return;
  box.querySelector('[data-act="role-req"]')?.addEventListener('click', () => openRoleRequest({ onDone: onChange }));
  box.querySelectorAll('[data-cancel-acc]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ยกเลิกคำขอ', message: 'ยกเลิกคำขอสิทธิ์นี้? ส่งคำขอใหม่ได้ภายหลัง', ok: 'ยกเลิกคำขอ' }))) return;
    setBusy(b, true, '…');
    try { await store.cancelAccess(b.dataset.cancelAcc); toast('ยกเลิกคำขอแล้ว'); onChange?.(); } catch (e) { toast(e.message, 'bad', 7000); setBusy(b, false); }
  }));
}

/** แบบขอสิทธิ์/เปลี่ยนบทบาท — preset = { role, projectId } */
export async function openRoleRequest({ role = '', projectId = '', onDone } = {}) {
  if (!roleRequestReady()) { toast('ใช้ได้เมื่อเชื่อมต่อระบบหลังบ้าน Google (Code.gs 1.0.26 ขึ้นไป)', 'bad'); return; }
  const me = store.me;
  let opts = { projects: [], mine: [] };
  try { opts = await store.backend.accessOptions(); } catch (e) { toast(e.message, 'bad', 7000); return; }
  const roles = Object.keys(R.ACCESS_ROLES).filter((k) => !(k === 'dept' && (me.isDept || me.isAdmin)) && !(k === 'exec' && (me.isExec || me.isAdmin)));
  const pick = role && roles.includes(role) ? role : '';
  const list = opts.projects || [];
  const curOf = (pid) => { const p = store.project(pid); const r = p ? R.roleOf(p, me.email) : ''; return r ? R.ROLES[r]?.label || r : ''; };
  const m = openModal({
    title: 'ขอสิทธิ์ / เปลี่ยนบทบาท',
    size: 'md',
    body: `<form id="rr-form" class="rr-form" novalidate>
      <fieldset class="rr-roles"><legend>บทบาทที่ต้องการ</legend>
        ${roles.map((k) => `<label class="rr-role"><input type="radio" name="role" value="${k}" ${k === pick ? 'checked' : ''}><span><b>${esc(R.ACCESS_ROLES[k].label)}</b><small>${esc(R.ACCESS_ROLES[k].desc)} · อนุมัติโดย${R.ACCESS_ROLES[k].by === 'admin' ? 'ผู้ดูแลระบบ' : 'เจ้าของโครงการ'}</small></span></label>`).join('')}
      </fieldset>
      <div id="rr-proj" hidden>
        ${list.length ? `<label class="field"><span>โครงการ</span><select name="projectId"><option value="">— เลือกโครงการ —</option>${list.map((p) => `<option value="${esc(p.id)}" ${p.id === projectId ? 'selected' : ''}>${esc(p.code ? `${p.code} ` : '')}${esc(p.name)}</option>`).join('')}</select></label>`
        : `<label class="field"><span>รหัสโครงการ <small class="muted">ขอจากผู้ควบคุมงานของโครงการ${myProjects().length ? ` · โครงการของคุณ: ${myProjects().slice(0, 6).map((x) => esc(x.p.code || '')).filter(Boolean).join(', ')}` : ''}</small></span><input name="projectCode" maxlength="60" autocomplete="off"></label>`}
        <p class="hint" id="rr-cur" hidden></p>
        <label class="field"><span>ขอบเขตงาน <small class="muted">(ไม่บังคับ) เช่น งานระบบไฟฟ้า</small></span><input name="scope" maxlength="200"></label>
      </div>
      <label class="field"><span>หมายเหตุถึงผู้อนุมัติ <small class="muted">(ไม่บังคับ) เหตุผล หน้าที่ที่ได้รับมอบหมาย หรือข้อมูลที่ช่วยพิจารณา</small></span>
        <textarea name="note" rows="3" maxlength="${NOTE_MAX}" placeholder="เช่น ได้รับแต่งตั้งเป็นกรรมการตรวจรับตามคำสั่งที่ … ลงวันที่ …"></textarea><small class="muted rr-count">0/${NOTE_MAX}</small></label>
      <details class="rr-more"><summary>ข้อมูลติดต่อ (ไม่บังคับ)</summary>
        <div class="form-grid"><label class="field"><span>หน่วยงาน/บริษัท</span><input name="org" maxlength="200"></label>
        <label class="field"><span>โทรศัพท์</span><input name="phone" maxlength="30" inputmode="tel"></label></div></details>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="submit" form="rr-form" class="btn btn-primary">${icon('send')}ส่งคำขอ</button>`,
  });
  const f = m.el.querySelector('#rr-form');
  const proj = m.el.querySelector('#rr-proj');
  const cur = m.el.querySelector('#rr-cur');
  const sync = () => {
    const r = f.querySelector('[name="role"]:checked')?.value;
    proj.hidden = !(r && R.ACCESS_ROLES[r].by === 'owner');
    const code = String(f.elements.projectCode?.value || '').replace(/\s+/g, '').toLowerCase();
    const pid = f.elements.projectId?.value || (code ? store.data.projects.find((x) => String(x.code || '').replace(/\s+/g, '').toLowerCase() === code)?.id || '' : '');
    const c = pid ? curOf(pid) : '';
    cur.hidden = !c;
    cur.textContent = c ? `ตอนนี้คุณเป็น${c}ในโครงการนี้ — ถ้าอนุมัติ บทบาทจะเปลี่ยนเป็น${R.ACCESS_ROLES[r]?.label || ''}` : '';
  };
  f.addEventListener('change', sync);
  f.elements.projectCode?.addEventListener('input', sync);
  sync();
  const note = f.elements.note;
  const count = m.el.querySelector('.rr-count');
  note.addEventListener('input', () => { count.textContent = `${note.value.length}/${NOTE_MAX}`; });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = f.querySelector('[name="role"]:checked')?.value || '';
    if (!r) { toast('เลือกบทบาทที่ต้องการ', 'bad'); return; }
    const req = { role: r, name: me.name || '', note: note.value.trim(), org: f.elements.org.value.trim(), phone: f.elements.phone.value.trim() };
    if (!proj.hidden) {
      req.projectId = f.elements.projectId?.value || '';
      req.projectCode = f.elements.projectCode?.value.trim() || '';
      req.scope = f.elements.scope.value.trim();
      if (!req.projectId && !req.projectCode) { toast('เลือกโครงการที่ขอ', 'bad'); (f.elements.projectId || f.elements.projectCode).focus(); return; }
    }
    const btn = m.el.querySelector('[type="submit"]');
    setBusy(btn, true, 'กำลังส่งคำขอ…');
    try {
      const res = await store.requestRole(req);
      m.close();
      toast(`ส่งคำขอแล้ว — รอ${R.ACCESS_ROLES[r].by === 'admin' ? 'ผู้ดูแลระบบ' : 'เจ้าของโครงการ'}อนุมัติ${res.notified ? ' (แจ้งทางอีเมลแล้ว)' : ''}`, 'ok', 7000);
      onDone?.();
    } catch (ex) { toast(ex.message, 'bad', 8000); setBusy(btn, false); }
  });
}
