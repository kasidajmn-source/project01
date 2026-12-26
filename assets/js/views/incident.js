// 1.0.46 แจ้งเหตุด่วน — เกิดเหตุแล้วแจ้งทันทีจากมือถือ (ไม่ต้องรอเขียนรายงานตอนเย็น)
// บันทึกลงรายงานประจำวันวันนี้ (สร้างให้ถ้ายังไม่มี) · บาดเจ็บ/ทรัพย์สินเสียหาย → อีเมลเจ้าของโครงการและผู้ควบคุมงานทุกครั้งที่แจ้ง
// ไม่มีสัญญาณ → เก็บไว้ในเครื่อง ส่งเองเมื่อมีสัญญาณ (กล่องรอส่งของรายงานประจำวัน)
import { store } from '../store.js';
import { esc, icon, openModal, toast, setBusy, fieldError, shareText, fmt } from '../ui.js';
import { queueDaily } from '../outbox.js';
import { isDeviceOffline, isOfflineError } from '../net.js';

const R = globalThis.PTRules;

export function canReportIncident(p) {
  return !!p && !store.legacy && p.status !== 'done' && p.status !== 'cancelled' && (store.canWriteDaily(p, '') || store.canWriteDaily(p, 'contractor'));
}
const kindFor = (p) => (store.canWriteDaily(p, '') ? '' : 'contractor');
const nowHM = () => { const d = new Date(Date.now() + 7 * 3600e3); return d.toISOString().slice(11, 16); };

/** ข้อความหนึ่งบรรทัดที่ต่อท้ายช่องความปลอดภัยของรายงาน */
export function incidentLine({ time, type, what, who, act }) {
  return `[${time || nowHM()} น.] ${R.INCIDENT[type] || ''} — ${String(what || '').trim()}${who ? ` · ผู้บาดเจ็บ/ความเสียหาย: ${String(who).trim()}` : ''}${act ? ` · ดำเนินการ: ${String(act).trim()}` : ''}`;
}

/** สร้าง input ของรายงานวันนี้ที่มีเหตุนี้เพิ่ม (รายงานเดิมไม่หาย) */
export function withIncident(p, ex, kind, today, inc, nPhotos) {
  const base = ex ? { ...ex } : { projectId: p.id, date: today, kind, work: '', rows: [], manpower: [], equipment: [], weather: {}, stoppage: {}, files: [], captions: {} };
  const line = incidentLine(inc);
  const files = [...(base.files || [])];
  const captions = { ...(base.captions || {}) };
  for (let i = 0; i < nPhotos; i++) { const t = `new:${i}`; files.push(t); captions[t] = `เหตุ ${inc.time || ''} น. ${R.INCIDENT[inc.type] || ''}${nPhotos > 1 ? ` (${i + 1})` : ''}`.trim(); }
  // รายงานเก่าที่มีแต่ข้อความงาน (ไม่มีแถวงาน) — ไม่ส่งแถวว่าง ไม่งั้นข้อความงานถูกสร้างใหม่จากแถว (หาย)
  if (!(Array.isArray(base.rows) && base.rows.length)) delete base.rows;
  return {
    ...base, projectId: p.id, date: today, kind,
    incident: R.worseIncident(base.incident || '', inc.type),
    safety: [String(base.safety || '').trim(), line].filter(Boolean).join('\n').slice(0, 2000),
    location: base.location || String(inc.where || '').trim(),
    files, captions,
  };
}

/** จุดทำงานที่บันทึกในรายงานประจำวันล่าสุดของโครงการ (ไม่ซ้ำ ใหม่ก่อน) — เลือกได้ในช่องจุดเกิดเหตุ */
function recentPlaces(p) {
  const out = [];
  for (const d of [...store.data.daily].filter((x) => x.projectId === p.id).sort((a, b) => String(b.date).localeCompare(String(a.date)))) {
    const v = String(d.location || '').trim();
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= 12) break;
  }
  return out;
}

