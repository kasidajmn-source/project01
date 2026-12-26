// 1.0.40 กฎใหม่: คำขอตรวจงาน · งานของฉัน · แม่แบบของโครงการ · วันที่ไทย/วางหลายรายการ · คุณภาพรายผู้รับจ้าง · ลายมือชื่อ
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', name: 'อาคาร', code: 'A-1', contractor: 'บจก. ก', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }, { email: 'v@egat.co.th', role: 'viewer' }] };
const own = { email: 'own@egat.co.th', name: 'เจ้าของ' }, sup = { email: 'sup@egat.co.th', name: 'ผู้ควบคุม' }, con = { email: 'con@v.co.th', name: 'ช่าง' }, view = { email: 'v@egat.co.th', name: 'ผู้ดู' };
const NOW = '2026-12-24T03:00:00.000Z';

test('inspection request: contractor requests → inspector reschedules → starts → finish keeps requester', () => {
  const rq = R.cleanInspection({ title: 'ขอเทคอนกรีต', date: '2026-12-28', time: '08:30', reqNote: '24 ลบ.ม.', template: 'pour' }, p, con, NOW, null, []);
  assert.equal(rq.status, 'request'); assert.equal(rq.time, '08:30'); assert.equal(rq.requestedBy.byEmail, 'con@v.co.th');
  assert.throws(() => R.cleanInspection({ title: 'x', date: '2026-12-28' }, p, view, NOW, null, []), /forbidden|ผู้ควบคุมงาน/);
  assert.throws(() => R.cleanInspection({ title: 'x' }, p, con, NOW, null, []), /เลือกวันที่ขอให้ตรวจ/);
  assert.equal(R.cleanInspection({ title: 'x', date: '2026-12-28', time: '25:00' }, p, con, NOW, null, []).time, '');
  assert.equal(R.qcNeedsMe(rq, p, sup), 'inspect'); assert.equal(R.qcNeedsMe(rq, p, con), '');
  const ed = R.cleanInspection({ act: 'edit', title: 'ขอเทคอนกรีต F1', date: '2026-12-29' }, p, con, NOW, rq, null);
  assert.equal(ed.status, 'request'); assert.equal(ed.title, 'ขอเทคอนกรีต F1');
  assert.throws(() => R.cleanInspection({ act: 'start', items: [{ t: 'a' }] }, p, con, NOW, rq, null), /ผู้ควบคุมงาน/);
  const mv = R.cleanInspection({ act: 'reschedule', date: '2026-12-30', time: '10:00' }, p, sup, NOW, rq, null);
  assert.equal(mv.date, '2026-12-30'); assert.equal(mv.status, 'request');
  assert.throws(() => R.cleanInspection({ act: 'start', items: [] }, p, sup, NOW, { ...rq, items: [] }, null), /อย่างน้อย 1 ข้อ/);
  const st = R.cleanInspection({ act: 'start', items: [{ t: 'ระยะเหล็ก' }], location: 'F1', contractorRep: 'ช่าง' }, p, sup, NOW, mv, null);
  assert.equal(st.status, 'draft'); assert.equal(st.createdByEmail, 'sup@egat.co.th'); assert.equal(st.requestedBy.byEmail, 'con@v.co.th'); assert.equal(st.location, 'F1');
  assert.equal(R.qcNeedsMe(st, p, sup), 'finish');
  assert.throws(() => R.cleanInspection({ act: 'decline' }, p, sup, NOW, rq, null), /เหตุผล/);
  assert.equal(R.cleanInspection({ act: 'decline', msg: 'ยังไม่พร้อม' }, p, sup, NOW, rq, null).status, 'declined');
  assert.throws(() => R.cleanInspection({ act: 'start', items: [{ t: 'a' }] }, p, sup, NOW, st, null), /ไม่ใช่คำขอตรวจงาน/);
  const sm = R.qcSummary([rq, st, { status: 'declined' }]);
  assert.equal(sm.request, 1); assert.equal(sm.total, 1); assert.equal(sm.draft, 1);
});

test('request emails: inspectors on request, requester on start/decline/reschedule', () => {
  const rq = { id: 'C1', no: 2, title: 'ขอเทคอนกรีต', date: '2026-12-28', time: '08:30', reqNote: '24 ลบ.ม.', requestedBy: { byEmail: 'con@v.co.th' }, declineNote: 'ยังไม่พร้อม' };
  const m = R.qcMail('request', p, rq, con, '');
  assert.deepEqual(m[0].to.sort(), ['own@egat.co.th', 'sup@egat.co.th']); assert.equal(m[0].kind, 'action'); assert.match(m[0].subject, /ขอให้ตรวจงาน — QC-002 ขอเทคอนกรีต .*08:30/);
  assert.deepEqual(R.qcMail('decline', p, rq, sup, '')[0].to, ['con@v.co.th']); assert.match(R.qcMail('decline', p, rq, sup, '')[0].html, /ยังไม่พร้อม/);
  assert.match(R.qcMail('reschedule', p, rq, sup, '')[0].subject, /เลื่อนนัดตรวจงาน/);
  assert.equal(R.qcMail('start', p, rq, sup, '')[0].kind, 'info');
});

