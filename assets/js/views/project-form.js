// ฟอร์มข้อมูลโครงการ (ใช้ทั้งตอนสร้างใหม่และในแท็บตั้งค่า)
import { store, conf, saveConf } from '../store.js';
import { newProject, PROJECT_STATUS } from '../defaults.js';
import { METHODS, addDays, num } from '../calc.js';
import { esc, openModal, toast, setBusy, icon, fmt, fieldError } from '../ui.js';

const R = globalThis.PTRules;

export function projectFieldsHTML(p, { full = true } = {}) {
  const S = store.settings;
  const types = [...new Set([...(S.projectTypes || []), ...store.data.projects.map((x) => x.type).filter(Boolean)])];
  const cs = R.isTrue(p.countStart);
  const dur = p.startDate && p.endDate ? R.contractDuration(p.startDate, p.endDate, cs) || '' : '';
  return `
  <div class="form-grid">
    <label class="field span-2"><span>ชื่อโครงการ <em>*</em></span>
      <input name="name" value="${esc(p.name)}" required placeholder="เช่น ก่อสร้างอาคารโรงพัสดุ คสล. 1 ชั้น" autocomplete="off"></label>
    <div class="field pf-code"><span id="pf-code-l">รหัสโครงการ</span><input aria-labelledby="pf-code-l" name="code" value="${esc(p.code)}" maxlength="60" placeholder="เช่น CN-69-001" autocomplete="off" spellcheck="false">
      ${codeFixHTML(p.code)}</div>
    <label class="field"><span>ประเภทโครงการ</span>
      <input name="type" list="dl-types" value="${esc(p.type)}" placeholder="เลือกหรือพิมพ์ประเภทใหม่">
      <datalist id="dl-types">${types.map((t) => `<option value="${esc(t)}">`).join('')}</datalist></label>
    <label class="field"><span>ผู้รับจ้าง</span><input name="contractor" value="${esc(p.contractor)}"></label>
    <label class="field"><span>เลขที่สัญญา</span><input name="contractNo" value="${esc(p.contractNo)}"></label>
    <fieldset class="field span-2 pf-dur">
      <legend>ระยะเวลาสัญญา</legend>
      <div class="pf-dur-row">
        <label><span>วันเริ่มสัญญา</span><input type="date" name="startDate" value="${esc(p.startDate)}"></label>
        <label><span>ระยะเวลา (วัน)</span><input type="number" min="1" step="1" name="duration" value="${dur}" inputmode="numeric"></label>
        <label><span>วันสิ้นสุดสัญญา</span><input type="date" name="endDate" value="${esc(p.endDate)}"></label>
      </div>
      <div class="pf-count" role="radiogroup" aria-label="วิธีนับระยะเวลา">
        <label class="check"><input type="radio" name="countStart" value="1" ${cs ? 'checked' : ''}><span>นับวันเริ่มสัญญาเป็นวันที่ 1<small>สิ้นสุด = เริ่ม + ระยะเวลา − 1</small></span></label>
        <label class="check"><input type="radio" name="countStart" value="0" ${cs ? '' : 'checked'}><span>เริ่มนับถัดจากวันเริ่มสัญญา<small>สิ้นสุด = เริ่ม + ระยะเวลา</small></span></label>
      </div>
      <p class="hint pf-dur-note" aria-live="polite"></p>
      ${store.mode === 'gas' && store.serverOutdated('1.0.20') ? `<p class="notice notice-warn">${icon('alert')}<span>Code.gs ยังเป็นเวอร์ชัน ${esc(store.meta.version || 'เก่า')} — วันที่บันทึกได้ตามปกติ แต่ระบบจะยังไม่จำวิธีนับวัน จนกว่าจะอัปเดต Code.gs เป็น 1.0.20</span></p>` : ''}
    </fieldset>
    <label class="field"><span>มูลค่าสัญญา (บาท)</span>
      <input name="contractValue" value="${p.contractValue === '' || p.contractValue == null ? '' : esc(p.contractValue)}" inputmode="decimal" placeholder="ไม่ระบุ = ใช้ยอดรวม BOQ"></label>
    <label class="field"><span>ผู้ควบคุมงาน</span><input name="manager" value="${esc(p.manager)}"></label>
    ${full ? `
    <label class="field"><span>สถานะโครงการ</span>
      <select name="status">${Object.entries(PROJECT_STATUS).map(([k, v]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field"><span>หน่วยงานเจ้าของโครงการ</span><input name="owner" value="${esc(p.owner)}"></label>
    <label class="field"><span>สถานที่</span><input name="location" value="${esc(p.location)}"></label>
    <label class="field"><span>พิกัดหน้างาน <small class="muted">ใช้ดึงสภาพอากาศในรายงานประจำวัน</small></span><input name="geo" value="${esc(p.geo || '')}" placeholder="เช่น 13.8072, 100.5579" inputmode="decimal" autocomplete="off"></label>
    <label class="field"><span>ป้ายกำกับ</span><input name="tags" value="${esc((p.tags || []).join(', '))}" placeholder="คั่นด้วยจุลภาค เช่น งบลงทุน, ด่วน"></label>
    <label class="field span-2"><span>รายละเอียดโครงการ</span><textarea name="description" rows="3">${esc(p.description)}</textarea></label>
    <h3 class="sub-h span-2">ข้อมูลหัวแบบฟอร์ม <small class="muted">ใช้ในแบบ FM-001 · FM-002 · หนังสือขออนุมัติ PT-F01 · Daily Report PT-F07</small></h3>
    <label class="field"><span>แผนก</span><input name="orgSection" value="${esc(p.orgSection || '')}" list="dl-osec" maxlength="120"></label>
    <label class="field"><span>กอง</span><input name="orgDivision" value="${esc(p.orgDivision || '')}" list="dl-odiv" maxlength="120"></label>
    <label class="field"><span>ฝ่าย</span><input name="orgDept" value="${esc(p.orgDept || '')}" list="dl-odep" maxlength="120"></label>
    <label class="field"><span>เลขที่งาน (PM-Order กอง)</span><input name="pmOrder" value="${esc(p.pmOrder || '')}" maxlength="120"></label>
    <label class="field"><span>วันที่ลงนามสัญญา</span><input type="date" name="contractDate" value="${esc(p.contractDate || '')}"></label>
    <label class="field span-2"><span>ผู้แทนผู้รับจ้าง <small class="muted">เว้นว่าง = ใช้ชื่อผู้รับจ้างคนแรกในแท็บสมาชิก</small></span><input name="contractorRep" value="${esc(p.contractorRep || '')}" maxlength="200"></label>
    ${['orgSection', 'orgDivision', 'orgDept'].map((k, i) => `<datalist id="${['dl-osec', 'dl-odiv', 'dl-odep'][i]}">${[...new Set(store.data.projects.map((x) => x[k]).filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`).join('')}
    ` : `
    <label class="field span-2"><span>คิดความคืบหน้าจาก</span>
      <select name="progressMethod">${Object.entries(METHODS).map(([k, m]) => `<option value="${k}" ${p.progressMethod === k ? 'selected' : ''}>${m.label}</option>`).join('')}</select>
      <small class="hint">เปลี่ยนได้ภายหลังที่แท็บตั้งค่าของโครงการ</small></label>
    `}
  </div>`;
}

/** 1.0.16 รหัสโครงการที่พิมพ์บนแป้นไทยโดยไม่ตั้งใจ (เช่น "่ดนไ่ด") — เตือนและแปลงเป็นปุ่มภาษาอังกฤษให้ */
function codeFixHTML(code) {
  if (!R.looksMistyped(code)) return '<p class="pf-codefix" hidden></p>';
  const en = R.thaiKeysToEn(code).toUpperCase();
  return `<p class="pf-codefix notice notice-warn" role="alert">${icon('alert')}<span>รหัสนี้อ่านไม่ออก (น่าจะพิมพ์ตอนแป้นเป็นภาษาไทย) — รหัสจะไปอยู่ในหัวอีเมลและชื่อไฟล์ <button type="button" class="btn btn-sm" data-codefix="${esc(en)}">เปลี่ยนเป็น ${esc(en)}</button></span></p>`;
}
function bindCodeFix(form) {
  const inp = form.elements.code;
  if (!inp) return;
  const box = inp.closest('.field');
  const draw = () => {
    const old = box.querySelector('.pf-codefix');
    const tmp = document.createElement('div');
    tmp.innerHTML = codeFixHTML(inp.value.trim());
    old.replaceWith(tmp.firstElementChild);
  };
  inp.addEventListener('input', draw);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-codefix]');
    if (!b) return;
    inp.value = b.dataset.codefix;
    draw();
    inp.focus();
  });
}

