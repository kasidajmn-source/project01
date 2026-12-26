import { store } from '../store.js';
import { planSeries, actualSeries, groupBreakdown, PRICE_BASIS, timeFraction, todayISO, hasSchedule } from '../calc.js';
import { esc, fmt, icon, moneyHTML } from '../ui.js';
import { subRow } from './tab-subs.js';
import { teamPanelHTML, bindTeamPanel } from './team.js';
import { aheadHTML, bindAhead } from './ahead.js'; // 1.0.46 งานตามแผน 2 สัปดาห์ข้างหน้า

const R = globalThis.PTRules;
import { mountSCurve } from '../charts.js';

export function renderOverview(el, ctx) {
  const { p, a } = ctx;
  const items = store.boqOf(p.id);
  const ups = store.updatesOf(p.id);
  const files = store.docsOf(p.id);
  const att = store.attendanceOf(p.id);
  const groups = groupBreakdown(p, items, a.cum, undefined, att);
  const sched = hasSchedule(items);
  const pid = encodeURIComponent(p.id);
  const timePct = timeFraction(p, todayISO());
  // 1.0.45 ทำงานต่อเนื่องโดยไม่เกิดอุบัติเหตุ (นับจากรายงานประจำวัน)
  const pDaily = store.data.daily.filter((d) => d.projectId === p.id);
  const safe = pDaily.length ? R.safeDays(p, pDaily, todayISO()) : null;
  const recent = [...ups].reverse().slice(0, 4);
  const issues = [...ups].reverse().filter((u) => u.issues).slice(0, 3);
  const catCount = Object.create(null); // ชื่อหมวดมาจากผู้ใช้
  for (const f of files) catCount[f.category || 'อื่นๆ'] = (catCount[f.category || 'อื่นๆ'] || 0) + 1;

  // 1.0.16 รหัสโครงการพิมพ์ผิดแป้น → อ่านไม่ออกในหัวอีเมล/ชื่อไฟล์
  const codeBad = R.looksMistyped(p.code) && store.can(p, 'editProject');
  el.innerHTML = `
  ${codeBad ? `<p class="notice notice-warn ov-codefix">${icon('alert')}<span>รหัสโครงการ "<b>${esc(p.code)}</b>" อ่านไม่ออก (น่าจะพิมพ์ตอนแป้นเป็นภาษาไทย) และไปแสดงในหัวอีเมลทุกฉบับ — <a href="#/p/${pid}/settings">แก้ที่ตั้งค่าโครงการ</a> (เช่น ${esc(R.thaiKeysToEn(p.code).toUpperCase())})</span></p>` : ''}
  ${setupHTML(p)}
  ${quickHTML(p)}
  <div id="ov-new-slot"></div>
  <div class="ov-grid">
    <section class="panel ov-chart">
      <header class="panel-head">
        <h2>S-Curve แผนงานเทียบผลงานจริง</h2>
        <div class="chart-legend"><span><i class="lg-a"></i>ผลงานจริง</span><span><i class="lg-p"></i>แผนงาน</span></div>
      </header>
      <div id="scurve"></div>
    </section>

    <section class="panel ov-kpi">
      <dl class="kpis">
        <div><dt>ผลงานคิดเป็นเงิน</dt><dd class="num">${moneyHTML(a.earned)}</dd></div>
        <div><dt>คงเหลือ</dt><dd class="num">${moneyHTML(Math.max(0, a.value - a.earned))}</dd></div>
        <div><dt>เวลาผ่านไป</dt><dd class="num">${fmt.pct(timePct)} <small>${a.elapsed != null && a.started ? `${fmt.num(Math.min(a.elapsed, a.totalDays ?? a.elapsed), 0)} วัน` : ''}</small></dd></div>
        <div><dt>ยอดรวม BOQ${(p.priceBasis || 'total') !== 'total' ? ` <small>(${esc(PRICE_BASIS[p.priceBasis])})</small>` : ''}</dt><dd class="num">${moneyHTML(a.boqTotal)}${a.boqContract && Math.abs(a.boqContract - a.boqTotal) > 0.005 ? ` <small title="ราคาใน BOQ ยังไม่คูณ Factor F/ยังไม่รวม VAT">เทียบเท่าสัญญา ${fmt.money(a.boqContract)}</small>` : ''}</dd></div>
        <div><dt>บันทึกล่าสุด</dt><dd>${a.last ? `${fmt.date(a.last.date)} <small>${a.staleDays ? `${a.staleDays} วันก่อน` : 'วันนี้'}</small>` : '<small>ยังไม่มี</small>'}</dd></div>
        <div><dt>เอกสาร</dt><dd class="num">${files.length} <small>ไฟล์</small></dd></div>
        ${safe ? `<div class="kpi-safe${safe.lastLti ? ' has-lti' : ''}"><dt><a class="link" href="#/p/${encodeURIComponent(p.id)}/daily/stats" title="ทะเบียนเหตุการณ์ความปลอดภัยรายเดือน">ปลอดอุบัติเหตุ</a></dt><dd class="num">${fmt.num(safe.days, 0)} <small>วัน${safe.lastLti ? ` · นับจาก LTI ${esc(fmt.date(safe.lastLti))}` : ''}${safe.counts.near + safe.counts.first + safe.counts.prop ? ` · เหตุอื่น ${safe.counts.near + safe.counts.first + safe.counts.prop}` : ''}</small></dd></div>` : ''}
      </dl>
    </section>

    ${sched ? aheadHTML(p, items, a, att) : ''}
    ${p.geo ? `<section class="panel ov-wx" aria-live="polite"><header class="panel-head"><h2>${icon('cloud')}สภาพอากาศหน้างาน</h2><small class="muted">ข้อมูลจาก Open-Meteo</small></header><div class="ovw-body"><p class="muted">กำลังโหลดพยากรณ์…</p></div></section>` : ''}
    <div id="ov-punch-slot"></div>
    <section class="panel ov-groups">
      <header class="panel-head"><h2>ความคืบหน้าตามหมวดงาน</h2><a class="link" href="#/p/${pid}/boq${sched ? '/plan' : ''}">${sched ? 'ดูแผนงาน' : 'ดู BOQ'}</a></header>
      ${groups.length ? `<div class="gt-wrap"><table class="gtable">
        <thead><tr><th>หมวดงาน</th><th class="r">มูลค่า</th><th class="r hide-sm">สัดส่วน</th>${sched ? '<th class="r hide-sm">แผน</th>' : ''}<th>ผลงาน</th></tr></thead>
        <tbody>${groups.map((g) => `<tr>
          <td><b>${esc(g.name)}</b><small>${g.done}/${g.count} รายการเสร็จ</small></td>
          <td class="r num">${fmt.money(g.amount)}</td>
          <td class="r num hide-sm">${a.boqContract ? fmt.pct(g.amount / a.boqContract) : '–'}</td>
          ${sched ? `<td class="r num hide-sm">${g.planPct == null ? '–' : fmt.pct(g.planPct)}</td>` : ''}
          <td class="nowrap"><div class="mini"><span style="width:${Math.min(100, g.pct * 100).toFixed(1)}%"></span></div><b class="num">${fmt.pct(g.pct)}</b></td>
        </tr>`).join('')}</tbody></table></div>`
        : `<p class="muted">${['manual', 'time'].includes(p.progressMethod) ? 'โครงการนี้คิดความคืบหน้าโดยไม่ใช้ BOQ' : `ยังไม่มีรายการ BOQ — <a class="link" href="#/p/${pid}/boq">เพิ่ม BOQ</a>`}</p>`}
    </section>

    <section class="panel ov-recent">
      <header class="panel-head"><h2>บันทึกล่าสุด</h2><a class="link" href="#/p/${pid}/updates">ทั้งหมด</a></header>
      ${recent.length ? `<ol class="timeline">${recent.map((u) => `
        <li><span class="t-when">${u.week ? `สัปดาห์ที่ ${u.week}` : ''}<small>${fmt.date(u.date)}</small></span>
        <div class="t-body"><p>${esc(u.note || 'บันทึกความคืบหน้า')}</p>${u.issues ? `<p class="t-issue">${icon('alert')}${esc(u.issues)}</p>` : ''}<small>${esc(u.createdBy || '')}</small></div></li>`).join('')}</ol>`
        : `<p class="muted">ยังไม่มีบันทึก — <a class="link" href="#/p/${pid}/updates/new">บันทึกความคืบหน้าครั้งแรก</a></p>`}
    </section>

    ${subsPanel(p)}

    ${issues.length ? `<section class="panel ov-issues">
      <header class="panel-head"><h2>ปัญหาและอุปสรรคที่รายงานล่าสุด</h2></header>
      <ul class="issues">${issues.map((u) => `<li><span>${fmt.date(u.date)}</span>${esc(u.issues)}</li>`).join('')}</ul>
    </section>` : ''}

    ${teamPanelHTML(p)}

    <section class="panel ov-docs">
      <header class="panel-head"><h2>เอกสารโครงการ</h2><a class="link" href="#/p/${pid}/docs">เปิดคลังเอกสาร</a></header>
      <ul class="catlist">${(p.docCategories || []).map((c) => `<li><a href="#/p/${pid}/docs/${encodeURIComponent(c)}">${icon('folder')}<span>${esc(c)}</span><em>${catCount[c] || 0}</em></a></li>`).join('')}</ul>
    </section>
  </div>`;

  mountSCurve(el.querySelector('#scurve'), {
    plan: planSeries(p, 60, items),
    actual: actualSeries(p, items, ups, undefined, att),
    start: p.startDate, end: p.endDate,
  });
  bindTeamPanel(el, p, () => ctx.rerender?.());
  bindAhead(el, p, items, a, att);
  // 1.0.46 ลิงก์ "พรุ่งนี้เริ่มตามแผน" จากหน้าแรก → เลื่อนไปที่แผงงานตามแผน
  if (/[?&]focus=ahead\b/.test(location.hash)) {
    const sec = el.querySelector('#ov-ahead');
    if (sec) requestAnimationFrame(() => { sec.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); sec.querySelector('h2')?.setAttribute('tabindex', '-1'); sec.querySelector('h2')?.focus({ preventScroll: true }); });
  }
  el.querySelector('[data-act="setup-hide"]')?.addEventListener('click', (e) => {
    try { localStorage.setItem(SETUP_KEY(p.id), '1'); } catch { /* ไม่จำ */ }
    e.currentTarget.closest('.ov-setup')?.remove();
  });
  // 1.0.38 พยากรณ์อากาศหน้างาน 3 วัน (แบบ Raken) — เฉพาะโครงการที่ตั้งพิกัดแล้ว
  const wxBox = el.querySelector('.ov-wx .ovw-body');
  if (wxBox) {
    import('../weather.js').then(async (W) => {
      const g = W.parseGeo(p.geo);
      if (!g) { wxBox.innerHTML = '<p class="muted">พิกัดหน้างานไม่ถูกต้อง — แก้ที่ "แก้ไขโครงการ"</p>'; return; }
      const f = await W.forecast(g);
      if (!wxBox.isConnected) return;
      const WX = R.WEATHER;
      const dayName = (iso, i) => (i === 0 ? 'วันนี้' : i === 1 ? 'พรุ่งนี้' : fmt.date(iso));
      const notes = [...new Set(f.days.map((d) => d.note).filter(Boolean))];
      wxBox.innerHTML = `${f.now ? `<p class="ovw-now"><b class="num">${esc(f.now.temp)}°</b><span>ตอนนี้ ${esc(WX[f.now.key] || '')}</span></p>` : ''}
        <ul class="ovw-days">${f.days.map((d, i) => `<li class="wx-${esc(d.key)}"><b>${esc(dayName(d.date, i))}</b><span>${esc(WX[d.key] || '')}</span><span class="num">${esc(d.tmin)}–${esc(d.tmax)}°</span><small>${d.prob != null ? `ฝน ${esc(d.prob)}%` : ''}${d.rain ? ` · ${esc(d.rain)} มม.` : ''}</small></li>`).join('')}</ul>
        ${notes.length ? `<p class="ovw-note">${icon('alert')}<span>${notes.map(esc).join(' · ')}</span></p>` : ''}`;
    }).catch((e) => { if (wxBox.isConnected) wxBox.innerHTML = `<p class="muted">${esc(e.message || 'ดึงพยากรณ์อากาศไม่ได้')}</p>`; });
  }
  el.querySelector('[data-act="onepager"]')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { const m = await import('./onepager.js'); await m.printOnePager(p, a); } catch (err) { (await import('../ui.js')).toast(err.message || 'พิมพ์ไม่สำเร็จ', 'bad'); }
    b.disabled = false;
  });
  // 1.0.42 ใหม่ตั้งแต่คุณเข้ามาครั้งก่อน (หลังโหลดรายการแก้ไขงาน/ตรวจงานแล้ว ถ้ามี)
  const since = seenSince(p.id);
  const paintNew = () => { const slot = el.querySelector('#ov-new-slot'); if (slot) slot.innerHTML = newSinceHTML(p, since); slot?.querySelector('[data-new-x]')?.addEventListener('click', () => { seenMemo.set(p.id, new Date().toISOString()); slot.innerHTML = ''; }); };
  if (store.punchSupported() || store.qcSupported()) store.loadExtras(p.id).then(paintNew, paintNew); else paintNew();
  // 1.0.38 สรุปรายการแก้ไขงานบนภาพรวม · 1.0.39 รวมเป็นการ์ด "คุณภาพงานและสัญญา" (รายการแก้ไขงาน + แบบตรวจงาน + แก้ไขสัญญา) โหลดตามหลัง
  if (store.punchSupported() || store.qcSupported()) {
    store.loadExtras(p.id).then(([punch, qc, chg]) => { // 1.0.40 คำขอเดียว
      const slot = el.querySelector('#ov-punch-slot');
      if (!slot) return;
      if (!punch.length && !qc.length && !chg.length) return;
      const parts = [];
      if (punch.length) {
        const sm = R.punchSummary(punch, store.thaiNow().date);
        const ps = R.punchStats(punch);
        const pct = sm.total ? Math.round((sm.closed / sm.total) * 100) : 0;
        parts.push(`<div class="ovq-sec"><h3><a class="link" href="#/p/${pid}/punch">${icon('flag')}รายการแก้ไขงาน</a></h3>
          <div class="ovp-row"><span><b class="num">${sm.open}</b> รอแก้ไข</span><span><b class="num">${sm.fixed}</b> รอตรวจ</span><span class="${sm.overdue ? 'is-bad' : ''}"><b class="num">${sm.overdue}</b> เกินกำหนด</span><span><b class="num">${sm.closed}/${sm.total}</b> ปิดแล้ว</span></div>
          <div class="pu-bar" role="img" aria-label="ปิดแล้ว ${pct}%"><i style="width:${pct}%"></i></div>
          ${ps.fixDays != null || ps.firstPass != null ? `<p class="ovq-kpi muted">${ps.fixDays != null ? `ผู้รับจ้างแจ้งแก้เฉลี่ย <b>${fmt.num(ps.fixDays, 1)}</b> วัน` : ''}${ps.closeDays != null ? ` · ปิดได้เฉลี่ย <b>${fmt.num(ps.closeDays, 1)}</b> วัน` : ''}${ps.firstPass != null ? ` · ผ่านโดยไม่ต้องแก้ซ้ำ <b>${ps.firstPass}%</b>` : ''}</p>` : ''}</div>`);
      }
      if (qc.length) {
        const q = R.qcSummary(qc);
        const done = q.pass + q.cond + q.fail;
        parts.push(`<div class="ovq-sec"><h3><a class="link" href="#/p/${pid}/qc">${icon('check')}แบบตรวจงาน</a></h3>
          <div class="ovp-row"><span><b class="num">${q.total}</b> ครั้ง</span><span><b class="num">${q.pass + q.cond}</b> ผ่าน</span><span class="${q.fail ? 'is-bad' : ''}"><b class="num">${q.fail}</b> ไม่ผ่าน</span>${done ? `<span><b class="num">${Math.round(((q.pass + q.cond) / done) * 100)}%</b> อัตราผ่าน</span>` : ''}${q.unack ? `<span><b class="num">${q.unack}</b> รอรับทราบ</span>` : ''}</div></div>`);
      }
      if (chg.length) {
        const c = R.chgSummary(chg);
        parts.push(`<div class="ovq-sec"><h3><a class="link" href="#/p/${pid}/changes">${icon('edit')}แก้ไขสัญญา</a></h3>
          <div class="ovp-row">${(() => { const ms = fmt.moneyShort(Math.abs(c.approvedAmt)); return `<span><b class="num">${c.approvedAmt > 0 ? '+' : c.approvedAmt < 0 ? '−' : ''}${ms.v}</b> ${ms.u} งานเพิ่ม-ลดที่อนุมัติ</span>`; })()}<span><b class="num">+${c.approvedDays}</b> วันที่ขยาย</span>${c.pending ? `<span class="is-warn"><b class="num">${c.pending}</b> รอพิจารณา</span>` : ''}${c.toApply ? `<span class="is-bad"><b class="num">${c.toApply}</b> ยังไม่ปรับเข้าสัญญา</span>` : ''}</div></div>`);
      }
      slot.outerHTML = `<section class="panel ov-punch ov-quality"><header class="panel-head"><h2>คุณภาพงานและสัญญา</h2></header><div class="ovq-wrap">${parts.join('')}</div></section>`;
    }).catch(() => {});
  }
}

