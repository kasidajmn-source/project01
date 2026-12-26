// 1.0.46 งานตามแผน 2 สัปดาห์ข้างหน้า (Look-ahead แบบ Last Planner / Procore Lookahead)
// จากตารางแผนงานรายรายการ BOQ: เลยกำหนด · ควรเสร็จ · กำลังทำ · เริ่มตามแผน — ผู้ควบคุมงานเห็นล่วงหน้าว่าจะต้องตรวจอะไร
// ผู้รับจ้างเห็นงานที่ต้องเตรียมคน/วัสดุ · ส่งเข้ากลุ่ม LINE ได้
import { store } from '../store.js';
import { lookahead, todayISO } from '../calc.js';
import { esc, fmt, icon, shareText } from '../ui.js';

const DAYS = 14;
const SHOW = 8;
const STATE = { late: 'เลยกำหนด', finish: 'ควรเสร็จ', ongoing: 'กำลังทำ', start: 'เริ่มตามแผน' };
// รายการ BOQ → แบบตรวจงานที่ควรนัด (คำในชื่อรายการ)
const QC_HINT = [
  [/คอนกรีต|เทพื้น|ฐานราก|เสาเข็ม|คาน|พื้น ค\.?ส\.?ล|ค\.ส\.ล/, 'pour'],
  [/เหล็กเสริม|เหล็กเส้น|ผูกเหล็ก/, 'rebar'],
  [/แบบหล่อ|ค้ำยัน/, 'formwork'],
  [/ก่อ|ฉาบ|ผนัง/, 'masonry'],
  [/ไฟฟ้า|สายไฟ|ตู้ควบคุม|โคม/, 'electric'],
  [/ประปา|สุขาภิบาล|ท่อ|สุขภัณฑ์/, 'plumbing'],
  [/หลังคา|แป|เมทัลชีท|กระเบื้องหลังคา/, 'roof'],
  [/ทาสี|สีน้ำ|สีภายนอก|สีภายใน/, 'paint'],
];
export const qcHintFor = (desc) => (QC_HINT.find(([rx]) => rx.test(String(desc || ''))) || [])[1] || '';

const range = (a, b) => (a === b ? fmt.date(a) : `${fmt.date(a)}–${fmt.date(b)}`);
const pct = (x) => `${Math.round(x * 100)}%`;

export function aheadList(p, items, a, att) {
  if (!p || ['manual', 'time'].includes(p.progressMethod) || ['done', 'cancelled'].includes(p.status)) return [];
  return lookahead(p, items, a?.cum || {}, todayISO(), DAYS, att);
}

function rowHTML(p, x, qcOk) {
  const it = x.it;
  const key = qcOk ? qcHintFor(`${it.desc || ''} ${it.group || ''}`) : '';
  const when = x.state === 'late' ? `ควรเสร็จ ${fmt.date(x.end)}` : x.state === 'start' ? `เริ่ม ${fmt.date(x.start)} · เสร็จ ${fmt.date(x.end)}` : `${range(x.start, x.end)}`;
  return `<li class="ah-row ah-${x.state}">
    <span class="ah-st">${esc(STATE[x.state])}</span>
    <div class="ah-main"><b>${esc(it.no ? `${it.no} ` : '')}${esc(it.desc || '')}</b>
      <small>${esc(it.group || '')}${it.group ? ' · ' : ''}${esc(when)}</small></div>
    <div class="ah-prog"><span class="num">${x.state === 'start' ? 'ยังไม่เริ่ม' : `ทำได้ ${pct(x.act)}`}</span>${x.state !== 'start' ? `<small class="${x.behind ? 'is-behind' : ''}">แผน ${pct(x.plan)}${x.behind ? ' · ช้ากว่าแผน' : ''}</small>` : ''}</div>
    ${key ? `<a class="btn btn-sm ah-qc" href="${esc(qcOk.href(key, it.desc || '', x.start))}" title="${esc(qcOk.title)}">${icon('check')}${esc(qcOk.label)}</a>` : ''}
  </li>`;
}

