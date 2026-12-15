// ทดสอบการคำนวณ (assets/js/calc.js — ชุดเดียวกับ PTCalc ใน Code.gs): วันของสัญญา แผนงาน มูลค่า BOQ เทียบราคาสัญญา
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../assets/js/calc.js';

const p = { startDate: '2026-07-23', endDate: '2027-03-30' };

test('วันของสัญญา: วันเริ่มสัญญา = วันที่ 1 และแปลงกลับได้', () => {
  assert.equal(C.dayOf(p, '2026-07-23'), 1);
  assert.equal(C.dayToIso(p, 1), '2026-07-23');
  for (const iso of ['2026-07-23', '2026-12-10', '2027-02-28', '2027-03-30']) assert.equal(C.dayToIso(p, C.dayOf(p, iso)), iso);
  assert.equal(C.contractDays(p), 251);
  assert.equal(C.contractDays({}), 0);
});

test('แผนรายรายการ: 0 ก่อนเริ่ม 1 หลังจบ และเพิ่มขึ้นตามวัน', () => {
  const it = { ps: 10, pe: 19 };
  assert.equal(C.itemPlanFrac(p, it, C.dayToIso(p, 9)), 0);
  assert.equal(C.itemPlanFrac(p, it, C.dayToIso(p, 10)), 0.1);
  assert.equal(C.itemPlanFrac(p, it, C.dayToIso(p, 14)), 0.5);
  assert.equal(C.itemPlanFrac(p, it, C.dayToIso(p, 30)), 1);
  assert.equal(C.itemPlanFrac(p, { ps: 0, pe: 0 }, '2026-12-10'), null);
});

test('BOQ ก่อน VAT/Factor F: มูลค่าเทียบราคาสัญญา (หมวดค่าใช้จ่ายพิเศษไม่คูณ F)', () => {
  const pr = { boqF: 1.2, boqVat: true, vatRate: 7 };
  const a = { qty: 10, mat: 100, labor: 50 };
  const extra = { qty: 1, mat: 1000, labor: 0, group: C.EXTRA_GROUP };
  assert.equal(C.amount(a), 1500);
  assert.ok(Math.abs(C.contractAmount(pr, a) - 1500 * 1.2 * 1.07) < 1e-9);
  assert.ok(Math.abs(C.contractAmount(pr, extra) - 1000 * 1.07) < 1e-9);
  assert.equal(C.contractAmount({}, a), 1500);
  assert.ok(Math.abs(C.boqContractTotal(pr, [a, extra]) - (1500 * 1.2 * 1.07 + 1070)) < 1e-9);
});

test('แผนรวมจากตารางงานอยู่ระหว่าง 0–1 และไม่ลดลง', () => {
  const items = [{ id: 'a', qty: 1, mat: 100, labor: 0, ps: 1, pe: 100 }, { id: 'b', qty: 1, mat: 300, labor: 0, ps: 50, pe: 200 }];
  let prev = -1;
  for (let d = 1; d <= 251; d += 10) {
    const v = C.schedulePlan(p, items, C.dayToIso(p, d));
    assert.ok(v >= 0 && v <= 1, `วันที่ ${d}: ${v}`);
    assert.ok(v >= prev - 1e-12, `แผนลดลงที่วัน ${d}`);
    prev = v;
  }
  assert.equal(C.schedulePlan(p, items, '2027-12-31'), 1);
});

test('1.0.25 weeklyCurve: เดือนปัจจุบัน = ณ วันที่รายงาน · ผลงานหลังวันที่รายงานว่าง · แผนถึง 100% ที่ท้ายแผน', () => {
  const p = { startDate: '2026-09-01', endDate: '2027-02-28', planMode: 'scurve', progressMethod: 'boq_value' };
  const items = [{ id: 'a', group: 'G1', qty: 10, mat: 100, labor: 0, ps: 1, pe: 40 }, { id: 'b', group: 'G2', qty: 5, mat: 400, labor: 0, ps: 30, pe: 170 }];
  const ups = [{ date: '2026-10-01', entries: { a: 10 } }, { date: '2026-12-10', entries: { b: 1 } }, { date: '2026-12-20', entries: { b: 4 } }];
  const cv = C.weeklyCurve(p, items, ups, '2026-12-14');
  assert.equal(cv.scheduled, true);
  assert.equal(cv.actual, 46.67, 'ไม่นับบันทึกหลังวันที่รายงาน');
  const cur = cv.months.find((m) => m.now);
  assert.deepEqual([cur.ym, cur.end, cur.actual], ['2026-12', '2026-12-14', 46.67]);
  assert.equal(cv.months[cv.months.length - 1].plan, 100);
  assert.ok(cv.grid.every((g) => (g.date > '2026-12-14') === (g.actual == null)));
  assert.ok(cv.grid.some((g) => g.date === '2026-12-14'));
  assert.equal(Math.round(cv.groups.reduce((s, g) => s + g.w, 0)), 100);
  assert.equal(C.weeklyCurve({ startDate: '', endDate: '' }, [], [], '2026-12-14'), null);
});