/** 1.0.39 ทางลัดงานประจำของโครงการตามบทบาท (แนวคิดจาก Project Home ของ Autodesk Construction Cloud) */
/** 1.0.42 "ใหม่ตั้งแต่คุณเข้ามาครั้งก่อน" (แนวคิด Slack/Notion/Figma) — เวลาเข้ามาครั้งก่อนเก็บในเครื่องนี้ต่อผู้ใช้ต่อโครงการ
 *  ครั้งแรกที่เปิดโครงการในรอบนี้จำเวลาเดิมไว้ แล้วบันทึกเวลาปัจจุบัน (เปิดซ้ำในรอบเดียวกันยังเห็นรายการเดิมจนกดปิด) */
const seenMemo = new Map();
function seenSince(pid) {
  if (seenMemo.has(pid)) return seenMemo.get(pid);
  const k = `pt.seen.${String(store.me?.email || '').toLowerCase()}.${pid}`;
  let last = '';
  try { last = localStorage.getItem(k) || ''; localStorage.setItem(k, new Date().toISOString()); } catch { /* ไม่มีที่เก็บ */ }
  seenMemo.set(pid, last);
  return last;
}
function newSinceHTML(p, since) {
  if (!since) return '';
  const me = store.me || {};
  const mine = (x) => x.who && (x.who === me.name || x.who === me.email);
  const list = store.activity({ pid: p.id, days: 60 }).filter((x) => String(x.at) > since && !mine(x));
  if (!list.length) return '';
  return `<section class="panel ov-new" aria-label="ใหม่ตั้งแต่คุณเข้ามาครั้งก่อน">
    <header class="panel-head"><h2>${icon('bell')}ใหม่ตั้งแต่คุณเข้ามาครั้งก่อน <small class="muted">${esc(fmt.dateTime(since))}</small></h2>
      <button type="button" class="btn btn-sm btn-ghost" data-new-x aria-label="ปิด (ดูแล้ว)">${icon('x')}</button></header>
    <ul class="ov-new-list">${list.slice(0, 5).map((x) => `<li class="${x.tone ? `ac-${x.tone}` : ''}"><a href="${esc(x.href || `#/p/${encodeURIComponent(p.id)}`)}">${icon(x.icon)}<span>${x.who ? `<b>${esc(x.who)}</b> ` : ''}${esc(x.text)}</span><small class="muted">${esc(fmt.dateTime(x.at))}</small></a></li>`).join('')}</ul>
    ${list.length > 5 ? `<a class="link ov-new-all" href="#/activity/${encodeURIComponent(p.id)}">ดูทั้งหมด ${list.length} รายการ</a>` : ''}
  </section>`;
}