/** แผงในหน้าภาพรวม (ไม่มีรายการ = ไม่แสดง) */
export function aheadHTML(p, items, a, att) {
  const list = aheadList(p, items, a, att);
  if (!list.length) return '';
  const pid = encodeURIComponent(p.id);
  const insp = store.canPunchInspect?.(p.id);
  const req = !insp && store.canPunchFix?.(p.id) && store.qcRequestSupported?.();
  const qcOk = store.qcSupported?.() && (insp || req) ? {
    label: insp ? 'นัดตรวจ' : 'ขอให้ตรวจ',
    title: insp ? 'เปิดแบบตรวจงานประเภทนี้' : 'ส่งคำขอให้ผู้ควบคุมงานมาตรวจงานนี้',
    // ผู้รับจ้าง: วันนัดที่ขอ = วันเริ่มตามแผน (ถ้ายังไม่ถึง) หรือวันทำการถัดไป
    href: (k, desc, start) => `#/p/${pid}/qc/${insp ? 'new' : 'request'}?tpl=${encodeURIComponent(k)}${insp ? '' : `&t=${encodeURIComponent(`ขอตรวจ: ${desc}`.slice(0, 120))}&d=${start > todayISO() ? start : nextWork(todayISO())}`}`,
  } : null;
  const t = todayISO();
  const n = { late: 0, finish: 0, ongoing: 0, start: 0 };
  list.forEach((x) => { n[x.state]++; });
  const sum = Object.keys(STATE).filter((k) => n[k]).map((k) => `<span class="ah-sum ah-${k}">${esc(STATE[k])} <b class="num">${n[k]}</b></span>`).join('');
  return `<section class="panel ov-ahead" id="ov-ahead">
    <header class="panel-head"><h2>${icon('calendar')}งานตามแผน 2 สัปดาห์ข้างหน้า <small class="muted">${esc(fmt.date(t))}–${esc(fmt.date(addDaysIso(t, DAYS - 1)))}</small></h2>
      <span class="ah-acts"><button type="button" class="btn btn-sm btn-ghost" data-act="ah-share" title="ส่งรายการนี้เข้ากลุ่ม LINE/แอปอื่น">${icon('share')}ส่งต่อ</button><button type="button" class="btn btn-sm btn-ghost" data-act="ah-print" title="พิมพ์/บันทึก PDF สำหรับประชุมประจำสัปดาห์ (มีช่องหมายเหตุ)">${icon('print')}พิมพ์</button>${globalThis.PTRules.canCreateMeeting?.('project', p, store.me) ? `<button type="button" class="btn btn-sm btn-ghost" data-act="ah-meet" title="นัดประชุมติดตามความก้าวหน้า — วาระกรอกให้จากผลงาน ความปลอดภัย งานตามแผน รายการแก้ไข และเรื่องที่รอพิจารณา">${icon('calendar')}นัดประชุม</button>` : ''}<a class="link" href="#/p/${pid}/boq/plan">ดูแผนงาน</a></span></header>
    <p class="ah-sums">${sum}</p>
    <ul class="ah-list">${list.slice(0, SHOW).map((x) => rowHTML(p, x, qcOk)).join('')}</ul>
    ${list.length > SHOW ? `<button type="button" class="btn btn-sm btn-ghost ah-more" data-act="ah-more" aria-expanded="false">${icon('chevD')}ดูทั้งหมด ${list.length} รายการ</button><ul class="ah-list" hidden>${list.slice(SHOW).map((x) => rowHTML(p, x, qcOk)).join('')}</ul>` : ''}
  </section>`;
}

function nextWork(iso) { let d = addDaysIso(iso, 1); while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDaysIso(d, 1); return d; }
function addDaysIso(iso, n) { return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10); }

