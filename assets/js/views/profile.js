// 1.0.28 รูปและข้อมูลของบัญชีผู้ใช้ — เจ้าของบัญชีตั้งเอง หรือผู้ดูแลระบบตั้งให้จากหลังบ้าน (บัญชีผู้ใช้งาน)
// รูปนี้ใช้ทุกโครงการ: แผนผังทีมงาน รายงานสรุปและสไลด์ผู้บริหาร (ผู้ควบคุมงาน/ผู้ช่วยงาน) โดยไม่ต้องแนบรูปซ้ำในแต่ละโครงการ
import { store } from '../store.js';
import { esc, icon, toast, setBusy, fmt, openModal } from '../ui.js';

const R = globalThis.PTRules;
const SIZE = 240;
export const initials = (n) => String(n || '?').trim().replace(/^(นาย|นางสาว|นาง|น\.ส\.|ดร\.|Mr\.?|Ms\.?|Mrs\.?)\s*/i, '').charAt(0).toUpperCase() || '?';

/** รูปจากไฟล์ → สี่เหลี่ยมจัตุรัส (ครอปกลางภาพ) 240 จุด JPEG ไม่เกินขนาดที่ระบบเก็บได้ */
export async function avatarFromFile(file) {
  if (!/^image\/(jpeg|png|webp|gif|bmp)$/.test(file?.type || '') && !/^image\//.test(file?.type || '')) throw new Error('เลือกไฟล์รูปภาพ (JPG/PNG)');
  if (file.size > 25 * 1048576) throw new Error('ไฟล์รูปใหญ่เกิน 25 MB');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('เปิดรูปนี้ไม่ได้ — ลองไฟล์ JPG/PNG อื่น'); }
  const s = Math.min(bmp.width, bmp.height);
  // รูปแนวตั้ง (ถ่ายคน): ครอปค่อนไปด้านบนให้เห็นหน้า
  const sx = (bmp.width - s) / 2;
  const sy = bmp.height > bmp.width ? Math.max(0, (bmp.height - s) * 0.25) : (bmp.height - s) / 2;
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, SIZE, SIZE);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, sx, sy, s, s, 0, 0, SIZE, SIZE);
  bmp.close?.();
  for (const q of [0.86, 0.78, 0.68, 0.58, 0.48]) {
    const url = c.toDataURL('image/jpeg', q);
    if (url.length <= R.PROFILE_PHOTO_MAX && R.validProfilePhoto(url)) return url;
  }
  throw new Error('ย่อรูปไม่ได้ — ลองรูปอื่น');
}

/** วงกลมรูปของบัญชี (โหลดรูปภายหลังด้วย fillAvatars) */
export function avatarHTML(email, name, size = 48) {
  const pf = store.profileOf(email);
  return `<span class="tm-face" style="--sz:${size}px" data-pf="${esc(R.norm(email))}" aria-hidden="true">${pf?.v ? `<img alt="" data-avatar="${esc(R.norm(email))}">` : ''}<b>${esc(initials(name || pf?.name || email))}</b></span>`;
}
/**
 * 1.0.29 เปลี่ยนรูปของบัญชีนี้ทุกจุดที่แสดงอยู่ทันที (แผนผังทีมงานหลังหน้าต่าง รายการบัญชี สรุปผู้บริหาร ฯลฯ)
 * url ว่าง = เอารูปออก (แสดงอักษรย่อ) · รูปทีมงานเดิมของโครงการ (data-face) ไม่ถูกแทนเมื่อเอารูปบัญชีออก
 */
export function pushFace(email, url) {
  const e = R.norm(email);
  document.querySelectorAll('.tm-face[data-pf]').forEach((face) => {
    if (face.dataset.pf !== e) return;
    let img = face.querySelector('img');
    if (url) {
      if (!img) { img = document.createElement('img'); img.alt = ''; face.prepend(img); }
      img.removeAttribute('data-face');
      img.dataset.avatar = e;
      img.src = url;
      face.classList.add('has-img');
    } else if (img && img.dataset.avatar) { img.remove(); face.classList.remove('has-img'); }
  });
}
export function fillAvatars(root) {
  root.querySelectorAll('img[data-avatar]').forEach(async (img) => {
    const url = await store.avatarSrc(img.dataset.avatar).catch(() => '');
    if (url && img.isConnected) { img.src = url; img.closest('.tm-face')?.classList.add('has-img'); }
  });
}