/** ผูกการคำนวณวันสิ้นสุด ⇄ ระยะเวลา (ตามวิธีนับวันของสัญญา) + ตรวจรหัสโครงการ
 *  แก้วันเริ่ม / ระยะเวลา / วิธีนับ → คิดวันสิ้นสุดให้ · แก้วันสิ้นสุดเอง → คิดระยะเวลาให้ (ขยายเวลา/ปรับวันได้เสมอ) */
export function bindDateSync(form) {
  bindCodeFix(form);
  const s = form.elements.startDate, d = form.elements.duration, e = form.elements.endDate;
  if (!s || !d || !e) return;
  const cs = () => form.querySelector('input[name="countStart"]:checked')?.value === '1';
  const note = form.querySelector('.pf-dur-note');
  const iso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const show = () => {
    if (!note) return;
    const n = Math.round(+d.value);
    if (iso(s.value) && iso(e.value) && e.value < s.value) { note.className = 'hint pf-dur-note is-bad'; note.textContent = 'วันสิ้นสุดสัญญาอยู่ก่อนวันเริ่มสัญญา'; return; }
    note.className = 'hint pf-dur-note';
    note.textContent = iso(s.value) && iso(e.value) && n > 0
      ? `${cs() ? `วันที่ 1 = ${fmt.date(s.value)}` : `วันที่ 1 = ${fmt.date(addDays(s.value, 1))} (ถัดจากวันเริ่ม)`} · วันที่ ${fmt.num(n, 0)} = ${fmt.date(e.value)} — แก้วันสิ้นสุดเองได้ เช่น เมื่อได้รับอนุมัติขยายเวลา ระบบคิดระยะเวลาใหม่ให้`
      : 'ใส่วันเริ่มและระยะเวลา ระบบคิดวันสิ้นสุดให้ (หรือใส่วันสิ้นสุด ระบบคิดระยะเวลาให้)';
  };
  const toEnd = () => { if (iso(s.value) && +d.value > 0) e.value = R.contractEnd(s.value, +d.value, cs()); };
  const toDur = () => { if (iso(s.value) && iso(e.value) && e.value >= s.value) d.value = R.contractDuration(s.value, e.value, cs()); };
  d.addEventListener('input', () => { toEnd(); show(); });
  e.addEventListener('input', () => { toDur(); show(); });
  s.addEventListener('input', () => { if (+d.value > 0) toEnd(); else toDur(); show(); });
  form.querySelectorAll('input[name="countStart"]').forEach((r) => r.addEventListener('change', () => { if (+d.value > 0) toEnd(); else toDur(); show(); }));
  show();
}

