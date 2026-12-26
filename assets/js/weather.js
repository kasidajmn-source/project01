// 1.0.37 สภาพอากาศอัตโนมัติสำหรับรายงานประจำวัน (แนวคิดจาก Raken) — ข้อมูลจาก Open-Meteo (ฟรี ไม่ต้องสมัคร)
// ส่งเฉพาะพิกัดหน้างานและวันที่ไปยัง open-meteo.com · ใช้เมื่อผู้ใช้กดปุ่มเท่านั้น
const API = 'https://api.open-meteo.com/v1/forecast';
const AQ = 'https://air-quality-api.open-meteo.com/v1/air-quality';

/** รหัสสภาพอากาศ WMO → ค่าของระบบ (clear | cloudy | rain | heavy | storm) */
export function wmoToKey(code) {
  const c = +code;
  if (c >= 95) return 'storm';
  if ([65, 67, 82, 86].includes(c)) return 'heavy';
  if ((c >= 51 && c <= 64) || c === 66 || c === 80 || c === 81) return 'rain';
  if ([0, 1].includes(c)) return 'clear';
  return 'cloudy';
}
const RANK = { clear: 0, cloudy: 1, rain: 2, heavy: 3, storm: 4 };
const worst = (codes) => codes.map(wmoToKey).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'clear');

/** "13.80,100.55" หรือข้อความที่มีพิกัด/ลิงก์ Google Maps (@13.8,100.5 หรือ q=13.8,100.5) → { lat, lon } */
export function parseGeo(text) {
  const m = /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/.exec(String(text || ''));
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 ? { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 } : null;
}

/** สภาพอากาศของวันหนึ่ง (เวลาไทย): ช่วงเช้า 06–12 · บ่าย 12–18 · กลางคืน 18–06 · ฝนรวม (มม.) · PM2.5 เฉลี่ยกลางวัน */
export async function dayWeather({ lat, lon }, date, { signal } = {}) {
  const q = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FBangkok&start_date=${date}&end_date=${date}`;
  const r = await fetch(`${API}?${q}&hourly=weather_code,precipitation`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`ดึงสภาพอากาศไม่สำเร็จ (${r.status}) — วันที่อาจเก่าเกิน 3 เดือนหรือเป็นวันในอนาคต`);
  const j = await r.json();
  const codes = j.hourly?.weather_code || [];
  const rain = j.hourly?.precipitation || [];
  if (!codes.length) throw new Error('ไม่มีข้อมูลสภาพอากาศของวันนี้');
  const pick = (a, b) => codes.slice(a, b).filter((x) => x != null);
  const out = { am: worst(pick(6, 12)), pm: worst(pick(12, 18)), night: worst([...pick(18, 24), ...pick(0, 6)]), rainMm: Math.round(rain.reduce((s, x) => s + (+x || 0), 0) * 10) / 10, pm25: '' };
  try {
    const a = await fetch(`${AQ}?${q}&hourly=pm2_5`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (a.ok) {
      const v = ((await a.json()).hourly?.pm2_5 || []).slice(8, 18).filter((x) => x != null);
      if (v.length) out.pm25 = Math.round(v.reduce((s, x) => s + x, 0) / v.length);
    }
  } catch { /* ไม่มีข้อมูลฝุ่น — ข้าม */ }
  return out;
}

/** พิกัดปัจจุบันของเครื่อง (ต้องอนุญาตตำแหน่ง) */
export function hereGeo() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) { rej(new Error('เบราว์เซอร์นี้หาตำแหน่งไม่ได้ — ใส่พิกัดเอง')); return; }
    navigator.geolocation.getCurrentPosition((p) => res({ lat: Math.round(p.coords.latitude * 1e5) / 1e5, lon: Math.round(p.coords.longitude * 1e5) / 1e5 }),
      () => rej(new Error('ไม่ได้อนุญาตให้ใช้ตำแหน่ง — ใส่พิกัดเอง หรือวางลิงก์ Google Maps')), { timeout: 15000, maximumAge: 600000 });
  });
}

const RISK_NOTE = { storm: 'ระวังพายุฝนฟ้าคะนอง — งดงานที่สูง/งานยก ตรวจนั่งร้านและไฟฟ้าชั่วคราว', heavy: 'ฝนตกหนัก — วางแผนงานเทคอนกรีต/งานดิน และเตรียมสูบน้ำ', rain: 'มีโอกาสฝนตก — เตรียมผ้าใบคลุมวัสดุและงานเทคอนกรีต' };
/** 1.0.38 พยากรณ์อากาศหน้างาน 3 วัน (วันนี้ + 2 วัน) — เก็บไว้ 30 นาทีต่อพิกัด */
const inflight = new Map(); // 1.0.46 เปิดหน้าภาพรวมซ้อนกันเร็วๆ → ใช้คำขอเดียวกัน (ไม่ยิงซ้ำ)
export async function forecast({ lat, lon }, { signal } = {}) {
  const key = `pt.wx:${lat},${lon}`;
  try { const c = JSON.parse(sessionStorage.getItem(key) || 'null'); if (c && Date.now() - c.at < 30 * 60000) return c.v; } catch { /* ไม่มีที่เก็บ */ }
  if (inflight.has(key)) {
    try { return await inflight.get(key); } catch (e) {
      // คำขอที่ใช้ร่วมถูกยกเลิกโดยหน้าก่อนหน้า → ขอใหม่ให้หน้านี้
      if (e?.name !== 'AbortError' || signal?.aborted) throw e;
    }
  }
  const job = fetchForecast(key, lat, lon, signal).finally(() => { if (inflight.get(key) === job) inflight.delete(key); });
  inflight.set(key, job);
  return job;
}
async function fetchForecast(key, lat, lon, signal) {
  const q = `latitude=${lat}&longitude=${lon}&timezone=Asia%2FBangkok&forecast_days=3&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max`;
  const r = await fetch(`${API}?${q}`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error(`ดึงพยากรณ์อากาศไม่สำเร็จ (${r.status})`);
  const j = await r.json();
  const d = j.daily || {};
  const days = (d.time || []).map((date, i) => {
    const key2 = wmoToKey(d.weather_code?.[i]);
    const prob = d.precipitation_probability_max?.[i];
    return { date, key: key2, tmax: Math.round(d.temperature_2m_max?.[i]), tmin: Math.round(d.temperature_2m_min?.[i]), rain: Math.round((+d.precipitation_sum?.[i] || 0) * 10) / 10, prob: prob == null ? null : Math.round(prob), note: RISK_NOTE[key2] && (prob == null || prob >= 50) ? RISK_NOTE[key2] : '' };
  });
  const v = { now: j.current ? { temp: Math.round(j.current.temperature_2m), key: wmoToKey(j.current.weather_code) } : null, days };
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), v })); } catch { /* ไม่มีที่เก็บ */ }
  return v;
}
