// 1.0.26 อ่านตาราง BOQ จากไฟล์ PDF ในเครื่องผู้ใช้ (ไม่ส่งไฟล์ออกไปที่ใด)
// · PDF ที่มีข้อความ (บันทึกจาก Excel/Word) → อ่านข้อความพร้อมตำแหน่งด้วย pdf.js
// · PDF สแกน/ภาพ หรือข้อความที่ถอดไม่ได้ → แปลงหน้าเป็นภาพ ลบเส้นตาราง แล้วอ่านด้วย OCR (Tesseract ภาษาไทย+อังกฤษ)
// ไลบรารีเก็บในเว็บเอง (assets/vendor) — โหลดเฉพาะตอนนำเข้า PDF
import { pagesToRows, mergeHeader, splitQtyUnit, badChars, stripBad } from './pdf-table.js';

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_PAGES = 30;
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
    words.push({ s: it.str, x: t[4], y: t[5] - h, w: it.width, h });
  }
  return words;
}
/** หน้าไหนต้อง OCR: แทบไม่มีข้อความ หรืออักขระที่ถอดไม่ได้มากเกิน 3% */
function needsOcr(words) {
  if (words.length < 8) return true;
  const txt = words.map((w) => w.s).join('');
  const bad = (txt.match(/[\u0000-\u0008\u000B-\u001F\uFFFD]/g) || []).length;
  return bad / Math.max(1, txt.length) > 0.03;
}

/** ลบเส้นตาราง (เส้นแนวนอน/แนวตั้งที่ยาว) ออกจากภาพก่อน OCR — เส้นทำให้ OCR อ่านเป็นอักษรขยะและรวมช่องติดกัน */
export function removeLines(img) {
  const { width: W, height: H, data } = img;
  const dark = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < dark.length; i++, p += 4) dark[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) < 175 ? 1 : 0;
  const mask = new Uint8Array(W * H);
  // เส้นยาวเกิน ~1/50 ของหน้า (ยอมให้ขาดช่วงได้ 3 px — เส้นของหน้าสแกนที่เอียง/จาง)
  const minH = Math.max(40, Math.floor(W / 50)), minV = Math.max(40, Math.floor(H / 50)), GAP = 3;
  const scan = (len, n, at) => {
    for (let a = 0; a < n; a++) {
      let s = -1, last = -1;
      for (let b = 0; b <= len; b++) {
        const on = b < len && dark[at(a, b)];
        if (on) { if (s < 0) s = b; last = b; continue; }
        if (s >= 0 && (b - last > GAP || b === len)) {
          if (last - s + 1 >= (len === W ? minH : minV)) for (let k = s; k <= last; k++) mask[at(a, k)] = 1;
          s = -1;
        }
      }
    }
  };
  scan(W, H, (y, x) => y * W + x);
  scan(H, W, (x, y) => y * W + x);
  // ขยายบริเวณเส้น 2 px แล้วทำเป็นสีขาว (รวมขอบเส้นที่จางกว่า)
  const R = 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let hit = 0;
    for (let dy = -R; dy <= R && !hit; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= H) continue;
      for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < W && mask[yy * W + xx]) { hit = 1; break; } }
    }
    if (hit) { const p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = 255; dark[y * W + x] = 0; }
  }
  // จุดรบกวนจากการสแกน: จุดมืดที่มีจุดมืดรอบตัว (กรอบ 7×7) ไม่เกิน 6 จุด = ฝุ่น ไม่ใช่ตัวอักษร (ใช้ตารางผลรวมสะสม)
  const S = new Uint32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += dark[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; } }
  const box = (x0, y0, x1, y1) => S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!dark[y * W + x]) continue;
    if (box(Math.max(0, x - 3), Math.max(0, y - 3), Math.min(W, x + 4), Math.min(H, y + 4)) <= 6) { const p = (y * W + x) * 4; data[p] = data[p + 1] = data[p + 2] = 255; }
  }
  return img;
}

