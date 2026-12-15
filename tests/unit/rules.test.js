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

test('1.0.25 รูปถ่ายในรายงานประจำสัปดาห์: เฉพาะในสัปดาห์ · กระจายตามวัน (ใหม่ก่อน) · ไม่เกินจำนวนที่กำหนด · รูปที่ไม่ได้ถูกแทนด้วยข้อความ', () => {
  const files = [];
  const daily = [];
  ['2026-12-08', '2026-12-10', '2026-12-12', '2026-12-01'].forEach((date, i) => {
    const ids = [0, 1, 2].map((k) => { const id = `F${i}${k}`; files.push({ id, projectId: 'P', mime: 'image/jpeg', driveId: `d${id}` }); return id; });
    daily.push({ id: `D${i}`, projectId: 'P', date, files: ids.concat(['nope']), captions: { [ids[0]]: `cap${i}` } });
  });
  files.push({ id: 'PDF', projectId: 'P', mime: 'application/pdf', driveId: 'x' });
  daily[0].files.push('PDF');
  files.push({ id: 'U1', projectId: 'P', mime: 'image/png', driveId: 'u', updateId: 'UP1', note: 'จากบันทึกความคืบหน้า' });
  const r = R.weeklyPhotos(daily, [{ id: 'UP1', projectId: 'P', date: '2026-12-13' }], files, '2026-12-08', '2026-12-14', 6);
  assert.equal(r.list.length, 6);
  assert.equal(r.more, 4, 'อีก 4 รูปในสัปดาห์ (ไม่นับรูปนอกสัปดาห์และ PDF)');
  const byDate = r.list.reduce((o, x) => ((o[x.date] = (o[x.date] || 0) + 1), o), {});
  assert.deepEqual(byDate, { '2026-12-08': 1, '2026-12-10': 2, '2026-12-12': 2, '2026-12-13': 1 });
  assert.ok(r.list.every((x, i) => !i || r.list[i - 1].date <= x.date), 'เรียงตามวันที่');
  assert.ok(!r.list.some((x) => x.date === '2026-12-01'));
  assert.equal(r.list.find((x) => x.f.id === 'U1').src, 'บันทึกความคืบหน้า');
  const html = 'a<!--pt:img:ph2--><img src="cid:ph2"><!--/pt:img:ph2-->b<img src="cid:scurve">';
  assert.equal(R.dropInline(html, 'ph2', 'ไม่มีรูป'), 'a<span style="color:#737D90;font-size:12px">ไม่มีรูป</span>b<img src="cid:scurve">');
  assert.equal(R.inlineToSrc(html, { scurve: 'data:image/png;base64,AA' }).endsWith('src="data:image/png;base64,AA">'), true);
});

test('1.0.26 ผู้บริหารสร้างโครงการได้', () => {
  const s = { accessApproval: '1', executives: 'boss@egat.co.th', projectCreators: '' };
  assert.equal(R.canCreateProject(s, { email: 'boss@egat.co.th' }), true);
  assert.equal(R.canCreateProject(s, { email: 'x@egat.co.th', isExec: true }), true);
  assert.equal(R.canCreateProject(s, { email: 'other@egat.co.th' }), false);
});

test('1.0.26 ตั้งค่าอีเมลอัตโนมัติ: ค่าเริ่มต้นจากค่าเดิม · วัน/เวลาแยกชนิด · รายงานประจำเดือนตามวันที่ตั้ง', () => {
  const old = R.mailRules({ reportHour: 16, reportWeekday: 4, reminderHour: 7, reportMonthlyTo: 'chief@egat.co.th', reportDaily: false });
  assert.deepEqual([old.daily.on, old.daily.hour, old.weekly.days, old.weekly.hour, old.reminders.hour, old.monthly.extra], [false, 16, [4], 16, 7, ['chief@egat.co.th']]);
  const s = { mailRules: JSON.stringify({ daily: { on: true, days: [1, 2, 3, 4, 5], hour: 18 }, weekly: { on: true, days: [1, 5], hour: 9 }, monthly: { on: true, dom: 5, hour: 10 }, reminders: { on: false } }) };
  // 2026-12-14 = จันทร์
  assert.deepEqual(R.dueJobs(s, { date: '2026-12-14', hour: 9 }, {}), ['weekly']);
  assert.deepEqual(R.dueJobs(s, { date: '2026-12-14', hour: 18 }, { weekly: '2026-12-14' }), ['daily']);
  assert.deepEqual(R.dueJobs(s, { date: '2026-12-13', hour: 20 }, {}), [], 'วันอาทิตย์ไม่ส่งรายงานประจำวัน');
  assert.deepEqual(R.dueJobs(s, { date: '2026-12-05', hour: 10 }, {}), ['monthly']);
  assert.deepEqual(R.dueJobs(s, { date: '2026-12-08', hour: 10 }, {}), [], 'เลยวันที่ตั้ง + 2 วันแล้ว');
  assert.equal(R.scheduleText(R.mailRules(s).daily, 'daily'), 'จันทร์–ศุกร์ 18:00 น.');
  assert.throws(() => R.cleanMailRules({ daily: { extra: 'not-an-email' } }), /ไม่ใช่อีเมล/);
  assert.throws(() => R.cleanMailRules({ weekly: { on: true, days: [] } }), /เลือกวันส่ง/);
  const clean = JSON.parse(R.cleanMailRules({ daily: { to: ['owner', 'contractor', 'hack'], photos: 99, parts: ['work', 'x'] } }));
  assert.deepEqual([clean.daily.to, clean.daily.photos, clean.daily.parts], [['owner'], 6, ['work']], 'ค่านอกขอบเขตถูกตัดทิ้ง');
  assert.equal(R.checkSettings({ mailRules: { daily: { hour: 25 } } }).mailRules.includes('"hour":17'), true);
});

