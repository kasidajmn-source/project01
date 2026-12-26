// 1.0.39 มุมมองเพิ่มเติมของรายการแก้ไขงาน
// · แบบแปลน: ปักหมุดรายการบนรูปแบบแปลน สีตามสถานะ (แนวคิดจาก Fieldwire/PlanGrid)
// · บอร์ด: คอลัมน์ รอแก้ไข → แก้แล้ว รอตรวจ → ตรวจผ่านแล้ว (แนวคิดจาก Trello/Linear)
import { store } from '../store.js';
import { esc, icon, emptyState, fmt, toast, setBusy, promptBox } from '../ui.js';

const R = globalThis.PTRules;
const noTxt = (r) => `#${r.no}`;
const ZOOMS = [1, 1.5, 2, 3];
const vs = { pid: '', plan: '', zoom: 0, placing: '' };

export const plansOf = (pid) => store.data.files.filter((f) => f.projectId === pid && f.category === R.PLAN_FILE_CATEGORY && !f.deletedAt)
  .sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'));
const planName = (f) => String(f.note || f.name || 'แบบแปลน').replace(/\.(jpe?g|png|webp)$/i, '');
const pinTone = (r, today) => (r.status === 'closed' ? 'ok' : r.status === 'fixed' ? 'fixed' : r.due && r.due < today ? 'late' : 'open');
const PIN_TXT = { open: 'รอแก้ไข', late: 'เกินกำหนด', fixed: 'แก้แล้ว รอตรวจ', ok: 'ตรวจผ่านแล้ว' };

