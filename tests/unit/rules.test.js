// ทดสอบกฎกลาง (assets/js/rules.js — ชุดเดียวกับที่คัดลอกไปไว้ท้าย Code.gs): ประชุม Microsoft Teams · ไฟล์ปฏิทิน · ถังขยะ · อีเมล
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const TEAMS = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_X%40thread.v2/0?context=%7b%7d';
const owner = { email: 'owner@egat.co.th', name: 'เจ้าของ', isAdmin: true, roles: [] };

test('รูปแบบการประชุม: เดาจากข้อมูลเดิมได้', () => {
  assert.equal(R.meetingMode({ place: 'ห้อง 2' }), 'onsite');
  assert.equal(R.meetingMode({ link: TEAMS }), 'teams');
  assert.equal(R.meetingMode({ link: TEAMS, place: 'ห้อง 2' }), 'hybrid');
  assert.equal(R.meetingMode({ mode: 'teams', place: 'ห้อง 2' }), 'teams');
});

test('ลิงก์ Teams: แกะลิงก์ที่ Outlook ห่อไว้ และไม่รับลิงก์ที่ไม่ใช่ https', () => {
  const wrapped = `https://apc01.safelinks.protection.outlook.com/?url=${encodeURIComponent(TEAMS)}&data=05`;
  assert.equal(R.teamsLink(wrapped), TEAMS);
  assert.equal(R.teamsLink(TEAMS), TEAMS);
  assert.equal(R.teamsLink('javascript:alert(1)'), '');
  assert.equal(R.teamsLink('http://teams.microsoft.com/x'), '');
  assert.equal(R.isTeamsLink(TEAMS), true);
  assert.equal(R.isTeamsLink('https://zoom.us/j/1'), false);
  assert.equal(R.isTeamsLink('https://teams.microsoft.com.evil.example/x'), false);
});

test('บันทึกนัด: ประชุมที่สถานที่ไม่เก็บลิงก์ · ออนไลน์ต้องเป็น https', () => {
  const base = { audience: 'dept', title: 'ประชุมแผนก', startAt: '2026-12-15T09:30', durationMin: 60, attendees: [] };
  const onsite = R.cleanMeeting({ ...base, mode: 'onsite', place: 'ห้อง 2', link: TEAMS }, null, owner, '2026-12-10T02:00:00Z');
  assert.equal(onsite.mode, 'onsite');
  assert.equal(onsite.link, '');
  const teams = R.cleanMeeting({ ...base, mode: 'teams', link: TEAMS }, null, owner, '2026-12-10T02:00:00Z');
  assert.equal(teams.link, TEAMS);
  assert.throws(() => R.cleanMeeting({ ...base, mode: 'teams', link: 'teams.microsoft.com/x' }, null, owner, '2026-12-10T02:00:00Z'), /https/);
});

test('ไฟล์ปฏิทิน (.ics): เวลาไทยแปลงเป็น UTC และบรรทัดไม่ยาวเกินมาตรฐาน', () => {
  const m = { id: 'M1', title: 'ประชุมติดตามงานโครงการก่อสร้างอาคารสำนักงานควบคุมงาน 2 ชั้น ครั้งที่ 12', startAt: '2026-12-15T09:30', durationMin: 90, mode: 'hybrid', place: 'ห้องประชุม 2 อาคาร ท.100', link: TEAMS, agenda: 'ติดตามงาน\nแผนงานเดือนหน้า', status: 'scheduled' };
  const ics = R.meetingIcs(m, { code: 'CN-69-014' }, 'https://example.github.io/app/', 'PUBLISH');
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /\r\nDTSTART:20261215T023000Z\r\n/);
  assert.match(ics, /\r\nDTEND:20261215T040000Z\r\n/);
  const flat = ics.replace(/\r\n /g, '');
  assert.ok(flat.includes(`URL:${TEAMS}`));
  assert.match(flat, /LOCATION:ห้องประชุม 2 อาคาร ท\.100 \/ Microsoft Teams|LOCATION:ห้องประชุม 2 อาคาร ท\.100/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `บรรทัดยาว ${Buffer.byteLength(line)} ไบต์: ${line}`);
  assert.match(R.meetingIcs({ ...m, status: 'cancelled' }, null, '', 'CANCEL'), /METHOD:CANCEL[\s\S]*STATUS:CANCELLED/);
});