test('my work: QC ack for contractor, change to apply for editors', () => {
  const done = { status: 'done', ack: null, createdByEmail: 'sup@egat.co.th' };
  assert.equal(R.qcNeedsMe(done, p, con), 'ack'); assert.equal(R.qcNeedsMe({ ...done, ack: { by: 'x' } }, p, con), ''); assert.equal(R.qcNeedsMe(done, p, view), '');
  const ch = { status: 'approved', kind: 'vo', applied: null };
  assert.equal(R.chgNeedsMe(ch, p, own), 'apply'); assert.equal(R.chgNeedsMe(ch, p, con), ''); assert.equal(R.chgNeedsMe({ ...ch, kind: 'fine' }, p, own), ''); assert.equal(R.chgNeedsMe({ ...ch, applied: { at: 'x' } }, p, own), '');
});

test('cleanQcTpl: names/items required, limits, unique keys', () => {
  const t = R.cleanQcTpl([{ name: 'ก', items: ['a', '', { t: 'b' }] }, { name: '', items: ['x'] }, { name: 'ข', items: [] }, { key: 'tabc', name: 'ค', items: ['y'] }, { key: 'tabc', name: 'ง', items: ['z'] }, 'bad']);
  assert.equal(t.length, 3); assert.deepEqual(t[0].items, ['a', 'b']); assert.equal(t[1].key, 'tabc'); assert.notEqual(t[2].key, 'tabc');
  assert.equal(R.cleanQcTpl(Array.from({ length: 40 }, (_, i) => ({ name: `n${i}`, items: ['a'] }))).length, 30);
  assert.deepEqual(R.cleanQcTpl(null), []);
});

test('parseThaiDate + parsePunchPaste', () => {
  for (const [a, b] of [['2026-12-31', '2026-12-31'], ['31/12/2569', '2026-12-31'], ['31/12/69', '2026-12-31'], ['5 ม.ค. 70', '2027-01-05'], ['5 มค 70', '2027-01-05'], ['1-2-2027', '2027-02-01'], ['31/02/2569', ''], ['พรุ่งนี้', ''], ['', '']]) assert.equal(R.parseThaiDate(a), b, a);
  const rows = R.parsePunchPaste('สิ่งที่ต้องแก้\tตำแหน่ง\tกำหนดเสร็จ\n1. ผิวโพรง\tเสา C3\t31/12/69\tช่าง\nรั่ว\t\tบางวัน\n\n\tแค่ตำแหน่ง');
  assert.equal(rows.length, 3); assert.deepEqual([rows[0].title, rows[0].location, rows[0].due, rows[0].assignee], ['ผิวโพรง', 'เสา C3', '2026-12-31', 'ช่าง']);
  assert.equal(rows[1].bad, 'อ่านวันที่ไม่ออก'); assert.equal(rows[2].bad, 'ไม่มีสิ่งที่ต้องแก้');
  assert.equal(R.parsePunchPaste('ก\nข').length, 2, 'plain lines, no header');
});

test('qualityRow + contractorScores', () => {
  const mk = (st, due, h) => ({ status: st, due, createdAt: '2026-12-01T00:00:00Z', history: h || [] });
  const r1 = R.qualityRow(p, [mk('open', '2026-01-01'), mk('closed', '', [{ act: 'fix', at: '2026-12-03T00:00:00Z' }, { act: 'close', at: '2026-12-04T00:00:00Z' }])], [{ status: 'done', result: 'fail' }, { status: 'done', result: 'pass', ack: { by: 'x' } }], [{ status: 'approved', kind: 'vo', amount: 500 }], '2026-12-24');
  assert.deepEqual([r1.open, r1.overdue, r1.closed, r1.fixDays, r1.firstPass, r1.qcDone, r1.qcPass, r1.unack, r1.chgAmt], [1, 1, 1, 2, 100, 2, 1, 1, 500]);
  const r2 = R.qualityRow({ id: 'P2', contractor: 'บจก. ข' }, [], [], [], '2026-12-24');
  const r3 = R.qualityRow({ id: 'P3', contractor: 'บจก. ก' }, [mk('open', '')], [], [], '2026-12-24');
  const sc = R.contractorScores([r2, r1, r3]);
  assert.equal(sc[0].name, 'บจก. ก'); assert.equal(sc[0].projects, 2); assert.equal(sc[0].open, 2); assert.equal(sc[0].qcRate, 50); assert.equal(sc[1].name, 'บจก. ข');
});

test('signatures: finish stores signs, ack stores sign, reopen clears', () => {
  const d = R.cleanInspection({ title: 'ตรวจ', items: [{ t: 'a', r: 'ok' }] }, p, sup, NOW, null, []);
  const f = R.cleanInspection({ act: 'finish', signs: { insp: 'F1234', rep: '../x', repName: 'ช่าง' } }, p, sup, NOW, d, null);
  assert.deepEqual(f.signs, { insp: 'F1234', rep: '', repName: 'ช่าง' });
  const k = R.cleanInspection({ act: 'ack', msg: 'ok', sign: 'F5678' }, p, con, NOW, f, null);
  assert.equal(k.ack.sign, 'F5678');
  assert.equal(R.cleanInspection({ act: 'reopen' }, p, sup, NOW, k, null).signs, null);
});
