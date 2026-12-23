// 1.0.31 สแกนขาว-ดำ (CCITT) · แถวที่ไม่มีเส้นคั่น · หัวตาราง ปร.4 ที่ OCR อ่านแยกคำ · เลขข้อหน้าใหม่ · ทศนิยมหาย
// · รายงานประจำวัน (สถานที่ ผู้แทนผู้รับจ้าง ปัญหาและการแก้ไข) · ผู้สร้างโครงการลบโครงการได้ (กู้คืนเฉพาะผู้ดูแลระบบ)
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';
import { isBilevel, antialias, gridRows } from '../../assets/js/pdf-grid.js';
import { autoMap, convert, checkRow } from '../../assets/js/boq-parse.js';
import { combinePages } from '../../assets/js/pdf-table.js';

const R = globalThis.PTRules;

test('isBilevel: pure black/white scan yes; grey scan or blank page no', () => {
  const W = 200, H = 100;
  const bw = new Uint8Array(W * H).fill(255);
  for (let y = 40; y < 60; y++) for (let x = 20; x < 180; x++) bw[y * W + x] = 0;
  assert.equal(isBilevel(bw), true);
  const grey = Uint8Array.from(bw, (v, i) => (v === 0 && i % 3 === 0 ? 120 : v));
  assert.equal(isBilevel(grey), false);
  assert.equal(isBilevel(new Uint8Array(W * H).fill(255)), false, 'blank page is not "bilevel text"');
});

test('antialias softens hard edges and keeps flat areas', () => {
  const W = 10, H = 10;
  const g = new Uint8Array(W * H).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < 5; x++) g[y * W + x] = 0;
  const o = antialias(g, W, H);
  assert.equal(o[5 * W + 1], 0, 'inside black stays black');
  assert.equal(o[5 * W + 8], 255, 'inside white stays white');
  assert.ok(o[5 * W + 4] > 0 && o[5 * W + 4] < 255 && o[5 * W + 5] > 0 && o[5 * W + 5] < 255, 'edge pixels become grey');
});

test('gridRows splits one band holding several items (dotted row lines not found)', () => {
  const grid = { x0: 0, x1: 600, y0: 0, y1: 200, cols: [{ x0: 0, x1: 60 }, { x0: 60, x1: 360 }, { x0: 360, x1: 480 }, { x0: 480, x1: 600 }], bands: [{ y0: 0, y1: 200 }] };
  const w = (s, x, y, ln, col) => ({ s, x, y, w: 40, h: 16, ln, col });
  const words = [
    w('1.1', 5, 10, 1, 0), w('งานขุดดิน', 70, 10, 1, 1), w('10.00', 380, 10, 1, 2), w('1,000.00', 490, 10, 1, 3),
    w('พร้อมขนย้ายออก', 70, 32, 2, 1), // บรรทัดต่อของรายละเอียด
    w('1.2', 5, 60, 3, 0), w('งานถมดิน', 70, 60, 3, 1), w('5.00', 380, 60, 3, 2), w('500.00', 490, 60, 3, 3),
    w('รวมข้อ', 70, 110, 4, 1), w('1,500.00', 490, 110, 4, 3),
  ];
  const rows = gridRows(grid, words);
  assert.equal(rows.length, 3, JSON.stringify(rows));
  assert.deepEqual([...rows[0]], ['1.1', 'งานขุดดิน พร้อมขนย้ายออก', '10.00', '1,000.00']);
  assert.deepEqual(rows[1].slice(0, 2), ['1.2', 'งานถมดิน']);
  assert.match(rows[2][1], /^รวม/);
  assert.equal(rows.bands.length, 3);
  assert.ok(rows.bands[0].y0 === 0 && rows.bands[2].y1 === 200 && rows.bands[0].y1 <= rows.bands[1].y0 + 1e-9);
  assert.equal(gridRows(grid, words, { split: false }).length, 1, 'split: false keeps the band as one row');
});

