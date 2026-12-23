// 1.0.27 หาตารางจากเส้นกรอบในภาพของหน้า PDF (ทั้ง PDF ที่มีข้อความ ไฟล์ที่ตัวอักษรเป็นเส้นวาด และไฟล์สแกน)
// ฟังก์ชันล้วน ไม่แตะ DOM — ภาพ = ค่าความสว่าง 0–255 (Uint8Array ขนาด W×H) ใช้ได้ทั้งในเบราว์เซอร์และ Node
// แนวคิด: เส้นแนวนอนยาวเกือบเต็มตาราง = ขอบแถว · เส้นแนวตั้งที่ลากเต็มความสูงของหลายแถว = ขอบคอลัมน์
// แล้ววางคำ (จาก pdf.js หรือ OCR) ลงช่องตามตำแหน่ง — แยกคอลัมน์ได้แม่นกว่าการเดาจากช่องว่างระหว่างคำมาก
import { normThai, fixNumber, joinWords } from './pdf-table.js';

const DARK = 200; // ต่ำกว่านี้ = จุดมืด (เส้นตารางสีเทาอ่อนก็นับ)

/** RGBA → ค่าความสว่าง */
export function toGray(rgba, W, H) {
  const g = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  return g;
}
/** ค่าความสว่าง → RGBA (ใส่ใน ImageData/ส่งให้ OCR) */
export function toRgba(g, out) {
  const o = out || new Uint8ClampedArray(g.length * 4);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) { o[p] = o[p + 1] = o[p + 2] = g[i]; o[p + 3] = 255; }
  return o;
}

/** มุมเอียงของหน้าสแกน (องศา) — หามุมที่ทำให้จุดมืดเรียงเป็นแถวชัดที่สุด (เส้นตารางและบรรทัดข้อความ) */
export function skewAngle(g, W, H) {
  const s = Math.max(2, Math.round(Math.max(W, H) / 1200));
  const xs = [], ys = [];
  for (let y = 0; y < H; y += s) for (let x = 0; x < W; x += s) if (g[y * W + x] < 140) { xs.push(x); ys.push(y); }
  if (xs.length < 200) return 0;
  const step = Math.max(1, Math.floor(xs.length / 60000));
  const score = (deg) => {
    const t = Math.tan((deg * Math.PI) / 180);
    const bins = new Map();
    for (let i = 0; i < xs.length; i += step) { const k = Math.round((ys[i] - xs[i] * t) / s); bins.set(k, (bins.get(k) || 0) + 1); }
    let v = 0;
    for (const c of bins.values()) v += c * c;
    return v;
  };
  let best = 0, bestV = score(0);
  for (let d = -3; d <= 3.0001; d += 0.1) { const v = score(d); if (v > bestV) { bestV = v; best = d; } }
  for (let d = best - 0.1; d <= best + 0.1001; d += 0.02) { const v = score(d); if (v > bestV) { bestV = v; best = d; } }
  return Math.abs(best) < 0.05 ? 0 : Math.round(best * 100) / 100;
}
/**
 * 1.0.31 ภาพขาว-ดำล้วน (สแกนแบบแฟกซ์ 1 บิต — ไม่มีสีเทาเลย) ซึ่ง pdf.js วาดขยายเป็นขั้นบันได
 * OCR อ่านตัวเลขผิดมาก (ตัวอย่างจริง: ถูกเพียงครึ่งเดียว) → ต้องเกลี่ยขอบก่อน
 */
export function isBilevel(g) {
  let mid = 0, dark = 0, n = 0;
  for (let i = 0; i < g.length; i += 5) { n++; const v = g[i]; if (v < 128) dark++; if (v > 40 && v < 215) mid++; }
  return dark > n * 0.001 && mid < n * 0.002;
}
/** เกลี่ยขอบด้วยตัวกรอง 3×3 [1 2 1]/4 ทั้งสองแนว (ภาพขาว-ดำล้วน → มีขอบเทาเหมือนภาพสแกนปกติ) */
export function antialias(g, W, H) {
  const t = new Uint16Array(W * H), o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const r = y * W;
    for (let x = 0; x < W; x++) t[r + x] = g[r + Math.max(0, x - 1)] + 2 * g[r + x] + g[r + Math.min(W - 1, x + 1)];
  }
  for (let y = 0; y < H; y++) {
    const a = Math.max(0, y - 1) * W, b = y * W, c = Math.min(H - 1, y + 1) * W;
    for (let x = 0; x < W; x++) o[b + x] = (t[a + x] + 2 * t[b + x] + t[c + x] + 8) >> 4;
  }
  return o;
}
/** 1.0.30 หมุนภาพทีละ 90° ตามเข็มนาฬิกา (q = 1, 2, 3) → { g, W, H } — หน้าสแกนที่วางตารางแนวนอนบนกระดาษแนวตั้ง */
export function rotateQuarter(g, W, H, q) {
  q = ((q % 4) + 4) % 4;
  if (!q) return { g, W, H };
  const n = W * H;
  const o = new Uint8Array(n);
  if (q === 2) { for (let i = 0; i < n; i++) o[i] = g[n - 1 - i]; return { g: o, W, H }; }
  if (q === 1) { for (let y = 0; y < H; y++) { const r = y * W, c = H - 1 - y; for (let x = 0; x < W; x++) o[x * H + c] = g[r + x]; } }
  else { for (let y = 0; y < H; y++) { const r = y * W; for (let x = 0; x < W; x++) o[(W - 1 - x) * H + y] = g[r + x]; } }
  return { g: o, W: H, H: W };
}
/**
 * 1.0.30 แนวของบรรทัดข้อความในหน้าสแกน: 'h' = แนวนอน (ตั้งตรงหรือกลับหัว) · 'v' = แนวตั้ง (หน้าถูกหมุน 90°) · '' = บอกไม่ได้
 * ลบเส้นยาว (เส้นตาราง) แล้วเชื่อมช่องว่างสั้น ๆ ระหว่างตัวอักษร — บรรทัดข้อความจะกลายเป็นแถบยาวตามแนวของบรรทัด
 * เทียบความยาวเฉลี่ยของแถบแนวนอนกับแนวตั้ง (หน้าปกติ ~2.5–5 เท่า · หน้าหมุน ~0.2 เท่า)
 */
