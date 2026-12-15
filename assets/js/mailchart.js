// 1.0.25 รูป S-Curve (PNG) สำหรับอีเมลรายงานประจำสัปดาห์ที่ส่งจากหน้าเว็บ (SharePoint / OneDrive / โหมดทดลอง) และตัวอย่างอีเมล
// วาดด้วย canvas จากข้อมูล weeklyCurve() — Google Drive สร้างรูปที่เซิร์ฟเวอร์ (Code.gs › scurvePng_) จากข้อมูลชุดเดียวกัน
const R = globalThis.PTRules;
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const day = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5;

/** cv = weeklyCurve(...) → data URL ของรูป PNG (กว้าง 640 × scale px) หรือ '' ถ้าวาดไม่ได้ */
export function curvePng(cv, { scale = 2 } = {}) {
  if (!cv || !Array.isArray(cv.grid) || cv.grid.length < 2) return '';
  const W = 640, H = 330, L = 50, Rm = 18, T = 46, B = 56;
  const c = document.createElement('canvas');
  c.width = W * scale; c.height = H * scale;
  const g = c.getContext('2d');
  if (!g) return '';
  g.scale(scale, scale);
  const font = (size, w = 400) => `${w} ${size}px "Sarabun", "Noto Sans Thai", "Leelawadee UI", Tahoma, sans-serif`;
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  const d0 = day(cv.grid[0].date), d1 = day(cv.grid[cv.grid.length - 1].date);
  const x = (iso) => L + ((day(iso) - d0) / Math.max(1, d1 - d0)) * (W - L - Rm);
  const y = (v) => T + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - T - B);
  // หัวรูป
  g.fillStyle = '#172238'; g.font = font(14, 700); g.textBaseline = 'alphabetic';
  g.fillText(`S-Curve ณ ${R.thaiDateTime(cv.date, false)}`, L, 20);
  g.font = font(12.5); g.fillStyle = '#46516A';
  const diff = Math.round((cv.actual - cv.plan) * 100) / 100;
  g.fillText(`แผนงาน ${(+cv.plan).toFixed(2)}% · ผลงาน ${(+cv.actual).toFixed(2)}% · ผลต่าง ${diff > 0 ? '+' : ''}${diff.toFixed(2)}%`, L, 37);
  // เส้นตาราง
  g.strokeStyle = '#E3E6EC'; g.lineWidth = 1; g.font = font(11); g.fillStyle = '#5B6577'; g.textAlign = 'right';
  for (const v of [0, 25, 50, 75, 100]) {
    g.beginPath(); g.moveTo(L, Math.round(y(v)) + 0.5); g.lineTo(W - Rm, Math.round(y(v)) + 0.5); g.stroke();
    g.fillText(`${v}%`, L - 6, y(v) + 4);
  }
  // เดือน (เว้นป้ายเมื่อสัญญายาว)
  const months = [];
  let yy = +cv.grid[0].date.slice(0, 4), mm = +cv.grid[0].date.slice(5, 7);
  const lastIso = cv.grid[cv.grid.length - 1].date;
  for (let k = 0; k < 240; k++) {
    const iso = `${yy}-${String(mm).padStart(2, '0')}-01`;
    if (iso > lastIso) break;
    months.push({ iso: iso < cv.grid[0].date ? cv.grid[0].date : iso, m: mm, y: yy });
    if (++mm > 12) { mm = 1; yy++; }
  }
  const every = Math.max(1, Math.ceil(months.length / 9));
  g.textAlign = 'left'; g.fillStyle = '#5B6577';
  months.forEach((o, i) => {
    const px = Math.round(x(o.iso)) + 0.5;
    g.strokeStyle = '#EEF0F4'; g.beginPath(); g.moveTo(px, T); g.lineTo(px, H - B); g.stroke();
    if (i % every === 0) g.fillText(`${MONTHS[o.m - 1]} ${String(o.y + 543).slice(-2)}`, px + 3, H - B + 15);
  });
  // วันสิ้นสุดสัญญา
  if (cv.end && cv.end > cv.grid[0].date && cv.end <= lastIso) {
    const px = Math.round(x(cv.end)) + 0.5;
    g.setLineDash([2, 3]); g.strokeStyle = '#9AA3B2'; g.beginPath(); g.moveTo(px, T); g.lineTo(px, H - B); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#737D90'; g.textAlign = 'right'; g.font = font(10.5);
    g.fillText('สิ้นสุดสัญญา', px - 4, H - B - 6); // มุมล่าง — เส้นแผนช่วงท้ายอยู่สูง ไม่ทับกัน
  }
  // วันที่รายงาน
  if (cv.date >= cv.grid[0].date && cv.date <= lastIso) {
    const px = x(cv.date);
    g.fillStyle = 'rgba(242,169,0,.10)'; g.fillRect(px - 3, T, 6, H - T - B);
    g.setLineDash([3, 3]); g.strokeStyle = '#E8590C'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(px, T); g.lineTo(px, H - B); g.stroke(); g.setLineDash([]);
  }
  const line = (pts, color, width, dash) => {
    if (pts.length < 2) return;
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(dash || []);
    g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(x(p.date), y(p.v)) : g.moveTo(x(p.date), y(p.v)))); g.stroke(); g.setLineDash([]);
  };
  line(cv.grid.map((p) => ({ date: p.date, v: p.plan })), '#7A8496', 2, [7, 5]);
  const act = cv.grid.filter((p) => p.actual != null).map((p) => ({ date: p.date, v: p.actual }));
  line(act, '#1D4F91', 3);
  const last = act[act.length - 1];
  if (last) { g.fillStyle = '#1D4F91'; g.beginPath(); g.arc(x(last.date), y(last.v), 4, 0, Math.PI * 2); g.fill(); }
  // คำอธิบายเส้น
  const ly = H - 14;
  g.font = font(12); g.textAlign = 'left'; g.fillStyle = '#172238';
  g.strokeStyle = '#7A8496'; g.lineWidth = 2; g.setLineDash([7, 5]); g.beginPath(); g.moveTo(L, ly - 4); g.lineTo(L + 28, ly - 4); g.stroke(); g.setLineDash([]);
  g.fillText(cv.scheduled ? 'แผนงานสะสม (ตามตารางแผนงาน)' : 'แผนงานสะสม', L + 34, ly);
  const lx = L + 34 + g.measureText(cv.scheduled ? 'แผนงานสะสม (ตามตารางแผนงาน)' : 'แผนงานสะสม').width + 22;
  g.strokeStyle = '#1D4F91'; g.lineWidth = 3; g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 28, ly - 4); g.stroke();
  g.fillText('ผลงานสะสม', lx + 34, ly);
  const lx2 = lx + 34 + g.measureText('ผลงานสะสม').width + 22;
  g.strokeStyle = '#E8590C'; g.lineWidth = 1.2; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(lx2 + 6, ly - 12); g.lineTo(lx2 + 6, ly + 2); g.stroke(); g.setLineDash([]);
  g.fillText('วันที่รายงาน', lx2 + 14, ly);
  try { return c.toDataURL('image/png'); } catch { return ''; }
}
