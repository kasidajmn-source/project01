// 1.0.30 อ่าน BOQ จาก PDF สแกนที่วางตารางแนวนอนบนกระดาษแนวตั้ง (ใบส่งมอบงาน) — หมุนหน้า · ลบเส้นตารางโดยไม่ลบตัวอักษร
// · ทิ้งบรรทัดขยะจาก OCR · ต่อบรรทัดรายละเอียด · เลขลำดับ/ตัวเลขที่อ่านเพี้ยน · ราคาต่อหน่วยปัดเศษ (ใช้จำนวนเงินเป็นหลัก)
import test from 'node:test';
import assert from 'node:assert/strict';
import { rotateQuarter, textOrientation, sampleCrop, ocrWords, ocrQuality, cleanForOcr, normUnit } from '../../assets/js/pdf-grid.js';
import { combinePages } from '../../assets/js/pdf-table.js';
import { convert, autoMap, pdfLeadNo, pdfNumText, checkRow } from '../../assets/js/boq-parse.js';
import { suspectLatin, ocrPage } from '../../assets/js/pdf-ocr.js';

test('rotateQuarter turns the image by 90° steps (and 4 turns = original)', () => {
  // 3 × 2 : แถวบน 1 2 3 · แถวล่าง 4 5 6
  const g = Uint8Array.from([1, 2, 3, 4, 5, 6]);
  const r1 = rotateQuarter(g, 3, 2, 1);
  assert.deepEqual([r1.W, r1.H, [...r1.g]], [2, 3, [4, 1, 5, 2, 6, 3]]);
  const r3 = rotateQuarter(g, 3, 2, 3);
  assert.deepEqual([r3.W, r3.H, [...r3.g]], [2, 3, [3, 6, 2, 5, 1, 4]]);
  assert.deepEqual([...rotateQuarter(g, 3, 2, 2).g], [6, 5, 4, 3, 2, 1]);
  let x = { g, W: 3, H: 2 };
  for (let i = 0; i < 4; i++) x = rotateQuarter(x.g, x.W, x.H, 1);
  assert.deepEqual([...x.g], [...g]);
});

/** หน้าจำลอง: บรรทัดข้อความ (ตัวอักษรกว้าง 7 สูง 18 ห่างกัน 4 จุด รวมเป็นคำ) + เส้นตาราง */
function fakePage(W = 1200, H = 900) {
  const g = new Uint8Array(W * H).fill(255);
  for (let y = 60; y < H - 60; y += 60) {
    for (let x = 80; x < W - 120; x += 140) for (let c = 0; c < 9; c++) for (let yy = 0; yy < 18; yy++) for (let xx = 0; xx < 7; xx++) g[(y + yy) * W + x + c * 11 + xx] = 20;
    for (let x = 40; x < W - 40; x++) g[(y + 30) * W + x] = 0; // เส้นแนวนอนของตาราง
  }
  return { g, W, H };
}

test('textOrientation: text lines run across = "h"; page turned 90° = "v"', () => {
  const p = fakePage();
  assert.equal(textOrientation(p.g, p.W, p.H).dir, 'h');
  const r = rotateQuarter(p.g, p.W, p.H, 1);
  assert.equal(textOrientation(r.g, r.W, r.H).dir, 'v');
  assert.equal(textOrientation(new Uint8Array(400 * 300).fill(255), 400, 300).dir, '', 'blank page: undecided');
});

test('sampleCrop takes the exact centre (same area for 90° and 270° turns)', () => {
  const W = 3000, H = 2000, g = new Uint8Array(W * H);
  g[1000 * W + 1500] = 7;
  const c = sampleCrop(g, W, H);
  assert.deepEqual([c.W, c.H], [1800, 900]);
  assert.equal(c.g[(1000 - 550) * 1800 + (1500 - 600)], 7);
  const small = sampleCrop(new Uint8Array(100 * 50), 100, 50);
  assert.deepEqual([small.W, small.H], [100, 50]);
});

