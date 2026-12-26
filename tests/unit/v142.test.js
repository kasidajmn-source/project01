// 1.0.42 อนุญาตคำขอทำงานวันถัดไป (Daily Request) · ขอตรวจซ้ำ (reOf)
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const now = '2026-12-25T03:00:00.000Z';
const p = { id: 'P1', name: 'อาคาร', code: 'A-1', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }, { email: 'view@egat.co.th', role: 'viewer' }] };
const sup = { email: 'sup@egat.co.th', name: 'ผู้ควบคุม' }, con = { email: 'con@v.co.th', name: 'ผู้รับจ้าง' };
const daily = () => R.cleanDaily({ projectId: 'P1', date: '2026-12-25', kind: 'contractor', work: 'งาน', request: [{ work: 'เทคอนกรีต F2', qty: '12', unit: 'ลบ.ม.', men: 6 }, { work: 'ผูกเหล็ก', qty: '1', unit: 'ตัน' }] }, p, con, now, null);

test('who can approve: supervisor/owner yes · contractor/viewer no', () => {
  assert.equal(R.canAckDailyReq(p, sup), true);
  assert.equal(R.canAckDailyReq(p, { email: 'own@egat.co.th' }), true);
  assert.equal(R.canAckDailyReq(p, con), false);
  assert.equal(R.canAckDailyReq(p, { email: 'view@egat.co.th' }), false);
  const d = { ...daily(), id: 'D1' };
  assert.throws(() => R.dailyReqAck(d, p, con, { rows: [true, true] }, now), /เฉพาะผู้ควบคุมงาน/);
});

test('state follows the approval and resets when the request is edited', () => {
  const d = { ...daily(), id: 'D1' };
  assert.equal(d.reqAck, null);
  assert.equal(R.dailyReqState(d), 'wait');
  assert.equal(R.dailyReqNeedsMe(d, p, sup, '2026-12-25'), true);
  assert.equal(R.dailyReqNeedsMe(d, p, sup, '2026-12-29'), false); // เก่ากว่า 2 วัน
  assert.equal(R.dailyReqNeedsMe(d, p, con, '2026-12-25'), false);
  assert.throws(() => R.dailyReqAck(d, p, sup, { rows: [true, false] }, now), /เหตุผล/);
  d.reqAck = R.dailyReqAck(d, p, sup, { rows: [true, false], note: 'ยังไม่อนุญาต' }, now);
  assert.equal(d.reqAck.st, 'partial'); assert.deepEqual(d.reqAck.rows, [true, false]);
  assert.equal(R.dailyReqState(d), 'partial');
  assert.equal(R.dailyReqNeedsMe(d, p, sup, '2026-12-25'), false);
  // ผู้รับจ้างแก้รายงานโดยไม่แตะคำขอ → ผลยังอยู่ · แก้คำขอ → ต้องพิจารณาใหม่
  const e1 = R.cleanDaily({ ...d, work: 'งาน (แก้)' }, p, con, now, d);
  assert.equal(R.dailyReqState(e1), 'partial');
  const e2 = R.cleanDaily({ ...d, request: [d.request[0]] }, p, con, now, d);
  assert.ok(e2.reqAck); assert.equal(R.dailyReqState(e2), 'wait');
  assert.equal(R.dailyReqAck(e2, p, sup, {}, now).st, 'ok');
  // รายงานผู้ควบคุมงาน/ไม่มีคำขอ
  assert.equal(R.dailyReqState({ kind: '', request: [{ work: 'x' }] }), '');
  assert.throws(() => R.dailyReqAck({ ...d, request: [] }, p, sup, {}, now), /ไม่มีคำขอ/);
});

test('result email goes to the contractor who wrote the report', () => {
  const d = { ...daily(), id: 'D1' };
  d.reqAck = R.dailyReqAck(d, p, sup, { rows: [false, false], note: 'งานก่อนหน้ายังไม่ผ่าน' }, now);
  const m = R.dailyReqMail(p, d, sup, 'https://x.example/');
  assert.equal(m.length, 1); assert.deepEqual(m[0].to, ['con@v.co.th']);
  assert.match(m[0].subject, /ไม่อนุญาต/); assert.match(m[0].html, /งานก่อนหน้ายังไม่ผ่าน/);
  assert.match(m[0].html, /เทคอนกรีต F2/);
});

test('re-inspection must point to a failed inspection in the same project', () => {
  const failed = { id: 'Q1', projectId: 'P1', no: 1, status: 'done', result: 'fail', items: [{ t: 'ระยะ', r: 'fail' }] };
  const passed = { id: 'Q2', projectId: 'P1', no: 2, status: 'done', result: 'pass', items: [] };
  const other = { id: 'Q3', projectId: 'P9', no: 1, status: 'done', result: 'fail', items: [] };
  const all = [failed, passed, other];
  const r = R.cleanInspection({ title: 'ตรวจซ้ำ', date: '2026-12-26', reOf: 'Q1', items: [{ t: 'ระยะ' }] }, p, con, now, null, all);
  assert.equal(r.status, 'request'); assert.equal(r.reOf, 'Q1');
  assert.throws(() => R.cleanInspection({ title: 'x', date: '2026-12-26', reOf: 'Q2' }, p, con, now, null, all), /ไม่ผ่าน/);
  assert.throws(() => R.cleanInspection({ title: 'x', date: '2026-12-26', reOf: 'Q3' }, p, con, now, null, all), /ไม่ผ่าน/);
});
