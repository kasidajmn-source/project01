// 1.0.38 ดึงลงเพื่อรีเฟรช (แบบแอปมือถือทั่วไป) — เฉพาะจอสัมผัส · ใช้กับระบบที่มีหลังบ้าน (Google/SharePoint/OneDrive)
import { store } from './store.js';
import { toast, icon } from './ui.js';

const TH = 72; // ระยะดึงที่ต้องถึง (px)
export function initPull() {
  if (!matchMedia('(pointer: coarse)').matches || document.documentElement.dataset.pull) return;
  document.documentElement.dataset.pull = '1';
  const ind = document.createElement('div');
  ind.className = 'pull-ind';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = icon('refresh');
  document.body.append(ind);
  let y0 = null, dy = 0, busy = false;
  const blocked = (t) => !!(t.closest?.('input, textarea, select, canvas, .modal-wrap, .sb-board, .hm-wrap, .table-wrap, .lb-wrap, .pta, [data-nopull]')) || document.querySelector('.modal-wrap, .lb-wrap, .pta');
  addEventListener('touchstart', (e) => {
    if (busy || !store.cloud || window.scrollY > 0 || e.touches.length !== 1 || blocked(e.target)) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0 || window.scrollY > 0) { ind.style.transform = ''; ind.classList.remove('on', 'ready'); return; }
    const d = Math.min(dy, TH * 1.6);
    ind.classList.add('on');
    ind.classList.toggle('ready', dy >= TH);
    ind.style.transform = `translate(-50%, ${Math.round(d * 0.6)}px) rotate(${Math.round(d * 3)}deg)`;
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (y0 == null) return;
    const go = dy >= TH && window.scrollY <= 0;
    y0 = null;
    if (!go) { ind.style.transform = ''; ind.classList.remove('on', 'ready'); return; }
    busy = true;
    ind.classList.add('spin-on');
    try { await store.refresh(); window.dispatchEvent(new Event('pt:refreshed')); toast('ดึงข้อมูลล่าสุดแล้ว', 'ok', 1800); } catch (e) { toast(e.message || 'ดึงข้อมูลไม่สำเร็จ', 'bad', 5000); }
    busy = false;
    ind.classList.remove('on', 'ready', 'spin-on');
    ind.style.transform = '';
  });
}
