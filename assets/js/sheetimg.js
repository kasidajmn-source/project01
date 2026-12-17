// 1.0.28 วาดภาพ "แผนงานเทียบผลงาน" (แถบแผน/ผลงาน + เส้น S-Curve ทับตาราง แบบ F-04-03-07) เป็นไฟล์ PNG ด้วย JavaScript ล้วน
// ใช้ได้ทั้งในเบราว์เซอร์และใน Code.gs (คัดลอกด้วย tools/sync-rules.mjs เป็น PTSheet) — เซิร์ฟเวอร์จึงแนบภาพแบบเดียวกันในอีเมลอัตโนมัติได้
// ภาพมีเฉพาะส่วนกราฟ (ไม่มีตัวอักษรไทย) — ชื่อรายการ เดือน และตัวเลขสรุปอยู่ในตาราง HTML รอบภาพ ซึ่งจัดช่องให้ตรงกับภาพ
// ไม่ import ไฟล์อื่น

// ---------- PNG (RGB 8 บิต · zlib/deflate แบบ Huffman คงที่ + LZ77) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf, start, end) { let c = 0xFFFFFFFF; for (let i = start; i < end; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function adler32(buf) { let a = 1, b = 0; for (let i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521; } return ((b << 16) | a) >>> 0; }

/** เขียนบิต (LSB ก่อน ตามมาตรฐาน deflate) */
function BitWriter(cap) {
  let out = new Uint8Array(cap), pos = 0, bit = 0, cur = 0;
  const grow = () => { const n = new Uint8Array(out.length * 2); n.set(out); out = n; };
  return {
    bits(v, n) { for (let i = 0; i < n; i++) { cur |= ((v >>> i) & 1) << bit; if (++bit === 8) { if (pos >= out.length) grow(); out[pos++] = cur; cur = 0; bit = 0; } } },
    /** รหัส Huffman เขียนบิตสูงก่อน */
    rev(code, n) { for (let i = n - 1; i >= 0; i--) { cur |= ((code >>> i) & 1) << bit; if (++bit === 8) { if (pos >= out.length) grow(); out[pos++] = cur; cur = 0; bit = 0; } } },
    done() { if (bit) { if (pos >= out.length) grow(); out[pos++] = cur; } return out.subarray(0, pos); },
  };
}
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
function litCode(w, v) {
  if (v < 144) w.rev(0x30 + v, 8);
  else if (v < 256) w.rev(0x190 + v - 144, 9);
  else if (v < 280) w.rev(v - 256, 7);
  else w.rev(0xC0 + v - 280, 8);
}
/** deflate บล็อกเดียว Huffman คงที่ · หาคำซ้ำด้วยตารางแฮช 3 ไบต์ (ภาพกราฟพื้นขาวบีบได้ดีมาก) */
export function deflate(data) {
  const w = BitWriter(Math.max(1024, data.length >> 2));
  w.bits(1, 1); w.bits(1, 2);
  const HB = 15, head = new Int32Array(1 << HB).fill(-1), prev = new Int32Array(data.length);
  const hash = (i) => (((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & ((1 << HB) - 1));
  const n = data.length;
  let i = 0;
  while (i < n) {
    let best = 0, dist = 0;
    if (i + 2 < n) {
      const h = hash(i);
      let j = head[h], tries = 0;
      while (j >= 0 && i - j <= 32768 && tries++ < 24) {
        if (data[j + best] === data[i + best]) {
          let l = 0;
          while (l < 258 && i + l < n && data[j + l] === data[i + l]) l++;
          if (l > best) { best = l; dist = i - j; if (l === 258) break; }
        }
        j = prev[j];
      }
      prev[i] = head[h]; head[h] = i;
    }
    if (best >= 3) {
      let li = 0; while (li < 28 && LEN_BASE[li + 1] <= best) li++;
      litCode(w, 257 + li); if (LEN_EXTRA[li]) w.bits(best - LEN_BASE[li], LEN_EXTRA[li]);
      let di = 0; while (di < 29 && DIST_BASE[di + 1] <= dist) di++;
      w.rev(di, 5); if (DIST_EXTRA[di]) w.bits(dist - DIST_BASE[di], DIST_EXTRA[di]);
      // ลงตารางแฮชตำแหน่งที่ข้าม (บางส่วน — พอสำหรับภาพกราฟ)
      for (let k = 1; k < best; k += k < 8 ? 1 : 16) if (i + k + 2 < n) { const h2 = hash(i + k); prev[i + k] = head[h2]; head[h2] = i + k; }
      i += best;
    } else { litCode(w, data[i]); i++; }
  }
  litCode(w, 256);
  return w.done();
}
function chunk(type, body) {
  const out = new Uint8Array(12 + body.length);
  const len = body.length;
  out[0] = len >>> 24; out[1] = (len >>> 16) & 255; out[2] = (len >>> 8) & 255; out[3] = len & 255;
  for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
  out.set(body, 8);
  const c = crc32(out, 4, 8 + len);
  out[8 + len] = c >>> 24; out[9 + len] = (c >>> 16) & 255; out[10 + len] = (c >>> 8) & 255; out[11 + len] = c & 255;
  return out;
}
/** RGB (Uint8Array w×h×3) → ไฟล์ PNG (Uint8Array) · ตัวกรองแถวเลือกระหว่าง None/Sub/Up ที่ผลรวมน้อยสุด */
export function encodePng(rgb, w, h) {
  const stride = w * 3, raw = new Uint8Array((stride + 1) * h);
  const cand = [new Uint8Array(stride), new Uint8Array(stride), new Uint8Array(stride)];
  for (let y = 0; y < h; y++) {
    const row = y * stride, up = row - stride;
    let best = 0, bestSum = Infinity;
    for (let f = 0; f < 3; f++) {
      const c = cand[f];
      let s = 0;
      for (let x = 0; x < stride; x++) {
        const v = rgb[row + x];
        const p = f === 0 ? 0 : f === 1 ? (x >= 3 ? rgb[row + x - 3] : 0) : (y ? rgb[up + x] : 0);
        const o = (v - p) & 255;
        c[x] = o; s += o < 128 ? o : 256 - o;
      }
      if (s < bestSum) { bestSum = s; best = f; }
    }
    raw[y * (stride + 1)] = best === 0 ? 0 : best === 1 ? 1 : 2;
    raw.set(cand[best], y * (stride + 1) + 1);
  }
  const z = deflate(raw);
  const zl = new Uint8Array(z.length + 6);
  zl[0] = 0x78; zl[1] = 0x01; zl.set(z, 2);
  const ad = adler32(raw);
  zl[z.length + 2] = ad >>> 24; zl[z.length + 3] = (ad >>> 16) & 255; zl[z.length + 4] = (ad >>> 8) & 255; zl[z.length + 5] = ad & 255;
  const ihdr = new Uint8Array([w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255, h >>> 24, (h >>> 16) & 255, (h >>> 8) & 255, h & 255, 8, 2, 0, 0, 0]);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zl), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- ผืนวาด (วาดที่ความละเอียด 2 เท่าแล้วย่อ → เส้นเรียบ) ----------
const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
function Canvas(w, h, S) {
  const W = w * S, H = h * S, px = new Uint8Array(W * H * 3).fill(255);
  const set = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 3; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; };
  const api = {
    W, H, S,
    rect(x0, y0, x1, y1, col) { const c = hex(col); const a = Math.round(x0 * S), b = Math.round(y0 * S), e = Math.round(x1 * S), f = Math.round(y1 * S); for (let y = Math.max(0, b); y < Math.min(H, f); y++) for (let x = Math.max(0, a); x < Math.min(W, e); x++) set(x, y, c); },
    /** เส้นหนา: ประทับวงกลมตามแนวเส้น (dash = [ยาว, ว่าง] หน่วยจุดภาพ) */
    line(x0, y0, x1, y1, width, col, dash) {
      const c = hex(col), r = Math.max(0.5, (width * S) / 2), ax = x0 * S, ay = y0 * S, bx = x1 * S, by = y1 * S;
      const len = Math.hypot(bx - ax, by - ay), steps = Math.max(1, Math.ceil(len / Math.max(1, r * 0.5)));
      const ri = Math.ceil(r);
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        if (dash) { const d = (t * len) / S % (dash[0] + dash[1]); if (d > dash[0]) continue; }
        const cx = ax + (bx - ax) * t, cy = ay + (by - ay) * t;
        for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) if (dx * dx + dy * dy <= r * r) set(Math.round(cx + dx), Math.round(cy + dy), c);
      }
    },
    dot(x, y, rad, col) { const c = hex(col), r = rad * S, ri = Math.ceil(r), cx = x * S, cy = y * S; for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) if (dx * dx + dy * dy <= r * r) set(Math.round(cx + dx), Math.round(cy + dy), c); },
    /** ตัวเลข 0–9 และ % (ฟอนต์ 3×5 ขยาย) — ใช้กับสเกล 0–100 */
    text(str, x, y, size, col, align = 'left') {
      const c = hex(col), u = Math.max(1, Math.round((size * S) / 5));
      const wch = (ch) => (FONT[ch] ? 4 : 2) * u;
      let tw = 0; for (const ch of String(str)) tw += wch(ch);
      let cx = Math.round(x * S) - (align === 'right' ? tw : align === 'center' ? tw / 2 : 0);
      const cy = Math.round(y * S) - Math.round((5 * u) / 2);
      for (const ch of String(str)) {
        const g = FONT[ch];
        if (g) for (let r = 0; r < 5; r++) for (let q = 0; q < 3; q++) if (g[r] & (4 >> q)) for (let yy = 0; yy < u; yy++) for (let xx = 0; xx < u; xx++) set(cx + q * u + xx, cy + r * u + yy, c);
        cx += wch(ch);
      }
    },
    /** ย่อลงเหลือ res เท่าของขนาดจริง (เฉลี่ย k×k จุด, k = S/res) → RGB ขนาด (w·res)×(h·res) */
    pixels(res = 1) {
      const k = S / res;
      if (k === 1) return px;
      const ow = w * res, oh = h * res, out = new Uint8Array(ow * oh * 3), n = k * k;
      for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
        let r = 0, g = 0, b = 0;
        for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) { const i = ((y * k + yy) * W + x * k + xx) * 3; r += px[i]; g += px[i + 1]; b += px[i + 2]; }
        const o = (y * ow + x) * 3; out[o] = (r / n + 0.5) | 0; out[o + 1] = (g / n + 0.5) | 0; out[o + 2] = (b / n + 0.5) | 0;
      }
      return out;
    },
  };
  return api;
}
const FONT = { 0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [7, 1, 7, 4, 7], 3: [7, 1, 7, 1, 7], 4: [5, 5, 7, 1, 1], 5: [7, 4, 7, 1, 7], 6: [7, 4, 7, 5, 7], 7: [7, 1, 2, 2, 2], 8: [7, 5, 7, 5, 7], 9: [7, 5, 7, 1, 7], '%': [5, 1, 2, 4, 5] };

