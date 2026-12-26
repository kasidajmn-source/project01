// 1.0.39 แบบตรวจงาน (QC checklist) — แนวคิดจาก Fieldwire inspections
// เลือกแม่แบบ (หรือใช้รายการจากการตรวจครั้งก่อน/วางรายการเอง) → ติ๊ก ผ่าน / ไม่ผ่าน / ไม่เกี่ยวข้อง ทีละข้อ → สรุปผล
// → ข้อที่ไม่ผ่านสร้างเป็นรายการแก้ไขงานได้ทันที → ผู้รับจ้างกด "รับทราบ" · พิมพ์แบบฟอร์มพร้อมช่องลงชื่อ
import { store } from '../store.js';
import { esc, icon, emptyState, fmt, toast, openModal, setBusy, undoable, confirmBox, shareLink, fieldError, promptBox, revalidate } from '../ui.js';
import { advance } from '../autoadvance.js';
import { attachQuickReplies, rememberReply } from '../quickreply.js';
import { openViewer } from './tab-photos.js';
import { printHtml } from '../printhtml.js';
import { privateStore } from '../config.js';
import { queueQcReq, pending as outboxPending, drop as outboxDrop, flush as outboxFlush } from '../outbox.js';
import { isDeviceOffline, isOfflineError } from '../net.js';

const R = globalThis.PTRules;
const st = { pid: '', f: 'all', q: '' };
const FILTERS = { all: 'ทั้งหมด', draft: 'กำลังตรวจ', pass: 'ผ่าน', fail: 'ไม่ผ่าน', unack: 'รอผู้รับจ้างรับทราบ' };
const RES_TONE = { pass: 'ok', cond: 'warn', fail: 'bad' };
const ITEM_IC = { ok: '✓', fail: '✗', na: '–' };
const noTxt = (r) => `QC-${String(r.no).padStart(3, '0')}`;
// 1.0.40 แม่แบบของโครงการ (ทีมสร้างเอง ขึ้นก่อน) + แม่แบบมาตรฐาน — คีย์ของโครงการขึ้นต้นด้วย p:
const tplList = (p) => [...((store.project(p.id) || p).qcTpl || []).map((t) => ({ key: `p:${t.key}`, name: t.name, items: t.items, own: true })), ...R.QC_TEMPLATES];
const tplGet = (p, key) => tplList(p).find((t) => t.key === key) || null;
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function matches(r) {
  if (st.f === 'draft' && r.status !== 'draft') return false;
  if (st.f === 'pass' && !(r.status === 'done' && r.result !== 'fail')) return false;
  if (st.f === 'fail' && !(r.status === 'done' && r.result === 'fail')) return false;
  if (st.f === 'unack' && !(r.status === 'done' && !r.ack)) return false;
  const q = st.q.trim().toLowerCase();
  return !q || `${noTxt(r)} ${r.title} ${r.location} ${r.inspector} ${r.contractorRep}`.toLowerCase().includes(q);
}

export async function renderQc(el, ctx, sub = '') {
  const { p } = ctx;
  if (st.pid !== p.id) Object.assign(st, { pid: p.id, f: 'all', q: '' });
  if (!store.qcSupported()) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'check', title: 'แบบตรวจงานยังไม่รองรับระบบนี้', text: 'ใช้ได้กับระบบหลังบ้าน Google (Code.gs 1.0.39 ขึ้นไป) และโหมดทดลอง' })}</section>`;
    return;
  }
  el.innerHTML = '<section class="panel pu-load" aria-hidden="true"><div class="skel"></div><div class="skel"></div><div class="skel"></div></section>';
  el.setAttribute('aria-busy', 'true');
  let list;
  const wasCached = store.qcCache.has(p.id);
  try {
    list = await store.qcLoad(p.id);
    // 1.0.41 ลิงก์จากงานของฉัน/อีเมลไปยังรายการที่เพิ่งเพิ่ม (ยังไม่อยู่ในที่จำไว้) → ดึงล่าสุดก่อน
    // (และรายการที่จำไว้อาจเป็นสถานะเก่า เช่น คำขอที่ผู้ตรวจสรุปผลไปแล้ว) — ลิงก์ตรงไปที่รายการ ดึงล่าสุดเสมอ
    if (sub && !['new', 'request'].includes(sub) && !sub.startsWith('from-') && wasCached) list = await store.qcLoad(p.id, { fresh: true });
  } catch (e) {
    el.removeAttribute('aria-busy');
    // 1.0.45 ไม่มีสัญญาณ: ยังขอให้ตรวจงานได้ (เก็บไว้ส่งเมื่อมีสัญญาณ) และเห็นคำขอที่รอส่ง
    const off = isOfflineError(e) || isDeviceOffline();
    const canReq = off && store.canPunchFix(p.id) && !store.canPunchInspect(p.id) && store.qcRequestSupported();
    el.innerHTML = `${off ? obHTML(p) : ''}<section class="panel">${emptyState({ ic: off ? 'cloud' : 'alert', title: off ? 'ไม่มีสัญญาณ — เปิดรายการตรวจงานไม่ได้' : 'เปิดแบบตรวจงานไม่ได้', text: off ? 'ขอให้ตรวจงานได้ ระบบเก็บคำขอไว้ในเครื่องและส่งให้เองเมื่อมีสัญญาณ' : esc(e.message || '') })}
      ${canReq ? `<p class="center"><button type="button" class="btn btn-primary" data-act="request">${icon('calendar')}ขอให้ตรวจงาน</button></p>` : ''}</section>`;
    const again = () => renderQc(el, ctx);
    el.querySelector('[data-act="request"]')?.addEventListener('click', () => openRequest(p, null, again));
    bindOb(el, again);
    return;
  }
  el.removeAttribute('aria-busy');
  const refresh = () => draw(el, p, store.qcCache.get(p.id) || []);
  draw(el, p, list);
  // 1.0.40 ดึงข้อมูลล่าสุดเบื้องหลัง (เห็นรายการที่คนอื่นเพิ่ม/แก้โดยไม่ต้องรีเฟรชหน้า)
  revalidate(el, wasCached && !sub, async () => { const b = store.qcCache.get(p.id) || []; return [b, await store.qcLoad(p.id, { fresh: true })]; }, (fresh) => draw(el, store.project(p.id) || p, fresh));
  if (sub) {
    // 1.0.46 ลิงก์จากงานตามแผน: qc/new?tpl=pour (ผู้ตรวจ) · qc/request?tpl=pour&t=ชื่อเรื่อง (ผู้รับจ้าง) — ตัวนำทางตัดส่วน ? ออก จึงอ่านจากที่อยู่หน้า
    const s0 = String(sub).split('?')[0];
    const q = new URLSearchParams(String(location.hash).split('?')[1] || '');
    history.replaceState(null, '', `#/p/${encodeURIComponent(p.id)}/qc`);
    const tpl = tplGet(p, q.get('tpl') || '') ? q.get('tpl') : '';
    const title = String(q.get('t') || '').slice(0, 200);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') && q.get('d') >= store.thaiNow().date ? q.get('d') : '';
    if (s0 === 'new') { if (store.canPunchInspect(p.id)) openNew(p, refresh, tpl ? { template: tpl } : {}); }
    else if (s0 === 'request') { if (store.canPunchFix(p.id) && store.qcRequestSupported()) openRequest(p, null, refresh, { preset: { ...(tpl ? { template: tpl } : {}), ...(title ? { title } : {}), ...(date ? { date } : {}) } }); }
    else { const r = list.find((x) => x.id === s0); if (r) openRec(p, r, refresh); else toast('ไม่พบแบบตรวจงานนี้ (อาจถูกลบไปแล้ว)', 'info'); }
  }
}