test('อีเมลเชิญประชุม: แนบ invite.ics และมีปุ่มเข้าร่วม Teams · อีเมลยกเลิกไม่มีปุ่ม', () => {
  const m = { id: 'M2', audience: 'dept', title: 'ประชุม', startAt: '2026-12-15T09:30', durationMin: 60, mode: 'teams', link: TEAMS, place: '', attendees: ['a@egat.co.th'], status: 'scheduled', actions: [] };
  const inv = R.meetingEmail('invite', m, null, owner, 'https://example.github.io/app/');
  assert.equal(inv.attachments.length, 1);
  assert.equal(inv.attachments[0].name, 'invite.ics');
  assert.match(inv.html, /เข้าร่วมประชุม Microsoft Teams/);
  const cancel = R.meetingEmail('cancel', { ...m, status: 'cancelled' }, null, owner, 'https://example.github.io/app/');
  assert.equal(cancel.attachments[0].name, 'cancel.ics');
  assert.doesNotMatch(cancel.html, /เข้าร่วมประชุม Microsoft Teams<\/a>/);
});

test('ถังขยะโครงการ: ลบถาวรหลัง 3 วัน', () => {
  assert.equal(R.trashPurgeAt('2026-12-01T00:00:00.000Z'), '2026-12-04T00:00:00.000Z');
  assert.equal(R.trashPurgeAt('ไม่ใช่วันที่'), '');
});

test('วันที่และอีเมล', () => {
  assert.equal(R.addDaysIso('2026-12-31', 1), '2027-01-01');
  assert.equal(R.addDaysIso('2028-03-01', -1), '2028-02-29');
  assert.equal(R.validEmail('somchai@egat.co.th'), true);
  assert.equal(R.validEmail('somchai@egat'), false);
});

test('1.0.24 สิทธิ์: คนในแผนกสร้างโครงการได้และเห็นทุกโครงการ · ผู้ควบคุมงานนอกแผนกเห็นเฉพาะโครงการที่เป็นสมาชิก', () => {
  const settings = { accessApproval: '1', deptMembers: 'dept@egat.co.th', projectCreators: '' };
  const dept = { email: 'dept@egat.co.th', isDept: R.isDept(settings, { email: 'dept@egat.co.th' }) };
  const ext = { email: 'ext@egat.co.th', isDept: R.isDept(settings, { email: 'ext@egat.co.th' }) };
  const p1 = { id: 'P1', ownerEmail: 'dept@egat.co.th', members: [{ email: 'ext@egat.co.th', role: 'supervisor' }] };
  const p2 = { id: 'P2', ownerEmail: 'other@egat.co.th', members: [] };
  assert.equal(R.canCreateProject(settings, dept), true);
  assert.equal(R.canCreateProject(settings, ext), false);
  assert.equal(R.canView(p2, dept), true);
  assert.equal(R.canView(p1, ext), true);
  assert.equal(R.canView(p2, ext), false);
  assert.equal(R.can(p1, ext, 'editBoq'), true, 'ผู้ควบคุมงานนอกแผนกทำงานในโครงการของตนได้');
  assert.equal(R.can(p2, dept, 'editBoq'), false, 'คนในแผนกดูโครงการอื่นได้อย่างเดียว');
  // โดเมนทั้งโดเมนในผู้สร้างโครงการเพิ่มเติม = ทุกคนในหน่วยงานสร้างได้ (หน้าตั้งค่าเตือนให้ทบทวน)
  assert.equal(R.canCreateProject({ ...settings, projectCreators: '@egat.co.th' }, ext), true);
});

test('1.0.24 คำขอสิทธิ์: คนในแผนก = ผู้ดูแลอนุมัติ · ผู้ควบคุมงานนอกแผนกต้องเลือกโครงการ เจ้าของโครงการอนุมัติ', () => {
  assert.equal(R.ACCESS_ROLES.dept.by, 'admin');
  assert.equal(R.ACCESS_ROLES.supervisor.by, 'owner');
  assert.throws(() => R.cleanAccessRequest({ role: 'supervisor', name: 'นายช่าง' }, 'ext@egat.co.th'), /เลือกโครงการ/);
  const req = R.cleanAccessRequest({ role: 'supervisor', name: 'นายช่าง', projectId: 'P1' }, 'ext@egat.co.th');
  const p1 = { id: 'P1', ownerEmail: 'dept@egat.co.th' };
  assert.equal(R.canDecideAccess({ email: 'dept@egat.co.th' }, { ...req, role: 'supervisor' }, p1), true);
  assert.equal(R.canDecideAccess({ email: 'admin@egat.co.th', isAdmin: true }, req, p1), false);
  // คำขอแบบเดิม (ไม่ระบุโครงการ) ผู้ดูแลระบบพิจารณา
  assert.equal(R.accessBy({ role: 'supervisor', projectId: '' }), 'admin');
  assert.equal(R.canDecideAccess({ email: 'admin@egat.co.th', isAdmin: true }, { role: 'supervisor', projectId: '' }, null), true);
  assert.equal(R.accessBy({ role: 'dept' }), 'admin');
});
