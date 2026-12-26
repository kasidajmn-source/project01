// 1.0.35 ธีมสว่าง/มืด (แยกจากหน้าตั้งค่า เพื่อให้หน้าแรกโหลดไฟล์น้อยลง)
import { conf } from './config.js';

export function applyTheme() {
  const t = conf.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : conf.theme;
  document.documentElement.dataset.theme = t;
  // 1.0.37 ขนาดตัวอักษร: md (ปกติ) | lg (ใหญ่) | xl (ใหญ่มาก)
  const ts = ['lg', 'xl'].includes(conf.textSize) ? conf.textSize : '';
  if (ts) document.documentElement.dataset.text = ts; else delete document.documentElement.dataset.text;
  // 1.0.38 ความคมชัด: auto (ตามระบบปฏิบัติการ) | high | normal
  const hc = conf.contrast === 'high' || (conf.contrast !== 'normal' && matchMedia('(prefers-contrast: more)').matches);
  if (hc) document.documentElement.dataset.contrast = 'high'; else delete document.documentElement.dataset.contrast;
  // 1.0.39 ความหนาแน่นของตาราง/รายการ: '' (สบายตา) | compact (กระชับ — เห็นได้มากขึ้นบนจอคอม)
  if (conf.density === 'compact') document.documentElement.dataset.density = 'compact'; else delete document.documentElement.dataset.density;
}