let obCur = null;
// ส่งรายการรอส่งสำเร็จ (อัตโนมัติเมื่อกลับมามีสัญญาณ) → วาดแท็บตรวจงานที่เปิดอยู่ใหม่
window.addEventListener('pt:outbox', () => {
  if (!obCur?.el?.isConnected || obCur.el.dataset.obTab !== `qc:${obCur.p.id}` || !obCur.el.querySelector('.pu-head')) return;
  draw(obCur.el, store.project(obCur.p.id) || obCur.p, store.qcCache.get(obCur.p.id) || []);
});
/** 1.0.45 ข้อที่ไม่ผ่าน (ส่งต่อในกลุ่ม LINE/Teams พร้อมลิงก์ — ผู้รับจ้างรู้ว่าต้องแก้อะไร) */
function qcFailLines(r) {
  const its = Array.isArray(r.items) ? r.items : [];
  const bad = its.filter((it) => it.r === 'fail');
  if (!its.length || r.status !== 'done') return '';
  const okN = its.filter((it) => it.r === 'ok').length;
  const rated = its.filter((it) => it.r && it.r !== 'na').length;
  return `\nผ่าน ${okN}/${rated} ข้อ${bad.length ? `\nข้อที่ไม่ผ่าน:\n${bad.slice(0, 10).map((it) => `• ${it.t}${it.note ? ` — ${it.note}` : ''}`).join('\n')}${bad.length > 10 ? `\n… อีก ${bad.length - 10} ข้อ` : ''}` : ''}`;
}
function bindOb(el, refresh) {
  el.querySelectorAll('.qc-ob [data-ob-send]').forEach((b) => b.addEventListener('click', async () => {
    setBusy(b, true, 'กำลังส่ง…');
    const res = await outboxFlush({ only: b.dataset.obSend });
    if (res.sent) toast('ส่งคำขอแล้ว — ผู้ตรวจได้รับอีเมล');
    else if (res.offline) toast('ยังไม่มีสัญญาณ — ลองใหม่เมื่อมีสัญญาณ (ระบบจะส่งให้เองด้วย)', 'bad', 6000);
    else toast(outboxPending({ type: 'qcreq' }).find((x) => x.id === b.dataset.obSend)?.error || 'ส่งไม่สำเร็จ', 'bad', 8000);
    if (el.isConnected) refresh();
  }));
  el.querySelectorAll('.qc-ob [data-ob-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ทิ้งคำขอที่รอส่ง', message: 'คำขอนี้ยังไม่ถึงผู้ตรวจ — ทิ้งเลยหรือไม่?', ok: 'ทิ้งคำขอ', danger: true }))) return;
    await outboxDrop(b.dataset.obDel);
    if (el.isConnected) refresh();
  }));
}
/** 1.0.45 คำขอให้ตรวจงานที่รอส่ง (บันทึกตอนไม่มีสัญญาณ) */
function obHTML(p) {
  const ob = outboxPending({ type: 'qcreq', projectId: p.id });
  if (!ob.length) return '';
  return `<section class="panel qc-ob" aria-label="คำขอที่รอส่ง">
    <header class="panel-head"><h2>${icon('clock')}รอส่ง (บันทึกตอนไม่มีสัญญาณ)</h2><span class="count">${ob.length}</span></header>
    <ul class="qc-req-list">${ob.map((x) => `<li><div class="qc-req-main"><b>${esc(x.input.data.title || '')}</b>
      <small class="muted">${esc(fmt.date(x.input.data.date))}${x.input.data.time ? ` ${esc(x.input.data.time)} น.` : ''}${x.input.data.location ? ` · ${esc(x.input.data.location)}` : ''} · บันทึก ${esc(fmt.dateTime(x.at))}</small>
      ${x.error ? `<p class="qc-req-note t-issue">${icon('alert')}ส่งไม่สำเร็จ: ${esc(x.error)}</p>` : ''}</div>
      <div class="qc-req-acts"><button type="button" class="btn btn-sm" data-ob-send="${esc(x.id)}">${icon('send')}ส่งตอนนี้</button><button type="button" class="btn btn-sm btn-ghost" data-ob-del="${esc(x.id)}">${icon('x')}ทิ้ง</button></div></li>`).join('')}</ul>
  </section>`;
}
function draw(el, p, list) {
  const insp = store.canPunchInspect(p.id);
  const sm = R.qcSummary(list);
  const fixer = !insp && store.canPunchFix(p.id);
  const reqs = list.filter((r) => r.status === 'request').sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
  const base = list.filter((r) => r.status !== 'request');
  const shown = base.filter(matches);
  const done = sm.pass + sm.cond + sm.fail;
  const rate = done ? Math.round(((sm.pass + sm.cond) / done) * 100) : 0;
  const cnt = { all: sm.total, draft: sm.draft, pass: sm.pass + sm.cond, fail: sm.fail, unack: sm.unack };
  el.innerHTML = `
  <section class="panel pu-head">
    <div class="pu-sum">
      <div><b class="num">${sm.total}</b><span>ครั้งที่ตรวจ</span></div>
      <div class="qc-okc"><b class="num">${sm.pass + sm.cond}</b><span>ผ่าน${sm.cond ? ` (มีเงื่อนไข ${sm.cond})` : ''}</span></div>
      <div class="${sm.fail ? 'is-bad' : ''}"><b class="num">${sm.fail}</b><span>ไม่ผ่าน</span></div>
      <div><b class="num">${sm.draft}</b><span>กำลังตรวจ</span></div>
    </div>
    <div class="pu-bar" role="img" aria-label="ผ่าน ${rate}% ของที่สรุปผลแล้ว"><i style="width:${rate}%"></i></div>
    <p class="muted pu-who">${done ? `อัตราผ่านครั้งแรก ${rate}% · ` : ''}${insp ? 'คุณเริ่มตรวจงานและสรุปผลได้' : store.canPunchFix(p.id) ? `ผู้รับจ้าง: ${store.qcRequestSupported() ? 'กด "ขอให้ตรวจงาน" เมื่องานพร้อม · ' : ''}เปิดผลการตรวจแล้วกด "รับทราบผลการตรวจ"` : 'ดูได้อย่างเดียว'}</p>
  </section>
  <div class="toolbar pu-bar2">
    <div class="chips" role="group" aria-label="กรอง">${Object.entries(FILTERS).map(([k, l]) => `<button type="button" class="chip-btn ${st.f === k ? 'is-on' : ''}" aria-pressed="${st.f === k}" data-f="${k}">${l} <b class="num">${cnt[k]}</b></button>`).join('')}</div>
    <div class="pu-tools">
      <label class="search">${icon('search')}<input type="search" value="${esc(st.q)}" placeholder="ค้นเลขที่ ชื่อการตรวจ ตำแหน่ง" aria-label="ค้นหาแบบตรวจงาน"></label>
      ${insp ? `<button type="button" class="btn btn-primary" data-act="new">${icon('plus')}เริ่มตรวจงาน</button>` : ''}
      ${fixer && store.qcRequestSupported() ? `<button type="button" class="btn btn-primary" data-act="request">${icon('calendar')}ขอให้ตรวจงาน</button>` : ''}
      ${list.length ? `<button type="button" class="btn" data-act="xlsx" title="ทะเบียนการตรวจงานทั้งหมด (ตามตัวกรองที่เลือก) เป็นไฟล์ Excel">${icon('download')}ส่งออก Excel</button>` : ''}
    </div>
  </div>
  ${obHTML(p)}
  ${reqs.length ? `<section class="panel qc-reqs" aria-label="คำขอตรวจงาน">
    <header class="panel-head"><h2>${icon('calendar')}คำขอตรวจงาน</h2><span class="count">${reqs.length}</span></header>
    <ul class="qc-req-list">${reqs.map((r) => {
      const late = r.date < store.thaiNow().date;
      return `<li class="${late ? 'is-late' : ''}"><div class="qc-req-main"><b>${esc(noTxt(r))} ${esc(r.title)}</b>
        <small class="muted">${[r.location, `นัด ${fmt.date(r.date)}${r.time ? ` ${r.time} น.` : ''}`, r.requestedBy?.by ? `ขอโดย ${r.requestedBy.by}` : ''].filter(Boolean).map(esc).join(' · ')}</small>
        ${r.reOf ? `<p class="muted qc-reof">${icon('refresh')}ขอตรวจซ้ำของ ${esc(noTxt(list.find((x) => x.id === r.reOf) || { no: '?' }))} ที่ไม่ผ่าน</p>` : ''}
        ${r.reqNote ? `<p class="qc-req-note">${esc(r.reqNote)}</p>` : ''}</div>
        <div class="qc-req-acts">${insp ? `<button type="button" class="btn btn-sm btn-primary" data-req="start" data-id="${esc(r.id)}">${icon('check')}รับคำขอ เริ่มตรวจ</button><button type="button" class="btn btn-sm" data-req="move" data-id="${esc(r.id)}">${icon('calendar')}เลื่อนนัด</button><button type="button" class="btn btn-sm btn-ghost" data-req="decline" data-id="${esc(r.id)}">ไม่รับตรวจ</button>`
          : R.norm(r.createdByEmail) === R.norm(store.me?.email) ? `<button type="button" class="btn btn-sm" data-req="edit" data-id="${esc(r.id)}">${icon('edit')}แก้ไข</button><button type="button" class="btn btn-sm btn-ghost" data-req="cancel" data-id="${esc(r.id)}">ยกเลิกคำขอ</button>` : '<span class="muted">รอผู้ตรวจ</span>'}</div></li>`;
    }).join('')}</ul></section>` : ''}
  ${!base.length ? `<section class="panel qc-empty">${emptyState({ ic: 'check', title: 'ยังไม่มีการตรวจงาน', text: insp ? 'ตรวจงานด้วยรายการตรวจมาตรฐาน ติ๊กผ่าน/ไม่ผ่านทีละข้อบนมือถือ แล้วข้อที่ไม่ผ่านกลายเป็นรายการแก้ไขงานให้ผู้รับจ้างทันที' : fixer && store.qcRequestSupported() ? 'เมื่องานพร้อมให้ตรวจ (เช่น ก่อนเทคอนกรีต) กด "ขอให้ตรวจงาน" ด้านบน — ผู้ควบคุมงานได้อีเมลทันที แล้วผลการตรวจจะแสดงที่นี่' : 'เมื่อผู้ควบคุมงานตรวจงาน ผลการตรวจจะแสดงที่นี่' })}
      ${insp ? `<p class="qc-tpls"><span class="muted">แม่แบบพร้อมใช้:</span> ${tplList(p).slice(0, 6).map((t) => `<button type="button" class="chip-btn" data-tpl="${esc(t.key)}">${esc(t.name)}</button>`).join('')}</p>` : ''}</section>`
    : !shown.length ? `<section class="panel">${emptyState({ ic: 'search', title: 'ไม่พบการตรวจตามเงื่อนไข', text: 'ลองเลือกตัวกรองอื่นหรือล้างคำค้น' })}</section>`
      : `<ul class="pu-list">${shown.map((r) => {
        const c = R.qcCount(r.items);
        return `<li><button type="button" class="pu-row qc-row" data-id="${esc(r.id)}">
          <span class="pu-no num">${esc(noTxt(r))}</span>
          <span class="pu-main"><b>${esc(r.title)}</b><small class="muted">${[r.location, fmt.date(r.date)].filter(Boolean).map(esc).join(' · ')}</small></span>
          <span class="pu-meta"><span class="qc-cnt" title="ผ่าน ${c.ok} · ไม่ผ่าน ${c.fail} · ไม่เกี่ยวข้อง ${c.na} · ยังไม่ตรวจ ${c.todo}"><span class="t-ok">✓${c.ok}</span> <span class="${c.fail ? 'qc-bad' : 'muted'}">✗${c.fail}</span>${c.todo ? ` <span class="muted">ค้าง ${c.todo}</span>` : ''}</span>
            ${r.status === 'draft' ? '<span class="chip chip-warn">กำลังตรวจ</span>' : r.status === 'declined' ? '<span class="chip">ไม่รับตรวจ</span>' : `<span class="chip chip-${RES_TONE[r.result] || 'ok'}">${esc(R.QC_RESULT[r.result] || '')}</span>`}
            ${r.status === 'done' && !r.ack ? '<span class="tag">รอรับทราบ</span>' : ''}${r.reOf ? '<span class="tag">ตรวจซ้ำ</span>' : ''}</span>
        </button></li>`;
      }).join('')}</ul>`}`;
  const refresh = () => draw(el, p, store.qcCache.get(p.id) || []);
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { st.f = b.dataset.f; draw(el, p, list); }));
  const qi = el.querySelector('.pu-bar2 input[type="search"]');
  qi?.addEventListener('input', () => { st.q = qi.value; const pos = qi.selectionStart; draw(el, p, list); const n = el.querySelector('.pu-bar2 input[type="search"]'); n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* ไม่รองรับ */ } });
  el.querySelector('[data-act="new"]')?.addEventListener('click', () => openNew(p, refresh));
  el.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => openNew(p, refresh, { template: b.dataset.tpl })));
  el.querySelectorAll('.qc-row').forEach((b) => b.addEventListener('click', () => { const r = list.find((x) => x.id === b.dataset.id); if (r) openRec(p, r, refresh); }));
  // 1.0.40 คำขอตรวจงาน
  el.querySelector('[data-act="request"]')?.addEventListener('click', () => openRequest(p, null, refresh));
  // 1.0.45 คำขอที่รอส่ง
  obCur = { el, p };
  el.dataset.obTab = `qc:${p.id}`;
  bindOb(el, refresh);
  el.querySelector('[data-act="xlsx"]')?.addEventListener('click', () => exportQc(p, list, shown));
  el.querySelectorAll('[data-req]').forEach((b) => b.addEventListener('click', () => {
    const r = list.find((x) => x.id === b.dataset.id);
    if (r) reqAction(p, r, b.dataset.req, refresh, b);
  }));
}

