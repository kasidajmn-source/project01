// 1.0.37 สภาพอากาศอัตโนมัติ: แปลงรหัส WMO · อ่านพิกัด/ลิงก์ Google Maps · พิกัดโครงการ
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../assets/js/rules.js';
import { wmoToKey, parseGeo, dayWeather } from '../../assets/js/weather.js';

const R = globalThis.PTRules;

test('WMO weather codes map to the report weather', () => {
  assert.equal(wmoToKey(0), 'clear');
  assert.equal(wmoToKey(2), 'cloudy');
  assert.equal(wmoToKey(45), 'cloudy');
  assert.equal(wmoToKey(61), 'rain');
  assert.equal(wmoToKey(80), 'rain');
  assert.equal(wmoToKey(65), 'heavy');
  assert.equal(wmoToKey(82), 'heavy');
  assert.equal(wmoToKey(95), 'storm');
});

test('parseGeo reads coordinates and Google Maps links, rejects junk', () => {
  assert.deepEqual(parseGeo('13.8072, 100.5579'), { lat: 13.8072, lon: 100.5579 });
  assert.deepEqual(parseGeo('https://www.google.com/maps/@13.75632,100.50177,15z'), { lat: 13.75632, lon: 100.50177 });
  assert.deepEqual(parseGeo('https://maps.google.com/?q=7.0086,100.4747'), { lat: 7.0086, lon: 100.4747 });
  assert.equal(parseGeo('ไม่มีพิกัด'), null);
  assert.equal(parseGeo('95.1, 10.2'), null);
});

test('project geo is cleaned on save (rules.checkProject)', () => {
  const a = R.checkProject({ name: 'x', geo: ' 13.8072 , 100.5579 ' });
  assert.equal(a.geo, '13.8072,100.5579');
  assert.equal(R.checkProject({ name: 'x', geo: 'javascript:alert(1)' }).geo, '');
  assert.equal(R.checkProject({ name: 'x', geo: '200,10' }).geo, '');
});

test('dayWeather: morning/afternoon/night worst weather, rain total, daytime PM2.5', async () => {
  const codes = Array(24).fill(1); codes[14] = 63; codes[20] = 95; codes[3] = 2;
  const rain = Array(24).fill(0); rain[14] = 4.2; rain[20] = 10.1;
  const pm = Array(24).fill(30); for (let h = 8; h < 18; h++) pm[h] = 40;
  const old = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, json: async () => (/air-quality/.test(url) ? { hourly: { pm2_5: pm } } : { hourly: { weather_code: codes, precipitation: rain } }) });
  try {
    const w = await dayWeather({ lat: 13.8, lon: 100.5 }, '2026-12-20');
    assert.deepEqual(w, { am: 'clear', pm: 'rain', night: 'storm', rainMm: 14.3, pm25: 40 });
  } finally { globalThis.fetch = old; }
});

