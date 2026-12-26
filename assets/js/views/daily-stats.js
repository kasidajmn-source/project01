// 1.0.37 สถิติรายงานประจำวัน (แนวคิดจาก Raken): คนงานรายวัน · ประเภทช่าง · วันฝนตก/หยุดงาน (หลักฐานขอขยายเวลา)
// · ความครบถ้วนของรายงานทั้งโครงการ (แบบตารางกิจกรรมของ GitHub) · ส่งออก Excel รายเดือน
import { store } from '../store.js';
import { esc, icon, fmt, toast, setBusy, shareText } from '../ui.js';
import { rangeStats, shiftMonth, monthEnd, addDays } from '../dstats.js';

const R = globalThis.PTRules;
const STATE = { rec: 'บันทึกแล้ว', rain: 'บันทึกแล้ว · ฝนตก', stop: 'หยุดงาน', miss: 'ไม่ได้บันทึก', off: 'นอกช่วงสัญญา/ยังไม่ถึง' };
const DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

/** คีย์เชื่อมเหตุ ↔ รายการมาตรการป้องกัน (ตรงกับบรรทัดแรกที่หน้าต่างแจ้งเหตุใส่ให้) */
export const incKey = (e) => `จากเหตุ ${R.INCIDENT[e.type] || ''} วันที่ ${fmt.date(e.date)} เวลา ${e.time || ''} น.`;