/** ข้อความสำหรับส่งเข้ากลุ่ม LINE */
export function aheadText(p, list) {
  const t = todayISO();
  const L = [`แผนงาน 2 สัปดาห์ข้างหน้า (${fmt.date(t)}–${fmt.date(addDaysIso(t, DAYS - 1))})`, `โครงการ ${p.code ? `${p.code} ` : ''}${p.name}`];
  for (const k of Object.keys(STATE)) {
    const xs = list.filter((x) => x.state === k);
    if (!xs.length) continue;
    L.push('', `${STATE[k]} ${xs.length} รายการ`);
    xs.slice(0, 15).forEach((x) => L.push(`• ${x.it.desc || ''} — ${x.state === 'late' ? `ควรเสร็จ ${fmt.date(x.end)} · ทำได้ ${pct(x.act)}` : x.state === 'start' ? `เริ่ม ${fmt.date(x.start)}` : `${range(x.start, x.end)} · ทำได้ ${pct(x.act)} (แผน ${pct(x.plan)})`}`));
    if (xs.length > 15) L.push(`• และอีก ${xs.length - 15} รายการ`);
  }
  return L.join('\n');
}

/** 1.0.46 แบบพิมพ์สำหรับประชุมประจำสัปดาห์ — ช่องหมายเหตุ/ผู้รับผิดชอบเขียนด้วยมือ */
export async function printAhead(p, list) {
  const { printHtml } = await import('../printhtml.js');
  const t = todayISO();
  const rows = list.map((x, i) => `<tr><td class="c">${i + 1}</td><td class="c">${esc(STATE[x.state])}</td><td>${esc(x.it.no ? `${x.it.no} ` : '')}${esc(x.it.desc || '')}<br><small>${esc(x.it.group || '')}</small></td><td class="c">${esc(fmt.date(x.start))}<br>${esc(fmt.date(x.end))}</td><td class="c">${x.state === 'start' ? '–' : esc(pct(x.plan))}</td><td class="c">${x.state === 'start' ? '–' : esc(pct(x.act))}${x.behind ? '<br><b>ช้ากว่าแผน</b>' : ''}</td><td></td></tr>`).join('');
  const html = `<style>.la{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:14px;color:#000}.la h1{font-size:19px;margin:0 0 2px;text-align:center}.la .sub{text-align:center;margin:0 0 10px}.la table{width:100%;border-collapse:collapse}.la th,.la td{border:1px solid #555;padding:4px 6px;vertical-align:top}.la th{background:#eee}.la .c{text-align:center;white-space:nowrap}.la small{color:#444}.la td:last-child{width:26%}.la .sig{display:flex;justify-content:space-around;margin-top:28px;text-align:center}</style>
  <div class="la"><h1>แผนงาน 2 สัปดาห์ข้างหน้า</h1>
    <p class="sub">${esc(p.name)}${p.code ? ` (${esc(p.code)})` : ''}${p.contractor ? ` · ผู้รับจ้าง ${esc(p.contractor)}` : ''}<br>ช่วงวันที่ ${esc(fmt.dateLong(t))} – ${esc(fmt.dateLong(addDaysIso(t, DAYS - 1)))}</p>
    <table><thead><tr><th>#</th><th>สถานะ</th><th>รายการงาน</th><th>ตามแผน</th><th>แผน</th><th>ผลงาน</th><th>หมายเหตุ / ผู้รับผิดชอบ / วันนัดตรวจ</th></tr></thead><tbody>${rows}</tbody></table>
    <p><small>ผลงานจากบันทึกความคืบหน้าล่าสุด · แผนตามตารางแผนงานรายการ BOQ</small></p>
    <div class="sig"><div>ลงชื่อ ...............................<br>ผู้แทนผู้รับจ้าง</div><div>ลงชื่อ ...............................<br>ผู้ควบคุมงาน</div></div></div>`;
  printHtml(html, `แผนงาน 2 สัปดาห์ ${p.code || p.name} ${t}`);
}

