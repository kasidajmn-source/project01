// อ่านตาราง BOQ จากไฟล์ PDF ในเครื่องผู้ใช้ (ไม่ส่งไฟล์ออกไปที่ใด)
// 1.0.27 ทำทีละหน้า: หาตารางจากเส้นกรอบ (pdf-grid.js) แล้ววางคำลงช่อง — เลือกเฉพาะหน้าที่เป็นตารางรายการ
// · PDF ที่มีข้อความ (บันทึกจาก Excel/Word) → ข้อความพร้อมตำแหน่งจาก pdf.js
// · PDF ที่ตัวอักษรเป็นเส้นวาด/สแกน → หาทิศทางของหน้า (1.0.30 หน้าที่วางตารางแนวนอนบนกระดาษแนวตั้ง/กลับหัว) แก้ความเอียง
//   ลบเส้นตาราง แยกคอลัมน์ออกจากกัน แล้วอ่านด้วย OCR (Tesseract ภาษาไทย+อังกฤษ) — ขั้นตอนอยู่ใน pdf-ocr.js
// ไลบรารีเก็บในเว็บเอง (assets/vendor) — โหลดเฉพาะตอนนำเข้า PDF
import { pagesToRows, mergeHeader, splitQtyUnit, badChars, stripBad, combinePages } from './pdf-table.js';
import { toGray, toRgba, findGrid, gridRows } from './pdf-grid.js';
import { ocrPage } from './pdf-ocr.js';

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 30;
const OCR_BASE = { tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' };
const vendor = (p) => new URL(`../vendor/${p}`, import.meta.url).href;

let pdfjsP = null;
function loadPdfjs() {
  if (!pdfjsP) {
    pdfjsP = import(vendor('pdfjs/pdf.min.mjs')).then((m) => { m.GlobalWorkerOptions.workerSrc = vendor('pdfjs/pdf.worker.min.mjs'); return m; })
      .catch((e) => { pdfjsP = null; throw new Error(`โหลดตัวอ่าน PDF ไม่สำเร็จ (${e.message}) — ลองใหม่ หรือบันทึกไฟล์เป็น Excel/CSV`); });
  }
  return pdfjsP;
}
let tessP = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessP) {
    tessP = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = vendor('tesseract/tesseract.min.js');
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('ไม่พบตัวอ่าน OCR')));
      s.onerror = () => { tessP = null; reject(new Error('โหลดตัวอ่าน OCR ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่')); };
      document.head.appendChild(s);
    });
  }
  return tessP;
}

/** ข้อความของหน้า → คำพร้อมตำแหน่ง (หน่วยจุดของหน้า y นับจากบน) */
async function pageWords(pdfjs, page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const words = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    const h = Math.hypot(t[2], t[3]) || it.height || 0;
    if (!h) continue;
    // 1.0.30 ข้อความที่วางหมุน (ตารางแนวนอนบนหน้าแนวตั้ง) — ทิศของบรรทัดจากเมทริกซ์ของข้อความ
    words.push({ s: it.str, x: t[4], y: t[5] - h, w: it.width, h, rot: Math.abs(t[1]) > Math.abs(t[0]) });
  }
  return words;
}
/** หน้าไหนต้อง OCR: แทบไม่มีข้อความ (ตัวอักษรเป็นเส้นวาดหรือภาพสแกน) หรืออักขระที่ถอดไม่ได้มากเกิน 3% */
function needsOcr(words) {
  if (words.length < 8) return true;
  // ข้อความส่วนใหญ่วางหมุน 90° — ตำแหน่งคำใช้จัดตารางไม่ได้ ให้วาดเป็นภาพแล้วใช้ OCR (หมุนหน้าให้อัตโนมัติ)
  if (words.filter((w) => w.rot).length > words.length * 0.5) return true;
  const txt = words.map((w) => w.s).join('');
  const bad = (txt.match(/[\u0000-\u0008\u000B-\u001F�]/g) || []).length;
  return bad / Math.max(1, txt.length) > 0.03;
}
/** 1.0.31 หน้า PDF เป็นภาพ (dataURL PNG พื้นขาว) — ใช้ทำลายมือชื่อจากไฟล์ PDF */
export async function pdfPageImage(file, { page = 1, maxSide = 2400 } = {}) {
  if (!file || file.size > MAX_BYTES) throw new Error('ไฟล์ PDF ใหญ่เกิน 30 MB');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...buf.slice(0, 5)) !== '%PDF-') throw new Error('ไฟล์นี้ไม่ใช่ PDF');
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: buf, isEvalSupported: false, disableFontFace: true, enableXfa: false, useSystemFonts: false, stopAtErrors: false,
    wasmUrl: vendor('pdfjs/wasm/'), iccUrl: vendor('pdfjs/iccs/'),
  }).promise;
  try {
    const pg = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
    const vp1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.min(4, maxSide / Math.max(vp1.width, vp1.height)) });
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise;
    const url = cv.toDataURL('image/png');
    cv.width = cv.height = 0;
    return url;
  } finally { try { await doc.destroy(); } catch { /* ignore */ } }
}
/** ภาพแทบไม่มีจุดมืดเลย (สุ่มตรวจทุก 7 จุด) */
function isBlank(g) {
  let dark = 0, n = 0;
  for (let i = 0; i < g.length; i += 7) { n++; if (g[i] < 160) dark++; }
  return dark < n * 0.0003;
}
/** หน้ามีคำสั่งวาดภาพ (ภาพสแกน) */
async function hasImages(pdfjs, page) {
  try {
    const { fnArray } = await page.getOperatorList();
    const O = pdfjs.OPS;
    return fnArray.some((f) => f === O.paintImageXObject || f === O.paintInlineImageXObject || f === O.paintImageMaskXObject || f === O.paintImageXObjectRepeat);
  } catch { return false; }
}
/** วาดหน้าเป็นภาพสีเทา */
async function renderGray(page, scale) {
  const vp = page.getViewport({ scale });
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: g, viewport: vp }).promise;
  const img = g.getImageData(0, 0, cv.width, cv.height);
  const out = { g: toGray(img.data, cv.width, cv.height), W: cv.width, H: cv.height };
  cv.width = cv.height = 0;
  return out;
}
/** ภาพสีเทา → canvas สำหรับส่งให้ OCR */
function grayCanvas(g, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(W, H);
  toRgba(g, img.data);
  ctx.putImageData(img, 0, 0);
  return cv;
}