/** 1.0.45 สรุปสถานะโครงการเป็นข้อความสั้น */
export function projectText(p, a, timePct = timeFraction(p, todayISO()), safe = (() => { const ds = store.data.daily.filter((d) => d.projectId === p.id); return ds.length ? R.safeDays(p, ds, todayISO()) : null; })()) {
  const L = [`${p.code ? `${p.code} ` : ''}${p.name}`, `สถานะ ณ ${fmt.dateLong(todayISO())}`];
  if (a && a.actual != null) L.push(`ผลงาน ${fmt.pct(a.actual)}${a.plan != null ? ` · แผน ${fmt.pct(a.plan)}` : ''}${a.diff != null && a.plan != null ? (Math.abs(a.diff) < 0.05 ? ' (ตามแผน)' : ` (${a.diff > 0 ? 'เร็วกว่าแผน' : 'ช้ากว่าแผน'} ${Math.abs(a.diff).toFixed(1)}%)`) : ''}`);
  if (timePct != null) L.push(`เวลาผ่านไป ${fmt.pct(timePct)}${p.endDate ? ` · สิ้นสุดสัญญา ${fmt.date(p.endDate)}` : ''}`);
  const pend = store.subsOf(p.id).filter((x) => x.status === 'pending').length;
  if (pend) L.push(`เรื่องรอพิจารณา ${pend} เรื่อง`);
  const pl = store.punchCache?.get(p.id);
  if (pl) { const open = pl.filter((r) => r.status !== 'closed').length; if (open) L.push(`รายการแก้ไขงานค้าง ${open} รายการ`); }
  if (safe) L.push(`ปลอดอุบัติเหตุ ${fmt.num(safe.days, 0)} วัน`);
  if (a?.last) L.push(`บันทึกความคืบหน้าล่าสุด ${fmt.date(a.last.date)}`);
  L.push(`ดูรายละเอียด: ${location.origin}${location.pathname}#/p/${encodeURIComponent(p.id)}`);
  return L.join('\n');
}
function quickHTML(p) {
  const pid = encodeURIComponent(p.id);
  const today = store.thaiNow().date;
  const xs = [];
  if (store.canWriteDaily(p, '')) xs.push([`#/p/${pid}/daily/${today}/edit`, 'clipboard', 'รายงานวันนี้']);
  else if (store.canWriteDaily(p, 'contractor')) xs.push([`#/p/${pid}/daily/c/${today}/edit`, 'clipboard', 'Daily Report วันนี้']);
  if (store.can(p, 'recordProgress')) xs.push([`#/p/${pid}/updates/new`, 'chart', 'บันทึกความคืบหน้า']);
  if (store.punchSupported() && store.canPunchInspect(p.id)) xs.push([`#/p/${pid}/punch/new`, 'flag', 'จดรายการแก้ไข']);
  if (store.qcSupported() && store.canPunchInspect(p.id)) xs.push([`#/p/${pid}/qc/new`, 'check', 'เริ่มตรวจงาน']);
  if (store.can(p, 'submit')) xs.push([`#/p/${pid}/subs/new`, 'send', 'ส่งเรื่องขออนุมัติ']);
  if (store.canSeeWeekly?.(p.id)) xs.push([`#/p/${pid}/weekly`, 'print', 'รายงานสัปดาห์']);
  const one = store.canSeeWeekly?.(p.id) ? `<button type="button" class="ovq-a" data-act="onepager" title="สรุปโครงการหน้าเดียวสำหรับประชุมผู้บริหาร — บันทึกเป็น PDF ได้">${icon('file')}<span>สรุป 1 หน้า</span></button>` : '';
  if (xs.length + (one ? 1 : 0) < 2) return '';
  return `<nav class="ov-quick" aria-label="ทางลัดของโครงการ">${xs.slice(0, 6).map(([h, ic, l]) => `<a class="ovq-a" href="${h}">${icon(ic)}<span>${l}</span></a>`).join('')}${one}</nav>`;
}

