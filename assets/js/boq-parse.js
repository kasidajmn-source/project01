// 1.0.26 แยกส่วนอ่านตาราง BOQ (ไม่แตะหน้าเว็บ) ออกจาก boq-import.js — ใช้กับ Excel/CSV/วางข้อมูล/PDF และทดสอบใน Node ได้
import { num } from './calc.js';
import { normUnit } from './pdf-grid.js';

export const FIELDS = [
  ['group', 'หมวดงาน', (l) => /หมวด|group|section/i.test(l)],
  // OCR อ่าน "ลำดับที่" เป็น "ลาคบท" / "-- ลำดับ" ได้ (ด → ค, มีเศษเส้นนำหน้า)
  ['no', 'ลำดับ', (l) => /^(ล[ำา]?ด[ัั]?บ|ลาดบ|ที่|no\.?|item)(\s|ที่|$)/i.test(l) || /^[^ก-๙A-Za-z]{0,4}ล.?[ดค].?บ/.test(l)],
  ['desc', 'รายการ', (l) => /รายการ|รายละเอียด|description/i.test(l)],
  ['unit', 'หน่วย', (l) => /^(หน่วย|หนวย|unit)(\s|$)/i.test(l)],
  // OCR มักอ่าน "จำนวน" เป็น "จานวน/จ้านวน" — ใช้ส่วน "นวน" แทน
  ['qty', 'ปริมาณ', (l) => /นวน|ปริมาณ|qty|quantity/i.test(l) && !/เงิน|amount|ราคา/i.test(l)],
  ['mat', 'ค่าวัสดุ/หน่วย', (l) => /วัสดุ|material/i.test(l) && !/นวนเงิน|amount|^รวม|และค่าแรง/i.test(l)],
  ['labor', 'ค่าแรง/หน่วย', (l) => /แรง|labou?r/i.test(l) && !/นวนเงิน|amount|^รวม|วัสดุและ/i.test(l)],
  ['price', 'ราคารวม/หน่วย', (l) => /ราคาต่อหน่วย|หน่วยละ|unit\s*price|ราคา\/หน่วย/i.test(l) && !/วัสดุ|แรง/i.test(l)],
  // 1.0.27 ช่องจำนวนเงิน — ใช้ตรวจ/แก้ตัวเลขที่อ่านผิด และรายการเหมารวม (มีแต่ยอดเงิน)
  ['matAmt', 'ค่าวัสดุ (จำนวนเงิน)', (l) => /วัสดุ|material/i.test(l) && /นวนเงิน|amount/i.test(l) && !/^รวม/.test(l)],
  ['laborAmt', 'ค่าแรง (จำนวนเงิน)', (l) => /แรง|labou?r/i.test(l) && /นวนเงิน|amount/i.test(l) && !/^รวม/.test(l)],
  // 1.0.30 ใบส่งมอบงาน/ใบแจ้งปริมาณ: "หน่วยละ" + "เป็นราคา" / "เป็นเงิน"
  ['amount', 'รวมเป็นเงิน', (l) => /^รวม|ค่าวัสดุและค่า|รวมเป็นเงิน|เป็นราคา|เป็นเงิน|total/i.test(l) && !/ต่อหน่วย|ส่งไปแล้ว|ครั้งก่อน|สะสม/.test(l)],
];
const KEYWORDS = /ล[ำา]ดับ|ลาดบ|รายการ|หน่วย|หนวย|นวน|ปริมาณ|วัสดุ|แรง|ราคา|description|qty|unit|item/i;
export const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

export function detectHeader(rows) {
  let best = 0, bestScore = 0;
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const score = rows[r].filter((c) => typeof c === 'string' && KEYWORDS.test(c)).length;
    if (score > bestScore) { best = r; bestScore = score; }
  }
  const next = rows[best + 1] || [];
  const twoRow = next.some((c) => typeof c === 'string' && /ต่อหน่วย|หน่วยละ|จ[ำา]นวนเงิน|ราคา/.test(c))
    && next.filter((c) => typeof c === 'number').length < 2;
  return { headerRow: best, twoRow };
}

export function labels(rows, h, twoRow) {
  const top = rows[h] || [], sec = twoRow ? (rows[h + 1] || []) : [];
  const width = Math.max(...rows.slice(h, h + 30).map((r) => r.length), 1);
  const out = [];
  let last = '';
  for (let c = 0; c < width; c++) {
    let t = String(top[c] ?? '').replace(/\s+/g, ' ').trim();
    if (!t && twoRow && String(sec[c] ?? '').trim()) t = last; else if (t) last = t;
    const s = String(sec[c] ?? '').replace(/\s+/g, ' ').trim();
    out.push([t, s].filter(Boolean).join(' '));
  }
  return out;
}

export function guessMap(labs) {
  const map = {}, used = new Set();
  for (const [f, , test] of FIELDS) {
    const i = labs.findIndex((l, k) => !used.has(k) && l && test(l));
    if (i >= 0) { map[f] = i; used.add(i); }
  }
  return map;
}