export function readProjectFields(form, base) {
  const f = form.elements;
  const v = (n) => (f[n] ? f[n].value.trim() : base[n]);
  const out = { ...base };
  for (const k of ['name', 'code', 'type', 'contractor', 'contractNo', 'startDate', 'endDate', 'manager', 'status', 'owner', 'location', 'geo', 'description', 'progressMethod', 'orgSection', 'orgDivision', 'orgDept', 'pmOrder', 'contractorRep', 'contractDate']) {
    if (f[k]) out[k] = v(k);
  }
  // 1.0.37 พิกัด: รับลิงก์ Google Maps ได้ (ดึงเฉพาะตัวเลขพิกัด)
  if (f.geo) { const g = /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(out.geo || ''); out.geo = g ? `${+(+g[1]).toFixed(6)},${+(+g[2]).toFixed(6)}` : ''; }
  // 1.0.20 วิธีนับระยะเวลาสัญญา
  const csr = form.querySelector('input[name="countStart"]:checked');
  if (csr) out.countStart = csr.value === '1';
  if (f.contractValue) out.contractValue = f.contractValue.value.trim() === '' ? '' : num(f.contractValue.value);
  if (f.tags) out.tags = f.tags.value.split(',').map((t) => t.trim()).filter(Boolean);
  return out;
}

export function validateProject(p) {
  if (!p.name) return 'กรุณาระบุชื่อโครงการ';
  if (p.startDate && p.endDate && p.endDate < p.startDate) return 'วันสิ้นสุดสัญญาต้องไม่ก่อนวันเริ่มสัญญา';
  return '';
}

/** เพิ่มประเภทโครงการใหม่เข้ารายการกลางอัตโนมัติ */
export async function rememberType(type) {
  const S = store.settings;
  if (type && !(S.projectTypes || []).includes(type)) {
    await store.saveSettings({ projectTypes: [...(S.projectTypes || []), type] }).catch(() => {});
  }
}