test('cleanForOcr (scan): removes thin table lines but keeps bold text whose letters touch along the baseline', () => {
  const W = 900, H = 200, g = new Uint8Array(W * H).fill(255);
  for (let x = 20; x < 880; x++) for (let y = 40; y < 43; y++) g[y * W + x] = 0; // เส้นตารางหนา 3 จุด
  // ตัวหนาที่ชิดกัน: ฐานต่อกันเป็นแถบยาว 400 จุด + ก้านสูง 30 จุดทุก ๆ 10 จุด
  for (let x = 100; x < 500; x++) for (let y = 128; y < 132; y++) g[y * W + x] = 10;
  for (let x = 100; x < 500; x += 10) for (let y = 100; y < 132; y++) for (let k = 0; k < 4; k++) g[y * W + x + k] = 10;
  for (let i = 0; i < g.length; i += 7) if (g[i] === 255) g[i] = 230; // เนื้อกระดาษ (หน้าสแกน)
  const o = cleanForOcr(g, W, H, null, { scan: true });
  assert.ok(o[41 * W + 600] > 200, 'table line erased');
  let kept = 0;
  for (let x = 100; x < 500; x++) if (o[130 * W + x] < 100) kept++;
  assert.ok(kept > 350, `baseline of bold text kept (${kept}/400)`);
});

test('ocrWords drops junk lines (short, unsure or squat) but keeps real cells', () => {
  const line = (y0, y1, words) => ({ bbox: { y0, y1 }, words: words.map(([text, confidence, x]) => ({ text, confidence, bbox: { x0: x, x1: x + 20 * text.length, y0, y1 } })) });
  const data = { blocks: [{ paragraphs: [{ lines: [
    line(100, 140, [['2.3', 90, 200], ['งานซ่อม', 92, 240], ['1,200.00', 95, 900]]),
    line(150, 190, [['ม.', 96, 700]]),
    line(195, 210, [['a', 91, 270], ['2', 48, 300], ['2', 79, 490]]), // เศษเส้นตาราง (เตี้ย)
    line(220, 260, [['ฉั', 53, 290], ['ด,', 7, 900]]), // ไม่มั่นใจ
    line(270, 310, [['3.1', 88, 200], ['งานติดตั้ง', 93, 240]]),
  ] }] }] };
  const ws = ocrWords(data, '2');
  assert.deepEqual(ws.map((w) => w.s), ['2.3', 'งานซ่อม', '1,200.00', 'ม.', '3.1', 'งานติดตั้ง']);
  assert.ok(ws.every((w) => /^2\.\d$/.test(w.ln)));
  const q = ocrQuality(data);
  assert.equal(q.nums, 1);
  assert.ok(q.ratio > 0.5 && q.good > 10);
});

test('normUnit + suspectLatin: unit cells misread by OCR', () => {
  assert.equal(normUnit('ตรูม.'), 'ตร.ม.');
  assert.equal(normUnit('คตรม'), 'ตร.ม.');
  assert.equal(normUnit('ป.'), 'ม.');
  assert.equal(normUnit('I.'), 'ม.');
  assert.equal(normUnit('เหมา'), 'เหมา');
  assert.ok(suspectLatin('N34.') && suspectLatin('I.'));
  assert.ok(!suspectLatin('ตร.ม.') && !suspectLatin('kg') && !suspectLatin('m3') && !suspectLatin('L.S.') && !suspectLatin('1,200.00') && !suspectLatin('Concrete curb'));
});

test('pdfNumText: OCR separators — "3,587.139.44" "475 24" "050"', () => {
  assert.equal(pdfNumText('3,587.139.44'), '3587139.44');
  assert.equal(pdfNumText('1.200.00'), '1200.00');
  assert.equal(pdfNumText('475 24'), '475.24');
  assert.equal(pdfNumText('306,143 54'), '306143.54');
  assert.equal(pdfNumText('050'), '0.50');
  assert.equal(+pdfNumText('4,119.00').replace(/,/g, ''), 4119);
  for (const v of ['12.5', '4.119', '1,200', '0.50', 'งาน', '2 นิ้ว']) assert.equal(pdfNumText(v), v);
});