export function textOrientation(g, W, H) {
  const s = Math.max(1, Math.round(Math.max(W, H) / 1650));
  const w = Math.floor(W / s), h = Math.floor(H / s);
  const d = new Uint8Array(w * h);
  let dark = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y * s * W + x * s] < 150) { d[y * w + x] = 1; dark++; }
  if (dark < 500) return { dir: '', ratio: 0 };
  const L = Math.round(Math.max(w, h) * 0.03);
  const line = new Uint8Array(w * h);
  // เส้นยาว (เส้นตาราง/ขีดเส้นใต้) ไม่นับเป็นข้อความ
  for (let y = 0; y < h; y++) { let a = -1; for (let x = 0; x <= w; x++) { const v = x < w && d[y * w + x]; if (v && a < 0) a = x; else if (!v && a >= 0) { if (x - a > L) for (let k = a; k < x; k++) line[y * w + k] = 1; a = -1; } } }
  for (let x = 0; x < w; x++) { let a = -1; for (let y = 0; y <= h; y++) { const v = y < h && d[y * w + x]; if (v && a < 0) a = y; else if (!v && a >= 0) { if (y - a > L) for (let k = a; k < y; k++) line[k * w + x] = 1; a = -1; } } }
  for (let i = 0; i < d.length; i++) if (line[i]) d[i] = 0;
  const GAP = 8;
  // ความยาวเฉลี่ยของแถบหลังเชื่อมช่องว่าง ≤ GAP จุด
  const mean = (len, cnt, at) => {
    let tot = 0, n = 0;
    for (let i = 0; i < cnt; i++) {
      let start = -1, last = -1;
      for (let j = 0; j < len; j++) {
        if (!at(i, j)) continue;
        if (start < 0) start = j;
        else if (j - last > GAP + 1) { tot += last - start + 1; n++; start = j; }
        last = j;
      }
      if (start >= 0) { tot += last - start + 1; n++; }
    }
    return n ? tot / n : 0;
  };
  const hm = mean(w, h, (y, x) => d[y * w + x]);
  const vm = mean(h, w, (x, y) => d[y * w + x]);
  const ratio = vm ? hm / vm : 0;
  return { dir: ratio >= 1.6 ? 'h' : ratio > 0 && ratio <= 0.62 ? 'v' : '', ratio: Math.round(ratio * 100) / 100 };
}
/**
 * 1.0.30 ตัดส่วนกลางของหน้า (ความละเอียดเดิม ไม่ย่อ — ตัวอักษรเล็กยังอ่านได้) ขนาดไม่เกิน maxW × maxH จุด
 * ใช้ OCR ทดลองเลือกทิศทางของหน้าอย่างรวดเร็ว · กึ่งกลางพอดี จึงเทียบหน้าที่หมุน 90° กับ 270° ได้จากบริเวณเดียวกัน → { g, W, H }
 */
export function sampleCrop(g, W, H, maxW = 1800, maxH = 900) {
  const w = Math.min(W, maxW), h = Math.min(H, maxH);
  const x0 = Math.floor((W - w) / 2), y0 = Math.floor((H - h) / 2);
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) o.set(g.subarray((y0 + y) * W + x0, (y0 + y) * W + x0 + w), y * w);
  return { g: o, W: w, H: h };
}

const ocrLines = (data) => {
  const out = [];
  for (const b of data?.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) out.push(l);
  return out;
};
/**
 * 1.0.30 คุณภาพผล OCR: จำนวนอักษรของคำที่มั่นใจ (≥ 75%) และสัดส่วนต่ออักษรทั้งหมด
 * หน้าที่หมุนผิดทิศ OCR จะอ่านเป็นอักษรมั่ว ๆ ที่ความมั่นใจต่ำ → { good, total, ratio, nums }
 */
export function ocrQuality(data) {
  let good = 0, total = 0, nums = 0;
  const hs = [];
  for (const l of ocrLines(data)) for (const w of l.words || []) {
    const t = String(w.text || '').trim();
    if (!t) continue;
    total += t.length;
    if (w.confidence >= 75) good += t.length;
    if (/^\d{1,3}(,\d{3})*\.\d{2}$/.test(t)) { nums++; if (w.confidence >= 60) hs.push(w.bbox.y1 - w.bbox.y0); }
  }
  hs.sort((a, b) => a - b);
  // numH = ความสูงตัวเลขกลางของหน้า (จุด) — ใช้ตัดสินว่าตัวอักษรเล็กเกินไปจนควรวาดหน้าละเอียดขึ้น
  return { good, total, ratio: total ? good / total : 0, nums, numH: hs.length >= 5 ? hs[Math.floor(hs.length / 2)] : 0 };
}
/**
 * 1.0.30 ผล OCR (Tesseract blocks) → คำพร้อมตำแหน่ง { s, x, y, w, h, ln }
 * ทิ้งบรรทัดขยะ: ทุกคำสั้น (≤ 3 อักษร) และ ความมั่นใจเฉลี่ยต่ำ หรือเป็นแถบเตี้ย (เศษเส้นตาราง/จุดไข่ปลา/รอยปากกา)
 * ซึ่งเดิมถูกรวมเข้ากับข้อความในช่องเดียวกัน เช่น "a 2.1 งาน…" "zz รวมทั้งสิ้น"
 */