test('1.0.26 ผู้รับรายงานตามบทบาทที่เลือก + ผู้ที่ตั้งรับทุกเรื่อง − ผู้ที่ตั้งไม่รับ · ไม่รวมผู้รับจ้าง', () => {
  const p = { id: 'P', ownerEmail: 'own@egat.co.th', members: [
    { email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'c1@egat.co.th', role: 'committee' }, { email: 'v1@egat.co.th', role: 'viewer', notify: 'all' },
    { email: 'h1@egat.co.th', role: 'head', notify: 'none' }, { email: 'k@co.th', role: 'contractor', notify: 'all' }] };
  const s = { deptMembers: 'd1@egat.co.th', mailRules: JSON.stringify({ weekly: { to: ['committee', 'head', 'dept'], extra: 'x@egat.co.th, k@co.th' } }) };
  assert.deepEqual(R.reportRecipients(p, 'weekly', true, s).sort(), ['c1@egat.co.th', 'd1@egat.co.th', 'v1@egat.co.th', 'x@egat.co.th']);
  assert.deepEqual(R.reportRecipients(p, 'daily', true, {}).sort(), ['own@egat.co.th', 'sup@egat.co.th', 'v1@egat.co.th'], 'ค่าเริ่มต้นเหมือนเดิม');
  assert.deepEqual(R.reportRecipients(p, 'daily', false, s).sort(), ['own@egat.co.th', 'sup@egat.co.th'], 'ยังไม่บันทึก = เตือนผู้ควบคุมงานและเจ้าของ');
});

test('1.0.26 รายงานประจำวันแบบกระชับ: เฉพาะส่วนที่เลือก', () => {
  const p = { id: 'P', name: 'งานทดสอบ', code: 'T1', ownerEmail: 'own@egat.co.th' };
  const d = { date: '2026-12-14', workHours: '08:00–17:00', manpower: [{ trade: 'ช่างไม้', count: 4 }], equipment: [], weather: { am: 'clear' }, stoppage: { stopped: false }, safety: '', rows: [{ w: 'เทคอนกรีตพื้น', q: '12', u: 'ลบ.ม.' }], work: '', files: [], request: [], materials: 'ปูน 50 ถุง' };
  const m = R.dailyReportEmail({ p, daily: d, subs: [], reqs: [], settings: {}, today: '2026-12-14', nowIso: '2026-12-14T10:00:00Z', appUrl: 'https://x/', progress: { actual: 0.4567, plan: 0.5, prevActual: 0.44 } });
  assert.match(m.html, /เวลาเข้า–ออกงาน/); assert.match(m.html, /08:00–17:00/); assert.match(m.html, /ผู้ปฏิบัติงาน 4 คน/);
  assert.match(m.html, /เทคอนกรีตพื้น 12 ลบ\.ม\./); assert.match(m.html, /ผลการดำเนินงานเทียบแผน/); assert.match(m.html, /ช้ากว่าแผน 4\.33%/); assert.match(m.html, /เพิ่มขึ้นวันนี้ <b>\+1\.67%/);
  assert.doesNotMatch(m.html, /วัสดุเข้าหน่วยงาน|สภาพอากาศ|เรื่องที่รอพิจารณา/, 'ส่วนที่ไม่ได้เลือกไม่แสดง');
  const full = R.dailyReportEmail({ p, daily: d, subs: [], reqs: [], settings: {}, today: '2026-12-14', nowIso: '2026-12-14T10:00:00Z', appUrl: 'https://x/', parts: ['materials', 'weather', 'pending'] });
  assert.match(full.html, /วัสดุเข้าหน่วยงาน/); assert.match(full.html, /สภาพอากาศ/); assert.match(full.html, /เรื่องที่รอพิจารณา/);
});