const LEAD_NO = /^(\d{1,3}(?:\.\d{1,3}){1,4})\.?\s+(\S.*)$/;
/** เลขลำดับที่มาถัดจาก no ได้: ข้อย่อยแรก ข้อถัดไป และข้อถัดไปของระดับบน ("3.1.3" → 3.1.3.1, 3.1.4, 3.2, 4) */
const nextNos = (no) => {
  const p = no.split('.').map(Number);
  const out = [[...p, 1].join('.')];
  for (let i = p.length - 1; i >= 0; i--) out.push([...p.slice(0, i), p[i] + 1].join('.'));
  return out;
};
/**
 * 1.0.30 เลขลำดับที่ขึ้นต้นช่องรายการของ PDF/OCR ซึ่งอ่านมาไม่สะอาด — ยอมรับเมื่อเป็นเลขที่ควรมาถัดไป (exp) เท่านั้น
 * "a 2.1 งาน…" (เศษอักษรนำหน้า) · "5 2 งาน…" (จุดหายกลายเป็นช่องว่าง) · "42 งาน…" · "72ค่าใช้จ่าย…" (ไม่มีช่องว่าง)
 */
/**
 * 1.0.30 ตัวเลขจาก OCR ที่จุลภาค/จุดสลับกัน ("3,587.139.44" "1.200.00") → "3587139.44" — ช่องท้ายที่มี 1–2 หลักคือทศนิยม
 * ใช้เมื่อมีตัวคั่นอย่างน้อย 2 ตัว (กลุ่มหลักพัน + ทศนิยม) เท่านั้น ค่าอื่นคืนตามเดิม
 */
