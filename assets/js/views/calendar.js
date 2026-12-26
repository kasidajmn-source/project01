// 1.0.36 ปฏิทินงาน — รวมวันสำคัญของทุกโครงการที่เห็นได้ในที่เดียว
// ประชุม · ครบกำหนดพิจารณาเรื่องขออนุมัติ · เอกสารที่ต้องส่งตามสัญญา · งานที่มอบหมายจากการประชุม · งวดงาน · เริ่ม/สิ้นสุดสัญญา
import { store } from '../store.js';
import { esc, icon, emptyState, download, toast, fmt } from '../ui.js';
import { pageHead } from './common.js';
import { dayToIso, hasPlan } from '../calc.js';

const R = globalThis.PTRules;
const st = { month: '', pid: '', mine: false, kinds: null, view: '' };
const K_PREF = 'pt.cal.v1';

export const KINDS = {
  meeting: { label: 'ประชุม', ic: 'calendar' },
  sla: { label: 'ครบกำหนดพิจารณา', ic: 'shield' },
  req: { label: 'เอกสารตามสัญญา', ic: 'clipboard' },
  action: { label: 'งานจากการประชุม', ic: 'check' },
  punch: { label: 'รายการแก้ไขงาน', ic: 'pin' }, // 1.0.38
  qc: { label: 'ตรวจงาน', ic: 'check' }, // 1.0.39
  install: { label: 'งวดงาน', ic: 'award' },
  start: { label: 'เริ่มสัญญา', ic: 'play' },
  end: { label: 'สิ้นสุดสัญญา', ic: 'flag' },
  away: { label: 'ไม่อยู่', ic: 'clock' }, // 1.0.44 สถานะไม่อยู่ของทีมงาน
  safety: { label: 'เหตุความปลอดภัย', ic: 'alert' }, // 1.0.46 จากรายงานประจำวัน
  plan: { label: 'งานเริ่มตามแผน', ic: 'play' }, // 1.0.46 วันเริ่มของรายการ BOQ ตามตารางแผนงาน
};
const WD = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const enc = encodeURIComponent;
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5));
const thaiDay = (isoTime) => { const t = Date.parse(isoTime); return Number.isFinite(t) ? new Date(t + 7 * 3600e3).toISOString().slice(0, 10) : ''; };
const monthName = (m) => new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
const dayLong = (d) => new Intl.DateTimeFormat('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

function loadPref() {
  try { const v = JSON.parse(localStorage.getItem(K_PREF) || '{}'); if (typeof v.mine === 'boolean') st.mine = v.mine; if (Array.isArray(v.kinds)) st.kinds = v.kinds.filter((k) => KINDS[k]); if (v.view === 'month' || v.view === 'list') st.view = v.view; } catch { /* ค่าเริ่มต้น */ }
}
function savePref() { try { localStorage.setItem(K_PREF, JSON.stringify({ mine: st.mine, kinds: st.kinds, view: st.view })); } catch { /* ไม่จำ */ } }

/** วันสำคัญในช่วง from–to (ISO) ที่ผู้ใช้เห็นได้ — ใช้ร่วมกับไฟล์ปฏิทิน */
export function collectEvents(from, to, { pid = '', mine = false } = {}) {
  const me = store.me;
  const email = R.norm(me.email || '');
  const today = store.thaiNow().date;
  const nowIso = new Date().toISOString();
  const inR = (d) => !!d && d >= from && d <= to;
  const out = [];
  const ps = store.visibleProjects().filter((p) => !pid || p.id === pid);
  const done = (p) => ['done', 'cancelled', 'closed'].includes(p.status);
  for (const p of ps) {
    const code = p.code || p.name;
    const base = `#/p/${enc(p.id)}`;
    const role = store.roleOf(p);
    const involved = !!role || R.isOwner?.(p, me);
    if (inR(p.startDate)) out.push({ d: p.startDate, kind: 'start', title: `เริ่มสัญญา ${code}`, sub: p.name, href: base, pid: p.id, mine: involved });
    if (inR(p.endDate)) out.push({ d: p.endDate, kind: 'end', title: `สิ้นสุดสัญญา ${code}`, sub: p.name, href: base, pid: p.id, tone: p.endDate < today && !done(p) ? 'bad' : p.endDate <= addDays(today, 30) && !done(p) ? 'warn' : '', mine: involved });
    (p.installments || []).forEach((x, i) => {
      if (inR(x.due)) out.push({ d: x.due, kind: 'install', title: `งวดที่ ${i + 1} · ${code}`, sub: [x.desc, x.workPct !== '' ? `ผลงาน ${x.workPct}%` : ''].filter(Boolean).join(' · '), href: `${base}/k`, pid: p.id, mine: involved });
    });
    // 1.0.46 งานที่เริ่มตามแผน (ตารางแผนงานรายการ BOQ) — ไม่แสดงรายการที่ทำครบแล้ว
    if (!done(p) && p.startDate) {
      const items = store.boqOf(p.id);
      if (items.some(hasPlan)) {
        const cum = ['manual', 'time'].includes(p.progressMethod) ? null : (store.analysis(p.id)?.cum || {});
        for (const it of items) {
          if (!hasPlan(it)) continue;
          const sd = dayToIso(p, +it.ps);
          if (!inR(sd)) continue;
          if (cum && +it.qty > 0 && (+cum[it.id] || 0) >= +it.qty * 0.999) continue;
          const ed = dayToIso(p, Math.max(+it.pe, +it.ps));
          out.push({ d: sd, kind: 'plan', title: `${it.no ? `${it.no} ` : ''}${it.desc || ''}`.slice(0, 120), sub: [code, it.group, `ถึง ${fmt.date(ed)}`].filter(Boolean).join(' · '), href: `${base}/overview?focus=ahead`, pid: p.id, mine: involved });
        }
      }
    }
    // 1.0.46 เหตุด้านความปลอดภัย (ทุกครั้งที่บันทึกในรายงานประจำวัน)
    if (R.incidentLog && store.canSeeDaily(p)) {
      for (const e of R.incidentLog(store.data.daily.filter((d) => d.projectId === p.id), from, to).list) {
        out.push({ d: e.date, time: e.time, kind: 'safety', title: R.INCIDENT[e.type], sub: [code, e.text].filter(Boolean).join(' · ').slice(0, 160), href: `${base}/daily${e.kind === 'contractor' ? '/c' : ''}/${e.date}`, pid: p.id, mine: involved });
      }
    }
    const subs = store.subsOf(p.id);
    for (const req of store.reqsOf(p.id)) {
      const s = R.reqStatus(req, p, subs, today);
      if (!inR(s.due) || s.state === 'approved' || s.state === 'offline') continue;
      out.push({ d: s.due, kind: 'req', title: req.title, sub: `${code} · ${s.state === 'none' ? 'ยังไม่ส่ง' : s.state === 'rejected' ? 'ไม่ผ่าน ต้องส่งใหม่' : 'ส่งแล้ว รอพิจารณา'}`,
        href: s.state === 'none' || s.state === 'rejected' ? `${base}/subs/new?req=${enc(req.id)}` : `${base}/subs/required`, pid: p.id, tone: s.tone === 'muted' ? '' : s.tone, mine: role === 'contractor' || R.isOwner?.(p, me) });
    }
    for (const sub of subs) {
      if (sub.status !== 'pending') continue;
      const sla = R.subSla(sub, p, store.settings, nowIso);
      const d = sla.dueAt ? thaiDay(sla.dueAt) : '';
      if (!inR(d)) continue;
      const mineSub = R.currentApprovers(sub, p).includes(email);
      out.push({ d, kind: 'sla', title: `ครบกำหนดพิจารณา ${R.subNo(sub)}`, sub: `${code} · ${sub.title}`, href: `${base}/subs/${enc(sub.id)}`, pid: p.id,
        tone: sla.overdue >= 1 ? 'bad' : sla.tone === 'warn' || sla.tone === 'late' ? 'warn' : '', mine: mineSub || R.norm(sub.submittedBy) === email });
    }
  }
  const visible = new Set(ps.map((p) => p.id));
  for (const m of store.meetingsVisible()) {
    if (pid && m.projectId !== pid) continue;
    if (m.projectId && !visible.has(m.projectId) && pid) continue;
    const p = m.projectId ? store.project(m.projectId) : null;
    const d = String(m.startAt || '').slice(0, 10);
    const att = (m.attendees || []).map(R.norm).includes(email) || R.norm(m.createdBy) === email;
    if (inR(d)) {
      out.push({ d, time: String(m.startAt).slice(11, 16), kind: 'meeting', title: m.title, sub: [p ? p.code || p.name : 'ประชุมแผนก', m.place].filter(Boolean).join(' · '),
        href: `#/meetings/${enc(m.id)}`, pid: m.projectId || '', tone: m.status === 'cancelled' ? 'cancel' : '', mine: att, m });
    }
    for (const a of m.actions || []) {
      if (a.done || !inR(a.due) || m.status === 'cancelled') continue;
      out.push({ d: a.due, kind: 'action', title: a.text, sub: `จากการประชุม ${m.title}`, href: `#/meetings/${enc(m.id)}`, pid: m.projectId || '', tone: a.due < today ? 'bad' : '', mine: R.norm(a.owner) === email });
    }
  }
  // 1.0.38 กำหนดแก้เสร็จของรายการแก้ไขงาน (ที่โหลดไว้แล้ว: งานของฉัน + แท็บรายการแก้ไขงานที่เคยเปิด)
  const seenP = new Set();
  const addP = (r, mineFlag) => {
    if (!r || seenP.has(r.id) || r.status === 'closed' || !inR(r.due) || (pid && r.projectId !== pid)) return;
    const p = store.project(r.projectId);
    if (!p || !store.canView(p)) return;
    seenP.add(r.id);
    out.push({ d: r.due, kind: 'punch', title: `#${r.no} ${r.title}`, sub: [p.code || p.name, r.location, R.PUNCH_STATUS[r.status]].filter(Boolean).join(' · '), href: `#/p/${enc(p.id)}/punch/${enc(r.id)}`, pid: p.id, tone: r.due < today ? 'bad' : '', mine: mineFlag });
  };
  (store._pmine?.who === me.email ? store._pmine.items : []).forEach((r) => addP(r, true));
  for (const list of store.punchCache.values()) for (const r of list) addP(r, !!R.punchNeedsMe(r, store.project(r.projectId), me));
  // 1.0.39 วันที่ตรวจงาน (แบบตรวจงานที่โหลดไว้แล้ว)
  for (const list of store.qcCache.values()) for (const r of list) {
    if (!inR(r.date) || (pid && r.projectId !== pid)) continue;
    const p = store.project(r.projectId);
    if (!p || !store.canView(p)) continue;
    out.push({ d: r.date, kind: 'qc', title: `QC-${String(r.no).padStart(3, '0')} ${r.title}`, sub: [p.code || p.name, r.location, r.status === 'done' ? R.QC_RESULT[r.result] : (R.QC_STATUS[r.status] || '')].filter(Boolean).join(' · '),
      href: `#/p/${enc(p.id)}/qc/${enc(r.id)}`, pid: p.id, tone: r.status === 'done' && r.result === 'fail' ? 'bad' : '', mine: R.norm(r.createdByEmail) === email || (store.roleOf(p) === 'contractor' && r.status === 'done' && !r.ack) || (r.status === 'request' && store.canPunchInspect(p.id)) });
  }
  // 1.0.44 สถานะไม่อยู่ (ตัวเอง + สมาชิกโครงการที่เห็น) — แสดงทุกวันในช่วง · ไฟล์ปฏิทินเป็นรายการเดียวหลายวัน
  const seenA = new Set();
  for (const p of ps) {
    const lead = R.isOwner(p, me) || store.can(p, 'approve');
    for (const m of [{ email: me.email }, ...R.members(p)]) {
      const e = R.norm(m.email);
      if (!e || seenA.has(e)) continue;
      const a = store.profileOf(e)?.away;
      if (!a || !a.until || a.until < from || a.until < today) continue;
      if (e !== email && !R.members(p).some((x) => R.norm(x.email) === e)) continue;
      seenA.add(e);
      const start = a.from || today;
      const nm = e === email ? 'คุณ' : store.personName(e) || m.name || e;
      const sub = [a.note, a.backup ? `ติดต่อแทน ${store.personName(a.backup) || a.backup}` : ''].filter(Boolean).join(' · ');
      const first = start > from ? start : from;
      for (let d = first, n = 0; d <= a.until && d <= to && n < 100; d = addDays(d, 1), n++) {
        out.push({ d, kind: 'away', title: `ไม่อยู่: ${nm}`, sub, href: e === email ? '#/settings' : `#/p/${enc(p.id)}/team`, pid: p.id, mine: e === email || lead, first: d === first, start, until: a.until });
      }
    }
  }
  const order = Object.keys(KINDS);
  return (mine ? out.filter((x) => x.mine) : out)
    .sort((a, b) => a.d.localeCompare(b.d) || String(a.time || '99').localeCompare(String(b.time || '99')) || order.indexOf(a.kind) - order.indexOf(b.kind));
}

const evHTML = (x, compact) => `<li class="cal-ev k-${x.kind}${x.tone ? ` t-${x.tone}` : ''}"><a href="${esc(x.href)}" title="${esc(`${x.kind === 'away' ? '' : `${KINDS[x.kind].label}: `}${x.title}${x.sub ? ` — ${x.sub}` : ''}`)}">
  ${icon(KINDS[x.kind].ic)}<span>${x.time ? `<time>${esc(x.time)}</time> ` : ''}<b>${esc(x.title)}</b>${!compact && x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span></a></li>`;

export function renderCalendar(el, { internal = false } = {}) {
  if (!st.month) { loadPref(); st.month = store.thaiNow().date.slice(0, 7); }
  const today = store.thaiNow().date;
  const narrow = matchMedia('(max-width: 760px)').matches;
  const view = st.view || (narrow ? 'list' : 'month');
  const kinds = new Set(st.kinds || Object.keys(KINDS));
  const ps = store.visibleProjects();
  if (st.pid && !ps.some((p) => p.id === st.pid)) st.pid = '';
  const first = `${st.month}-01`;
  const gridFrom = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  const lastDay = iso(new Date(Date.UTC(+st.month.slice(0, 4), +st.month.slice(5, 7), 0)));
  const gridTo = addDays(lastDay, 6 - new Date(`${lastDay}T00:00:00Z`).getUTCDay());
  const all = collectEvents(gridFrom, gridTo, { pid: st.pid, mine: st.mine });
  const evs = all.filter((x) => kinds.has(x.kind));
  const byDay = new Map();
  for (const x of evs) { if (!byDay.has(x.d)) byDay.set(x.d, []); byDay.get(x.d).push(x); }
  const inMonth = evs.filter((x) => x.d.startsWith(st.month));
  const counts = Object.fromEntries(Object.keys(KINDS).map((k) => [k, all.filter((x) => x.kind === k && x.d.startsWith(st.month)).length]));

  let body;
  if (view === 'month') {
    const weeks = [];
    for (let d = gridFrom; d <= gridTo; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    body = `<div class="cal-grid-wrap"><table class="cal-grid" aria-label="ปฏิทิน ${esc(monthName(st.month))}">
      <thead><tr>${WD.map((w, i) => `<th scope="col" class="${i === 0 || i === 6 ? 'is-we' : ''}">${w}</th>`).join('')}</tr></thead>
      <tbody>${weeks.map((w) => `<tr>${w.map((d) => {
        const list = byDay.get(d) || [];
        const more = list.length > 4 ? list.length - 3 : 0;
        const show = more ? list.slice(0, 3) : list;
        return `<td class="${d.startsWith(st.month) ? '' : 'is-out'}${d === today ? ' is-today' : ''}${[0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) ? ' is-we' : ''}">
          <div class="cal-dn"${d === today ? ' aria-current="date"' : ''}><span class="sr-only">${esc(dayLong(d))}</span><span aria-hidden="true">${+d.slice(8)}</span></div>
          ${show.length ? `<ul>${show.map((x) => evHTML(x, true)).join('')}${more ? `<li class="cal-more"><button type="button" data-day="${d}">อีก ${more} รายการ</button></li>` : ''}</ul>` : ''}</td>`;
      }).join('')}</tr>`).join('')}</tbody></table></div>`;
  } else {
    const days = [...new Set(inMonth.map((x) => x.d))];
    body = days.length ? `<ol class="cal-list">${days.map((d) => `<li class="${d === today ? 'is-today' : d < today ? 'is-past' : ''}" id="cal-${d}">
      <h3>${esc(dayLong(d))}${d === today ? ' <span class="chip chip-ok">วันนี้</span>' : ''}</h3>
      <ul>${(byDay.get(d) || []).map((x) => evHTML(x, false)).join('')}</ul></li>`).join('')}</ol>`
      : emptyState({ ic: 'calendar', title: `ไม่มีวันสำคัญใน${monthName(st.month)}`, text: st.mine ? 'ลองปิด "เฉพาะที่เกี่ยวกับฉัน" หรือเลือกเดือนอื่น' : 'เลือกเดือนอื่น หรือเปลี่ยนตัวกรอง' });
  }

  el.innerHTML = `
  ${pageHead('ปฏิทินงาน', 'ประชุม · ครบกำหนดพิจารณา · เอกสารตามสัญญา · งานจากการประชุม · งวดงาน · เริ่ม/สิ้นสุดสัญญา ของทุกโครงการที่คุณเห็น',
    `<button class="btn" data-act="ics" title="ส่งออกวันสำคัญ 90 วันข้างหน้าเป็นไฟล์ปฏิทิน (.ics) เปิดใน Outlook/Google/มือถือ">${icon('download')}ส่งออกไฟล์ปฏิทิน</button>`)}
  <div class="toolbar cal-bar">
    <div class="cal-nav" role="group" aria-label="เลือกเดือน">
      <button type="button" class="icon-btn" data-mv="-1" aria-label="เดือนก่อน">${icon('chevL')}</button>
      <h2 class="cal-title" aria-live="polite">${esc(monthName(st.month))}</h2>
      <button type="button" class="icon-btn" data-mv="1" aria-label="เดือนถัดไป">${icon('chevR')}</button>
      ${st.month !== today.slice(0, 7) ? '<button type="button" class="btn btn-sm" data-mv="0">เดือนนี้</button>' : ''}
    </div>
    <select data-f="pid" aria-label="โครงการ"><option value="">ทุกโครงการ (${ps.length})</option>${ps.map((p) => `<option value="${esc(p.id)}"${st.pid === p.id ? ' selected' : ''}>${esc(p.code ? `${p.code} ${p.name}` : p.name)}</option>`).join('')}</select>
    <label class="check"><input type="checkbox" data-f="mine"${st.mine ? ' checked' : ''}>เฉพาะที่เกี่ยวกับฉัน</label>
    <div class="seg seg-sm" role="group" aria-label="รูปแบบ"><button type="button" data-view="month" aria-pressed="${view === 'month'}">เดือน</button><button type="button" data-view="list" aria-pressed="${view === 'list'}">รายการ</button></div>
  </div>
  <div class="cal-kinds" role="group" aria-label="แสดงประเภท">${Object.entries(KINDS).map(([k, v]) => `<button type="button" class="cal-k k-${k}" data-kind="${k}" aria-pressed="${kinds.has(k)}">${icon(v.ic)}${esc(v.label)}<b class="num">${counts[k]}</b></button>`).join('')}</div>
  <section class="panel cal-panel">${body}</section>`;

  const go = () => renderCalendar(el, { internal: true });
  // เปิดหน้า (ไม่ใช่เปลี่ยนตัวกรอง) แบบรายการของเดือนนี้ → เลื่อนไปวันนี้/วันถัดไปที่มีรายการ
  if (!internal && view === 'list' && st.month === today.slice(0, 7)) {
    const next = [...el.querySelectorAll('.cal-list > li[id^="cal-"]')].find((li) => li.id.slice(4) >= today);
    if (next && next !== el.querySelector('.cal-list > li')) requestAnimationFrame(() => next.scrollIntoView({ block: 'start' }));
  }
  el.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
    const n = +b.dataset.mv;
    if (!n) st.month = today.slice(0, 7);
    else { const d = new Date(`${st.month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); st.month = d.toISOString().slice(0, 7); }
    go();
    el.querySelector(`[data-mv="${n || 1}"]`)?.focus();
  }));
  el.querySelector('[data-f="pid"]').addEventListener('change', (e) => { st.pid = e.target.value; go(); });
  el.querySelector('[data-f="mine"]').addEventListener('change', (e) => { st.mine = e.target.checked; savePref(); go(); });
  el.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { st.view = b.dataset.view; savePref(); go(); }));
  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
    const set = new Set(st.kinds || Object.keys(KINDS));
    if (set.has(b.dataset.kind)) set.delete(b.dataset.kind); else set.add(b.dataset.kind);
    st.kinds = set.size === Object.keys(KINDS).length ? null : [...set];
    savePref(); go();
    el.querySelector(`[data-kind="${b.dataset.kind}"]`)?.focus();
  }));
  el.querySelectorAll('[data-day]').forEach((b) => b.addEventListener('click', () => {
    st.view = 'list'; go();
    document.getElementById(`cal-${b.dataset.day}`)?.scrollIntoView({ block: 'start' });
  }));
  el.querySelector('[data-act="ics"]').addEventListener('click', () => {
    const from = today;
    const list = collectEvents(from, addDays(from, 90), { pid: st.pid, mine: st.mine }).filter((x) => kinds.has(x.kind) && x.tone !== 'cancel');
    if (!list.length) { toast('ไม่มีวันสำคัญใน 90 วันข้างหน้าตามตัวกรองนี้', 'info'); return; }
    download(`ปฏิทินงาน_${today}.ics`, calendarIcs(list), 'text/calendar;charset=utf-8');
    toast(`ส่งออก ${list.length} รายการแล้ว — เปิดไฟล์เพื่อเพิ่มลงปฏิทินของคุณ`);
  });
  // 1.0.38 โหลดรายการแก้ไขงานของฉัน (ครั้งแรก) แล้ววาดใหม่ถ้ามีรายการใหม่
  if (store.punchSupported() && !(store._pmine && store._pmine.who === store.me.email)) {
    store.punchMine().then((items) => { if (items.length && el.isConnected && el.querySelector('.cal-kinds')) renderCalendar(el, { internal }); }).catch(() => {});
  }
}

/** ไฟล์ปฏิทินรวม: ประชุม = มีเวลา · อื่น ๆ = ทั้งวัน · ลิงก์กลับมาที่ระบบ */
export function calendarIcs(list) {
  const two = (n) => String(n).padStart(2, '0');
  const stamp = (t) => { const d = new Date(t); return `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`; };
  const e = (x) => String(x || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`);
  const base = location.href.split('#')[0];
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ProjectTracker//Calendar//TH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:ปฏิทินงาน — ติดตามโครงการ'];
  for (const x of list) {
    if (x.kind === 'away' && !x.first) continue; // หลายวัน = รายการเดียว
    const uid = `${x.kind}-${x.d}-${x.href.replace(/[^\w-]/g, '').slice(-40)}-${(x.title || '').length}@project-tracker`;
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(Date.now())}`);
    if (x.kind === 'away') {
      lines.push(`DTSTART;VALUE=DATE:${x.d.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(x.until, 1).replace(/-/g, '')}`);
    } else if (x.kind === 'meeting' && x.time) {
      const t = Date.parse(`${x.d}T${x.time}:00+07:00`);
      lines.push(`DTSTART:${stamp(t)}`, `DTEND:${stamp(t + (+x.m?.durationMin || 60) * 60000)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${x.d.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(x.d, 1).replace(/-/g, '')}`);
    }
    lines.push(`SUMMARY:${e(x.kind === 'away' ? x.title : `${KINDS[x.kind].label}: ${x.title}`)}`, `DESCRIPTION:${e([x.sub, `${base}${x.href}`].filter(Boolean).join('\n'))}`, `URL:${base}${x.href}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  const fold = (line) => {
    let out = ''; let n = 0;
    for (const c of line) { const b = new TextEncoder().encode(c).length; if (n + b > 74) { out += '\r\n '; n = 1; } out += c; n += b; }
    return out;
  };
  return lines.map(fold).join('\r\n');
}
