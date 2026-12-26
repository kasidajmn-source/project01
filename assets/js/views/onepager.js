// 1.0.39 สรุปโครงการ 1 หน้า (สำหรับประชุมผู้บริหาร/แนบรายงาน) — แนวคิดจาก executive one-pager ของ Procore/Smartsheet
// ข้อมูลสัญญา · ผลงานเทียบแผน · S-Curve · คุณภาพงาน · แก้ไขสัญญา · เรื่องค้างพิจารณา · ปัญหาล่าสุด · งวดงานถัดไป
import { store } from '../store.js';
import { esc, fmt } from '../ui.js';
import { weeklyCurve, STATUS } from '../calc.js';
import { aheadList } from './ahead.js';
import { printHtml } from '../printhtml.js';

const R = globalThis.PTRules;

export async function printOnePager(p, a) {
  const today = store.thaiNow().date;
  const [punch, qc, chg] = await store.loadExtras(p.id);
  let img = '';
  try {
    const cv = weeklyCurve(p, store.boqOf(p.id), store.updatesOf(p.id), today, store.attendanceOf(p.id));
    const { curvePng } = await import('../mailchart.js');
    img = curvePng(cv, { scale: 2 });
  } catch { img = ''; }
  const st = STATUS[a.status] || { label: '' };
  const subs = store.subsOf(p.id).filter((s) => s.status === 'pending');
  const nowIso = new Date().toISOString();
  const late = subs.map((s) => ({ s, sla: R.subSla(s, p, store.settings, nowIso) })).sort((x, y) => (y.sla.overdue || 0) - (x.sla.overdue || 0)).slice(0, 5);
  const issues = store.updatesOf(p.id).filter((u) => u.issues).slice(-3).reverse();
  const next = (p.installments || []).map((x, i) => ({ ...x, i })).filter((x) => x.due && x.due >= today).slice(0, 2);
  const ps = punch.length ? R.punchSummary(punch, today) : null;
  const pk = punch.length ? R.punchStats(punch) : null;
  const qs = qc.length ? R.qcSummary(qc) : null;
  const cs = chg.length ? R.chgSummary(chg) : null;
  // 1.0.46 ความปลอดภัย (30 วัน + ปลอดอุบัติเหตุ) และงานตามแผน 2 สัปดาห์ข้างหน้า
  const dAll = store.data.daily.filter((d) => d.projectId === p.id);
  const safe = dAll.length ? R.safeDays(p, dAll, today) : null;
  const inc30 = dAll.length ? R.incidentLog(dAll, R.addDaysIso(today, -29), today).counts : null;
  let ah = [];
  try { ah = aheadList(p, store.boqOf(p.id), a, store.attendanceOf(p.id)); } catch { ah = []; }
  const ahN = (k) => ah.filter((x) => x.state === k).length;
  const kv = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  const pct = (x) => (x == null ? '–' : fmt.pct(x));
  const html = `<style>
    .op{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;font-size:13px;color:#000;line-height:1.45}
    .op h1{font-size:18px;margin:0}.op .sub{color:#444;margin:2px 0 8px}
    .op .row{display:flex;gap:14px}.op .col{flex:1;min-width:0}
    .op table{width:100%;border-collapse:collapse}.op th,.op td{text-align:left;padding:3px 6px;border-bottom:1px solid #ccc;vertical-align:top}.op th{color:#444;font-weight:600;width:38%}
    .op h2{font-size:14px;margin:10px 0 4px;border-bottom:2px solid #1D4F91;padding-bottom:2px}
    .op .big{font-size:22px;font-weight:700}.op .st{display:inline-block;padding:1px 8px;border:1px solid #000;border-radius:10px;font-size:12px}
    .op ul{margin:2px 0 0 18px;padding:0}.op img{width:100%;max-height:300px;object-fit:contain}
    .op .foot{margin-top:10px;color:#666;font-size:11px}
  </style>
  <div class="op">
    <h1>${esc(p.name)}</h1>
    <p class="sub">${[p.code, p.type, p.contractor ? `ผู้รับจ้าง ${p.contractor}` : '', p.contractNo ? `สัญญา ${p.contractNo}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="row">
      <div class="col"><table>
        ${kv('ผลงานสะสม', `<span class="big">${pct(a.actual)}</span> แผน ${pct(a.plan)} <span class="st">${esc(st.label)}</span>`)}
        ${kv('ระยะเวลาสัญญา', `${esc(fmt.date(p.startDate))} – ${esc(fmt.date(p.endDate))}${a.daysLeft != null ? ` · ${a.daysLeft >= 0 ? `เหลือ ${a.daysLeft} วัน` : `<b>เกินกำหนด ${-a.daysLeft} วัน</b>`}` : ''}`)}
        ${kv('มูลค่าสัญญา', `${fmt.money(+p.contractValue || 0)} บาท${cs && cs.appliedAmt ? ` (รวมแก้ไขสัญญา ${cs.appliedAmt > 0 ? '+' : '−'}${fmt.money(Math.abs(cs.appliedAmt))})` : ''}`)}
        ${kv('ผลงานคิดเป็นเงิน', `${fmt.money(a.earned || 0)} บาท`)}
        ${kv('บันทึกล่าสุด', a.last ? esc(fmt.date(a.last.date)) : 'ยังไม่มี')}
      </table></div>
      <div class="col">${img ? `<img src="${img}" alt="S-Curve">` : '<p>ไม่มีข้อมูล S-Curve</p>'}</div>
    </div>
    <div class="row">
      <div class="col">
        <h2>คุณภาพงาน</h2>
        <table>
          ${ps ? kv('รายการแก้ไขงาน', `รอแก้ไข ${ps.open} · รอตรวจ ${ps.fixed} · เกินกำหนด ${ps.overdue} · ปิดแล้ว ${ps.closed}/${ps.total}${pk && pk.fixDays != null ? `<br>แจ้งแก้เฉลี่ย ${fmt.num(pk.fixDays, 1)} วัน${pk.firstPass != null ? ` · ผ่านโดยไม่แก้ซ้ำ ${pk.firstPass}%` : ''}` : ''}`) : ''}
          ${qs ? kv('แบบตรวจงาน', `ตรวจ ${qs.total} ครั้ง · ผ่าน ${qs.pass + qs.cond} · ไม่ผ่าน ${qs.fail}${qs.unack ? ` · รอผู้รับจ้างรับทราบ ${qs.unack}` : ''}`) : ''}
          ${!ps && !qs ? kv('—', 'ยังไม่มีข้อมูล') : ''}
          ${safe ? kv('ความปลอดภัย', `ปลอดอุบัติเหตุ ${fmt.num(safe.days, 0)} วัน${inc30 && (inc30.lti + inc30.first + inc30.prop + inc30.near) ? ` · 30 วันล่าสุด: ${[['lti', 'LTI'], ['first', 'บาดเจ็บ'], ['prop', 'เสียหาย'], ['near', 'เกือบเกิด']].filter(([k]) => inc30[k]).map(([k, l]) => `${l} ${inc30[k]}`).join(' · ')}` : ' · 30 วันล่าสุดไม่มีเหตุ'}`) : ''}
          ${ah.length ? kv('งานตามแผน 2 สัปดาห์', `${ahN('late') ? `<b>เลยกำหนด ${ahN('late')}</b> · ` : ''}ควรเสร็จ ${ahN('finish')} · กำลังทำ ${ahN('ongoing')} · เริ่มใหม่ ${ahN('start')}${ah.some((x) => x.behind) ? ` · ช้ากว่าแผน ${ah.filter((x) => x.behind).length}` : ''}`) : ''}
        </table>
        ${cs ? `<h2>แก้ไขสัญญา</h2><table>${kv('งานเพิ่ม-ลดที่อนุมัติ', `${cs.approvedAmt > 0 ? '+' : cs.approvedAmt < 0 ? '−' : ''}${fmt.money(Math.abs(cs.approvedAmt))} บาท`)}${kv('ขยายเวลา', `+${cs.approvedDays} วัน${cs.fineDays ? ` · งด/ลดค่าปรับ ${cs.fineDays} วัน` : ''}`)}${cs.pending ? kv('รอพิจารณา', `${cs.pending} รายการ`) : ''}</table>` : ''}
        ${next.length ? `<h2>งวดงานถัดไป</h2><ul>${next.map((x) => `<li>งวดที่ ${x.i + 1} — ${esc(fmt.date(x.due))}${x.desc ? ` · ${esc(x.desc)}` : ''}</li>`).join('')}</ul>` : ''}
      </div>
      <div class="col">
        <h2>เรื่องค้างพิจารณา (${subs.length})</h2>
        ${late.length ? `<ul>${late.map(({ s, sla }) => `<li>${esc(R.subNo(s))} ${esc(s.title)}${sla.overdue >= 1 ? ` — <b>ค้าง ${Math.floor(sla.overdue)} วัน</b>` : ''}</li>`).join('')}</ul>` : '<p>ไม่มี</p>'}
        <h2>ปัญหาและอุปสรรคล่าสุด</h2>
        ${issues.length ? `<ul>${issues.map((u) => `<li>${esc(fmt.date(u.date))} — ${esc(String(u.issues).slice(0, 200))}</li>`).join('')}</ul>` : '<p>ไม่มี</p>'}
      </div>
    </div>
    <p class="foot">ข้อมูล ณ ${esc(fmt.dateLong(today))} · พิมพ์จากระบบติดตามโครงการ โดย ${esc(store.me.name || store.me.email || '')}</p>
  </div>`;
  printHtml(html, `สรุปโครงการ ${p.code || p.name}`);
}