export function ocrWords(data, tag = '') {
  const lines = ocrLines(data);
  const hs = lines.filter((l) => (l.words || []).some((w) => String(w.text || '').trim().length >= 2 && w.confidence >= 75))
    .map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const med = hs.length ? hs[Math.floor(hs.length / 2)] : 0;
  const words = [];
  let li = 0;
  for (const l of lines) {
    li++;
    const ws = (l.words || []).filter((w) => w.confidence > 10 && String(w.text || '').trim());
    if (!ws.length) continue;
    const short = ws.every((w) => String(w.text).trim().length <= 3);
    const conf = ws.reduce((a, w) => a + w.confidence, 0) / ws.length;
    if (short && (conf < 55 || (med && l.bbox.y1 - l.bbox.y0 < med * 0.6 && conf < 85))) continue;
    for (const w of ws) words.push({ s: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0, ln: `${tag}.${li}` });
  }
  return words;
}

/** หมุนภาพรอบจุดกึ่งกลาง (แก้ความเอียง) — ขอบที่ว่างเป็นสีขาว */
export function rotateGray(g, W, H, deg) {
  if (!deg) return g;
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cx = W / 2, cy = H / 2;
  const o = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < H; y++) {
    const dy = y - cy;
    let xs = cx - cx * c - dy * s, ys = cy - cx * s + dy * c;
    for (let x = 0; x < W; x++, xs += c, ys += s) {
      // ประมาณค่าแบบ bilinear — ตัวอักษรเล็กและจุดทศนิยมไม่แตกเป็นขั้นบันได
      const xi = Math.floor(xs), yi = Math.floor(ys);
      if (xi < 0 || yi < 0 || xi >= W - 1 || yi >= H - 1) continue;
      const fx = xs - xi, fy = ys - yi, i = yi * W + xi;
      o[y * W + x] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + W] * (1 - fx) + g[i + W + 1] * fx) * fy;
    }
  }
  return o;
}

/** ช่วงจุดมืดต่อเนื่องในแนวนอน (ยอมให้ขาดได้เล็กน้อย) ที่ยาวอย่างน้อย min */
function hRuns(g, W, H, min, gap, y0 = 0, y1 = H) {
  const out = [];
  for (let y = y0; y < y1; y++) {
    const row = y * W;
    let s = -1, last = -1;
    for (let x = 0; x <= W; x++) {
      if (x < W && g[row + x] < DARK) { if (s < 0) s = x; last = x; continue; }
      if (s >= 0 && (x - last > gap || x === W)) { if (last - s + 1 >= min) out.push({ y, x0: s, x1: last }); s = -1; }
    }
  }
  return out;
}
/** รวมช่วงในแถวที่ติดกันเป็นเส้น { y0, y1, x0, x1 } */
function groupH(runs) {
  const lines = [];
  let active = [];
  for (const r of runs) {
    active = active.filter((l) => l.y1 >= r.y - 2);
    const l = active.find((k) => Math.min(k.x1, r.x1) - Math.max(k.x0, r.x0) > 0.5 * Math.min(k.x1 - k.x0, r.x1 - r.x0));
    if (l) { l.y1 = r.y; l.x0 = Math.min(l.x0, r.x0); l.x1 = Math.max(l.x1, r.x1); }
    else { const n = { y0: r.y, y1: r.y, x0: r.x0, x1: r.x1 }; lines.push(n); active.push(n); }
  }
  // เส้นเดียวกันที่ขาดเป็นท่อน (สแกนจาง) → ต่อกัน
  lines.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1) || a.x0 - b.x0);
  const out = [];
  for (const l of lines) {
    const p = out.find((k) => Math.abs((k.y0 + k.y1) - (l.y0 + l.y1)) <= 6 && l.x0 - k.x1 <= 24 && k.x0 - l.x1 <= 24);
    if (p) { p.x0 = Math.min(p.x0, l.x0); p.x1 = Math.max(p.x1, l.x1); p.y0 = Math.min(p.y0, l.y0); p.y1 = Math.max(p.y1, l.y1); } else out.push({ ...l });
  }
  return out;
}

/**
 * หาตารางในหน้า → null (ไม่มีเส้นตาราง) หรือ
 * { x0, x1, y0, y1, bands: [{ y0, y1, shaded }], cols: [{ x0, x1 }], lines: { h: [...], v: [...] } }
 */