/** มุมมองแบบแปลน — shown = รายการที่ผ่านตัวกรอง, all = ทั้งหมด (ใช้หา "ยังไม่ปักหมุด") */
export function drawPlan(box, p, shown, all, { openItem, newAt, refresh }) {
  if (vs.pid !== p.id) Object.assign(vs, { pid: p.id, plan: '', zoom: 0, placing: '' });
  const insp = store.canPunchInspect(p.id);
  const plans = plansOf(p.id);
  if (!plans.some((f) => f.id === vs.plan)) vs.plan = plans[0]?.id || '';
  const today = store.thaiNow().date;
  const cur = plans.find((f) => f.id === vs.plan);
  const onPlan = shown.filter((r) => r.pin && r.pin.f === vs.plan);
  const unpinned = all.filter((r) => r.status !== 'closed' && !r.pin);
  const placing = all.find((r) => r.id === vs.placing);
  box.innerHTML = !plans.length ? `<section class="panel">${emptyState({ ic: 'pin', title: 'ยังไม่มีแบบแปลนสำหรับปักหมุด', text: insp ? 'เพิ่มรูปแบบแปลน (JPG/PNG — ถ้าเป็น PDF ให้บันทึกหน้านั้นเป็นรูปก่อน) แล้วแตะบนแบบเพื่อจดรายการตรงจุดนั้น ทุกคนเห็นตำแหน่งชัดเจน' : 'เมื่อผู้ควบคุมงานเพิ่มแบบแปลน จะเห็นหมุดของแต่ละรายการบนแบบ' })}
      ${insp ? `<p class="pp-first"><label class="btn btn-primary">${icon('upload')}เพิ่มแบบแปลน<input type="file" accept="image/*" data-plan-up hidden></label></p>` : ''}</section>`
    : `<section class="panel plan-v">
      <div class="pp-bar">
        <label class="pp-sel"><span class="sr-only">แบบแปลน</span><select data-plan aria-label="เลือกแบบแปลน">${plans.map((f) => `<option value="${esc(f.id)}" ${f.id === vs.plan ? 'selected' : ''}>${esc(planName(f))} (${all.filter((r) => r.pin && r.pin.f === f.id && r.status !== 'closed').length})</option>`).join('')}</select></label>
        <div class="seg seg-sm seg-icons" role="group" aria-label="ย่อ/ขยาย">
          <button type="button" data-zoom="-1" aria-label="ย่อ" ${vs.zoom <= 0 ? 'disabled' : ''}>−</button>
          <button type="button" data-zoom="0" aria-label="${Math.round(ZOOMS[vs.zoom] * 100)}% — กดเพื่อพอดีจอ">${Math.round(ZOOMS[vs.zoom] * 100)}%</button>
          <button type="button" data-zoom="1" aria-label="ขยาย" ${vs.zoom >= ZOOMS.length - 1 ? 'disabled' : ''}>+</button>
        </div>
<button type="button" class="btn btn-sm btn-ghost" data-plan-print title="พิมพ์แบบแปลนพร้อมหมุดและรายการ (บันทึก PDF ได้)">${icon('print')}พิมพ์แบบพร้อมหมุด</button>
                ${insp ? `<label class="btn btn-sm btn-ghost">${icon('upload')}เพิ่มแบบแปลน<input type="file" accept="image/*" data-plan-up hidden></label>` : ''}
        <span class="pp-legend" aria-hidden="true">${Object.entries(PIN_TXT).map(([k, l]) => `<span><i class="pp-dot pin-${k}"></i>${l}</span>`).join('')}</span>
      </div>
      <p class="pp-hint ${placing ? 'is-placing' : ''}" aria-live="polite">${placing ? `${icon('pin')}แตะบนแบบตรงตำแหน่งของ <b>${esc(noTxt(placing))} ${esc(placing.title)}</b> <button type="button" class="btn btn-sm btn-ghost" data-cancel-place>ยกเลิก</button>`
        : insp ? `แตะบนแบบเพื่อจดรายการใหม่ตรงจุดนั้น · ลากหมุดเพื่อย้าย (หรือโฟกัสหมุดแล้วกดลูกศร) · แสดง ${onPlan.length} หมุดตามตัวกรอง` : `แสดง ${onPlan.length} หมุดตามตัวกรอง — แตะหมุดเพื่อเปิดรายการ`}</p>
      <div class="pp-stage" tabindex="-1"><div class="pp-wrap" style="width:${ZOOMS[vs.zoom] * 100}%">
        <img class="pp-img" alt="แบบแปลน ${esc(cur ? planName(cur) : '')}" draggable="false">
        ${onPlan.map((r) => { const t = pinTone(r, today); return `<button type="button" class="pp-pin pin-${t}" style="left:${r.pin.x * 100}%;top:${r.pin.y * 100}%" data-id="${esc(r.id)}" aria-label="${esc(noTxt(r))} ${esc(r.title)} — ${PIN_TXT[t]}" title="${esc(noTxt(r))} ${esc(r.title)}"><span>${esc(String(r.no))}</span></button>`; }).join('')}
      </div></div>
      ${insp && unpinned.length ? `<details class="pp-un"><summary>รายการที่ยังไม่ปักหมุด <b class="num">${unpinned.length}</b></summary><ul>${unpinned.slice(0, 40).map((r) => `<li><span><b class="num">${esc(noTxt(r))}</b> ${esc(r.title)}${r.location ? ` <small class="muted">${esc(r.location)}</small>` : ''}</span><button type="button" class="btn btn-sm" data-place="${esc(r.id)}">${icon('pin')}ปักหมุด</button></li>`).join('')}</ul></details>` : ''}
    </section>`;
  // แบบแปลนใหม่
  box.querySelectorAll('[data-plan-up]').forEach((inp) => inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    inp.value = '';
    if (!f) return;
    const stem = f.name.replace(/\.[^.]+$/, '');
    const name = ((await promptBox({ title: 'ชื่อแบบแปลน', label: 'ตั้งชื่อให้รู้ว่าเป็นแบบไหน', value: stem, placeholder: 'เช่น ผังพื้นชั้น 1', ok: 'อัปโหลดแบบ' })) ?? '').trim().slice(0, 120);
    if (!name) return;
    const lbl = box.querySelector('[data-plan-up]')?.closest('label');
    if (lbl) setBusy(lbl, true, 'กำลังอัปโหลด…');
    try {
      const rec = await store.uploadPunchPhoto(p.id, f, name, { plan: true });
      vs.plan = rec.id; vs.zoom = 0;
      toast(`เพิ่มแบบแปลน "${name}" แล้ว — แตะบนแบบเพื่อจดรายการ`, 'ok');
    } catch (e) { toast(e.message || 'อัปโหลดไม่สำเร็จ', 'bad', 6000); }
    refresh();
  }));
  if (!plans.length) return;
  const img = box.querySelector('.pp-img');
  store.photoSrc(cur, { max: 2600 }).then((u) => { if (img.isConnected) img.src = u; }).catch(() => { if (img.isConnected) img.alt = 'เปิดแบบแปลนไม่ได้'; });
  box.querySelector('[data-plan]').addEventListener('change', (e) => { vs.plan = e.target.value; vs.zoom = 0; refresh(); });
  box.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => {
    const d = +b.dataset.zoom;
    vs.zoom = d === 0 ? 0 : Math.max(0, Math.min(ZOOMS.length - 1, vs.zoom + d));
    refresh();
  }));
  box.querySelector('[data-cancel-place]')?.addEventListener('click', () => { vs.placing = ''; refresh(); });
  box.querySelectorAll('[data-place]').forEach((b) => b.addEventListener('click', () => { vs.placing = b.dataset.place; refresh(); box.querySelector('.pp-stage')?.scrollIntoView({ block: 'nearest' }); }));
  let dragged = false;
  box.querySelectorAll('.pp-pin').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dragged) { dragged = false; return; }
    const r = all.find((x) => x.id === b.dataset.id);
    if (r) openItem(r);
  }));
  box.querySelector('[data-plan-print]')?.addEventListener('click', () => printPlan(p, cur, onPlan, img));
  if (!insp) return;
  const wrap = box.querySelector('.pp-wrap');
  // 1.0.40 ย้ายหมุด: ลากด้วยนิ้ว/เมาส์ หรือโฟกัสหมุดแล้วกดลูกศร (Shift = ทีละมาก) — บันทึกเอง
  const savePin = async (r, pin) => {
    try {
      await store.punchSave(p.id, { id: r.id, act: 'edit', updatedAt: r.updatedAt, title: r.title, location: r.location, cat: r.cat, priority: r.priority, due: r.due, assignee: r.assignee, note: r.note, pin });
      const live = box.querySelector('.pp-hint'); if (live) live.textContent = `ย้ายหมุด ${noTxt(r)} แล้ว`;
      Object.assign(r, (store.punchCache.get(p.id) || []).find((x) => x.id === r.id) || {});
    } catch (err) { toast(err.message, 'bad', 6000); refresh(); }
  };
  box.querySelectorAll('.pp-pin').forEach((b) => {
    const r = all.find((x) => x.id === b.dataset.id);
    if (!r) return;
    let start = null; let pos = null;
    b.addEventListener('pointerdown', (e) => { if (e.button) return; start = { x: e.clientX, y: e.clientY }; pos = null; b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (!pos && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      const rc = img.getBoundingClientRect();
      pos = { f: vs.plan, x: Math.min(1, Math.max(0, (e.clientX - rc.left) / rc.width)), y: Math.min(1, Math.max(0, (e.clientY - rc.top) / rc.height)) };
      b.style.left = `${pos.x * 100}%`; b.style.top = `${pos.y * 100}%`; b.classList.add('is-drag');
    });
    const end = () => { if (pos) { dragged = true; b.classList.remove('is-drag'); savePin(r, pos); setTimeout(() => { dragged = false; }, 400); } start = null; pos = null; };
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', () => { start = null; pos = null; b.classList.remove('is-drag'); });
    let kt = 0;
    b.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.05 : 0.01;
      const cur3 = r.pin || { f: vs.plan, x: 0.5, y: 0.5 };
      r.pin = { f: vs.plan, x: Math.min(1, Math.max(0, cur3.x + d[0] * step)), y: Math.min(1, Math.max(0, cur3.y + d[1] * step)) };
      b.style.left = `${r.pin.x * 100}%`; b.style.top = `${r.pin.y * 100}%`;
      clearTimeout(kt); kt = setTimeout(() => savePin(r, r.pin), 700);
    });
  });
  wrap.addEventListener('click', async (e) => {
    if (e.target.closest('.pp-pin') || !img.naturalWidth) return;
    const rc = img.getBoundingClientRect();
    const pin = { f: vs.plan, x: (e.clientX - rc.left) / rc.width, y: (e.clientY - rc.top) / rc.height };
    if (pin.x < 0 || pin.x > 1 || pin.y < 0 || pin.y > 1) return;
    const r = all.find((x) => x.id === vs.placing);
    if (r) {
      vs.placing = '';
      try {
        await store.punchSave(p.id, { id: r.id, act: 'edit', updatedAt: r.updatedAt, title: r.title, location: r.location, cat: r.cat, priority: r.priority, due: r.due, assignee: r.assignee, note: r.note, pin });
        toast(`ปักหมุด ${noTxt(r)} บนแบบแล้ว`);
      } catch (err) { toast(err.message, 'bad', 6000); }
      refresh();
      return;
    }
    const cur2 = plansOf(p.id).find((f) => f.id === vs.plan);
    newAt({ pin, location: cur2 ? planName(cur2) : '' });
  });
}

