// 1.0.27 ทีมงานโครงการ: แผนผังบุคลากรพร้อมรูป (ใครชื่ออะไร หน้าตาเป็นอย่างไร ทำหน้าที่อะไร) และผู้ช่วยงานจากแผนก
import { store } from '../store.js';
import { esc, icon, toast, setBusy, openModal, confirmBox, uid } from '../ui.js';
import { printHtml } from '../printhtml.js';
import { fillAvatars, openProfileEditor, deptPeople } from './profile.js';
import { awayChip } from '../away.js';

const R = globalThis.PTRules;
const ROLE_LABEL = (x) => (x.role === 'owner'
  ? `เจ้าของโครงการ${x.acts && x.acts !== 'none' ? ` (ทำหน้าที่${R.OWNER_ACTS[x.acts]})` : ''}`
  : x.role === 'committee' && x.seat != null ? R.seatLabel(x.seat) || 'กรรมการตรวจรับ'
  : R.TEAM_ROLES[x.role] || R.ROLES[x.role]?.label || x.role);
const initials = (n) => String(n || '?').trim().replace(/^(นาย|นางสาว|นาง|น\.ส\.|ดร\.|Mr\.?|Ms\.?|Mrs\.?)\s*/i, '').charAt(0).toUpperCase() || '?';

/** 1.0.28 บัญชีนี้มีรูปของบัญชีผู้ใช้ (ใช้ก่อนรูปทีมงานของโครงการ) */
const hasAvatar = (x) => !!(x?.email && store.profilesOn && store.profileOf(x.email)?.v);
/** รูปหน้า (โหลดภายหลังด้วย fillFaces) — รูปของบัญชีผู้ใช้ก่อน · ไม่มี = รูปทีมงานของโครงการ (1.0.27) · size = px */
export function faceHTML(x, size = 64) {
  const pf = x?.email && R.validEmail(R.norm(x.email)) ? ` data-pf="${esc(R.norm(x.email))}"` : ''; // 1.0.29 ให้เปลี่ยนรูปได้ทันทีเมื่อบัญชีตั้งรูปใหม่
  if (hasAvatar(x)) return `<span class="tm-face" style="--sz:${size}px"${pf} aria-hidden="true"><img alt="" data-avatar="${esc(R.norm(x.email))}"><b>${esc(initials(x.name))}</b></span>`;
  const rec = store.teamFile(x.photo);
  return `<span class="tm-face" style="--sz:${size}px"${pf} aria-hidden="true">${rec ? `<img alt="" data-face="${esc(rec.id)}">` : ''}<b>${esc(initials(x.name))}</b></span>`;
}
/**
 * 1.0.28 ทีมงานที่แสดง: ตำแหน่ง/หน่วยงาน/โทรศัพท์จากบัญชีผู้ใช้ (ถ้ามี) ก่อนค่าที่ใส่ในโครงการ
 * ใช้ในแผนผัง รายงานสรุปและสไลด์ผู้บริหาร
 */
export function teamView(p) {
  return R.teamOf(p).map((x) => {
    const pf = x.email && store.profilesOn ? store.profileOf(x.email) : null;
    return pf ? { ...x, title: pf.title || x.title, org: pf.org || x.org, phone: pf.phone || x.phone, avatar: !!pf.v } : x;
  });
}
/** ใส่รูปจริงแทนอักษรย่อ (ดึงผ่านระบบ มีแคช) */
export function fillFaces(root, max = 240) {
  fillAvatars(root);
  root.querySelectorAll('img[data-face]').forEach(async (img) => {
    const rec = store.teamFile(img.dataset.face);
    if (!rec) return;
    const url = await store.photoSrc(rec, { max, thumb: true }).catch(() => '');
    if (url && img.isConnected) { img.src = url; img.closest('.tm-face')?.classList.add('has-img'); }
  });
}
/** รูปความคืบหน้า (รายงานผู้บริหาร) */
export function fillPhotos(root, max = 640) {
  root.querySelectorAll('img[data-photo]').forEach(async (img) => {
    const rec = store.data.files.find((f) => f.id === img.dataset.photo);
    if (!rec) { img.closest('figure')?.remove(); return; }
    const url = await store.photoSrc(rec, { max, thumb: true }).catch(() => '');
    if (url && img.isConnected) img.src = url; else img.closest('figure')?.remove();
  });
}

