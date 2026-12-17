// 1.0.28: ภาพแผ่นแผนงานเทียบผลงาน (PNG ด้วย JavaScript ล้วน ใช้ทั้งเซิร์ฟเวอร์/เบราว์เซอร์) · ตารางอีเมลรอบภาพ · รูปบัญชีผู้ใช้
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import '../../assets/js/rules.js';
import { sheetPng, sheetGeom, encodePng, deflate, toBase64 } from '../../assets/js/sheetimg.js';

const R = globalThis.PTRules;

function sampleSheet(nRows = 3, today = '2026-12-17') {
  const cols = [];
  for (const ym of ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03']) {
    const [y, m] = ym.split('-').map(Number);
    const nd = new Date(Date.UTC(y, m, 0)).getUTCDate();
    for (let k = 0; k < 2; k++) {
      const a = `${ym}-${String(Math.floor((k * nd) / 2) + 1).padStart(2, '0')}`, b = `${ym}-${String(Math.floor(((k + 1) * nd) / 2)).padStart(2, '0')}`;
      cols.push({ ym, start: a, end: b, first: k === 0, now: a <= today && today <= b });
    }
  }
  const rows = Array.from({ length: nRows }, (_, i) => ({ name: `หมวด ${i + 1}`, w: 100 / nRows, plan: 50, actual: 40, a: '2026-10-05', b: '2027-01-20', ae: i ? '' : '2026-11-30' }));
  const planCum = cols.map((_, i) => Math.round(100 * ((i + 1) / cols.length) ** 1.5 * 100) / 100);
  const actCum = cols.map((c, i) => (c.start > today ? null : planCum[i] * 0.8));
  return { today, per: 2, cols, rows, planCum, actCum };
}
/** ถอด PNG (RGB 8 บิต ตัวกรอง None/Sub/Up) → { w, h, px } */
function decodePng(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  let o = 8, w = 0, h = 0; const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8), data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); assert.equal(data[8], 8); assert.equal(data[9], 2); }
    if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * 3), st = w * 3;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)];
    for (let x = 0; x < st; x++) {
      const v = raw[y * (st + 1) + 1 + x], a = x >= 3 ? px[y * st + x - 3] : 0, b = y ? px[(y - 1) * st + x] : 0;
      px[y * st + x] = (v + (f === 1 ? a : f === 2 ? b : 0)) & 255;
    }
  }
  return { w, h, px };
}

