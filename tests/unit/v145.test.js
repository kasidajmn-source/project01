// 1.0.45 สรุปรายงานประจำวันเป็นข้อความ (ส่งกลุ่ม LINE/Teams)
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', code: 'CN-69-014', name: 'อาคารสำนักงาน' };

test('dailyText: contractor report with weather, manpower, rows, request', () => {
  const d = {
    date: '2026-12-25', kind: 'contractor', weather: { am: 'clear', pm: 'rain', night: '', rain: 12.5 }, location: 'ชั้น 2\nโซน A',
    manpower: [{ trade: 'ช่างไม้', count: '6' }, { trade: 'กรรมกร', count: 12 }], equipment: [{ name: 'รถขุด', count: '1' }],
    rows: [{ w: 'เทคอนกรีตพื้น', q: '45', u: 'ลบ.ม.', boq: '' }, { w: '', q: '120', u: 'ตร.ม.', boq: 'B1' }, { w: '', q: '', u: '', boq: 'BX' }],
    stoppage: { stopped: true, hours: 2, reason: 'ฝนตกหนัก' }, problems: 'วัสดุมาช้า', request: [{ work: 'ติดตั้งแบบหล่อคาน', qty: '30', unit: 'ม.', men: 8 }],
  };
  const t = R.dailyText(d, p, { dateText: '25 ธันวาคม 2569', boqName: (id) => (id === 'B1' ? 'ฉาบปูนผนัง' : ''), url: 'https://x.test/#/p/P1/daily/c/2026-12-25', ackText: 'อนุญาตแล้ว' });
  const L = t.split('\n');
  assert.equal(L[0], 'Daily Report 25 ธันวาคม 2569');
  assert.equal(L[1], 'CN-69-014 อาคารสำนักงาน');
  assert.equal(L[2], 'อากาศ: เช้า แจ่มใส · บ่าย ฝนตก · ฝน 12.5 มม.');
  assert.equal(L[3], 'จุดที่ทำงาน: ชั้น 2 · โซน A');
  assert.equal(L[4], 'คนงาน 18 คน (ช่างไม้ 6 · กรรมกร 12)');
  assert.equal(L[5], 'เครื่องจักร: รถขุด 1');
  assert.deepEqual(L.slice(6, 9), ['งานที่ทำ:', '• เทคอนกรีตพื้น — 45 ลบ.ม.', '• ฉาบปูนผนัง — 120 ตร.ม.']);
  assert.ok(t.includes('หยุดงาน 2 ชม. — ฝนตกหนัก'));
  assert.ok(t.includes('ปัญหา/อุปสรรค: วัสดุมาช้า'));
  assert.ok(t.includes('ขอทำวันถัดไป (อนุญาตแล้ว):\n• ติดตั้งแบบหล่อคาน — 30 ม. · 8 คน'));
  assert.ok(t.endsWith('ดูรายงานและรูป: https://x.test/#/p/P1/daily/c/2026-12-25'));
});

test('dailyText: staff report with free-text work, nothing empty printed', () => {
  const t = R.dailyText({ date: '2026-12-24', kind: '', weather: {}, manpower: [], equipment: [], rows: [], work: 'ตรวจเหล็กเสริม\n\nเทคอนกรีต', stoppage: {} }, p, {});
  assert.equal(t, 'รายงานประจำวัน 2026-12-24\nCN-69-014 อาคารสำนักงาน\nงานที่ทำ:\n• ตรวจเหล็กเสริม\n• เทคอนกรีต');
  assert.equal(R.dailyText({}, {}, {}), 'รายงานประจำวัน');
});

test('dailyText: long work list is capped', () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ w: `งาน ${i + 1}`, q: '', u: '', boq: '' }));
  const t = R.dailyText({ date: '2026-12-25', rows }, p, {});
  assert.ok(t.includes('• งาน 20') && !t.includes('• งาน 21') && t.includes('… อีก 5 รายการ'));
});

test('safeDays: counts from last LTI, else contract start, else first report', () => {
  const p = { id: 'P1', startDate: '2026-10-01' };
  const D = (date, incident = '', pid = 'P1') => ({ projectId: pid, date, incident });
  assert.deepEqual(R.safeDays(p, [D('2026-11-01'), D('2026-11-05', 'near')], '2026-12-25'), { days: 85, since: '2026-10-01', lastLti: '', counts: { near: 1, first: 0, lti: 0, prop: 0 } });
  const s = R.safeDays(p, [D('2026-11-01', 'lti'), D('2026-12-20', 'lti'), D('2026-12-21', 'first'), D('2026-12-24', 'lti', 'P2')], '2026-12-25');
  assert.equal(s.days, 5); assert.equal(s.lastLti, '2026-12-20'); assert.equal(s.counts.lti, 2); assert.equal(s.counts.first, 1);
  assert.equal(R.safeDays({ id: 'P1' }, [D('2026-12-10')], '2026-12-25').days, 15, 'no start date → first report');
  assert.equal(R.safeDays({ id: 'P1', startDate: '2027-01-10' }, [D('2026-12-10')], '2026-12-25').since, '2026-12-10', 'future start ignored');
  assert.equal(R.safeDays({ id: 'P1' }, [], '2026-12-25'), null);
  assert.equal(R.safeDays(p, [D('2026-12-30', 'lti')], '2026-12-25').lastLti, '', 'future-dated report ignored');
});