/** โครงการที่ใช้เป็นต้นแบบได้: ที่ฉันเป็นเจ้าของหรือแก้ไขได้ (ล่าสุดก่อน) */
function copySrcs() {
  if (store.legacy) return [];
  return store.data.projects.filter((x) => !x.deletedAt && store.canView(x) && (R.isOwner(x, store.me) || store.can(x, 'editProject')))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 40);
}
/** สิ่งที่คัดลอกเข้าโครงการใหม่ (ข้อมูลเฉพาะของสัญญา เช่น ชื่อ วันที่ มูลค่า ผู้รับจ้าง ไม่คัดลอก) */
export function copyFrom(src, { team = true, docs = true, mail = true } = {}) {
  const out = {};
  if (team) {
    out.members = (src.members || []).filter((x) => x && x.role !== 'contractor' && R.norm(x.email) !== R.norm(store.me.email)).map((x) => ({ ...x }));
    for (const k of ['rolePerms', 'workflow', 'slaWarnDays', 'slaLateDays', 'ownerRole', 'ownerSeat']) if (src[k] != null && src[k] !== '') out[k] = JSON.parse(JSON.stringify(src[k]));
  }
  if (docs && Array.isArray(src.docCategories) && src.docCategories.length) out.docCategories = [...src.docCategories];
  if (docs && Array.isArray(src.qcTpl) && src.qcTpl.length) out.qcTpl = JSON.parse(JSON.stringify(src.qcTpl)); // 1.0.40 แม่แบบรายการตรวจของทีม
  if (mail && src.mailRules) out.mailRules = JSON.parse(JSON.stringify(src.mailRules));
  return out;
}

