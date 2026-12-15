// 1.0.26 แปลงข้อความจาก PDF/OCR เป็นตาราง BOQ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normThai, fixNumber, splitQtyUnit, pagesToRows, mergeHeader } from '../../assets/js/pdf-table.js';
import { autoMap, detectHeader, convert } from '../../assets/js/boq-parse.js';

test('แก้ข้อความไทยจาก PDF/OCR', () => {
  assert.equal(normThai('ฝั งฝ้า'), 'ฝังฝ้า');
  assert.equal(normThai('ทํา'), 'ทำ');
  assert.equal(normThai('ตร .ม .'), 'ตร.ม.');
  assert.equal(normThai('ขนาด 12 มม .'), 'ขนาด 12 มม.');
  assert.equal(normThai('x'), 'ญx');
});
test('แก้ตัวเลขที่ OCR อ่านเพี้ยน', () => {
  assert.deepEqual(['14,400:00', '243,950,00', '4.00.', '14 400.00', '1.2', 'ขุด'].map(fixNumber), ['14,400.00', '243,950.00', '4.00', '14400.00', '1.2', 'ขุด']);
});
test('คำพร้อมตำแหน่ง → ตาราง · แยก "จำนวน หน่วย" ที่ชิดกัน · เดาคอลัมน์จากข้อมูล (จำนวน × ราคา = จำนวนเงิน)', () => {
  const W = (s, x, y) => ({ s, x, y, w: s.length * 7, h: 12 });
  const line = (y, cells) => cells.map(([s, x]) => W(s, x, y));
  const words = [
    ...line(10, [['ลาดับ', 10], ['รายการ', 60], ['จานวน', 240], ['หน่วย', 290], ['ราคาวัสดุ', 340], ['จานวนเงิน', 420], ['ค่าแรง', 500], ['เงิน', 560]]),
    ...line(40, [['1.1', 10], ['ขุดดิน', 60], ['120 ลบ.ม.', 250], ['0.00', 350], ['0.00', 430], ['120.00', 500], ['14,400.00', 560]]),
    ...line(60, [['1.2', 10], ['ทรายรองพื้น', 60], ['30 ลบ.ม.', 257], ['450.00', 340], ['13,500.00', 420], ['80.00', 507], ['2,400.00', 560]]),
    ...line(80, [['1.3', 10], ['คอนกรีต', 60], ['85 ลบ.ม.', 257], ['2,450.00', 335], ['208,250.00', 413], ['420.00', 500], ['35,700.00', 556]]),
  ];
  const rows = splitQtyUnit(mergeHeader(pagesToRows([words])));
  assert.deepEqual(rows[1].slice(0, 4), ['1.1', 'ขุดดิน', '120', 'ลบ.ม.']);
  const { headerRow, twoRow } = detectHeader(rows);
  const map = autoMap(rows, headerRow, twoRow);
  const items = convert(rows, { headerRow, twoRow, groupRows: true, skipTotals: true, map });
  assert.deepEqual(items.map((x) => [x.no, x.qty, x.unit, x.mat, x.labor]), [['1.1', 120, 'ลบ.ม.', 0, 120], ['1.2', 30, 'ลบ.ม.', 450, 80], ['1.3', 85, 'ลบ.ม.', 2450, 420]]);
});
