// 1.0.37 คลังรูปของโครงการ (แนวคิดจาก Raken/Procore: รูปทุกวันรวมเป็นแกลเลอรี ค้นตามวันที่/คำบรรยายได้)
// รูปจากรายงานประจำวัน บันทึกความคืบหน้า และรูปในแท็บเอกสาร · ไม่รวมไฟล์แนบเรื่องขออนุมัติ รูปทีมงาน และรูปในห้องสนทนา
import { store } from '../store.js';
import { esc, icon, emptyState, fmt, toast, download, setBusy } from '../ui.js';

const R = globalThis.PTRules;
const st = { pid: '', src: 'all', q: '', limit: 60, pick: false, sel: new Set() };
const SRC = { all: 'ทั้งหมด', daily: 'รายงานประจำวัน', update: 'บันทึกความคืบหน้า', punch: 'รายการแก้ไขงาน', qc: 'แบบตรวจงาน', other: 'เอกสาร/อื่น ๆ' };
const isImg = (f) => /^image\//.test(f.mime || '') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name || '');

/** รูปของโครงการพร้อมที่มา วันที่ และคำบรรยาย — ใหม่สุดก่อน */
export function projectPhotos(p) {
  const daily = new Map(store.data.daily.filter((d) => d.projectId === p.id).map((d) => [d.id, d]));
  const ups = new Map(store.updatesOf(p.id).map((u) => [u.id, u]));
  const seeDaily = store.canSeeDaily(p);
  const out = [];
  for (const f of store.filesOf(p.id)) {
    if (!isImg(f) || f.subId || f.category === R.TEAM_FILE_CATEGORY || f.category === R.PLAN_FILE_CATEGORY || f.chat || f.category === 'ไฟล์จากห้องสนทนา') continue;
    const d = f.updateId ? daily.get(f.updateId) : null;
    const u = f.updateId && !d ? ups.get(f.updateId) : null;
    if (d && (!seeDaily || !store.dailyOf(p.id, '*').some((x) => x.id === d.id))) continue;
    const date = d?.date || u?.date || String(f.uploadedAt || '').slice(0, 10);
    const src = d ? 'daily' : u ? 'update' : f.category === R.PUNCH_FILE_CATEGORY ? 'punch' : f.category === R.QC_FILE_CATEGORY ? 'qc' : 'other';
    const caption = (d && d.captions?.[f.id]) || (u && (u.note || '').split('\n')[0]) || f.note || '';
    const href = d ? `#/p/${encodeURIComponent(p.id)}/daily/${R.dailyKind(d) === 'contractor' ? 'c/' : ''}${encodeURIComponent(d.date)}` : u ? `#/p/${encodeURIComponent(p.id)}/updates` : src === 'punch' ? `#/p/${encodeURIComponent(p.id)}/punch` : src === 'qc' ? `#/p/${encodeURIComponent(p.id)}/qc` : `#/p/${encodeURIComponent(p.id)}/docs`;
    out.push({ f, date, src, caption, href, by: f.uploadedBy || '' });
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.f.uploadedAt || '').localeCompare(String(a.f.uploadedAt || '')));
}