/**
 * อ่าน PDF → { rows, pages, ocrPages, bad, truncated }
 * onProgress(ข้อความ, 0–1) · signal = AbortSignal (ยกเลิกได้ระหว่าง OCR)
 */
export async function readPdfTable(file, { onProgress = () => {}, signal } = {}) {
  if (!file || file.size > MAX_BYTES) throw new Error('ไฟล์ PDF ใหญ่เกิน 30 MB — แบ่งไฟล์เฉพาะหน้าที่เป็นตาราง BOQ แล้วลองใหม่');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...buf.slice(0, 5)) !== '%PDF-') throw new Error('ไฟล์นี้ไม่ใช่ PDF');
  onProgress('กำลังเปิดไฟล์ PDF…', 0);
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: buf, isEvalSupported: false, disableFontFace: true, enableXfa: false, useSystemFonts: false, stopAtErrors: false });
  const doc = await task.promise;
  try {
  const n = Math.min(doc.numPages, MAX_PAGES);
  const pages = [];
  const ocrPages = [];
  for (let i = 1; i <= n; i++) {
    if (signal?.aborted) throw new DOMException('ยกเลิกแล้ว', 'AbortError');
    onProgress(`อ่านข้อความหน้า ${i}/${n}`, (i - 1) / n * 0.2);
    const page = await doc.getPage(i);
    const words = await pageWords(pdfjs, page);
    pages.push({ page, words, ocr: needsOcr(words) });
    if (pages[pages.length - 1].ocr) ocrPages.push(i);
  }
  if (ocrPages.length) {
    const T = await loadTesseract();
    onProgress('กำลังเตรียม OCR ภาษาไทย (ครั้งแรกโหลดข้อมูลราว 8 MB)…', 0.22);
    const simd = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    const worker = await T.createWorker(['tha', 'eng'], 1, {
      workerPath: vendor('tesseract/worker.min.js'), workerBlobURL: false,
      corePath: vendor(`tesseract/core/${simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'}`),
      langPath: vendor('tesseract/lang'), gzip: true,
      logger: (m) => { if (m.status === 'recognizing text' && cur) onProgress(`OCR หน้า ${cur.no}/${n} (${Math.round(m.progress * 100)}%)`, 0.25 + 0.75 * ((cur.k + m.progress) / ocrPages.length)); },
    });
    let cur = null;
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      let k = 0;
      for (const pg of pages) {
        if (!pg.ocr) continue;
        if (signal?.aborted) throw new DOMException('ยกเลิกแล้ว', 'AbortError');
        cur = { no: pg.page.pageNumber, k };
        // 300 dpi (ไม่เกิน ~4,000 px ด้านยาว) — ตัวอักษรไทยขนาด 14pt สูงราว 40 px ซึ่ง OCR อ่านได้ดี
        const vp1 = pg.page.getViewport({ scale: 1 });
        const scale = Math.min(300 / 72, 4000 / Math.max(vp1.width, vp1.height));
        const vp = pg.page.getViewport({ scale });
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        await pg.page.render({ canvasContext: g, viewport: vp }).promise;
        g.putImageData(removeLines(g.getImageData(0, 0, cv.width, cv.height)), 0, 0);
        const r = await worker.recognize(cv, {}, { blocks: true });
        const words = [];
        let li = 0;
        for (const b of r.data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
          li++;
          for (const w of l.words || []) if (w.confidence > 10) words.push({ s: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0, ln: `${pg.page.pageNumber}.${li}` });
        }
        pg.words = words;
        cv.width = cv.height = 0;
        k++;
      }
    } finally { await worker.terminate().catch(() => {}); }
  }
  onProgress('กำลังจัดเป็นตาราง…', 0.98);
  const raw = pagesToRows(pages.map((p) => p.words));
  const rows = splitQtyUnit(mergeHeader(raw));
  const bad = badChars(rows);
  return { rows: stripBad(rows), pages: n, ocrPages, bad, truncated: doc.numPages > MAX_PAGES ? doc.numPages : 0 };
  } finally { try { await task.destroy(); } catch { /* ปิดเอกสารไม่ได้ก็ไม่เป็นไร */ } }
}