const openRec = (p, r, refresh) => {
  if (r.status === 'request') {
    if (store.canPunchInspect(p.id)) { openNew(p, refresh, { request: r }); return; }
    if (R.norm(r.createdByEmail) === R.norm(store.me?.email)) { openRequest(p, r, refresh); return; }
  }
  return r.status === 'draft' && store.canPunchInspect(p.id) ? openRun(p, r, refresh) : openDetail(p, r, refresh);
};

/** 1.0.40 ผู้รับจ้างขอให้ตรวจงาน (เช่น ขอเทคอนกรีต) — ผู้ตรวจได้อีเมล แล้วรับคำขอ/เลื่อนนัด/ไม่รับตรวจ */
function openRequest(p, r, refresh, { from = null, preset = null } = {}) {
  // 1.0.42 ขอตรวจซ้ำ (from = การตรวจที่ไม่ผ่าน): ใส่เรื่อง ประเภท ตำแหน่ง และข้อที่ไม่ผ่านให้ — นัดพรุ่งนี้ 09:00
  const fails = from ? (from.items || []).filter((it) => it.r === 'fail') : [];
  const v = r || (from ? { title: `ตรวจซ้ำ: ${from.title}`.slice(0, 200), template: from.template || '', location: from.location || '', date: addDays(store.thaiNow().date, 1), time: '09:00', reqNote: `แก้ไขตามผลการตรวจ ${noTxt(from)} แล้ว — ข้อที่ไม่ผ่าน: ${fails.map((it) => it.t).join(' · ')}`.slice(0, 1000) }
    : { title: '', template: '', location: '', date: store.thaiNow().date, time: '09:00', reqNote: '', ...(preset || {}) });
  const m = openModal({
    title: r ? `แก้คำขอ ${noTxt(r)}` : from ? `ขอตรวจซ้ำ ${noTxt(from)}` : 'ขอให้ตรวจงาน',
    body: `<form class="form-grid qc-reqf" novalidate>
      <label class="field span-2"><span>ประเภทงาน (ผู้ตรวจใช้เลือกรายการตรวจ)</span><select name="template"><option value="">— ไม่ระบุ —</option>${tplList(p).map((t) => `<option value="${esc(t.key)}" ${v.template === t.key ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
      <label class="field span-2"><span>ขอให้ตรวจงานอะไร <em>*</em></span><input name="title" value="${esc(v.title)}" maxlength="200" required placeholder="เช่น ขอเทคอนกรีตฐานราก F1–F6"></label>
      <label class="field span-2"><span>ตำแหน่ง/พื้นที่</span><input name="location" value="${esc(v.location || '')}" maxlength="200" placeholder="เช่น อาคาร A ชั้น 2 โซน B"></label>
      <label class="field"><span>วันที่ขอให้ตรวจ <em>*</em></span><input type="date" name="date" value="${esc(v.date || '')}" required></label>
      <label class="field"><span>เวลา</span><input type="time" name="time" value="${esc(v.time || '')}" step="900"></label>
      <label class="field span-2"><span>รายละเอียดเพิ่มเติม</span><textarea name="reqNote" rows="3" maxlength="1000" placeholder="เช่น ปริมาณคอนกรีต 24 ลบ.ม. รถปั๊มพร้อม 08.30 น.">${esc(v.reqNote || '')}</textarea></label>
      <p class="notice notice-warn span-2 qc-away" role="status" hidden></p>
      <p class="muted span-2">${icon('mail')}ผู้ควบคุมงานของโครงการจะได้รับอีเมลทันที</p>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button>${!r && !from ? `<button type="button" class="btn" data-ok-next title="ส่งคำขอนี้แล้วเปิดฟอร์มใหม่ (วัน เวลา ตำแหน่ง ประเภทงานเดิม)">${icon('plus')}ส่งแล้วขออีกรายการ</button>` : ''}<button type="button" class="btn btn-primary" data-ok>${icon('send')}${r ? 'บันทึกคำขอ' : 'ส่งคำขอ'}</button>`,
  });
  const f = m.el.querySelector('form').elements;
  // 1.0.44 ผู้ตรวจไม่อยู่วันที่เลือก (สถานะไม่อยู่) → บอกก่อนส่ง เลือกวันอื่นหรือติดต่อผู้แทน
  const awayBox = m.el.querySelector('.qc-away');
  const checkAway = () => {
    const d = f.date.value;
    const who = R.qcRequestTo(p);
    const hits = d ? who.filter((e) => R.awayNow(store.profileOf(e)?.away, d)) : [];
    awayBox.hidden = !hits.length;
    if (!hits.length) { awayBox.innerHTML = ''; return; }
    const all = hits.length === who.length;
    awayBox.innerHTML = `${icon('clock')}<span>${all ? '<b>ผู้ตรวจทุกคนไม่อยู่วันที่เลือก</b> — ' : ''}${hits.map((e) => { const a = store.profileOf(e).away; return `${esc(store.personName(e) || e)} ไม่อยู่ถึง ${esc(fmt.date(a.until))}${a.backup ? ` (ติดต่อแทน: ${esc(store.personName(a.backup) || a.backup)})` : ''}`; }).join(' · ')}</span>`;
  };
  ['change', 'input'].forEach((ev) => f.date.addEventListener(ev, checkAway));
  checkAway();
  // 1.0.42 เลือกประเภทงานก่อน → ใส่ชื่อเรื่องให้ (แก้ต่อได้) · เปลี่ยนประเภทอีกครั้งก็เปลี่ยนชื่อที่ระบบใส่ให้
  let auto = '';
  f.template.addEventListener('change', () => {
    const t = tplGet(p, f.template.value);
    if (!t || (f.title.value.trim() && f.title.value !== auto)) return;
    auto = /^ตรวจ/.test(t.name) ? `ขอ${t.name}` : `ขอตรวจ${t.name}`;
    f.title.value = auto;
    f.title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // 1.0.45 "ส่งแล้วขออีกรายการ" — ขอตรวจหลายจุดวันเดียวกัน (เช่น เหล็กเสริม F1–F5) ไม่ต้องกรอกวัน/เวลา/ตำแหน่งซ้ำ
  m.el.querySelectorAll('[data-ok], [data-ok-next]').forEach((okBtn) => okBtn.addEventListener('click', async (e) => {
    const next = e.currentTarget.hasAttribute('data-ok-next');
    if (!f.title.value.trim()) { fieldError(f.title, 'ใส่เรื่องที่ขอให้ตรวจ'); return; }
    if (!f.date.value) { fieldError(f.date, 'เลือกวันที่ขอให้ตรวจ'); return; }
    const btn = e.currentTarget; setBusy(btn, true, 'กำลังส่ง…');
    try {
      const tpl = tplGet(p, f.template.value);
      const data = { ...(r ? { id: r.id, act: 'edit', updatedAt: r.updatedAt } : {}), title: f.title.value, template: f.template.value, location: f.location.value, date: f.date.value, time: f.time.value, reqNote: f.reqNote.value, items: r ? r.items : from ? fails.map((it) => ({ t: it.t, r: '', note: '' })) : (tpl?.items || []).map((t) => ({ t, r: '', note: '' })), ...(from && !r ? { reOf: from.id } : {}) };
      // 1.0.45 ไม่มีสัญญาณ (ชั้นใต้ดิน/อุโมงค์/หน้าเขื่อน) → เก็บคำขอไว้ในเครื่อง ส่งให้เองเมื่อมีสัญญาณ
      if (!r && isDeviceOffline()) { await queueQcReq(p.id, data); m.close(); toast('ไม่มีสัญญาณ — เก็บคำขอไว้ในเครื่องแล้ว ระบบจะส่งให้เองเมื่อมีสัญญาณ', 'info', 7000); refresh(); if (next) setTimeout(() => openRequest(p, null, refresh, { preset: { template: f.template.value, location: f.location.value, date: f.date.value, time: f.time.value } }), 250); return; }
      let rec;
      try { rec = await store.qcSave(p.id, data); } catch (ex) {
        if (r || !isOfflineError(ex)) throw ex;
        await queueQcReq(p.id, data); m.close(); toast('สัญญาณหลุด — เก็บคำขอไว้ในเครื่องแล้ว ระบบจะส่งให้เองเมื่อมีสัญญาณ', 'info', 7000); refresh(); return;
      }
      m.close(); toast(r ? `บันทึกคำขอ ${noTxt(rec)} แล้ว` : `ส่งคำขอ${from ? 'ตรวจซ้ำ' : 'ตรวจงาน'} ${noTxt(rec)} แล้ว — ผู้ตรวจได้รับอีเมล`, 'ok', 5000); refresh();
      if (next) setTimeout(() => openRequest(p, null, refresh, { preset: { template: f.template.value, location: f.location.value, date: f.date.value, time: f.time.value } }), 250);
    } catch (err) { toast(err.message || 'ส่งไม่สำเร็จ', 'bad', 6000); setBusy(btn, false); }
  }));
}

async function reqAction(p, r, a, refresh, btn) {
  if (a === 'start') { openNew(p, refresh, { request: r }); return; }
  if (a === 'edit') { openRequest(p, r, refresh); return; }
  if (a === 'cancel') {
    const ok = await confirmBox({ title: `ยกเลิกคำขอ ${noTxt(r)}?`, message: esc(r.title), ok: 'ยกเลิกคำขอ', danger: true });
    if (!ok) return;
    try { await store.qcDelete(p.id, r.id); toast(`ยกเลิกคำขอ ${noTxt(r)} แล้ว`); } catch (e) { toast(e.message, 'bad', 6000); }
    refresh(); return;
  }
  if (a === 'decline') {
    const msg = await promptBox({ title: `ไม่รับตรวจ ${noTxt(r)}`, label: 'เหตุผล (ผู้ขอจะได้รับอีเมล)', placeholder: 'เช่น งานเหล็กเสริมยังไม่เรียบร้อย ให้แก้ไขก่อนแล้วขอใหม่', ok: 'ส่งเหตุผล' });
    if (!msg || !msg.trim()) return;
    try { await store.qcSave(p.id, { id: r.id, act: 'decline', msg, updatedAt: r.updatedAt }); toast(`แจ้งไม่รับตรวจ ${noTxt(r)} แล้ว`); advance(); } catch (e) { toast(e.message, 'bad', 6000); }
    refresh(); return;
  }
  if (a === 'move') {
    const m = openModal({
      title: `เลื่อนนัดตรวจ ${noTxt(r)}`,
      body: `<form class="form-grid" novalidate><label class="field"><span>วันนัดใหม่ <em>*</em></span><input type="date" name="date" value="${esc(r.date || '')}" required></label><label class="field"><span>เวลา</span><input type="time" name="time" value="${esc(r.time || '')}" step="900"></label><label class="field span-2"><span>หมายเหตุถึงผู้ขอ</span><input name="msg" maxlength="300"></label></form>`,
      footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('calendar')}เลื่อนนัด</button>`,
    });
    const f = m.el.querySelector('form').elements;
    m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
      if (!f.date.value) { fieldError(f.date, 'เลือกวันนัดใหม่'); return; }
      setBusy(e.currentTarget, true, 'กำลังบันทึก…');
      try { await store.qcSave(p.id, { id: r.id, act: 'reschedule', date: f.date.value, time: f.time.value, msg: f.msg.value, updatedAt: r.updatedAt }); m.close(); toast(`เลื่อนนัด ${noTxt(r)} แล้ว — ผู้ขอได้รับอีเมล`); refresh(); advance(); } catch (err) { toast(err.message, 'bad', 6000); setBusy(e.currentTarget, false); }
    });
  }
}