test('pdfLeadNo: item numbers with OCR junk, lost dots or commas — only when it is the expected next number', () => {
  assert.deepEqual(pdfLeadNo('1 Fy เล a 23 งานซ่อมพื้น', ['2.2.1', '2.3', '3']), { no: '2.3', desc: 'งานซ่อมพื้น' });
  assert.deepEqual(pdfLeadNo('5 2 งาน Cleaning', ['5.1.1', '5.2', '6']), { no: '5.2', desc: 'งาน Cleaning' });
  assert.deepEqual(pdfLeadNo('72ค่าใช้จ่ายเช่ารถเครน', ['7.1.1', '7.2', '8']), { no: '7.2', desc: 'ค่าใช้จ่ายเช่ารถเครน' });
  assert.deepEqual(pdfLeadNo('4,2 งาน PU', ['4.1.1', '4.2', '5']), { no: '4.2', desc: 'งาน PU' });
  assert.equal(pdfLeadNo('ท่อ PE 2.3 นิ้ว', ['2.2.1', '2.3', '3']), null);
  assert.equal(pdfLeadNo('a 9.9 งาน', ['2.2.1', '2.3', '3']), null, 'unexpected number is not taken');
});

// ใบส่งมอบงาน: ลำดับที่ | รายละเอียด | ปริมาณ | (หน่วย) | หน่วยละ | เป็นราคา | ผลงานครั้งนี้ ปริมาณ | รวมราคา | รวมราคาที่ส่งไปแล้ว | กรรมการ
const DELIVERY = [
  ['ลาคบท', 'รายละเอียด', 'ปริมาณ', 'งาน', 'หน่วยละ', 'เป็นราคา', 'ปริมาณงาน', 'รวมราคา', 'รวมราคางานที่ส่งไปแล้ว(ไม่รวมครั้งนี้)', 'เสนอ กรรมการ'],
  ['1', 'งานเตรียมพื้นที่', '', '', '', '', '', '', '', 'รายละเอียดตามสัญญา'],
  ['', '1.1 งานรื้อถอนวัสดุเดิม', '4,119.00', 'ตร.ม.', '59.58', '245,397.70', '4,119.00', '245,397.70', '', ''],
  ['', '1.2 งานตรวจสอบสภาพพื้นหลังคา', '1.00', 'เหมา', '5,540.54', '5,540.54', '1.00', '5,540.54', '', ''],
  ['2', 'งานเตรียมพื้นผิว', '', '', '', '-', '', '', '', ''],
  ['', '2.1 งานซ่อมรอยแตกร้าว', '300.00', 'ม.', '115.91', '34,773.23', '300.00', '34,773.23', '', ''],
  ['', '22 งานสกัดเซาะร่อง', '050', 'ลบ.ม.', '475 24', '237.62', '0.50', '237.62', '', '(นายกมล)'],
  ['3', 'งานติดตั้งระบบ PVC', '', '', '', '-', '', '', '', 'ผู้ควบคุมงาน'],
  ['', '3.1 งานติดตั้งระบบกันซึม Single - Ply PVC', '4,119.00', 'ตร.ม.', '870.88', '3,587.139.44', '4,119.00', '3,587,139.44', '', ''],
  ['', 'Reinforced With Polyester / Glass fiber', '', '', '', '-', '', '', '', 'ผู้ควบคุมงาน'],
  ['', 'ความหนาไม่น้อยกว่า 1.5 มม.', '', '', '', '-', '', '', '', ''],
  ['', 'จ 3 วงานติดตั้ง Flashing', '443.00', 'ม.', '154.55', '68,464.63', '443.00', '68,464.63', '', ''],
  ['', '3.3 งาน PU sealant', '443.00', 'ม.', '100.46', '44,502.01', '443.00', '44,502.01', '', ''],
  ['4', 'งานซ่อมแซม Coping', '', '', '', '-', '', '', '', ''],
  ['', '4.1 งานขัดสนิมและทาสี Coping', '0', 'ตร.ม.', '206.32', '16,505.69', '80.00', '16,505.69', '', ''],
  ['5', 'งาน Roofdrain', '', '', '', '-', '', '', '', ''],
  ['', '5.2 งาน Cleaning Roofdrain', '1.00', 'เหมา', '30,908.54', '30,909.54', '1.00', '30,909.54', '', ''],
  ['', '4 TR ลงชี ผู้รับจ้าง บริษัท', '49', 'ร 8406000', '', '', '', '', '', 'ลงชื่อ ประธานกรรมการ'],
];

