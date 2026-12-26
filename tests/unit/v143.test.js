// 1.0.43 ส่งเตือนผู้พิจารณา (nudge)
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', name: 'อาคาร', code: 'A-1', ownerEmail: 'own@egat.co.th', ownerRole: 'committee', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }, { email: 'view@egat.co.th', role: 'viewer' }] };
const con = { email: 'con@v.co.th', name: 'ผู้รับจ้าง' };
const t0 = '2026-12-20T02:00:00.000Z';
const at = (h) => new Date(Date.parse(t0) + h * 3600e3).toISOString();
const sub0 = () => { const r = R.createSubmission(p, { title: 'ขออนุมัติเหล็ก', category: 'อื่นๆ' }, con, t0); return { id: 'S1', no: 1, ...(r.sub || r) }; };

test('nudge needs a day of waiting and then once per 24 h', () => {
  let s = sub0();
  if (s.sub) s = s.sub;
  assert.equal(s.status, 'pending');
  assert.equal(R.nudgeInfo(s, p, con, at(5)).can, false);
  assert.match(R.nudgeInfo(s, p, con, at(5)).why, /ครบ 1 วัน/);
  assert.equal(R.nudgeInfo(s, p, con, at(25)).can, true);
  const out = R.act(s, p, con, 'nudge', { comment: '' }, at(25));
  assert.equal(out.event, 'nudged');
  s = out.sub;
  assert.equal(R.nudgeInfo(s, p, con, at(30)).can, false);
  assert.match(R.nudgeInfo(s, p, con, at(30)).why, /24 ชั่วโมง/);
  assert.equal(R.nudgeInfo(s, p, con, at(50)).can, true);
  assert.throws(() => R.act(s, p, con, 'nudge', {}, at(30)), /24 ชั่วโมง/);
});

test('who may nudge and who receives it', () => {
  let s = sub0(); if (s.sub) s = s.sub;
  assert.equal(R.nudgeInfo(s, p, { email: 'view@egat.co.th' }, at(30)).can, false);
  assert.equal(R.nudgeInfo(s, p, { email: 'own@egat.co.th' }, at(30)).can, true); // เจ้าของโครงการ (ไม่ใช่ผู้พิจารณาขั้นนี้)
  const approvers = R.currentApprovers(s, p);
  assert.ok(approvers.length);
  assert.equal(R.nudgeInfo(s, p, { email: approvers[0] }, at(30)).can, false);
  const out = R.act(s, p, con, 'nudge', {}, at(30));
  const mails = R.mailPlan(p, out.event, out.sub, con, 'https://x.example/', {});
  assert.equal(mails.length, 1); assert.deepEqual(mails[0].to.sort(), approvers.slice().sort());
  assert.match(mails[0].subject, /เตือน/);
  assert.equal(out.sub.history[out.sub.history.length - 1].action, 'nudge');
});