/** มุมมองบอร์ด 3 คอลัมน์ */
export function drawBoard(box, p, shown, { openItem, refresh }) {
  const insp = store.canPunchInspect(p.id);
  const today = store.thaiNow().date;
  const cols = [['open', 'รอแก้ไข'], ['fixed', 'แก้แล้ว รอตรวจ'], ['closed', 'ตรวจผ่านแล้ว']];
  box.innerHTML = `<div class="pb-board">${cols.map(([k, l]) => {
    const items = shown.filter((r) => r.status === k);
    return `<section class="pb-col pb-${k}" aria-label="${l} ${items.length} รายการ"><h3><span>${l}</span><b class="num">${items.length}</b></h3>
      ${items.length ? `<ul>${items.slice(0, 120).map((r) => {
        const late = r.status !== 'closed' && r.due && r.due < today;
        return `<li class="pb-card ${late ? 'is-late' : ''}"><button type="button" class="pb-open" data-id="${esc(r.id)}"><span class="num pb-no">${esc(noTxt(r))}</span><b>${esc(r.title)}</b>
          <small class="muted">${[r.location, r.due ? `${late ? 'เลยกำหนด ' : 'กำหนด '}${fmt.date(r.due)}` : ''].filter(Boolean).map(esc).join(' · ')}</small>
          ${r.priority === 'high' ? '<span class="tag tag-bad">ด่วน</span>' : ''}${r.pin ? `<span class="pb-pin" title="ปักหมุดบนแบบแล้ว">${icon('pin')}</span>` : ''}</button>
          ${insp && k === 'fixed' ? `<button type="button" class="btn btn-sm pb-quick" data-close="${esc(r.id)}" aria-label="ตรวจผ่าน ${esc(noTxt(r))}">${icon('check')}ตรวจผ่าน</button>` : ''}</li>`;
      }).join('')}</ul>${items.length > 120 ? `<p class="muted">และอีก ${items.length - 120} รายการ — ใช้มุมมองรายการ</p>` : ''}` : '<p class="muted pb-none">ไม่มีรายการ</p>'}
    </section>`;
  }).join('')}</div>`;
  box.querySelectorAll('.pb-open').forEach((b) => b.addEventListener('click', () => { const r = shown.find((x) => x.id === b.dataset.id); if (r) openItem(r); }));
  box.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', async () => {
    const r = shown.find((x) => x.id === b.dataset.close);
    if (!r) return;
    setBusy(b, true, '');
    try { await store.punchSave(p.id, { id: r.id, act: 'close', updatedAt: r.updatedAt }); toast(`ตรวจผ่าน ${noTxt(r)} แล้ว`); } catch (e) { toast(e.message, 'bad', 6000); }
    refresh();
  }));
}