export function renderPhotos(el, ctx) {
  const { p } = ctx;
  if (st.pid !== p.id) { st.pid = p.id; st.src = 'all'; st.q = ''; st.limit = 60; st.pick = false; st.sel = new Set(); }
  const all = projectPhotos(p);
  const q = st.q.trim().toLowerCase();
  const list = all.filter((x) => (st.src === 'all' || x.src === st.src) && (!q || `${x.caption} ${x.f.name} ${x.date} ${fmt.date(x.date)}`.toLowerCase().includes(q)));
  const shown = list.slice(0, st.limit);
  const byDate = new Map();
  for (const x of shown) { if (!byDate.has(x.date)) byDate.set(x.date, []); byDate.get(x.date).push(x); }
  const counts = Object.fromEntries(Object.keys(SRC).map((k) => [k, k === 'all' ? all.length : all.filter((x) => x.src === k).length]));
  el.innerHTML = `
  <div class="toolbar ph-bar">
    <div class="chips" role="group" aria-label="ที่มาของรูป">${Object.entries(SRC).filter(([k]) => (k !== 'punch' && k !== 'qc') || counts[k]).map(([k, l]) => `<button type="button" class="chip-btn ${st.src === k ? 'is-on' : ''}" aria-pressed="${st.src === k}" data-src="${k}">${l} <b class="num">${counts[k]}</b></button>`).join('')}</div>
    <label class="search ph-q">${icon('search')}<input type="search" value="${esc(st.q)}" placeholder="ค้นคำบรรยาย ชื่อไฟล์ หรือวันที่" aria-label="ค้นหารูป"></label>
    ${all.length ? `<button type="button" class="btn ${st.pick ? 'is-on' : ''}" data-act="pick" aria-pressed="${st.pick}">${icon('check')}${st.pick ? 'เลิกเลือก' : 'เลือกรูป'}</button>` : ''}
  </div>
  ${st.pick ? `<div class="pu-bulk ph-bulk" role="region" aria-label="ทำกับรูปที่เลือก">
    <b>เลือก <span class="num" data-n>${st.sel.size}</span> รูป</b>
    <button type="button" class="btn btn-sm btn-primary" data-act="zip" ${st.sel.size ? '' : 'disabled'}>${icon('download')}ดาวน์โหลด ZIP</button>
    <button type="button" class="btn btn-sm" data-act="all">เลือกทั้งหมดที่แสดง (${shown.length})</button>
    <button type="button" class="btn btn-sm btn-ghost" data-act="none">ล้างที่เลือก</button>
    <small class="muted">แตะรูปเพื่อเลือก · ได้ไฟล์ต้นฉบับ ตั้งชื่อตามวันที่และคำบรรยาย</small>
  </div>` : ''}
  ${!all.length ? `<section class="panel">${emptyState({ ic: 'image', title: 'ยังไม่มีรูปในโครงการนี้', text: 'รูปจากรายงานประจำวันและบันทึกความคืบหน้าจะมารวมที่นี่ เรียงตามวัน' })}</section>`
    : !list.length ? `<section class="panel">${emptyState({ ic: 'search', title: 'ไม่พบรูปตามเงื่อนไข', text: 'ลองเปลี่ยนคำค้นหรือที่มาของรูป' })}</section>`
      : `<div class="ph-days">${[...byDate].map(([d, xs]) => `<section class="ph-day" aria-label="${esc(fmt.dateLong(d))}">
        <h3>${esc(fmt.dateLong(d))} <small class="muted">${xs.length} รูป</small>${st.pick ? ` <button type="button" class="link-btn ph-dayall" data-day="${esc(d)}">เลือกทั้งวัน</button>` : ''}</h3>
        <ul class="ph-grid ${st.pick ? 'is-pick' : ''}">${xs.map((x) => `<li><button type="button" class="ph-tile ${st.sel.has(x.f.id) ? 'is-sel' : ''}" data-i="${shown.indexOf(x)}" ${st.pick ? `aria-pressed="${st.sel.has(x.f.id)}" aria-label="เลือกรูป ${esc(x.caption || x.f.name)}"` : `aria-label="เปิดรูป ${esc(x.caption || x.f.name)}"`}><img alt="" data-ph="${esc(x.f.id)}" loading="lazy"><span class="ph-cap">${esc(x.caption || '')}</span>${st.pick ? `<span class="ph-chk" aria-hidden="true">${icon('check')}</span>` : ''}</button></li>`).join('')}</ul>
      </section>`).join('')}</div>
      ${list.length > shown.length ? `<p class="ph-more"><button type="button" class="btn" data-act="more">แสดงเพิ่ม (${list.length - shown.length} รูป)</button></p>` : ''}`}`;

  // รูปย่อโหลดเมื่อเลื่อนมาเห็น (โครงการที่มีรูปหลายร้อยรูปไม่ต้องโหลดทีเดียว)
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting) { io.unobserve(en.target); load(en.target); } }), { rootMargin: '300px' }) : null;
  const load = async (img) => {
    const rec = store.data.files.find((x) => x.id === img.dataset.ph);
    if (!rec) return;
    const url = await store.photoSrc(rec, { max: 480, thumb: true }).catch(() => '');
    if (url && img.isConnected) { img.src = url; img.closest('.ph-tile')?.classList.add('is-in'); }
    else if (img.isConnected) img.closest('.ph-tile')?.classList.add('is-broken');
  };
  el.querySelectorAll('img[data-ph]').forEach((img) => (io ? io.observe(img) : load(img)));

  el.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => { st.src = b.dataset.src; st.limit = 60; renderPhotos(el, ctx); }));
  const qi = el.querySelector('.ph-q input');
  let t = 0;
  qi.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = qi.value; st.limit = 60; renderPhotos(el, ctx); const n = el.querySelector('.ph-q input'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200); });
  el.querySelector('[data-act="more"]')?.addEventListener('click', () => { st.limit += 60; renderPhotos(el, ctx); });
  // 1.0.39 เลือกหลายรูป → ดาวน์โหลดเป็น ZIP (แนวคิดจากอัลบั้มรูปของ Autodesk Construction Cloud)
  const sync = () => {
    const n = el.querySelector('[data-n]'); if (n) n.textContent = st.sel.size;
    const z = el.querySelector('[data-act="zip"]'); if (z) z.disabled = !st.sel.size;
    el.querySelectorAll('.ph-tile').forEach((b) => { const on = st.sel.has(shown[+b.dataset.i].f.id); b.classList.toggle('is-sel', on); if (st.pick) b.setAttribute('aria-pressed', String(on)); });
  };
  el.querySelector('[data-act="pick"]')?.addEventListener('click', () => { st.pick = !st.pick; if (!st.pick) st.sel.clear(); renderPhotos(el, ctx); el.querySelector('[data-act="pick"]')?.focus(); });
  el.querySelector('[data-act="all"]')?.addEventListener('click', () => { shown.forEach((x) => st.sel.add(x.f.id)); sync(); });
  el.querySelector('[data-act="none"]')?.addEventListener('click', () => { st.sel.clear(); sync(); });
  el.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
    const xs = shown.filter((x) => x.date === b.dataset.day);
    const allOn = xs.every((x) => st.sel.has(x.f.id));
    xs.forEach((x) => (allOn ? st.sel.delete(x.f.id) : st.sel.add(x.f.id)));
    sync();
  }));
  el.querySelector('[data-act="zip"]')?.addEventListener('click', (e) => zipPhotos(p, all.filter((x) => st.sel.has(x.f.id)), e.currentTarget));
  el.querySelectorAll('.ph-tile').forEach((b) => b.addEventListener('click', () => {
    if (!st.pick) { openViewer(shown, +b.dataset.i, b); return; }
    const id = shown[+b.dataset.i].f.id;
    if (st.sel.has(id)) st.sel.delete(id); else st.sel.add(id);
    sync();
  }));
}

