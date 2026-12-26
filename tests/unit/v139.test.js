// 1.0.39 กฎใหม่: แบบตรวจงาน (QC) · หมุดบนแบบแปลน · ทะเบียนแก้ไขสัญญา · ตัวชี้วัดรายการแก้ไขงาน
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', name: 'อาคาร', code: 'A-1', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }, { email: 'v@egat.co.th', role: 'viewer' }] };
const own = { email: 'own@egat.co.th', name: 'เจ้าของ' }, sup = { email: 'sup@egat.co.th', name: 'ผู้ควบคุม' }, con = { email: 'con@v.co.th', name: 'ช่าง' }, view = { email: 'v@egat.co.th' };
const NOW = '2026-12-24T03:00:00.000Z';

test('QC templates: 10 built-in, each with items', () => {
  assert.equal(R.QC_TEMPLATES.length, 10);
  for (const t of R.QC_TEMPLATES) { assert.ok(t.key && t.name && t.items.length >= 5, t.key); assert.equal(R.qcTemplate(t.key), t); }
  assert.equal(R.qcTemplate('nope'), null);
});

test('cleanInspection: create → edit → finish (result) → ack → reopen', () => {
  const items = [{ t: 'a', r: '' }, { t: 'b', r: '' }];
  const c = R.cleanInspection({ title: 'ตรวจ', items }, p, sup, NOW, null, []);
  assert.equal(c.no, 1); assert.equal(c.status, 'draft');
  assert.throws(() => R.cleanInspection({ title: 'x', items }, p, view, NOW, null, []), /forbidden|ไม่มีสิทธิ์|เฉพาะ/); // 1.0.40 ผู้รับจ้างสร้าง = คำขอตรวจงาน
  assert.throws(() => R.cleanInspection({ act: 'finish' }, p, sup, NOW, c, null), /ยังไม่ได้ตรวจ 2 ข้อ/);
  const e = R.cleanInspection({ act: 'edit', title: 'ตรวจ', items: [{ t: 'a', r: 'ok' }, { t: 'b', r: 'na' }] }, p, sup, NOW, c, null);
  const f = R.cleanInspection({ act: 'finish', result: 'cond' }, p, sup, NOW, e, null);
  assert.equal(f.status, 'done'); assert.equal(f.result, 'cond');
  const f2 = R.cleanInspection({ act: 'finish' }, p, sup, NOW, R.cleanInspection({ act: 'edit', title: 'ตรวจ', items: [{ t: 'a', r: 'fail' }] }, p, sup, NOW, c, null), null);
  assert.equal(f2.result, 'fail');
  assert.throws(() => R.cleanInspection({ act: 'ack' }, p, sup, NOW, f, null));
  const k = R.cleanInspection({ act: 'ack', note: 'รับทราบ' }, p, con, NOW, f, null);
  assert.equal(k.ack.byEmail, 'con@v.co.th');
  const r = R.cleanInspection({ act: 'reopen' }, p, sup, NOW, k, null);
  assert.equal(r.status, 'draft'); assert.equal(r.ack, null); assert.equal(r.result, '');
  assert.deepEqual(R.qcSummary([f, f2, c, k]), { total: 4, draft: 1, pass: 0, cond: 2, fail: 1, unack: 2, request: 0 });
  assert.deepEqual(R.qcCount([{ r: 'ok' }, { r: 'fail' }, { r: 'na' }, { r: '' }]), { total: 4, ok: 1, fail: 1, na: 1, todo: 1 });
});

test('cleanPin: clamps to 0–1, rejects bad ids/values', () => {
  assert.deepEqual(R.cleanPin({ f: 'F1234', x: 0.123456, y: 2 }), { f: 'F1234', x: 0.1235, y: 1 });
  assert.equal(R.cleanPin({ f: '../x', x: 0.1, y: 0.1 }), null);
  assert.equal(R.cleanPin({ f: 'F1234', x: 'a', y: 0.1 }), null);
  assert.equal(R.cleanPin(null), null);
  const r = R.cleanPunch({ title: 'ร้าว', pin: { f: 'F1234', x: 0.5, y: 0.5 } }, p, sup, NOW, null, []);
  assert.deepEqual(r.pin, { f: 'F1234', x: 0.5, y: 0.5 });
  const e = R.cleanPunch({ act: 'edit', title: 'ร้าว' }, p, sup, NOW, r, null);
  assert.deepEqual(e.pin, r.pin, 'edit without pin keeps it');
});