export function findGrid(g, W, H) {
  const gap = Math.max(2, Math.round(W / 1500));
  const hl = groupH(hRuns(g, W, H, Math.max(30, Math.round(W * 0.02)), gap));
  const long = hl.filter((l) => l.x1 - l.x0 >= W * 0.3);
  if (long.length < 2) return null;
  const L = long.reduce((a, b) => (b.x1 - b.x0 > a.x1 - a.x0 ? b : a));
  const tol = W * 0.025;
  const full = long.filter((l) => l.x0 >= L.x0 - tol && l.x1 <= L.x1 + tol && (l.x1 - l.x0) >= (L.x1 - L.x0) * 0.6);
  if (full.length < 2) return null;
  const x0 = Math.min(...full.map((l) => l.x0)), x1 = Math.max(...full.map((l) => l.x1));
  const thick = Math.max(10, Math.round(H * 0.005));
  // ขอบแถว: เส้นบาง = กึ่งกลางเส้น · แถบสีเทา (เส้น "หนา") = ขอบบนและขอบล่าง
  let ys = [];
  const shadedAt = [];
  for (const l of full) {
    if (l.y1 - l.y0 + 1 > thick) { ys.push(l.y0, l.y1 + 1); shadedAt.push([l.y0, l.y1 + 1]); } else ys.push((l.y0 + l.y1 + 1) / 2);
  }
  ys.sort((a, b) => a - b);
  ys = ys.filter((y, i) => !i || y - ys[i - 1] > 6);
  const bands = [];
  for (let i = 0; i < ys.length - 1; i++) {
    const a = ys[i], b = ys[i + 1];
    if (b - a < 12) continue;
    bands.push({ y0: a, y1: b, shaded: shadedAt.some(([s, e]) => s <= a + 3 && e >= b - 3) });
  }
  if (!bands.length) return null;
  const y0 = bands[0].y0, y1 = bands[bands.length - 1].y1;
  // เส้นแนวตั้ง: ช่วงจุดมืดในแนวตั้งภายในตาราง จัดกลุ่มตามตำแหน่ง x
  const hs = bands.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
  const minV = Math.max(10, Math.round(hs[Math.floor(hs.length / 2)] * 0.6));
  const acc = new Float64Array(W);
  // แถบสีเทา (แถวรวม) มืดทั้งแถบ — ไม่นับเป็นเส้นแนวตั้ง
  const shadeY = new Uint8Array(H);
  for (const b of bands) if (b.shaded) for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(H, Math.ceil(b.y1)); y++) shadeY[y] = 1;
  for (let x = Math.max(0, Math.floor(x0) - 3); x <= Math.min(W - 1, Math.ceil(x1) + 3); x++) {
    let s = -1, last = -1;
    const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H - 1, Math.ceil(y1));
    for (let y = ya; y <= yb + gap + 1; y++) {
      if (y <= yb && !shadeY[y] && g[y * W + x] < DARK) { if (s < 0) s = y; last = y; continue; }
      if (s >= 0 && (y - last > gap || y > yb)) { if (last - s + 1 >= minV) acc[x] += last - s + 1; s = -1; }
    }
  }
  const cand = [];
  for (let x = 0; x < W; x++) {
    if (acc[x] < (y1 - y0) * 0.15) continue;
    const c = cand[cand.length - 1];
    if (c && x - c.x1 <= 2) { c.x1 = x; c.w += acc[x]; c.sx += x * acc[x]; } else cand.push({ x0: x, x1: x, w: acc[x], sx: x * acc[x] });
  }
  // ตรวจทีละแถบว่ามีเส้นจริง (ลากเกือบเต็มความสูงของแถบ) — ขีดของตัวอักษรที่บังเอิญตรงกันจะไม่ผ่าน
  const present = (cx, b) => {
    const a = Math.ceil(b.y0) + 3, e = Math.floor(b.y1) - 3;
    if (e <= a) return false;
    let on = 0;
    for (let y = a; y <= e; y++) {
      const row = y * W;
      for (let x = Math.max(0, cx - 2); x <= Math.min(W - 1, cx + 2); x++) if (g[row + x] < DARK) { on++; break; }
    }
    return on >= (e - a + 1) * 0.8;
  };
  const vx = [];
  for (const c of cand) {
    const cx = Math.round(c.sx / c.w);
    const plain = bands.filter((b) => !b.shaded);
    const n = plain.filter((b) => present(cx, b)).length;
    if (n >= Math.max(2, plain.length * 0.25)) vx.push(cx);
  }
  // ขอบซ้าย/ขวาของตาราง: ใช้ตำแหน่งเส้นแนวตั้งจริงที่อยู่ใกล้ที่สุด (หน้าสแกนอาจไม่ตรงกับปลายเส้นแนวนอน)
  const snap = (x) => {
    let bx = Math.round(x), bv = -1;
    for (let k = Math.max(0, Math.round(x) - 10); k <= Math.min(W - 1, Math.round(x) + 10); k++) if (acc[k] > bv) { bv = acc[k]; bx = k; }
    return bv > (y1 - y0) * 0.3 ? bx : Math.round(x);
  };
  let xs = [snap(x0), ...vx.filter((x) => x > x0 + 8 && x < x1 - 8), snap(x1)].sort((a, b) => a - b);
  xs = xs.filter((x, i) => !i || x - xs[i - 1] > 8);
  const cols = [];
  for (let i = 0; i < xs.length - 1; i++) cols.push({ x0: xs[i], x1: xs[i + 1] });
  if (cols.length < 2) return null;
  return { x0, x1, y0, y1, bands, cols, lines: { h: hl.filter((l) => l.x1 - l.x0 >= W * 0.02), v: xs } };
}

/** ค่าแบ่งขาว/ดำอัตโนมัติ (Otsu) จากฮิสโทแกรม — จำกัดช่วงไว้กันหน้าที่แทบไม่มีตัวอักษร */
export function otsu(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let wB = 0, sB = 0, best = 0, th = 160;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = g.length - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = t; }
  }
  return Math.max(110, Math.min(200, th));
}

/**
 * เตรียมภาพสำหรับ OCR (ยังเป็นภาพสีเทา — ให้ OCR แบ่งขาวดำเอง ซึ่งดีกว่ากับหน้าสแกน)
 * ลบเส้นตาราง = ช่วงจุดมืดที่ยาวต่อเนื่องกว่าขีดของตัวอักษร (ตัวอักษรที่ชิดเส้นจึงยังอยู่) · พื้นแถบสีเทาเป็นสีขาว · ลบจุดรบกวนเล็ก ๆ
 */