/** เริ่มตรวจงาน: เลือกแม่แบบ / ใช้รายการจากครั้งก่อน / วางรายการเอง */
function openNew(p, refresh, pre = {}) {
  const prev = (store.qcCache.get(p.id) || []).slice(0, 30);
  const today = store.thaiNow().date;
  const rq = pre.request || null;
  const reReq = rq && rq.reOf && (rq.items || []).length; // 1.0.42 คำขอตรวจซ้ำ → ตรวจเฉพาะข้อที่ไม่ผ่านครั้งก่อน
  const startTpl = reReq ? 'req' : pre.base ? 'prev' : (rq && rq.template && tplGet(p, rq.template) ? rq.template : '') || pre.template || tplList(p)[0].key;
  const m = openModal({
    title: rq ? `รับคำขอ ${noTxt(rq)} และเริ่มตรวจ` : 'เริ่มตรวจงาน', size: 'lg',
    body: `<form class="qc-new" novalidate>
      ${rq ? `<p class="notice qc-rq-n">${icon('calendar')}<span><b>${esc(rq.title)}</b> — ขอโดย ${esc(rq.requestedBy?.by || rq.createdBy || '')} · นัด ${esc(fmt.date(rq.date))}${rq.time ? ` ${esc(rq.time)} น.` : ''}${rq.reqNote ? `<br>${esc(rq.reqNote)}` : ''}</span></p>` : ''}
      <fieldset class="qc-tpl-list"><legend>เลือกรายการตรวจ</legend>
        ${reReq ? `<label class="qc-tpl"><input type="radio" name="tpl" value="req" checked><span><b>ตรวจซ้ำเฉพาะข้อที่ไม่ผ่าน (${rq.items.length} ข้อ)</b><small>${esc(rq.items.map((it) => it.t).slice(0, 3).join(' · '))}${rq.items.length > 3 ? ' …' : ''}</small></span></label>` : ''}
        ${tplList(p).map((t) => `<label class="qc-tpl ${t.own ? 'is-own' : ''}"><input type="radio" name="tpl" value="${esc(t.key)}" ${startTpl === t.key ? 'checked' : ''}><span><b>${esc(t.name)}${t.own ? ' <span class="tag">ของโครงการ</span>' : ''}</b><small>${t.items.length} ข้อ · ${esc(t.items.slice(0, 2).join(' · '))}…</small></span>${t.own ? `<button type="button" class="qc-tpl-del" data-deltpl="${esc(t.key.slice(2))}" aria-label="ลบแม่แบบ ${esc(t.name)}" title="ลบแม่แบบนี้">${icon('trash')}</button>` : ''}</label>`).join('')}
        ${prev.length ? `<label class="qc-tpl"><input type="radio" name="tpl" value="prev" ${startTpl === 'prev' ? 'checked' : ''}><span><b>ใช้รายการจากการตรวจครั้งก่อน</b><select name="prev" aria-label="การตรวจครั้งก่อน">${prev.map((r) => `<option value="${esc(r.id)}" ${pre.base === r.id ? 'selected' : ''}>${esc(noTxt(r))} ${esc(r.title)}${r.location ? ` — ${esc(r.location)}` : ''}</option>`).join('')}</select></span></label>` : ''}
        <label class="qc-tpl"><input type="radio" name="tpl" value="custom"><span><b>กำหนดรายการเอง</b><small>พิมพ์หรือวางจาก Excel บรรทัดละ 1 ข้อ</small><textarea name="custom" rows="4" placeholder="เช่น&#10;ตรวจระดับพื้น&#10;ตรวจรอยต่อ"></textarea><span class="check qc-savetpl"><input type="checkbox" name="savetpl">บันทึกเป็นแม่แบบของโครงการ (ใช้ซ้ำได้ทั้งทีม)</span></span></label>
      </fieldset>
      <div class="form-grid">
        <label class="field span-2"><span>ชื่อการตรวจ <em>*</em></span><input name="title" maxlength="200" required></label>
        <label class="field"><span>ตำแหน่ง/พื้นที่</span><input name="location" maxlength="200" placeholder="เช่น ฐานราก F1–F6 / ชั้น 2 โซน B"></label>
        <label class="field"><span>วันที่ตรวจ</span><input type="date" name="date" value="${today}"></label>
        <label class="field"><span>ผู้แทนผู้รับจ้างที่ร่วมตรวจ</span><input name="contractorRep" maxlength="120" placeholder="ชื่อ (ถ้ามี)"></label>
      </div>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('check')}เริ่มตรวจ</button>`,
  });
  const form = m.el.querySelector('form');
  const f = form.elements;
  const itemsOf = () => {
    const v = form.querySelector('[name="tpl"]:checked')?.value;
    if (v === 'custom') return String(f.custom.value || '').split('\n').map((x) => x.replace(/^[\s\d.)\-•✓]+/, '').trim()).filter(Boolean).map((t) => ({ t, r: '', note: '' }));
    if (v === 'prev') { const b = prev.find((r) => r.id === f.prev.value); return (b?.items || []).map((it) => ({ t: it.t, r: '', note: '' })); }
    if (v === 'req') return (rq?.items || []).map((it) => ({ t: it.t, r: '', note: '' }));
    return (tplGet(p, v)?.items || []).map((t) => ({ t, r: '', note: '' }));
  };
  const titleOf = () => {
    const v = form.querySelector('[name="tpl"]:checked')?.value;
    if (v === 'prev') return prev.find((r) => r.id === f.prev.value)?.title || '';
    if (v === 'req') return rq?.title || '';
    if (v === 'custom') return '';
    return tplGet(p, v)?.name || '';
  };
  let auto = true;
  const syncTitle = () => { if (auto) f.title.value = rq ? rq.title : titleOf(); };
  if (pre.base) { const b = prev.find((r) => r.id === pre.base); if (b) { f.location.value = b.location || ''; f.contractorRep.value = b.contractorRep || ''; } }
  if (rq) { f.location.value = rq.location || ''; f.date.value = rq.date || today; f.contractorRep.value = rq.requestedBy?.by || ''; }
  syncTitle();
  f.title.addEventListener('input', () => { auto = !f.title.value.trim(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'tpl' || e.target.name === 'prev') syncTitle(); });
  f.custom.addEventListener('focus', () => { const r = form.querySelector('[name="tpl"][value="custom"]'); r.checked = true; syncTitle(); });
  form.querySelectorAll('[data-deltpl]').forEach((b) => b.addEventListener('click', async (e) => {
    e.preventDefault(); e.stopPropagation();
    const key = b.dataset.deltpl;
    const cur = (store.project(p.id)?.qcTpl || []);
    const t = cur.find((x) => x.key === key);
    if (!t || !(await confirmBox({ title: `ลบแม่แบบ "${esc(t.name)}"?`, message: 'การตรวจที่ใช้แม่แบบนี้ไปแล้วไม่เปลี่ยน', ok: 'ลบแม่แบบ', danger: true }))) return;
    try { await store.qcTplSave(p.id, cur.filter((x) => x.key !== key)); b.closest('label').remove(); toast(`ลบแม่แบบ "${t.name}" แล้ว`); } catch (err) { toast(err.message, 'bad', 6000); }
  }));
  m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
    const items = itemsOf();
    if (!f.title.value.trim()) { fieldError(f.title, 'ใส่ชื่อการตรวจ'); return; }
    if (!items.length) { if (form.querySelector('[name="tpl"]:checked')?.value === 'custom') fieldError(f.custom, 'พิมพ์รายการตรวจอย่างน้อย 1 บรรทัด'); else toast('ยังไม่มีรายการตรวจ — เลือกแม่แบบหรือพิมพ์รายการ', 'bad'); return; }
    setBusy(e.currentTarget, true, 'กำลังสร้าง…');
    try {
      const v = form.querySelector('[name="tpl"]:checked')?.value;
      let tkey = v;
      if (v === 'custom' && f.savetpl?.checked) {
        // 1.0.40 บันทึกรายการที่พิมพ์เองเป็นแม่แบบของโครงการ
        const cur = store.project(p.id)?.qcTpl || [];
        const saved = await store.qcTplSave(p.id, [...cur, { name: f.title.value.trim(), items: items.map((x) => x.t) }]).catch((err) => { toast(`บันทึกแม่แบบไม่ได้: ${err.message}`, 'bad', 6000); return null; });
        const t = saved && saved[saved.length - 1];
        if (t) { tkey = `p:${t.key}`; toast(`บันทึกแม่แบบ "${t.name}" แล้ว — ทีมเลือกใช้ได้ครั้งหน้า`, 'ok'); }
      }
      const base = { title: f.title.value, template: tkey === 'req' ? (rq?.template || '') : tkey, location: f.location.value, date: f.date.value, contractorRep: f.contractorRep.value, items };
      let rec;
      if (rq) {
        rec = await store.qcSave(p.id, { ...base, id: rq.id, act: 'start', updatedAt: rq.updatedAt });
      } else rec = await store.qcSave(p.id, base);
      m.close();
      refresh();
      openRun(p, rec, refresh);
    } catch (err) { toast(err.message || 'สร้างไม่สำเร็จ', 'bad', 6000); setBusy(e.currentTarget, false); }
  });
}

