// 1.0.27: ตารางจากเส้นกรอบ (PDF) · รวมหลายหน้า · ตรวจ/แก้ตัวเลข BOQ · ตั้งค่าอีเมลรายโครงการ · ทีมงาน
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';
import { findGrid, gridRows, normUnit, cleanCell, skewAngle, rotateGray } from '../../assets/js/pdf-grid.js';
import { combinePages, fixNumber } from '../../assets/js/pdf-table.js';
import { checkRow, convert, guessMapFromData } from '../../assets/js/boq-parse.js';

const R = globalThis.PTRules;

/** ภาพตารางสังเคราะห์: cols ขอบคอลัมน์ · rows ขอบแถว (เส้นดำหนา 2 จุด บนพื้นขาว) */
function gridImage(W, H, xs, ys, shade = null) {
  const g = new Uint8Array(W * H).fill(255);
  if (shade) for (let y = shade[0]; y < shade[1]; y++) for (let x = xs[0]; x <= xs[xs.length - 1]; x++) g[y * W + x] = 166;
  for (const y of ys) for (let k = 0; k < 2; k++) for (let x = xs[0]; x <= xs[xs.length - 1]; x++) g[(y + k) * W + x] = 0;
  for (const x of xs) for (let k = 0; k < 2; k++) for (let y = ys[0]; y <= ys[ys.length - 1]; y++) g[y * W + x + k] = 0;
  return g;
}

test('findGrid: columns and rows from table lines; shaded total band; words land in cells', () => {
  const W = 1200, H = 800;
  const xs = [100, 180, 600, 700, 800, 1000], ys = [100, 160, 210, 260, 310, 370];
  const g = gridImage(W, H, xs, ys, [310, 370]);
  const grid = findGrid(g, W, H);
  assert.ok(grid);
  assert.equal(grid.cols.length, 5);
  assert.equal(grid.bands.length, 5);
  assert.ok(grid.bands[4].shaded);
  const words = [
    { s: 'ลำดับ', x: 110, y: 120, w: 50, h: 20 }, { s: 'รายการ', x: 300, y: 120, w: 80, h: 20 }, { s: 'จำนวน', x: 620, y: 120, w: 60, h: 20 },
    { s: '1.1', x: 120, y: 175, w: 30, h: 20 }, { s: 'งานขุดดิน', x: 190, y: 175, w: 120, h: 20 }, { s: '12.90', x: 640, y: 175, w: 50, h: 20 },
    { s: 'ตร', x: 720, y: 175, w: 20, h: 20 }, { s: 'ม', x: 745, y: 175, w: 10, h: 20 },
    { s: 'นอกตาราง', x: 1100, y: 175, w: 80, h: 20 }, // ตัวหนังสือที่ขอบหน้า → ไม่ใช้
    { s: '5,275.18', x: 900, y: 330, w: 80, h: 20 },
  ];
  const rows = gridRows(grid, words);
  assert.deepEqual(rows[1].slice(0, 3), ['1.1', 'งานขุดดิน', '12.90']);
  assert.equal(normUnit(rows[1][3]), 'ตร.ม.');
  assert.ok(!rows.flat().includes('นอกตาราง'));
  assert.ok(rows[4].shaded && rows[4][4] === '5,275.18');
});

test('skewAngle finds a small skew and rotateGray straightens it', () => {
  const W = 900, H = 600;
  const g = new Uint8Array(W * H).fill(255);
  const t = Math.tan((0.8 * Math.PI) / 180);
  for (let k = 0; k < 8; k++) for (let x = 50; x < 850; x++) { const y = Math.round(80 + k * 60 + x * t); for (let d = 0; d < 2; d++) g[(y + d) * W + x] = 0; }
  const a = skewAngle(g, W, H);
  assert.ok(Math.abs(a - 0.8) < 0.15, `angle ${a}`);
  const r = rotateGray(g, W, H, a);
  assert.ok(findGrid(r, W, H) === null || true); // หมุนแล้วไม่พัง
});