/** หน้าสแกน/ภาพถ่าย: มีจุดสีเทาอ่อน (เนื้อกระดาษ ฝุ่น) มาก — หน้าที่วาดจากไฟล์มีเฉพาะขอบตัวอักษร (< 1%) */
export function isScanLike(g) {
  let light = 0, white = 0;
  for (let i = 0; i < g.length; i += 3) { const v = g[i]; if (v > 245) white++; else if (v > 200) light++; }
  return light / Math.max(1, light + white) > 0.03;
}

/**
 * หน้าสแกน: ลบเส้นยาวทั้งแนวนอน/แนวตั้ง (ยอมให้เส้นขาดได้ 3 จุด) ขยายบริเวณที่ลบ 2 จุด แล้วลบฝุ่น (กรอบ 7×7 มีจุดมืด ≤ 6)
 * วิธีนี้ทดสอบแล้วอ่านตัวเลขในหน้าสแกนได้ดีที่สุด (ภาพยังเป็นสีเทา ให้ OCR แบ่งขาวดำเอง)
 */
function cleanScan(g, W, H) {
  const o = new Uint8Array(g);
  const dark = new Uint8Array(W * H);
  for (let i = 0; i < dark.length; i++) dark[i] = g[i] < 175 ? 1 : 0;
  const mask = new Uint8Array(W * H);
  const minH = Math.max(40, Math.floor(W / 50)), minV = Math.max(40, Math.floor(H / 50)), GAP = 3;
  // 1.0.30 ความหนาในแนวตั้งฉากของจุดมืดแต่ละจุด — เส้นตารางบาง (≤ T จุด) · ตัวอักษรที่ชิดกันจนเป็นแถบยาว (ฐานตัวอักษรมีเชิง/ตัวหนา)
  // มีก้านตัวอักษรสูงตัดผ่าน จึงไม่ถูกลบเป็นเส้น (เดิมลบไปทั้งแถบ เช่น "Membrane" "4,984,060.00" จางหายจน OCR อ่านไม่ได้)
  const T = Math.max(8, Math.round(Math.min(W, H) / 250));
  const across = (len, n, at) => {
    const o = new Uint16Array(W * H);
    for (let a = 0; a < n; a++) {
      let b = 0;
      while (b < len) {
        if (!dark[at(a, b)]) { b++; continue; }
        let e = b; while (e < len && dark[at(a, e)]) e++;
        const v = Math.min(65535, e - b);
        for (let k = b; k < e; k++) o[at(a, k)] = v;
        b = e;
      }
    }
    return o;
  };
  const vlen = across(H, W, (x, y) => y * W + x), hlen = across(W, H, (y, x) => y * W + x);
  const scan = (len, n, at, min, thick) => {
    for (let a = 0; a < n; a++) {
      let s = -1, last = -1;
      for (let b = 0; b <= len; b++) {
        const on = b < len && dark[at(a, b)];
        if (on) { if (s < 0) s = b; last = b; continue; }
        if (s >= 0 && (b - last > GAP || b === len)) {
          const L = last - s + 1;
          if (L >= min) {
            let d = 0, thin = 0;
            for (let k = s; k <= last; k++) { const i = at(a, k); if (dark[i]) { d++; if (thick[i] <= T) thin++; } }
            // เส้นจริง: บางเกือบตลอดแนว · แถบทึบยาวมาก (แถบสีเทาในหน้าสแกน) ลบเหมือนเดิม
            if (thin >= d * 0.85 || (d >= L * 0.97 && L >= len * 0.3 && thin < d * 0.3)) for (let k = s; k <= last; k++) mask[at(a, k)] = 1;
          }
          s = -1;
        }
      }
    }
  };
  scan(W, H, (y, x) => y * W + x, minH, vlen);
  scan(H, W, (x, y) => y * W + x, minV, hlen);
  // ขยายบริเวณเส้น 2 จุด (ตารางผลรวมสะสมของ mask) แล้วทำเป็นสีขาว
  const M = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += mask[y * W + x]; M[(y + 1) * (W + 1) + x + 1] = M[y * (W + 1) + x + 1] + row; } }
  const sum = (T, xa, ya, xb, yb) => T[yb * (W + 1) + xb] - T[ya * (W + 1) + xb] - T[yb * (W + 1) + xa] + T[ya * (W + 1) + xa];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (sum(M, Math.max(0, x - 2), Math.max(0, y - 2), Math.min(W, x + 3), Math.min(H, y + 3))) { o[y * W + x] = 255; dark[y * W + x] = 0; }
  }
  const S = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += dark[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; } }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (dark[y * W + x] && sum(S, Math.max(0, x - 3), Math.max(0, y - 3), Math.min(W, x + 4), Math.min(H, y + 4)) <= 6) o[y * W + x] = 255;
  }
  return o;
}