const personHTML = (x, { note = true } = {}) => `<li class="tm-person${x.show ? '' : ' is-hidden'}">${faceHTML(x, 64)}
  <span class="tm-txt"><b>${esc(x.name)}</b><small class="tm-role">${esc(ROLE_LABEL(x))}</small>
  ${x.title || x.org ? `<small>${esc([x.title, x.org].filter(Boolean).join(' · '))}</small>` : ''}
  ${note && x.note ? `<small class="tm-note">${esc(x.note)}</small>` : ''}${x.email ? awayChip(x.email) : ''}</span></li>`;

/** แผนผังบุคลากรตามลำดับหน้าที่ (บนลงล่าง) */
export function teamChartHTML(p) {
  const team = teamView(p);
  const tiers = R.TEAM_TIERS.map((t) => ({ ...t, people: team.filter((x) => t.roles.includes(x.role === 'owner' && x.acts === 'supervisor' ? 'owner' : x.role)) })).filter((t) => t.people.length);
  if (!tiers.length) return '<p class="muted">ยังไม่มีสมาชิกในโครงการ</p>';
  return `<div class="tm-chart">${tiers.map((t) => `<div class="tm-tier" data-tier="${t.key}"><h3>${esc(t.label)}</h3><ul class="tm-row">${t.people.map((x) => personHTML(x)).join('')}</ul></div>`).join('')}</div>`;
}

/** แผงทีมงานในหน้าภาพรวมโครงการ */
export function teamPanelHTML(p) {
  if (store.legacy) return '';
  const rights = store.teamRights(p.id);
  const can = rights.full || rights.helpers || rights.self;
  const old = store.mode === 'gas' && store.serverOutdated('1.0.27');
  const photos = teamView(p).filter((x) => x.photo || x.avatar).length;
  return `<section class="panel ov-team" id="ov-team">
    <header class="panel-head"><h2>ทีมงานโครงการ</h2>
      <span class="row-actions">${photos ? '' : '<span class="muted small">ยังไม่มีรูป — เพิ่มรูปให้ผู้บริหารเห็นว่าใครดูแลโครงการ</span>'}
      <button type="button" class="btn btn-sm btn-ghost" data-act="team-print">${icon('print')}พิมพ์แผนผัง</button>
      ${can && !old ? `<button type="button" class="btn btn-sm" data-act="team-edit">${icon('edit')}${rights.full ? 'แก้ไขทีมงาน / ใส่รูป' : 'แก้ข้อมูลของฉัน / ผู้ช่วยงาน'}</button>` : ''}</span></header>
    ${teamChartHTML(p)}
  </section>`;
}
export function bindTeamPanel(el, p, rerender) {
  const box = el.querySelector('#ov-team');
  if (!box) return;
  fillFaces(box);
  box.querySelector('[data-act="team-edit"]')?.addEventListener('click', () => openTeamEditor(p, { onDone: rerender }));
  box.querySelector('[data-act="team-print"]')?.addEventListener('click', () => printTeam(p));
}

/** พิมพ์แผนผังบุคลากร (รูปเป็น data URL ในเอกสาร) */
export async function printTeam(p) {
  const team = teamView(p);
  const src = {};
  for (const x of team) {
    const k = x.email || x.photo;
    if (!k) continue;
    if (hasAvatar(x)) src[k] = await store.avatarSrc(x.email).catch(() => '');
    if (!src[k]) { const rec = store.teamFile(x.photo); if (rec) src[k] = await store.photoSrc(rec, { max: 360 }).catch(() => ''); }
  }
  const face = (x) => (src[x.email || x.photo] ? `<img src="${esc(src[x.email || x.photo])}" alt="" style="width:84px;height:84px;border-radius:50%;object-fit:cover;display:block;margin:0 auto 6px">`
    : `<div style="width:84px;height:84px;border-radius:50%;background:#1D4F91;color:#fff;font:600 32px/84px sans-serif;text-align:center;margin:0 auto 6px">${esc(initials(x.name))}</div>`);
  const tiers = R.TEAM_TIERS.map((t) => ({ ...t, people: team.filter((x) => x.show && t.roles.includes(x.role)) })).filter((t) => t.people.length);
  const html = `<div style="font-family:'Sarabun','TH Sarabun New',sans-serif;color:#1B2430">
    <h1 style="font-size:20px;margin:0 0 2px">แผนผังบุคลากรโครงการ</h1>
    <p style="margin:0 0 14px;color:#46516A">${esc([p.code, p.name].filter(Boolean).join(' '))}${p.contractor ? ` · ผู้รับจ้าง ${esc(p.contractor)}` : ''}</p>
    ${tiers.map((t) => `<div style="break-inside:avoid;margin:0 0 14px"><h2 style="font-size:14px;margin:0 0 8px;padding:4px 8px;background:#EEF2F8;border-left:4px solid #1D4F91">${esc(t.label)}</h2>
      <table style="width:100%;border-collapse:collapse"><tr>${t.people.map((x, i) => `${i && i % 5 === 0 ? '</tr><tr>' : ''}<td style="width:20%;vertical-align:top;text-align:center;padding:6px;font-size:12px">${face(x)}<b style="font-size:13px">${esc(x.name)}</b><br><span style="color:#46516A">${esc(ROLE_LABEL(x))}</span>${x.title || x.org ? `<br><span style="color:#737D90">${esc([x.title, x.org].filter(Boolean).join(' · '))}</span>` : ''}${x.phone ? `<br><span style="color:#737D90">โทร ${esc(x.phone)}</span>` : ''}${x.note ? `<br><i style="color:#46516A">${esc(x.note)}</i>` : ''}</td>`).join('')}</tr></table></div>`).join('')}
  </div>`;
  printHtml(html, `แผนผังบุคลากร ${p.code || p.name}`);
}