test('cleanChange: permissions, kinds, apply once, numbers locked after apply', () => {
  assert.ok(R.canEditContract(p, own)); assert.ok(R.canEditContract(p, sup)); assert.ok(!R.canEditContract(p, con)); assert.ok(!R.canEditContract(p, view));
  assert.throws(() => R.cleanChange({ title: 'x', amount: 1 }, p, con, NOW, null, []), /เฉพาะเจ้าของโครงการ/);
  assert.throws(() => R.cleanChange({ title: 'x', kind: 'time' }, p, own, NOW, null, []), /ใส่จำนวนวัน/);
  const v = R.cleanChange({ title: 'เพิ่ม', kind: 'vo', amount: '-40000.004', status: 'approved' }, p, own, NOW, null, []);
  assert.equal(v.amount, -40000); assert.equal(v.no, 1);
  const t = R.cleanChange({ title: 'ขยาย', kind: 'time', days: 15.6, amount: 99 }, p, own, NOW, null, [v]);
  assert.equal(t.no, 2); assert.equal(t.days, 16); assert.equal(t.amount, 0); assert.equal(t.status, 'pending');
  assert.throws(() => R.cleanChange({ act: 'applied', applied: { end: ['2026-01-01', '2026-01-16'] } }, p, own, NOW, t, null), /เฉพาะรายการที่อนุมัติแล้ว/);
  const a = R.cleanChange({ act: 'applied', applied: { value: [1e6, 960000] } }, p, own, NOW, v, null);
  assert.deepEqual(a.applied.value, [1e6, 960000]); assert.equal(a.applied.end, null);
  assert.throws(() => R.cleanChange({ act: 'applied', applied: { value: [1, 2] } }, p, own, NOW, a, null), /ไปแล้ว/);
  assert.throws(() => R.cleanChange({ act: 'edit', title: 'เพิ่ม', kind: 'vo', amount: 1, status: 'approved' }, p, own, NOW, a, null), /ปรับสัญญาตามรายการนี้ไปแล้ว/);
  const s = R.chgSummary([a, t, { kind: 'fine', days: 5, status: 'approved' }, { kind: 'vo', amount: 10, status: 'rejected' }]);
  assert.equal(s.approvedAmt, -40000); assert.equal(s.pending, 1); assert.equal(s.fineDays, 5); assert.equal(s.rejected, 1); assert.equal(s.appliedAmt, -40000); assert.equal(s.toApply, 0);
});

test('punchStats: fix/close days and first-pass rate', () => {
  const mk = (h, status) => ({ createdAt: '2026-12-01T00:00:00Z', status, history: h.map(([act, d]) => ({ act, at: `2026-12-${d}T00:00:00Z` })) });
  const s = R.punchStats([
    mk([['create', '01'], ['fix', '03'], ['close', '05']], 'closed'),
    mk([['create', '01'], ['fix', '05'], ['reopen', '06'], ['fix', '08'], ['close', '09']], 'closed'),
    mk([['create', '01']], 'open'),
  ]);
  assert.equal(s.fixDays, 3); assert.equal(s.closeDays, 6); assert.equal(s.firstPass, 50); assert.equal(s.closed, 2);
  assert.deepEqual(R.punchStats([]), { fixDays: null, closeDays: null, firstPass: null, closed: 0 });
});

test('qcMail: finish → contractor (action, failed items listed) · ack → inspector (info)', () => {
  const r = { id: 'C1', no: 4, title: 'ตรวจเหล็กเสริม', location: 'F3', date: '2026-12-24', result: 'fail', createdByEmail: 'sup@egat.co.th', items: [{ t: 'ระยะเหล็ก', r: 'fail', note: 'ห่างเกิน' }, { t: 'ระยะหุ้ม', r: 'ok' }] };
  const f = R.qcMail('finish', p, r, sup, 'https://x.github.io/app/');
  assert.deepEqual(f[0].to, ['con@v.co.th']); assert.equal(f[0].kind, 'action');
  assert.match(f[0].subject, /^\[A-1\] ผลการตรวจงาน: ไม่ผ่าน — QC-004 ตรวจเหล็กเสริม$/);
  assert.match(f[0].html, /ระยะเหล็ก — ห่างเกิน/); assert.match(f[0].html, /#\/p\/P1\/qc\/C1/);
  const k = R.qcMail('ack', p, { ...r, ack: { note: 'จะแก้ภายในศุกร์' } }, con, '');
  assert.deepEqual(k[0].to, ['sup@egat.co.th']); assert.equal(k[0].kind, 'info'); assert.match(k[0].html, /จะแก้ภายในศุกร์/);
  assert.deepEqual(R.qcMail('edit', p, r, sup, ''), []);
  assert.deepEqual(R.qcMail('finish', { ...p, members: [] }, r, sup, ''), []);
});

test('qcDigestPlan: remind contractors of results not acknowledged for 2+ days', () => {
  const list = [
    { projectId: 'P1', no: 1, title: 'ก', status: 'done', result: 'fail', doneAt: '2026-12-20T03:00:00Z', ack: null },
    { projectId: 'P1', no: 2, title: 'ข', status: 'done', result: 'pass', doneAt: '2026-12-23T03:00:00Z', ack: null },
    { projectId: 'P1', no: 3, title: 'ค', status: 'done', result: 'pass', doneAt: '2026-12-01T03:00:00Z', ack: { by: 'x' } },
    { projectId: 'P1', no: 4, title: 'ง', status: 'draft' },
  ];
  const m = R.qcDigestPlan([p], list, '2026-12-24', '');
  assert.equal(m.length, 1); assert.deepEqual(m[0].to, ['con@v.co.th']);
  assert.match(m[0].subject, /แบบตรวจงานรอรับทราบ 1 รายการ/); assert.match(m[0].html, /QC-001 ก/);
  assert.deepEqual(R.qcDigestPlan([{ ...p, status: 'closed' }], list, '2026-12-24', ''), []);
});