// 1.0.39 เก็บผลการตรวจที่ยังไม่ได้บันทึกไว้ในเครื่อง (สัญญาณหลุดกลางหน้างาน/ปิดหน้าต่างเผลอ) — ล้างเมื่อบันทึกสำเร็จหรือออกจากระบบ
const LKEY = (id) => `pt-fdraft:qc:${id}`;
const localGet = (id) => { try { return JSON.parse(privateStore()?.getItem(LKEY(id)) || 'null'); } catch { return null; } };
const localPut = (id, v) => { try { privateStore()?.setItem(LKEY(id), JSON.stringify({ ...v, at: Date.now() })); } catch { /* เต็ม */ } };
const localDel = (id) => { try { privateStore()?.removeItem(LKEY(id)); } catch { /* ไม่เป็นไร */ } };

/** 1.0.43 ทะเบียนการตรวจงาน (Excel) — ใช้รายงานประจำเดือน/แนบรายงานตรวจรับ · แผ่นที่ 2 = รายข้อที่ไม่ผ่าน */
async function exportQc(p, list, shown) {
  try {
    const { exportWorkbook } = await import('../excel.js');
    const today = store.thaiNow().date;
    const src = (shown && shown.length ? shown : list).filter((r) => r.status !== 'declined').slice().sort((a, b) => a.no - b.no);
    const no = (id) => { const x = list.find((r) => r.id === id); return x ? noTxt(x) : ''; };
    const rows = [['เลขที่', 'เรื่อง', 'ประเภทงาน', 'ตำแหน่ง', 'วันที่ตรวจ', 'สถานะ', 'ผล', 'ผ่าน', 'ไม่ผ่าน', 'ไม่เกี่ยวข้อง', 'ผู้ตรวจ', 'ผู้แทนผู้รับจ้าง', 'รับทราบผล', 'ตรวจซ้ำของ', 'รายการแก้ไขงาน', 'ข้อสังเกต']];
    const fails = [['เลขที่', 'เรื่อง', 'วันที่ตรวจ', 'ข้อที่ไม่ผ่าน', 'หมายเหตุ']];
    for (const r of src) {
      const c = R.qcCount(r.items || []);
      rows.push([noTxt(r), r.title, tplGet(p, r.template)?.name || r.template || '', r.location || '', r.date || '', R.QC_STATUS[r.status] || r.status, r.status === 'done' ? (R.QC_RESULT[r.result] || '') : '',
        c.ok, c.fail, c.na, r.inspector || '', r.contractorRep || '', r.ack ? `${r.ack.by || ''} ${String(r.ack.at || '').slice(0, 10)}`.trim() : '', r.reOf ? no(r.reOf) : '', (r.punchIds || []).length || '', r.note || '']);
      for (const it of (r.items || []).filter((x) => x.r === 'fail')) fails.push([noTxt(r), r.title, r.date || '', it.t, it.note || '']);
    }
    const safe = String(p.code || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    const k = await exportWorkbook(`QC-Register_${safe}_${today}`, [
      { name: 'ทะเบียนการตรวจงาน', rows, cols: [9, 36, 22, 20, 11, 12, 16, 6, 7, 9, 20, 20, 22, 10, 10, 40] },
      { name: 'ข้อที่ไม่ผ่าน', rows: fails, cols: [9, 36, 11, 50, 40] },
    ]);
    toast(k === 'xlsx' ? `ส่งออกทะเบียนการตรวจงาน ${src.length} รายการแล้ว` : 'โหลดตัวสร้าง Excel ไม่ได้ — ส่งออกเป็น CSV แทน', k === 'xlsx' ? 'ok' : 'info');
  } catch (e) { toast(e.message || 'ส่งออกไม่สำเร็จ', 'bad'); }
}

/** ตรวจงานทีละข้อ (ร่าง) */
function openRun(p, rec, refresh) {
  const items = (rec.items || []).map((x) => ({ ...x }));
  const photos = [...(rec.photos || [])];
  const saved = localGet(rec.id);
  const restored = !!(saved && Array.isArray(saved.items) && saved.items.length === items.length && saved.at > Date.parse(rec.updatedAt || 0));
  if (restored) saved.items.forEach((x, i) => { if (items[i] && x && items[i].t === x.t) { items[i].r = R.QC_ITEM[x.r] ? x.r : ''; items[i].note = String(x.note || '').slice(0, 300); } });
  const m = openModal({
    title: `${noTxt(rec)} ${rec.title}`, size: 'lg',
    body: `<div class="qc-run">
      <p class="muted qc-meta">${[rec.location, fmt.date(rec.date), `ผู้ตรวจ ${rec.inspector || ''}`].filter(Boolean).map(esc).join(' · ')}</p>
      ${restored ? `<p class="notice qc-restored">${icon('refresh')}<span>กู้คืนผลการตรวจที่ยังไม่ได้บันทึกจากเครื่องนี้แล้ว — กด <b>บันทึกร่าง</b> หรือ <b>สรุปผล</b> เพื่อส่งเข้าระบบ</span></p>` : ''}
      <div class="qc-prog"><div class="pu-bar"><i></i></div><span class="qc-prog-t" aria-live="polite"></span><button type="button" class="btn btn-sm btn-ghost" data-act="allok">${icon('check')}ผ่านทุกข้อที่ยังไม่ตรวจ</button><small class="muted qc-keys">คีย์ลัด: 1 ผ่าน · 2 ไม่ผ่าน · 3 ไม่เกี่ยวข้อง</small></div>
      <ol class="qc-items">${items.map((it, i) => `<li data-i="${i}">
        <p class="qc-t">${esc(it.t)}</p>
        <div class="seg seg-sm qc-seg" role="radiogroup" aria-label="ผลข้อ ${i + 1}">${Object.entries(R.QC_ITEM).map(([k, l]) => `<label class="qc-r-${k}"><input type="radio" name="r${i}" value="${k}" ${it.r === k ? 'checked' : ''}><span>${ITEM_IC[k]} ${l}</span></label>`).join('')}</div>
        <input class="qc-note" data-note="${i}" value="${esc(it.note || '')}" maxlength="300" placeholder="หมายเหตุ (ถ้ามี)" aria-label="หมายเหตุข้อ ${i + 1}">
      </li>`).join('')}</ol>
      <div class="form-grid qc-foot">
        <div class="field span-2"><span>รูปประกอบ</span><div class="qc-photos"></div><label class="btn btn-sm qc-add">${icon('image')}เพิ่มรูป<input type="file" accept="image/*" capture="environment" multiple hidden></label></div>
        <label class="field span-2"><span>สรุป/ข้อสังเกต</span><textarea name="note" rows="2" maxlength="2000">${esc(restored && typeof saved.note === 'string' ? saved.note : rec.note || '')}</textarea></label>
        <label class="field"><span>ผู้แทนผู้รับจ้างที่ร่วมตรวจ</span><input name="rep" value="${esc(restored && typeof saved.rep === 'string' ? saved.rep : rec.contractorRep || '')}" maxlength="120"></label>
        <label class="check qc-cond"><input type="checkbox" name="cond">ผ่านแบบมีเงื่อนไข (ระบุในข้อสังเกต)</label>
        <div class="field span-2"><span>ลายมือชื่อ (ไม่บังคับ)</span><div class="qc-signs-run">
          <button type="button" class="btn btn-sm" data-sign="insp">${icon('edit')}ผู้ตรวจลงชื่อ</button>
          <button type="button" class="btn btn-sm" data-sign="rep">${icon('edit')}ผู้แทนผู้รับจ้างลงชื่อบนเครื่องนี้</button>
          <span class="qc-sign" data-signs></span></div></div>
      </div>
    </div>`,
    footer: `<button type="button" class="btn" data-act="save">${icon('edit')}บันทึกร่าง</button><button type="button" class="btn btn-primary" data-act="finish">${icon('check')}สรุปผลการตรวจ</button>`,
  });
  const body = m.el;
  const paint = () => {
    const c = R.qcCount(items);
    const answered = c.total - c.todo;
    body.querySelector('.qc-prog .pu-bar i').style.width = `${c.total ? Math.round((answered / c.total) * 100) : 0}%`;
    body.querySelector('.qc-prog-t').textContent = `ตรวจแล้ว ${answered}/${c.total} · ผ่าน ${c.ok} · ไม่ผ่าน ${c.fail}${c.na ? ` · ไม่เกี่ยวข้อง ${c.na}` : ''}`;
    body.querySelectorAll('.qc-items > li').forEach((li) => { const it = items[+li.dataset.i]; li.classList.toggle('is-fail', it.r === 'fail'); li.classList.toggle('is-done', !!it.r); });
    body.querySelector('.qc-cond').hidden = c.fail > 0;
  };
  const drawPhotos = () => {
    const box = body.querySelector('.qc-photos');
    box.innerHTML = photos.map((id) => `<button type="button" class="qc-ph" data-ph="${esc(id)}" aria-label="รูปประกอบ"><span class="spin"></span></button>`).join('') || '<span class="muted">ยังไม่มีรูป</span>';
    box.querySelectorAll('.qc-ph').forEach(async (b) => {
      const f = store.data.files.find((x) => x.id === b.dataset.ph);
      if (!f) { b.remove(); return; }
      const url = await store.photoSrc(f, { max: 240 }).catch(() => '');
      if (b.isConnected) b.innerHTML = url ? `<img src="${esc(url)}" alt="">` : icon('image');
    });
  };
  paint(); drawPhotos();
  let lt = 0;
  const keep = () => { clearTimeout(lt); lt = setTimeout(() => localPut(rec.id, { items, note: body.querySelector('[name="note"]').value, rep: body.querySelector('[name="rep"]').value }), 250); };
  body.querySelector('.qc-items').addEventListener('change', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li && e.target.type === 'radio') { items[+li.dataset.i].r = e.target.value; paint(); keep(); if (e.target.value === 'fail') li.querySelector('.qc-note').focus(); }
  });
  body.querySelectorAll('[data-note]').forEach((inp) => inp.addEventListener('input', () => { items[+inp.dataset.note].note = inp.value; keep(); }));
  body.querySelectorAll('[name="note"], [name="rep"]').forEach((inp) => inp.addEventListener('input', keep));
  body.querySelector('[data-act="allok"]').addEventListener('click', () => {
    items.forEach((it, i) => { if (!it.r) { it.r = 'ok'; const r = body.querySelector(`[name="r${i}"][value="ok"]`); if (r) r.checked = true; } });
    paint(); keep();
  });
  // คีย์ลัด 1/2/3 ขณะโฟกัสอยู่ที่ข้อใดข้อหนึ่ง (ไม่ใช่ช่องพิมพ์) → ตั้งผล แล้วเลื่อนไปข้อถัดไป
  body.querySelector('.qc-items').addEventListener('keydown', (e) => {
    const k = { 1: 'ok', 2: 'fail', 3: 'na' }[e.key];
    const li = e.target.closest('li[data-i]');
    if (!k || !li || e.target.matches('input:not([type="radio"]), textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const i = +li.dataset.i;
    const r = li.querySelector(`[name="r${i}"][value="${k}"]`);
    r.checked = true; items[i].r = k; paint(); keep();
    if (k === 'fail') { li.querySelector('.qc-note').focus(); return; }
    const nx = li.nextElementSibling;
    (nx?.querySelector('input[type="radio"]:checked') || nx?.querySelector('input[type="radio"]'))?.focus();
  });
  body.querySelector('.qc-add input').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 12 - photos.length);
    e.target.value = '';
    for (const f of files) {
      try { const r = await store.uploadPunchPhoto(p.id, f, `แบบตรวจงาน ${noTxt(rec)} ${rec.title}`, { qc: true }); photos.push(r.id); drawPhotos(); } catch (err) { toast(err.message || 'อัปโหลดรูปไม่สำเร็จ', 'bad'); }
    }
  });
  // 1.0.40 ลายมือชื่อ: เซ็นบนจอแล้วอัปโหลดทันที (เก็บรหัสไฟล์)
  const signs = { insp: '', rep: '' }; const signUrl = {};
  const paintSigns = () => { body.querySelector('[data-signs]').innerHTML = Object.entries(signs).filter(([, v]) => v).map(([k]) => `<figure><img src="${esc(signUrl[k] || '')}" alt="ลายมือชื่อ${k === 'insp' ? 'ผู้ตรวจ' : 'ผู้แทนผู้รับจ้าง'}"><figcaption>${k === 'insp' ? 'ผู้ตรวจ' : 'ผู้แทนผู้รับจ้าง'}</figcaption></figure>`).join(''); };
  body.querySelectorAll('[data-sign]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.sign;
    const { openSignPad } = await import('../signpad.js');
    const name = k === 'insp' ? (rec.inspector || store.me.name || '') : body.querySelector('[name="rep"]').value;
    const blob = await openSignPad({ title: k === 'insp' ? 'ผู้ตรวจลงลายมือชื่อ' : 'ผู้แทนผู้รับจ้างลงลายมือชื่อ', name, role: noTxt(rec) });
    if (!blob) return;
    try { const f = await store.uploadSign(p.id, blob, name); signs[k] = f.id; signUrl[k] = URL.createObjectURL(blob); paintSigns(); b.textContent = k === 'insp' ? 'ผู้ตรวจเซ็นใหม่' : 'ผู้แทนเซ็นใหม่'; toast('บันทึกลายมือชื่อแล้ว'); } catch (e) { toast(e.message || 'บันทึกลายมือชื่อไม่สำเร็จ', 'bad', 6000); }
  }));
  const payload = () => ({ id: rec.id, updatedAt: rec.updatedAt, title: rec.title, template: rec.template, location: rec.location, date: rec.date, inspector: rec.inspector, items, photos, note: body.querySelector('[name="note"]').value, contractorRep: body.querySelector('[name="rep"]').value });
  body.querySelector('[data-act="save"]').addEventListener('click', async (e) => {
    setBusy(e.currentTarget, true, 'กำลังบันทึก…');
    const btn = e.currentTarget;
    try { await store.qcSave(p.id, { ...payload(), act: 'edit' }); clearTimeout(lt); localDel(rec.id); m.close(); toast(`บันทึกร่าง ${noTxt(rec)} แล้ว — กลับมาตรวจต่อได้`); refresh(); } catch (err) { localPut(rec.id, { items, note: body.querySelector('[name="note"]').value, rep: body.querySelector('[name="rep"]').value }); toast(`${err.message} — ผลการตรวจเก็บไว้ในเครื่องนี้แล้ว เปิดใหม่เมื่อมีสัญญาณแล้วกดบันทึกอีกครั้ง`, 'bad', 9000); setBusy(btn, false); }
  });
  body.querySelector('[data-act="finish"]').addEventListener('click', async (e) => {
    const c = R.qcCount(items);
    if (c.todo) { toast(`ยังไม่ได้ตรวจ ${c.todo} ข้อ`, 'bad'); body.querySelector('.qc-items > li:not(.is-done)')?.scrollIntoView({ block: 'center' }); return; }
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสรุปผล…');
    try {
      const saved2 = await store.qcSave(p.id, { ...payload(), act: 'edit' });
      const done = await store.qcSave(p.id, { id: saved2.id, updatedAt: saved2.updatedAt, act: 'finish', result: body.querySelector('[name="cond"]').checked ? 'cond' : '', ...(signs.insp || signs.rep ? { signs: { ...signs, repName: body.querySelector('[name="rep"]').value } } : {}) });
      clearTimeout(lt); localDel(rec.id);
      m.close();
      toast(`สรุปผล ${noTxt(done)}: ${R.QC_RESULT[done.result]}`, done.result === 'fail' ? 'bad' : 'ok');
      refresh();
      if (done.result === 'fail' && store.punchSupported()) await offerPunch(p, done, refresh);
      advance();
    } catch (err) { localPut(rec.id, { items, note: body.querySelector('[name="note"]').value, rep: body.querySelector('[name="rep"]').value }); toast(`${err.message} — ผลการตรวจเก็บไว้ในเครื่องนี้แล้ว`, 'bad', 9000); setBusy(btn, false); }
  });
}