test('deflate output inflates back exactly (zlib-compatible)', () => {
  const data = Buffer.from('แผนงาน '.repeat(400) + Array.from({ length: 3000 }, (_, i) => String.fromCharCode(i % 251)).join(''));
  const z = deflate(new Uint8Array(data));
  const out = zlib.inflateRawSync(Buffer.from(z));
  assert.ok(out.equals(data));
});
test('encodePng: valid PNG with the same pixels', () => {
  const w = 7, h = 5, px = new Uint8Array(w * h * 3).map((_, i) => (i * 37) & 255);
  const d = decodePng(Buffer.from(encodePng(px, w, h)));
  assert.equal(d.w, w); assert.equal(d.h, h);
  assert.ok(d.px.equals(Buffer.from(px)));
});
test('sheetPng: 2× image of the geometry; today band, bars and both curves are drawn', () => {
  const sh = sampleSheet();
  const g = R.sheetGeom(sh);
  assert.deepEqual(g, sheetGeom(sh), 'rules (email table) and renderer agree on the geometry');
  const r = sheetPng(sh, g);
  assert.equal(r.w, g.w * 2); assert.equal(r.h, g.h * 2);
  const d = decodePng(Buffer.from(r.png));
  const col = (rr, gg, bb, tol = 40) => { let n = 0; for (let i = 0; i < d.px.length; i += 3) if (Math.abs(d.px[i] - rr) < tol && Math.abs(d.px[i + 1] - gg) < tol && Math.abs(d.px[i + 2] - bb) < tol) n++; return n; };
  assert.ok(col(0xFF, 0xF6, 0xD6, 6) > 200, 'today band');
  assert.ok(col(0x3D, 0x4A, 0x63, 12) > 300, 'plan bars');
  assert.ok(col(0x2F, 0x6D, 0xB5, 12) > 100, 'actual bar');
  assert.ok(col(0xC0, 0x39, 0x2B, 30) > 100, 'plan curve');
  assert.ok(col(0x1D, 0x4F, 0x91, 30) > 100, 'actual curve');
  assert.ok(r.png.length < 60000, `small (${r.png.length} bytes)`);
});
test('sheetGeom: few rows get taller rows (curve not flat); many rows keep 22 px', () => {
  assert.ok(R.sheetGeom(sampleSheet(2)).h >= 220);
  assert.equal(R.sheetGeom(sampleSheet(20)).rowH, 22);
});
test('sheetHtml: one table with the image spanning the bar area and the % rows', () => {
  const sh = sampleSheet();
  const html = R.sheetHtml({ sheet: sh, plan: 30, actual: 25, scheduled: true });
  const g = R.sheetGeom(sh);
  assert.equal((html.match(/cid:scurve/g) || []).length, 1);
  assert.ok(html.includes(`rowspan="${sh.rows.length}" colspan="${sh.cols.length + 1}"`));
  assert.ok(html.includes(`width="${g.w}" height="${g.h}"`));
  for (const l of ['แผนงาน % รายเดือน', 'แผนงาน % สะสม', 'ผลงาน % รายเดือน', 'ผลงาน % สะสม', 'ช้ากว่าแผน 5.00%']) assert.ok(html.includes(l), l);
  assert.ok(!/ลงชื่อ|ลงนาม/.test(html), 'no signature');
  const x = R.sheetHtml({ sheet: { ...sh, rows: [{ ...sh.rows[0], name: '<img src=x onerror=alert(1)>' }] }, plan: 1, actual: 1 });
  assert.ok(!x.includes('<img src=x') && x.includes('&lt;img'), 'names escaped');
});
test('toBase64 matches Buffer base64', () => {
  const b = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255, 9]);
  for (let n = 0; n <= b.length; n++) assert.equal(toBase64(b.subarray(0, n)), Buffer.from(b.subarray(0, n)).toString('base64'));
});
test('profiles: photo must be a small JPEG/PNG/WebP data URL; only self or admin may edit', () => {
  assert.ok(R.validProfilePhoto('data:image/jpeg;base64,/9j/AA=='));
  for (const bad of ['data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 'data:image/png;base64,AA"><script>', `data:image/png;base64,${'A'.repeat(R.PROFILE_PHOTO_MAX)}`, 123, null]) assert.ok(!R.validProfilePhoto(bad), String(bad).slice(0, 30));
  assert.throws(() => R.cleanProfile({ email: 'x' }), /อีเมล/);
  assert.throws(() => R.cleanProfile({ email: 'a@b.co', photo: 'data:text/html;base64,AA' }), /รูป/);
  const c = R.cleanProfile({ email: ' A@B.co ', title: ' วศ.6 ', phone: '08x1-2<3>' });
  assert.deepEqual(c, { email: 'a@b.co', title: 'วศ.6', org: '', phone: '081-23' });
  assert.ok(!('photo' in c), 'photo omitted = keep');
  assert.equal(R.cleanProfile({ email: 'a@b.co', photo: '' }).photo, '');
  assert.ok(R.canEditProfile({ email: 'a@b.co' }, 'A@b.co'));
  assert.ok(!R.canEditProfile({ email: 'a@b.co' }, 'c@b.co'));
  assert.ok(R.canEditProfile({ email: 'z@b.co', isAdmin: true }, 'c@b.co'));
});
test('profiles: who can see whom', () => {
  const p = { id: 'P1', ownerEmail: 'sup@x.co', members: [{ email: 'con@x.co', role: 'contractor' }], team: [{ id: 'T1', email: 'help@x.co', role: 'helper', name: 'h' }] };
  const q = { id: 'P2', ownerEmail: 'other@x.co', members: [] };
  assert.equal(R.profileScope({ email: 'boss@x.co', isExec: true }, [p, q]), null);
  const s = R.profileScope({ email: 'con@x.co' }, [p, q]);
  assert.ok(R.inProfileScope(s, 'sup@x.co') && R.inProfileScope(s, 'help@x.co') && R.inProfileScope(s, 'con@x.co'));
  assert.ok(!R.inProfileScope(s, 'other@x.co'));
});