const dnum = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000;

/**
 * ขนาดช่องของภาพตามข้อมูลแผ่น (sheet จาก PTCalc.weeklyCurve) — ใช้ทั้งตอนวาดภาพและตอนสร้างตาราง HTML รอบภาพ
 * width = ความกว้างพื้นที่ช่องเดือน (px) · คืน { colW, scaleW, rowH, w, h }
 */
export function sheetGeom(sheet, width = 300) {
  const n = Math.max(1, sheet.cols.length);
  const colW = Math.max(3, Math.floor(width / n));
  const rows = Math.max(1, sheet.rows.length);
  const rowH = Math.max(22, Math.ceil(230 / rows)); // รายการน้อย → แถวสูงขึ้น (พื้นที่ S-Curve ไม่เตี้ยเกินไป เหมือนแบบฟอร์มแผนงาน)
  return { colW, scaleW: 22, rowH, w: 22 + colW * n, h: rowH * rows };
}

/**
 * วาดภาพแผ่นแผนงานเทียบผลงาน → PNG (Uint8Array)
 * แถบเทาเข้ม (บน) = ช่วงเวลาตามแผน · แถบน้ำเงิน (ล่าง) = ผลงานที่ทำได้ · เส้นแดง = แผนงานสะสม · เส้นน้ำเงิน = ผลงานสะสม · แถบเหลือง/เส้นส้ม = วันที่รายงาน
 */