export function openIncident(p, { onDone } = {}) {
  if (!canReportIncident(p)) { toast('คุณไม่มีสิทธิ์บันทึกรายงานประจำวันของโครงการนี้', 'bad'); return; }
  if (store.mode === 'gas' && store.serverOutdated?.('1.0.46')) { toast('แจ้งเหตุด่วนได้หลังผู้ดูแลระบบอัปเดต Code.gs เป็น 1.0.46 — ระหว่างนี้บันทึกในรายงานประจำวัน', 'bad', 7000); return; }
  const kind = kindFor(p);
  const today = store.thaiNow().date;
  const ex = store.dailyAt(p.id, today, kind);
  const done = { saved: undefined }; // 1.0.46 แจ้งแล้ว → หน้าต่างแสดงขั้นต่อไป (ส่งเข้า LINE · สร้างมาตรการป้องกัน) · ปิดแล้วไปที่รายงานวันนี้
  const m = openModal({
    title: 'แจ้งเหตุด้านความปลอดภัย',
    onClose: () => { if (done.url) { location.hash = done.url; return; } if (done.saved !== undefined) onDone?.(done.saved); },
    body: `<form class="form-grid inc-form" novalidate>
      <fieldset class="field span-2 inc-types"><legend>เกิดอะไรขึ้น <em>*</em></legend>
        ${Object.entries(R.INCIDENT).map(([k, l]) => `<label class="inc-type inc-${k}"><input type="radio" name="type" value="${k}"><span>${esc(l)}</span></label>`).join('')}
      </fieldset>
      <label class="field"><span>เวลาที่เกิดเหตุ</span><input type="time" name="time" value="${nowHM()}"></label>
      <label class="field"><span>จุดที่เกิดเหตุ</span><input name="where" maxlength="200" value="${esc(ex?.location || '')}" placeholder="เช่น ชั้น 2 แนว C" list="dl-inc-where" autocomplete="off"></label>
      <datalist id="dl-inc-where">${recentPlaces(p).map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>
      <label class="field span-2"><span>รายละเอียด <em>*</em></span><textarea name="what" rows="3" maxlength="800" placeholder="เช่น คนงานลื่นตกจากบันไดนั่งร้านสูง 1.5 ม."></textarea></label>
      <label class="field span-2"><span>ผู้บาดเจ็บ/ความเสียหาย</span><input name="who" maxlength="200" placeholder="เช่น นาย ก. ช่างเหล็ก ข้อเท้าแพลง · กระจกแตก 2 บาน"></label>
      <label class="field span-2"><span>ดำเนินการเบื้องต้น</span><input name="act" maxlength="300" placeholder="เช่น ปฐมพยาบาลแล้ว ส่งโรงพยาบาลแม่เมาะ · กั้นพื้นที่"></label>
      <label class="field span-2"><span>รูป (ถ่ายจากมือถือได้ เลือกได้หลายรูป)</span><input type="file" name="photos" accept="image/*" capture="environment" multiple></label>
      <p class="hint span-2">${icon('mail')}บาดเจ็บ/ทรัพย์สินเสียหาย: ส่งอีเมลถึงผู้รับแจ้งเหตุของโครงการทันที (ค่าเริ่มต้น เจ้าของโครงการและผู้ควบคุมงาน) · บันทึกลง${kind === 'contractor' ? ' Daily Report' : 'รายงานประจำวัน'}วันนี้${ex ? ' (ต่อท้ายรายงานเดิม)' : ' (สร้างรายงานวันนี้ให้)'}</p>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-alarm" data-ok>${icon('alert')}แจ้งเหตุ</button>`,
  });
  const f = m.el.querySelector('form').elements;
  m.el.querySelector('[data-ok]').addEventListener('click', async (e) => {
    const type = m.el.querySelector('[name="type"]:checked')?.value || '';
    if (!type) { fieldError(m.el.querySelector('.inc-types input'), 'เลือกว่าเกิดอะไรขึ้น'); return; }
    if (!f.what.value.trim()) { fieldError(f.what, 'เล่าสั้นๆ ว่าเกิดอะไรขึ้น'); return; }
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังแจ้ง…');
    const photos = [...(f.photos.files || [])].filter((x) => /^image\//.test(x.type || '')).slice(0, 10);
    const inc = { type, time: f.time.value, where: f.where.value, what: f.what.value, who: f.who.value, act: f.act.value };
    const cur = store.dailyAt(p.id, today, kind); // อาจเพิ่งมีคนบันทึก
    const input = withIncident(p, cur, kind, today, inc, photos.length);
    const alertTxt = !R.INCIDENT_ALERT[type] ? '' : store.cloud ? ' — ส่งอีเมลถึงผู้รับแจ้งเหตุแล้ว' : ' (โหมดทดลองไม่ส่งอีเมลจริง)';
    const keep = async (why) => { await queueDaily(input, photos, { alert: R.INCIDENT_ALERT[type] ? type : '' }); toast(`${why} — เก็บการแจ้งเหตุไว้ในเครื่องแล้ว ระบบจะส่งให้เองเมื่อมีสัญญาณ`, 'info', 8000); done.saved = null; showDone(m, p, inc, done, { queued: true, why }); };
    if (store.cloud && isDeviceOffline()) { await keep('ไม่มีสัญญาณ'); return; }
    try {
      const saved = await store.saveDaily(input, photos, { alert: R.INCIDENT_ALERT[type] ? type : '', onProgress: (t) => { btn.textContent = t; } });
      done.saved = saved;
      toast(`แจ้งเหตุแล้ว${alertTxt} · บันทึกลงรายงานวันนี้`, 'ok', 7000);
      showDone(m, p, inc, done, { saved, alertTxt });
    } catch (ex2) {
      if (store.cloud && isOfflineError(ex2)) { await keep('สัญญาณหลุด'); return; }
      toast(ex2.message || 'แจ้งเหตุไม่สำเร็จ', 'bad', 7000); setBusy(btn, false);
    }
  });
}

/** ข้อความแจ้งเหตุสำหรับส่งต่อในกลุ่ม LINE/แชต (ข้อความล้วน ไม่มีลิงก์ส่วนตัว) */
export function incidentShareText(p, inc, date, by = '') {
  return [
    `[แจ้งเหตุ] ${R.INCIDENT[inc.type] || ''}`,
    `โครงการ ${p.code ? `${p.code} ` : ''}${p.name || ''}`,
    `วันที่ ${fmt.dateLong(date)} เวลา ${inc.time || ''} น.`,
    inc.where ? `จุดเกิดเหตุ: ${String(inc.where).trim()}` : '',
    `รายละเอียด: ${String(inc.what || '').trim()}`,
    inc.who ? `ผู้บาดเจ็บ/ความเสียหาย: ${String(inc.who).trim()}` : '',
    inc.act ? `ดำเนินการเบื้องต้น: ${String(inc.act).trim()}` : '',
    by ? `ผู้แจ้ง: ${by}` : '',
  ].filter(Boolean).join('\n');
}

/** 1.0.46 เตรียมรายการมาตรการป้องกัน (รายการแก้ไขงานหมวดความปลอดภัย) — บรรทัดแรกของรายละเอียดเชื่อมกับเหตุในทะเบียน */
export function setCorrectivePrefill(inc, date) {
  try {
    sessionStorage.setItem('pt.punch.prefill', JSON.stringify({
      title: `มาตรการป้องกัน: ${String(inc.what || '').trim()}`.slice(0, 200),
      location: String(inc.where || '').trim().slice(0, 200),
      cat: 'ความปลอดภัย', priority: R.INCIDENT_ALERT[inc.type] ? 'high' : 'normal',
      note: `จากเหตุ ${R.INCIDENT[inc.type] || ''} วันที่ ${fmt.date(date)} เวลา ${inc.time || ''} น.\n${String(inc.what || '').trim()}${inc.act ? `\nดำเนินการเบื้องต้น: ${String(inc.act).trim()}` : ''}`.slice(0, 2000),
    }));
  } catch { /* ไม่มีที่เก็บ */ }
}

function showDone(m, p, inc, done, { saved = null, queued = false, why = '', alertTxt = '' } = {}) {
  const date = saved?.date || store.thaiNow().date;
  const canPunch = !queued && store.canPunchInspect?.(p.id);
  m.el.querySelector('.modal-body').innerHTML = `<div class="inc-done" role="status">
    <span class="inc-done-ic ${queued ? 'is-queued' : ''}">${icon(queued ? 'cloud' : 'check')}</span>
    <h3>${queued ? 'เก็บการแจ้งเหตุไว้ในเครื่องแล้ว' : 'แจ้งเหตุแล้ว'}</h3>
    <p>${queued ? `${esc(why)} — ระบบจะส่งให้เองเมื่อมีสัญญาณ${R.INCIDENT_ALERT[inc.type] ? ' แล้วอีเมลถึงผู้รับแจ้งเหตุ' : ''}` : `บันทึกลงรายงานประจำวันวันนี้แล้ว${esc(alertTxt)}`}</p>
    <div class="inc-next">
      <button type="button" class="btn" data-act="inc-share">${icon('share')}ส่งข้อความเข้ากลุ่ม LINE</button>
      ${canPunch ? `<button type="button" class="btn" data-act="inc-punch" title="สร้างรายการแก้ไขงานหมวดความปลอดภัย ให้ผู้รับจ้างดำเนินการและแจ้งเมื่อแก้แล้ว">${icon('flag')}สร้างรายการมาตรการป้องกัน</button>` : ''}
    </div>
  </div>`;
  const foot = m.el.querySelector('.modal-foot');
  if (foot) foot.innerHTML = '<button type="button" class="btn btn-primary" data-act="inc-close">เสร็จ</button>';
  m.el.querySelector('[data-act="inc-close"]')?.addEventListener('click', () => m.close());
  m.el.querySelector('[data-act="inc-share"]').addEventListener('click', () => shareText({ title: 'แจ้งเหตุ', text: incidentShareText(p, inc, date, store.me?.name || '') }));
  m.el.querySelector('[data-act="inc-punch"]')?.addEventListener('click', () => {
    setCorrectivePrefill(inc, date);
    done.url = `#/p/${encodeURIComponent(p.id)}/punch/new`; // ไปหน้ารายการแก้ไขงานแทนรายงานวันนี้ (ตั้งตอนปิด — ไม่แข่งกับการถอยประวัติของหน้าต่าง)
    m.close();
  });
  setTimeout(() => m.el.querySelector('[data-act="inc-close"]')?.focus(), 30);
}

/** โครงการที่แจ้งเหตุได้ (กำลังดำเนินการ) */
export function incidentProjects() {
  const today = store.thaiNow().date;
  return store.visibleProjects().filter((p) => canReportIncident(p) && (!R.projectActive || R.projectActive(p, today)));
}
/** จากหน้าแรก: โครงการเดียว → เปิดเลย · หลายโครงการ → ให้เลือก */
export function reportFromHome() {
  const ps = incidentProjects();
  if (!ps.length) { toast('ยังไม่มีโครงการที่คุณบันทึกรายงานประจำวันได้', 'bad'); return; }
  // บันทึกแล้ว → รายงานวันนี้ · เก็บไว้ในเครื่อง (ยังไม่มีรายงาน) → รายการรายงาน (เห็นกล่องรอส่ง ไม่เปิดฟอร์มเปล่าให้สับสน)
  const go = (p) => openIncident(p, { onDone: (saved) => { const c = (saved ? saved.kind : kindFor(p)) === 'contractor' ? '/c' : ''; location.hash = `#/p/${encodeURIComponent(p.id)}/daily${c}${saved ? `/${saved.date}` : ''}`; } });
  if (ps.length === 1) { go(ps[0]); return; }
  const m = openModal({
    title: 'แจ้งเหตุ — เลือกโครงการ', size: 'sm',
    body: `<ul class="inc-pick">${ps.map((p) => `<li><button type="button" class="btn inc-pick-b" data-pid="${esc(p.id)}"><b>${esc(p.code || '')}</b> ${esc(p.name)}</button></li>`).join('')}</ul>`,
    footer: '<button class="btn" data-close>ยกเลิก</button>',
  });
  m.el.querySelectorAll('[data-pid]').forEach((b) => b.addEventListener('click', () => { const p = store.project(b.dataset.pid); m.close(); if (p) setTimeout(() => go(p), 250); }));
}

/** 1.0.46 พิมพ์รายงานเหตุการณ์ด้านความปลอดภัย (จากรายงานประจำวันวันนั้น) — แนบรายงานจป./ประกัน/สอบสวนเหตุ */
export function openIncidentPrint(p, d) {
  const key = `pt.incinv.${p.id}.${d.date}`;
  let v = {};
  try { v = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { v = {}; }
  const m = openModal({
    title: 'พิมพ์รายงานเหตุการณ์ด้านความปลอดภัย', size: 'sm',
    body: `<form class="form-grid inc-inv" novalidate>
      <label class="field span-2"><span>สาเหตุ (จากการสอบสวน)</span><textarea name="cause" rows="3" maxlength="1000" placeholder="เว้นว่างไว้ = เขียนด้วยมือในฉบับพิมพ์">${esc(v.cause || '')}</textarea></label>
      <label class="field span-2"><span>มาตรการป้องกันไม่ให้เกิดซ้ำ</span><textarea name="prevent" rows="3" maxlength="1000" placeholder="เช่น ติดตั้งราวกันตกช่องเปิดทุกชั้น · อบรมการใช้นั่งร้าน">${esc(v.prevent || '')}</textarea></label>
      <p class="hint span-2">${icon('info')}ใช้ในฉบับพิมพ์นี้ (จำไว้ในเครื่องนี้) — ไม่ได้บันทึกลงรายงานประจำวัน</p>
    </form>`,
    footer: `<button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('print')}พิมพ์</button>`,
  });
  // 1.0.46 มาตรการป้องกันที่สร้างจากเหตุของวันนี้ (รายการแก้ไขงาน) → ใส่ให้ถ้ายังว่าง
  if (!v.prevent && store.punchSupported?.()) {
    store.punchLoad(p.id).then((pl) => {
      const key = `วันที่ ${fmt.date(d.date)} เวลา`;
      const xs = (pl || []).filter((r) => { const l = String(r.note || '').split('\n')[0]; return l.startsWith('จากเหตุ ') && l.includes(key); });
      const ta = m.el.querySelector('[name="prevent"]');
      if (xs.length && ta && !ta.value.trim()) ta.value = xs.map((r) => `- ${String(r.title || '').replace(/^มาตรการป้องกัน:\s*/, '')} (รายการแก้ไขงาน #${r.no || ''} · ${R.PUNCH_STATUS[r.status] || ''})`).join('\n');
    }).catch(() => {});
  }
  m.el.querySelector('[data-ok]').addEventListener('click', () => {
    const f = m.el.querySelector('form').elements;
    const x = { cause: f.cause.value.trim(), prevent: f.prevent.value.trim() };
    try { if (x.cause || x.prevent) localStorage.setItem(key, JSON.stringify(x)); else localStorage.removeItem(key); } catch { /* ไม่มีที่เก็บ */ }
    m.close();
    printIncident(p, d, x);
  });
}

export async function printIncident(p, d, { cause = '', prevent = '' } = {}) {
  const { printHtml } = await import('../printhtml.js');
  const { fmt } = await import('../ui.js');
  const lines = String(d.safety || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const rx = /^\[(\d\d:\d\d) น\.\]\s*(.+?)\s+—\s+(.*)$/;
  const ent = lines.map((x) => rx.exec(x)).filter(Boolean).map((m) => ({ t: m[1], k: m[2], txt: m[3] }));
  const notes = lines.filter((x) => !rx.test(x));
  const files = (d.files || []).map((id) => store.data.files.find((f) => f.id === id)).filter((f) => f && /^image\//.test(f.mime || ''));
  const incPhotos = files.filter((f) => /^เหตุ /.test(d.captions?.[f.id] || ''));
  const pics = [];
  for (const f of (incPhotos.length ? incPhotos : []).slice(0, 6)) { const src = await store.photoSrc(f, { max: 900 }).catch(() => ''); if (src) pics.push({ src, cap: d.captions?.[f.id] || '' }); }
  const kv = (k, v) => `<tr><th>${esc(k)}</th><td>${v}</td></tr>`;
  const html = `<style>.ir{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:15px;color:#000}.ir h1{font-size:20px;margin:0 0 2px;text-align:center}.ir .sub{text-align:center;margin:0 0 12px}.ir table{width:100%;border-collapse:collapse;margin:0 0 12px}.ir th,.ir td{border:1px solid #666;padding:5px 8px;vertical-align:top;text-align:left}.ir th{width:30%;background:#f2f2f2;font-weight:600}.ir .ent th{width:auto}.ir .pics{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 12px}.ir .pics figure{margin:0;border:1px solid #999;padding:4px;break-inside:avoid}.ir .pics img{width:100%;display:block}.ir .pics figcaption{font-size:12px;margin-top:2px}.ir .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:28px;text-align:center}.ir .sig div{padding-top:36px;border-top:0}.ir .ln{border-bottom:1px dotted #000;height:28px;margin-bottom:4px}</style>
  <div class="ir">
    <h1>รายงานเหตุการณ์ด้านความปลอดภัย</h1>
    <p class="sub">${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}</p>
    <table>
      ${kv('วันที่', esc(fmt.dateLong(d.date)))}
      ${kv('ผู้รับจ้าง', esc(p.contractor || '–'))}
      ${kv('เหตุที่ร้ายแรงที่สุดของวัน', `<b>${esc(R.INCIDENT[d.incident] || 'ไม่ได้ระบุ')}</b>`)}
      ${kv('จุดที่ทำงาน/เกิดเหตุ', esc(d.location || '–'))}
      ${kv('บันทึกโดย', `${esc(d.createdBy || d.createdByEmail || '')}${R.dailyKind(d) === 'contractor' ? ' (Daily Report ผู้รับจ้าง)' : ' (รายงานผู้ควบคุมงาน)'}`)}
    </table>
    ${ent.length ? `<table class="ent"><thead><tr><th style="width:12%">เวลา</th><th style="width:26%">ชนิดเหตุ</th><th>รายละเอียด · ผู้บาดเจ็บ/ความเสียหาย · การดำเนินการ</th></tr></thead><tbody>${ent.map((e) => `<tr><td>${esc(e.t)} น.</td><td>${esc(e.k)}</td><td>${esc(e.txt)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${notes.length ? `<table>${kv('บันทึกด้านความปลอดภัยอื่น', notes.map(esc).join('<br>'))}</table>` : ''}
    ${pics.length ? `<div class="pics">${pics.map((x) => `<figure><img src="${x.src}" alt=""><figcaption>${esc(x.cap)}</figcaption></figure>`).join('')}</div>` : ''}
    <table>${kv('สาเหตุ (จากการสอบสวน)', cause ? `<div style="white-space:pre-wrap">${esc(cause)}</div>` : '<div class="ln"></div><div class="ln"></div>')}${kv('มาตรการป้องกันไม่ให้เกิดซ้ำ', prevent ? `<div style="white-space:pre-wrap">${esc(prevent)}</div>` : '<div class="ln"></div><div class="ln"></div>')}</table>
    <div class="sig"><div>ลงชื่อ ...............................<br>ผู้รายงาน</div><div>ลงชื่อ ...............................<br>ผู้ควบคุมงาน</div><div>ลงชื่อ ...............................<br>เจ้าหน้าที่ความปลอดภัย (จป.)</div></div>
  </div>`;
  printHtml(html, `รายงานเหตุการณ์ด้านความปลอดภัย ${p.code || ''} ${d.date}`);
}
