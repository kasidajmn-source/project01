// 1.0.27 แสดง/พิมพ์เนื้อหาอีเมล (รายงานประจำสัปดาห์ ฯลฯ) — กรอบไม่รันสคริปต์ · ลิงก์เปิดแท็บใหม่ (ไม่เปิดในกรอบที่ปิดสคริปต์ไว้ ซึ่งจะขึ้น "ต้องเปิด JavaScript")
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** กรอบแสดงอีเมล: ไม่รันสคริปต์ ลิงก์เปิดเป็นแท็บใหม่ที่ทำงานปกติ */
export const FRAME_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals';
/** ลิงก์ในอีเมลที่เปิดได้: http(s) mailto และ # เท่านั้น (กันลิงก์ javascript: ที่อาจมาจากข้อมูลผู้ใช้) */
export function safeLinks(html) {
  return String(html || '').replace(/\shref\s*=\s*(["'])\s*([^"']*)\1/gi, (m0, q, u) => (/^(https?:|mailto:|#)/i.test(u.trim()) ? m0 : ' href="#"'));
}
export function emailDoc(html, title = '') {
  html = safeLinks(html);
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title><base target="_blank">
<style>body{margin:16px;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:12mm}
@media print{body{margin:0}img,tr,li{break-inside:avoid}table{break-inside:auto}a{color:inherit;text-decoration:none}}</style></head><body>${html}</body></html>`;
}
/** พิมพ์/บันทึก PDF จากหน้าต่างพิมพ์ของเบราว์เซอร์ (รอรูปโหลดครบก่อน) */
export function printHtml(html, title = '') {
  const fr = document.createElement('iframe');
  fr.setAttribute('sandbox', 'allow-same-origin allow-modals');
  fr.setAttribute('aria-hidden', 'true');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:794px;height:10px;border:0;opacity:0;pointer-events:none';
  fr.addEventListener('load', () => {
    const w = fr.contentWindow;
    const imgs = [...w.document.images];
    Promise.all(imgs.map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = r; i.onerror = r; })))).then(() => {
      try { w.focus(); w.print(); } finally { setTimeout(() => fr.remove(), 60000); }
    });
  }, { once: true });
  fr.srcdoc = emailDoc(html, title);
  document.body.appendChild(fr);
}
