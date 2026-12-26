// งานของฉัน: เรื่องที่รอฉันพิจารณา เรื่องที่ฉันส่ง เรื่องที่ต้องแก้ไข และเอกสารที่ใกล้ครบกำหนด (ทุกโครงการ)
import { store } from '../store.js';
import { esc, fmt, icon, emptyState, onCleanup, confirmBox, setBusy, toast } from '../ui.js';
import { pageHead } from './common.js';
import { subRow } from './tab-subs.js';
import { markFromInbox } from '../autoadvance.js';

const R = globalThis.PTRules;

/** จำนวนงานที่ต้องทำ (แสดงเป็นตัวเลขบนเมนู) */
export { inboxCount } from './inbox-count.js'; // 1.0.35 แยกไฟล์ (ตัวเลขบนเมนูไม่ต้องโหลดหน้างานของฉันทั้งหน้า)

export function renderInbox(el) {
  const me = store.me;
  if (store.legacy) {
    el.innerHTML = `${pageHead('งานของฉัน')}<section class="panel">${emptyState({ ic: 'inbox', title: 'ต้องอัปเดตระบบหลังบ้านก่อน', text: 'งานของฉันและเรื่องขออนุมัติต้องใช้ Code.gs เวอร์ชัน 1.0.1' })}</section>`;
    return;
  }
  if (!me.email) {
    el.innerHTML = `${pageHead('งานของฉัน')}<section class="panel">${emptyState({ ic: 'user', title: 'ยังไม่ได้ระบุอีเมลของคุณ', text: 'ระบบใช้อีเมลเพื่อรู้ว่าคุณมีบทบาทอะไรในแต่ละโครงการ', actions: '<a class="btn btn-primary" href="#/settings">ตั้งค่าอีเมลของฉัน</a>' })}</section>`;
    return;
  }
  const q = store.myQueue();
  // 1.0.11: ผู้ที่ไม่มีสิทธิ์พิจารณาในโครงการใดเลย (เช่น ผู้รับจ้าง) ไม่ต้องเห็นหัวข้อ "รอคุณพิจารณา" ที่ว่างตลอด
  const canDecideAny = store.data.projects.some((p) => store.canView(p) && store.can(p, 'approve'));
  const dq = store.dailyReqsForMe(); // 1.0.42 คำขอทำงานวันถัดไปรออนุญาต
  const dres = store.dailyReqResultsForMe(); // 1.0.43 ผลคำขอทำงานที่ไม่อนุญาตบางรายการ (ผู้รับจ้าง)
  const total = q.decide.length + q.vote.length + q.resubmit.length + q.reqs.length + q.mine.length + q.meetings.length + q.actions.length + q.daily.length + dq.length + dres.length;
  const section = (title, ic, rows, empty, hint = '', id = '') => `
    <section class="panel panel-flush inbox-sec"${id ? ` id="${id}"` : ''}>
      <header class="panel-head pad-x"><h2>${icon(ic)}${title}</h2><span class="count">${rows.length}</span></header>
      ${hint ? `<p class="hint pad-x">${hint}</p>` : ''}
      ${rows.length ? `<ul class="sublist">${rows.map((x) => subRow(x.p, { ...x, mine: R.currentApprovers(x.sub, x.p).includes(me.email) }, { showProject: true })).join('')}</ul>` : `<p class="muted pad">${empty}</p>`}
    </section>`;

  // 1.0.35 แถบทางลัดไปแต่ละหมวด (เมื่อมีหลายหมวด — มือถือไม่ต้องเลื่อนหา)
  const jumps = [
    ['ib-decide', 'รอพิจารณา', q.decide.length, q.decide.some((x) => x.sla?.tone === 'late') ? 'bad' : 'warn'],
    ['ib-vote', 'รอโหวต', q.vote.length, 'warn'], ['ib-dreq', 'ขอทำงานพรุ่งนี้', dq.length, 'warn'], ['ib-resubmit', 'ต้องแก้ส่งใหม่', q.resubmit.length, 'bad'],
    ['ib-daily', 'รายงานวันนี้', q.daily.length, 'warn'], ['ib-reqs', 'เอกสารที่ต้องส่ง', q.reqs.length, q.reqs.some((x) => x.st.overdueDays) ? 'bad' : ''],
    ['ib-actions', 'งานจากประชุม', q.actions.length, ''], ['ib-meetings', 'ประชุม 7 วัน', q.meetings.length, ''], ['ib-mine', 'เรื่องที่ฉันส่ง', q.mine.length, ''],
  ].filter((x) => x[2]);
  const jumpBar = jumps.length >= 3 ? `<nav class="ib-jump" aria-label="ไปยังหมวด">${jumps.map(([id, l, n, tone]) => `<button type="button" data-jump="${id}" class="${tone ? `ibj-${tone}` : ''}">${esc(l)}<b class="num">${n}</b></button>`).join('')}</nav>` : '';
  el.innerHTML = `
  ${pageHead('งานของฉัน', `${me.name && me.name !== me.email ? `${esc(me.name)} <span class="sep"></span> ` : ''}${esc(me.email)}`, `<a class="btn" href="#/calendar">${icon('calendar')}ปฏิทินงาน</a>`)}
  ${jumpBar}
  ${!total ? `<section class="panel inbox-empty-all">${emptyState({ ic: 'check', title: 'ไม่มีงานค้าง', text: 'เมื่อมีเรื่องรอคุณพิจารณา หรือเอกสารที่คุณต้องส่ง จะแสดงที่นี่ และแจ้งทางอีเมล' })}</section>` : ''}
  ${q.decide.length ? section('รอคุณพิจารณา', 'shield', q.decide, '', 'เรียงจากเรื่องที่ค้างนานที่สุด — สีเหลือง/แดงคือค้างเกินกำหนดของโครงการ', 'ib-decide')
    : total && canDecideAny ? `<p class="ib-clear" id="ib-decide">${icon('check')}ไม่มีเรื่องรอคุณพิจารณา</p>` : ''}
  ${q.vote.length ? section('รอคุณโหวตเลือกรูปแบบ', 'users', q.vote, '', 'คณะกรรมการโหวตเลือกสี/รูปแบบที่แบบไม่ได้กำหนด — เปิดเรื่องแล้วกด "เลือกแบบนี้"', 'ib-vote') : ''}
  ${dq.length ? `<section class="panel panel-flush inbox-sec" id="ib-dreq">
    <header class="panel-head pad-x"><h2>${icon('users')}คำขอทำงานวันถัดไปรออนุญาต</h2><span class="count">${dq.length}</span>${dq.length > 1 ? `<button type="button" class="btn btn-sm" data-dq-all>${icon('check')}อนุญาตทั้งหมด ${dq.length} รายงาน</button>` : ''}</header>
    <p class="hint pad-x">ผู้รับจ้างขอทำงานตาม Daily Request — พิจารณาก่อนเริ่มงาน ผู้รับจ้างได้ผลทางอีเมล</p>
    <ul class="req-due">${dq.map((d) => { const p = store.project(d.projectId); return `<li><a href="#/p/${encodeURIComponent(p.id)}/daily/c/${encodeURIComponent(d.date)}">
      <span><b>${esc(d.request.map((r) => r.work).slice(0, 2).join(' · '))}${d.request.length > 2 ? ` และอีก ${d.request.length - 2} รายการ` : ''}</b><small><span class="tag">${esc(p.code || p.name)}</span> ${esc(d.createdBy || '')}${d.reqAck ? ' · <b class="t-issue">แก้คำขอแล้ว</b>' : ''}</small></span>
      <span class="rd-when">Daily Report ${fmt.date(d.date)}</span>
      <span class="btn btn-sm btn-primary">${icon('check')}พิจารณา</span></a></li>`; }).join('')}</ul>
  </section>` : ''}
  ${dres.length ? `<section class="panel panel-flush inbox-sec" id="ib-dres">
    <header class="panel-head pad-x"><h2>${icon('alert')}ผลคำขอทำงาน — มีรายการที่ไม่อนุญาต</h2><span class="count">${dres.length}</span></header>
    <ul class="req-due">${dres.map((d) => { const p = store.project(d.projectId); const no = d.request.filter((r, i) => !d.reqAck.rows[i]); return `<li><a href="#/p/${encodeURIComponent(p.id)}/daily/c/${encodeURIComponent(d.date)}">
      <span><b>ไม่อนุญาต: ${esc(no.map((r) => r.work).slice(0, 2).join(' · '))}${no.length > 2 ? ` และอีก ${no.length - 2} รายการ` : ''}</b><small><span class="tag">${esc(p.code || p.name)}</span> ${esc(d.reqAck.note || '')} — ${esc(d.reqAck.by || '')}</small></span>
      <span class="rd-when">Daily Report ${fmt.date(d.date)}</span>
      <span class="btn btn-sm">ดูผล</span></a></li>`; }).join('')}</ul>
  </section>` : ''}
  ${q.resubmit.length ? section('ไม่ผ่าน — ต้องแก้ไขและส่งใหม่', 'refresh', q.resubmit, '', '', 'ib-resubmit') : ''}
  ${q.daily.length ? `<section class="panel panel-flush inbox-sec" id="ib-daily">
    <header class="panel-head pad-x"><h2>${icon('calendar')}รายงานประจำวันของวันนี้ที่ยังไม่ได้ทำ</h2><span class="count">${q.daily.length}</span></header>
    <ul class="today-daily">${q.daily.map(({ p, last, date }) => `<li><a href="#/p/${encodeURIComponent(p.id)}/daily/${date}/edit">${icon('edit')}<span><b>${esc(p.code || p.name)}</b> <small class="muted">${esc(p.name)}${last ? ` · ครั้งล่าสุด ${esc(fmt.date(last))}` : ' · ยังไม่เคยทำ'}</small></span><em class="btn btn-sm btn-primary">ทำรายงานวันนี้</em></a></li>`).join('')}</ul>
  </section>` : ''}
  <div id="ib-punch-slot"></div>
  <div id="ib-qc-slot"></div>
  ${q.reqs.length ? `<section class="panel panel-flush inbox-sec" id="ib-reqs">
    <header class="panel-head pad-x"><h2>${icon('clipboard')}เอกสารที่ต้องส่งเร็วๆ นี้</h2><span class="count">${q.reqs.length}</span></header>
    <ul class="req-due">${q.reqs.map(({ p, req, st }) => `<li class="${st.overdueDays ? 'is-late' : st.leftDays <= 3 ? 'is-warn' : ''}">
      <a href="#/p/${encodeURIComponent(p.id)}/subs/new?req=${encodeURIComponent(req.id)}">
        <span><b>${esc(req.title)}</b><small><span class="tag">${esc(p.code || p.name)}</span> ${esc(R.reqDueText(req))} · กำหนด ${fmt.date(st.due)}</small></span>
        <span class="rd-when">${st.overdueDays ? `เลยกำหนด ${st.overdueDays} วัน` : st.leftDays === 0 ? 'ครบกำหนดวันนี้' : `อีก ${st.leftDays} วัน`}</span>
        <span class="btn btn-sm btn-primary">${icon('send')}ส่ง</span>
      </a></li>`).join('')}</ul>
  </section>` : ''}
  ${q.actions.length ? `<section class="panel panel-flush inbox-sec" id="ib-actions">
    <header class="panel-head pad-x"><h2>${icon('check')}งานที่ได้รับมอบหมายจากการประชุม</h2><span class="count">${q.actions.length}</span></header>
    <ul class="req-due">${q.actions.map(({ m, a }) => `<li class="${a.due && a.due < new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10) ? 'is-late' : ''}">
      <a href="#/meetings/${encodeURIComponent(m.id)}"><span><b>${esc(a.text)}</b><small>${esc(m.title)}</small></span>
        <span class="rd-when">${a.due ? `ภายใน ${fmt.date(a.due)}` : ''}</span><span class="btn btn-sm">${icon('check')}เปิด</span></a></li>`).join('')}</ul>
  </section>` : ''}
  ${q.meetings.length ? `<section class="panel panel-flush inbox-sec" id="ib-meetings">
    <header class="panel-head pad-x"><h2>${icon('calendar')}ประชุมใน 7 วันข้างหน้า</h2><span class="count">${q.meetings.length}</span></header>
    <ul class="req-due">${q.meetings.map((m) => `<li><a href="#/meetings/${encodeURIComponent(m.id)}"><span><b>${esc(m.title)}</b><small>${esc(R.meetingWhen(m))}${m.place ? ` · ${esc(m.place)}` : ''}</small></span>
      <span class="btn btn-sm">${icon('calendar')}รายละเอียด</span></a></li>`).join('')}</ul>
  </section>` : ''}
  ${q.mine.length ? section('เรื่องที่คุณส่ง รอผลการพิจารณา', 'send', q.mine, '', '', 'ib-mine') : ''}`;
  // 1.0.38 รายการแก้ไขงานที่รอฉัน (โหลดตามหลัง ไม่ทำให้หน้าช้า)
  // 1.0.41 แสดงจากที่จำไว้ทันที แล้วดึงล่าสุดเบื้องหลังเสมอ (งานที่คนอื่นเพิ่งส่งมาขึ้นโดยไม่ต้องรอ)
  const workSig = () => { const w = store._pmine || {}; return [...(w.items || []), ...(w.qc || []), ...(w.chg || [])].map((x) => `${x.id}:${x.updatedAt}:${x.need}`).sort().join('|'); };
  const paintWork = (items) => {
    const slot = el.querySelector('#ib-punch-slot');
    if (!slot) return;
    slot.innerHTML = '';
    paintPunch(el, slot, items);
    qcSection(el);
  };
  // ใช้ที่จำไว้เฉพาะเมื่อเพิ่งดึงไม่เกิน 10 วินาที — ไม่งั้นรอข้อมูลล่าสุดก่อนแสดง (กันรายการกระโดดใต้นิ้วตอนกำลังจะกด)
  // แล้วดึงล่าสุดเบื้องหลัง: ถ้ามีงานใหม่และผู้ใช้ยังไม่แตะหน้า → แสดงเลย · ถ้ากำลังใช้งานอยู่ → ขึ้นปุ่ม "มีงานใหม่" ให้กดเอง (แบบฟีดของ X/Slack ไม่ให้รายการกระโดด)
  let touched = false;
  const mark = () => { touched = true; };
  el.addEventListener('pointerdown', mark, { once: true }); el.addEventListener('keydown', mark, { once: true });
  // 1.0.43 กล่องหน้า (#view) ใช้ซ้ำทุกหน้า — ถอดตัวฟังเมื่อออกจากหน้า (เดิมสะสมทุกครั้งที่เปิดงานของฉัน)
  onCleanup(() => { el.removeEventListener('pointerdown', mark); el.removeEventListener('keydown', mark); });
  const bgWork = () => {
    const before = workSig();
    store.punchMine({ fresh: true }).then((fresh) => {
      if (!el.isConnected || workSig() === before) return;
      if (!touched) { paintWork(fresh); return; }
      if (el.querySelector('.ib-new')) return;
      el.querySelector('#ib-punch-slot')?.insertAdjacentHTML('beforebegin', `<button type="button" class="btn btn-sm ib-new" aria-live="polite">${icon('refresh')}มีงานใหม่ — แสดง</button>`);
      el.querySelector('.ib-new').addEventListener('click', (e) => { e.currentTarget.remove(); paintWork(store._pmine?.items || []); });
    }).catch(() => {});
  };
  store.punchMine({ maxAge: 10000 }).then((items) => {
    if (!el.isConnected) return;
    paintWork(items);
    const age = Date.now() - (store._pmine?.at || 0);
    if (age < 1500) return; // เพิ่งดึงมา ไม่ต้องดึงซ้ำ
    bgWork();
  }).catch(() => {});
  // 1.0.41 เปิดค้างไว้ → ดึงงานรายการแก้ไข/ตรวจงานใหม่ตามรอบอัปเดตอัตโนมัติของหน้า (app.js livePoll)
  const onPoll = () => { if (el.isConnected) bgWork(); };
  window.addEventListener('pt:poll', onPoll);
  onCleanup(() => window.removeEventListener('pt:poll', onPoll));
  // 1.0.41 จำว่าเปิดงานจากที่นี่ — ทำเสร็จแล้วพากลับมา (autoadvance.js)
  const onClick = (e) => {
    const a = e.target.closest?.('a[href^="#/p/"]');
    if (a && a.closest('.inbox-sec') && !/\/daily\/\d{4}-\d{2}-\d{2}\/edit/.test(a.getAttribute('href'))) markFromInbox(a.getAttribute('href'));
  };
  el.addEventListener('click', onClick);
  onCleanup(() => el.removeEventListener('click', onClick));
  // 1.0.44 อนุญาตคำขอทำงานทุกรายงานในครั้งเดียว (ผู้ควบคุมงานที่ดูหลายโครงการ — แบบเลือกหลายรายการของ Gmail)
  el.querySelector('[data-dq-all]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const list = store.dailyReqsForMe();
    if (!list.length) return;
    const lines = list.map((d) => `<span class="dq-all-line"><b>${esc(store.project(d.projectId)?.code || '')}</b> ${esc(fmt.date(d.date))} — ${esc(d.request.map((r) => r.work).join(' · '))}</span>`).join('');
    if (!(await confirmBox({ title: `อนุญาตคำขอทำงาน ${list.length} รายงาน`, message: `อนุญาตทุกรายการในรายงานต่อไปนี้ ผู้รับจ้างแต่ละรายได้อีเมลผล${lines}<small class="muted dq-all-line">ถ้าจะไม่อนุญาตบางรายการ ให้เปิดรายงานนั้นแทน</small>`, ok: 'อนุญาตทั้งหมด' }))) return;
    setBusy(btn, true, 'กำลังบันทึก…');
    let okN = 0; const bad = [];
    for (const d of list) {
      try { await store.dailyReqAck(d.id, { rows: d.request.map(() => true), note: '' }); okN++; } catch (ex) { bad.push(`${store.project(d.projectId)?.code || ''} ${fmt.date(d.date)}: ${ex.message}`); }
    }
    toast(bad.length ? `อนุญาตแล้ว ${okN} รายงาน · ไม่สำเร็จ ${bad.length}: ${bad[0]}` : `อนุญาตคำขอทำงานแล้ว ${okN} รายงาน — ผู้รับจ้างได้รับอีเมล`, bad.length ? 'bad' : 'ok', 6000);
    if (el.isConnected) renderInbox(el);
  });
  el.querySelectorAll('.ib-jump [data-jump]').forEach((b) => b.addEventListener('click', () => {
    const t = el.querySelector(`#${b.dataset.jump}`);
    if (!t) return;
    t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true });
  }));
}