/** ข้อที่ไม่ผ่าน → รายการแก้ไขงาน (ครั้งเดียวต่อข้อ) */
// 1.0.46 หมวดของรายการแก้ไขงานจากประเภทงานที่ตรวจ (เดิมเป็น "อื่น ๆ" ทุกรายการ — กรองตามหมวดไม่ได้)
const QC_PUNCH_CAT = { pour: 'งานโครงสร้าง', rebar: 'งานโครงสร้าง', formwork: 'งานโครงสร้าง', masonry: 'งานสถาปัตยกรรม', paint: 'งานสถาปัตยกรรม', roof: 'งานสถาปัตยกรรม', electric: 'งานระบบไฟฟ้า', plumbing: 'งานประปา/สุขาภิบาล', safety: 'ความปลอดภัย' };
export function qcPunchCat(rec, tplName = '') {
  if (QC_PUNCH_CAT[rec?.template]) return QC_PUNCH_CAT[rec.template];
  const t = `${tplName} ${rec?.title || ''}`;
  if (/ความปลอดภัย|PPE|นั่งร้าน/.test(t)) return 'ความปลอดภัย';
  if (/ไฟฟ้า|สายไฟ|ตู้ควบคุม/.test(t)) return 'งานระบบไฟฟ้า';
  if (/ประปา|สุขาภิบาล|ท่อน้ำ|ระบายน้ำ/.test(t)) return 'งานประปา/สุขาภิบาล';
  if (/ปรับอากาศ|แอร์/.test(t)) return 'งานระบบปรับอากาศ';
  if (/ถนน|ภายนอก|รั้ว|ลานจอด/.test(t)) return 'งานถนน/ภายนอกอาคาร';
  if (/คอนกรีต|เหล็กเสริม|แบบหล่อ|ฐานราก|เสา|คาน|โครงสร้าง/.test(t)) return 'งานโครงสร้าง';
  if (/ก่อ|ฉาบ|สี|กระเบื้อง|ฝ้า|หลังคา|ประตู|หน้าต่าง|สถาปัตย/.test(t)) return 'งานสถาปัตยกรรม';
  return 'อื่น ๆ';
}

