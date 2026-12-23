// 1.0.26 แปลงข้อความที่มีตำแหน่ง (จาก PDF หรือ OCR) เป็นตาราง — ใช้นำเข้า BOQ จากไฟล์ PDF
// ฟังก์ชันล้วน (ไม่แตะ DOM) ทดสอบได้ใน Node · words = [{ s, x, y, w, h }] พิกัดหน่วยเดียวกันทั้งหน้า (y นับจากบนลงล่าง)

// ฟอนต์ไทยบางชุดเก็บวรรณยุกต์/สระที่เลื่อนตำแหน่งไว้ในช่วง Private Use (U+F700–U+F71A) — แปลงกลับเป็นอักษรปกติ
const PUA = {
  0xF700: 'ฐ', 0xF701: 'ิ', 0xF702: 'ี', 0xF703: 'ึ', 0xF704: 'ื', 0xF705: '่', 0xF706: '้', 0xF707: '๊', 0xF708: '๋', 0xF709: '์',
  0xF70A: '่', 0xF70B: '้', 0xF70C: '๊', 0xF70D: '๋', 0xF70E: '์', 0xF70F: 'ญ', 0xF710: 'ั', 0xF711: 'ํ', 0xF712: '็',
  0xF713: '่', 0xF714: '้', 0xF715: '๊', 0xF716: '๋', 0xF717: '์', 0xF718: 'ุ', 0xF719: 'ู', 0xF71A: 'ฺ',
};
const MARK = '[\\u0E31\\u0E34-\\u0E3A\\u0E47-\\u0E4E]';
/** แก้ข้อความไทยที่ได้จาก PDF/OCR: อักษร Private Use · ช่องว่างหน้าสระบน/ล่างและวรรณยุกต์ · นิคหิต+สระอา = สระอำ */
export function normThai(s) {
  let t = String(s ?? '').replace(/[\uF700-\uF71A]/g, (c) => PUA[c.charCodeAt(0)] || '');
  t = t.normalize('NFC')
    .replace(new RegExp(`\\s+(${MARK})`, 'g'), '$1')
    .replace(/\u0E4D\s*\u0E32/g, '\u0E33')
    .replace(/\u0E31\s+(?=[\u0E01-\u0E2E])/g, '\u0E31') // ไม้หันอากาศต้องมีตัวสะกดตามเสมอ
    .replace(/([\u0E40-\u0E44])\s+(?=[\u0E01-\u0E2E])/g, '$1') // สระหน้า (เ แ โ ใ ไ) ติดกับพยัญชนะถัดไป
    .replace(/\u0E4D([\u0E48-\u0E4B])\u0E32/g, '$1\u0E33')
    .replace(/([\u0E48-\u0E4B])[\u0E48-\u0E4B]\u0E32/g, '$1\u0E33') // OCR อ่านนิคหิตของสระอำเป็นวรรณยุกต์ซ้ำ ("น้้า" → "น้ำ")
    .replace(/[\u200B\u00AD]/g, '')
    .replace(/([\u0E01-\u0E2E\u0E31-\u0E3A\u0E47-\u0E4E])\s+\.(?=\s|$|[\u0E01-\u0E4E(])/g, '$1.').replace(/\.\s+(?=[\u0E01-\u0E2E]\.?(\s|$))/g, '.') // อักษรย่อ "ตร .ม ." → "ตร.ม."
    .replace(/[ \t\u00A0]+/g, ' ')
    .trim();
  return t;
}

const NUMERIC = /^[-–(]?\s*\d[\d,]*(\.\d+)?\s*\)?$/;
const THAI = /[\u0E01-\u0E5B]/;
const PUNCT = /^[.,:;'"`~_\-–—|/\\]+$/;
/** ต่อคำ: อักษรไทยกับอักษรไทย (OCR แยกเป็นพยางค์) เว้นวรรคเมื่อห่างเกินครึ่งความสูงตัวอักษร · อื่น ๆ เกิน ~1/5 */
export function joinWords(ws, hh) {
  let out = '', prev = null;
  for (const w of ws) {
    if (prev) {
      const gap = w.x - (prev.x + prev.w);
      const thai = THAI.test(prev.s.slice(-1)) && THAI.test(w.s.charAt(0));
      out += gap > hh * (thai ? 0.55 : 0.18) ? ' ' : '';
    }
    out += w.s; prev = w;
  }
  return out;
}
/** ความเอียงของหน้าสแกน (dy/dx) จากบรรทัดที่ยาว — ค่ามัธยฐาน · เอียงน้อยกว่า ~0.1° ไม่ต้องแก้ */
function deskewSlope(groups) {
  const xs = groups.flat().map((w) => w.x);
  const span = Math.max(...xs) - Math.min(...xs) || 1;
  const sl = [];
  for (const ws of groups) {
    if (ws.length < 3) continue;
    const x = ws.map((w) => w.x + w.w / 2), y = ws.map((w) => w.cy);
    if (Math.max(...x) - Math.min(...x) < span * 0.3) continue;
    const mx = x.reduce((a, b) => a + b) / x.length, my = y.reduce((a, b) => a + b) / y.length;
    let num = 0, den = 0;
    x.forEach((v, i) => { num += (v - mx) * (y[i] - my); den += (v - mx) ** 2; });
    if (den) sl.push(num / den);
  }
  if (sl.length < 3) return 0;
  sl.sort((a, b) => a - b);
  const m = sl[Math.floor(sl.length / 2)];
  return Math.abs(m) > 0.0017 && Math.abs(m) < 0.09 ? m : 0;
}
/** จัดคำเป็นบรรทัดตามแนวตั้ง แล้วรวมคำที่ชิดกันเป็นช่อง (gap กว้าง = คนละช่อง) — เครื่องหมายวรรคตอนเดี่ยว ๆ ไปอยู่บรรทัดที่ใกล้ที่สุด */
export function wordsToLines(words) {
  const all = (words || []).filter((w) => w && String(w.s || '').trim() && isFinite(w.x) && isFinite(w.y) && w.h > 0)
    .map((w) => ({ ...w, s: String(w.s).trim(), cy: w.y + w.h / 2 }));
  const list = all.filter((w) => !PUNCT.test(w.s)).sort((a, b) => a.cy - b.cy || a.x - b.x);
  const lines = [];
  if (list.length && list.every((w) => w.ln != null)) {
    // OCR บอกบรรทัดมาแล้ว (รองรับหน้าที่สแกนเอียงเล็กน้อย) — ใช้ตามนั้น แล้วแก้ความเอียงของตำแหน่งคำ
    const by = new Map();
    for (const w of list) { if (!by.has(w.ln)) by.set(w.ln, []); by.get(w.ln).push(w); }
    const sl = deskewSlope([...by.values()]);
    if (sl) for (const w of all) { const cx = w.x + w.w / 2, cy = w.cy; w.x = cx + sl * cy - w.w / 2; w.cy = cy - sl * cx; w.y = w.cy - w.h / 2; }
    for (const ws of by.values()) {
      const hs = ws.map((w) => w.h).sort((x, y) => x - y);
      lines.push({ cy: ws.reduce((t, w) => t + w.cy, 0) / ws.length, h: hs[Math.floor(hs.length / 2)], words: ws });
    }
  } else for (const w of list) {
    const ln = lines.find((l) => Math.abs(l.cy - w.cy) <= Math.max(2, Math.min(l.h, w.h) * 0.45));
    if (ln) { ln.words.push(w); ln.cy = (ln.cy * (ln.words.length - 1) + w.cy) / ln.words.length; ln.h = Math.max(ln.h, w.h); }
    else lines.push({ cy: w.cy, h: w.h, words: [w] });
  }
  for (const w of all.filter((x) => PUNCT.test(x.s) && x.s.length <= 2 && /[.,]/.test(x.s))) {
    let best = null;
    for (const l of lines) if (!best || Math.abs(l.cy - w.cy) < Math.abs(best.cy - w.cy)) best = l;
    if (best && Math.abs(best.cy - w.cy) <= best.h * 1.2) best.words.push(w);
  }
  lines.sort((a, b) => a.cy - b.cy);
  return lines.map((l) => {
    const ws = l.words.sort((a, b) => a.x - b.x);
    const cells = [];
    for (const w of ws) {
      const c = cells[cells.length - 1];
      const gap = c ? w.x - c.x1 : Infinity;
      const hh = Math.max(l.h, w.h);
      // ตัวเลขชิดข้อความ (เช่น จำนวน "85" กับหน่วย "ตร.ม.") ห่างเกิน ~1/4 ความสูง = คนละช่อง
      const split = c && gap > hh * 0.25 && NUMERIC.test(c.s.trim()) !== NUMERIC.test(w.s.trim()) && !PUNCT.test(w.s);
      if (c && !split && gap < hh * 0.9) { c.words.push(w); c.s = joinWords(c.words, hh); c.x1 = Math.max(c.x1, w.x + w.w); }
      else cells.push({ s: w.s, x0: w.x, x1: w.x + w.w, words: [w] });
    }
    return { cy: l.cy, h: l.h, cells, words: ws };
  });
}

/** ขอบเขตคอลัมน์จากช่องว่างแนวตั้งที่ตรงกันในบรรทัดข้อมูล (บรรทัดที่มีตัวเลขและมีหลายช่อง) */
export function columnBounds(lines) {
  const data = lines.filter((l) => l.cells.length >= 3 && l.cells.some((c) => NUMERIC.test(c.s.trim())));
  const src = data.length >= 3 ? data : lines.filter((l) => l.cells.length >= 2);
  if (!src.length) return [];
  const minX = Math.min(...src.flatMap((l) => l.cells.map((c) => c.x0)));
  const maxX = Math.max(...src.flatMap((l) => l.cells.map((c) => c.x1)));
  const N = 1200;
  const unit = (maxX - minX) / N || 1;
  const cover = new Array(N + 1).fill(0);
  for (const l of src) for (const c of l.cells) {
    // ขอบช่องหดเข้าเล็กน้อย กันช่องที่ชิดกันมาก (ตัวเลขชิดขวากับหน่วยชิดซ้าย) ทับกันจนไม่เห็นเส้นแบ่ง
    const a = Math.floor((c.x0 - minX) / unit) + 1, b = Math.ceil((c.x1 - minX) / unit) - 1;
    for (let i = Math.max(0, a); i <= Math.min(N, b); i++) cover[i]++;
  }
  // ช่องที่มีข้อความน้อยกว่า 8% ของบรรทัด (หรือไม่มีเลย) = เส้นแบ่งคอลัมน์
  const lim = Math.max(0, Math.floor(src.length * 0.08));
  const cols = [];
  let start = null;
  for (let i = 0; i <= N; i++) {
    if (cover[i] > lim) { if (start == null) start = i; }
    else if (start != null) { cols.push([minX + start * unit, minX + i * unit]); start = null; }
  }
  if (start != null) cols.push([minX + start * unit, maxX]);
  return cols;
}

/** บรรทัด → ตาราง (แถว × คอลัมน์) — วางทีละคำในคอลัมน์ที่ทับมากที่สุด (คำหัวตารางที่อยู่กลางช่องรวมก็ลงถูกคอลัมน์) */
export function linesToRows(lines) {
  const cols = columnBounds(lines);
  if (!cols.length) return lines.map((l) => l.cells.map((c) => normThai(c.s)));
  const colOf = (x0, x1) => {
    let best = 0, bestOv = -Infinity;
    cols.forEach(([a, b], i) => {
      const ov = Math.min(b, x1) - Math.max(a, x0);
      const d = ov > 0 ? ov : -Math.min(Math.abs(x0 - b), Math.abs(a - x1));
      if (d > bestOv) { bestOv = d; best = i; }
    });
    return best;
  };
  const rows = lines.map((l) => {
    const buckets = cols.map(() => []);
    // ช่องข้อมูล (ตัวเลข/ข้อความต่อเนื่อง) ลงทั้งช่อง · ช่องที่คร่อมหลายคอลัมน์ (หัวตาราง) แยกลงทีละคำ
    for (const c of l.cells) {
      const span = cols.filter(([a, b]) => Math.min(b, c.x1) - Math.max(a, c.x0) > 0).length;
      if (span <= 1 || NUMERIC.test(c.s.trim())) { buckets[colOf(c.x0, c.x1)].push(...c.words); continue; }
      // คร่อมหลายคอลัมน์: แยกที่ช่องว่างระหว่างคำ (ไม่ใช่ระหว่างพยางค์ไทยที่ OCR ตัดไว้)
      let tok = [];
      const flush = () => { if (tok.length) { const x0 = tok[0].x, x1 = Math.max(...tok.map((w) => w.x + w.w)); buckets[colOf(x0, x1)].push(...tok); tok = []; } };
      c.words.forEach((w, i) => {
        if (i) {
          const pv = c.words[i - 1];
          const gap = w.x - (pv.x + pv.w);
          const thai = THAI.test(pv.s.slice(-1)) && THAI.test(w.s.charAt(0));
          if (gap > l.h * (thai ? 0.55 : 0.18)) flush();
        }
        tok.push(w);
      });
      flush();
    }
    return buckets.map((ws) => fixNumber(normThai(joinWords(ws.sort((a, b) => a.x - b.x), l.h))));
  });
  return rows.filter((r) => r.some((v) => v !== ''));
}

/** ตัวเลขที่ OCR อ่านเพี้ยนเล็กน้อย: "14,400:00" "243,950,00" "4.00." "14 400.00" → รูปแบบปกติ (ไม่ใช่ตัวเลข = คงเดิม) */
export function fixNumber(v) {
  const t = String(v || '').trim();
  if (!/^[\d\s,.:;']+$/.test(t) || !/\d/.test(t)) return v;
  let x = t.replace(/[.,:;']+$/, '').replace(/(\d)([,.])\s+(?=\d)/g, '$1$2').replace(/(\d)\s+(?=\d{3}\b)/g, '$1').replace(/:/g, '.');
  // "1.091.61" (จุลภาคอ่านเป็นจุด) → "1,091.61"
  if (/^\d{1,3}(\.\d{3})+\.\d{2}$/.test(x)) x = x.replace(/\.(?=\d{3}[.])/g, ',');
  x = x.replace(/,(\d{2})$/, '.$1'); // ทศนิยมที่อ่านเป็นจุลภาค
  if (!/^\d{1,3}(,\d{3})*(\.\d+)?$|^\d+(\.\d+)?$/.test(x)) return v;
  return x;
}
/** คอลัมน์ "จำนวน" (ชิดขวา) ติดกับ "หน่วย" (ชิดซ้าย) จนแยกไม่ออก → ถ้าช่องส่วนใหญ่เป็น "ตัวเลข หน่วย" แยกเป็น 2 คอลัมน์ */
const QTY_UNIT = /^(\d[\d,]*(?:\.\d+)?)\s*([A-Za-z\u0E01-\u0E2E\u0E40-\u0E44].{0,11})$/;
export function splitQtyUnit(rows) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  for (let c = width - 1; c >= 0; c--) {
    const vals = rows.map((r) => String(r[c] || '').trim()).filter(Boolean);
    const hit = vals.filter((v) => QTY_UNIT.test(v)).length;
    if (vals.length < 3 || hit < Math.max(3, vals.length * 0.5)) continue;
    rows = rows.map((r) => {
      const v = String(r[c] || '').trim();
      const m = QTY_UNIT.exec(v);
      let a = v, b = '';
      if (m) { a = m[1]; b = m[2].trim(); }
      else if (!/\d/.test(v) && /\s/.test(v)) { const i = v.lastIndexOf(' '); a = v.slice(0, i); b = v.slice(i + 1); } // หัวตาราง "จำนวน หน่วย"
      return [...r.slice(0, c), a, b, ...r.slice(c + 1)];
    });
  }
  return rows;
}
// หัวตารางไทยจาก PDF มักได้ "ลาดับ/จานวน" (สระอำหาย) — ใช้รูปแบบที่ยอมรับทั้งสองแบบ
const HEAD = /ล[ำา]ดับ|รายการ|หน่วย|จ[ำา]นวน|ปริมาณ|วัสดุ|แรง|ราคา|description|qty|unit|item/i;
/** หัวตารางที่หัวคอลัมน์รวม (เช่น "ค่าวัสดุ" คร่อม 2 ช่อง) อยู่สูงกว่าแถวหัวตารางหลัก → รวมลงแถวหัวตารางหลัก */
export function mergeHeader(rows) {
  let h = -1, best = 0;
  rows.slice(0, 40).forEach((r, i) => { const n = r.filter((c) => HEAD.test(c)).length; if (n > best) { best = n; h = i; } });
  if (h < 1 || best < 2) return rows;
  const up = rows[h - 1];
  const isNum = (c) => NUMERIC.test(String(c).trim());
  if (!up.some(isNum) && up.some((c, k) => c && !rows[h][k] && HEAD.test(c))) {
    const merged = rows[h].map((c, k) => c || up[k] || '');
    return [...rows.slice(0, h - 1), merged, ...rows.slice(h + 1)];
  }
  return rows;
}
/** อักขระควบคุมที่ได้จากฟอนต์ที่ถอดไม่ได้ (เช่น วรรณยุกต์บางตัว) — นับเพื่อเตือนให้ตรวจคำหลังนำเข้า */
export function badChars(rows) {
  let n = 0;
  for (const r of rows) for (const c of r) n += (String(c).match(/[\u0000-\u0008\u000B-\u001F\uFFFD]/g) || []).length;
  return n;
}
export function stripBad(rows) {
  return rows.map((r) => {
    const o = r.map((c) => String(c).replace(/[\u0000-\u0008\u000B-\u001F\uFFFD]/g, ''));
    // 1.0.30 ค่าที่อ่านซ้ำของช่องตัวเลข (OCR) ติดไปกับแถว
    if (r.alt) o.alt = r.alt;
    return o;
  });
}

/** หลายหน้า: บรรทัดของทุกหน้าต่อกัน (หัวตารางที่ซ้ำในหน้าถัดไปถูกตัดภายหลังโดยตัวนำเข้า) */
export function pagesToRows(pages) {
  const lines = [];
  let off = 0;
  for (const words of pages) {
    const ls = wordsToLines(words);
    const hMax = ls.length ? Math.max(...ls.map((l) => l.cy + l.h)) : 0;
    ls.forEach((l) => lines.push({ ...l, cy: l.cy + off }));
    off += hMax + 50;
  }
  return linesToRows(lines);
}

/** ตัวเลขจากข้อความ OCR/PDF: "7,800" "26.50" "(1,200)" → number · ไม่ใช่ตัวเลข = ข้อความเดิม */
export function cellValue(s) {
  const t = String(s ?? '').replace(/\s+/g, '').replace(/[Oo](?=[\d,.]*$)/g, '0');
  if (!/^[-–(]?\d[\d,]*(\.\d+)?\)?$/.test(t)) return s;
  const n = parseFloat(t.replace(/[(),–-]/g, '').replace(/,/g, ''));
  return isFinite(n) ? (/^[-–(]/.test(t) ? -n : n) : s;
}

// ---------- 1.0.27 รวมหลายหน้า: เลือกเฉพาะหน้าที่เป็นตารางรายการ (ไฟล์ราคากลางมักมี ปร.6 ปร.5 และหน้าสรุปของ ปร.4 ปนอยู่) ----------
const POS = (c) => { const v = cellValue(c); return typeof v === 'number' && v > 0; };
const LETTER = /[A-Za-zก-ฮ]/;
const GRAND = /รวม\s*ทั้ง|ทั้งสิ้น|grand\s*total/i;
/** แถวรวม: แถบสีเทา หรือขึ้นต้นด้วย "รวม/ยอดรวม/total" */
export function isTotalRow(r) {
  return !!r.shaded || r.some((c) => /^\s*(รวม|ยอดรวม|ยอดยก|ยกมา|ยกไป|total|sum\b)/i.test(String(c ?? '')));
}
/** แถวรายการ: มีตัวเลขมากกว่าศูนย์อย่างน้อย 2 ช่อง (ไม่นับช่องแรก = ลำดับ) และมีข้อความ */
export function isDataRow(r) {
  return r.slice(1).filter(POS).length >= 2 && r.some((c) => LETTER.test(String(c ?? '')));
}
/**
 * pages = [{ no, rows }] (rows ของแต่ละหน้าแยกกัน) →
 * { rows (หัวตาราง + รายการของหน้าที่ใช้), used: [เลขหน้า], skipped: [{ page, why }], totals: [{ page, value }] }
 * ใช้หน้าที่มีแถวรายการ และจำนวนคอลัมน์ตรงกับหน้าส่วนใหญ่ · แถวรวมของแต่ละหน้าเก็บไว้ตรวจยอด (ไม่นำเข้าเป็นรายการ)
 */
export function combinePages(pages) {
  const info = pages.map((p) => {
    const rows = (p.rows || []).filter((r) => r.some((c) => String(c ?? '').trim()));
    const data = rows.filter((r) => !isTotalRow(r) && isDataRow(r)).length;
    return { ...p, rows, data, width: Math.max(0, ...rows.map((r) => r.length)) };
  });
  const cands = info.filter((p) => p.data > 0);
  if (!cands.length) return { rows: info.flatMap((p) => p.rows), used: info.map((p) => p.no), skipped: [], totals: [] };
  const weight = new Map();
  for (const p of cands) weight.set(p.width, (weight.get(p.width) || 0) + p.data);
  const width = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const used = cands.filter((p) => p.width === width);
  const pad = (r) => { const o = [...r]; while (o.length < width) o.push(''); o.shaded = r.shaded; if (r.alt) o.alt = r.alt; return o; };
  const out = [], totals = [];
  used.forEach((p, k) => {
    // หัวตาราง: แถวแรก ๆ ที่มีคำหัวตาราง ≥ 2 คำและไม่มีตัวเลข (+ แถวหัวตารางย่อยถัดไป)
    let hs = -1;
    for (let i = 0; i < Math.min(10, p.rows.length); i++) if (!p.rows[i].some(POS) && p.rows[i].filter((c) => HEAD.test(c)).length >= 2) { hs = i; break; }
    let he = hs;
    while (hs >= 0 && he + 1 < p.rows.length && he - hs < 2 && !p.rows[he + 1].some(POS) && p.rows[he + 1].some((c) => HEAD.test(c)) && !isDataRow(p.rows[he + 1])) he++;
    if (k === 0 && hs >= 0) out.push(...p.rows.slice(hs, he + 1).map(pad));
    const body = p.rows.slice(he + 1);
    let total = null, end = false;
    body.forEach((r, i) => {
      const nums = r.map(cellValue).filter((v) => typeof v === 'number' && v > 0);
      // แถวรวมที่ไม่มีคำว่า "รวม" (ช่องข้อความว่าง มีแต่ยอดเงิน) ที่ท้ายหน้า
      const bare = i === body.length - 1 && nums.length === 1 && !r.some((c) => LETTER.test(String(c ?? '')));
      if (isTotalRow(r) || bare) {
        if (nums.length) total = Math.max(...nums);
        // 1.0.30 หลังแถว "รวมทั้งสิ้น" เป็นช่องลงนาม/หมายเหตุ — เก็บต่อเฉพาะแถวที่เป็นรายการจริง
        if (r.some((c) => GRAND.test(String(c ?? '')))) end = true;
        return;
      }
      // 1.0.31 หลังยอดรวมทั้งสิ้น: เอาเฉพาะแถวรายการที่ชัดเจน (มีเลขลำดับ หรือตัวเลข ≥ 3 ช่อง) — ช่องลงนาม "ราคาตามสัญญา … บาท" ไม่นับ
      if (end && !(isDataRow(r) && (nums.length >= 3 || r.slice(0, 2).some((c) => /^\s*\d{1,3}(\.\d{1,3})*(\s|$)/.test(String(c ?? '')))))) return;
      out.push(pad(r));
    });
    totals.push({ page: p.no, value: total });
  });
  const skipped = info.filter((p) => !used.includes(p)).map((p) => ({ page: p.no, why: p.data ? 'ตารางคนละรูปแบบ' : 'ไม่มีรายการที่มีจำนวนและราคา' }));
  return { rows: out, used: used.map((p) => p.no), skipped, totals };
}