/**
 * 1.0.38 เช็กลิสต์เตรียมโครงการ (แนวคิดจาก Asana/Stripe onboarding) — เฉพาะผู้แก้ข้อมูลโครงการได้ · ซ่อนเมื่อครบหรือกดซ่อน
 */
const SETUP_KEY = (pid) => `pt.setup.hide:${pid}`;
export function setupSteps(p) {
  const pid = encodeURIComponent(p.id);
  const roles = new Set(R.members(p).map((m) => m.role));
  return [
    ['dates', 'วันเริ่มและสิ้นสุดสัญญา', !!(p.startDate && p.endDate), `#/p/${pid}/settings`, 'ใช้คำนวณแผนงาน เวลาที่ผ่านไป และวันที่ต้องรายงาน'],
    ['value', 'มูลค่าสัญญา', +p.contractValue > 0, `#/p/${pid}/settings`, 'ใช้คิดผลงานเป็นเงินและงวดงาน'],
    ['boq', 'รายการ BOQ', store.boqOf(p.id).length > 0, `#/p/${pid}/boq`, 'นำเข้าจาก Excel/PDF ได้'],
    ['team', 'สมาชิก: ผู้ควบคุมงาน และผู้รับจ้าง', roles.has('supervisor') && roles.has('contractor'), `#/p/${pid}/members`, 'ผู้รับจ้างส่งเรื่อง/รายงานเองได้ ผู้ควบคุมงานพิจารณา'],
    ['geo', 'พิกัดหน้างาน', !!p.geo, `#/p/${pid}/settings`, 'ใช้ดึงสภาพอากาศอัตโนมัติและพยากรณ์ 3 วัน'],
    ['daily', 'รายงานประจำวันฉบับแรก', store.dailyOf(p.id, '*').length > 0, `#/p/${pid}/daily/new`, 'กด C ในแท็บรายงานประจำวันเพื่อเริ่ม'],
  ];
}
function setupHTML(p) {
  if (!store.can(p, 'editProject') || p.status === 'closed') return '';
  try { if (localStorage.getItem(SETUP_KEY(p.id))) return ''; } catch { /* ไม่มีที่เก็บ */ }
  const steps = setupSteps(p);
  const done = steps.filter((x) => x[2]).length;
  // แสดงเมื่อขั้นหลัก (สัญญา มูลค่า BOQ ทีมงาน) ยังไม่ครบ — โครงการที่ใช้งานอยู่แล้วไม่ถูกรบกวนด้วยขั้นเสริม (พิกัด)
  if (done === steps.length || steps.slice(0, 4).every((x) => x[2])) return '';
  return `<section class="panel ov-setup" aria-labelledby="ovs-h">
    <header class="panel-head"><h2 id="ovs-h">${icon('check')}เตรียมโครงการให้พร้อม <span class="muted">${done}/${steps.length}</span></h2><button type="button" class="btn btn-sm btn-ghost" data-act="setup-hide">ซ่อน</button></header>
    <div class="pu-bar" role="img" aria-label="ทำแล้ว ${done} จาก ${steps.length}"><i style="width:${Math.round((done / steps.length) * 100)}%"></i></div>
    <ol class="ovs-list">${steps.map(([k, label, ok, href, hint]) => `<li class="${ok ? 'is-done' : ''}">${ok ? `${icon('check')}<span><b>${esc(label)}</b></span>` : `<a href="${href}">${icon('chevR')}<span><b>${esc(label)}</b><small>${esc(hint)}</small></span></a>`}</li>`).join('')}</ol>
  </section>`;
}