function paintPunch(el, slot, items) {
  {
    if (!items.length) return;
    const today = store.thaiNow().date;
    items.sort((a, b) => (a.need === b.need ? 0 : a.need === 'verify' ? -1 : 1) || (a.due || '9') .localeCompare(b.due || '9'));
    const nFix = items.filter((x) => x.need === 'fix').length;
    const nVer = items.length - nFix;
    slot.innerHTML = `<section class="panel panel-flush inbox-sec" id="ib-punch">
      <header class="panel-head pad-x"><h2>${icon('flag')}รายการแก้ไขงาน${nVer && nFix ? '' : nVer ? 'ที่รอคุณตรวจ' : 'ที่ต้องแก้ไข'}</h2><span class="count">${items.length}</span></header>
      ${nVer && nFix ? `<p class="hint pad-x">รอคุณตรวจ ${nVer} รายการ · ต้องแก้ไข ${nFix} รายการ</p>` : ''}
      <ul class="req-due">${items.slice(0, 30).map((r) => {
        const p = store.project(r.projectId);
        const late = r.due && r.due < today;
        return `<li class="${late ? 'is-late' : ''}"><a href="#/p/${encodeURIComponent(r.projectId)}/punch/${encodeURIComponent(r.id)}">
          <span><b>#${esc(r.no)} ${esc(r.title)}</b><small><span class="tag">${esc(p?.code || p?.name || '')}</span> ${esc(r.location || '')}${r.priority === 'high' ? ' · <b class="t-issue">เร่งด่วน</b>' : ''}</small></span>
          <span class="rd-when">${r.due ? (late ? `เลยกำหนด ${fmt.date(r.due)}` : `ภายใน ${fmt.date(r.due)}`) : ''}</span>
          <span class="btn btn-sm ${r.need === 'verify' ? 'btn-primary' : ''}">${icon(r.need === 'verify' ? 'check' : 'edit')}${r.need === 'verify' ? 'ตรวจ' : 'แจ้งแก้'}</span></a></li>`;
      }).join('')}</ul>
      ${items.length > 30 ? `<p class="muted pad-x">และอีก ${items.length - 30} รายการ — ดูในแท็บรายการแก้ไขงานของแต่ละโครงการ</p>` : ''}
    </section>`;
    el.querySelector('.inbox-empty-all')?.remove();
  }
}

