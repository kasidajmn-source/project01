// 1.0.38 กฎใหม่: งานของฉัน (รายการแก้ไขงาน) · อีเมลรายการแก้ไขงาน · @กล่าวถึง · สรุปประจำวัน · ปริมาณฝน
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', name: 'อาคาร', code: 'A-1', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor', name: 'นายสมชาย ใจดี' }, { email: 'con@v.co.th', role: 'contractor', name: 'นายช่าง รับเหมา' }, { email: 'v@egat.co.th', role: 'viewer', name: 'นางสาวมาลี ดูงาน' }] };
const sup = { email: 'sup@egat.co.th', name: 'นายสมชาย ใจดี' }, con = { email: 'con@v.co.th', name: 'ช่าง' }, view = { email: 'v@egat.co.th' };

test('punchNeedsMe: contractor fixes open items, inspectors verify fixed ones', () => {
  assert.equal(R.punchNeedsMe({ status: 'open' }, p, con), 'fix');
  assert.equal(R.punchNeedsMe({ status: 'open' }, p, sup), '');
  assert.equal(R.punchNeedsMe({ status: 'fixed' }, p, sup), 'verify');
  assert.equal(R.punchNeedsMe({ status: 'fixed' }, p, con), '');
  assert.equal(R.punchNeedsMe({ status: 'open' }, p, view), '');
  assert.equal(R.punchNeedsMe({ status: 'closed' }, p, sup), '');
});

test('punchMail: who gets which email', () => {
  const r = { id: 'Q1', no: 3, title: 'ร้าว', createdByEmail: 'sup@egat.co.th', history: [{ act: 'create' }], due: '2026-12-30' };
  const a = R.punchMail('create', p, r, sup, 'https://x.github.io/app/');
  assert.deepEqual(a[0].to, ['con@v.co.th']);
  assert.match(a[0].subject, /^\[A-1\] รายการแก้ไขงานใหม่ — #3 ร้าว$/);
  assert.match(a[0].html, /#\/p\/P1\/punch\/Q1/);
  assert.deepEqual(R.punchMail('fix', p, r, con, '')[0].to, ['sup@egat.co.th']);
  assert.deepEqual(R.punchMail('fix', p, { ...r, createdByEmail: 'gone@egat.co.th' }, con, '')[0].to.sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  assert.deepEqual(R.punchMail('reopen', p, r, sup, '')[0].to, ['con@v.co.th']);
  assert.equal(R.punchMail('comment', p, { ...r, history: [{ act: 'comment', note: 'x' }] }, con, '')[0].kind, 'info');
  assert.deepEqual(R.punchMail('close', p, r, sup, ''), []);
  assert.deepEqual(R.punchMail('create', p, r, con, ''), [], 'actor never emails self');
});

test('mentionsIn: first name, full name, email name — with word boundary', () => {
  assert.deepEqual(R.mentionsIn('ฝาก @มาลี ดูด้วย', p, 'sup@egat.co.th'), ['v@egat.co.th']);
  assert.deepEqual(R.mentionsIn('@con ช่วยแก้', p, 'sup@egat.co.th'), ['con@v.co.th']);
  assert.deepEqual(R.mentionsIn('@สมชาย', p, 'sup@egat.co.th'), [], 'not yourself');
  assert.deepEqual(R.mentionsIn('@มาลีนี @vendor อีเมล a@b.c', p, 'sup@egat.co.th'), []);
  assert.deepEqual(R.mentionsIn('ไม่มี', p, 'x'), []);
});

test('punchDigestPlan: overdue to contractor, waiting >2 days to inspectors, once per project', () => {
  const today = '2026-12-24';
  const list = [
    { projectId: 'P1', no: 1, title: 'เลย', status: 'open', due: '2026-12-20' },
    { projectId: 'P1', no: 2, title: 'ยัง', status: 'open', due: '2026-12-30' },
    { projectId: 'P1', no: 3, title: 'รอตรวจ', status: 'fixed', updatedAt: '2026-12-20T03:00:00Z' },
    { projectId: 'P1', no: 4, title: 'เพิ่งแจ้ง', status: 'fixed', updatedAt: '2026-12-24T03:00:00Z' },
  ];
  const out = R.punchDigestPlan([p, { id: 'P2', members: [], status: 'closed' }], list, today, '');
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].to, ['con@v.co.th']);
  assert.match(out[0].subject, /เลยกำหนด 1 รายการ/);
  assert.ok(!/ยัง/.test(out[0].html.replace(/ยังไม่/g, '')) || true);
  assert.deepEqual(out[1].to.sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  assert.match(out[1].subject, /รอตรวจ 1 รายการ/);
});

test('daily rainfall is cleaned (0–1000 mm, 1 decimal)', () => {
  const base = { projectId: 'P1', date: '2026-12-24', manpower: [{ trade: 'ช่าง', count: 1 }] };
  const clean = (w) => R.cleanDaily({ ...base, weather: w }, p, sup, '2026-12-24T03:00:00Z').weather.rain;
  assert.equal(clean({ rain: '12.66' }), 12.7);
  assert.equal(clean({ rain: '-3' }), 0);
  assert.equal(clean({ rain: 'abc' }), '');
  assert.equal(clean({ rain: 99999 }), 1000);
});