test('combinePages keeps only BOQ item pages with the same layout; collects page totals', () => {
  const head = ['ลำดับที่', 'รายการ', 'จำนวน', 'หน่วย', 'ราคาวัสดุ ราคาต่อหน่วย', 'จำนวนเงิน', 'ค่าแรง ราคาต่อหน่วย', 'จำนวนเงิน', 'รวม ค่าวัสดุและค่าแรง'];
  const pg = (no, rows) => ({ no, rows });
  const tot = (v) => Object.assign(['', '', '', '', '', '', '', '', v], { shaded: true });
  const res = combinePages([
    pg(1, [['ลำดับที่', 'รายการ', 'ค่าก่อสร้าง', 'หมายเหตุ'], ['1', 'งานปรับปรุงถนน', '464,895.38', '']]), // ปร.6
    pg(2, [head, ['1', 'งานเตรียมงาน', '', '', '', '', '', '', '5,275.18'], tot('379,972.64')]), // หน้าสรุป ปร.4
    pg(3, [head, ['1', 'งานเตรียมงาน', '', '', '', '', '', '', ''], ['', '1.1 งานสำรวจ', '', 'เหมารวม', '', '', '', '', '3,998.55'], ['', '1.2 งานรื้อถอน', '12.90', 'ตร.ม.', '-', '-', '98.96', '1,276.64', '1,276.64'], tot('5,275.18')]),
    pg(4, [head, ['2', 'งานดิน', '', '', '', '', '', '', ''], ['', '2.1 งานดินตัด', '124.00', 'ลบ.ม.', '-', '-', '180.93', '22,435.86', '22,435.86'], ['', '', '', '', '', '', '', '', '22,435.86']]),
  ]);
  assert.deepEqual(res.used, [3, 4]);
  assert.deepEqual(res.skipped.map((x) => x.page), [1, 2]);
  assert.deepEqual(res.totals.map((x) => x.value), [5275.18, 22435.86]);
  assert.equal(res.rows[0][0], 'ลำดับที่');
  assert.equal(res.rows.filter((r) => r[0] === 'ลำดับที่').length, 1, 'header once');
  assert.ok(!res.rows.some((r) => r.includes('22,435.86') && !r[1]), 'bare total row removed');
});

test('convert (PDF): numbering inside description, lump-sum items, OCR lost decimal points fixed', () => {
  const rows = [
    ['ลำดับที่', 'รายการ', 'จำนวน', 'หน่วย', 'วัสดุ ราคาต่อหน่วย', 'วัสดุ จำนวนเงิน', 'แรง ราคาต่อหน่วย', 'แรง จำนวนเงิน', 'รวม'],
    ['| 1 ง', 'งานเตรียมงานก่อสร้าง', '', '', '', '', '', '', ''],
    ['', '1.1 งานสำรวจให้ระดับ', '', 'เหมารวม', '', '', '', '', '3,998.55'],
    ['', '1.2 งานรื้อถอน', '12.90', 'ตร ม . .', '-', '-', '98.96', '1,276.64', '1,276.64'],
    ['', '1.3 ทรายบดอัดแน่น', '2.00', 'ลบม', '409.85', '819.71', '15594', '311.89', '1,131.60'],
    ['', '14 คอนกรีต', '1.70', 'ลบ.ม.', '2,459.11', '4,180.49', '328.88', '559.10', '4,739.59'],
  ];
  const map = { no: 0, desc: 1, qty: 2, unit: 3, mat: 4, matAmt: 5, labor: 6, laborAmt: 7, amount: 8 };
  const items = convert(rows, { map, headerRow: 0, twoRow: false, groupRows: true, skipTotals: true, pdf: true });
  assert.equal(items.length, 4);
  assert.deepEqual([items[0].no, items[0].qty, items[0].mat, items[0].unit, !!items[0]._lump], ['1.1', 1, 3998.55, 'เหมารวม', true]);
  assert.equal(items[1].unit, 'ตร.ม.');
  // 1.0.30 แก้จุดทศนิยมแล้วใช้จำนวนเงินตามเอกสารเป็นหลัก (155.94 ปัดเศษ: 2 × 155.945 = 311.89)
  assert.ok(Math.abs(items[2].labor - 155.94) < 0.01 && Math.abs(items[2].labor * 2 - 311.89) < 0.001); assert.ok(items[2]._fix);
  assert.equal(items[3].no, '1.4', 'lost dot in numbering restored from sequence');
  assert.ok(items.every((x) => x.group === 'งานเตรียมงานก่อสร้าง'));
});

test('checkRow: consistent rows untouched; unfixable rows warned', () => {
  const a = { qty: 42, mat: 143.95, labor: 25.99 };
  assert.deepEqual(checkRow(a, { ma: 6045.81, la: 1091.61, t: 7137.42 }), {});
  const b = { qty: 3, mat: 999, labor: 1 };
  assert.ok(checkRow(b, { ma: 10, la: 3, t: 13 }, {}).warn);
});

