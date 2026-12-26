// 1.0.37 พูดแทนพิมพ์ (แนวคิดจาก Raken voice-to-text) — ปุ่มไมโครโฟนที่ช่องข้อความยาว ใช้ระบบแปลงเสียงของเบราว์เซอร์ (ภาษาไทย)
// โหลดเฉพาะเบราว์เซอร์ที่รองรับ (Chrome/Edge/Safari) · ปิดได้ที่ ตั้งค่า › การแสดงผล
import { icon, toast } from './ui.js';

const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const OFF = 'pt.dict.off';
const SEEN = 'pt.dict.seen';
let cur = null; // { rec, ta, btn, live }

export const supported = () => !!SR;
export const enabled = () => { try { return !!SR && localStorage.getItem(OFF) !== '1'; } catch { return !!SR; } };
export function setEnabled(on) {
  try { on ? localStorage.removeItem(OFF) : localStorage.setItem(OFF, '1'); } catch { /* ไม่มีที่เก็บ */ }
  document.querySelectorAll('.dict-btn').forEach((b) => { b.hidden = !on; });
  if (on) scan(document.body);
}

const usable = (ta) => !ta.readOnly && !ta.disabled && !ta.hidden && !ta.dataset.dict && !ta.closest('[data-nodict]');

function scan(root) {
  if (!enabled() || !root?.querySelectorAll) return;
  const list = root.matches?.('textarea') ? [root] : root.querySelectorAll('textarea');
  for (const ta of list) {
    if (!usable(ta)) continue;
    ta.dataset.dict = '1';
    const wrap = document.createElement('div');
    wrap.className = 'dict-wrap';
    // 1.0.41 ย้ายช่องเข้ากรอบแล้วโฟกัส/ตำแหน่งเคอร์เซอร์หาย (ช่องที่โฟกัสอัตโนมัติ/เริ่มพิมพ์แล้ว พิมพ์ไม่ติด) → คืนให้
    const had = document.activeElement === ta;
    const s0 = had ? [ta.selectionStart, ta.selectionEnd] : null;
    ta.replaceWith(wrap);
    wrap.append(ta);
    if (had) { try { ta.focus({ preventScroll: true }); ta.setSelectionRange(s0[0], s0[1]); } catch { /* ไม่รองรับ */ } }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dict-btn';
    btn.setAttribute('aria-pressed', 'false');
    const name = ta.getAttribute('aria-label') || ta.closest('label')?.querySelector('span')?.textContent?.trim() || 'ข้อความ';
    btn.setAttribute('aria-label', `พูดแทนพิมพ์: ${name}`);
    btn.title = 'พูดแทนพิมพ์ (ภาษาไทย) — กดอีกครั้งเพื่อหยุด';
    btn.innerHTML = icon('mic');
    wrap.append(btn);
    btn.addEventListener('click', (e) => { e.preventDefault(); toggle(ta, btn); });
  }
}

function insert(ta, text) {
  text = text.trim();
  if (!text) return;
  const v = ta.value;
  const a = ta.selectionStart ?? v.length;
  const b = ta.selectionEnd ?? v.length;
  const before = v.slice(0, a);
  const sep = before && !/\s$/.test(before) ? ' ' : '';
  let add = sep + text;
  const max = +ta.getAttribute('maxlength') || 0;
  if (max && v.length - (b - a) + add.length > max) add = add.slice(0, Math.max(0, max - (v.length - (b - a))));
  ta.value = before + add + v.slice(b);
  const pos = a + add.length;
  try { ta.setSelectionRange(pos, pos); } catch { /* ไม่รองรับ */ }
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

export function stop() {
  if (!cur) return;
  const c = cur; cur = null;
  try { c.rec.stop(); } catch { /* หยุดแล้ว */ }
  c.btn.setAttribute('aria-pressed', 'false');
  c.btn.classList.remove('on');
  c.live?.remove();
}

function toggle(ta, btn) {
  if (cur && cur.ta === ta) { stop(); return; }
  stop();
  let rec;
  try { rec = new SR(); } catch { toast('เบราว์เซอร์นี้ใช้พูดแทนพิมพ์ไม่ได้', 'bad'); return; }
  rec.lang = 'th-TH';
  rec.continuous = true;
  rec.interimResults = true;
  const live = document.createElement('div');
  live.className = 'dict-live';
  live.setAttribute('aria-live', 'polite');
  live.textContent = 'กำลังฟัง… พูดได้เลย';
  btn.closest('.dict-wrap').append(live);
  cur = { rec, ta, btn, live };
  btn.setAttribute('aria-pressed', 'true');
  btn.classList.add('on');
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) insert(ta, r[0].transcript); else interim += r[0].transcript;
    }
    if (cur?.rec === rec) live.textContent = interim ? `“${interim}”` : 'กำลังฟัง… (กดไมค์อีกครั้งเพื่อหยุด)';
  };
  rec.onerror = (e) => {
    const m = { 'not-allowed': 'ไม่ได้อนุญาตให้ใช้ไมโครโฟน — กดรูปแม่กุญแจข้างที่อยู่เว็บ แล้วอนุญาตไมโครโฟน', 'service-not-allowed': 'ไม่ได้อนุญาตให้ใช้ไมโครโฟน', 'no-speech': 'ไม่ได้ยินเสียง — ลองพูดใกล้ไมค์อีกครั้ง', network: 'พูดแทนพิมพ์ต้องต่ออินเทอร์เน็ต', 'audio-capture': 'ไม่พบไมโครโฟนในเครื่องนี้', 'language-not-supported': 'เบราว์เซอร์นี้ยังไม่รองรับภาษาไทยสำหรับพูดแทนพิมพ์' }[e.error];
    if (m) toast(m, 'bad', 6000);
  };
  rec.onend = () => { if (cur?.rec === rec) stop(); };
  try {
    rec.start();
    ta.focus({ preventScroll: true });
    let seen = false;
    try { seen = localStorage.getItem(SEEN) === '1'; localStorage.setItem(SEEN, '1'); } catch { /* ไม่มีที่เก็บ */ }
    if (!seen) toast('พูดแทนพิมพ์: เบราว์เซอร์ส่งเสียงไปแปลงเป็นข้อความที่บริการของผู้ผลิตเบราว์เซอร์ (เช่น Google/Apple) — ตรวจข้อความก่อนบันทึกทุกครั้ง', 'info', 8000);
  } catch { stop(); toast('เริ่มพูดแทนพิมพ์ไม่ได้ — ลองใหม่อีกครั้ง', 'bad'); }
}

let started = false;
export function init() {
  if (started || !SR) return;
  started = true;
  // 1.0.41 ติดปุ่มทันทีในรอบเดียวกับที่ช่องถูกเพิ่ม (เดิมรอเฟรมถัดไป — ถ้าเริ่มพิมพ์ก่อน ข้อความแรกหาย)
  new MutationObserver((muts) => {
    if (!enabled()) return;
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1 && n.isConnected && !n.classList?.contains('dict-wrap') && (n.tagName === 'TEXTAREA' || n.querySelector?.('textarea'))) scan(n);
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('hashchange', stop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  scan(document.body);
}
