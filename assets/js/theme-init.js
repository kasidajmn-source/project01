// ตั้งธีมก่อนวาดหน้า เพื่อไม่ให้หน้ากะพริบ (แยกไฟล์จาก index.html เพื่อให้ใช้ Content-Security-Policy ที่ไม่อนุญาตสคริปต์แบบ inline ได้)
try {
  var c = JSON.parse(localStorage.getItem('pt.conf.v1') || '{}');
  var t = c.theme && c.theme !== 'auto' ? c.theme : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = t;
  // 1.0.37 ขนาดตัวอักษร
  if (c.textSize === 'lg' || c.textSize === 'xl') document.documentElement.dataset.text = c.textSize;
  if (c.density === 'compact') document.documentElement.dataset.density = 'compact'; // 1.0.39
  if (c.contrast === 'high' || (c.contrast !== 'normal' && matchMedia('(prefers-contrast: more)').matches)) document.documentElement.dataset.contrast = 'high'; // 1.0.38
} catch (e) { /* ignore */ }
