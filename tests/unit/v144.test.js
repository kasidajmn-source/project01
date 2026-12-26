// 1.0.44 สถานะไม่อยู่ · อีเมลเตือนนัดตรวจงานพรุ่งนี้
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const today = '2026-12-25';

test('cleanAway validates dates, range and backup', () => {
  assert.equal(R.cleanAway(null, today), null);
  assert.equal(R.cleanAway('', today), null);
  const a = R.cleanAway({ from: '2026-12-26', until: '2026-12-30', note: ' ลาพักผ่อน ', backup: 'OWN@egat.co.th' }, today, 'sup@egat.co.th');
  assert.deepEqual(a, { from: '2026-12-26', until: '2026-12-30', note: 'ลาพักผ่อน', backup: 'own@egat.co.th' });
  assert.throws(() => R.cleanAway({ until: '' }, today), /วันสุดท้าย/);
  assert.throws(() => R.cleanAway({ until: '2026-12-24' }, today), /ผ่านมาแล้ว/);
  assert.throws(() => R.cleanAway({ from: '2026-12-29', until: '2026-12-27' }, today), /ไม่หลัง/);
  assert.throws(() => R.cleanAway({ until: R.addDaysIso(today, R.AWAY_MAX_DAYS + 1) }, today), /ไม่เกิน/);
  assert.ok(R.cleanAway({ until: R.addDaysIso(today, R.AWAY_MAX_DAYS) }, today));
  assert.throws(() => R.cleanAway({ until: '2026-12-27', backup: 'sup@egat.co.th' }, today, 'SUP@egat.co.th'), /คนอื่น/);
  assert.throws(() => R.cleanAway({ until: '2026-12-27', backup: 'ไม่ใช่อีเมล' }, today), /อีเมล/);
  assert.equal(R.cleanAway({ until: '2026-12-27', note: 'ก'.repeat(500) }, today).note.length, 200);
});

test('awayNow: only while the period covers today', () => {
  const a = { from: '2026-12-26', until: '2026-12-28', note: '', backup: '' };
  assert.equal(R.awayNow(a, '2026-12-25'), null, 'not started yet');
  assert.equal(R.awayNow(a, '2026-12-26'), a);
  assert.equal(R.awayNow(a, '2026-12-28'), a, 'last day still away');
  assert.equal(R.awayNow(a, '2026-12-29'), null, 'expires by itself');
  assert.ok(R.awayNow({ until: '2026-12-28' }, '2026-12-20'), 'no start date = away from now on');
  assert.equal(R.awayNow(null, today), null);
  assert.equal(R.awayNow({ until: 'x' }, today), null);
});

test('cleanProfile keeps away undefined unless sent', () => {
  const x = R.cleanProfile({ email: 'sup@egat.co.th', title: 'วศ.7' });
  assert.equal('away' in x, false);
  const y = R.cleanProfile({ email: 'sup@egat.co.th', away: null });
  assert.equal(y.away, null);
});

test('reminderPlan: QC appointments tomorrow → supervisors + requester, sorted by time', () => {
  const p = { id: 'P1', name: 'อาคาร', code: 'A-1', status: 'active', ownerEmail: 'own@egat.co.th', ownerRole: 'committee', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }] };
  const req = (no, date, time, status = 'request') => ({ id: 'Q' + no, no, projectId: 'P1', title: 'ตรวจ ' + no, date, time, status, requestedBy: { byEmail: 'con@v.co.th' } });
  const c = { projects: [p], settings: {}, nowIso: '2026-12-25T01:00:00.000Z', today, appUrl: 'https://x.test/', subs: [], reqs: [], meetings: [],
    inspections: [req(1, '2026-12-26', '10:00'), req(2, '2026-12-26', '08:30'), req(3, '2026-12-27', '09:00'), req(4, '2026-12-26', '09:00', 'draft'), req(5, '2026-12-26', '')] };
  const qc = R.reminderPlan(c).filter((m) => m.event === 'qc-remind');
  const to = qc.map((m) => m.to.join()).sort();
  assert.deepEqual(to, ['con@v.co.th', 'sup@egat.co.th']);
  const m = qc[0];
  assert.match(m.subject, /พรุ่งนี้มีนัดตรวจงาน 3 รายการ/);
  const html = m.html;
  assert.ok(html.indexOf('08:30') < html.indexOf('10:00') && html.indexOf('10:00') < html.indexOf('ไม่ระบุเวลา'), 'sorted by time, no time last');
  assert.ok(!/QC-003|QC-004/.test(html), 'other days and accepted ones excluded');
  assert.match(html, /\/p\/P1\/qc/);
  // โครงการที่ปิดแล้วไม่เตือน
  assert.equal(R.reminderPlan({ ...c, projects: [{ ...p, status: 'done' }] }).filter((x) => x.event === 'qc-remind').length, 0);
  // ไม่มี inspections (Code.gs เก่า) → ไม่พัง
  assert.equal(R.reminderPlan({ ...c, inspections: undefined }).filter((x) => x.event === 'qc-remind').length, 0);
});
