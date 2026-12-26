// 1.0.39 ไทม์ไลน์โครงการ (แนวคิดจาก monday.com/Asana Timeline): แถบช่วงสัญญาของทุกโครงการบนแกนเวลาเดียวกัน
// แถบ = เริ่ม → สิ้นสุดสัญญา · ส่วนทึบ = ผลงานจริง · ขีดแนวตั้ง = วันนี้ · สีตามสถานะ · กดแถบเพื่อเปิดโครงการ
import { esc, fmt } from '../ui.js';
import { STATUS } from '../calc.js';

const DAY = 864e5;
const t = (iso) => Date.parse(`${iso}T00:00:00Z`);
const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** rows = [{ p, a }] (store.rows()) · today = 'YYYY-MM-DD' */
export function timelineHTML(rows, today) {
  const xs = rows.filter(({ p }) => p.startDate && p.endDate && p.endDate >= p.startDate);
  const skipped = rows.length - xs.length;
  if (!xs.length) return `<section class="panel"><p class="muted">ยังไม่มีโครงการที่ระบุวันเริ่มและวันสิ้นสุดสัญญา</p></section>`;
  const d0 = new Date(Math.min(...xs.map(({ p }) => t(p.startDate)), t(today)));
  const d1 = new Date(Math.max(...xs.map(({ p }) => t(p.endDate)), t(today)));
  const lo = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1);
  const hi = Date.UTC(d1.getUTCFullYear(), d1.getUTCMonth() + 1, 1);
  const span = hi - lo;
  const pc = (ms) => ((ms - lo) / span) * 100;
  // เส้นแบ่งเดือน (ย่อเหลือทุก 2/3/6 เดือนเมื่อช่วงยาว)
  const months = Math.round(span / (30.44 * DAY));
  const step = months > 48 ? 6 : months > 24 ? 3 : months > 12 ? 2 : 1;
  const ticks = [];
  for (let y = new Date(lo).getUTCFullYear(), m = new Date(lo).getUTCMonth(), i = 0; Date.UTC(y, m, 1) < hi; m++, i++) {
    if (m > 11) { m = 0; y++; }
    if (i % step === 0) ticks.push({ x: pc(Date.UTC(y, m, 1)), l: `${TH_M[m]}${m === 0 || i === 0 ? ` ${String((y + 543) % 100).padStart(2, '0')}` : ''}` });
  }
  const now = pc(t(today));
  const bar = ({ p, a }) => {
    const s = pc(t(p.startDate)); const e = pc(t(p.endDate) + DAY);
    const st = STATUS[a.status] || STATUS.notstarted;
    const act = Math.max(0, Math.min(1, +a.actual || 0));
    const plan = Math.max(0, Math.min(1, +a.plan || 0));
    const label = `${p.name} · ${fmt.date(p.startDate)} – ${fmt.date(p.endDate)} · ผลงาน ${fmt.pct(act)} แผน ${fmt.pct(plan)} · ${st.label}`;
    // 1.0.40 ช่วงที่ขยายเวลา (วันสิ้นสุดเดิม → ปัจจุบัน) แสดงลายทแยง · หมุดงวดงาน (◆)
    const ext = p.baseEnd && p.baseEnd < p.endDate && p.baseEnd >= p.startDate ? Math.round((t(p.endDate) - t(p.baseEnd)) / DAY) : 0;
    const extL = ext ? ((t(p.baseEnd) + DAY - t(p.startDate)) / (t(p.endDate) + DAY - t(p.startDate))) * 100 : 0;
    const label2 = `${label}${ext ? ` · ขยายเวลา ${ext} วัน (เดิมสิ้นสุด ${fmt.date(p.baseEnd)})` : ''}`;
    const ms = (p.installments || []).map((x, i) => ({ ...x, i })).filter((x) => x.due && x.due >= p.startDate && x.due <= p.endDate);
    return `<a class="tl-bar tone-${st.tone}" href="#/p/${encodeURIComponent(p.id)}" style="left:${s}%;width:${Math.max(0.6, e - s)}%" title="${esc(label2)}" aria-label="${esc(label2)}">
      <i class="tl-act" style="width:${act * 100}%"></i>${ext ? `<i class="tl-ext" style="left:${extL}%"></i>` : ''}${plan > 0 && plan < 1 ? `<i class="tl-plan" style="left:${plan * 100}%"></i>` : ''}<span class="tl-pct num">${fmt.pctNum(act, 0)}%</span></a>
      ${ms.map((x) => `<i class="tl-ms" style="left:${pc(t(x.due))}%" title="งวดที่ ${x.i + 1} — ${esc(fmt.date(x.due))}"></i>`).join('')}`;
  };
  return `<section class="panel tl" aria-label="ไทม์ไลน์โครงการ">
    <div class="tl-legend muted"><span><i class="tl-k tone-ok"></i>ตามแผน/เร็วกว่าแผน</span><span><i class="tl-k tone-warn"></i>เฝ้าระวัง</span><span><i class="tl-k tone-bad"></i>ล่าช้า</span><span><i class="tl-k tone-done"></i>แล้วเสร็จ</span><span><i class="tl-k tone-muted"></i>ยังไม่เริ่ม/หยุด</span><span><i class="tl-k-plan"></i>แผน ณ วันนี้</span><span><i class="tl-k-ext"></i>ช่วงที่ขยายเวลา</span><span><i class="tl-k-ms"></i>งวดงาน</span>${skipped ? `<span>ไม่มีวันที่สัญญา ${skipped} โครงการ</span>` : ''}</div>
    <div class="tl-scroll"><div class="tl-grid" style="--tl-w:${Math.max(720, months * 46)}px">
      <div class="tl-head"><span class="tl-name">โครงการ</span><div class="tl-track">${ticks.map((k) => `<span class="tl-tick" style="left:${k.x}%">${esc(k.l)}</span>`).join('')}</div></div>
      ${xs.map((r) => `<div class="tl-row"><a class="tl-name" href="#/p/${encodeURIComponent(r.p.id)}" title="${esc(r.p.name)}"><b>${esc(r.p.code || '')}</b> ${esc(r.p.name)}</a>
        <div class="tl-track">${ticks.map((k) => `<i class="tl-line" style="left:${k.x}%"></i>`).join('')}${now >= 0 && now <= 100 ? `<i class="tl-now" style="left:${now}%"></i>` : ''}${bar(r)}</div></div>`).join('')}
      ${now >= 0 && now <= 100 ? `<div class="tl-row tl-foot"><span class="tl-name"></span><div class="tl-track"><span class="tl-today" style="left:${now}%">วันนี้</span></div></div>` : ''}
    </div></div>
  </section>`;
}