async function offerPunch(p, rec, refresh) {
  const fails = (rec.items || []).filter((it) => it.r === 'fail');
  if (!fails.length) return;
  const ok = await confirmBox({ title: `สร้างรายการแก้ไขงาน ${fails.length} รายการ?`, message: `ข้อที่ไม่ผ่านใน ${noTxt(rec)} จะกลายเป็นรายการแก้ไขงานให้ผู้รับจ้าง (กำหนดแก้เสร็จ 7 วัน แก้ได้ภายหลัง)`, ok: 'สร้างรายการแก้ไขงาน' });
  if (!ok) return;
  const ids = [];
  const due = addDays(store.thaiNow().date, 7);
  const cat = qcPunchCat(rec, tplGet(p, rec.template)?.name || '');
  for (const it of fails) {
    try {
      const r = await store.punchSave(p.id, { title: it.t, location: rec.location, cat, priority: cat === 'ความปลอดภัย' ? 'high' : 'normal', due, assignee: p.contractor || '', note: `จากแบบตรวจงาน ${noTxt(rec)} ${rec.title}${it.note ? `\nหมายเหตุ: ${it.note}` : ''}` });
      ids.push(r.id);
    } catch (e) { toast(e.message, 'bad'); break; }
  }
  if (ids.length) {
    try { await store.qcSave(p.id, { id: rec.id, act: 'link', punchIds: ids }); } catch { /* ลิงก์ไม่ได้ไม่เป็นไร */ }
    toast(`สร้างรายการแก้ไขงาน ${ids.length} รายการแล้ว — ผู้รับจ้างได้รับแจ้ง`, 'ok', 6000);
    refresh();
  }
}

/** ผลการตรวจ (สรุปแล้ว) */
function openDetail(p, r, refresh) {
  const insp = store.canPunchInspect(p.id);
  const c = R.qcCount(r.items);
  const punch = store.punchCache.get(p.id) || [];
  const acts = [`<button type="button" class="btn" data-a="print">${icon('print')}พิมพ์</button>`, `<button type="button" class="btn btn-ghost" data-a="share" title="ส่งลิงก์ผลการตรวจทาง LINE/Teams/อีเมล">${icon('share')}ส่งลิงก์</button>`];
  if (r.status === 'done' && !r.ack && !insp && store.canPunchFix(p.id)) acts.push(`<button type="button" class="btn btn-primary" data-a="ack">${icon('check')}รับทราบผลการตรวจ</button>`);
  // 1.0.42 ขอตรวจซ้ำ (ผู้รับจ้าง) — การตรวจที่ไม่ผ่านและยังไม่มีคำขอตรวจซ้ำที่ค้างอยู่
  const all = store.qcCache.get(p.id) || [];
  const reBy = all.filter((x) => x.reOf === r.id && x.status !== 'declined');
  const reSrc = r.reOf ? all.find((x) => x.id === r.reOf) : null;
  const linked = (r.punchIds || []).map((id) => punch.find((x) => x.id === id)).filter(Boolean);
  const closedN = linked.filter((x) => x.status === 'closed').length;
  const canRe = r.status === 'done' && r.result === 'fail' && !insp && store.canPunchFix(p.id) && store.qcRequestSupported() && !reBy.length;
  if (canRe) acts.push(`<button type="button" class="btn ${r.ack ? 'btn-primary' : ''}" data-a="reinspect">${icon('refresh')}ขอตรวจซ้ำ</button>`);
  if (insp) {
    acts.push(`<button type="button" class="btn btn-ghost" data-a="savetpl" title="บันทึกรายการตรวจชุดนี้เป็นแม่แบบของโครงการ">${icon('copy')}เป็นแม่แบบ</button>`);
    acts.push(`<button type="button" class="btn btn-ghost" data-a="again" title="เริ่มตรวจใหม่ด้วยรายการเดิม (เช่น ตรวจซ้ำหลังแก้)">${icon('copy')}ตรวจซ้ำ</button>`);
    if (r.status === 'done') acts.push(`<button type="button" class="btn btn-ghost" data-a="reopen">${icon('edit')}แก้ผลการตรวจ</button>`);
    if (r.status === 'done' && r.result === 'fail' && store.punchSupported()) acts.push(`<button type="button" class="btn btn-ghost" data-a="topunch">${icon('flag')}สร้างรายการแก้ไขงาน</button>`);
    acts.push(`<button type="button" class="btn btn-ghost pu-del" data-a="del">${icon('trash')}ลบ</button>`);
  }
  const m = openModal({
    title: `${noTxt(r)} ${r.title}`, size: 'lg',
    body: `<div class="qc-detail">
      <p class="pu-title">${r.status === 'draft' ? '<span class="chip chip-warn">กำลังตรวจ</span>' : `<span class="chip chip-${RES_TONE[r.result] || 'ok'} qc-big">${esc(R.QC_RESULT[r.result] || '')}</span>`} <span class="muted">ผ่าน ${c.ok} · ไม่ผ่าน ${c.fail} · ไม่เกี่ยวข้อง ${c.na}</span></p>
      <dl class="pu-dl">
        ${r.location ? `<div><dt>ตำแหน่ง</dt><dd>${esc(r.location)}</dd></div>` : ''}
        <div><dt>วันที่ตรวจ</dt><dd>${esc(fmt.date(r.date))}</dd></div>
        <div><dt>ผู้ตรวจ</dt><dd>${esc(r.inspector || r.createdBy)}</dd></div>
        ${r.contractorRep ? `<div><dt>ผู้แทนผู้รับจ้าง</dt><dd>${esc(r.contractorRep)}</dd></div>` : ''}
        <div><dt>ผู้รับจ้างรับทราบ</dt><dd>${r.ack ? `${esc(r.ack.by)} · ${esc(fmt.dateTime(r.ack.at))}` : '<span class="muted">ยังไม่รับทราบ</span>'}</dd></div>
      </dl>
      <table class="hist qc-tbl"><thead><tr><th>ข้อ</th><th>รายการตรวจ</th><th>ผล</th><th>หมายเหตุ</th></tr></thead><tbody>
        ${(r.items || []).map((it, i) => `<tr class="${it.r === 'fail' ? 'is-fail' : ''}"><td class="c">${i + 1}</td><td>${esc(it.t)}</td><td class="c nowrap qc-res-${esc(it.r || 'todo')}">${it.r ? `${ITEM_IC[it.r]} ${esc(R.QC_ITEM[it.r])}` : '–'}</td><td>${esc(it.note || '')}</td></tr>`).join('')}
      </tbody></table>
      ${r.note ? `<p class="pu-note">${esc(r.note)}</p>` : ''}
      ${reSrc ? `<p class="qc-links">${icon('refresh')}ตรวจซ้ำของ <a class="link" href="#/p/${encodeURIComponent(p.id)}/qc/${encodeURIComponent(reSrc.id)}">${esc(noTxt(reSrc))} ${esc(reSrc.title)}</a></p>` : ''}
      ${reBy.length ? `<p class="qc-links">${icon('refresh')}ขอตรวจซ้ำแล้ว: ${reBy.map((x) => `<a class="link" href="#/p/${encodeURIComponent(p.id)}/qc/${encodeURIComponent(x.id)}">${esc(noTxt(x))}</a> <span class="muted">(${x.status === 'request' ? 'รอผู้ตรวจรับ' : x.status === 'draft' ? 'กำลังตรวจ' : esc(R.QC_RESULT[x.result] || '')})</span>`).join(', ')}</p>` : ''}
      ${canRe && linked.length ? `<p class="notice qc-re-hint">${icon(closedN === linked.length ? 'check' : 'info')}<span>รายการแก้ไขงานจากการตรวจนี้ปิดแล้ว ${closedN}/${linked.length}${closedN === linked.length ? ' — ขอตรวจซ้ำได้เลย' : ''}</span></p>` : ''}
      ${signList(r).length ? `<div class="qc-sign">${signList(r).map(([id, cap]) => `<figure><img data-sg="${esc(id)}" alt="ลายมือชื่อ ${esc(cap)}"><figcaption>${esc(cap)}</figcaption></figure>`).join('')}</div>` : ''}
      ${(r.photos || []).length ? `<div class="qc-photos">${r.photos.map((id) => `<button type="button" class="qc-ph" data-ph="${esc(id)}" aria-label="ดูรูปประกอบ"><span class="spin"></span></button>`).join('')}</div>` : ''}
      ${(r.punchIds || []).length ? `<p class="qc-links">${icon('flag')}รายการแก้ไขงานจากการตรวจนี้: ${r.punchIds.map((id) => { const q = punch.find((x) => x.id === id); return `<a class="link" href="#/p/${encodeURIComponent(p.id)}/punch/${encodeURIComponent(id)}">${q ? `#${esc(q.no)}` : 'เปิด'}</a>`; }).join(' ')}</p>` : ''}
    </div>`,
    footer: acts.join(''),
  });
  m.el.querySelectorAll('.qc-links a').forEach((a) => a.addEventListener('click', () => m.close()));
  m.el.querySelectorAll('[data-sg]').forEach(async (img) => { const f = store.data.files.find((x) => x.id === img.dataset.sg); const u = f ? await store.photoSrc(f, { max: 600 }).catch(() => '') : ''; if (u && img.isConnected) img.src = u; else img.closest('figure')?.remove(); });
  const views = [];
  m.el.querySelectorAll('.qc-ph').forEach(async (b) => {
    const f = store.data.files.find((x) => x.id === b.dataset.ph);
    if (!f) { b.remove(); return; }
    const item = { f, date: r.date, src: 'other', caption: `${noTxt(r)} ${r.title}`, href: `#/p/${encodeURIComponent(p.id)}/qc` };
    views.push(item);
    b.addEventListener('click', () => openViewer(views, views.indexOf(item), b));
    const url = await store.photoSrc(f, { max: 320 }).catch(() => '');
    if (b.isConnected) b.innerHTML = url ? `<img src="${esc(url)}" alt="">` : icon('image');
  });
  const act = async (btn, item, msg) => {
    setBusy(btn, true, 'กำลังบันทึก…');
    try { const rec = await store.qcSave(p.id, { id: r.id, updatedAt: r.updatedAt, ...item }); m.close(); toast(msg); refresh(); return rec; } catch (e) { toast(e.message, 'bad', 6000); setBusy(btn, false); return null; }
  };
  m.el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.a;
    if (a === 'print') { printQc(p, r); return; }
    if (a === 'share') { shareLink({ title: `แบบตรวจงาน ${noTxt(r)}`, text: `${p.code || p.name} · แบบตรวจงาน ${noTxt(r)} ${r.title}${r.location ? ` (${r.location})` : ''} — ${r.status === 'done' ? R.QC_RESULT[r.result] : 'กำลังตรวจ'}${qcFailLines(r)}`, hash: `#/p/${encodeURIComponent(p.id)}/qc/${encodeURIComponent(r.id)}` }); return; }
    if (a === 'ack') { m.close(); openAck(p, r, refresh); return; }
    if (a === 'reinspect') { m.close(); openRequest(p, null, refresh, { from: r }); return; }
    if (a === 'savetpl') {
      const name = await promptBox({ title: 'บันทึกเป็นแม่แบบของโครงการ', label: 'ชื่อแม่แบบ', value: r.title, ok: 'บันทึกแม่แบบ' });
      if (!name) return;
      try { const cur = store.project(p.id)?.qcTpl || []; await store.qcTplSave(p.id, [...cur, { name, items: (r.items || []).map((x) => x.t) }]); toast(`บันทึกแม่แบบ "${name}" แล้ว`); } catch (e) { toast(e.message, 'bad', 6000); }
      return;
    }
    if (a === 'again') { m.close(); openNew(p, refresh, { base: r.id }); return; }
    if (a === 'reopen') { const rec = await act(b, { act: 'reopen' }, `เปิด ${noTxt(r)} เพื่อแก้ผลการตรวจแล้ว`); if (rec) openRun(p, rec, refresh); return; }
    if (a === 'topunch') { m.close(); offerPunch(p, r, refresh); return; }
    if (a === 'del') {
      m.close();
      const row = document.querySelector(`.qc-row[data-id="${CSS.escape(r.id)}"]`)?.closest('li');
      undoable({ message: `ลบ ${noTxt(r)} แล้ว`, hide: () => { if (row) row.hidden = true; }, restore: () => { if (row) row.hidden = false; }, commit: async () => { await store.qcDelete(p.id, r.id); if (row?.isConnected) refresh(); } });
    }
  }));
}

