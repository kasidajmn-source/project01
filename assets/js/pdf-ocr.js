// 1.0.30 OCR ทีละหน้า (ไม่แตะหน้าเว็บ — ทดสอบใน Node ได้ด้วยภาพจริง)
// ลำดับ: หาทิศทางของหน้า (หน้าสแกนที่วางตารางแนวนอนบนกระดาษแนวตั้ง/กลับหัว) → แก้ความเอียง → หาตารางจากเส้นกรอบ
//        → ลบเส้นตาราง → แยกคอลัมน์ → OCR → วางคำลงช่อง
import { skewAngle, rotateGray, rotateQuarter, textOrientation, sampleCrop, findGrid, cleanForOcr, explodeColumns, gridRows, isScanLike, ocrWords, ocrQuality, knownUnit, normUnit, isBilevel, antialias } from './pdf-grid.js';
import { pagesToRows, mergeHeader, splitQtyUnit } from './pdf-table.js';

/** ตัวเลขในหน้าสูงไม่ถึงนี้ (จุด) = ตัวอักษรเล็ก (ราว 8pt ที่ 300 dpi) — วาดหน้าละเอียดขึ้นแล้วอ่านใหม่ */
export const SMALL_TEXT = 24;
const TARGET_H = 28;

/**
 * g/W/H = ภาพสีเทาของหน้า · recognize(img, W, H, { sample, params }) → ผลของ Tesseract (data ที่มี blocks)
 * hires(f) → ภาพหน้าเดิมที่วาดละเอียดขึ้น f เท่า { g, W, H } (หรือ null ถ้าขยายไม่ได้) — ไม่ส่งมา = ไม่ขยาย
 * onStep(ข้อความ) แจ้งขั้นตอน · คืน { rows, turn (หมุนตามเข็มนาฬิกา turn × 90°), angle, grid, quality, scale }
 */