test('punch list: who may do what, status flow, numbering, history', () => {
  const p = { id: 'P1', ownerEmail: 'own@egat.co.th', members: [{ email: 'sup@egat.co.th', role: 'supervisor' }, { email: 'con@v.co.th', role: 'contractor' }, { email: 'v@egat.co.th', role: 'viewer' }] };
  const own = { email: 'own@egat.co.th', name: 'เจ้าของ' }, con = { email: 'con@v.co.th', name: 'ผู้รับจ้าง' }, view = { email: 'v@egat.co.th' }, sup = { email: 'sup@egat.co.th', name: 'ผคง.' };
  assert.ok(R.canPunchInspect(p, own) && R.canPunchInspect(p, sup) && !R.canPunchInspect(p, con));
  assert.ok(R.canPunchFix(p, con) && !R.canPunchFix(p, view));
  assert.throws(() => R.cleanPunch({ title: 'x' }, p, con, 't1', null, []), /เฉพาะผู้ควบคุมงาน/);
  assert.throws(() => R.cleanPunch({ title: 'x' }, p, view, 't1', null, []), /ไม่มีสิทธิ์/);
  assert.throws(() => R.cleanPunch({ title: '  ' }, p, own, 't1', null, []), /ใส่สิ่งที่ต้องแก้ไข/);
  const a = R.cleanPunch({ id: 'Q1', title: 'ผิวคอนกรีตเป็นโพรง', cat: 'งานโครงสร้าง', priority: 'high', due: '2026-12-30', photo: 'F12345', note: '<b>x</b>' }, p, own, 't1', null, [{ projectId: 'P1', no: 4 }, { projectId: 'P2', no: 9 }]);
  assert.equal(a.no, 5);
  assert.equal(a.status, 'open');
  assert.equal(a.photo, 'F12345');
  assert.equal(a.history.length, 1);
  const bad = R.cleanPunch({ title: 'y', cat: 'ไม่มี', priority: 'x', due: '2026-02-30', photo: '../x' }, p, own, 't1', null, []);
  assert.deepEqual([bad.cat, bad.priority, bad.due, bad.photo], ['อื่น ๆ', 'normal', '', '']);
  assert.throws(() => R.cleanPunch({ act: 'close' }, p, con, 't2', a, null), /เฉพาะผู้ควบคุมงาน/);
  assert.throws(() => R.cleanPunch({ act: 'fix' }, p, con, 't2', a, null), /อย่างน้อย 1 อย่าง/);
  const b = R.cleanPunch({ act: 'fix', fixNote: 'ซ่อมแล้ว', title: 'เปลี่ยนชื่อ' }, p, con, 't2', a, null);
  assert.equal(b.status, 'fixed');
  assert.equal(b.title, a.title, 'contractor cannot change the item itself');
  assert.throws(() => R.cleanPunch({ act: 'fix', fixNote: 'อีก' }, p, con, 't3', b, null), /แจ้งแก้แล้ว/);
  assert.throws(() => R.cleanPunch({ act: 'reopen' }, p, own, 't3', b, null), /เหตุผล/);
  const c = R.cleanPunch({ act: 'reopen', msg: 'ยังเห็นรอยร้าว' }, p, own, 't3', b, null);
  assert.equal(c.status, 'open');
  assert.equal(c.history.at(-1).note, 'ยังเห็นรอยร้าว');
  assert.throws(() => R.cleanPunch({ act: 'close', updatedAt: 'old' }, p, own, 't4', c, null), /ถูกแก้ไขจากที่อื่น/);
  const d = R.cleanPunch({ act: 'close', updatedAt: 't3' }, p, own, 't4', c, null);
  assert.equal(d.status, 'closed');
  assert.deepEqual(R.punchSummary([a, b, d, { status: 'open', due: '2026-01-01', priority: 'high' }], '2026-12-31'), { total: 4, open: 2, fixed: 1, closed: 1, overdue: 3, high: 3 });
});

test('daily stats: recorded/missing, manpower, rain and stoppage days, trades', async () => {
  const { rangeStats, dayState, shiftMonth, monthEnd } = await import('../../assets/js/dstats.js');
  const list = [
    { date: '2026-11-02', weather: { am: 'clear', pm: 'rain' }, manpower: [{ trade: 'ช่างไม้', count: 5 }, { trade: 'กรรมกร', count: 10 }], stoppage: { stopped: true, hours: 3, reason: 'ฝนตกหนัก' } },
    { date: '2026-11-03', weather: { am: 'clear', pm: 'cloudy' }, manpower: [{ trade: 'กรรมกร', count: 8 }], stoppage: { stopped: false } },
    { date: '2026-11-04', weather: { am: 'storm', pm: '' }, manpower: [], stoppage: { stopped: false } },
  ];
  const s = rangeStats(list, '2026-11-01', '2026-11-05', { start: '2026-11-02', end: '2027-03-01', today: '2026-11-05' });
  assert.equal(s.days.length, 5);
  assert.deepEqual(s.days.map((x) => x.state), ['off', 'stop', 'rec', 'rain', 'miss']);
  assert.deepEqual([s.recorded, s.due, s.missing, s.pct], [3, 4, 1, 75]);
  assert.deepEqual([s.manDays, s.maxMen, s.avgMen], [23, 15, 11.5]);
  assert.deepEqual([s.rainDays, s.stopDays, s.stopHours], [2, 1, 3]);
  assert.deepEqual(s.trades, [['กรรมกร', 18], ['ช่างไม้', 5]]);
  assert.equal(s.events.length, 2);
  assert.equal(dayState(null, '2026-12-01', { today: '2026-11-30' }), 'off');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
  assert.equal(monthEnd('2028-02'), '2028-02-29');
});
