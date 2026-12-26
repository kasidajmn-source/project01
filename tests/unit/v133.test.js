// 1.0.33 นโยบายความปลอดภัย: ผู้รับจ้างหมดสิทธิ์โครงการที่ปิดครบกำหนด · ระงับบัญชีที่ไม่ได้ใช้งาน · ค่าที่ยอมรับในการตั้งค่า
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';

const R = globalThis.PTRules;
const DAY = 864e5;
const now = Date.parse('2026-12-23T00:00:00Z');
const proj = (closedDaysAgo) => ({ id: 'P1', status: closedDaysAgo == null ? 'active' : 'closed', ownerEmail: 'own@egat.co.th', closedAt: closedDaysAgo == null ? '' : new Date(now - closedDaysAgo * DAY).toISOString(),
  members: [{ email: 'con@vendor.co.th', role: 'contractor' }, { email: 'crew@vendor.co.th', role: 'staff' }, { email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'v@egat.co.th', role: 'viewer' }] });

test('closedLocked: only contractor-side roles, only after the grace period, only when the policy is on', () => {
  const con = { email: 'con@vendor.co.th', closedGraceDays: 30 };
  assert.equal(R.closedLocked(proj(31), con, now), true);
  assert.equal(R.closedLocked(proj(29), con, now), false, 'within grace');
  assert.equal(R.closedLocked(proj(null), con, now), false, 'active project');
  assert.equal(R.closedLocked(proj(400), { ...con, closedGraceDays: 0 }, now), false, 'policy off');
  assert.equal(R.closedLocked(proj(31), { email: 'crew@vendor.co.th', closedGraceDays: 30 }, now), true, 'contractor staff too');
  assert.equal(R.closedLocked(proj(31), { email: 'sup@egat.co.th', closedGraceDays: 30 }, now), false, 'supervisor keeps access');
  assert.equal(R.closedLocked(proj(31), { email: 'v@egat.co.th', closedGraceDays: 30 }, now), false, 'viewer keeps access');
  assert.equal(R.closedLocked(proj(31), { email: 'own@egat.co.th', closedGraceDays: 30 }, now), false, 'owner keeps access');
  assert.equal(R.closedLocked(proj(31), { ...con, isAdmin: true }, now), false, 'admin keeps access');
});

test('closedLocked feeds canView and can()', () => {
  const p = proj(45);
  p.closedAt = new Date(Date.now() - 45 * DAY).toISOString();
  const con = { email: 'con@vendor.co.th', closedGraceDays: 30 };
  assert.equal(R.canView(p, con), false);
  assert.equal(R.can(p, con, 'submit'), false);
  assert.equal(R.canView(p, { ...con, closedGraceDays: 0 }), true);
});

test('closedSince falls back to updatedAt for projects closed before 1.0.33', () => {
  assert.equal(R.closedSince({ status: 'closed', updatedAt: '2026-01-01T00:00:00Z' }), '2026-01-01T00:00:00Z');
  assert.equal(R.closedSince({ status: 'active', closedAt: '2026-01-01' }), '');
});

test('inactiveLocked: newest of lastSeenAt / lastLoginAt / enabledAt; new users never locked', () => {
  const iso = (d) => new Date(now - d * DAY).toISOString();
  assert.equal(R.inactiveLocked({ lastLoginAt: iso(120), lastSeenAt: iso(100) }, 90, now), true);
  assert.equal(R.inactiveLocked({ lastLoginAt: iso(120), lastSeenAt: iso(10) }, 90, now), false, 'still using a session');
  assert.equal(R.inactiveLocked({ lastLoginAt: iso(200), enabledAt: iso(5) }, 90, now), false, 'admin re-enabled');
  assert.equal(R.inactiveLocked({}, 90, now), false, 'no history');
  assert.equal(R.inactiveLocked(null, 90, now), false);
  assert.equal(R.inactiveLocked({ lastLoginAt: iso(500) }, 0, now), false, 'policy off');
});

test('checkSettings keeps only the allowed policy values', () => {
  assert.deepEqual(R.checkSettings({ inactiveDays: '90', closedGraceDays: 30 }), { inactiveDays: 90, closedGraceDays: 30 });
  assert.deepEqual(R.checkSettings({ inactiveDays: 3, closedGraceDays: -1 }), { inactiveDays: 0, closedGraceDays: 0 });
  assert.deepEqual(R.checkSettings({ inactiveDays: 'abc' }), { inactiveDays: 0 });
});

test('1.0.34 watermarkFor: off / contractors only / everyone', () => {
  const p = proj(null);
  assert.equal(R.watermarkFor({}, p, { email: 'con@vendor.co.th' }), false);
  assert.equal(R.watermarkFor({ previewWatermark: 'outside' }, p, { email: 'con@vendor.co.th' }), true);
  assert.equal(R.watermarkFor({ previewWatermark: 'outside' }, p, { email: 'sup@egat.co.th' }), false);
  assert.equal(R.watermarkFor({ previewWatermark: 'outside' }, p, { email: 'own@egat.co.th' }), false);
  assert.equal(R.watermarkFor({ previewWatermark: 'all' }, p, { email: 'sup@egat.co.th' }), true);
  assert.deepEqual(R.checkSettings({ previewWatermark: 'x' }), { previewWatermark: '' });
  assert.deepEqual(R.checkSettings({ previewWatermark: 'all' }), { previewWatermark: 'all' });
});