export function cleanForOcr(g, W, H, grid, { scan = isScanLike(g) } = {}) {
  if (scan) return cleanScan(g, W, H);
  // หน้าที่วาดจากไฟล์ (ตัวอักษรเป็นเส้นวาด): ลบเฉพาะเส้นตาราง ไม่ลบจุดเล็ก ๆ (จุดทศนิยมของตัวอักษรขนาดเล็กจางมาก)
  const o = new Uint8Array(g);
  const th = otsu(g);
  if (grid) {
    const hs = grid.bands.map((b) => b.y1 - b.y0).sort((a, b) => a - b);
    const bandH = hs[Math.floor(hs.length / 2)] || 40;
    const minH = Math.max(40, Math.round(W * 0.02)), minV = Math.max(28, Math.round(bandH * 0.75)), GAP = 3;
    const ya = Math.max(0, Math.floor(grid.y0) - 8), yb = Math.min(H - 1, Math.ceil(grid.y1) + 8);
    const xa = Math.max(0, Math.floor(grid.x0) - 8), xb = Math.min(W - 1, Math.ceil(grid.x1) + 8);
    const LINE = 215;
    const kill = new Uint8Array(W * H);
    // แนวนอน
    for (let y = ya; y <= yb; y++) {
      let s = -1, last = -1;
      for (let x = xa; x <= xb + GAP + 1; x++) {
        if (x <= xb && g[y * W + x] < LINE) { if (s < 0) s = x; last = x; continue; }
        if (s >= 0 && (x - last > GAP || x > xb)) { if (last - s + 1 >= minH) for (let k = s; k <= last; k++) kill[y * W + k] = 1; s = -1; }
      }
    }
    // แนวตั้ง
    for (let x = xa; x <= xb; x++) {
      let s = -1, last = -1;
      for (let y = ya; y <= yb + GAP + 1; y++) {
        if (y <= yb && g[y * W + x] < LINE) { if (s < 0) s = y; last = y; continue; }
        if (s >= 0 && (y - last > GAP || y > yb)) { if (last - s + 1 >= minV) for (let k = s; k <= last; k++) kill[k * W + x] = 1; s = -1; }
      }
    }
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const i = y * W + x;
      if (kill[i]) { o[i] = 255; continue; }
      // ขอบเส้นที่จางกว่า (ติดกับเส้นที่ลบ)
      if (g[i] > th - 20 && ((x > 0 && kill[i - 1]) || (x < W - 1 && kill[i + 1]) || (y > 0 && kill[i - W]) || (y < H - 1 && kill[i + W]))) o[i] = 255;
    }
    // แถบสีเทา: เก็บเฉพาะตัวอักษรสีเข้ม
    for (const b of grid.bands) if (b.shaded) {
      for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(H, Math.ceil(b.y1)); y++) for (let x = xa; x <= xb; x++) if (o[y * W + x] > 120) o[y * W + x] = 255;
    }
  }
  return o;
}

/**
 * แยกคอลัมน์ออกจากกันด้วยช่องว่างสีขาว (ภาพใหม่) ก่อน OCR — ข้อความคนละช่องที่ชิดกันจะไม่ถูกอ่านรวมเป็นคำเดียว
 * คืน { img, W, H, back(words) } — back() แปลงตำแหน่งคำกลับเป็นพิกัดของภาพเดิม
 */
export function explodeColumns(c, W, H, grid, gap = 48) {
  const y0 = Math.max(0, Math.floor(grid.y0) - 4), y1 = Math.min(H, Math.ceil(grid.y1) + 4);
  const parts = [];
  let dx = gap;
  for (const col of grid.cols) {
    const sx0 = Math.max(0, Math.floor(col.x0) + 2), sx1 = Math.min(W, Math.ceil(col.x1) - 1);
    if (sx1 - sx0 < 4) continue;
    parts.push({ sx0, sx1, dx, col });
    dx += sx1 - sx0 + gap;
  }
  const W2 = dx, H2 = y1 - y0;
  const img = new Uint8Array(W2 * H2).fill(255);
  for (const p of parts) for (let y = 0; y < H2; y++) img.set(c.subarray((y + y0) * W + p.sx0, (y + y0) * W + p.sx1), y * W2 + p.dx);
  const back = (words) => words.map((w) => {
    const p = parts.find((k) => w.x + w.w / 2 >= k.dx - gap / 2 && w.x + w.w / 2 < k.dx + (k.sx1 - k.sx0) + gap / 2) || parts[0];
    const x = Math.max(p.sx0, Math.min(p.sx1 - 1, w.x - p.dx + p.sx0));
    const x1 = Math.max(x + 1, Math.min(p.sx1, w.x + w.w - p.dx + p.sx0));
    return { ...w, x, w: x1 - x, y: w.y + y0, col: grid.cols.indexOf(p.col) };
  });
  return { img, W: W2, H: H2, back };
}

/** หน่วยที่ OCR/PDF อ่านมาแบบมีช่องว่าง/จุดเกิน ("ตร ม . ." "ลบม" "กก") → รูปแบบมาตรฐาน */
const UNITS = { 'ตรม': 'ตร.ม.', 'ลบม': 'ลบ.ม.', 'ตรว': 'ตร.ว.', 'ตรซม': 'ตร.ซม.', 'กก': 'กก.', 'ม': 'ม.', 'มม': 'มม.', 'ซม': 'ซม.', 'กม': 'กม.', 'ลบซม': 'ลบ.ซม.',
  'nn': 'กก.', 'AA': 'กก.', 'an': 'กก.', 'fin': 'กก.', // OCR อ่าน "กก." เป็นอักษรอังกฤษ
  'ป': 'ม.', 'บ': 'ม.', 'I': 'ม.', 'u': 'ม.', 'J': 'ม.' }; // 1.0.30 "ม." ตัวเล็กในหน้าสแกน