/** รูปย่อแบบแปลนพร้อมหมุดเดียว (ใช้ในหน้ารายละเอียดรายการ) */
export async function pinPreview(el, p, r) {
  const f = r.pin && store.data.files.find((x) => x.id === r.pin.f);
  if (!f) { el.closest('figure')?.remove(); return; }
  el.innerHTML = `<figcaption>บนแบบ: ${esc(planName(f))}</figcaption><div class="pp-mini"><img alt="แบบแปลน ${esc(planName(f))}"><i class="pp-pin pin-${pinTone(r, store.thaiNow().date)}" style="left:${r.pin.x * 100}%;top:${r.pin.y * 100}%" aria-hidden="true"><span>${esc(String(r.no))}</span></i></div>`;
  const u = await store.photoSrc(f, { max: 1200 }).catch(() => '');
  const img = el.querySelector('img');
  if (img?.isConnected && u) img.src = u;
}

export const showOnPlan = (pid, planId) => { vs.pid = pid; vs.plan = planId; vs.zoom = 0; vs.placing = ''; };

/** 1.0.40 พิมพ์แบบแปลนพร้อมหมุดและตารางรายการ (แนวคิดจาก plan report ของ Fieldwire) */
async function printPlan(p, f, items, imgEl) {
  if (!f) return;
  const { printHtml } = await import('../printhtml.js');
  const today = store.thaiNow().date;
  const src = await store.photoSrc(f, { max: 2600 }).catch(() => imgEl?.src || '');
  const col = { open: '#B26A00', late: '#B3261E', fixed: '#1F5FAD', ok: '#1F7A4D' };
  const pins = items.map((r) => { const t = pinTone(r, today); return `<span class="pn" style="left:${r.pin.x * 100}%;top:${r.pin.y * 100}%;background:${col[t]}">${esc(String(r.no))}</span>`; }).join('');
  const rows = items.slice().sort((a, b) => a.no - b.no).map((r) => `<tr><td class="c">${esc(String(r.no))}</td><td>${esc(r.title)}</td><td>${esc(r.location || '')}</td><td>${esc(PIN_TXT[pinTone(r, today)])}</td><td>${r.due ? esc(fmt.date(r.due)) : ''}</td></tr>`).join('');
  printHtml(`<style>.pr{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:13px;color:#000}.pr h1{font-size:17px;margin:0 0 4px}.pr p{margin:0 0 6px}
    .pw{position:relative;line-height:0;border:1px solid #888;margin:6px 0 10px}.pw img{width:100%;height:auto}
    .pn{position:absolute;transform:translate(-50%,-50%);min-width:18px;height:18px;padding:0 3px;border-radius:9px;border:1.5px solid #fff;color:#fff;font-size:10.5px;font-weight:700;line-height:15px;text-align:center;box-shadow:0 0 0 1px #000}
    .pr table{width:100%;border-collapse:collapse}.pr th,.pr td{border:1px solid #555;padding:3px 6px;text-align:left;vertical-align:top}.pr th{background:#eee}.pr .c{text-align:center;width:36px}
    .lg span{display:inline-block;margin-right:12px}.lg i{display:inline-block;width:10px;height:10px;border-radius:5px;margin-right:4px;vertical-align:-1px}
    @media print{.pw{page-break-inside:avoid}}</style>
    <div class="pr"><h1>แบบแปลนพร้อมรายการแก้ไขงาน: ${esc(planName(f))}</h1>
    <p>โครงการ ${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''} · ข้อมูล ณ ${esc(fmt.dateLong(today))} · ${items.length} หมุด</p>
    <p class="lg">${Object.entries(PIN_TXT).map(([k, l]) => `<span><i style="background:${col[k]}"></i>${l}</span>`).join('')}</p>
    <div class="pw">${src ? `<img src="${src}" alt="">` : ''}${pins}</div>
    ${rows ? `<table><thead><tr><th>ที่</th><th>สิ่งที่ต้องแก้ไข</th><th>ตำแหน่ง</th><th>สถานะ</th><th>กำหนดเสร็จ</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>ไม่มีหมุดตามตัวกรอง</p>'}</div>`, `แบบแปลน ${planName(f)} ${p.code || ''}`);
}