const ZIP_MAX = 200;
async function zipPhotos(p, xs, btn) {
  if (!xs.length) return;
  if (xs.length > ZIP_MAX) { toast(`เลือกได้ครั้งละไม่เกิน ${ZIP_MAX} รูป — ดาวน์โหลด ${ZIP_MAX} รูปแรก`, 'info', 6000); xs = xs.slice(0, ZIP_MAX); }
  setBusy(btn, true, `กำลังรวบรวม 0/${xs.length}…`);
  const files = []; let bad = 0;
  const clean = (t) => String(t || '').replace(/[\\/:*?"<>|\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  try {
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i];
      try {
        const b = await store.fileBlob(x.f);
        if (!b) throw new Error('no blob');
        const ext = (/\.([a-z0-9]{2,5})$/i.exec(x.f.name || '') || [, /png/.test(b.type) ? 'png' : 'jpg'])[1].toLowerCase();
        files.push({ name: `${x.date || 'nodate'}_${clean(x.caption) || clean(SRC[x.src])}.${ext}`, data: new Uint8Array(await b.arrayBuffer()), date: new Date(x.f.uploadedAt || `${x.date}T12:00:00`) });
      } catch { bad++; }
      btn.innerHTML = `<span class="spin"></span>กำลังรวบรวม ${i + 1}/${xs.length}…`;
    }
    if (!files.length) throw new Error('ดาวน์โหลดรูปไม่ได้ — ตรวจการเชื่อมต่อแล้วลองใหม่');
    const { makeZip } = await import('../zip.js');
    const zip = makeZip(files);
    download(`Photos_${String(p.code || 'project').replace(/[^\w-]+/g, '-')}_${store.thaiNow().date}.zip`, zip, 'application/zip');
    toast(`ดาวน์โหลด ${files.length} รูปแล้ว${bad ? ` (เปิดไม่ได้ ${bad} รูป)` : ''}`, bad ? 'info' : 'ok', 6000);
  } catch (e) { toast(e.message || 'สร้างไฟล์ ZIP ไม่สำเร็จ', 'bad', 6000); }
  setBusy(btn, false);
}

