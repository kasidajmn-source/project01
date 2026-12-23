// 1.0.31 ลายมือชื่อจากไฟล์: รูป (ถ่าย/สแกน) หรือ PDF (ใช้หน้าแรก) → PNG พื้นใส ตัดขอบ ขนาดไม่เกิน 900 จุด
// ใช้ในรายงานประจำวัน และหน้าต่างแบบฟอร์ม (form-editor ในกรอบแบบฟอร์มเรียกผ่าน window.PTSigFile)
const MAX_BYTES = 10 * 1024 * 1024;

/** dataURL → ย่อให้ด้านกว้างไม่เกิน max จุด (คงพื้นใส) */
function shrink(url, max = 900) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      const s = Math.min(1, max / Math.max(im.naturalWidth || 1, 1));
      if (s >= 1) { resolve(url); return; }
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(im.naturalWidth * s)); cv.height = Math.max(1, Math.round(im.naturalHeight * s));
      cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
      resolve(cv.toDataURL('image/png'));
    };
    im.onerror = () => resolve(url);
    im.src = url;
  });
}

export async function signatureFromFile(file) {
  if (!file) return null;
  if (file.size > MAX_BYTES) throw new Error('ไฟล์ลายเซ็นใหญ่เกิน 10 MB');
  const A = window.PTAnnotate;
  if (!A) throw new Error('เครื่องมือลายเซ็นยังโหลดไม่เสร็จ ลองอีกครั้ง');
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (!isPdf && !/^image\//.test(file.type || '')) throw new Error('เลือกได้เฉพาะไฟล์รูป (PNG/JPG) หรือ PDF');
  let src = file;
  if (isPdf) {
    // หน้าแรกของ PDF ที่ความละเอียดสูง แล้วตัดเฉพาะส่วนที่มีหมึก (ลายเซ็น) ก่อนย่อ
    const { pdfPageImage } = await import('./pdf-import.js');
    src = await pdfPageImage(file, { maxSide: 2400 });
  }
  const out = await A.cleanSignature(src, { max: isPdf ? 2400 : 900 });
  return shrink(out, 900);
}

window.PTSigFile = signatureFromFile;