test('autoMap: ปร.4 header split by OCR ("ค่าวัส หน่วยละ" | "ดุ (บาท) รวม") → material and labor pairs', () => {
  const rows = [
    ['สำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ค่าวัส หน่วยละ', 'ดุ (บาท) รวม', 'ค่าแร หน่วยละ', 'ง (บาท) รวม', 'รวมค่าวัสดุและค่าแรง'],
    ['1', 'งานรื้อถอน', '1.00', 'งาน', '0.00', '0.00', '5,000.00', '5,000.00', '5,000.00'],
    ['2', 'ทาสีผนัง', '100.00', 'ตร.ม.', '50.00', '5,000.00', '20.00', '2,000.00', '7,000.00'],
  ];
  const m = autoMap(rows, 0, false);
  assert.deepEqual([m.no, m.desc, m.qty, m.unit, m.mat, m.labor, m.amount], [0, 1, 2, 3, 4, 6, 8], JSON.stringify(m));
  const items = convert(rows, { map: m, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.deepEqual(items.map((i) => [i.no, i.qty, i.mat, i.labor]), [['1', 1, 0, 5000], ['2', 100, 50, 20]]);
});

test('convert: lost decimal point in a 2-decimal column is restored (445700 → 4457.00)', () => {
  const rows = [
    ['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ค่าวัสดุ', 'ค่าแรง', 'รวม'],
    ['1', 'งาน ก', '2.00', 'ม.', '100.00', '50.00', '300.00'],
    ['2', 'งาน ข', '8.80', 'ตร.ม.', '400.00', '445700', '42,741.60'],
    ['3', 'งาน ค', '1.00', 'งาน', '10.00', '5.00', '15.00'],
    ['4', 'งาน ง', '3.00', 'ม.', '20.00', '10.00', '90.00'],
  ];
  const items = convert(rows, { map: { no: 0, desc: 1, qty: 2, unit: 3, mat: 4, labor: 5, amount: 6 }, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  const b = items.find((i) => i.no === '2');
  assert.equal(b.labor, 4457);
  assert.ok(!b._warn, b._warn);
});

test('convert: numbering continues on the next page when the group heading is hidden (4.1.2 → 4.2.1)', () => {
  const rows = [
    ['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคา', 'จำนวนเงิน'],
    ['4', 'งานระบบ', '', '', '', ''],
    ['4.1', 'งานไฟฟ้า', '', '', '', ''],
    ['4.1.1', 'สายไฟ', '10.00', 'ม.', '10.00', '100.00'],
    ['4.1.2', 'เบรกเกอร์', '1.00', 'ชุด', '100.00', '100.00'],
    ['4.2.1', 'ท่อประปา', '2.00', 'ม.', '50.00', '100.00'],
    ['4.2.2', 'ข้อต่อ', '4.00', 'ชิ้น', '25.00', '100.00'],
  ];
  const items = convert(rows, { map: { no: 0, desc: 1, qty: 2, unit: 3, price: 4, amount: 5 }, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.deepEqual(items.map((i) => i.no), ['4.1.1', '4.1.2', '4.2.1', '4.2.2']);
  assert.equal(items[2].group, 'งานระบบ', 'group taken from the neighbours');
  assert.ok(items.every((i) => !i._warn));
});

test('checkRow: material/labor that both lost the decimal point are not accepted as "valid"', () => {
  // จำนวน 8.80 × (400 + 4457) = 42,741.60 แต่อ่านได้ค่าแรง 445700 และจำนวนเงินค่าแรง 3922160 (จุดหายทั้งคู่)
  const it = { qty: 8.8, mat: 400, labor: 445700 };
  const r = checkRow(it, { ma: 3520, la: 3922160, t: 42741.6 }, { qty: '8.80', mat: '400.00', labor: '445700' });
  assert.ok(!r.ok || Math.abs(it.qty * (it.mat + it.labor) - 42741.6) < 0.05, JSON.stringify([r, it]));
});

test('combinePages: signature block after the grand total is dropped even when it has numbers', () => {
  const head = ['ลำดับ', 'รายการ', 'จำนวน', 'หน่วย', 'ราคา', 'จำนวนเงิน'];
  const c = combinePages([{ no: 1, rows: [head, ['1', 'งาน ก', '2', 'ม.', '10.00', '20.00'], ['', 'รวมเป็นเงินทั้งสิ้น', '', '', '', '20.00'], ['', 'ราคาตามสัญญา ลงชื่อ', '4', '', '', '1,000.00']] }]);
  assert.equal(c.rows.length, 2, JSON.stringify(c.rows));
});

test('cleanDaily keeps location, contractor representative, problems and solutions (trimmed, capped)', () => {
  const p = { id: 'P1', ownerEmail: 'own@egat.co.th', members: [] };
  const me = { email: 'own@egat.co.th', name: 'เจ้าของ' };
  const d = R.cleanDaily({ date: '2026-12-01', location: '  อาคาร A  ', rep: 'นายตัวแทน', problems: 'ฝนตก\nเหล็กมาช้า', solutions: 'เลื่อนเท'.repeat(400), manpower: [{ trade: 'ช่างไม้', count: 3 }] }, p, me, '2026-12-01T03:00:00Z');
  assert.equal(d.location, 'อาคาร A');
  assert.equal(d.rep, 'นายตัวแทน');
  assert.equal(d.problems, 'ฝนตก\nเหล็กมาช้า');
  assert.ok(d.solutions.length <= 2000);
  const onlyProblem = R.cleanDaily({ date: '2026-12-01', problems: 'ปั้นจั่นเสีย' }, p, me, '2026-12-01T03:00:00Z');
  assert.equal(onlyProblem.problems, 'ปั้นจั่นเสีย', 'a report with only a problem is valid');
});

test('deleteProject: owner, creator (even after transfer) and admin — restore stays admin-only', () => {
  const p = { id: 'P1', ownerEmail: 'new@egat.co.th', createdByEmail: 'Creator@EGAT.co.th', members: [{ email: 'creator@egat.co.th', role: 'supervisor' }, { email: 'con@x.co.th', role: 'contractor' }] };
  assert.equal(R.isCreator(p, { email: 'creator@egat.co.th' }), true);
  assert.equal(R.can(p, { email: 'creator@egat.co.th' }, 'deleteProject'), true);
  assert.equal(R.can(p, { email: 'new@egat.co.th' }, 'deleteProject'), true);
  assert.equal(R.can(p, { email: 'boss@egat.co.th', isAdmin: true }, 'deleteProject'), true);
  assert.equal(R.can(p, { email: 'con@x.co.th' }, 'deleteProject'), false);
  assert.equal(R.can(p, { email: 'creator@egat.co.th' }, 'transferOwner'), false, 'creator does not get owner powers');
  assert.equal(R.can({ ...p, createdByEmail: '' }, { email: 'creator@egat.co.th' }, 'deleteProject'), false, 'old projects without a creator email: owner/admin only');
});