export async function ocrPage(g, W, H, recognize, { tag = '', onStep = () => {}, hires = null } = {}) {
  // ภาพตัวอย่างกลางหน้า (ลบเส้นตารางก่อน — เส้นตารางทำให้ OCR อ่านเป็นอักษรมั่วแม้หน้าตั้งตรง)
  const sample = async (img) => {
    const c = sampleCrop(img.g, img.W, img.H);
    return ocrQuality(await recognize(cleanForOcr(c.g, c.W, c.H, null, { scan: true }), c.W, c.H, { sample: true }));
  };
  // 1.0.31 สแกนขาว-ดำล้วน: เกลี่ยขอบก่อน (ตัวเลขอ่านถูกจากราวครึ่งหนึ่งเป็นเกือบทั้งหมด)
  // (วาดละเอียดขึ้นไม่ช่วย — ภาพต้นฉบับมีความละเอียดเท่าเดิม ขยายแล้วเป็นขั้นบันไดหยาบกว่าเดิม)
  const bilevel = isBilevel(g);
  const soft = (img) => (bilevel ? { ...img, g: antialias(img.g, img.W, img.H) } : img);
  let src = soft({ g, W, H });
  const base = src;
  g = null;
  const orient = textOrientation(src.g, src.W, src.H);
  let turn = 0, alt = -1, sampleH = 0;
  if (orient.dir === 'v') {
    // บรรทัดข้อความเป็นแนวตั้ง = หน้าถูกหมุน 90° — ลองหมุนทั้งสองทาง เลือกทางที่ OCR อ่านได้มั่นใจกว่า
    onStep('พบตารางแนวนอนบนกระดาษแนวตั้ง — กำลังหาทิศทางของหน้า');
    const sa = await sample(rotateQuarter(src.g, src.W, src.H, 1));
    const sb = await sample(rotateQuarter(src.g, src.W, src.H, 3));
    turn = sb.good > sa.good ? 3 : 1;
    alt = turn === 1 ? 3 : 1;
    sampleH = (turn === 1 ? sa : sb).numH;
  }
  let scale = 1;
  // ตัวอักษรเล็ก: วาดหน้าใหม่ให้ตัวเลขสูงราว 28 จุด (ตัวอักษรอังกฤษ/คำไทยเล็ก ๆ ในรายการอ่านได้ถูกขึ้นมาก)
  const sharpen = async (h) => {
    if (!hires || bilevel || scale > 1 || !(h > 0 && h < SMALL_TEXT)) return false;
    const f = Math.min(TARGET_H / h, 1.6);
    const hr0 = await hires(f);
    if (!hr0) return false;
    const hr = soft(hr0);
    onStep('ตัวอักษรเล็ก — วาดหน้าให้ละเอียดขึ้นแล้วอ่านใหม่');
    src = hr;
    scale = f;
    return true;
  };
  await sharpen(sampleH);
  const view = (q) => rotateQuarter(src.g, src.W, src.H, q);
  const read = async ({ g: img, W: w, H: h }) => {
    let angle = skewAngle(img, w, h);
    if (angle) img = rotateGray(img, w, h, angle);
    const grid = findGrid(img, w, h);
    const clean = cleanForOcr(img, w, h, grid, { scan: isScanLike(img) });
    let data, rows;
    if (grid) {
      // แยกคอลัมน์ออกจากกันก่อน OCR — ตัวเลขที่ชิดหน่วย (เช่น "85ตร.ม.") ไม่ถูกอ่านรวมเป็นคำเดียว
      const ex = explodeColumns(clean, w, h, grid);
      data = await recognize(ex.img, ex.W, ex.H, {});
      rows = gridRows(grid, ex.back(ocrWords(data, tag)));
      await rereadThai(rows, grid, img, w, h, recognize);
      await rereadNumbers(rows, grid, clean, w, h, recognize, tag);
    } else {
      data = await recognize(clean, w, h, {});
      rows = splitQtyUnit(mergeHeader(pagesToRows([ocrWords(data, tag)])));
    }
    return { rows, angle: angle || 0, grid: !!grid, quality: ocrQuality(data) };
  };
  let res = await read(view(turn));
  // หมุน 90° แล้วยังอ่านได้ไม่ดี — ลองอีกทางหนึ่งทั้งหน้า แล้วใช้ผลที่ดีกว่า
  if (alt >= 0 && res.quality.ratio < 0.55) {
    onStep('อ่านได้น้อย — กำลังลองหมุนอีกทาง');
    const again = await read(view(alt));
    if (again.quality.good > res.quality.good) { res = again; turn = alt; }
  }
  // อ่านได้น้อย/ไม่มั่นใจ และยังไม่ได้ตรวจทิศ: หน้าอาจกลับหัว (หรือบอกแนวไม่ได้) — ลองทิศอื่นด้วยภาพตัวอย่างก่อน
  if (orient.dir !== 'v' && (res.quality.ratio < 0.55 || res.quality.good < 40)) {
    onStep('อ่านได้น้อย — กำลังตรวจว่าหน้ากลับหัวหรือไม่');
    const here = await sample(view(0));
    let best = null;
    for (const q of orient.dir === 'h' ? [2] : [1, 2, 3]) {
      const s = await sample(view(q));
      if (s.good > Math.max(30, here.good * 2) && (!best || s.good > best.s.good)) best = { q, s };
    }
    if (best) {
      onStep('หน้ากลับทิศ — กำลังหมุนแล้วอ่านใหม่');
      // ตัวอักษรเล็ก: วาดละเอียดขึ้นก่อน แล้วอ่านครั้งเดียว
      const sharp = await sharpen(best.s.numH);
      const again = await read(view(best.q));
      if (again.quality.good > res.quality.good) { res = again; turn = best.q; } else if (sharp) { src = base; scale = 1; }
    }
  }
  // ยังไม่ได้ขยาย และตัวเลขในหน้าเล็ก — วาดใหม่ละเอียดขึ้นแล้วอ่านซ้ำ ใช้ผลใหม่เมื่ออ่านตัวเลขได้ไม่น้อยกว่าเดิม
  if (await sharpen(res.quality.numH)) {
    const again = await read(view(turn));
    if (again.quality.nums >= res.quality.nums * 0.9 && again.quality.ratio >= res.quality.ratio - 0.05) res = again;
    else scale = 1;
  }
  return { ...res, turn, orient, scale };
}