/**
 * อ่าน PDF → { rows, pages, ocrPages, used, skipped, totals, expected, bad, truncated }
 * onProgress(ข้อความ, 0–1) · signal = AbortSignal (ยกเลิกได้ระหว่าง OCR)
 */
export async function readPdfTable(file, { onProgress = () => {}, signal } = {}) {
  if (!file || file.size > MAX_BYTES) throw new Error('ไฟล์ PDF ใหญ่เกิน 30 MB — แบ่งไฟล์เฉพาะหน้าที่เป็นตาราง BOQ แล้วลองใหม่');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...buf.slice(0, 5)) !== '%PDF-') throw new Error('ไฟล์นี้ไม่ใช่ PDF');
  onProgress('กำลังเปิดไฟล์ PDF…', 0);
  const pdfjs = await loadPdfjs();
  // 1.0.31 wasmUrl/iccUrl: ตัวถอดรหัสภาพของ pdf.js 6 (ภาพสแกนขาวดำแบบแฟกซ์ CCITT/JBIG2 และ JPEG 2000) เป็น WebAssembly
  // ไม่ส่งที่อยู่ = หน้าสแกนเหล่านี้วาดออกมาเป็นหน้าขาวทั้งหน้า (อ่านไม่ได้เลย)
  const task = pdfjs.getDocument({
    data: buf, isEvalSupported: false, disableFontFace: true, enableXfa: false, useSystemFonts: false, stopAtErrors: false,
    wasmUrl: vendor('pdfjs/wasm/'), iccUrl: vendor('pdfjs/iccs/'),
  });
  const doc = await task.promise;
  let worker = null;
  const stop = () => { if (signal?.aborted) throw new DOMException('ยกเลิกแล้ว', 'AbortError'); };
  try {
    const n = Math.min(doc.numPages, MAX_PAGES);
    const pages = [];
    for (let i = 1; i <= n; i++) {
      stop();
      onProgress(`อ่านข้อความหน้า ${i}/${n}`, (i - 1) / n * 0.1);
      const page = await doc.getPage(i);
      const words = await pageWords(pdfjs, page);
      pages.push({ no: i, page, words, ocr: needsOcr(words) });
    }
    const ocrPages = pages.filter((p) => p.ocr).map((p) => p.no);
    let cur = null;
    if (ocrPages.length) {
      const T = await loadTesseract();
      onProgress('กำลังเตรียม OCR ภาษาไทย (ครั้งแรกโหลดข้อมูลราว 8 MB)…', 0.12);
      const simd = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
      worker = await T.createWorker(['tha', 'eng'], 1, {
        workerPath: vendor('tesseract/worker.min.js'), workerBlobURL: false,
        corePath: vendor(`tesseract/core/${simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'}`),
        langPath: vendor('tesseract/lang'), gzip: true,
        logger: (m) => { if (m.status === 'recognizing text' && cur) onProgress(`OCR หน้า ${cur.no}/${n} (${Math.round(m.progress * 100)}%)`, 0.15 + 0.83 * ((cur.k + m.progress) / ocrPages.length)); },
      });
      await worker.setParameters({ ...OCR_BASE, preserve_interword_spaces: '1' });
    }
    let k = 0;
    const turned = [], blank = [];
    for (const pg of pages) {
      stop();
      const vp1 = pg.page.getViewport({ scale: 1 });
      if (!pg.ocr) {
        // PDF ข้อความ: วาดหน้าแบบความละเอียดปานกลางเพื่อหาเส้นตาราง แล้ววางข้อความลงช่อง
        onProgress(`จัดตารางหน้า ${pg.no}/${n}`, 0.1 + 0.05 * (pg.no / n));
        const sc = Math.min(2, 2400 / Math.max(vp1.width, vp1.height));
        const { g, W, H } = await renderGray(pg.page, sc);
        const grid = findGrid(g, W, H);
        pg.rows = grid
          ? gridRows(grid, pg.words.map((w) => ({ ...w, x: w.x * sc, y: w.y * sc, w: w.w * sc, h: w.h * sc, start: true })))
          : splitQtyUnit(mergeHeader(pagesToRows([pg.words])));
        continue;
      }
      onProgress(`OCR หน้า ${pg.no}/${n}`, 0.15 + 0.83 * (k / ocrPages.length));
      // 300 dpi (ไม่เกิน ~4,000 จุดด้านยาว) — ตัวอักษรไทยขนาด 10–14pt สูงราว 30–40 จุด ซึ่ง OCR อ่านได้ดี
      const scale = Math.min(300 / 72, 4000 / Math.max(vp1.width, vp1.height));
      const { g, W, H } = await renderGray(pg.page, scale);
      // 1.0.31 หน้าขาวทั้งหน้าทั้งที่มีภาพในหน้า = วาดภาพสแกนไม่ได้ — แจ้งชัด ๆ แทนการบอกว่า "ไม่พบรายการ"
      if (isBlank(g) && await hasImages(pdfjs, pg.page)) { blank.push(pg.no); pg.rows = []; k++; continue; }
      // 1.0.30 หน้าที่ตัวอักษรเล็ก: วาดละเอียดขึ้น (ไม่เกิน 4,800 จุดด้านยาว และ 16 ล้านจุด — เพดาน canvas ของมือถือ)
      const hires = async (f) => {
        const s2 = Math.min(scale * f, 4800 / Math.max(vp1.width, vp1.height), Math.sqrt(16e6 / (vp1.width * vp1.height)));
        return s2 > scale * 1.1 ? renderGray(pg.page, s2) : null;
      };
      // ภาพตัวอย่างที่ใช้หาทิศทางของหน้าไม่นับในแถบความคืบหน้า
      // o.params = ค่าตั้ง OCR ชั่วคราว (อ่านช่องเดียวด้วยอักษรไทยเท่านั้น) แล้วคืนค่าเดิม
      const recognize = async (img, w, h, o = {}) => {
        cur = o.sample || o.params ? null : { no: pg.no, k };
        const cv = grayCanvas(img, w, h);
        if (o.params) await worker.setParameters(o.params);
        try { return (await worker.recognize(cv, {}, { blocks: true })).data; } finally {
          cv.width = cv.height = 0; cur = null;
          if (o.params) await worker.setParameters(OCR_BASE);
          stop();
        }
      };
      const res = await ocrPage(g, W, H, recognize, { tag: String(pg.no), hires, onStep: (t) => onProgress(`หน้า ${pg.no}/${n}: ${t}`, 0.15 + 0.83 * (k / ocrPages.length)) });
      pg.rows = res.rows;
      if (res.turn) turned.push(pg.no);
      k++;
    }
    onProgress('กำลังจัดเป็นตาราง…', 0.99);
    const comb = combinePages(pages.map((p) => ({ no: p.no, rows: p.rows || [] })));
    const bad = badChars(comb.rows);
    // ยอดรวมในไฟล์ที่ใช้ตรวจ: รวมทุกแผ่น (แต่ละแผ่นมียอดของตัวเอง) · ยอดของแผ่นสุดท้าย (ยอดรวมทั้งหมดท้ายตาราง) · ยอดสูงสุด
    // ตัวนำเข้าเลือกค่าที่ใกล้กับยอดที่คำนวณได้ที่สุด
    const vals = comb.totals.map((t) => t.value).filter((v) => v > 0);
    const cands = vals.length ? [...new Set([vals.reduce((a, b) => a + b, 0), vals[vals.length - 1], Math.max(...vals)].map((v) => Math.round(v * 100) / 100))] : [];
    const rows = stripBad(comb.rows);
    return { rows, pages: n, ocrPages, turned, blank, used: comb.used, skipped: comb.skipped, totals: comb.totals, cands, sheets: vals.length, bad, truncated: doc.numPages > MAX_PAGES ? doc.numPages : 0 };
  } finally {
    if (worker) await worker.terminate().catch(() => {});
    try { await task.destroy(); } catch { /* ปิดเอกสารไม่ได้ก็ไม่เป็นไร */ }
  }
}
