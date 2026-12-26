// 1.0.45 รูปหน้างาน: ประทับวันเวลาที่ถ่าย + โครงการลงบนรูป (แบบแอปกล้องประทับเวลาที่ช่างนิยมใช้)
// และย่อรูปจากกล้องมือถือ (4–8 MB) ให้ด้านยาวไม่เกิน 2560 px ก่อนส่ง — ส่งเร็วขึ้นมากบนเน็ตมือถือ
// เวลาที่ประทับ: วันเวลาถ่ายในรูป (EXIF) → ถ้าไม่มีแต่เพิ่งถ่าย ใช้เวลาไฟล์ → นอกนั้นบอกว่า "ไฟล์ลงวันที่"
import { conf, saveConf } from './config.js';

export const STAMP_MAX = 2560;
// conf.photoStamp: (ไม่ได้ตั้ง)/true = ประทับ · 'gps' = ประทับ + พิกัดจากรูป (1.0.46) · false = ไม่ประทับ
export function stampOn() { return conf.photoStamp !== false && conf.photoStamp !== 'off'; }
export function stampGps() { return conf.photoStamp === 'gps'; }
export function stampMode() { return !stampOn() ? 'off' : stampGps() ? 'gps' : 'on'; }
export function setStampOn(v) { conf.photoStamp = v === 'gps' ? 'gps' : v === 'off' ? false : !!v; saveConf(); }

const TZ = 'Asia/Bangkok';
const fDate = new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const fTime = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
export function stampTime(ms) { const d = new Date(ms); return `${fDate.format(d)} ${fTime.format(d)} น.`; }

/** วันเวลาถ่ายจาก EXIF (DateTimeOriginal/DateTime) ของ JPEG → ms (ตีความเป็นเวลาไทย) หรือ 0 */
export function exifTime(buf) { return exifInfo(buf).time; }
/** 1.0.46 { time, lat, lon } จาก EXIF — ไม่มี = 0 / null */
export function exifInfo(buf) {
  const out = { time: 0, lat: null, lon: null };
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xFFD8) return 0;
    let o = 2;
    while (o + 4 < v.byteLength) {
      const mk = v.getUint16(o);
      const len = v.getUint16(o + 2);
      if (mk === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) { // "Exif"
        const t = o + 10; // TIFF header
        const le = v.getUint16(t) === 0x4949;
        const u16 = (p) => v.getUint16(p, le);
        const u32 = (p) => v.getUint32(p, le);
        const str = (p, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(p + i); if (!c) break; s += String.fromCharCode(c); } return s; };
        const ifd = (p, want) => {
          const n = u16(p);
          const out = {};
          for (let i = 0; i < n; i++) {
            const e = p + 2 + i * 12;
            const tag = u16(e);
            if (!want.includes(tag)) continue;
            out[tag] = tag === 0x8769 || tag === 0x8825 ? u32(e + 8) : str(t + u32(e + 8), 19);
          }
          return out;
        };
        const i0 = ifd(t + u32(t + 4), [0x0132, 0x8769, 0x8825]);
        const ex = i0[0x8769] ? ifd(t + i0[0x8769], [0x9003, 0x9004]) : {};
        const s = ex[0x9003] || ex[0x9004] || i0[0x0132] || '';
        const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
        if (m && m[1] !== '0000') { const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5], +m[6]); if (Number.isFinite(ms)) out.time = ms; } // เวลาในกล้อง = เวลาไทย
        // พิกัด GPS (IFD 0x8825): 1/3 = N|S/E|W · 2/4 = องศา นาที วินาที (RATIONAL × 3)
        if (i0[0x8825]) {
          const g = t + i0[0x8825];
          const n = u16(g);
          const tag = {};
          for (let i = 0; i < n; i++) {
            const e = g + 2 + i * 12;
            const k = u16(e);
            if (k === 1 || k === 3) tag[k] = String.fromCharCode(v.getUint8(e + 8));
            else if (k === 2 || k === 4) { const o = t + u32(e + 8); const r = (j) => { const den = u32(o + j * 8 + 4); return den ? u32(o + j * 8) / den : 0; }; tag[k] = r(0) + r(1) / 60 + r(2) / 3600; }
          }
          if (Number.isFinite(tag[2]) && Number.isFinite(tag[4]) && (tag[2] || tag[4])) {
            out.lat = tag[1] === 'S' ? -tag[2] : tag[2];
            out.lon = tag[3] === 'W' ? -tag[4] : tag[4];
            if (Math.abs(out.lat) > 90 || Math.abs(out.lon) > 180) { out.lat = null; out.lon = null; }
          }
        }
        return out;
      }
      if ((mk & 0xFF00) !== 0xFF00 || mk === 0xFFDA) break;
      o += 2 + len;
    }
  } catch { /* ไม่มี EXIF */ }
  return out;
}