export function pdfNumText(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  // จุดทศนิยมที่ OCR อ่านเป็นช่องว่าง ("475 24" "306,143 54")
  let m = /^(\d{1,3}(?:,\d{3})*|\d+)\s(\d{2})$/.exec(s);
  if (m) return `${m[1].replace(/,/g, '')}.${m[2]}`;
  // จุดหายหลังศูนย์นำหน้า ("050" = 0.50)
  m = /^0(\d{2})$/.exec(s);
  if (m) return `0.${m[1]}`;
  const t = s.replace(/\s+/g, '');
  m = /^(-?\d{1,3})((?:[.,]\d{3})+)[.,](\d{1,2})$/.exec(t);
  return m ? `${m[1]}${m[2].replace(/[.,]/g, '')}.${m[3]}` : v;
}
export function pdfLeadNo(desc, exp) {
  const ok = (n) => exp.includes(n);
  const toks = String(desc || '').split(/\s+/).filter(Boolean);
  for (let skip = 0; skip <= 4 && skip < toks.length; skip++) {
    if (skip && !/^\S{1,2}$/.test(toks[skip - 1])) break;
    // จุดของเลขลำดับที่ OCR อ่านเป็นจุลภาค ("4,2 งาน…")
    const rest = toks.slice(skip).join(' ').replace(/^(\d{1,3}),(\d{1,3})(?=[\s.])/, '$1.$2');
    let m = /^(\d{1,3}(?:\.\d{1,3}){0,4})\.?\s+(\S.*)$/.exec(rest);
    if (m) {
      if (ok(m[1])) return { no: m[1], desc: m[2] };
      const nx = exp.find((c) => c.includes('.') && c.replace(/\./g, '') === m[1].replace(/\./g, ''));
      if (nx) return { no: nx, desc: m[2] };
    }
    m = /^(\d{1,2})\s(\d{1,2})\.?\s+(\S.*)$/.exec(rest);
    if (m && ok(`${m[1]}.${m[2]}`)) return { no: `${m[1]}.${m[2]}`, desc: m[3] };
    m = /^(\d{2,4})\.?([ก-๙A-Za-z(].*)$/.exec(rest);
    if (m) { const nx = exp.find((c) => c.includes('.') && c.replace(/\./g, '') === m[1]); if (nx) return { no: nx, desc: m[2] }; }
  }
  return null;
}
const LUMP = /เหมา|lump|^ls$|l\.s\./i;
// แถวลงนาม/หมายเหตุท้ายตาราง (OCR ของ "ลงชื่อ" อาจเป็น "ลงชี")
const SIGN = /ลงช[ืี]|ผู้รับจ้าง|ประธานกรรมการ|กรรมการตรวจ|ผู้ควบคุมงาน/;
const r2 = (x) => Math.round(x * 100) / 100;
/** ตัวเลขในช่อง: ว่าง = NaN · "-" = 0 */
const cellNum = (v) => {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').trim();
  if (!t) return NaN;
  if (/^[-–—]+$/.test(t)) return 0;
  return /\d/.test(t) ? num(t) : NaN;
};

/** ตัวเลขที่ OCR อ่านจุดทศนิยมหาย ("15594" แทน "155.94") → ค่าที่เป็นไปได้ */
const alts = (v, raw, alt) => {
  const out = [v];
  // 1.0.30 ค่าที่ OCR อ่านซ้ำ (อ่านเฉพาะตัวเลข) ของช่องเดียวกัน
  if (alt != null && /\d/.test(String(alt))) {
    const a = num(pdfNumText(String(alt)));
    if (Number.isFinite(a) && a > 0 && !out.includes(a)) out.push(a);
  }
  const t = String(raw ?? '');
  if (Number.isFinite(v) && v >= 10 && /\d/.test(t) && !/\./.test(t)) out.push(r2(v / 100), r2(v / 10));
  // 1.0.30 จุลภาคหลักพันที่ OCR อ่านเป็นจุด ("1.250" แทน "1,250")
  if (Number.isFinite(v) && /^\s*\d{1,3}\.\d{3}\s*$/.test(t)) out.push(r2(v * 1000));
  return out;
};
const digits = (v) => (Number.isFinite(v) ? v.toFixed(2).replace(/\D/g, '').replace(/^0+/, '') : '');
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/**
 * 1.0.27 ตรวจตัวเลขของแถวด้วยความสัมพันธ์ จำนวน × ราคาต่อหน่วย = จำนวนเงิน และ ค่าวัสดุ + ค่าแรง = รวม
 * it = { qty, mat, labor } · x = { ma, la, t } จำนวนเงิน (NaN = ไม่รู้) · raw = ข้อความเดิมของ qty/mat/labor/ma/la/t
 * ตัวเลขที่อ่านผิด (จุดทศนิยมหาย หรือผิดหนึ่งตัว) แก้จากตัวอื่นได้ → { fix } · แก้ไม่ได้ → { warn: true } · ถูกอยู่แล้ว → {}
 */
export function checkRow(it, x, raw = {}) {
  const k = Number.isFinite;
  // ราคาต่อหน่วยปัดเป็นสตางค์ → จำนวน × ราคา คลาดจากจำนวนเงินได้ไม่เกิน จำนวน × 0.005
  const ok3 = (q, u, a) => !k(a) || Math.abs(q * u - a) <= Math.abs(q) * 0.005 + 0.011 + Math.abs(a) * 0.00001;
  // ถูกต้องเมื่อ จำนวน × (ค่าวัสดุ + ค่าแรง) = รวม หรือ จำนวน × ราคาต่อหน่วย = จำนวนเงิน ทั้งค่าวัสดุและค่าแรง
  // (ช่องจำนวนเงินที่อ่านผิดเองไม่ทำให้รายการผิด เพราะไม่ได้นำเข้า)
  const valid = (q, m, l, ma, la, t) => (k(t) && Math.abs(q * (m + l) - t) <= Math.abs(q) * 0.01 + 0.021 + t * 0.00001)
    || ((k(ma) || k(la)) && ok3(q, m, ma) && ok3(q, l, la));
  const base = [it.qty, it.mat, it.labor, x.ma, x.la, x.t];
  if (!(k(x.ma) || k(x.la) || k(x.t))) return {};
  if (valid(...base)) return {};
  const A = raw.alt || {};
  const lists = [alts(it.qty, raw.qty, A.qty), alts(it.mat, raw.mat, A.mat), alts(it.labor, raw.labor, A.labor), alts(x.ma, raw.ma, A.ma), alts(x.la, raw.la, A.la), alts(x.t, raw.t, A.t)];
  let best = null;
  const pick = (i, cur, ch) => {
    if (best && ch >= best.ch) return;
    if (i === 6) { if (valid(...cur)) best = { v: [...cur], ch }; return; }
    lists[i].forEach((v, j) => { cur[i] = v; pick(i + 1, cur, ch + (j ? 1 : 0)); });
  };
  pick(0, [...base], 0);
  const names = ['ปริมาณ', 'ค่าวัสดุ/หน่วย', 'ค่าแรง/หน่วย'];
  if (best && best.ch <= 3) {
    const msg = [];
    ['qty', 'mat', 'labor'].forEach((f, i) => { if (best.v[i] !== it[f]) { msg.push(`${names[i]} ${it[f]} → ${best.v[i]}`); it[f] = best.v[i]; } });
    // จำนวนเงินที่อ่านผิด (ใช้ค่าที่อ่านซ้ำ) — ไม่ได้นำเข้าโดยตรง แต่ใช้ปรับราคาต่อหน่วยที่ปัดเศษ
    const amt = ['จำนวนเงินค่าวัสดุ', 'จำนวนเงินค่าแรง', 'จำนวนเงิน'];
    [x.ma, x.la, x.t].forEach((v, i) => { const w = best.v[3 + i]; if (k(v) && k(w) && w !== v) msg.push(`${amt[i]} ${v} → ${w}`); });
    const fixed = { ma: best.v[3], la: best.v[4], t: best.v[5] };
    return msg.length ? { fix: `แก้ตัวเลขที่อ่านผิด: ${msg.join(', ')}`, x: fixed } : {};
  }
  // ตัวเลขผิดหนึ่งตัว: คำนวณจากตัวอื่น แล้วยอมรับเมื่อหน้าตาใกล้กับที่อ่านได้ (ต่างกันไม่เกิน 2 หลัก)
  const cands = [];
  const q = it.qty;
  if (q > 0 && k(x.ma)) cands.push(['mat', r2(x.ma / q)]);
  if (q > 0 && k(x.la)) cands.push(['labor', r2(x.la / q)]);
  if (it.mat > 0 && k(x.ma)) cands.push(['qty', r2(x.ma / it.mat)]);
  if (it.labor > 0 && k(x.la)) cands.push(['qty', r2(x.la / it.labor)]);
  // 1.0.30 มีแต่จำนวนเงินรวม (ราคาต่อหน่วย × จำนวน = จำนวนเงิน เช่น ใบส่งมอบงาน "หน่วยละ / เป็นราคา")
  const tOnly = k(x.t) && !k(x.ma) && !k(x.la);
  if (tOnly) {
    const u = it.mat + it.labor;
    if (q > 0 && !(it.mat > 0 && it.labor > 0)) cands.push([it.labor > 0 ? 'labor' : 'mat', r2(x.t / q)]);
    // จำนวนจากจำนวนเงิน ÷ ราคา (ราคาปัดเศษ → ลองจำนวนเต็มก่อน)
    if (u > 0) { cands.push(['qty', Math.round(x.t / u)]); cands.push(['qty', r2(x.t / u)]); }
  }
  // ยอดรวมและจำนวนเงินแยกวัสดุ/ค่าแรงตรงกันทั้งคู่ = ยืนยันสองทาง
  const both = (q, m, l) => k(x.t) && Math.abs(q * (m + l) - x.t) <= Math.abs(q) * 0.01 + 0.021 + x.t * 0.00001 && ok3(q, m, x.ma) && ok3(q, l, x.la);
  const blank = (f) => raw[f] != null && !/\d/.test(String(raw[f]));
  // ค่าที่อ่านไม่ได้ (ว่าง หรือเป็นศูนย์ซึ่งเป็นไปไม่ได้เมื่อมีจำนวนเงิน)
  const weak = (f) => blank(f) || !(it[f] > 0);
  for (const [f, v] of cands) {
    if (!(v > 0)) continue;
    const t = { ...it, [f]: v };
    if (!valid(t.qty, t.mat, t.labor, x.ma, x.la, x.t)) continue;
    // 1.0.30 ช่องที่ OCR อ่านไม่ได้เลย เติมจากจำนวนเงินได้เมื่อยืนยันได้สองทาง หรือแถวมีแต่จำนวนเงินรวม
    if (lev(digits(v), digits(it[f])) > 2 && !(weak(f) && (both(t.qty, t.mat, t.labor) || tOnly))) continue;
    const i = ['qty', 'mat', 'labor'].indexOf(f);
    const was = it[f];
    it[f] = v;
    return { fix: `${names[i]} ${was} → ${v}` };
  }
  return { warn: true };
}

export function convert(rows, cfg) {
  const { map, headerRow, twoRow, groupRows, skipTotals, pdf } = cfg;
  const start = headerRow + (twoRow ? 2 : 1);
  const has = (f) => map[f] != null && map[f] !== -1;
  const get = (r, f) => (has(f) ? r[map[f]] : '');
  const items = [];
  let group = '';
  // 1.0.11: หัวข้อหลายระดับตามเลขลำดับ (เช่น 3 หมวดสถาปัตยกรรม › 3.1 งานผนัง › 3.1.1 …) — รายการ 3.4 กลับไปอยู่ใต้หมวด 3 ถูกต้อง
  const heads = new Map();
  const numKey = (v) => { const t = String(v ?? '').trim().replace(/\.$/, ''); return /^\d+(\.\d+)*$/.test(t) ? t : ''; };
  const pathOf = (no) => {
    const parts = no.split('.');
    const names = [];
    for (let i = 1; i < parts.length; i++) { const h = heads.get(parts.slice(0, i).join('.')); if (h) names.push(h); }
    return names.join(' › ');
  };
  let lastNo = '';
  // 1.0.30 แถวก่อนหน้าเป็นรายการ (ใช้ต่อบรรทัดรายละเอียดที่ขึ้นบรรทัดใหม่) · มีแถวหมวดคั่นหลังเลขล่าสุด
  let prevItem = null, groupSince = false;
  const groupNos = new Set();
  // คอลัมน์ตัวเลขที่จับคู่ไว้ (แก้รูปแบบตัวเลขจาก OCR เฉพาะช่องเหล่านี้)
  const numCols = new Set(['qty', 'mat', 'labor', 'price', 'amount', 'matAmt', 'laborAmt'].filter(has).map((f) => map[f]));
  for (let r of rows.slice(start)) {
    if (pdf) {
      const alt = r.alt;
      // ช่องตัวเลขที่อ่านไม่ออก/ว่าง แต่การอ่านซ้ำ (ตัวเลขล้วน) ได้ตัวเลข → ใช้ค่าที่อ่านซ้ำ ("£0.00" → "80.00")
      const clean = (v) => /^[-–(]?\d[\d,.\s]*\)?$/.test(String(v ?? '').trim());
      r = r.map((c, i) => {
        if (!numCols.has(i)) return c;
        const a = alt ? alt[i] : '';
        return pdfNumText(!clean(c) && !/^\s*[-–—]\s*$/.test(String(c ?? '')) && clean(a) ? a : c);
      });
      if (alt) r.alt = alt;
    }
    let desc = String(get(r, 'desc') ?? '').replace(/\s+/g, ' ').trim();
    let no = String(get(r, 'no') ?? '').trim();
    let unit = String(get(r, 'unit') ?? '').trim();
    if (pdf) {
      // เลขลำดับจาก PDF/OCR: เก็บเฉพาะตัวเลข (เศษเส้นตาราง/อักษรที่ติดมาทิ้ง)
      const mn = /\d{1,3}(?:\.\d{1,3})*/.exec(no);
      no = mn && no.length <= mn[0].length + 4 ? mn[0] : (/\d/.test(no) ? no : '');
      unit = normUnit(unit);
    }
    // เลขลำดับย่อยที่อยู่ในช่องรายการ (เช่น "4.1.2 ทรายบดอัดแน่น") → แยกเป็นลำดับ
    const ml = LEAD_NO.exec(desc);
    if (ml && !/^0\./.test(ml[1]) && !/^(x|×|ม\.|มม|ซม|เมตร|นิ้ว|ตร\.|ลบ\.)/i.test(ml[2]) && (!no || ml[1] === no || ml[1].startsWith(`${no}.`))) { no = ml[1]; desc = ml[2]; }
    else if (pdf && !no && lastNo) {
      // OCR อ่านจุดของเลขลำดับหาย ("3.14" แทน "3.1.4") หรือมีเศษอักษรนำหน้า — เทียบกับเลขที่ควรมาถัดจากรายการก่อนหน้า
      const top = lastNo.split('.')[0];
      const exp = [...nextNos(lastNo), ...(groupSince ? [`${+top + 1}.1`, `${top}.1`] : [])];
      const lx = pdfLeadNo(desc, exp);
      if (lx) { no = lx.no; desc = lx.desc; }
    }
    if (pdf && no && lastNo && !nextNos(lastNo).includes(no) && /^\d+(\.\d+)*$/.test(no)) {
      const nx = nextNos(lastNo).find((c) => c.replace(/\./g, '') === no.replace(/\./g, ''));
      if (nx) no = nx;
    }
    if (/^\d+(\.\d+)*$/.test(no)) { lastNo = no; groupSince = false; }
    desc = desc.replace(/^[-–•·*]\s*/, '');
    const qty = num(get(r, 'qty'));
    const mat = num(get(r, 'mat')), labor = num(get(r, 'labor')), price = num(get(r, 'price'));
    const amount = has('amount') ? num(get(r, 'amount')) : 0;
    if (!desc && !qty) continue;
    if (skipTotals && /^(รวม|ยอดรวม|total|sum)/i.test(desc)) continue;
    if (pdf && SIGN.test(desc) && !price && !mat && !labor && !amount) continue;
    // 1.0.30 PDF: รายละเอียดที่ขึ้นบรรทัดใหม่ (ไม่มีเลขลำดับ ไม่มีตัวเลข อยู่ถัดจากรายการ) ในตารางที่หมวดมีเลขกำกับ → ต่อท้ายรายการก่อนหน้า
    const leftEmpty = !has('desc') || r.slice(0, map.desc).every((c) => /^[\s\-–—|.]*$/.test(String(c ?? '')));
    if (pdf && prevItem && !no && heads.size && desc && !unit && leftEmpty && !qty && !mat && !labor && !price && !amount) {
      prevItem.desc = `${prevItem.desc} ${desc}`.replace(/\s+/g, ' ').trim();
      continue;
    }
    // รายการเหมารวม: ไม่มีปริมาณ/ราคาต่อหน่วย แต่มีหน่วย (เช่น "เหมารวม") และยอดเงิน
    const lump = !qty && !mat && !labor && !price && amount > 0 && !!desc && (!!unit || LUMP.test(desc));
    const altOf = (f) => (has(f) && r.alt ? r.alt[map[f]] : undefined);
    if (groupRows && desc && !qty && !mat && !labor && !price && !lump) {
      const k = numKey(no);
      if (k) { [...heads.keys()].forEach((x) => { if (x === k || x.startsWith(`${k}.`)) heads.delete(x); }); heads.set(k, desc); group = pathOf(`${k}.x`) || desc; } else group = desc;
      if (!k) groupSince = true; else groupNos.add(k);
      prevItem = null;
      continue;
    }
    const g = String(get(r, 'group') ?? '').trim();
    const k = numKey(no);
    const byNo = k && heads.size ? pathOf(k) : '';
    const it = {
      group: g || byNo || group,
      no, desc, unit,
      qty, mat: has('mat') ? mat : price, labor: has('labor') ? labor : 0,
      weight: '',
    };
    if (lump) { it.qty = 1; it.mat = amount; it.labor = 0; it.unit = unit || 'เหมา'; it._lump = true; }

    else if (has('amount') || has('matAmt') || has('laborAmt')) {
      const raw = { qty: get(r, 'qty'), mat: get(r, has('mat') ? 'mat' : 'price'), labor: get(r, 'labor'), ma: get(r, 'matAmt'), la: get(r, 'laborAmt'), t: get(r, 'amount') };
      if (pdf && r.alt) raw.alt = { qty: altOf('qty'), mat: altOf(has('mat') ? 'mat' : 'price'), labor: altOf('labor'), ma: altOf('matAmt'), la: altOf('laborAmt'), t: altOf('amount') };
      const res = checkRow(it, { ma: has('matAmt') ? cellNum(raw.ma) : NaN, la: has('laborAmt') ? cellNum(raw.la) : NaN, t: has('amount') ? cellNum(raw.t) : NaN }, raw);
      if (res.fix) it._fix = res.fix;
      if (res.warn) it._warn = true;
      // 1.0.30 ราคาต่อหน่วยในเอกสารปัดเป็นสตางค์ (จำนวน × ราคา ≠ จำนวนเงิน) — ใช้จำนวนเงินตามเอกสารเป็นหลัก
      // ให้มูลค่ารายการและยอดรวมตรงกับเอกสาร (ราคาต่อหน่วยยังแสดง 2 ตำแหน่งเท่าเดิม)
      if (!res.warn && it.qty > 0) {
        let ma = has('matAmt') ? cellNum(raw.ma) : NaN, la = has('laborAmt') ? cellNum(raw.la) : NaN, t = has('amount') ? cellNum(raw.t) : NaN;
        // จำนวนเงินที่แก้แล้ว (อ่านซ้ำ/จุดทศนิยม)
        if (res.x) ({ ma, la, t } = { ma: Number.isFinite(res.x.ma) ? res.x.ma : ma, la: Number.isFinite(res.x.la) ? res.x.la : la, t: Number.isFinite(res.x.t) ? res.x.t : t });
        const unit = (v) => Math.round(v / it.qty * 1e6) / 1e6;
        // ต่างเพียงระดับการปัดเศษราคาต่อหน่วย (ไม่ใช่ตัวเลขที่อ่านผิด ซึ่งไม่ใช้ปรับ)
        const off = (u, a) => Number.isFinite(a) && a > 0 && Math.abs(it.qty * u - a) >= 0.005
          && Math.abs(it.qty * u - a) <= Math.abs(it.qty) * 0.005 + 0.011 + a * 0.00001;
        let done = false;
        if (Number.isFinite(ma) || Number.isFinite(la)) {
          if (off(it.mat, ma)) { it.mat = unit(ma); done = true; }
          if (off(it.labor, la)) { it.labor = unit(la); done = true; }
        } else if (off(it.mat + it.labor, t)) {
          if (it.labor > 0 && it.mat > 0) it.labor = unit(t - it.qty * it.mat); else if (it.labor > 0) it.labor = unit(t); else it.mat = unit(t);
          done = true;
        }
        if (done) it._round = true;
      }
    }
    // 1.0.30 PDF: รายการที่ขาดปริมาณหรือราคา (อ่านไม่ได้) ต้องให้ผู้ใช้ตรวจ — ไม่ปล่อยเป็นมูลค่า 0 เงียบ ๆ
    if (pdf && !it._lump && !(it.qty > 0 && it.mat + it.labor > 0)) it._warn = true;
    items.push(it);
    prevItem = it;
  }
  if (pdf) inferNos(items, groupNos);
  return items;
}

/**
 * 1.0.30 PDF/OCR: รายการที่อ่านเลขลำดับไม่ได้ ("จ 3 วงาน…" แทน "3.2 งาน…") ซึ่งอยู่ระหว่าง 3.1 กับ 3.3 พอดี → 3.2
 * ใช้เฉพาะเมื่อมีรายการเดียวคั่น และเลขนั้นยังไม่ถูกใช้ (ไม่ใช่หัวข้อหมวด เช่น "เหล็กเสริม" ที่มีรายการย่อยไม่มีเลข)
 */
function inferNos(items, groupNos) {
  const ok = (n) => /^\d+(\.\d+)+$/.test(n || '');
  for (let i = 1; i < items.length - 1; i++) {
    const it = items[i];
    if (it.no || !ok(items[i - 1].no) || !ok(items[i + 1].no)) continue;
    const a = items[i - 1].no.split('.').map(Number), b = items[i + 1].no.split('.').map(Number);
    if (a.length !== b.length || a.slice(0, -1).join('.') !== b.slice(0, -1).join('.') || b[b.length - 1] !== a[a.length - 1] + 2) continue;
    const no = [...a.slice(0, -1), a[a.length - 1] + 1].join('.');
    if (groupNos.has(no) || items.some((x) => x.no === no)) continue;
    it.no = no;
    // เศษอักษร/ตัวเลขสั้น ๆ ที่นำหน้า (ส่วนของเลขลำดับที่อ่านผิด)
    it.desc = it.desc.replace(/^(?:\S{1,2}\s+){1,4}(?=\S{3,})/, '');
    it._fix = [it._fix, `เลขลำดับ ${no} (จากรายการก่อน/หลัง)`].filter(Boolean).join(' · ');
  }
}

/** 1.0.11: เลือกชีตที่อ่านรายการได้มากที่สุด (ไฟล์ราคากลางมักมี ปร.5 เป็นชีตแรก) — ชื่อ ปร.4/BOQ ได้ก่อนเมื่อเท่ากัน */
export function bestSheet(sheets) {
  let best = 0, score = -1;
  sheets.forEach((s, i) => {
    let n = 0;
    try {
      const { headerRow, twoRow } = detectHeader(s.rows);
      n = convert(s.rows, { headerRow, twoRow, groupRows: true, skipTotals: true, map: guessMap(labels(s.rows, headerRow, twoRow)) }).filter((x) => x.qty > 0).length;
    } catch { n = 0; }
    const sc = n * 10 + (/ปร\.?\s*4|boq/i.test(s.name) ? 5 : 0);
    if (sc > score) { score = sc; best = i; }
  });
  return best;
}


// ---------- 1.0.26 เดาคอลัมน์จากข้อมูล (หัวตารางจาก PDF/OCR มักอ่านผิด) ----------
const IS_NUM = (v) => typeof v === 'number' || /^-?\d[\d,]*(\.\d+)?$/.test(String(v ?? '').trim());
const IS_NO = (v) => /^\d{1,3}(\.\d{1,3}){0,4}\.?$/.test(String(v ?? '').trim());
const close = (a, b) => Math.abs(a - b) <= Math.max(0.6, Math.abs(b) * 0.005);
/** หาคอลัมน์ลำดับ รายการ หน่วย จำนวน ค่าวัสดุ ค่าแรง จากลักษณะข้อมูล — จำนวนเงิน = จำนวน × ราคาต่อหน่วย */
export function guessMapFromData(rows, start) {
  const data = rows.slice(start, start + 400).filter((r) => r.some((c) => String(c ?? '').trim()));
  if (data.length < 2) return {};
  const width = Math.max(...data.map((r) => r.length));
  const st = Array.from({ length: width }, (_, c) => {
    const vals = data.map((r) => r[c]).filter((v) => String(v ?? '').trim() !== '');
    const nums = vals.filter(IS_NUM);
    const txt = vals.filter((v) => !IS_NUM(v)).map((v) => String(v).trim());
    return { c, n: vals.length, num: nums.length, no: vals.filter(IS_NO).length, len: txt.length ? txt.reduce((s, t) => s + t.length, 0) / txt.length : 0, txt: txt.length };
  });
  const map = {};
  const enough = (s) => s.n >= Math.max(2, data.length * 0.25);
  const noCol = st.slice(0, 3).filter((s) => enough(s) && s.no >= s.n * 0.6).sort((a, b) => b.no - a.no)[0];
  if (noCol) map.no = noCol.c;
  const descCol = st.filter((s) => s.c !== map.no && s.txt >= Math.max(2, data.length * 0.3)).sort((a, b) => b.len - a.len)[0];
  if (descCol) map.desc = descCol.c;
  const numCols = st.filter((s) => s.c > (map.desc ?? -1) && enough(s) && s.num >= s.n * 0.6).map((s) => s.c);
  // จำนวน = ตัวคูณของคู่ (ราคาต่อหน่วย, จำนวนเงิน) ที่ตรงกันมากที่สุด
  let best = null;
  for (const q of numCols.slice(0, 4)) {
    const pairs = [];
    for (let i = 0; i < numCols.length - 1; i++) {
      const p = numCols[i], a = numCols[i + 1];
      if (p === q || a === q) continue;
      let ok = 0, tot = 0;
      for (const r of data) {
        if (!IS_NUM(r[q]) || !IS_NUM(r[p]) || !IS_NUM(r[a])) continue;
        tot++;
        if (close(num(r[q]) * num(r[p]), num(r[a]))) ok++;
      }
      if (tot >= 2 && ok >= tot * 0.6) pairs.push({ p, a });
    }
    if (pairs.length && (!best || pairs.length > best.pairs.length)) best = { q, pairs };
  }
  if (best) {
    map.qty = best.q;
    if (best.pairs.length >= 2) {
      map.mat = best.pairs[0].p; map.matAmt = best.pairs[0].a; map.labor = best.pairs[1].p; map.laborAmt = best.pairs[1].a;
      // รวมเป็นเงิน = ค่าวัสดุ + ค่าแรง (คอลัมน์ตัวเลขทางขวา)
      let tb = null;
      for (const t of numCols.filter((c) => c > map.laborAmt)) {
        let ok = 0, tot = 0;
        for (const r of data) {
          if (!IS_NUM(r[t])) continue;
          const ma = IS_NUM(r[map.matAmt]) ? num(r[map.matAmt]) : 0, la = IS_NUM(r[map.laborAmt]) ? num(r[map.laborAmt]) : 0;
          if (!ma && !la) continue;
          tot++;
          if (close(ma + la, num(r[t]))) ok++;
        }
        if (tot >= 2 && ok >= tot * 0.6 && (!tb || ok > tb.ok)) tb = { t, ok };
      }
      if (tb) map.amount = tb.t;
    } else { map.price = best.pairs[0].p; map.amount = best.pairs[0].a; }
  } else if (numCols.length) map.qty = numCols[0];
  // หน่วย: ข้อความสั้นข้างคอลัมน์จำนวน
  const unitCol = st.filter((s) => s.c !== map.desc && s.c !== map.no && enough(s) && s.txt >= s.n * 0.6 && s.len > 0 && s.len <= 12)
    .sort((a, b) => Math.abs(a.c - (map.qty ?? a.c)) - Math.abs(b.c - (map.qty ?? b.c)))[0];
  if (unitCol) map.unit = unitCol.c;
  return map;
}
/** รวมการจับคู่จากหัวตารางกับจากข้อมูล — หัวตารางเป็นหลัก ขาดตรงไหนเติมจากข้อมูล · หัวตารางจับคู่แล้วได้รายการน้อยกว่ามาก = ใช้จากข้อมูล */
export function autoMap(rows, headerRow, twoRow) {
  const head = guessMap(labels(rows, headerRow, twoRow));
  const start = headerRow + (twoRow ? 2 : 1);
  const dataMap = guessMapFromData(rows, start);
  // จำนวนรายการที่มีราคา และจำนวนที่ตัวเลขไม่สอดคล้องกัน (จำนวน × ราคาต่อหน่วย ≠ จำนวนเงิน)
  const count = (map) => {
    try {
      const its = convert(rows, { headerRow, twoRow, groupRows: true, skipTotals: true, map });
      return { n: its.filter((x) => x.qty > 0 && (x.mat > 0 || x.labor > 0)).length, warn: its.filter((x) => x._warn).length };
    } catch { return { n: 0, warn: 0 }; }
  };
  const merged = { ...head };
  // 1.0.30 คู่ค่าแรง (ราคาต่อหน่วย, จำนวนเงิน) ที่หาจากข้อมูลผ่านการตรวจด้วยเลขคณิตแล้ว — เชื่อได้กว่าหัวตาราง OCR ที่อ่าน "ค่าแรงงาน" ไม่ออก
  // (เดิมคอลัมน์ค่าแรงต่อหน่วยถูกจับเป็น "ราคารวม/หน่วย" ซึ่งไม่ถูกใช้เมื่อมีค่าวัสดุ → ค่าแรงเป็น 0 ทุกรายการ)
  if (dataMap.labor != null && dataMap.laborAmt != null && (merged.labor == null || merged.labor === -1)) {
    for (const k of Object.keys(merged)) if (k !== 'labor' && merged[k] === dataMap.labor) delete merged[k];
    merged.labor = dataMap.labor;
  }
  const used = new Set(Object.values(merged));
  for (const [f, c] of Object.entries(dataMap)) if (merged[f] == null && !used.has(c)) { merged[f] = c; used.add(c); }
  // 1.0.30 ช่องจำนวนเงินที่ได้จากหัวตาราง (หัวตารางจาก OCR เพี้ยนได้ เช่น "เป็นราคา" อ่านไม่ออก แล้วไปจับ "รวมราคางานที่ส่งไปแล้ว" ซึ่งว่าง)
  // ต้องมีตัวเลขในแถวรายการ — ไม่อย่างนั้นใช้คอลัมน์ที่หาได้จากข้อมูล หรือไม่ใช้เลย
  const dataRows = merged.qty == null ? [] : rows.slice(start).filter((r) => IS_NUM(r[merged.qty]) && num(r[merged.qty]) > 0);
  const fill = (c) => dataRows.filter((r) => IS_NUM(r[c]) && num(r[c]) !== 0).length / Math.max(1, dataRows.length);
  for (const f of ['amount', 'matAmt', 'laborAmt']) {
    if (merged[f] == null || merged[f] === -1 || dataRows.length < 2 || fill(merged[f]) >= 0.3) continue;
    const alt = dataMap[f];
    const taken = Object.entries(merged).some(([k, c]) => k !== f && c === alt);
    if (alt != null && alt !== merged[f] && !taken && fill(alt) >= 0.6) merged[f] = alt; else delete merged[f];
  }
  // 1.0.30 คอลัมน์เลขลำดับ (หัวตาราง "ลำดับที่" OCR อ่านไม่ออก และมีเลขเฉพาะแถวหมวด เช่น 1, 2, 3) — คอลัมน์ซ้ายของรายการที่มีแต่เลขลำดับ
  if ((merged.no == null || merged.no === -1) && merged.desc > 0) {
    for (let c = 0; c < merged.desc; c++) {
      if (Object.values(merged).includes(c)) continue;
      const vals = rows.slice(start).map((r) => String(r[c] ?? '').trim()).filter((v) => v && !/^[-–—|.]+$/.test(v));
      if (vals.length >= 2 && vals.filter((v) => IS_NO(v) && parseFloat(v) < 1000).length >= vals.length * 0.8) { merged.no = c; break; }
    }
  }
  const a = count(merged), b = count(dataMap);
  if (b.n > a.n * 1.25) return dataMap;
  // ได้รายการพอ ๆ กัน แต่จับคู่จากข้อมูลแล้วตัวเลขสอดคล้องกันมากกว่าชัดเจน
  if (b.n >= a.n && a.warn >= 3 && b.warn <= a.warn * 0.4) return dataMap;
  return merged;
}
