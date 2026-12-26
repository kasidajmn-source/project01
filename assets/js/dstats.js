// 1.0.37 สถิติรายงานประจำวัน (แนวคิดจาก Raken manpower/weather reports) — ฟังก์ชันคำนวณล้วน (ไม่แตะหน้าจอ)
const RAINY = { rain: 1, heavy: 1, storm: 1 };
const add = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mp = (d) => (d?.manpower || []).reduce((a, r) => a + (+r.count || 0), 0);
export const isRainy = (d) => !!(d && (RAINY[d.weather?.am] || RAINY[d.weather?.pm]));

/** สถานะของวัน: rec = บันทึกแล้ว · rain = บันทึก+ฝนตก · stop = หยุดงาน · miss = ไม่ได้บันทึก (อยู่ในช่วงสัญญา) · off = นอกช่วงสัญญา/อนาคต */
export function dayState(d, iso, { start = '', end = '', today = '' } = {}) {
  if (d) return d.stoppage?.stopped ? 'stop' : isRainy(d) ? 'rain' : 'rec';
  if (today && iso > today) return 'off';
  if ((start && iso < start) || (end && iso > end)) return 'off';
  return 'miss';
}

/** สรุปช่วงวันที่ [from..to]: บันทึกครบกี่วัน คนงาน (เฉลี่ย/สูงสุด/คน-วัน) วันฝนตก วันหยุดงาน ชั่วโมงหยุด ช่างแต่ละประเภท */
export function rangeStats(list, from, to, { start = '', end = '', today = '' } = {}) {
  const by = new Map((list || []).filter((d) => d && d.date >= from && d.date <= to).map((d) => [d.date, d]));
  const days = [];
  for (let iso = from; iso <= to; iso = add(iso, 1)) {
    const d = by.get(iso) || null;
    days.push({ iso, d, state: dayState(d, iso, { start, end, today }), men: mp(d) });
  }
  const recs = days.filter((x) => x.d);
  const due = days.filter((x) => x.state !== 'off');
  const trades = new Map();
  for (const x of recs) for (const r of x.d.manpower || []) { const k = String(r.trade || 'ไม่ระบุ').trim() || 'ไม่ระบุ'; trades.set(k, (trades.get(k) || 0) + (+r.count || 0)); }
  const manDays = recs.reduce((a, x) => a + x.men, 0);
  const withMen = recs.filter((x) => x.men > 0);
  return {
    days,
    recorded: recs.length,
    due: due.length,
    missing: due.filter((x) => !x.d).length,
    pct: due.length ? Math.round((due.filter((x) => x.d).length / due.length) * 100) : 0,
    manDays,
    avgMen: withMen.length ? Math.round((manDays / withMen.length) * 10) / 10 : 0,
    maxMen: recs.reduce((a, x) => Math.max(a, x.men), 0),
    rainDays: recs.filter((x) => isRainy(x.d)).length,
    stopDays: recs.filter((x) => x.d.stoppage?.stopped).length,
    stopHours: recs.reduce((a, x) => a + (x.d.stoppage?.stopped ? +x.d.stoppage.hours || 0 : 0), 0),
    // 1.0.38 ปริมาณฝนรวม (เฉพาะวันที่บันทึกปริมาณฝน)
    rainMm: Math.round(recs.reduce((a, x) => a + (x.d.weather?.rain !== '' && x.d.weather?.rain != null && isFinite(+x.d.weather.rain) ? +x.d.weather.rain : 0), 0) * 10) / 10,
    rainMmDays: recs.filter((x) => x.d.weather?.rain !== '' && x.d.weather?.rain != null && isFinite(+x.d.weather.rain)).length,
    trades: [...trades].sort((a, b) => b[1] - a[1]),
    events: recs.filter((x) => isRainy(x.d) || x.d.stoppage?.stopped).map((x) => x.d),
  };
}

/** เดือนถัดไป/ก่อนหน้า 'YYYY-MM' */
export const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const monthEnd = (m) => add(`${shiftMonth(m, 1)}-01`, -1);
export { add as addDays };