/** ข้อความบรรทัดแรก: "ถ่ายเมื่อ …" หรือ "ไฟล์ลงวันที่ …" */
export function whenLine(exifMs, lastModified, now = Date.now()) {
  if (exifMs && exifMs < now + 864e5 && exifMs > now - 5 * 365 * 864e5) return `ถ่ายเมื่อ ${stampTime(exifMs)}`;
  if (lastModified && Math.abs(now - lastModified) < 15 * 60e3) return `ถ่ายเมื่อ ${stampTime(lastModified)}`;
  return `ไฟล์ลงวันที่ ${stampTime(lastModified || now)}`;
}

function loadImg(url) {
  return new Promise((res, rej) => { const im = new Image(); im.decoding = 'async'; im.onload = () => res(im); im.onerror = () => rej(new Error('เปิดรูปไม่ได้')); im.src = url; });
}
function fit(g, s, w) {
  if (g.measureText(s).width <= w) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(`${s.slice(0, mid)}…`).width <= w) lo = mid; else hi = mid - 1; }
  return `${s.slice(0, lo)}…`;
}

/**
 * เตรียมรูปหน้างานก่อนส่ง: ย่อ + (ถ้าเปิด) ประทับ lines ใต้บรรทัดวันเวลา
 * คืน File ใหม่ (JPEG) หรือไฟล์เดิมถ้าไม่ใช่รูป/เปิดไม่ได้/ไม่ต้องทำอะไร
 */
export async function prepSitePhoto(file, { lines = [], stamp = stampOn(), gpsOn = stampGps(), max = STAMP_MAX } = {}) {
  if (!file || !/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || '')) return file;
  if (file._stamped) return file;
  const url = URL.createObjectURL(file);
  try {
    const im = await loadImg(url);
    const W0 = im.naturalWidth || 1, H0 = im.naturalHeight || 1;
    const s = Math.min(1, max / Math.max(W0, H0));
    // รูปเล็กมาก (ไอคอน/ภาพตัดเล็ก) แถบข้อความจะบังทั้งรูป → ไม่ประทับ
    if (Math.min(W0, H0) * s < 240) stamp = false;
    if (!stamp && s === 1 && file.size < 1.5 * 1048576) return file;
    let exif = 0;
    let gps = null;
    if (stamp && /jpe?g/i.test(file.type)) {
      const info = exifInfo(await file.slice(0, 256 * 1024).arrayBuffer());
      exif = info.time;
      if (gpsOn && info.lat != null) gps = `พิกัด ${info.lat.toFixed(5)}, ${info.lon.toFixed(5)}`;
    }
    const W = Math.max(1, Math.round(W0 * s)), H = Math.max(1, Math.round(H0 * s));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.drawImage(im, 0, 0, W, H);
    if (stamp) {
      const all = [whenLine(exif, file.lastModified) + (gps ? ` · ${gps}` : ''), ...lines.map((x) => String(x || '').trim()).filter(Boolean)].slice(0, 4);
      const fs = Math.max(14, Math.round(Math.min(W, H) * 0.034));
      const pad = Math.round(fs * 0.6), lh = Math.round(fs * 1.35);
      const fam = getComputedStyle(document.body).fontFamily || 'sans-serif';
      const bh = pad * 2 + lh * all.length;
      g.fillStyle = 'rgba(0,0,0,.58)';
      g.fillRect(0, H - bh, W, bh);
      g.textBaseline = 'middle';
      all.forEach((t, i) => {
        g.font = `${i ? 400 : 700} ${i ? Math.round(fs * 0.9) : fs}px ${fam}`;
        g.fillStyle = i ? 'rgba(255,255,255,.92)' : '#fff';
        g.fillText(fit(g, t, W - pad * 2), pad, H - bh + pad + lh * i + lh / 2);
      });
    }
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    if (!blob) return file;
    const out = new File([blob], String(file.name || 'photo').replace(/\.[a-z0-9]+$/i, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified || Date.now() });
    try { Object.defineProperty(out, '_stamped', { value: true }); } catch { /* ignore */ }
    return out;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