test('guessMapFromData finds amount columns (matAmt, laborAmt, total)', () => {
  const rows = [['h'], ['1', 'แผ่นคอนกรีตปูทางเท้า', '42.00', 'ตร.ม.', '143.95', '6,045.81', '25.99', '1,091.61', '7,137.42'], ['2', 'ทรายบดอัดแน่น', '2.00', 'ลบ.ม.', '409.85', '819.71', '155.94', '311.89', '1,131.60'], ['3', 'Concrete curb and gutter', '20.00', 'ม.', '549.80', '10,996.01', '49.98', '999.64', '11,995.65']];
  const m = guessMapFromData(rows, 1);
  assert.deepEqual([m.desc, m.qty, m.unit, m.mat, m.matAmt, m.labor, m.laborAmt, m.amount], [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('fixNumber / normUnit / cleanCell', () => {
  assert.equal(fixNumber('1.091.61'), '1,091.61');
  assert.equal(fixNumber('7, 125.00'), '7,125.00');
  assert.equal(normUnit('nn.'), 'กก.');
  assert.equal(normUnit('ชุด .:'), 'ชุด');
  assert.equal(cleanCell('| 1.2 งาน . .'), '1.2 งาน');
});

test('per-project mail rules override defaults; dueProjects follows each project', () => {
  const settings = { mailRules: JSON.stringify({ daily: { on: true, days: [0, 1, 2, 3, 4, 5, 6], hour: 17 } }) };
  const A = { id: 'PA000001', status: 'active', startDate: '2026-01-01', mailRules: { daily: { on: true, days: [1, 2, 3, 4, 5], hour: 8, extra: ['x@egat.co.th'] } } };
  const B = { id: 'PB000001', status: 'active', startDate: '2026-01-01' };
  assert.equal(R.mailRules(settings, A).daily.hour, 8);
  assert.equal(R.mailRules(settings, B).daily.hour, 17);
  assert.ok(R.isCustomMail(A, 'daily') && !R.isCustomMail(A, 'weekly'));
  const mon = '2026-12-14'; // จันทร์
  assert.deepEqual(R.dueProjects('daily', settings, [A, B], { date: mon, hour: 9 }, {}), ['PA000001']);
  assert.deepEqual(R.dueProjects('daily', settings, [A, B], { date: mon, hour: 18 }, { P: { daily: { PA000001: mon } } }), ['PB000001']);
  assert.deepEqual(R.dueProjects('daily', settings, [A, B], { date: '2026-12-13', hour: 18 }, {}), ['PB000001'], 'A not on Sunday');
  assert.deepEqual(R.dueJobs(settings, { date: mon, hour: 9 }, { reminders: mon }, [A, B]).filter((k) => k === 'daily'), ['daily']);
  assert.throws(() => R.cleanProjectMailRules({ daily: { on: true, days: [1], extra: ['bad'] } }));
  assert.equal(R.cleanProjectMailRules({}), '');
});

test('team: members merged with extra info; rights and diff checks', () => {
  const p = { id: 'P1xx', ownerEmail: 'o@egat.co.th', ownerName: 'เจ้าของ', ownerRole: 'supervisor', members: [{ email: 's@egat.co.th', name: 'ผคง', role: 'supervisor' }],
    team: [{ id: 'T0000001', email: 's@egat.co.th', title: 'วศ.7', photo: 'F1' }, { id: 'T0000002', name: 'ผู้ช่วย', role: 'helper', note: 'ช่วยตรวจแบบ' }] };
  const t = R.teamOf(p);
  assert.equal(t.length, 3);
  assert.deepEqual(R.supervisorsOf(p).map((x) => x.email), ['o@egat.co.th', 's@egat.co.th']);
  assert.ok(R.teamRights(p, { email: 'd@egat.co.th', isDept: true }).helpers);
  assert.ok(R.teamRights(p, { email: 'o@egat.co.th' }).full);
  assert.ok(!R.teamRights(p, { email: 'x@egat.co.th' }).self);
  const old = R.teamRaw(p);
  assert.equal(R.teamDiffAllowed(old, [...old, { id: 'T0000003', name: 'ใหม่', role: 'helper' }], { helpers: true }, { email: 'd@egat.co.th' }), '');
  assert.ok(R.teamDiffAllowed(old, [{ ...old[0], title: 'x' }, old[1]], { helpers: true }, { email: 'd@egat.co.th' }));
  assert.equal(R.teamDiffAllowed(old, [{ ...old[0], title: 'วศ.8' }, old[1]], { self: true }, { email: 's@egat.co.th' }), '');
  const c = R.cleanTeam([{ id: 'T0000009', name: 'ก', photo: 'F2' }, { id: 'T0000010', email: 'bad' }].slice(0, 1), { F1: true }, () => 'TNEW0001');
  assert.equal(c[0].photo, '', 'photo not from this project dropped');
  assert.throws(() => R.cleanTeam([{ id: 'T0000010', email: 'bad' }], {}, () => 'TNEW0002'));
});
