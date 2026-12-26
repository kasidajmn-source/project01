// 1.0.40 ลายมือชื่อบนหน้าจอ (นิ้ว/ปากกา/เมาส์) — สำหรับผู้ตรวจและผู้แทนผู้รับจ้างในแบบตรวจงาน (แนวคิดจาก sign-off ของ Procore/Fieldwire)
// ไม่มีไลบรารีภายนอก · ได้ไฟล์ PNG พื้นใส ตัดขอบว่างออก · ถ้าวาดไม่สะดวก พิมพ์ชื่อแทนได้ (ระบบวาดเป็นตัวอักษรให้)
import { esc, icon, openModal, toast } from './ui.js';

/** เปิดช่องลงลายมือชื่อ → Promise<Blob|null> */
export function openSignPad({ title = 'ลงลายมือชื่อ', name = '', role = '' } = {}) {
  return new Promise((resolve) => {
    let out = null;
    const m = openModal({
      title, size: 'md',
      body: `<div class="sg">
        <p class="muted sg-who">${esc(name)}${role ? ` · ${esc(role)}` : ''}</p>
        <div class="sg-pad"><canvas width="900" height="300" aria-label="ช่องลงลายมือชื่อ — ลากนิ้วหรือเมาส์เพื่อเซ็น" role="img"></canvas><span class="sg-line" aria-hidden="true"></span><span class="sg-hint" aria-hidden="true">เซ็นชื่อในกรอบนี้</span></div>
        <div class="sg-alt"><label class="field"><span>หรือพิมพ์ชื่อแทนการเซ็น</span><input name="typed" maxlength="60" value="" placeholder="${esc(name)}"></label></div>
      </div>`,
      footer: `<button type="button" class="btn btn-ghost" data-clear>${icon('refresh')}ล้าง</button><button type="button" class="btn" data-close>ยกเลิก</button><button type="button" class="btn btn-primary" data-ok>${icon('check')}ยืนยันลายมือชื่อ</button>`,
      onClose: () => resolve(out),
    });
    const cv = m.el.querySelector('canvas');
    const g = cv.getContext('2d');
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#111';
    let drawn = false; let last = null; let down = false;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height, p: e.pressure || 0.5 }; };
    const line = (a, b) => {
      g.strokeStyle = '#0b1f3a'; g.lineCap = 'round'; g.lineJoin = 'round';
      g.lineWidth = 2.2 + b.p * 3.2;
      g.beginPath(); g.moveTo(a.x, a.y); g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2); g.lineTo(b.x, b.y); g.stroke();
    };
    cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); down = true; last = pos(e); drawn = true; m.el.querySelector('.sg-hint').hidden = true; g.fillStyle = '#0b1f3a'; g.beginPath(); g.arc(last.x, last.y, 2, 0, 7); g.fill(); });
    cv.addEventListener('pointermove', (e) => { if (!down) return; const p = pos(e); line(last, p); last = p; });
    const up = () => { down = false; last = null; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    m.el.querySelector('[data-clear]').addEventListener('click', () => { g.clearRect(0, 0, cv.width, cv.height); drawn = false; m.el.querySelector('.sg-hint').hidden = false; });
    void ink;
    m.el.querySelector('[data-ok]').addEventListener('click', async () => {
      const typed = m.el.querySelector('[name="typed"]').value.trim();
      if (!drawn && !typed) { toast('เซ็นในกรอบ หรือพิมพ์ชื่อแทน', 'bad'); return; }
      const src = drawn ? cv : typedCanvas(typed);
      const blob = await trimmed(src);
      if (!blob) { toast('ลายมือชื่อว่าง — ลองใหม่', 'bad'); return; }
      out = blob; m.close();
    });
  });
}

function typedCanvas(text) {
  const c = document.createElement('canvas'); c.width = 900; c.height = 300;
  const g = c.getContext('2d'); g.fillStyle = '#0b1f3a'; g.textBaseline = 'middle';
  g.font = 'italic 600 96px "Sarabun", "TH Sarabun New", Tahoma, sans-serif';
  let size = 96; while (g.measureText(text).width > 860 && size > 30) { size -= 6; g.font = `italic 600 ${size}px "Sarabun", Tahoma, sans-serif`; }
  g.fillText(text, 20, 150);
  return c;
}

/** ตัดขอบว่าง แล้วย่อให้สูงไม่เกิน 160 px (ไฟล์เล็ก) */
function trimmed(c) {
  const g = c.getContext('2d');
  const { data, width: w, height: h } = g.getImageData(0, 0, c.width, c.height);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (data[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return Promise.resolve(null);
  const pad = 10; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w, x1 + pad); y1 = Math.min(h, y1 + pad);
  const sc = Math.min(1, 160 / (y1 - y0));
  const o = document.createElement('canvas'); o.width = Math.round((x1 - x0) * sc); o.height = Math.round((y1 - y0) * sc);
  o.getContext('2d').drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, o.width, o.height);
  return new Promise((r) => o.toBlob(r, 'image/png'));
}