test('cleanDaily keeps a valid incident only', () => {
  const p = { id: 'P1', ownerEmail: 'own@egat.co.th', members: [] };
  const me = { email: 'own@egat.co.th', name: 'เจ้าของ' };
  const now = '2026-12-25T03:00:00.000Z';
  assert.equal(R.cleanDaily({ date: '2026-12-25', work: 'x', incident: 'lti' }, p, me, now).incident, 'lti');
  assert.equal(R.cleanDaily({ date: '2026-12-25', work: 'x', incident: 'boom' }, p, me, now).incident, '');
});

test('incidentMail: injuries/damage alert owner + supervisors once; near miss does not', () => {
  const p = { id: 'P1', code: 'A-1', name: 'อาคาร', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }] };
  const con = { email: 'con@v.co.th', name: 'ผู้รับจ้าง' };
  const d = { projectId: 'P1', date: '2026-12-25', kind: 'contractor', incident: 'first', safety: 'คนงานถูกเหล็กบาดมือ ปฐมพยาบาลแล้ว', location: 'ชั้น 2' };
  const m = R.incidentMail(p, d, null, con, 'https://x.test/');
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].to.sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  assert.match(m[0].subject, /^\[A-1\] แจ้งเหตุด้านความปลอดภัย: บาดเจ็บเล็กน้อย/);
  assert.match(m[0].html, /เหล็กบาดมือ/);
  assert.match(m[0].html, /\/p\/P1\/daily\/c\/2026-12-25/);
  assert.equal(R.incidentMail(p, d, { incident: 'first' }, con, '').length, 0, 'same incident re-saved → no repeat');
  assert.equal(R.incidentMail(p, { ...d, incident: 'near' }, null, con, '').length, 0, 'near miss: counted, no alert');
  assert.equal(R.incidentMail(p, { ...d, incident: 'lti' }, { incident: 'first' }, con, '').length, 1, 'escalated → alert');
});

test('weekly report email: safety row with incidents of the week (incl. contractor reports) and accident-free days', () => {
  const p = { id: 'P1', code: 'A-1', name: 'อาคาร', startDate: '2026-10-01', ownerEmail: 'own@egat.co.th', members: [] };
  const dailyAll = [{ projectId: 'P1', date: '2026-12-22', kind: 'contractor', incident: 'first' }, { projectId: 'P1', date: '2026-11-02', kind: '', incident: 'lti' }, { projectId: 'P1', date: '2026-12-23', kind: '', incident: '' }];
  const m = R.weeklyReportEmail({ p, from: '2026-12-21', to: '2026-12-27', daily: dailyAll.filter((d) => d.kind === ''), dailyAll, settings: {}, progress: {}, subs: [], reqs: [], nowIso: '2026-12-27T03:00:00Z', appUrl: 'https://x.test/' });
  assert.match(m.html, /ความปลอดภัย/);
  assert.match(m.html, /บาดเจ็บเล็กน้อย/);
  assert.match(m.html, /ปลอดอุบัติเหตุ 55 วัน/);
  const quiet = R.weeklyReportEmail({ p, from: '2026-12-14', to: '2026-12-20', daily: [], dailyAll: [{ projectId: 'P1', date: '2026-12-15', incident: '' }], settings: {}, progress: {}, subs: [], reqs: [], nowIso: '2026-12-20T03:00:00Z', appUrl: '' });
  assert.match(quiet.html, /ไม่มีเหตุ · ปลอดอุบัติเหตุ 80 วัน/);
});

test('daily report email shows the incident', () => {
  const p = { id: 'P1', code: 'A-1', name: 'อาคาร', ownerEmail: 'own@egat.co.th', members: [] };
  const m = R.dailyReportEmail({ p, daily: { projectId: 'P1', date: '2026-12-25', kind: '', work: 'x', incident: 'lti', manpower: [], equipment: [], rows: [], weather: {}, stoppage: {} }, subs: [], reqs: [], settings: {}, today: '2026-12-25', nowIso: '2026-12-25T03:00:00Z', appUrl: '' });
  assert.match(m.html, /เหตุด้านความปลอดภัย/);
  assert.match(m.html, /บาดเจ็บถึงหยุดงาน/);
});