test('delivery note (ใบส่งมอบงาน): mapping, continuation lines, numbering, OCR numbers, rounded unit prices', () => {
  const map = autoMap(DELIVERY, 0, false);
  assert.deepEqual([map.no, map.desc, map.qty, map.unit, map.price, map.amount], [0, 1, 2, 3, 4, 5], JSON.stringify(map));
  const items = convert(DELIVERY, { map, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.deepEqual(items.map((i) => i.no), ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', '3.3', '4.1', '5.2'], 'signature row skipped, 3.2 inferred');
  const by = Object.fromEntries(items.map((i) => [i.no, i]));
  assert.match(by['3.1'].desc, /PVC Reinforced With Polyester \/ Glass fiber ความหนาไม่น้อยกว่า 1\.5 มม\.$/);
  assert.equal(by['3.2'].group, 'งานติดตั้งระบบ PVC');
  assert.match(by['3.2'].desc, /^วงานติดตั้ง Flashing/);
  assert.equal(by['2.2'].qty, 0.5);
  assert.equal(by['4.1'].qty, 80, 'quantity read as 0 → amount ÷ unit price');
  assert.equal(by['5.2'].mat, 30909.54, 'unit price with one wrong digit → from the amount');
  // ราคาต่อหน่วยปัดเศษ: มูลค่ารายการเท่าจำนวนเงินในเอกสาร
  assert.ok(Math.abs(by['1.1'].qty * by['1.1'].mat - 245397.70) < 0.005 && by['1.1']._round);
  assert.ok(Math.abs(by['3.1'].qty * by['3.1'].mat - 3587139.44) < 0.005);
  assert.ok(items.every((i) => !i._warn), 'no unresolved rows');
  const total = items.reduce((s, i) => s + i.qty * (i.mat + i.labor), 0);
  assert.ok(Math.abs(total - (245397.70 + 5540.54 + 34773.23 + 237.62 + 3587139.44 + 68464.63 + 44502.01 + 16505.69 + 30909.54)) < 0.01);
});

test('continuation lines are not merged when groups are unnumbered or the row has a number on the left', () => {
  const rows = [
    ['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคาต่อหน่วย', 'จำนวนเงิน'],
    ['1', 'งานโครงสร้าง', '', '', '', ''],
    ['', '1.1 เสาเข็ม', '10', 'ต้น', '100', '1,000.00'],
    ['2', 'งานสถาปัตย์', '', '', '', ''],
    ['', '2.1 ผนัง', '5', 'ตร.ม.', '200', '1,000.00'],
  ];
  const map = autoMap(rows, 0, false);
  const items = convert(rows, { map, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.deepEqual(items.map((i) => [i.no, i.desc, i.group]), [['1.1', 'เสาเข็ม', 'งานโครงสร้าง'], ['2.1', 'ผนัง', 'งานสถาปัตย์']]);
  const flat = [['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคาต่อหน่วย'], ['', 'หมวดงานดิน', '', '', ''], ['1', 'ขุดดิน', '10', 'ลบ.ม.', '100'], ['', 'หมวดงานคอนกรีต', '', '', ''], ['2', 'เทคอนกรีต', '5', 'ลบ.ม.', '2000']];
  const it2 = convert(flat, { map: { no: 0, desc: 1, qty: 2, unit: 3, price: 4 }, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.deepEqual(it2.map((i) => [i.desc, i.group]), [['ขุดดิน', 'หมวดงานดิน'], ['เทคอนกรีต', 'หมวดงานคอนกรีต']], 'unnumbered groups stay groups');
});

test('autoMap: header misread by OCR — empty amount column replaced, labor taken from verified data pairs', () => {
  const rows = [
    ['ลำดับที่', 'รายการ', 'จำนวน', 'หน่วย', 'ราคาวัสดุ ราคาต่อหน่วย', 'จำนวนเงิน', 'ATI" ราคาต่อหน่วย', 'จำนวนเงิน', 'รวม ค่าวัสดุและค่าแรง'],
    ['', '1 แผ่นคอนกรีต', '42.00', 'ตร.ม.', '143.95', '6,045.81', '25.99', '1,091.61', '7,137.42'],
    ['', '2 ทรายบดอัดแน่น', '2.00', 'ลบ.ม.', '409.85', '819.71', '155.94', '311.89', '1,131.60'],
    ['', '3 Concrete curb', '20.00', 'ม.', '549.80', '10,996.01', '49.98', '999.64', '11,995.65'],
  ];
  const m = autoMap(rows, 0, false);
  assert.equal(m.labor, 6);
  assert.ok(m.price == null || m.price === -1);
  const items = convert(rows, { map: m, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.ok(items.every((i) => i.labor > 0 && !i._warn));
});

test('combinePages: rows after "รวมทั้งสิ้น" (signatures) are dropped, item rows kept', () => {
  const head = ['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคา', 'จำนวนเงิน'];
  const page = { no: 1, rows: [head, ['1', 'งาน ก', '2', 'ม.', '10.00', '20.00'], ['', 'รวมทั้งสิ้น', '', '', '', '20.00'], ['', 'ลงชื่อ ผู้รับจ้าง', '49', '', '', '']] };
  const c = combinePages([page]);
  assert.equal(c.rows.length, 2);
  assert.equal(c.totals[0].value, 20);
});

test('checkRow: unit price + amount only (no material/labour split)', () => {
  const a = { qty: 1, mat: 30908.54, labor: 0 };
  assert.ok(checkRow(a, { ma: NaN, la: NaN, t: 30909.54 }, { qty: '1.00', mat: '30,908.54', labor: '' }).fix);
  assert.equal(a.mat, 30909.54);
  const b = { qty: 3, mat: 999, labor: 1 };
  assert.ok(checkRow(b, { ma: 10, la: 3, t: 13 }, { qty: '3', mat: '999', labor: '1' }).warn, 'far-off value is not "fixed"');
});

test('ocrPage turns a page whose text runs vertically, choosing the turn the OCR reads best', async () => {
  const p = fakePage();
  const turned = rotateQuarter(p.g, p.W, p.H, 3); // หน้าแนวตั้ง ตารางหมุนทวนเข็ม → ต้องหมุนตามเข็ม 1 ครั้ง
  const calls = [];
  const recognize = async (img, W, H, o = {}) => {
    calls.push(o.sample ? 'sample' : 'page');
    // ตัวอย่างแรก = หมุนตามเข็ม (ทิศที่ถูก) อ่านได้มั่นใจ · ตัวอย่างที่สอง (หมุนทวนเข็ม) อ่านเป็นอักษรมั่ว
    const ok = !o.sample || calls.filter((c) => c === 'sample').length === 1;
    const word = (text, conf) => ({ text, confidence: conf, bbox: { x0: 10, x1: 60, y0: 10, y1: 30 } });
    return { blocks: [{ paragraphs: [{ lines: [{ bbox: { y0: 10, y1: 30 }, words: ok ? [word('งานรื้อถอน', 95), word('1,200.00', 95), word('ตร.ม.', 92)] : [word('ๆ=', 30), word('3G', 20)] }] }] }] };
  };
  const r = await ocrPage(turned.g, turned.W, turned.H, recognize, { tag: '1' });
  assert.equal(r.orient.dir, 'v');
  assert.equal(r.turn, 1);
  assert.deepEqual(calls.slice(0, 2), ['sample', 'sample']);
});
