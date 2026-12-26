// 1.0.46 งานตามแผน 2 สัปดาห์ข้างหน้า (Look-ahead)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../assets/js/calc.js';

const p = { id: 'P', startDate: '2026-12-01', endDate: '2027-06-30', progressMethod: 'boq_value' };
const it = (id, ps, pe, qty = 10, extra = {}) => ({ id, group: 'งานโครงสร้าง', desc: `รายการ ${id}`, unit: 'ลบ.ม.', qty, mat: 100, labor: 50, ps, pe, ...extra });
// วันที่ 1 = 1 ธ.ค. 69 · วันนี้ 25 ธ.ค. = วันที่ 25 · ช่วง 25 ธ.ค.–7 ม.ค.
const items = [
  it('a', 1, 20),        // ควรเสร็จ 20 ธ.ค. — ทำได้ 5/10 → เลยกำหนด
  it('b', 1, 10),        // เสร็จแล้ว → ไม่แสดง
  it('c', 20, 30),       // กำลังทำ ควรเสร็จ 30 ธ.ค. (ในช่วง) — ยังไม่ทำเลย → ช้ากว่าแผน
  it('d', 30, 60),       // เริ่มตามแผน 30 ธ.ค.
  it('e', 10, 90),       // กำลังทำ เสร็จหลังช่วง
  it('f', 60, 90),       // เริ่มหลังช่วง → ไม่แสดง
  it('g', 0, 0),         // ไม่ได้วางแผน
];
const cum = { a: 5, b: 10, e: 3 };

test('lookahead: late, finish, ongoing, start — in that order', () => {
  const L = C.lookahead(p, items, cum, '2026-12-25', 14);
  assert.deepEqual(L.map((x) => `${x.it.id}:${x.state}`), ['a:late', 'c:finish', 'e:ongoing', 'd:start']);
  const c = L.find((x) => x.it.id === 'c');
  assert.equal(c.start, '2026-12-20'); assert.equal(c.end, '2026-12-30');
  assert.ok(c.behind && c.act === 0 && c.plan > 0.5);
  assert.equal(L.find((x) => x.it.id === 'd').behind, false);
  assert.equal(L.find((x) => x.it.id === 'e').behind, false); // แผน ~19% ทำได้ 30%
  assert.deepEqual(C.lookahead({ ...p, startDate: '' }, items, cum, '2026-12-25'), []);
  assert.deepEqual(C.lookahead(p, [], {}, '2026-12-25'), []);
});

test('lookaheadRows: plain rows from updates up to the report date, window starts the next day', () => {
  const ups = [{ id: 'u1', date: '2026-12-15', entries: { a: 5, e: 3 } }, { id: 'u2', date: '2026-12-26', entries: { a: 5 } }];
  const rows = C.lookaheadRows(p, items, ups, '2026-12-24', 14);
  const a = rows.find((x) => x.desc === 'รายการ a');
  assert.equal(a.state, 'late'); assert.equal(a.act, 50); // ไม่นับบันทึกหลังวันที่รายงาน
  assert.ok(rows.every((x) => typeof x.plan === 'number' && x.start && x.end));
  assert.deepEqual(C.lookaheadRows({ ...p, progressMethod: 'manual' }, items, ups, '2026-12-24'), []);
});
