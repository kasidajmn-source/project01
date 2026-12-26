// 1.0.46 แจ้งเหตุด่วน
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const p = { id: 'P1', code: 'A-1', name: 'อาคาร', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }] };
const con = { email: 'con@v.co.th', name: 'ผู้รับจ้าง' };

test('worseIncident keeps the most severe of the day', () => {
  assert.equal(R.worseIncident('', 'near'), 'near');
  assert.equal(R.worseIncident('first', 'near'), 'first');
  assert.equal(R.worseIncident('prop', 'first'), 'first');
  assert.equal(R.worseIncident('first', 'lti'), 'lti');
  assert.equal(R.worseIncident('lti', 'prop'), 'lti');
});

test('cleanDaily: an incident alone is enough content', () => {
  const me = { email: 'own@egat.co.th', name: 'เจ้าของ' };
  const d = R.cleanDaily({ date: '2026-12-25', incident: 'first', safety: '[10:00 น.] บาดเจ็บ' }, { ...p }, me, '2026-12-25T03:00:00.000Z');
  assert.equal(d.incident, 'first');
  assert.throws(() => R.cleanDaily({ date: '2026-12-25' }, { ...p }, me, '2026-12-25T03:00:00.000Z'));
});

test('incidentMail force: sends for the reported type every time; near miss never', () => {
  const d = { projectId: 'P1', date: '2026-12-25', kind: 'contractor', incident: 'first', safety: '[09:00 น.] บาดเจ็บเล็กน้อย — แรก\n[13:10 น.] ทรัพย์สินเสียหาย — รถชนรั้ว' };
  const old = { incident: 'first' };
  assert.equal(R.incidentMail(p, d, old, con, '').length, 0, 'normal save: same incident → no repeat');
  const m = R.incidentMail(p, d, old, con, '', 'prop');
  assert.equal(m.length, 1);
  assert.match(m[0].subject, /แจ้งเหตุด้านความปลอดภัย: ทรัพย์สินเสียหาย/);
  assert.match(m[0].html, /แจ้งเหตุด่วน/);
  assert.ok(m[0].html.indexOf('รถชนรั้ว') < m[0].html.indexOf('แรก'), 'latest report first, then the day log');
  assert.equal(R.incidentMail(p, d, old, con, '', 'near').length, 0, 'near miss: no alert even when forced');
  assert.equal(R.incidentMail(p, { ...d, incident: 'near' }, null, con, '', '').length, 0);
});