const WORD_UNITS = /^(ชุด|ต้น|จุด|แผ่น|ท่อน|เส้น|ตัว|บาน|ชิ้น|อัน|งาน|เหมา|เหมารวม|ลิตร|ตัน|ถุง|ก้อน|คู่|หลุม|ป้าย|ม้วน|วง|โคม|เครื่อง|ระบบ|แห่ง|หลัง|ลูก|กล่อง|ถัง|ชม|ชั่วโมง|วัน|เดือน|คน|ครั้ง|เที่ยว|รอบ|เมตร|ตารางเมตร|ลูกบาศก์เมตร|กิโลกรัม|แผง|ตู้|ท่อ|ชั้น|กระสอบ|ขวด|แกลลอน|กระป๋อง|ห่อ|มัด|ด้าน|ช่อง|ต่อ|หัว|ใบ|ก้าน|LS|L\.S\.|lot|set|ea|pcs)$/i;
/** 1.0.30 หน่วยที่รู้จัก (หลังทำให้เป็นรูปแบบมาตรฐาน) — ใช้หาคอลัมน์หน่วยและช่องหน่วยที่ OCR อ่านเพี้ยน */
const UNIT_VALUES = new Set(Object.values(UNITS));
export function knownUnit(v) {
  const u = normUnit(v);
  return !!u && (UNIT_VALUES.has(u) || WORD_UNITS.test(u.replace(/[\s.]/g, '')) || /^(m|m2|m3|kg|ton|set|ea|pcs|lot|ls|l\.s\.|job|unit|pair|no|nos)\.?$/i.test(u));
}
export function normUnit(v) {
  const t = String(v ?? '').replace(/[|“”"'`~_©]/g, '').trim();
  if (!t) return '';
  const k = t.replace(/[\s.:;,\-]/g, '');
  if (UNITS[k]) return UNITS[k];
  if (WORD_UNITS.test(k)) return k;
  // 1.0.30 สระ/วรรณยุกต์ลอยที่ OCR เติมเข้ามา ("ตรูม" → ตร.ม.)
  const k2 = k.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
  if (k2 !== k && UNITS[k2]) return UNITS[k2];
  // อักษรเกินหนึ่งตัวหน้าหน่วยย่อ ("คตรม" → ตร.ม.)
  if (k2.length >= 4 && UNITS[k2.slice(1)] && k2.slice(1).length >= 3) return UNITS[k2.slice(1)];
  return t.replace(/\s*\.\s*/g, '.').replace(/[\s:;,\-]+$/, '').replace(/\s+/g, ' ').trim();
}
/** เศษจาก OCR ในช่อง: เส้นแนวตั้ง "|" เครื่องหมายลอย ๆ ที่ต้น/ท้ายข้อความ */
export function cleanCell(v) {
  let t = String(v ?? '').replace(/[|¦]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[\s\u0E31\u0E34-\u0E3A\u0E47-\u0E4E“”"'`~_:;,.]+(?=\S)/, '');
  t = t.replace(/(\s+[.\-–:;,'"“”`~_©®°]+)+$/, '').replace(/^[.\-–:;,'"“”`~_©®°\s]+$/, '');
  return t.trim();
}

/**
 * คำ (พิกัดภาพเดียวกับตาราง) → แถวของข้อความทีละช่อง · คำนอกตารางไม่ใช้ (หัวกระดาษ ตัวหนังสือแนวตั้งที่ขอบ)
 * คำที่รู้คอลัมน์แล้ว (w.col จาก OCR ทีละคอลัมน์) ลงคอลัมน์นั้น · คำจาก PDF ข้อความ (w.start) ลงคอลัมน์ที่จุดเริ่มคำอยู่
 * (ข้อความยาวที่ล้นไปช่องว่างข้าง ๆ แบบ Excel จึงไม่ปนกับช่องจำนวน) · อื่น ๆ ลงคอลัมน์ที่คำทับ ≥ 30%
 */
// จำนวนเงิน/ปริมาณที่มีทศนิยม 2 ตำแหน่ง (ใช้บอกว่าบรรทัดนั้นเป็นแถวรายการ)
const MONEY = /^\(?-?\d{1,3}(?:,\d{3})*\.\d{2}\)?$/;
const ITEM_NO = /^\d{1,3}(?:\.\d{1,3}){0,4}\.?$/;
/** ข้อความของช่อง: รวมคำเป็นบรรทัด (OCR line เดียวกัน หรือความสูงทับกัน ≥ 40%) แล้วต่อบรรทัดด้วยช่องว่าง */
function cellText(ws) {
  if (!ws.length) return '';
  // บรรทัดในช่อง: บรรทัดเดียวกันตาม OCR (ln) หรือช่วงความสูงที่ทับกัน ≥ 40% — สระบน/วรรณยุกต์ทำให้กึ่งกลางคำไม่เท่ากัน
  const lines = [];
  for (const w of [...ws].sort((a, b) => a.y - b.y)) {
    const l = lines.find((k) => (w.ln != null && k.ln === w.ln)
      || (w.ln == null && Math.min(k.y1, w.y + w.h) - Math.max(k.y0, w.y) >= Math.min(k.y1 - k.y0, w.h) * 0.4));
    if (l) { l.ws.push(w); l.y0 = Math.min(l.y0, w.y); l.y1 = Math.max(l.y1, w.y + w.h); }
    else lines.push({ ln: w.ln, y0: w.y, y1: w.y + w.h, ws: [w] });
  }
  return fixNumber(cleanCell(normThai(lines.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1)).map((l) => {
    const hs = l.ws.map((w) => w.h).sort((a, b) => a - b);
    return joinWords(l.ws.sort((a, b) => a.x - b.x), hs[Math.floor(hs.length / 2)]);
  }).join(' '))));
}
/** คำทั้งแถบ (ทุกช่อง) → บรรทัดข้อความตามแนวตั้ง */
function bandLines(entries) {
  const lines = [];
  // OCR: บรรทัดเดียวกันตาม ln · ข้อความจากไฟล์ (ไม่มี ln): กึ่งกลางคำใกล้กึ่งกลางบรรทัด (ไม่ใช้ "อยู่ในกรอบบรรทัด" — อักษรไทยที่มีสระบน/ล่างสูง ทำให้บรรทัดติดกันเป็นพืด)
  for (const e of [...entries].sort((a, b) => a.cy - b.cy)) {
    const l = lines.find((k) => (e.ln != null ? k.ln === e.ln : k.ln == null && Math.abs(e.cy - k.cs / k.n) <= Math.max(4, e.h * 0.5)));
    if (l) { l.es.push(e); l.y0 = Math.min(l.y0, e.y); l.y1 = Math.max(l.y1, e.y + e.h); l.cs += e.cy; l.n++; }
    else lines.push({ ln: e.ln, y0: e.y, y1: e.y + e.h, es: [e], cs: e.cy, n: 1 });
  }
  return lines.sort((a, b) => a.cs / a.n - b.cs / b.n);
}
/**
 * 1.0.31 แถบที่มีหลายรายการ (ตารางที่เส้นคั่นแถวเป็นเส้นประ/ไม่มีเส้น จึงหาเส้นแนวนอนไม่เจอ) → แยกเป็นแถวตามบรรทัด
 * ใช้เมื่อในแถบมีบรรทัดที่เริ่มแถวใหม่ได้อย่างน้อย 2 บรรทัด (มีจำนวนเงิน / เลขลำดับ / แถวรวม)
 * บรรทัดข้อความอื่น (รายละเอียดที่ขึ้นบรรทัดใหม่) ต่อกับแถวก่อนหน้า → [{ y0, y1, es }] หรือ null (ไม่ต้องแยก)
 */
function splitBand(band, entries) {
  const lines = bandLines(entries);
  // บรรทัดที่เริ่มแถวใหม่: มีจำนวนเงิน · ขึ้นต้นด้วยเลขลำดับ/มีข้อความในคอลัมน์แรก · แถวรวม ("รวมข้อ 1")
  const starts = lines.map((l) => {
    const xs = [...l.es].sort((a, b) => a.x - b.x);
    return l.es.some((e) => MONEY.test(e.s)) || l.es.some((e) => e.col === 0) || ITEM_NO.test(xs[0].s) || /^รวม/.test(xs.map((e) => e.s).join(''));
  });
  if (starts.filter(Boolean).length < 2) return null;
  const groups = [];
  lines.forEach((l, i) => {
    if (!groups.length || starts[i]) groups.push({ y0: l.y0, y1: l.y1, es: [...l.es] });
    else { const g = groups[groups.length - 1]; g.es.push(...l.es); g.y1 = Math.max(g.y1, l.y1); }
  });
  // ขอบของแถวย่อย: กึ่งกลางระหว่างบรรทัด (ใช้ตัดภาพช่องเมื่ออ่านซ้ำ)
  return groups.map((g, i) => ({
    y0: i ? (groups[i - 1].y1 + g.y0) / 2 : band.y0,
    y1: i < groups.length - 1 ? (g.y1 + groups[i + 1].y0) / 2 : band.y1,
    es: g.es,
  }));
}
/**
 * คำ (พิกัดในหน้าเดิม) → แถวของตาราง ตามแถบแนวนอน × คอลัมน์ · rows.bands = ขอบบน/ล่างของแต่ละแถว
 * split = false: ใช้แถบตามที่ให้มาเป๊ะ (อ่านซ้ำแล้ววางลงแถวเดิม)
 */
export function gridRows(grid, words, { split = true } = {}) {
  const { bands, cols } = grid;
  const cells = bands.map(() => cols.map(() => []));
  for (const w of words || []) {
    const s = String(w.s || '').trim();
    if (!s || !(w.h > 0)) continue;
    const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
    if ((w.start ? w.x + 1 : cx) < grid.x0 || cx > grid.x1 + (w.start ? 1e9 : 0) || cy < grid.y0 || cy > grid.y1) continue;
    const b = bands.findIndex((k) => cy >= k.y0 && cy < k.y1);
    if (b < 0) continue;
    let hit;
    if (w.col != null && w.col >= 0) hit = [w.col];
    else if (w.start) { const i = cols.findIndex((c) => w.x + 1 >= c.x0 && w.x + 1 < c.x1); hit = [i >= 0 ? i : 0]; }
    else {
      const ov = cols.map((c) => Math.min(c.x1, w.x + w.w) - Math.max(c.x0, w.x));
      hit = ov.map((v, i) => (v >= Math.max(1, w.w) * 0.3 ? i : -1)).filter((i) => i >= 0);
      if (!hit.length) { let bi = 0; ov.forEach((v, i) => { if (v > ov[bi]) bi = i; }); hit = [bi]; }
    }
    for (const i of hit) cells[b][i].push({ ...w, s, cy });
  }
  const rows = [], rb = [];
  bands.forEach((band, bi) => {
    const parts = split ? splitBand(band, cells[bi].flatMap((ws, c) => ws.map((w) => ({ ...w, col: c })))) : null;
    if (!parts) {
      const row = cells[bi].map(cellText);
      row.shaded = band.shaded;
      rows.push(row); rb.push(band);
      return;
    }
    for (const p of parts) {
      const row = cols.map((_, c) => cellText(p.es.filter((e) => e.col === c)));
      row.shaded = band.shaded;
      rows.push(row); rb.push({ y0: p.y0, y1: p.y1, shaded: band.shaded });
    }
  });
  rows.bands = rb;
  return rows;
}