// ---------- 1.0.30 อ่านช่องหน่วยซ้ำ (OCR อ่าน "ม." "ตร.ม." เป็น "I." "N34." "1" "ตร") ----------
const THAI = /[\u0E01-\u0E2E]/;
const LATIN_UNIT = /^(m|m2|m3|m\.|kg|kgs|ton|tons|t|ls|l\.s\.|lot|set|sets|ea|each|pcs|pc|no|nos|unit|units|pair|job|sum|lump|l|lit|km|cm|mm|sq\.?m|cu\.?m|day|days|month|hr|hrs|trip|point|pt|kw|kva|w|a|v)\.?$/i;
/** ข้อความในช่องที่น่าจะเป็นคำไทยที่ OCR อ่านเป็นอักษรอังกฤษ: สั้น ไม่มีอักษรไทย ไม่ใช่ตัวเลข และไม่ใช่หน่วยภาษาอังกฤษ */
export function suspectLatin(t) {
  const s = String(t ?? '').trim();
  return s.length > 0 && s.length <= 6 && /[A-Za-z]/.test(s) && !THAI.test(s) && !/^[\d.,\-]+$/.test(s) && !LATIN_UNIT.test(s.replace(/\s+/g, ''));
}
// อักษรไทย + จุด (ตัด เลขไทย ออก — หน่วยไม่ใช้เลขไทย)
const THAI_LIST = Array.from({ length: 0x0E4E - 0x0E01 + 1 }, (_, i) => String.fromCharCode(0x0E01 + i)).filter((c) => !/[\u0E3B-\u0E3E\u0E50-\u0E59]/.test(c)).join('') + '.';
/**
 * คอลัมน์หน่วย = ช่องส่วนใหญ่ (≥ 60%) เป็นหน่วยที่รู้จัก · ช่องที่ไม่ใช่หน่วย (อักษรอังกฤษมั่ว ตัวเลขเดี่ยว คำไทยไม่ครบ)
 * อ่านใหม่ทีละช่องด้วยอักษรไทยเท่านั้น แล้วใช้เมื่อได้หน่วยที่รู้จัก
 */