/** 1.0.46 วาระประชุมติดตามความก้าวหน้าประจำสัปดาห์ (แก้ต่อได้ในหน้าต่างนัดประชุม) */
export async function weeklyAgenda(p, a, list) {
  const R = globalThis.PTRules;
  const t = todayISO();
  const L = ['1. เรื่องแจ้งเพื่อทราบ'];
  const diff = a && a.actual != null && a.plan != null ? (a.actual - a.plan) * 100 : null;
  L.push(`2. ความคืบหน้า: ผลงานสะสม ${a?.actual != null ? pct(a.actual) : '–'} แผน ${a?.plan != null ? pct(a.plan) : '–'}${diff != null ? ` (${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%)` : ''}${a?.daysLeft != null ? ` · เหลือ ${a.daysLeft} วัน` : ''}`);
  const ds = store.data.daily.filter((d) => d.projectId === p.id);
  if (ds.length) {
    const sd = R.safeDays(p, ds, t);
    const inc = R.incidentLog(ds, addDaysIso(t, -6), t).list;
    L.push(`3. ความปลอดภัย: ${sd ? `ปลอดอุบัติเหตุ ${sd.days} วัน` : ''}${inc.length ? ` · 7 วันล่าสุด ${inc.map((e) => `${fmt.date(e.date)} ${R.INCIDENT[e.type]}`).join(', ')}` : ' · 7 วันล่าสุดไม่มีเหตุ'}`);
  } else L.push('3. ความปลอดภัย');
  L.push('4. งานตามแผน 2 สัปดาห์ข้างหน้า');
  for (const k of Object.keys(STATE)) {
    const xs = list.filter((x) => x.state === k);
    if (xs.length) L.push(`   - ${STATE[k]}: ${xs.slice(0, 6).map((x) => x.it.desc || '').join(', ')}${xs.length > 6 ? ` และอีก ${xs.length - 6} รายการ` : ''}`);
  }
  let punch = [];
  try { [punch] = await store.loadExtras(p.id); } catch { punch = []; }
  if (punch.length) { const s = R.punchSummary(punch, t); L.push(`5. รายการแก้ไขงาน: รอแก้ ${s.open} · รอตรวจ ${s.fixed}${s.overdue ? ` · เกินกำหนด ${s.overdue}` : ''}`); } else L.push('5. รายการแก้ไขงาน');
  const pend = store.subsOf(p.id).filter((x) => x.status === 'pending');
  L.push(`6. เรื่องขออนุมัติที่รอพิจารณา ${pend.length} เรื่อง${pend.length ? `: ${pend.slice(0, 5).map((x) => R.subNo(x)).join(', ')}` : ''}`);
  L.push('7. ปัญหาอุปสรรคและแนวทางแก้ไข', '8. เรื่องอื่น ๆ');
  return L.join('\n').slice(0, 3900);
}

export function bindAhead(el, p, items, a, att) {
  const sec = el.querySelector('#ov-ahead');
  if (!sec) return;
  sec.querySelector('[data-act="ah-meet"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const agenda = await weeklyAgenda(p, a, aheadList(p, items, a, att));
      const { openMeetingForm } = await import('./meetings.js');
      // วันทำการถัดไป 09:00
      const d = nextWork(todayISO());
      openMeetingForm({ pid: p.id, preset: { audience: 'project', title: `ประชุมติดตามความก้าวหน้าประจำสัปดาห์ ${p.code || p.name}`.slice(0, 200), startAt: `${d}T09:00`, agenda, attendees: globalThis.PTRules.members(p).map((m) => m.email).filter((x) => x && x !== String(store.me?.email || '').toLowerCase()) } });
    } finally { btn.disabled = false; }
  });
  sec.querySelector('[data-act="ah-print"]')?.addEventListener('click', () => printAhead(p, aheadList(p, items, a, att)));
  sec.querySelector('[data-act="ah-share"]')?.addEventListener('click', () => shareText({ title: 'แผนงาน 2 สัปดาห์ข้างหน้า', text: aheadText(p, aheadList(p, items, a, att)) }));
  sec.querySelector('[data-act="ah-more"]')?.addEventListener('click', (e) => {
    const b = e.currentTarget;
    const more = b.nextElementSibling;
    const open = more.hidden;
    more.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    b.lastChild.textContent = open ? 'ย่อรายการ' : `ดูทั้งหมด ${sec.querySelectorAll('.ah-row').length} รายการ`;
  });
}