/**
 * หน้าต่างแก้ทีมงาน — สมาชิกของโครงการแสดงอัตโนมัติ (ชื่อ/บทบาทแก้ที่แท็บสมาชิก) · เพิ่มผู้ช่วยงาน/บุคลากรอื่นได้
 * สิทธิ์: full = ทุกแถว · helpers = แถวผู้ช่วยงาน · self = แถวของตัวเอง
 */
export function openTeamEditor(p, { onDone, focus = '' } = {}) {
  const rights = store.teamRights(p.id);
  const me = R.norm(store.me.email);
  const raw = R.teamRaw(p);
  const rows = R.teamOf(p).map((x) => ({ ...x, id: x.id || (raw.find((r) => r.email && R.norm(r.email) === x.email)?.id) || '' }));
  const editable = (x) => rights.full || (rights.helpers && x.role === 'helper') || (rights.self && x.email && x.email === me);
  const deptOpts = deptPeople();
  // 1.0.28 คนที่มีอีเมล: รูป/ตำแหน่ง/หน่วยงาน/โทรศัพท์มาจากบัญชีผู้ใช้ (ตั้งครั้งเดียวใช้ทุกโครงการ) · ไม่มีอีเมล: ใส่ในโครงการนี้
  const fromAccount = (x) => !!(store.profilesOn && x.email && R.validEmail(R.norm(x.email)));
  const m = openModal({
    title: `ทีมงานโครงการ — ${p.code ? `${p.code} ` : ''}${p.name}`, size: 'xl',
    body: `<p class="hint">${icon('help')}${store.profilesOn ? 'รูปและตำแหน่งของผู้ที่มีบัญชี (อีเมล) มาจาก <b>บัญชีผู้ใช้</b> — เจ้าของบัญชีตั้งเองที่ ตั้งค่า › บัญชีของฉัน หรือผู้ดูแลระบบตั้งให้ที่ ตั้งค่า › บัญชีผู้ใช้งาน · ที่นี่ใส่หน้าที่ในโครงการนี้ และเลือกแสดงในแผนผัง/สไลด์ผู้บริหาร' : 'รูปและข้อมูลนี้แสดงในหน้าภาพรวม แผนผังบุคลากร และรายงาน/สไลด์ผู้บริหาร · รูปย่อเหลือไม่เกิน 480 จุดก่อนอัปโหลด'} · ชื่อและบทบาทของสมาชิกแก้ที่แท็บ "สมาชิกและสิทธิ์"</p>
      <datalist id="tm-dept">${deptOpts.map((x) => `<option value="${esc(x.email)}">${esc(x.name || '')}</option>`).join('')}</datalist>
      <div class="tm-edit" id="tm-edit"></div>
      <div class="tm-add">${rights.full || rights.helpers ? `<button type="button" class="btn btn-sm" data-add="helper">${icon('plus')}เพิ่มผู้ช่วยงานจากแผนก</button>` : ''}
        ${rights.full ? `<button type="button" class="btn btn-sm btn-ghost" data-add="staff">${icon('plus')}เพิ่มบุคลากรอื่น (เช่น วิศวกร/โฟร์แมนผู้รับจ้าง)</button>` : ''}</div>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-act="tm-save">บันทึกทีมงาน</button>',
    // 1.0.29 ตั้งรูปบัญชีจากหน้านี้แล้วปิดโดยไม่บันทึกทีมงาน → หน้าที่อยู่ข้างหลังวาดใหม่ให้เห็นรูป/ตำแหน่งทันที
    onClose: () => { if (profChanged && !saved) onDone?.(); },
  });
  let profChanged = false;
  let saved = false;
  const list = m.el.querySelector('#tm-edit');
  const draw = () => {
    list.innerHTML = rows.map((x, i) => {
      const ed = editable(x);
      const dis = ed ? '' : 'disabled';
      const acc = fromAccount(x);
      const canAcc = acc && R.canEditProfile(store.me, x.email);
      const pf = acc ? store.profileOf(x.email) || {} : {};
      return `<div class="tm-erow${ed ? '' : ' is-ro'}" data-i="${i}">
        <div class="tm-ephoto">${faceHTML(x, 56)}
          ${acc ? `<small class="muted">${pf.v ? 'รูปจากบัญชี' : 'บัญชียังไม่มีรูป'}</small>${canAcc ? `<button type="button" class="link-btn" data-acc="${i}">${icon(pf.v ? 'edit' : 'upload')}${R.norm(x.email) === me ? 'ตั้งรูปของฉัน' : 'ตั้งรูปบัญชีนี้'}</button>` : ''}${x.photo && ed && !pf.v ? `<button type="button" class="link-btn" data-nophoto="${i}" title="รูปที่แนบในโครงการนี้ (รุ่น 1.0.27)">เอารูปเดิมออก</button>` : ''}`
            : ed ? `<label role="button" tabindex="0" data-file-btn class="link-btn">${icon('upload')}${x.photo ? 'เปลี่ยนรูป' : 'ใส่รูป'}<input type="file" accept="image/jpeg,image/png,image/webp" data-photo="${i}" hidden></label>${x.photo ? `<button type="button" class="link-btn" data-nophoto="${i}">เอารูปออก</button>` : ''}` : ''}</div>
        <div class="tm-efields">
          ${x.member ? `<div class="tm-ename"><b>${esc(x.name)}</b> <span class="muted small">${esc(ROLE_LABEL(x))}${x.email ? ` · ${esc(x.email)}` : ''}</span></div>`
            : `<div class="tm-egrid2"><label class="field"><span>ชื่อ–สกุล</span><input data-f="name" value="${esc(x.name)}" maxlength="120" ${dis} required></label>
              <label class="field"><span>${x.role === 'helper' ? 'อีเมล (คนในแผนก)' : 'อีเมล (ไม่บังคับ)'}</span><input data-f="email" type="email" value="${esc(x.email)}" ${x.role === 'helper' ? 'list="tm-dept"' : ''} ${dis}></label></div>
              ${rights.full ? `<label class="field field-inline"><span>เป็น</span><select data-f="role" ${dis}>${Object.entries(R.TEAM_ROLES).map(([k, l]) => `<option value="${k}" ${x.role === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : `<span class="tag">${esc(R.TEAM_ROLES[x.role])}</span>`}`}
          ${acc && (pf.title || pf.org || pf.phone) ? `<p class="tm-acc small">${icon('user')}${esc([pf.title, pf.org, pf.phone && `โทร ${pf.phone}`].filter(Boolean).join(' · '))} <span class="muted">(จากบัญชี)</span></p>` : ''}
          ${acc && (pf.title || pf.org) ? '' : `<div class="tm-egrid"><label class="field"><span>ตำแหน่ง${acc ? ' <small class="muted">(ใช้เมื่อบัญชียังไม่ได้ใส่)</small>' : ''}</span><input data-f="title" value="${esc(x.title)}" maxlength="120" placeholder="เช่น วศ.6 / วิศวกรโครงการ" ${dis}></label>
            <label class="field"><span>หน่วยงาน/บริษัท</span><input data-f="org" value="${esc(x.org)}" maxlength="120" ${dis}></label>
            <label class="field"><span>โทรศัพท์</span><input data-f="phone" value="${esc(x.phone)}" maxlength="40" inputmode="tel" ${dis}></label></div>`}
          <label class="field"><span>${x.role === 'helper' ? 'มาช่วยทำอะไร' : 'หน้าที่/หมายเหตุ'} <small class="muted">(แสดงในสไลด์ผู้บริหาร)</small></span><input data-f="note" value="${esc(x.note)}" maxlength="300" placeholder="${x.role === 'helper' ? 'เช่น ช่วยตรวจแบบโครงสร้าง / ช่วยคุมงานเทคอนกรีต' : ''}" ${dis}></label>
          <div class="tm-eopts"><label class="check"><input type="checkbox" data-f="show" ${x.show ? 'checked' : ''} ${rights.full || (rights.helpers && x.role === 'helper') ? '' : 'disabled'}><span>แสดงในแผนผัง/สไลด์ผู้บริหาร</span></label>
            ${!x.member && ed ? `<button type="button" class="link-btn tm-del" data-del="${i}">${icon('trash')}เอาออก</button>` : ''}</div>
        </div></div>`;
    }).join('') || '<p class="muted">ยังไม่มีสมาชิก</p>';
    fillFaces(list);
    list.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('change', () => {
      const x = rows[+inp.closest('[data-i]').dataset.i];
      x[inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value.trim();
      if (inp.dataset.f === 'email' && x.role === 'helper' && !x.name && x.email) x.name = store.personName(x.email) || '';
      if (inp.dataset.f === 'role' || (inp.dataset.f === 'email' && !list.querySelector(`[data-i="${inp.closest('[data-i]').dataset.i}"] [data-f="name"]`).value)) draw();
    }));
    list.querySelectorAll('[data-photo]').forEach((inp) => inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return;
      const x = rows[+inp.dataset.photo];
      const lab = inp.closest('label');
      lab.classList.add('is-busy');
      try {
        const rec = await store.uploadTeamPhoto(p.id, f);
        x.photo = rec.id;
        draw();
      } catch (ex) { toast(ex.message, 'bad', 6000); lab.classList.remove('is-busy'); }
    }));
    list.querySelectorAll('[data-nophoto]').forEach((b) => b.addEventListener('click', () => { rows[+b.dataset.nophoto].photo = ''; draw(); }));
    list.querySelectorAll('[data-acc]').forEach((b) => b.addEventListener('click', () => { const x = rows[+b.dataset.acc]; openProfileEditor(x.email, { name: x.name, onDone: () => { profChanged = true; draw(); } }); }));
    list.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const x = rows[+b.dataset.del];
      if (x.name && !(await confirmBox({ title: 'เอาออกจากทีมงาน', message: `เอา "${esc(x.name)}" ออกจากทีมงานของโครงการนี้?`, ok: 'เอาออก', danger: true }))) return;
      rows.splice(+b.dataset.del, 1);
      draw();
    }));
  };
  m.el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
    rows.push({ id: uid('T'), email: '', name: '', role: b.dataset.add, title: '', org: '', phone: '', note: '', photo: '', show: true, member: false });
    draw();
    const row = list.lastElementChild;
    row?.scrollIntoView({ block: 'nearest' });
    setTimeout(() => row?.querySelector(b.dataset.add === 'helper' ? 'input[data-f="email"]' : 'input[data-f="name"]')?.focus(), 60);
  }));
  draw();
  if (focus === 'helper' && (rights.full || rights.helpers)) m.el.querySelector('[data-add="helper"]')?.click();
  m.el.querySelector('[data-act="tm-save"]').addEventListener('click', async (e) => {
    const bad = rows.find((x) => !x.member && !x.name && !x.email);
    if (bad) { toast('ใส่ชื่อของบุคคลที่เพิ่ม (หรือเอาแถวว่างออก)', 'bad'); return; }
    const badMail = rows.find((x) => !x.member && x.email && !R.validEmail(R.norm(x.email)));
    if (badMail) { toast(`"${badMail.email}" ไม่ใช่อีเมลที่ถูกต้อง`, 'bad'); return; }
    // สมาชิก: เก็บเฉพาะข้อมูลเพิ่ม (รูป ตำแหน่ง …) ที่มีค่า · บุคคลเพิ่มเติม: เก็บทั้งหมด
    const out = [];
    for (const x of rows) {
      const extra = { title: x.title || '', org: x.org || '', phone: x.phone || '', note: x.note || '', photo: x.photo || '', show: x.show !== false };
      if (x.member) {
        const keep = x.id || extra.title || extra.org || extra.phone || extra.note || extra.photo || !extra.show;
        if (keep) out.push({ id: x.id || uid('T'), email: x.email, name: '', role: 'staff', ...extra });
      } else out.push({ id: x.id || uid('T'), email: x.email ? R.norm(x.email) : '', name: x.name, role: x.role === 'helper' ? 'helper' : 'staff', ...extra });
    }
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveTeam(p.id, out);
      toast('บันทึกทีมงานแล้ว');
      saved = true;
      m.close();
      onDone?.();
    } catch (ex) { toast(ex.message, 'bad', 7000); setBusy(btn, false); }
  });
}