/** ลายมือชื่อในแบบตรวจงาน → [[fileId, คำบรรยาย]] */
function signList(r) {
  const out = [];
  if (r.signs?.insp) out.push([r.signs.insp, `ผู้ตรวจ — ${r.inspector || ''}`]);
  if (r.signs?.rep) out.push([r.signs.rep, `ผู้แทนผู้รับจ้าง — ${r.signs.repName || r.contractorRep || ''}`]);
  if (r.ack?.sign) out.push([r.ack.sign, `รับทราบ — ${r.ack.by || ''}`]);
  return out;
}

/** 1.0.40 ผู้รับจ้างรับทราบผลการตรวจ: หมายเหตุ + ลงลายมือชื่อ (ไม่บังคับ) */
function openAck(p, r, refresh) {
  let sign = '';
  const m = openModal({
    title: `รับทราบผลการตรวจ ${noTxt(r)}`,
    body: `<form class="form-grid" novalidate>
      <p class="span-2">${esc(r.title)} — <b>${esc(R.QC_RESULT[r.result] || '')}</b></p>
      <label class="field span-2"><span>หมายเหตุถึงผู้ตรวจ (ไม่บังคับ)</span><input name="msg" maxlength="300" placeholder="${r.result === 'fail' ? 'เช่น จะแก้ไขให้เสร็จภายในวันศุกร์' : 'เช่น รับทราบครับ'}"></label>
      <div class="field span-2"><span>ลายมือชื่อ (ไม่บังคับ)</span><div class="qc-signs-run"><button type="button" class="btn btn-sm" data-sign>${icon('edit')}ลงลายมือชื่อ</button><span class="qc-sign" data-signs></span></div></div>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('check')}รับทราบผลการตรวจ</button>`,
  });
  attachQuickReplies(m.el.querySelector('[name="msg"]'), ['ack']); // 1.0.41 ข้อความด่วน
  m.el.querySelector('[data-sign]').addEventListener('click', async (e) => {
    const { openSignPad } = await import('../signpad.js');
    const blob = await openSignPad({ title: 'ลงลายมือชื่อรับทราบ', name: store.me.name || '', role: noTxt(r) });
    if (!blob) return;
    try { const f = await store.uploadSign(p.id, blob, store.me.name || ''); sign = f.id; m.el.querySelector('[data-signs]').innerHTML = `<figure><img src="${esc(URL.createObjectURL(blob))}" alt="ลายมือชื่อของคุณ"><figcaption>${esc(store.me.name || '')}</figcaption></figure>`; e.target.closest('button').textContent = 'เซ็นใหม่'; } catch (err) { toast(err.message || 'บันทึกลายมือชื่อไม่สำเร็จ', 'bad', 6000); }
  });
  m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
    setBusy(e.currentTarget, true, 'กำลังบันทึก…');
    try { await store.qcSave(p.id, { id: r.id, updatedAt: r.updatedAt, act: 'ack', msg: m.el.querySelector('[name="msg"]').value, sign }); rememberReply('ack', m.el.querySelector('[name="msg"]').value); m.close(); toast(`รับทราบผลการตรวจ ${noTxt(r)} แล้ว — ผู้ตรวจได้รับอีเมล`); refresh(); advance(); } catch (err) { toast(err.message, 'bad', 6000); setBusy(e.currentTarget, false); }
  });
}

/** พิมพ์แบบตรวจงาน (บันทึกเป็น PDF ได้) */
async function printQc(p, r) {
  const sg = {};
  for (const [id] of signList(r)) { const f = store.data.files.find((x) => x.id === id); if (f) sg[id] = await store.photoSrc(f, { max: 600 }).catch(() => ''); }
  const img = (id) => (id && sg[id] ? `<img src="${sg[id]}" alt="" style="max-height:48px;max-width:180px;display:block;margin:0 auto">` : '');
  const c = R.qcCount(r.items);
  const rows = (r.items || []).map((it, i) => `<tr><td class="c">${i + 1}</td><td>${esc(it.t)}</td><td class="c">${it.r === 'ok' ? '✓' : ''}</td><td class="c">${it.r === 'fail' ? '✗' : ''}</td><td class="c">${it.r === 'na' ? '–' : ''}</td><td>${esc(it.note || '')}</td></tr>`).join('');
  printHtml(`<style>.qp{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:14px;color:#000}.qp h1{font-size:18px;margin:0 0 4px}.qp p{margin:0 0 6px}.qp table{width:100%;border-collapse:collapse;margin-top:6px}.qp th,.qp td{border:1px solid #444;padding:4px 6px;vertical-align:top}.qp th{background:#eee}.qp .c{text-align:center;width:42px}.qp .res{font-size:16px;font-weight:700;margin-top:10px}.qp .sig{margin-top:30px;display:flex;justify-content:space-between}.qp .sig div{width:45%;text-align:center}</style>
    <div class="qp"><h1>แบบตรวจงาน ${esc(noTxt(r))}: ${esc(r.title)}</h1>
    <p>โครงการ ${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}${p.contractor ? ` · ผู้รับจ้าง ${esc(p.contractor)}` : ''}</p>
    <p>ตำแหน่ง/พื้นที่: ${esc(r.location || '-')} · วันที่ตรวจ ${esc(fmt.dateLong(r.date))}</p>
    <table><thead><tr><th>ข้อ</th><th>รายการตรวจ</th><th>ผ่าน</th><th>ไม่ผ่าน</th><th>ไม่เกี่ยวข้อง</th><th>หมายเหตุ</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="res">ผลการตรวจ: ${r.status === 'done' ? esc(R.QC_RESULT[r.result] || '') : 'ยังไม่สรุปผล'} (ผ่าน ${c.ok} · ไม่ผ่าน ${c.fail} · ไม่เกี่ยวข้อง ${c.na})</p>
    ${r.note ? `<p>ข้อสังเกต: ${esc(r.note)}</p>` : ''}
    <div class="sig"><div>${img(r.signs?.insp)}ลงชื่อ ......................................<br>(${esc(r.inspector || '')})<br>ผู้ตรวจ</div><div>${img(r.signs?.rep || r.ack?.sign)}ลงชื่อ ......................................<br>(${esc(r.signs?.repName || r.contractorRep || r.ack?.by || '')})<br>ผู้แทนผู้รับจ้าง${r.ack ? ` — รับทราบในระบบ ${esc(fmt.date(String(r.ack.at).slice(0, 10)))}` : ''}</div></div></div>`, `แบบตรวจงาน ${noTxt(r)} ${p.code || ''}`);
}