/** เรื่องขออนุมัติที่รอพิจารณา และสถานะเอกสารที่ต้องส่ง */
function subsPanel(p) {
  if (store.legacy) return '';
  const pid = encodeURIComponent(p.id);
  const me = store.me;
  const now = new Date().toISOString();
  const subs = store.subsOf(p.id);
  const pending = subs.filter((s) => s.status === 'pending')
    .map((sub) => ({ sub, sla: R.subSla(sub, p, store.settings, now), mine: R.currentApprovers(sub, p).includes(me.email) }))
    .sort((a, b) => b.sla.age - a.sla.age);
  const reqs = store.reqsOf(p.id);
  const today = now.slice(0, 10);
  const rs = reqs.map((r) => R.reqStatus(r, p, subs, today));
  const done = rs.filter((x) => x.state === 'approved').length;
  const overdue = rs.filter((x) => x.overdueDays > 0).length;
  if (!subs.length && !reqs.length) return '';
  return `<section class="panel panel-flush ov-subs">
    <header class="panel-head pad-x"><h2>เรื่องขออนุมัติที่รอพิจารณา</h2><a class="link" href="#/p/${pid}/subs">ทั้งหมด ${subs.length} เรื่อง</a></header>
    ${pending.length ? `<ul class="sublist sublist-compact">${pending.slice(0, 4).map((x) => subRow(p, x)).join('')}</ul>${pending.length > 4 ? `<p class="pad-x hint">และอีก ${pending.length - 4} เรื่อง</p>` : ''}`
      : `<p class="ok-note pad">${icon('check')}ไม่มีเรื่องค้างพิจารณา</p>`}
    ${reqs.length ? `<a class="req-strip" href="#/p/${pid}/subs/required">${icon('clipboard')}<span>เอกสารที่ต้องส่งตามสัญญา: ผ่านแล้ว <b>${done}</b>/${reqs.length}</span>${overdue ? `<span class="chip chip-bad">เลยกำหนด ${overdue}</span>` : ''}${icon('chevR')}</a>` : ''}
  </section>`;
}