/** ดูรูปเต็มจอ: ← → เลื่อนรูป · Esc ปิด · บอกวันที่ ที่มา คำบรรยาย และลิงก์ไปรายงานต้นทาง */
export function openViewer(list, i, from) {
  const root = document.getElementById('overlay-root') || document.body;
  const wrap = document.createElement('div');
  wrap.className = 'lb-wrap';
  wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true'); wrap.setAttribute('aria-label', 'ดูรูป');
  root.appendChild(wrap);
  document.body.classList.add('has-modal');
  let cur = i;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); if (!document.querySelector('.modal-wrap')) document.body.classList.remove('has-modal'); from?.focus?.(); };
  const show = async () => {
    const x = list[cur];
    wrap.innerHTML = `<div class="lb">
      <header class="lb-head"><span class="lb-pos">${cur + 1} / ${list.length}</span><b>${esc(fmt.dateLong(x.date))}</b><span class="muted">· ${esc(SRC[x.src])}</span>
        <a class="btn btn-sm btn-ghost" href="${esc(x.href)}" data-go>${icon('external')}เปิด${x.src === 'daily' ? 'รายงานวันนั้น' : x.src === 'update' ? 'บันทึกความคืบหน้า' : x.src === 'punch' ? 'รายการแก้ไขงาน' : 'เอกสาร'}</a>
        <button type="button" class="icon-btn" data-close aria-label="ปิด">${icon('x')}</button></header>
      <div class="lb-stage"><button type="button" class="lb-nav lb-prev" aria-label="รูปก่อนหน้า" ${cur === 0 ? 'disabled' : ''}>${icon('chevL')}</button>
        <figure><div class="lb-img"><span class="spin"></span></div>${x.caption ? `<figcaption>${esc(x.caption)}</figcaption>` : ''}</figure>
        <button type="button" class="lb-nav lb-next" aria-label="รูปถัดไป" ${cur === list.length - 1 ? 'disabled' : ''}>${icon('chevR')}</button></div>
    </div>`;
    wrap.querySelector('[data-close]').addEventListener('click', close);
    wrap.querySelector('[data-go]').addEventListener('click', close);
    wrap.querySelector('.lb-prev').addEventListener('click', () => { if (cur > 0) { cur--; show(); } });
    wrap.querySelector('.lb-next').addEventListener('click', () => { if (cur < list.length - 1) { cur++; show(); } });
    wrap.querySelector('[data-close]').focus();
    const url = await store.photoSrc(x.f, { max: 1600 }).catch(() => '');
    const box = wrap.querySelector('.lb-img');
    if (!box || list[cur] !== x) return;
    box.innerHTML = url ? `<img src="${esc(url)}" alt="${esc(x.caption || x.f.name)}">` : `<p class="muted">${icon('image')} เปิดรูปไม่ได้ — ลองเปิดจากเอกสารต้นทาง</p>`;
  };
  const onKey = (e) => {
    if (!wrap.isConnected) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowLeft' && cur > 0) { e.preventDefault(); cur--; show(); }
    else if (e.key === 'ArrowRight' && cur < list.length - 1) { e.preventDefault(); cur++; show(); }
    else if (e.key === 'Tab') {
      const f = [...wrap.querySelectorAll('a[href], button:not([disabled])')];
      if (!f.length) return;
      const idx = f.indexOf(document.activeElement);
      if (e.shiftKey && idx <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && idx === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  show();
}
