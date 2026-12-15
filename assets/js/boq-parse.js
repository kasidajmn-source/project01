// 1.0.26 แยกส่วนอ่านตาราง BOQ (ไม่แตะหน้าเว็บ) ออกจาก boq-import.js — ใช้กับ Excel/CSV/วางข้อมูล/PDF และทดสอบใน Node ได้
import { num } from './calc.js';

export const FIELDS = [
  ['group', 'หมวดงาน', (l) => /หมวด|group|section/i.test(l)],
  ['no', 'ลำดับ', (l) => /^(ล[ำา]ดับ|ล[ำา]ดับที่|ที่|no\.?|item)(\s|$)/i.test(l)],
  ['desc', 'รายการ', (l) => /รายการ|รายละเอียด|description/i.test(l)],
  ['unit', 'หน่วย', (l) => /^(หน่วย|unit)(\s|$)/i.test(l)],
  ['qty', 'ปริมาณ', (l) => /จ[ำา]นวน|ปริมาณ|qty|quantity/i.test(l) && !/เงิน|amount|ราคา/i.test(l)],
  ['mat', 'ค่าวัสดุ/หน่วย', (l) => /วัสดุ|material/i.test(l) && !/จ[ำา]นวนเงิน|amount|^รวม/i.test(l)],
  ['labor', 'ค่าแรง/หน่วย', (l) => /แรง|labou?r/i.test(l) && !/จ[ำา]นวนเงิน|amount|^รวม/i.test(l)],
  ['price', 'ราคารวม/หน่วย', (l) => /ราคาต่อหน่วย|หน่วยละ|unit\s*price|ราคา\/หน่วย/i.test(l) && !/วัสดุ|แรง/i.test(l)],
];
const KEYWORDS = /ล[ำา]ดับ|รายการ|หน่วย|จ[ำา]นวน|ปริมาณ|วัสดุ|แรง|ราคา|description|qty|unit|item/i;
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

export function convert(rows, cfg) {
  const { map, headerRow, twoRow, groupRows, skipTotals } = cfg;
  const start = headerRow + (twoRow ? 2 : 1);
  const get = (r, f) => (map[f] == null || map[f] === -1 ? '' : r[map[f]]);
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
  for (const r of rows.slice(start)) {
    const desc = String(get(r, 'desc') ?? '').replace(/\s+/g, ' ').trim();
    const qtyRaw = get(r, 'qty');
    const qty = num(qtyRaw);
    const mat = num(get(r, 'mat')), labor = num(get(r, 'labor')), price = num(get(r, 'price'));
    if (!desc && !qty) continue;
    if (skipTotals && /^(รวม|ยอดรวม|total|sum)/i.test(desc)) continue;
    if (groupRows && desc && !qty && !mat && !labor && !price) {
      const k = numKey(get(r, 'no'));
      if (k) { [...heads.keys()].forEach((x) => { if (x === k || x.startsWith(`${k}.`)) heads.delete(x); }); heads.set(k, desc); group = pathOf(`${k}.x`) || desc; } else group = desc;
      continue;
    }
    const g = String(get(r, 'group') ?? '').trim();
    const k = numKey(get(r, 'no'));
    const byNo = k && heads.size ? pathOf(k) : '';
    items.push({
      group: g || byNo || group,
      no: String(get(r, 'no') ?? '').trim(),
      desc, unit: String(get(r, 'unit') ?? '').trim(),
      qty, mat: map.mat != null && map.mat !== -1 ? mat : price, labor: map.labor != null && map.labor !== -1 ? labor : 0,
      weight: '',
    });
  }
  return items;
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
      if (tot >= 2 && ok >= tot * 0.6) pairs.push(p);
    }
    if (pairs.length && (!best || pairs.length > best.pairs.length)) best = { q, pairs };
  }
  if (best) {
    map.qty = best.q;
    if (best.pairs.length >= 2) { map.mat = best.pairs[0]; map.labor = best.pairs[1]; }
    else map.price = best.pairs[0];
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
  const count = (map) => { try { return convert(rows, { headerRow, twoRow, groupRows: true, skipTotals: true, map }).filter((x) => x.qty > 0 && (x.mat > 0 || x.labor > 0)).length; } catch { return 0; } };
  const merged = { ...head };
  const used = new Set(Object.values(head));
  for (const [f, c] of Object.entries(dataMap)) if (merged[f] == null && !used.has(c)) { merged[f] = c; used.add(c); }
  const a = count(merged), b = count(dataMap);
  return b > a * 1.25 ? dataMap : merged;
}