export function sheetPng(sheet, geom = null) {
  // ใช้ขนาดช่องที่ส่งมากับรูปในอีเมล (R.sheetGeom) — ตาราง HTML รอบภาพตรงกันพอดี
  const g = geom && geom.colW ? geom : sheetGeom(sheet);
  // วาดละเอียด 4 เท่า แล้วย่อเหลือ 2 เท่าของขนาดที่แสดง (คมบนจอความละเอียดสูง/มือถือ)
  const S = 4, RES = 2;
  const cv = Canvas(g.w, g.h, S);
  const cols = sheet.cols, n = cols.length, x0 = g.scaleW;
  const xOf = (iso) => {
    if (!iso) return null;
    const d = dnum(iso);
    for (let i = 0; i < n; i++) {
      const a = dnum(cols[i].start), b = dnum(cols[i].end) + 1;
      if (d < a) return x0 + i * g.colW;
      if (d < b) return x0 + (i + (d - a) / (b - a)) * g.colW;
    }
    return x0 + n * g.colW;
  };
  const xEnd = (iso) => (iso ? xOf(iso) + Math.max(1, g.colW / Math.max(1, dnum(cols[0].end) - dnum(cols[0].start) + 1)) : null);
  // พื้นช่องวันที่รายงาน
  const ti = cols.findIndex((c) => c.now);
  if (ti >= 0) cv.rect(x0 + ti * g.colW, 0, x0 + (ti + 1) * g.colW, g.h, '#FFF6D6');
  // เส้นตาราง: ช่องย่อย (จาง) · ต้นเดือน (เข้มกว่า) · แถว
  for (let i = 0; i <= n; i++) cv.rect(x0 + i * g.colW - 0.25, 0, x0 + i * g.colW + 0.25, g.h, i === n || (cols[i] && cols[i].first) ? '#B9C0CC' : '#E3E6EC');
  for (let r = 0; r <= sheet.rows.length; r++) cv.rect(x0, r * g.rowH - 0.25, g.w, r * g.rowH + 0.25, '#D5DAE2');
  cv.rect(0, 0, 0.5, g.h, '#B9C0CC');
  // สเกล 0–100 (ซ้าย) + เส้นแนวนอนจาง ๆ ทุก 20%
  for (let v = 0; v <= 100; v += 20) {
    const y = Math.min(g.h - 5, Math.max(5, g.h * (1 - v / 100)));
    cv.text(String(v), g.scaleW - 2, y, 7, '#5B6577', 'right');
  }
  // แถบของแต่ละแถว
  // แถบเตี้ยตรงกลางแถว (แบบฟอร์มแผนงาน): บน = แผน · ล่าง = ผลงาน
  const bh = Math.max(3, Math.min(7, Math.floor((g.rowH - 8) / 2)));
  sheet.rows.forEach((r, k) => {
    const mid = k * g.rowH + g.rowH / 2;
    if (r.a && r.b) { const a = xOf(r.a), b = xEnd(r.b); cv.rect(a, mid - bh - 1, Math.max(a + 1, b), mid - 1, '#3D4A63'); }
    if (r.a && r.ae) { const a = xOf(r.a), b = xEnd(r.ae); cv.rect(a, mid + 1, Math.max(a + 1, b), mid + 1 + bh, '#2F6DB5'); }
  });
  // เส้น S-Curve ทับตาราง (ค่าสะสมที่ปลายแต่ละช่อง)
  const yOf = (v) => g.h * (1 - Math.min(100, Math.max(0, +v || 0)) / 100);
  const plan = [[x0, g.h]].concat(sheet.planCum.map((v, i) => [x0 + (i + 1) * g.colW, yOf(v)]));
  for (let i = 1; i < plan.length; i++) cv.line(plan[i - 1][0], plan[i - 1][1], plan[i][0], plan[i][1], 1.6, '#C0392B');
  const act = [[x0, g.h]];
  sheet.actCum.forEach((v, i) => {
    if (v == null) return;
    const c = cols[i];
    const x = c.now ? xEnd(sheet.today) : x0 + (i + 1) * g.colW;
    act.push([x, yOf(v)]);
  });
  if (act.length > 1) {
    for (let i = 1; i < act.length; i++) cv.line(act[i - 1][0], act[i - 1][1], act[i][0], act[i][1], 2.4, '#1D4F91');
    const e = act[act.length - 1];
    cv.dot(e[0], e[1], 3, '#1D4F91');
  }
  if (ti >= 0) { const tx = xEnd(sheet.today); cv.line(tx, 0, tx, g.h, 1, '#E8590C', [3, 2]); }
  return { png: encodePng(cv.pixels(RES), g.w * RES, g.h * RES), w: g.w * RES, h: g.h * RES, geom: g };
}

/** Uint8Array → base64 (ใช้ในเบราว์เซอร์ทำ data URL) */
export function toBase64(bytes) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    s += A[a >> 2] + A[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? A[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < bytes.length ? A[c & 63] : '=');
  }
  return s;
}
