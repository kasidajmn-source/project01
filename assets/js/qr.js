// 1.0.38 QR โค้ดของโครงการ (แนวคิดจาก Fieldwire/Procore site QR) — ติดหน้างานให้ทีมสแกนเปิดโครงการ/รายงานวันนี้/รายการแก้ไขงาน
// ใช้ qrcode-generator (MIT) ที่โหลดเมื่อเปิดหน้าต่างนี้เท่านั้น · สร้างในเครื่อง ไม่ส่งลิงก์ไปที่ใด
import { esc, icon, openModal, toast, download } from './ui.js';

let loading = null;
function loadLib() {
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  loading = loading || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = new URL('vendor/qrcode.js', import.meta.url).href;
    s.onload = () => (globalThis.qrcode ? res(globalThis.qrcode) : rej(new Error('โหลดตัวสร้าง QR ไม่สำเร็จ')));
    s.onerror = () => { loading = null; rej(new Error('โหลดตัวสร้าง QR ไม่สำเร็จ — ตรวจอินเทอร์เน็ตแล้วลองใหม่')); };
    document.head.append(s);
  });
  return loading;
}

/** SVG ของ QR (ขยายตามกรอบได้) */
export async function qrSvg(text, { margin = 2 } = {}) {
  const make = await loadLib();
  const q = make(0, 'M');
  q.addData(String(text), 'Byte');
  q.make();
  return q.createSvgTag({ cellSize: 4, margin, scalable: true });
}

/** SVG → PNG (Blob) ขนาด px */
function svgToPng(svg, px = 1024) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = px; c.height = px;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, px, px);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? res(b) : rej(new Error('สร้างรูป QR ไม่สำเร็จ'))), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('สร้างรูป QR ไม่สำเร็จ')); };
    img.src = url;
  });
}

export function projectQrTargets(p) {
  const base = `${location.origin}${location.pathname}`;
  const id = encodeURIComponent(p.id);
  return [
    ['overview', 'เปิดโครงการ', `${base}#/p/${id}`],
    ['daily', 'บันทึกรายงานประจำวันของวันนั้น', `${base}#/p/${id}/daily/new`],
    ['punch', 'รายการแก้ไขงาน', `${base}#/p/${id}/punch`],
  ];
}

/** หน้าต่าง QR ของโครงการ: เลือกปลายทาง · คัดลอกลิงก์ · ดาวน์โหลด PNG · พิมพ์ป้าย */
export async function openProjectQr(p) {
  const targets = projectQrTargets(p);
  let cur = targets[0];
  const m = openModal({
    title: `QR โค้ดของโครงการ ${p.code || ''}`.trim(),
    body: `<div class="qr-pick seg seg-sm" role="group" aria-label="ปลายทางของ QR">${targets.map(([k, l], i) => `<button type="button" data-qr="${k}" aria-pressed="${i === 0}" class="${i === 0 ? 'is-on' : ''}">${esc(l)}</button>`).join('')}</div>
      <div class="qr-box" aria-live="polite"><span class="spin"></span></div>
      <p class="qr-url"><code></code></p>
      <p class="hint">ติดป้าย QR ที่สำนักงานสนาม — ทีมงานสแกนด้วยกล้องมือถือแล้วเข้าสู่ระบบด้วยอีเมลของตน (ผู้ที่ไม่มีสิทธิ์ในโครงการจะเปิดไม่ได้)</p>`,
    footer: `<button type="button" class="btn" data-act="copy">${icon('copy')}คัดลอกลิงก์</button><button type="button" class="btn" data-act="png">${icon('download')}ดาวน์โหลดรูป</button><button type="button" class="btn btn-primary" data-act="print">${icon('print')}พิมพ์ป้าย QR</button>`,
  });
  const box = m.el.querySelector('.qr-box');
  const show = async () => {
    box.innerHTML = '<span class="spin"></span>';
    m.el.querySelector('.qr-url code').textContent = cur[2];
    try {
      const svg = await qrSvg(cur[2]);
      if (!box.isConnected) return;
      box.innerHTML = svg;
      box.querySelector('svg')?.setAttribute('role', 'img');
      box.querySelector('svg')?.setAttribute('aria-label', `QR โค้ด: ${cur[1]}`);
    } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  };
  m.el.querySelectorAll('[data-qr]').forEach((b) => b.addEventListener('click', () => {
    cur = targets.find((t) => t[0] === b.dataset.qr) || targets[0];
    m.el.querySelectorAll('[data-qr]').forEach((x) => { const on = x === b; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
    show();
  }));
  m.el.querySelector('[data-act="copy"]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(cur[2]); toast('คัดลอกลิงก์แล้ว'); } catch { toast(cur[2], 'info', 8000); }
  });
  m.el.querySelector('[data-act="png"]').addEventListener('click', async () => {
    try {
      const png = await svgToPng(await qrSvg(cur[2], { margin: 4 }));
      const safe = String(p.code || 'project').replace(/[^\w.-]+/g, '-');
      download(`QR_${safe}_${cur[0]}.png`, png, 'image/png');
    } catch (e) { toast(e.message, 'bad'); }
  });
  m.el.querySelector('[data-act="print"]').addEventListener('click', async () => {
    const svg = await qrSvg(cur[2], { margin: 2 });
    const { printHtml } = await import('./printhtml.js');
    printHtml(`<style>.qp{font-family:'Sarabun','TH Sarabun New',Tahoma,sans-serif;text-align:center;color:#000;padding-top:20mm}.qp h1{font-size:26px;margin:0 0 4px}.qp h2{font-size:18px;font-weight:500;margin:0 0 18px}.qp .q{width:120mm;height:120mm;margin:0 auto}.qp .q svg{width:100%;height:100%}.qp .t{font-size:22px;font-weight:700;margin:14px 0 6px}.qp p{font-size:15px;margin:4px 0}.qp code{font-size:11px;word-break:break-all;color:#333}</style>
      <div class="qp"><h1>${esc(p.name)}</h1><h2>${esc([p.code, p.contractor ? `ผู้รับจ้าง ${p.contractor}` : ''].filter(Boolean).join(' · '))}</h2>
      <div class="q">${svg}</div><p class="t">สแกนเพื่อ${esc(cur[1])}</p><p>ใช้กล้องมือถือสแกน แล้วเข้าสู่ระบบด้วยอีเมลของคุณ</p><p><code>${esc(cur[2])}</code></p></div>`, `QR ${p.code || p.name}`);
  });
  show();
}