/**
 * หน้าต่างตั้งรูปและข้อมูลของบัญชี — email = บัญชีที่แก้ (ของตัวเอง หรือผู้ดูแลระบบแก้ให้ผู้อื่น)
 */
export function openProfileEditor(email, { name = '', onDone } = {}) {
  const e = R.norm(email);
  if (!store.profilesOn) { toast(store.mode === 'gas' ? 'ตั้งรูปบัญชีได้หลังอัปเดต Code.gs เป็น 1.0.28' : 'ระบบ SharePoint/OneDrive ยังไม่รองรับรูปบัญชีผู้ใช้ — ใช้รูปทีมงานของโครงการแทน', 'bad', 6000); return; }
  if (!R.canEditProfile(store.me, e)) { toast('แก้รูปและข้อมูลได้เฉพาะบัญชีของตัวเอง', 'bad'); return; }
  const pf = store.profileOf(e) || {};
  const mine = R.norm(store.me.email) === e;
  const who = name || pf.name || store.personName(e) || e;
  let photo; // undefined = คงเดิม · '' = เอาออก · data URL = รูปใหม่
  const m = openModal({
    title: mine ? 'รูปและข้อมูลของฉัน' : `รูปและข้อมูลบัญชี — ${who}`, size: 'md',
    body: `<div class="pf-edit">
      <div class="pf-photo">${avatarHTML(e, who, 120)}
        <div class="pf-btns"><label role="button" tabindex="0" data-file-btn class="btn btn-sm">${icon('upload')}<span>${pf.v ? 'เปลี่ยนรูป' : 'เลือกรูป'}</span><input type="file" accept="image/*" id="pf-file" hidden></label>
        <button type="button" class="btn btn-sm btn-ghost" id="pf-rm"${pf.v ? '' : ' hidden'}>${icon('trash')}เอารูปออก</button></div>
        <small class="hint">ระบบครอปเป็นสี่เหลี่ยมจัตุรัสและย่อให้เอง · ใช้รูปหน้าตรงที่เห็นหน้าชัด</small></div>
      <div class="pf-fields">
        <div class="field"><span>บัญชี</span><div class="acc-line">${icon('mail')}<span><b>${esc(who)}</b><small>${esc(e)}</small></span></div></div>
        <label class="field"><span>ตำแหน่ง</span><input id="pf-title" value="${esc(pf.title || '')}" maxlength="120" placeholder="เช่น วศ.6 / หัวหน้าแผนก"></label>
        <label class="field"><span>หน่วยงาน/สังกัด</span><input id="pf-org" value="${esc(pf.org || '')}" maxlength="120" placeholder="เช่น แผนกโยธา กอง..."></label>
        <label class="field"><span>โทรศัพท์</span><input id="pf-phone" value="${esc(pf.phone || '')}" maxlength="40" inputmode="tel"></label>
      </div></div>
      <p class="hint">${icon('users')}รูปและตำแหน่งนี้แสดงในแผนผังทีมงานของทุกโครงการที่บัญชีนี้มีบทบาท และในรายงานสรุป/สไลด์ผู้บริหาร${mine ? '' : ' · เจ้าของบัญชีเปลี่ยนเองได้ที่ ตั้งค่า › บัญชีของฉัน'}</p>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-act="pf-save">บันทึก</button>',
  });
  const box = m.el.querySelector('.pf-photo');
  fillAvatars(box);
  const show = (url) => {
    const face = box.querySelector('.tm-face');
    let img = face.querySelector('img');
    if (url) {
      if (!img) { img = document.createElement('img'); img.alt = ''; face.prepend(img); }
      img.src = url; face.classList.add('has-img');
    } else { img?.remove(); face.classList.remove('has-img'); }
    m.el.querySelector('#pf-rm').hidden = !url;
  };
  m.el.querySelector('#pf-file').addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try { photo = await avatarFromFile(f); show(photo); } catch (ex) { toast(ex.message, 'bad', 6000); }
  });
  m.el.querySelector('#pf-rm').addEventListener('click', () => { photo = ''; show(''); });
  m.el.querySelector('[data-act="pf-save"]').addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveProfile({ email: e, title: m.el.querySelector('#pf-title').value, org: m.el.querySelector('#pf-org').value, phone: m.el.querySelector('#pf-phone').value, ...(photo !== undefined ? { photo } : {}) });
      toast('บันทึกรูปและข้อมูลแล้ว');
      m.close();
      // 1.0.29 เห็นรูปใหม่ทันทีทุกจุด แล้วให้หน้าที่เปิดอยู่วาดใหม่ (ตำแหน่ง/หน่วยงาน)
      pushFace(e, photo !== undefined ? photo : await store.avatarSrc(e).catch(() => ''));
      onDone?.();
      window.dispatchEvent(new CustomEvent('pt:profile', { detail: { email: e } }));
    } catch (ex) { toast(ex.message, 'bad', 7000); setBusy(btn, false); }
  });
}

/** กล่องในตั้งค่า › บัญชีของฉัน */
export function myProfileBlock() {
  const me = store.me;
  if (!me?.email || store.legacy) return '';
  if (!store.profilesOn) {
    return store.mode === 'sharepoint' || store.mode === 'onedrive'
      ? `<p class="hint">${icon('user')}รูปบัญชีผู้ใช้ยังไม่รองรับระบบ SharePoint/OneDrive — ใส่รูปที่ "ทีมงานโครงการ" ในหน้าภาพรวมของแต่ละโครงการแทน</p>` : '';
  }
  const pf = store.profileOf(me.email) || {};
  return `<div class="pf-mine" id="pf-mine">${avatarHTML(me.email, me.name, 64)}
    <div><b>รูปและข้อมูลของฉัน</b><small>${esc([pf.title, pf.org].filter(Boolean).join(' · ') || 'ยังไม่ได้ใส่ตำแหน่ง/หน่วยงาน')}</small>
      <small class="muted">แสดงในแผนผังทีมงานของทุกโครงการที่คุณมีบทบาท และในสไลด์ผู้บริหาร</small></div>
    <button type="button" class="btn btn-sm" data-act="pf-mine">${icon('edit')}${pf.v ? 'เปลี่ยนรูป/ข้อมูล' : 'ใส่รูปของฉัน'}</button></div>`;
}
export function bindMyProfile(el, rerender) {
  const box = el.querySelector('#pf-mine');
  if (!box) return;
  fillAvatars(box);
  box.querySelector('[data-act="pf-mine"]').addEventListener('click', () => openProfileEditor(store.me.email, { name: store.me.name, onDone: rerender }));
}

// ---------- หลังบ้าน: บัญชีผู้ใช้งานทั้งหมด (ผู้ดูแลระบบ) ----------
const ROLE_TAGS = (a) => [a.admin && ['ผู้ดูแลระบบ', 'tag-bad'], a.exec && ['ผู้บริหาร', 'tag-warn'], a.dept && ['คนในแผนก', 'tag-ok'], a.creator && ['สร้างโครงการได้', '']].filter(Boolean);
export function accountsSectionHTML() {
  const me = store.me;
  if (store.legacy || !me?.isAdmin || !store.profilesOn) {
    if (me?.isAdmin && store.mode === 'gas' && !store.legacy && store.serverOutdated('1.0.28')) {
      return `<section class="panel" id="sys-accounts"><header class="panel-head"><h2>บัญชีผู้ใช้งาน</h2></header><p class="notice notice-warn">${icon('alert')}<span>ดูทุกบัญชีและตั้งรูปให้แต่ละคนได้หลังอัปเดต Code.gs เป็น 1.0.28</span></p></section>`;
    }
    return '';
  }
  return `<section class="panel" id="sys-accounts">
    <header class="panel-head"><h2>บัญชีผู้ใช้งาน</h2><span class="muted">ทุกบัญชีที่เข้าสู่ระบบแล้ว สมาชิกโครงการ และรายชื่อในค่ากลาง — ตั้งรูป/ตำแหน่งให้แต่ละคนได้</span></header>
    <div class="ac-tools"><label class="field field-inline ac-search"><span>${icon('search')}</span><input type="search" id="ac-q" placeholder="ค้นหาชื่อ อีเมล หรือโครงการ" aria-label="ค้นหาบัญชี"></label>
      <label class="field field-inline"><span>แสดง</span><select id="ac-f"><option value="">ทั้งหมด</option><option value="nophoto">ยังไม่มีรูป</option><option value="internal">ภายใน (ไม่รวมผู้รับจ้าง)</option><option value="contractor">ผู้รับจ้าง</option><option value="never">ยังไม่เคยเข้าสู่ระบบ</option><option value="away">ไม่อยู่วันนี้</option></select></label>
      <span class="muted small" id="ac-n"></span></div>
    <div id="ac-list" class="ac-list"><p class="muted">กำลังโหลดรายชื่อบัญชี…</p></div>
    ${store.mode === 'gas' && !store.serverOutdated('1.0.29') ? `<div class="ac-sec"><h3>${icon('shield')}ไฟล์ของโครงการกับผู้รับจ้าง</h3>
      <p class="muted small">ตั้งแต่ 1.0.29 ระบบแชร์โฟลเดอร์ Google Drive ของโครงการให้เฉพาะเจ้าหน้าที่ — ผู้รับจ้างเปิดไฟล์ผ่านระบบเท่านั้น และไม่เห็นเอกสารที่ผู้ควบคุมงานออก (รายงานประจำวัน/สัปดาห์ ใบสั่งการ ไฟล์ห้องภายใน) · กดปุ่มนี้ครั้งเดียวเพื่อถอนสิทธิ์ดูโฟลเดอร์ที่เคยแชร์ให้ผู้รับจ้างไว้ก่อนหน้า</p>
      <button type="button" class="btn btn-sm" data-act="revoke-con">${icon('lock')}ถอนสิทธิ์ดูโฟลเดอร์ Drive ของผู้รับจ้าง (ทุกโครงการ)</button></div>` : ''}
  </section>`;
}
export function bindAccounts(el) {
  const sec = el.querySelector('#sys-accounts');
  const listEl = sec?.querySelector('#ac-list');
  if (!listEl) return;
  let all = [];
  const awayNowOf = (a) => R.awayNow(a.away, store.thaiNow().date); // 1.0.44
  const isCon = (a) => a.projects.length && a.projects.every((x) => x.role === 'contractor');
  const draw = () => {
    const q = sec.querySelector('#ac-q').value.trim().toLowerCase();
    const f = sec.querySelector('#ac-f').value;
    const rows = all.filter((a) => (!q || [a.name, a.email, a.title, a.org, ...a.projects.map((x) => `${x.code} ${x.name}`)].join(' ').toLowerCase().includes(q))
      && (!f || (f === 'nophoto' ? !a.v : f === 'internal' ? !isCon(a) : f === 'contractor' ? isCon(a) : f === 'never' ? !a.user : f === 'away' ? !!awayNowOf(a) : true)));
    sec.querySelector('#ac-n').textContent = `${rows.length.toLocaleString('th-TH')} จาก ${all.length.toLocaleString('th-TH')} บัญชี · มีรูป ${all.filter((a) => a.v).length.toLocaleString('th-TH')}`;
    if (!rows.length) { listEl.innerHTML = '<p class="muted">ไม่พบบัญชีที่ตรงกับการค้นหา</p>'; return; }
    listEl.innerHTML = `<ul class="ac-rows">${rows.slice(0, 300).map((a) => {
      const ps = a.projects;
      const roleCount = {};
      ps.forEach((x) => { const l = x.role === 'helper' ? 'ผู้ช่วยงาน' : R.ROLES[x.role]?.label || x.role; roleCount[l] = (roleCount[l] || 0) + 1; });
      return `<li class="ac-row">${avatarHTML(a.email, a.name, 44)}
        <div class="ac-who"><b>${esc(a.name || a.email)}</b><small>${esc(a.email)}</small>${a.title || a.org ? `<small>${esc([a.title, a.org].filter(Boolean).join(' · '))}</small>` : ''}${awayNowOf(a) ? `<span class="away-chip">${icon('clock')}ไม่อยู่ถึง ${esc(fmt.date(a.away.until))}</span>` : ''}</div>
        <div class="ac-roles">${ROLE_TAGS(a).map(([l, c]) => `<span class="tag ${c}">${esc(l)}</span>`).join('')}
          ${ps.length ? `<span class="ac-proj" title="${esc(ps.map((x) => `${x.code || x.name} — ${x.role === 'helper' ? 'ผู้ช่วยงาน' : R.ROLES[x.role]?.label || x.role}`).join('\n'))}">${ps.length.toLocaleString('th-TH')} โครงการ · ${esc(Object.entries(roleCount).map(([l, n]) => `${l}${n > 1 ? ` ${n}` : ''}`).join(', '))}</span>` : (ROLE_TAGS(a).length ? '' : '<span class="muted small">ยังไม่มีบทบาท</span>')}</div>
        <div class="ac-login">${a.user ? `<small>เข้าสู่ระบบล่าสุด</small>${esc(a.lastLoginAt ? fmt.dateTime(a.lastLoginAt) : '–')}` : '<small class="muted">ยังไม่เคยเข้าสู่ระบบ</small>'}</div>
        <button type="button" class="btn btn-sm" data-pf="${esc(a.email)}">${icon(a.v ? 'edit' : 'upload')}${a.v ? 'แก้รูป/ข้อมูล' : 'ใส่รูป'}</button></li>`;
    }).join('')}</ul>${rows.length > 300 ? '<p class="muted small">แสดง 300 บัญชีแรก — ค้นหาเพื่อดูบัญชีอื่น</p>' : ''}`;
    fillAvatars(listEl);
  };
  const load = async () => {
    try {
      all = await store.accounts();
      // ข้อมูลบัญชีที่ได้จากหลังบ้าน → ใช้แสดงรูปได้ทันที
      const known = new Set((store.data.profiles || []).map((x) => R.norm(x.email)));
      for (const a of all) if (a.v && !known.has(a.email)) store.data.profiles.push({ email: a.email, name: a.name, title: a.title, org: a.org, phone: a.phone, v: a.v });
      draw();
    } catch (ex) { listEl.innerHTML = `<p class="notice notice-bad">${icon('alert')}<span>${esc(ex.message)}</span></p>`; }
  };
  sec.querySelector('[data-act="revoke-con"]')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    setBusy(btn, true, 'กำลังถอนสิทธิ์…');
    try {
      const r = await store.backend.revokeContractorDrive();
      toast(`ถอนสิทธิ์ผู้รับจ้างแล้ว ${r.removed} รายการ จาก ${r.projects} โครงการ${r.errors ? ` · ไม่สำเร็จ ${r.errors} (ตรวจใน Drive)` : ''}`, r.errors ? 'bad' : 'ok', 8000);
    } catch (ex) { toast(ex.message, 'bad', 7000); }
    setBusy(btn, false);
  });
  sec.querySelector('#ac-q').addEventListener('input', draw);
  sec.querySelector('#ac-f').addEventListener('change', draw);
  listEl.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-pf]');
    if (!b) return;
    const a = all.find((x) => x.email === b.dataset.pf);
    openProfileEditor(b.dataset.pf, { name: a?.name, onDone: load });
  });
  load();
}

/** ผู้ช่วยงานจากแผนก: รายชื่อบัญชีที่เลือกได้ (คนในแผนก + บัญชีที่รู้จัก) */
export function deptPeople() {
  const S = store.settings;
  const out = new Map();
  R.parseList(S.deptMembers).forEach((e) => { e = R.norm(e); if (R.validEmail(e)) out.set(e, store.personName(e)); });
  for (const x of store.data.profiles || []) if (!out.has(R.norm(x.email)) && (store.me.isDept || store.me.isAdmin || store.me.isExec)) out.set(R.norm(x.email), x.name || '');
  return [...out.entries()].map(([email, name]) => ({ email, name }));
}