test('reminderPlan: contractor Daily Report missing yesterday (regular reporters only)', () => {
  const P = (id) => ({ id, code: id, name: 'โครงการ ' + id, status: 'active', startDate: '2026-10-01', endDate: '2027-06-30', ownerEmail: 'own@egat.co.th', members: [{ email: 'con@v.co.th', role: 'contractor' }, { email: 'sup@egat.co.th', role: 'supervisor' }] });
  const D = (pid, date) => ({ projectId: pid, date, kind: 'contractor' });
  const today = '2026-12-25'; // เมื่อวาน = 24 ธ.ค.
  const days = (pid, list) => list.map((d) => D(pid, d));
  const regular = days('A', ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']);
  const restDay = days('B', ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23']); // ไม่มีวันที่ 17 (วันเดียวกันสัปดาห์ก่อน)
  const sent = days('C', ['2026-12-17', '2026-12-19', '2026-12-21', '2026-12-23', '2026-12-24']);
  const rare = days('D', ['2026-12-17', '2026-12-20']);
  const c = { projects: [P('A'), P('B'), P('C'), P('D'), P('E')], daily: [...regular, ...restDay, ...sent, ...rare], settings: {}, nowIso: '2026-12-25T00:30:00Z', today, appUrl: 'https://x.test/', subs: [], reqs: [], meetings: [] };
  const ms = R.reminderPlan(c).filter((m) => m.event === 'cdaily-missing');
  assert.equal(ms.length, 1);
  assert.deepEqual(ms[0].to, ['con@v.co.th']);
  assert.match(ms[0].subject, /ยังไม่ได้ส่ง Daily Report วันที่ 24 ธ\.ค\. 69 — A/);
  assert.match(ms[0].html, /\/p\/A\/daily\/c\/2026-12-24\/edit/);
  assert.equal(R.reminderPlan({ ...c, daily: null }).filter((m) => m.event === 'cdaily-missing').length, 0, 'old Code.gs (no daily) → nothing');
});

test('incidentLog: one row per reported incident, plus form-only incidents', () => {
  const L = R.incidentLog([
    { date: '2026-12-20', kind: 'contractor', createdBy: 'ผู้รับจ้าง', incident: 'first', safety: `สวมหมวกทุกคน\n[09:10 น.] ${R.INCIDENT.near} — ของตกจากที่สูง\n[10:00 น.] ${R.INCIDENT.first} — มือบาด · ผู้บาดเจ็บ/ความเสียหาย: นาย ก` },
    { date: '2026-12-18', incident: 'prop', safety: 'รถชนรั้ว' },
    { date: '2026-11-30', incident: 'lti', safety: '' },
    { date: '2026-12-21', safety: '[08:00 น.] ไม่ใช่ชนิดเหตุ — ไม่นับ' },
  ], '2026-12-01', '2026-12-31');
  assert.deepEqual(L.list.map((e) => `${e.date} ${e.time} ${e.type}`), ['2026-12-18  prop', '2026-12-20 09:10 near', '2026-12-20 10:00 first']);
  assert.deepEqual(L.counts, { near: 1, first: 1, lti: 0, prop: 1 });
  assert.equal(L.list[2].kind, 'contractor');
  assert.match(L.list[2].text, /มือบาด/);
  assert.equal(L.list[0].text, 'รถชนรั้ว');
  assert.deepEqual(R.incidentLog(null).list, []);
});

test('incident recipients follow the admin setting (default owner + supervisor, never contractors)', () => {
  const pp = { ...p, members: [...p.members, { email: 'com@egat.co.th', role: 'committee' }] };
  assert.deepEqual(R.mailRules({}).incident, { to: ['owner', 'supervisor'], extra: [] });
  assert.deepEqual(R.incidentRecipients(pp, {}).sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  const st = { mailRules: JSON.stringify({ incident: { to: ['supervisor', 'committee', 'exec'], extra: 'safety@egat.co.th, con@v.co.th, bad' } }), executives: 'boss@egat.co.th' };
  // เจ้าของโครงการที่ทำหน้าที่ผู้ควบคุมงาน (ค่าเริ่มต้น) นับเป็นผู้ควบคุมงาน
  assert.deepEqual(R.incidentRecipients(pp, st).sort(), ['boss@egat.co.th', 'com@egat.co.th', 'own@egat.co.th', 'safety@egat.co.th', 'sup@egat.co.th']);
  assert.deepEqual(R.incidentRecipients({ ...pp, ownerRole: 'none' }, st).sort(), ['boss@egat.co.th', 'com@egat.co.th', 'safety@egat.co.th', 'sup@egat.co.th']);
  // ไม่มีใครในบทบาทที่เลือก → ผู้ควบคุมงาน
  assert.deepEqual(R.incidentRecipients(pp, { mailRules: JSON.stringify({ incident: { to: ['head'], extra: [] } }) }).sort(), ['own@egat.co.th', 'sup@egat.co.th']);
  const m = R.incidentMail(pp, { date: '2026-12-25', incident: 'first', safety: '[10:00 น.] x — y' }, null, { email: 'sup@egat.co.th', name: 'ผคง' }, 'https://x.example/', 'first', st);
  assert.deepEqual(m[0].to.sort(), ['boss@egat.co.th', 'com@egat.co.th', 'own@egat.co.th', 'safety@egat.co.th']);
  assert.throws(() => R.cleanMailRules({ incident: { to: ['owner'], extra: 'not-an-email' } }), /ไม่ใช่อีเมล/);
  assert.match(R.cleanMailRules({ incident: { to: ['owner'], extra: 'safety@egat.co.th' } }), /"incident":\{"to":\["owner"\],"extra":\["safety@egat.co.th"\]\}/);
});

test('monthly report: safety column per project when daily reports are given', () => {
  const pp = { ...p, status: 'active', startDate: '2026-06-01', endDate: '2027-06-30' };
  const daily = [
    { projectId: 'P1', date: '2026-11-05', incident: 'first', safety: `[09:00 น.] ${R.INCIDENT.first} — มือบาด\n[11:00 น.] ${R.INCIDENT.near} — ของตก` },
    { projectId: 'P1', date: '2026-11-20', incident: 'lti', safety: '' },
    { projectId: 'P1', date: '2026-10-30', incident: 'prop', safety: '' },
  ];
  const row = R.monthRow(pp, null, [], [], {}, '2026-11', '2026-12-01T00:00:00Z', daily);
  assert.deepEqual(row.inc, { near: 1, first: 1, lti: 1, prop: 0 });
  const m = R.monthlyReportEmail({ rows: [row], month: '2026-11', settings: {}, appUrl: 'https://x.example/' });
  assert.match(m.html, /ความปลอดภัย<\/th>/);
  assert.match(m.html, /LTI 1/);
  assert.match(m.html, /บาดเจ็บ 1/);
  // ไม่ส่งรายงานประจำวันมา (Code.gs รุ่นเก่า) → ไม่มีคอลัมน์
  const m2 = R.monthlyReportEmail({ rows: [R.monthRow(pp, null, [], [], {}, '2026-11', '2026-12-01T00:00:00Z')], month: '2026-11', settings: {}, appUrl: '' });
  assert.doesNotMatch(m2.html, /ความปลอดภัย<\/th>/);
  // มีรายงานแต่ไม่มีเหตุ → "ไม่มีเหตุ"
  const m3 = R.monthlyReportEmail({ rows: [R.monthRow(pp, null, [], [], {}, '2026-11', '', [{ projectId: 'P1', date: '2026-11-03', work: 'x' }])], month: '2026-11', settings: {}, appUrl: '' });
  assert.match(m3.html, /ไม่มีเหตุ/);
});

test('incidentLog: the same incident in both the staff report and the contractor report counts once', () => {
  const L = R.incidentLog([
    { date: '2026-12-20', kind: 'contractor', incident: 'first', safety: `[10:05 น.] ${R.INCIDENT.first} — คนงานมือบาด` },
    { date: '2026-12-20', kind: '', incident: 'first', safety: `[10:20 น.] ${R.INCIDENT.first} — ช่างเหล็กมือบาดจากเหล็กเส้น` },
    { date: '2026-12-20', kind: '', incident: 'near', safety: `[15:00 น.] ${R.INCIDENT.near} — ของตก` },
    { date: '2026-12-21', kind: 'contractor', incident: 'prop', safety: '' }, // เลือกในฟอร์ม ไม่มีเวลา
    { date: '2026-12-21', kind: '', incident: 'prop', safety: `[08:30 น.] ${R.INCIDENT.prop} — รถชนรั้ว` },
    { date: '2026-12-22', kind: 'contractor', incident: 'first', safety: `[09:00 น.] ${R.INCIDENT.first} — ก\n[13:00 น.] ${R.INCIDENT.first} — ข` },
    { date: '2026-12-22', kind: '', incident: 'first', safety: `[09:10 น.] ${R.INCIDENT.first} — ก (ผคง.)` },
  ]);
  assert.deepEqual(L.counts, { near: 1, first: 3, lti: 0, prop: 1 });
  const d20 = L.list.filter((e) => e.date === '2026-12-20' && e.type === 'first');
  assert.equal(d20.length, 1);
  assert.equal(d20[0].also, '');
  const d21 = L.list.find((e) => e.date === '2026-12-21');
  assert.equal(d21.time, '08:30');
  assert.equal(d21.text, 'รถชนรั้ว');
  assert.equal(L.list.filter((e) => e.date === '2026-12-22').length, 2); // 09:00+09:10 รวม · 13:00 แยก
});

test('project-level incident emails are added to the admin list and validated', () => {
  const pp = { ...p, mailRules: R.cleanProjectMailRules({ incident: { extra: 'site@egat.co.th' } }) };
  assert.deepEqual(pp.mailRules, { incident: { extra: ['site@egat.co.th'] } });
  assert.ok(R.incidentRecipients(pp, { mailRules: JSON.stringify({ incident: { to: ['supervisor'], extra: ['hq@egat.co.th'] } }) }).includes('site@egat.co.th'));
  assert.throws(() => R.cleanProjectMailRules({ incident: { extra: 'bad' } }), /ไม่ใช่อีเมล/);
  assert.equal(R.cleanProjectMailRules({ incident: { extra: '' } }), '');
  assert.equal(R.isCustomMail(pp, 'daily'), false);
});

test('incident recipients: contractor members only when chosen', () => {
  const st = { mailRules: JSON.stringify({ incident: { to: ['supervisor', 'contractor'], extra: [] } }) };
  assert.ok(R.incidentRecipients(p, st).includes('con@v.co.th'));
  assert.ok(!R.incidentRecipients(p, {}).includes('con@v.co.th'));
  // ผู้รับจ้างแจ้งเอง: ไม่ส่งสำเนาถึงตัวเอง
  const m = R.incidentMail(p, { date: '2026-12-25', incident: 'first', safety: '[10:00 น.] x — y' }, null, con, '', 'first', st);
  assert.ok(!m[0].to.includes('con@v.co.th'));
  const m2 = R.incidentMail(p, { date: '2026-12-25', incident: 'first', safety: '[10:00 น.] x — y' }, null, { email: 'sup@egat.co.th', name: 'ผคง' }, '', 'first', st);
  assert.ok(m2[0].to.includes('con@v.co.th'));
});

test('weekly report: completed safety checklist lines are not listed as problems', () => {
  const pp = { ...p, startDate: '2026-06-01', endDate: '2027-06-30', status: 'active' };
  const daily = [
    { projectId: 'P1', date: '2026-12-21', safety: '✓ ประชุมความปลอดภัยก่อนเริ่มงาน (Toolbox Talk)\n✓ สวมอุปกรณ์ป้องกันส่วนบุคคล (PPE) ครบ', work: 'x' },
    { projectId: 'P1', date: '2026-12-22', safety: '✓ ประชุมความปลอดภัยก่อนเริ่มงาน (Toolbox Talk)\nพบคนงานไม่สวมหมวก ตักเตือนแล้ว', work: 'x' },
  ];
  const m = R.weeklyReportEmail({ p: pp, daily, dailyAll: daily, subs: [], reqs: [], updates: [], settings: {}, from: '2026-12-19', to: '2026-12-25', nowIso: '2026-12-25T10:00:00Z', appUrl: '' });
  assert.doesNotMatch(m.html, /21 ธ\.ค\. 69 — ความปลอดภัย/);
  assert.match(m.html, /22 ธ\.ค\. 69 — ความปลอดภัย: พบคนงานไม่สวมหมวก/);
  assert.doesNotMatch(m.html, /ความปลอดภัย: ✓/);
});

test('incident email embeds the photos of the reported incident', () => {
  const files = [{ id: 'F1', mime: 'image/jpeg', driveId: 'd1', projectId: 'P1' }, { id: 'F2', mime: 'image/jpeg', driveId: 'd2', projectId: 'P1' }, { id: 'F3', mime: 'image/jpeg', driveId: 'd3', projectId: 'P1' }];
  const d = { date: '2026-12-25', incident: 'first', files: ['F1', 'F2', 'F3'], captions: { F1: 'เหตุ 09:00 น. บาดเจ็บเล็กน้อย (ปฐมพยาบาล)', F2: 'เหตุ 11:30 น. ทรัพย์สินเสียหาย', F3: 'งานเทพื้น' },
    safety: `[09:00 น.] ${R.INCIDENT.first} — มือบาด\n[11:30 น.] ${R.INCIDENT.prop} — รถชนรั้ว` };
  const m = R.incidentMail(p, d, null, con, '', 'prop', {}, files)[0];
  assert.deepEqual(m.inline.map((x) => [x.cid, x.file.driveId]), [['incph1', 'd2']]); // เฉพาะรูปของเหตุล่าสุด
  assert.match(m.html, /cid:incph1/);
  const m2 = R.incidentMail(p, { ...d, incident: 'first' }, null, con, '', false, {}, files)[0];
  assert.deepEqual(m2.inline.map((x) => x.file.driveId), ['d1', 'd2']); // บันทึกในฟอร์ม: รูปเหตุทั้งวัน (ไม่รวมรูปงาน)
  assert.equal(R.incidentMail(p, d, null, con, '', 'prop', {})[0].inline, undefined);
});