// 1.0.40 แบบตรวจงาน (รอรับทราบ/ร่างที่ยังไม่สรุป/คำขอตรวจ) และแก้ไขสัญญาที่ยังไม่ปรับเข้าสัญญา
const QC_NEED = { ack: ['รอคุณรับทราบผล', 'check', 'รับทราบ'], finish: ['ร่างที่ยังไม่สรุปผล', 'edit', 'ตรวจต่อ'], inspect: ['คำขอตรวจงาน', 'calendar', 'เริ่มตรวจ'] };
function qcSection(el) {
  const slot = el.querySelector('#ib-qc-slot');
  const w = store._pmine;
  if (!slot || !w || w.who !== store.me.email) return;
  slot.innerHTML = '';
  const qc = (w.qc || []).slice().sort((a, b) => String(a.date || '9').localeCompare(String(b.date || '9')));
  const chg = w.chg || [];
  if (!qc.length && !chg.length) return;
  const R = globalThis.PTRules;
  const li = (href, title, sub, when, btn, ic, primary) => `<li><a href="${href}"><span><b>${title}</b><small>${sub}</small></span><span class="rd-when">${when}</span><span class="btn btn-sm ${primary ? 'btn-primary' : ''}">${icon(ic)}${btn}</span></a></li>`;
  slot.innerHTML = `<section class="panel panel-flush inbox-sec" id="ib-qc">
    <header class="panel-head pad-x"><h2>${icon('check')}แบบตรวจงานและสัญญา</h2><span class="count">${qc.length + chg.length}</span></header>
    <ul class="req-due">${qc.slice(0, 30).map((r) => { const p = store.project(r.projectId); const n = QC_NEED[r.need] || QC_NEED.ack;
      return li(`#/p/${encodeURIComponent(r.projectId)}/qc/${encodeURIComponent(r.id)}`, `QC-${esc(String(r.no).padStart(3, '0'))} ${esc(r.title)}`,
        `<span class="tag">${esc(p?.code || p?.name || '')}</span> ${esc(n[0])}${r.location ? ` · ${esc(r.location)}` : ''}${r.need === 'ack' && r.result ? ` · <b class="${r.result === 'fail' ? 't-issue' : ''}">${esc(R.QC_RESULT[r.result] || '')}</b>` : ''}`,
        r.date ? `${r.need === 'inspect' ? 'นัด ' : ''}${esc(fmt.date(r.date))}${r.time ? ` ${esc(r.time)} น.` : ''}` : '', n[2], n[1], r.need !== 'finish'); }).join('')}
    ${chg.slice(0, 20).map((r) => { const p = store.project(r.projectId);
      return li(`#/p/${encodeURIComponent(r.projectId)}/changes/${encodeURIComponent(r.id)}`, `แก้ไขที่ ${esc(r.no)} ${esc(r.title)}`, `<span class="tag">${esc(p?.code || p?.name || '')}</span> อนุมัติแล้ว ยังไม่ปรับเข้าสัญญา`, '', 'ปรับสัญญา', 'edit', true); }).join('')}</ul>
  </section>`;
  el.querySelector('.inbox-empty-all')?.remove();
}
