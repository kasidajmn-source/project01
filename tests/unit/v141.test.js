// 1.0.41 คำขอตรวจงานถึงผู้ควบคุมงาน (ไม่ใช่ผู้ตรวจทุกคน) · ภาพรวมนับโครงการที่ยังไม่บันทึกความคืบหน้า
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';
import { portfolio } from '../../assets/js/calc.js';

const R = globalThis.PTRules;
const base = { id: 'P1', name: 'อาคาร', code: 'A-1', ownerEmail: 'own@egat.co.th' };
const ms = [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'com@egat.co.th', role: 'committee' }, { email: 'con@v.co.th', role: 'contractor' }];
const rq = { id: 'Q1', no: 1, title: 'ขอเทคอนกรีต', status: 'request', date: '2026-12-28', requestedBy: { byEmail: 'con@v.co.th' } };

test('request goes to the supervisors (owner acting as supervisor included), not the committee', () => {
  const p = { ...base, members: ms };
  assert.deepEqual(R.qcRequestTo(p).sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  assert.equal(R.qcNeedsMe(rq, p, { email: 'sup@egat.co.th' }), 'inspect');
  assert.equal(R.qcNeedsMe(rq, p, { email: 'com@egat.co.th' }), '');
  assert.equal(R.canPunchInspect(p, { email: 'com@egat.co.th' }), true); // ยังรับคำขอได้ที่แท็บตรวจงาน
  const mail = R.qcMail('request', p, rq, { email: 'con@v.co.th', name: 'ช่าง' }, '');
  assert.deepEqual(mail[0].to.sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  // เจ้าของโครงการทำหน้าที่คณะกรรมการ → ไม่ได้รับคำขอ
  const p2 = { ...base, ownerRole: 'committee', members: ms };
  assert.deepEqual(R.qcRequestTo(p2), ['sup@egat.co.th']);
});

test('no supervisor in the project → every inspector gets the request', () => {
  const p = { ...base, ownerRole: 'committee', members: ms.filter((m) => m.role !== 'supervisor') };
  assert.deepEqual(R.qcRequestTo(p).sort(), ['com@egat.co.th', 'own@egat.co.th']);
  assert.equal(R.qcNeedsMe(rq, p, { email: 'com@egat.co.th' }), 'inspect');
});

test('portfolio counts projects with no progress recorded yet', () => {
  const pf = portfolio([{ p: { status: 'active' }, a: { status: 'nodata', value: 1, actual: 0, plan: 0.5, earned: 0 } }, { p: { status: 'active' }, a: { status: 'ontrack', value: 1, actual: 0.5, plan: 0.5, earned: 0 } }]);
  assert.equal(pf.nodata, 1); assert.equal(pf.behind, 0);
});
