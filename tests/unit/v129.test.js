// 1.0.29: ห้องเอกสารแผนก/ระเบียบเฉพาะคนในแผนก · แบบฟอร์มของผู้ควบคุมงาน · ไฟล์ที่ผู้รับจ้างเห็นได้
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const admin = { email: 'a@x.co', isAdmin: true, name: 'A' };
const dept = { email: 'd@x.co', isDept: true, name: 'D' };
const boss = { email: 'b@x.co', isExec: true };
const con = { email: 'c@x.co' };
const sup = { email: 's@x.co' };
const p = { id: 'P1', ownerEmail: 'o@x.co', members: [{ email: 'c@x.co', role: 'contractor' }, { email: 's@x.co', role: 'supervisor' }, { email: 'm@x.co', role: 'committee' }] };
const NOW = '2026-12-17T08:00:00.000Z';

test('regulations and dept items are visible only to dept/exec/admin', () => {
  const reg = { id: 'L1', kind: 'regulation', audience: 'all', active: true };
  const dep = { id: 'L2', kind: 'manual', audience: 'dept', active: true };
  const form = { id: 'L3', kind: 'form', audience: 'all', active: true };
  for (const it of [reg, dep]) {
    assert.equal(R.libAudience(it), 'dept');
    for (const u of [admin, dept, boss]) assert.ok(R.canSeeLibrary(it, u, [p]));
    for (const u of [con, sup]) assert.ok(!R.canSeeLibrary(it, u, [p]));
  }
  assert.ok(R.canSeeLibrary(form, con, [p]));
});
test('cleanLibrary: dept members add dept-only items (tracked creator); regulation forced to dept; outsiders refused', () => {
  const x = R.cleanLibrary({ id: 'L9', title: 'คู่มือ', kind: 'manual', audience: 'all', url: 'https://e.co/a.pdf' }, dept, NOW, null);
  assert.equal(x.audience, 'dept'); assert.equal(x.createdByEmail, 'd@x.co');
  const y = R.cleanLibrary({ id: 'L8', title: 'ระเบียบ', kind: 'regulation', audience: 'all', url: 'https://e.co/r' }, admin, NOW, null);
  assert.equal(y.audience, 'dept');
  const z = R.cleanLibrary({ id: 'L7', title: 'แบบ', kind: 'form', audience: 'internal', url: 'https://e.co/f' }, admin, NOW, null);
  assert.equal(z.audience, 'internal');
  assert.throws(() => R.cleanLibrary({ title: 't', url: 'https://e.co' }, con, NOW, null), /คนในแผนก/);
  assert.throws(() => R.cleanLibrary({ title: 't', url: 'https://e.co' }, sup, NOW, null), /คนในแผนก/);
  assert.throws(() => R.cleanLibrary({ ...y, title: 'แก้' }, dept, NOW, y), /เฉพาะเอกสารที่คุณเพิ่ม/);
  assert.ok(R.cleanLibrary({ ...x, title: 'แก้' }, dept, NOW, x));
  assert.ok(!R.canManageLibrary(x, { email: 'other@x.co', isDept: true }));
  assert.ok(R.canManageLibrary(x, admin));
});
test('supervisor-issued forms: dept/exec/admin, project owner/supervisor — not contractor/committee', () => {
  for (const u of [admin, dept, boss]) assert.ok(R.canUseStaffForms(u, null));
  assert.ok(R.canUseStaffForms(sup, p));
  assert.ok(R.canUseStaffForms({ email: 'o@x.co' }, p));
  assert.ok(!R.canUseStaffForms(sup, null), 'blank form outside a project: dept only');
  assert.ok(!R.canUseStaffForms(con, p));
  assert.ok(!R.canUseStaffForms({ email: 'm@x.co' }, p));
});
test('files: contractor does not see supervisor documents; dept files only for dept', () => {
  const refs = { daily: { D1: { id: 'D1', kind: '' }, D2: { id: 'D2', kind: 'contractor' } }, chat: { F5: 'internal', F6: 'project' } };
  const f = (o) => ({ id: 'F', projectId: 'P1', category: 'อื่นๆ', ...o });
  const hidden = [f({ updateId: 'D1', category: 'รายงานประจำวัน/สัปดาห์' }), f({ updateId: 'D1', category: 'รูปถ่ายความคืบหน้า' }), f({ category: 'รายงานประจำวัน/สัปดาห์' }), f({ id: 'F5', category: 'ไฟล์จากห้องสนทนา' }), f({ id: 'F7', category: 'ไฟล์จากห้องสนทนา' })];
  const shown = [f({ updateId: 'D2', category: 'รูปถ่ายความคืบหน้า' }), f({ id: 'F6', category: 'ไฟล์จากห้องสนทนา' }), f({ category: 'สัญญา' })];
  for (const x of hidden) assert.ok(!R.canSeeFileRec(x, p, con, refs), JSON.stringify(x));
  for (const x of shown) assert.ok(R.canSeeFileRec(x, p, con, refs), JSON.stringify(x));
  for (const x of hidden) assert.ok(R.canSeeFileRec(x, p, sup, refs) && R.canSeeFileRec(x, p, { email: 'm@x.co' }, refs));
  const df = { id: 'F9', projectId: '', category: R.DEPT_FILE_CATEGORY };
  assert.ok(R.canSeeFileRec(df, null, dept) && R.canSeeFileRec(df, null, boss));
  assert.ok(!R.canSeeFileRec(df, null, sup) && !R.canSeeFileRec(df, null, con));
  assert.ok(!R.canSeeFileRec({ id: 'F10', projectId: '', category: 'อื่นๆ' }, null, admin), 'orphan file without project');
});