export function openProjectForm() {
  const me = store.me;
  if (!store.legacy && !me.canCreate) { toast('บัญชีนี้ยังไม่ได้รับสิทธิ์สร้างโครงการ — ติดต่อผู้ดูแลระบบ', 'bad', 6000); return; }
  const p = newProject(store.settings);
  // 1.0.11: ผู้สร้างโครงการทำหน้าที่ผู้ควบคุมงานโดยค่าเริ่มต้น — ใส่ชื่อให้ก่อน (แก้ได้)
  if (!p.manager) p.manager = (store.me.name && store.me.name !== store.me.email ? store.me.name : conf.user) || '';
  // หัวแบบฟอร์ม กฟผ.: แผนก/กอง/ฝ่าย มักเหมือนโครงการล่าสุดของผู้สร้าง
  const mine = store.data.projects.filter((x) => x.orgDivision || x.orgSection || x.orgDept).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .find((x) => !store.me.email || R.norm(x.ownerEmail) === R.norm(store.me.email)) || null;
  if (mine) Object.assign(p, { orgSection: mine.orgSection || '', orgDivision: mine.orgDivision || '', orgDept: mine.orgDept || '' });
  // 1.0.20 วิธีนับระยะเวลา: ตามโครงการล่าสุดที่เลือกไว้ · ยังไม่เคยเลือก = นับวันเริ่มสัญญาเป็นวันที่ 1
  const last = store.data.projects.filter((x) => x.countStart === true || x.countStart === false).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
  p.countStart = last ? last.countStart : true;
  const m = openModal({
    title: 'สร้างโครงการใหม่',
    size: 'lg',
    body: `${!me.email && store.mode === 'local' ? `<label class="field owner-email"><span>อีเมลของคุณ <small class="muted">(ใช้เป็นเจ้าของโครงการ และระบุสิทธิ์ในโครงการ)</small></span><input id="pf-email" type="email" placeholder="name@egat.co.th"></label>` : ''}${store.legacy ? '' : `<p class="notice owner-note">${icon('shield')}<span>${me.email ? `<b>${esc(me.name || me.email)}</b> (${esc(me.email)})` : 'คุณ'} จะเป็น<b>เจ้าของโครงการ</b> ซึ่งเป็นผู้เดียวที่แต่งตั้งผู้ควบคุมงาน ผู้รับจ้าง และคณะกรรมการได้ — ทำได้ที่แท็บ "สมาชิกและสิทธิ์" หลังสร้างโครงการ</span></p>`}
      ${copySrcs().length ? `<details class="pf-copy"><summary>${icon('copy')}ตั้งค่าเหมือนโครงการเดิม <small class="muted">ไม่ต้องตั้งทีมงาน หมวดเอกสาร และขั้นตอนพิจารณาใหม่ทุกครั้ง</small></summary>
        <div class="pf-copy-b"><label class="field"><span>คัดลอกการตั้งค่าจาก</span><select data-copy-src><option value="">— ไม่คัดลอก (ตั้งค่าใหม่) —</option>${copySrcs().map((x) => `<option value="${esc(x.id)}">${esc(x.code ? `${x.code} ` : '')}${esc(x.name)}</option>`).join('')}</select></label>
        <fieldset class="pf-copy-opts" disabled><legend class="sr-only">สิ่งที่คัดลอก</legend>
          <label class="check"><input type="checkbox" name="cp-team" checked>ทีมงานและสิทธิ์ <small class="muted">ผู้ควบคุมงาน คณะกรรมการ ผู้ติดตาม (ไม่รวมผู้รับจ้าง) · ขั้นตอนพิจารณา · เกณฑ์เตือนเรื่องค้าง — สมาชิกได้รับอีเมลแจ้ง</small></label>
          <label class="check"><input type="checkbox" name="cp-docs" checked>หมวดเอกสาร รายการเอกสารที่ต้องส่ง และแม่แบบรายการตรวจ <small class="muted">กำหนดส่งนับจากวันเริ่ม/สิ้นสุดสัญญาของโครงการใหม่</small></label>
          <label class="check"><input type="checkbox" name="cp-mail" checked>การตั้งค่าอีเมลรายงานของโครงการ</label>
          <label class="check"><input type="checkbox" name="cp-fields" checked>ประเภทงาน แท็ก วิธีคิดความคืบหน้า และหน่วยงาน</label>
        </fieldset></div></details>` : ''}
      <form class="form" id="pf" novalidate>${projectFieldsHTML(p, { full: false })}</form>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-save>สร้างโครงการ</button>',
  });
  const form = m.el.querySelector('#pf');
  bindDateSync(form);
  // 1.0.39 คัดลอกการตั้งค่าจากโครงการเดิม (แนวคิดจาก project template ของ Autodesk Construction Cloud/Procore)
  const srcSel = m.el.querySelector('[data-copy-src]');
  const opts = m.el.querySelector('.pf-copy-opts');
  const cp = (n) => !!m.el.querySelector(`[name="cp-${n}"]`)?.checked;
  srcSel?.addEventListener('change', () => {
    const src = store.project(srcSel.value);
    opts.disabled = !src;
    if (src && cp('fields')) {
      const f = form.elements;
      for (const k of ['type', 'progressMethod', 'orgSection', 'orgDivision', 'orgDept']) if (f[k] && src[k] != null && src[k] !== '') f[k].value = src[k];
      if (f.tags && Array.isArray(src.tags)) f.tags.value = src.tags.join(', ');
      toast(`ใช้การตั้งค่าของ "${src.name}" — ตรวจชื่อ วันที่ และมูลค่าสัญญาของโครงการใหม่ก่อนบันทึก`, 'info', 5000);
    }
  });
  const save = async (e) => {
    e?.preventDefault();
    const data = readProjectFields(form, p);
    const err = validateProject(data);
    if (err) { fieldError(!data.name ? form.elements.name : form.elements.endDate, err); return; }
    const em = m.el.querySelector('#pf-email');
    if (em && em.value.trim()) {
      const v = em.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { toast('อีเมลไม่ถูกต้อง', 'bad'); em.focus(); return; }
      conf.email = v; saveConf();
      window.dispatchEvent(new Event('pt:conn'));
    }
    const btn = m.el.querySelector('[data-save]');
    setBusy(btn, true, store.cloud ? `กำลังสร้างโฟลเดอร์ใน ${store.fileHost}…` : 'กำลังบันทึก…');
    const src = srcSel?.value ? store.project(srcSel.value) : null;
    if (src) Object.assign(data, copyFrom(src, { team: cp('team'), docs: cp('docs'), mail: cp('mail') }));
    try {
      const saved = await store.saveProject(data);
      await rememberType(saved.type);
      if (src && cp('docs')) {
        const reqs = store.data.reqs.filter((r) => r.projectId === src.id).sort((a, b) => (a.order || 0) - (b.order || 0)).map((r) => ({ title: r.title, category: r.category, dueType: r.dueType, dueDays: r.dueDays, dueDate: r.dueType === 'date' ? '' : r.dueDate, note: r.note }));
        if (reqs.length) await store.saveRequired(saved.id, reqs).catch((e2) => toast(`คัดลอกรายการเอกสารที่ต้องส่งไม่ได้: ${e2.message}`, 'bad', 6000));
      }
      m.close();
      toast('สร้างโครงการแล้ว — เพิ่มรายการ BOQ เพื่อเริ่มติดตามความคืบหน้า');
      const needsBoq = !['manual', 'time'].includes(saved.progressMethod);
      location.hash = `#/p/${encodeURIComponent(saved.id)}/${needsBoq ? 'boq' : 'overview'}`;
    } catch (ex) {
      toast(ex.message, 'bad', 6000);
      setBusy(btn, false);
    }
  };
  form.addEventListener('submit', save);
  m.el.querySelector('[data-save]').addEventListener('click', save);
}