export function renderDailyStats(el, ctx, kind, month, h) {
  const { p } = ctx;
  const today = store.thaiNow().date;
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : today.slice(0, 7);
  const list = store.dailyOf(p.id, kind);
  const range = { start: p.startDate || (list.length ? list[list.length - 1].date : today), end: p.endDate ? addDays(p.endDate, 60) : '', today };
  const from = `${m}-01`;
  const to = monthEnd(m);
  const s = rangeStats(list, from, to, range);
  const base = h.baseOf(p, kind);
  const statsUrl = (mm) => `${base}/stats/${mm}`;
  const mLabel = fmt.dateLong(from).replace(/^\d+\s*/, '');
  // 1.0.45 ปลอดอุบัติเหตุ (รายงานทุกชนิดของโครงการ) · เหตุในเดือนนี้
  const pAll = store.data.daily.filter((d) => d.projectId === p.id);
  const safe = pAll.length ? R.safeDays(p, pAll, today) : null;
  // 1.0.46 ทะเบียนเหตุของเดือน (นับเหตุแต่ละครั้ง ไม่ใช่จำนวนวัน)
  const inc = R.incidentLog ? R.incidentLog(pAll, from, to) : { list: [], counts: {} };
  const mInc = inc.list.length;
  const incBase = (k) => h.baseOf(p, k);
  const manHours = Math.round((s.manDays || 0) * 8);
  // วันที่มีประชุมความปลอดภัยก่อนเริ่มงาน (จากรายการตรวจ "Toolbox Talk" ในช่องความปลอดภัย ของรายงานใดก็ได้)
  const tbm = new Set(pAll.filter((d) => d.date >= from && d.date <= to && /Toolbox Talk|ประชุมความปลอดภัย/i.test(String(d.safety || ''))).map((d) => d.date)).size;
  const workDays = new Set(pAll.filter((d) => d.date >= from && d.date <= to).map((d) => d.date)).size;

  // กราฟแท่งคนงานรายวัน (ชุดเดียว — ไม่มีคำอธิบายสี · ชี้ที่แท่งเห็นตัวเลข)
  const W = 640, H = 170, top = 14, bot = 22, left = 30;
  const n = s.days.length;
  const bw = (W - left) / n;
  const ymax = Math.max(5, Math.ceil(s.maxMen / 5) * 5);
  const y = (v) => H - bot - (v / ymax) * (H - top - bot);
  const grid = [0, ymax / 2, ymax].map((v) => `<line x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="ds-grid"/><text x="${left - 6}" y="${y(v) + 4}" class="ds-ax" text-anchor="end">${Math.round(v)}</text>`).join('');
  const bars = s.days.map((x, i) => {
    const bx = left + i * bw + 1;
    const w = Math.max(2, bw - 2);
    const tip = `${fmt.date(x.iso)} — ${x.d ? `คนงาน ${x.men} คน${x.d.stoppage?.stopped ? ' · หยุดงาน' : ''}` : STATE[x.state]}`;
    const hgt = x.men ? Math.max(2, H - bot - y(x.men)) : 0;
    const r = Math.min(4, w / 2, hgt);
    const bar = hgt ? `<path class="ds-bar ${x.d?.stoppage?.stopped ? 'is-stop' : ''}" d="M${bx},${H - bot} v${-(hgt - r)} q0,${-r} ${r},${-r} h${w - 2 * r} q${r},0 ${r},${r} v${hgt - r} z"/>` : (x.d ? `<rect class="ds-zero" x="${bx}" y="${H - bot - 2}" width="${w}" height="2"/>` : '');
    const lab = (i === 0 || (i + 1) % 5 === 0) ? `<text x="${bx + w / 2}" y="${H - 6}" class="ds-ax" text-anchor="middle">${i + 1}</text>` : '';
    return `<g class="ds-col"><rect class="ds-hit" x="${left + i * bw}" y="${top}" width="${bw}" height="${H - top - bot}"/>${bar}${lab}<title>${esc(tip)}</title></g>`;
  }).join('');

  // ความครบถ้วนทั้งโครงการ: สัปดาห์ละคอลัมน์ (จันทร์–อาทิตย์) ย้อนหลังสูงสุด 53 สัปดาห์
  const hmEnd = today;
  let hmStart = range.start && range.start > addDays(today, -370) ? range.start : addDays(today, -370);
  const dow0 = (new Date(`${hmStart}T00:00:00Z`).getUTCDay() + 6) % 7;
  hmStart = addDays(hmStart, -dow0);
  const all = rangeStats(list, hmStart, hmEnd, range);
  const counts = { rec: 0, rain: 0, stop: 0, miss: 0 };
  all.days.forEach((x) => { if (counts[x.state] != null) counts[x.state]++; });
  const cells = all.days.map((x) => `<i class="hm-${x.state}" data-iso="${x.iso}" title="${esc(fmt.dateLong(x.iso))} — ${esc(STATE[x.state])}${x.d ? ` · คนงาน ${x.men} คน` : ''}"></i>`).join('');

  el.innerHTML = `${h.kindTabs(p, kind)}
  <div class="toolbar ds-bar">
    <a class="btn btn-ghost" href="${base}">${icon('chevL')}รายงานทั้งหมด</a>
    <div class="ds-month" role="group" aria-label="เลือกเดือน">
      <a class="icon-btn" href="${statsUrl(shiftMonth(m, -1))}" aria-label="เดือนก่อนหน้า">${icon('chevL')}</a>
      <input type="month" value="${m}" max="${today.slice(0, 7)}" aria-label="เดือน">
      <a class="icon-btn ${m >= today.slice(0, 7) ? 'is-disabled' : ''}" href="${m >= today.slice(0, 7) ? '#' : statsUrl(shiftMonth(m, 1))}" aria-label="เดือนถัดไป" ${m >= today.slice(0, 7) ? 'aria-disabled="true" tabindex="-1"' : ''}>${icon('chevR')}</a>
    </div>
    <button type="button" class="btn" data-act="print" ${s.recorded ? '' : 'disabled'}>${icon('print')}พิมพ์สรุปเดือนนี้</button>
    <button type="button" class="btn" data-act="xlsx" ${s.recorded ? '' : 'disabled'}>${icon('download')}ส่งออก Excel เดือนนี้</button>
  </div>
  <h2 class="ds-h">สถิติ${esc(h.K.short)} ${esc(mLabel)}</h2>
  <section class="panel ds-tiles" aria-label="สรุปเดือนนี้">
    <div><span>บันทึกแล้ว</span><b class="num">${s.recorded}<small>/${s.due} วัน</small></b><em>${s.missing ? `ขาด ${s.missing} วัน` : s.due ? 'ครบทุกวัน' : '–'}</em></div>
    <div><span>คนงานเฉลี่ย</span><b class="num">${fmt.num(s.avgMen)}<small> คน/วัน</small></b><em>สูงสุด ${s.maxMen} คน</em></div>
    <div><span>แรงงานรวม</span><b class="num">${fmt.num(s.manDays)}<small> คน-วัน</small></b><em>${s.trades.length} ประเภทช่าง</em></div>
    <div><span>วันฝนตก</span><b class="num">${s.rainDays}<small> วัน</small></b><em>${s.rainMmDays ? `ฝนรวม ${fmt.num(s.rainMm)} มม.` : 'ช่วงเช้าหรือบ่าย'}</em></div>
    <div class="${s.stopDays ? 'is-warn' : ''}"><span>วันหยุดงาน</span><b class="num">${s.stopDays}<small> วัน</small></b><em>${s.stopHours ? `รวม ${fmt.num(s.stopHours)} ชม.` : '–'}</em></div>
    ${safe ? `<div class="${mInc ? 'is-warn' : ''}"><span>ปลอดอุบัติเหตุ</span><b class="num">${fmt.num(safe.days, 0)}<small> วัน</small></b><em>${mInc ? `เดือนนี้มีเหตุ ${mInc} ครั้ง` : safe.lastLti ? `นับจาก LTI ${fmt.date(safe.lastLti)}` : 'เดือนนี้ไม่มีเหตุ'}</em></div>` : ''}
  </section>
  <div class="ds-grid2">
    <section class="panel">
      <h3 class="ds-sh">จำนวนคนงานรายวัน</h3>
      ${s.recorded ? `<svg class="ds-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="จำนวนคนงานรายวัน ${esc(mLabel)} เฉลี่ย ${s.avgMen} คน สูงสุด ${s.maxMen} คน">${grid}${bars}</svg>
      <p class="muted ds-note">ชี้ที่แท่งเพื่อดูจำนวน · แท่งสีส้ม = วันที่มีการหยุดงาน</p>` : '<p class="muted">ยังไม่มีรายงานในเดือนนี้</p>'}
    </section>
    <section class="panel">
      <h3 class="ds-sh">แรงงานตามประเภทช่าง (คน-วัน)</h3>
      ${s.trades.length ? `<ul class="ds-trades">${s.trades.slice(0, 8).map(([t, v]) => `<li><span>${esc(t)}</span><span class="ds-tbar"><i style="width:${Math.max(2, (v / s.trades[0][1]) * 100).toFixed(1)}%"></i></span><b class="num">${fmt.num(v)}</b></li>`).join('')}</ul>
      ${s.trades.length > 8 ? `<p class="muted ds-note">และอีก ${s.trades.length - 8} ประเภท (ดูทั้งหมดในไฟล์ Excel)</p>` : ''}` : '<p class="muted">ยังไม่มีข้อมูลผู้ปฏิบัติงาน</p>'}
    </section>
  </div>
  <section class="panel">
    <h3 class="ds-sh">วันที่ฝนตกหรือหยุดงาน <small class="muted">ใช้ประกอบการพิจารณาขยายเวลา/งดหรือลดค่าปรับ</small></h3>
    ${s.events.length ? `<div class="table-wrap"><table class="hist ds-ev"><thead><tr><th>วันที่</th><th>สภาพอากาศ</th><th>หยุดงาน</th><th>สาเหตุ/ปัญหา</th></tr></thead><tbody>
      ${s.events.map((d) => `<tr><td class="nowrap"><a class="link" href="${base}/${d.date}">${esc(fmt.date(d.date))}</a></td><td>${esc(h.weatherText(d))}</td><td class="nowrap">${d.stoppage?.stopped ? `<span class="t-issue">${icon('alert')}${d.stoppage.hours ? `${esc(d.stoppage.hours)} ชม.` : 'หยุด'}</span>` : '–'}</td><td class="c-note">${esc(d.stoppage?.reason || d.problems || '') || '<span class="muted">–</span>'}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">ไม่มีวันฝนตกหรือหยุดงานในเดือนนี้</p>'}
  </section>
  <section class="panel ds-safety" id="ds-safety">
    <h3 class="ds-sh ds-sh-row">เหตุการณ์ด้านความปลอดภัย <small class="muted">ทุกรายงานของโครงการ · นับเหตุแต่ละครั้งที่บันทึก</small><button type="button" class="btn btn-sm btn-ghost" data-act="ds-share" title="ส่งสรุปความปลอดภัยของเดือนเข้ากลุ่ม LINE/แอปอื่น">${icon('share')}ส่งต่อ</button></h3>
    <ul class="ds-inc-counts">${Object.keys(R.INCIDENT).map((k) => `<li class="ds-ic-${k} ${inc.counts[k] ? 'has' : ''}"><span>${esc(R.INCIDENT[k])}</span><b class="num">${inc.counts[k] || 0}</b></li>`).join('')}
      ${manHours ? `<li class="ds-ic-mh"><span>ชั่วโมงทำงานโดยประมาณ</span><b class="num">${fmt.num(manHours, 0)}</b><em>คน-วัน × 8 ชม.</em></li>` : ''}
      ${workDays ? `<li class="ds-ic-tbm"><span>ประชุมความปลอดภัยก่อนเริ่มงาน</span><b class="num">${tbm}<small> / ${workDays} วัน</small></b><em>จากรายการตรวจ "Toolbox Talk"</em></li>` : ''}</ul>
    ${inc.list.length ? `<div class="table-wrap"><table class="hist ds-inc"><thead><tr><th>วันที่</th><th>เวลา</th><th>ชนิด</th><th>รายละเอียด</th><th>บันทึกใน</th><th>มาตรการป้องกัน</th></tr></thead><tbody>
      ${inc.list.map((e) => `<tr><td class="nowrap di-d"><a class="link" href="${incBase(e.kind)}/${e.date}">${esc(fmt.date(e.date))}</a></td><td class="nowrap num di-t">${esc(e.time ? `${e.time} น.` : '–')}</td><td class="nowrap di-k"><span class="dy-inc-tag ${R.INCIDENT_ALERT[e.type] ? 'is-bad' : 'is-warn'}">${icon('alert')}${esc(R.INCIDENT[e.type])}</span></td><td class="c-note di-x">${esc(e.text.slice(0, 300))}</td><td class="nowrap muted small di-s">${e.also != null ? 'ทั้งสองรายงาน' : e.kind === 'contractor' ? 'Daily Report ผู้รับจ้าง' : 'รายงานผู้ควบคุมงาน'}</td><td class="di-m" data-inc="${esc(incKey(e))}"><span class="muted">–</span></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">เดือนนี้ไม่มีเหตุการณ์ด้านความปลอดภัยที่บันทึกไว้</p>'}
  </section>
  <section class="panel">
    <h3 class="ds-sh">ความครบถ้วนของรายงาน <small class="muted">ย้อนหลัง ${Math.ceil(all.days.length / 7)} สัปดาห์ · บันทึกแล้ว ${all.pct}% ของวันที่ต้องบันทึก</small></h3>
    <div class="hm-wrap"><div class="hm-dow" aria-hidden="true">${[1, 3, 5].map((i) => `<span style="grid-row:${i + 1}">${DOW[(i + 1) % 7]}</span>`).join('')}</div>
      <div class="hm" role="img" aria-label="ความครบถ้วนของรายงาน: บันทึกแล้ว ${counts.rec + counts.rain + counts.stop} วัน (ฝนตก ${counts.rain} วัน หยุดงาน ${counts.stop} วัน) ไม่ได้บันทึก ${counts.miss} วัน">${cells}</div></div>
    <ul class="hm-legend">${['rec', 'rain', 'stop', 'miss', 'off'].map((k) => `<li><i class="hm-${k}"></i>${STATE[k]}${counts[k] != null ? ` <b class="num">${counts[k]}</b>` : ''}</li>`).join('')}</ul>
  </section>`;

  // 1.0.46 มาตรการป้องกัน: รายการแก้ไขงานที่สร้างจากหน้าต่าง "แจ้งเหตุแล้ว" (บรรทัดแรกของรายละเอียด = เหตุนั้น)
  if (inc.list.length && store.punchSupported?.()) {
    store.punchLoad(p.id).then((pl) => {
      const by = new Map();
      for (const r of pl || []) { const k = String(r.note || '').split('\n')[0].trim(); if (k.startsWith('จากเหตุ ')) (by.get(k) || by.set(k, []).get(k)).push(r); }
      const canMake = store.canPunchInspect?.(p.id);
      el.querySelectorAll('#ds-safety [data-inc]').forEach((td, i) => {
        const xs = by.get(td.dataset.inc) || [];
        if (xs.length) td.innerHTML = xs.map((r) => `<a class="link" href="#/p/${encodeURIComponent(p.id)}/punch/${encodeURIComponent(r.id)}">#${esc(r.no || '')}</a> <span class="chip chip-${r.status === 'closed' ? 'ok' : r.status === 'fixed' ? 'done' : 'warn'}">${esc(R.PUNCH_STATUS[r.status] || '')}</span>`).join('<br>');
        else if (canMake && inc.list[i]) {
          // ผู้ตรวจ: ยังไม่มีมาตรการ → สร้างจากเหตุนี้ (เชื่อมกับทะเบียนอัตโนมัติ)
          td.innerHTML = `<button type="button" class="btn btn-sm btn-ghost" data-mk="${i}">${icon('flag')}สร้างมาตรการ</button>`;
          td.querySelector('[data-mk]').addEventListener('click', async () => {
            const e = inc.list[i];
            const what = String(e.text || '').split(' · ผู้บาดเจ็บ/ความเสียหาย:')[0].split(' · ดำเนินการ:')[0];
            const act = (/ · ดำเนินการ: (.*)$/.exec(e.text || '') || [])[1] || '';
            const { setCorrectivePrefill } = await import('./incident.js');
            setCorrectivePrefill({ type: e.type, what, act, time: e.time }, e.date);
            location.hash = `#/p/${encodeURIComponent(p.id)}/punch/new`;
          });
        }
      });
    }).catch(() => {});
  }
  // 1.0.46 สรุปความปลอดภัยของเดือน (ข้อความล้วน) สำหรับกลุ่ม LINE
  el.querySelector('[data-act="ds-share"]')?.addEventListener('click', () => {
    const L = [`สรุปความปลอดภัย ${mLabel}`, `โครงการ ${p.code ? `${p.code} ` : ''}${p.name}`];
    if (safe) L.push(`ปลอดอุบัติเหตุ ${fmt.num(safe.days, 0)} วัน`);
    L.push(Object.keys(R.INCIDENT).map((k) => `${R.INCIDENT[k]} ${inc.counts[k] || 0}`).join(' · '));
    if (workDays) L.push(`ประชุมความปลอดภัยก่อนเริ่มงาน ${tbm}/${workDays} วัน`);
    if (inc.list.length) { L.push(''); inc.list.slice(0, 20).forEach((e) => L.push(`• ${fmt.date(e.date)}${e.time ? ` ${e.time} น.` : ''} ${R.INCIDENT[e.type]} — ${String(e.text || '').slice(0, 120)}`)); }
    else L.push('เดือนนี้ไม่มีเหตุการณ์ด้านความปลอดภัย');
    shareText({ title: 'สรุปความปลอดภัย', text: L.join('\n') });
  });
  el.querySelector('.ds-month input')?.addEventListener('change', (e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) location.hash = statsUrl(e.target.value); });
  el.querySelector('.hm')?.addEventListener('click', (e) => {
    const iso = e.target?.dataset?.iso;
    if (!iso) return;
    if (store.dailyAt(p.id, iso, kind)) location.hash = `${base}/${iso}`;
    else location.hash = statsUrl(iso.slice(0, 7));
  });
  // 1.0.38 พิมพ์ "สรุปรายงานประจำวันประจำเดือน" (บันทึกเป็น PDF ได้) — แนบประกอบการขอขยายเวลา/รายงานผู้บริหาร
  el.querySelector('[data-act="print"]')?.addEventListener('click', async () => {
    const { printHtml } = await import('../printhtml.js');
    const max = Math.max(1, s.maxMen);
    const bars = s.days.map((x) => `<td class="b" title="${esc(x.iso)}"><i style="height:${x.men ? Math.max(2, Math.round((x.men / max) * 60)) : 0}px;background:${x.d?.stoppage?.stopped ? '#D9822B' : '#1D4F91'}"></i><span>${+x.iso.slice(8)}</span></td>`).join('');
    const ev = s.events.map((d) => `<tr><td class="c">${esc(fmt.date(d.date))}</td><td>${esc(h.weatherText(d))}</td><td class="c">${d.stoppage?.stopped ? esc(`${d.stoppage.hours || ''} ชม.`) : '–'}</td><td>${esc(d.stoppage?.reason || d.problems || '')}</td></tr>`).join('');
    const days = s.days.filter((x) => x.state !== 'off').map((x) => `<tr><td class="c">${esc(fmt.date(x.iso))}</td><td>${x.d ? esc(h.weatherText(x.d)) : '<i>ไม่ได้บันทึก</i>'}</td><td class="c">${x.d ? x.men : ''}</td><td class="c">${x.d?.stoppage?.stopped ? esc(`${x.d.stoppage.hours || ''} ชม.`) : ''}</td></tr>`).join('');
    const html = `<style>.ms{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:13.5px;color:#000}.ms h1{font-size:18px;margin:0 0 2px}.ms h2{font-size:15px;margin:16px 0 6px}.ms p{margin:0 0 8px}.ms table{width:100%;border-collapse:collapse}.ms th,.ms td{border:1px solid #555;padding:4px 6px;vertical-align:top}.ms th{background:#eee}.ms .c{text-align:center;white-space:nowrap}.ms .k td{width:20%}.ms .k b{font-size:18px}.ms .bars{border:0;table-layout:fixed}.ms .bars td{border:0;padding:0 1px;vertical-align:bottom;text-align:center;font-size:9px}.ms .bars i{display:block;width:100%}.ms .sig{margin-top:28px;display:flex;justify-content:space-between}.ms .sig div{width:45%;text-align:center}</style>
      <div class="ms"><h1>สรุป${esc(h.K.short)}ประจำเดือน ${esc(mLabel)}</h1><p>โครงการ ${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}${p.contractor ? ` · ผู้รับจ้าง ${esc(p.contractor)}` : ''}</p>
      <table class="k"><tr><td>บันทึกแล้ว<br><b>${s.recorded}/${s.due}</b> วัน</td><td>คนงานเฉลี่ย<br><b>${esc(fmt.num(s.avgMen))}</b> คน/วัน (สูงสุด ${s.maxMen})</td><td>แรงงานรวม<br><b>${esc(fmt.num(s.manDays))}</b> คน-วัน</td><td>วันฝนตก<br><b>${s.rainDays}</b> วัน${s.rainMmDays ? ` (${esc(fmt.num(s.rainMm))} มม.)` : ''}</td><td>วันหยุดงาน<br><b>${s.stopDays}</b> วัน${s.stopHours ? ` (${esc(fmt.num(s.stopHours))} ชม.)` : ''}</td></tr></table>
      <h2>จำนวนคนงานรายวัน</h2><table class="bars"><tr>${bars}</tr></table>
      ${ev ? `<h2>วันที่ฝนตกหรือหยุดงาน</h2><table><thead><tr><th>วันที่</th><th>สภาพอากาศ</th><th>หยุดงาน</th><th>สาเหตุ/ปัญหา</th></tr></thead><tbody>${ev}</tbody></table>` : ''}
      ${s.trades.length ? `<h2>แรงงานตามประเภทช่าง (คน-วัน)</h2><table><tbody>${s.trades.map(([t, v]) => `<tr><td>${esc(t)}</td><td class="c">${esc(fmt.num(v))}</td></tr>`).join('')}</tbody></table>` : ''}
      <h2>เหตุการณ์ด้านความปลอดภัย</h2><table class="k"><tr>${Object.keys(R.INCIDENT).map((k) => `<td>${esc(R.INCIDENT[k])}<br><b>${inc.counts[k] || 0}</b> ครั้ง</td>`).join('')}${manHours ? `<td>ชั่วโมงทำงานโดยประมาณ<br><b>${esc(fmt.num(manHours, 0))}</b> ชม.</td>` : ''}${workDays ? `<td>ประชุมความปลอดภัยก่อนเริ่มงาน<br><b>${tbm}</b> / ${workDays} วัน</td>` : ''}</tr></table>
      ${inc.list.length ? `<table style="margin-top:6px"><thead><tr><th>วันที่</th><th>เวลา</th><th>ชนิด</th><th>รายละเอียด</th></tr></thead><tbody>${inc.list.map((e) => `<tr><td class="c">${esc(fmt.date(e.date))}</td><td class="c">${esc(e.time || '–')}</td><td>${esc(R.INCIDENT[e.type])}</td><td>${esc(e.text)}</td></tr>`).join('')}</tbody></table>` : '<p>ไม่มีเหตุการณ์ด้านความปลอดภัยในเดือนนี้</p>'}
      <h2>รายวัน</h2><table><thead><tr><th>วันที่</th><th>สภาพอากาศ</th><th>คนงาน (คน)</th><th>หยุดงาน</th></tr></thead><tbody>${days}</tbody></table>
      <div class="sig"><div>ลงชื่อ ......................................<br>ผู้ควบคุมงาน</div><div>ลงชื่อ ......................................<br>ผู้รับรอง</div></div></div>`;
    printHtml(html, `สรุปรายงานประจำวัน ${p.code || p.name} ${m}`);
  });
  el.querySelector('[data-act="xlsx"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสร้างไฟล์…');
    try {
      const { exportWorkbook } = await import('../excel.js');
      const rowsOf = (arr, kName, vName) => (arr || []).map((r) => `${r[kName] || ''} ${r[vName] || ''}`.trim()).filter(Boolean).join(', ');
      const daily = [['วันที่', 'อากาศเช้า', 'อากาศบ่าย', 'กลางคืน', 'PM2.5', 'ฝน (มม.)', 'เวลาทำงาน', 'คนงานรวม (คน)', 'ผู้ปฏิบัติงาน', 'เครื่องจักร', 'งานที่ดำเนินการ', 'หยุดงาน (ชม.)', 'สาเหตุที่หยุดงาน', 'ปัญหาและอุปสรรค', 'การแก้ไข', 'ความปลอดภัย', 'เหตุด้านความปลอดภัย', 'ผู้บันทึก']];
      for (const x of s.days) {
        const d = x.d;
        if (!d) { if (x.state === 'miss') daily.push([x.iso, '', '', '', '', '', '', '', '', '', '(ไม่ได้บันทึก)']); continue; }
        daily.push([d.date, R.WEATHER[d.weather?.am] || '', R.WEATHER[d.weather?.pm] || '', R.WEATHER[d.weather?.night] || '', d.weather?.pm25 ?? '', d.weather?.rain ?? '', d.workHours || '', x.men,
          rowsOf(d.manpower, 'trade', 'count'), rowsOf(d.equipment, 'name', 'count'), String(d.work || '').replace(/\t/g, ' '),
          d.stoppage?.stopped ? (+d.stoppage.hours || 0) : '', d.stoppage?.stopped ? d.stoppage.reason || '' : '', d.problems || '', d.solutions || '', d.safety || '', R.INCIDENT?.[d.incident] || '', d.createdBy || '']);
      }
      const summary = [['โครงการ', p.name], ['รหัสโครงการ', p.code || ''], ['รายงาน', h.K.short], ['เดือน', mLabel],
        ['บันทึกแล้ว (วัน)', s.recorded], ['วันที่ต้องบันทึก', s.due], ['ไม่ได้บันทึก (วัน)', s.missing], ['คนงานเฉลี่ย (คน/วัน)', s.avgMen], ['คนงานสูงสุด (คน)', s.maxMen],
        ['แรงงานรวม (คน-วัน)', s.manDays], ['วันฝนตก', s.rainDays], ['ปริมาณฝนรวม (มม.)', s.rainMmDays ? s.rainMm : ''], ['วันหยุดงาน', s.stopDays], ['ชั่วโมงหยุดงานรวม', s.stopHours], [], ['ประเภทช่าง', 'คน-วัน'], ...s.trades];
      const safe = String(p.code || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
      const kindx = await exportWorkbook(`Daily-Report_${kind === 'contractor' ? 'Contractor_' : ''}${safe}_${m}`, [
        { name: 'รายวัน', rows: daily, cols: [11, 10, 10, 10, 7, 8, 14, 10, 30, 24, 50, 10, 30, 30, 30, 24, 20] },
        { name: 'สรุปเดือน', rows: summary, cols: [26, 40] },
        // 1.0.46 ทะเบียนเหตุการณ์ความปลอดภัยของเดือน (ทุกรายงานของโครงการ)
        { name: 'เหตุความปลอดภัย', rows: [['วันที่', 'เวลา', 'ชนิดเหตุ', 'รายละเอียด', 'บันทึกใน'], ...inc.list.map((e) => [e.date, e.time || '', R.INCIDENT[e.type], e.text, e.also != null ? 'ทั้งสองรายงาน' : e.kind === 'contractor' ? 'Daily Report ผู้รับจ้าง' : 'รายงานผู้ควบคุมงาน']),
          ...(inc.list.length ? [] : [['', '', 'ไม่มีเหตุในเดือนนี้', '', '']]), [], ...Object.keys(R.INCIDENT).map((k) => ['', '', R.INCIDENT[k], `${inc.counts[k] || 0} ครั้ง`, '']), ['', '', 'ชั่วโมงทำงานโดยประมาณ (คน-วัน × 8)', manHours || '', ''], ['', '', 'ประชุมความปลอดภัยก่อนเริ่มงาน (วัน)', workDays ? `${tbm} / ${workDays}` : '', '']], cols: [11, 8, 30, 60, 22] },
      ]);
      toast(kindx === 'xlsx' ? 'ส่งออก Excel แล้ว' : 'โหลดตัวสร้าง Excel ไม่ได้ — ส่งออกเป็น CSV แทน', kindx === 'xlsx' ? 'ok' : 'info');
    } catch (err) { toast(err.message || 'ส่งออกไม่สำเร็จ', 'bad'); }
    setBusy(btn, false);
  });
}