/** ผลอ่านซ้ำของช่องหน่วย → หน่วยที่รู้จัก (ยอมให้มีอักษรเกินหนึ่งตัว เช่น "ตศร.ม." "ปม.") หรือ '' */
export function unitLoose(txt) {
  const t = String(txt ?? '').replace(/\s+/g, '');
  if (!t) return '';
  if (knownUnit(t)) return normUnit(t);
  const k = t.replace(/[.\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
  for (let i = 0; i < k.length && k.length <= 6; i++) {
    const v = k.slice(0, i) + k.slice(i + 1);
    if (v && knownUnit(v)) return normUnit(v);
  }
  return '';
}
async function rereadThai(rows, grid, img, W, H, recognize) {
  const { cols } = grid;
  const bands = rows.bands || grid.bands;
  let n = 0;
  // เฉพาะแถวรายการ (มีตัวเลขอย่างน้อย 2 ช่อง) — ไม่นับหัวกระดาษ/ช่องลงนามที่อยู่ในกรอบตารางเดียวกัน
  const data = rows.map((r) => r.filter((t) => NUMLIKE.test(String(t ?? '').trim())).length >= 2);
  for (let c = 0; c < cols.length; c++) {
    const cells = rows.filter((r, b) => data[b]).map((r) => String(r[c] ?? '').trim()).filter(Boolean);
    if (cells.length < 3 || cells.filter(knownUnit).length < cells.length * 0.6) continue;
    for (let b = 0; b < rows.length && n < 40; b++) {
      if (!data[b]) continue;
      const t = String(rows[b][c] ?? '').trim();
      if (!t || knownUnit(t) || t.length > 8 || /^[-–—]+$/.test(t) || LATIN_UNIT.test(t.replace(/\s+/g, ''))) continue;
      const x0 = Math.max(0, Math.floor(cols[c].x0) + 3), x1 = Math.min(W, Math.ceil(cols[c].x1) - 2);
      const y0 = Math.max(0, Math.floor(bands[b].y0) + 2), y1 = Math.min(H, Math.ceil(bands[b].y1) - 1);
      if (x1 - x0 < 8 || y1 - y0 < 8) continue;
      // ช่องเดียวจากภาพก่อนลบเส้น/จุด (ตัวอักษรเล็กไม่ถูกลบไปด้วย) · ขอบช่อง 4 จุดเป็นสีขาว (เศษเส้นตาราง)
      // ยืดความเข้ม (ตัวอักษรจางในหน้าสแกน) · เติมขอบขาว 24 จุด
      const P = 24, cw = x1 - x0 + P * 2, ch = y1 - y0 + P * 2;
      const cell = new Uint8Array(cw * ch).fill(255);
      let lo = 255, hi = 0;
      for (let y = y0 + 4; y < y1 - 4; y++) for (let x = x0 + 4; x < x1 - 4; x++) { const v = img[y * W + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const span = Math.max(1, Math.min(hi, 250) - lo);
      for (let y = y0 + 4; y < y1 - 4; y++) for (let x = x0 + 4; x < x1 - 4; x++) {
        const v = Math.round((img[y * W + x] - lo) * 255 / span);
        cell[(y - y0 + P) * cw + x - x0 + P] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      n++;
      const once = async (im, iw, ih) => {
        const d = await recognize(im, iw, ih, { params: { tessedit_pageseg_mode: '7', tessedit_char_whitelist: THAI_LIST } });
        const ws = (d?.blocks || []).flatMap((k) => (k.paragraphs || []).flatMap((p) => (p.lines || []).flatMap((l) => l.words || [])));
        return ws.map((w) => w.text).join('').replace(/\s+/g, '').trim();
      };
      let txt = await once(cell, cw, ch);
      let u = unitLoose(txt);
      // ยังไม่ได้: ขยายช่อง 2 เท่าแล้วอ่านอีกครั้ง (ตัวอักษรเล็กมาก เช่น "ม.")
      if (!u) {
        const big = new Uint8Array(cw * 2 * ch * 2);
        for (let y = 0; y < ch * 2; y++) for (let x = 0; x < cw * 2; x++) big[y * cw * 2 + x] = cell[(y >> 1) * cw + (x >> 1)];
        txt = await once(big, cw * 2, ch * 2);
        u = unitLoose(txt);
      }
      // อ่านซ้ำไม่ได้: ลองตัดอักษรเกินจากที่อ่านได้ครั้งแรก ("ลบ มม." → ลบ.ม.)
      if (!u) u = unitLoose(t);
      // "ม." ตัวเล็กในหน้าสแกนที่อ่านได้แค่ขีดตั้ง ("1" "I" "l") — หน่วยที่มีรูปแบบนี้มีแต่ "ม."
      if (!u && /^[1lI|]{1,2}\.?$/.test(t)) u = 'ม.';
      if (u) rows[b][c] = u;
    }
  }
}

// ---------- 1.0.30 อ่านคอลัมน์ตัวเลขซ้ำด้วยตัวเลขเท่านั้น — ได้ค่าที่อ่านแยกอีกชุด (row.alt) ให้ตัวตรวจ จำนวน × ราคา = จำนวนเงิน เลือกใช้ ----------
const NUMLIKE = /^[-–(]?\d[\d,.\s]*\)?$/;
async function rereadNumbers(rows, grid, img, W, H, recognize, tag) {
  const { cols } = grid;
  const numCols = [];
  for (let c = 0; c < cols.length; c++) {
    const cells = rows.map((r) => String(r[c] ?? '').trim()).filter((t) => t && !/^[-–—]+$/.test(t));
    if (cells.length >= 3 && cells.filter((t) => NUMLIKE.test(t)).length >= cells.length * 0.6) numCols.push(c);
  }
  if (!numCols.length) return;
  const sub = { ...grid, cols: numCols.map((c) => cols[c]) };
  const ex = explodeColumns(img, W, H, sub);
  const data = await recognize(ex.img, ex.W, ex.H, { params: { tessedit_pageseg_mode: '6', tessedit_char_whitelist: '0123456789.,-' } });
  // วางลงแถวเดิม (ขอบแถวเดียวกับการอ่านครั้งแรก)
  const alt = gridRows({ ...sub, bands: rows.bands || grid.bands }, ex.back(ocrWords(data, `${tag}n`)), { split: false });
  rows.forEach((r, b) => {
    const a = new Array(r.length).fill('');
    numCols.forEach((c, k) => { a[c] = String(alt[b]?.[k] ?? '').replace(/\s+/g, ''); });
    if (a.some(Boolean)) r.alt = a;
  });
}
