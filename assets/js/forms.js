// แบบฟอร์มมาตรฐานในระบบ (1.0.5) — ทุกโครงการใช้แบบเดียวกัน พิมพ์ได้ทันที และกรอกข้อมูลโครงการให้อัตโนมัติ
// เปิดเป็นหน้าแบบฟอร์มขนาด A4 ในแท็บใหม่ (บันทึกเป็น PDF ได้จากหน้าต่างพิมพ์ของเบราว์เซอร์)
// 1.0.12: แบบฟอร์มทางการตามคู่มือ QP-CMD-MS-005 การควบคุมงานก่อสร้าง (official: true) จัดหน้าตามต้นฉบับ
//   FM-001 รายละเอียดผลการตรวจวัสดุก่อสร้าง · FM-002 บันทึกการควบคุมงานประจำวัน (แทน PT-F02 เดิม) — ไม่มีตรา CONTROLLED
// 1.0.13: กรอกบนเว็บได้ทุกแบบ (form-editor.js) — ช่องกรอก [data-f] · วันที่ [data-date] (ค่าเริ่มต้นวันนี้ แก้ได้)
//   · ช่องติ๊ก [data-ck] · รูป [data-photo] · จำที่กรอกไว้ในเครื่อง · บันทึก PDF
//   PT-F01 เปลี่ยนเป็นหนังสือขออนุมัติ + บันทึกการขออนุมัติ/ผลการตรวจสอบ · เพิ่ม PT-F07 Daily Report and Daily Request
import { store } from './store.js';
import { sigKey, sigSession } from './sigstore.js';
import './sigfile.js'; // 1.0.31 window.PTSigFile — ลายเซ็นจากไฟล์ PDF ในหน้าต่างแบบฟอร์ม
import { analyze, planSeries, actualSeries, cumulative, sortUpdates, weightFn, weekNo, diffDays, itemRatioFn, isAutoItem, hasPlan, num, dayToIso, contractAmount, planAt, progressAt, groupBreakdown, hasSchedule, planModeOf } from './calc.js';
import { download, toast } from './ui.js';
import { APP_VERSION } from './defaults.js';
import { splitLine, tradeLabel, allSuggestions } from './vocab.js';

const R = globalThis.PTRules;
const e = (s) => R.esc(s);
const d = (iso) => (iso ? R.thaiDateTime(iso, false) : '');
const dt = (iso) => (iso ? R.thaiDateTime(iso) : '');
const pct = (r) => (r == null || Number.isNaN(+r) ? '' : `${(+r * 100).toFixed(2)}%`);
const FULL_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const SHORT_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** วันที่แบบไทย: long = 17 พฤศจิกายน 2569 · med = 17 พ.ย. 2569 · short = 17 พ.ย. 69 · slash = 17/11/2569 (ต้องตรงกับ form-editor.js) */
export function fmtDate(iso, fmt = 'short') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const y = +m[1] + 543, mo = +m[2] - 1, day = +m[3];
  if (fmt === 'long') return `${day} ${FULL_MONTHS[mo]} ${y}`;
  if (fmt === 'med') return `${day} ${SHORT_MONTHS[mo]} ${y}`;
  if (fmt === 'slash') return `${day}/${mo + 1}/${y}`;
  return `${day} ${SHORT_MONTHS[mo]} ${String(y).slice(-2)}`;
}
/** วันที่ (yyyy-mm-dd) ตามเวลาประเทศไทยของเวลาที่บันทึก */
const isoTh = (x) => {
  const s = String(x || '');
  if (!s) return '';
  if (s.length <= 10) return s.slice(0, 10);
  const t = Date.parse(s);
  return Number.isNaN(t) ? '' : new Date(t + 7 * 3600e3).toISOString().slice(0, 10);
};
const todayTh = () => store.thaiNow().date;

/** จำนวนเงินเป็นตัวอักษร (เหมือน BAHTTEXT) */
export function bahtText(value) {
  const n = Math.round(Number(value) * 100) / 100;
  if (!Number.isFinite(n) || n < 0) return '';
  const D = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const read = (str) => {
    const s = String(str).replace(/^0+/, '');
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const dg = +s[i], pos = s.length - i - 1, p6 = pos % 6;
      if (dg) {
        if (p6 === 0 && dg === 1 && i > 0) out += 'เอ็ด';
        else if (p6 === 1 && dg === 2) out += 'ยี่';
        else if (!(p6 === 1 && dg === 1)) out += D[dg];
        out += P[p6];
      }
      if (p6 === 0 && pos > 0) out += 'ล้าน';
    }
    return out;
  };
  const [baht, satang] = n.toFixed(2).split('.');
  const b = read(baht);
  const st = +satang ? `${read(satang)}สตางค์` : 'ถ้วน';
  return `${b || (+satang ? '' : 'ศูนย์')}${b || !+satang ? 'บาท' : ''}${st}`;
}
const money = (v) => Number(v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyTxt = (v) => (v === '' || v == null || Number.isNaN(+v) ? '' : (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }));

// ---------- ช่องกรอก (form-editor.js ทำให้พิมพ์ได้) ----------
/** ช่องข้อความในบรรทัด — ph = ข้อความที่พิมพ์ออกเมื่อว่าง (เช่น จุดไข่ปลา) · hint = คำแนะนำบนจอเท่านั้น */
const F = (v = '', { cls = '', ph = '', hint = '', l = '', style = '', bind = '', sug = '' } = {}) => `<span class="f${cls ? ` ${cls}` : ''}" data-f${ph ? ` data-ph="${e(ph)}"` : ''}${hint ? ` data-hint="${e(hint)}"` : ''}${l ? ` data-l="${e(l)}"` : ''}${bind ? ` data-bind="${bind}"` : ''}${sug ? ` data-sug="${sug}"` : ''}${style ? ` style="${style}"` : ''}>${e(v ?? '')}</span>`;
/** 1.0.14 ช่องลงลายมือชื่อ — คลิกเพื่อวาด เลือกรูป หรือใช้ลายเซ็นที่จำไว้ · ลากรูปลายเซ็นมาวางได้ */
const SG = (cls = '') => `<span class="sg${cls ? ` ${cls}` : ''}" data-sign></span>`;
/** ช่องวันที่ — คลิกเพื่อเลือกจากปฏิทิน */
const FD = (iso = '', fmt = 'short', { cls = '', ph = '……/……/……', id = '', follow = '', bind = '' } = {}) => `<span class="fd${cls ? ` ${cls}` : ''}" data-date="${e(iso || '')}" data-fmt="${fmt}" data-ph="${e(ph)}"${id ? ` data-id="${id}"` : ''}${follow ? ` data-follow="${follow}"` : ''}${bind ? ` data-bind="${bind}"` : ''}>${e(iso ? fmtDate(iso, fmt) : '')}</span>`;
/** ช่องติ๊ก — g = ชื่อกลุ่ม (ติ๊กได้ข้อเดียวในกลุ่ม) */
const CK = (on = false, g = '') => `<span class="ck" data-ck="${e(g)}">${on ? '✓' : ''}</span>`;
/** ช่องตาราง */
const TD = (v = '', attr = '') => {
  let cls = 'f';
  // attr รองรับ data-sug="ชนิดคำแนะนำ" ด้วย
  const rest = String(attr).replace(/class="([^"]*)"/, (_, c) => { cls += ` ${c}`; return ''; }).trim();
  return `<td class="${cls}"${rest ? ` ${rest}` : ''} data-f>${e(v ?? '')}</td>`;
};
/** บรรทัดเส้นประสำหรับเขียน (บรรทัดละ 1 ช่อง — Enter ไปบรรทัดถัดไป) */
const LINES = (n, vals = []) => `<div class="lines">${pad(vals, n, '').map((v) => `<div class="f" data-f>${e(v)}</div>`).join('')}</div>`;
const line = (w = '100%') => `<span class="fill f" data-f style="min-width:${w}"></span>`;
const val = (v, w, bind = '') => (v === '' || v == null ? `<span class="fill f" data-f${bind ? ` data-bind="${bind}"` : ''} style="min-width:${w || '100%'}"></span>` : `<span class="fill f" data-f${bind ? ` data-bind="${bind}"` : ''}>${e(v)}</span>`);

/** รายการแบบฟอร์ม: code, ชื่อ, ใช้เมื่อไร, ต้องมีอะไร */
export const FORMS = {
  sub: { code: 'PT-F01', title: 'หนังสือขออนุมัติ และบันทึกการขออนุมัติ/ผลการตรวจสอบ', use: 'ผู้รับจ้างขออนุมัติวัสดุ แบบ หรือวิธีการทำงาน — หนังสือนำส่ง ตารางสิ่งที่เสนอเทียบข้อกำหนดในสัญญา และช่องพิจารณาของผู้ควบคุมงาน กรรมการ ประธานกรรมการ (พิมพ์จากเรื่องขออนุมัติได้พร้อมผลการพิจารณา)', where: 'เรื่องขออนุมัติ' },
  material: { code: 'FM-001/QP-CMD-MS-005', short: 'FM-001', official: true, staff: true, title: 'รายละเอียดผลการตรวจวัสดุก่อสร้าง', use: 'ผู้ควบคุมงานบันทึกผลการตรวจวัสดุที่นำเข้าใช้งาน เทียบขนาด/รูปแบบของตัวอย่างกับมาตรฐาน — แบบฟอร์มตามคู่มือ QP-CMD-MS-005', where: 'เรื่องขออนุมัติวัสดุ · รายงานประจำวัน', pdf: 'templates/egat/FM-001_QP-CMD-MS-005.pdf' },
  daily: { code: 'FM-002/QP-CMD-MS-005', short: 'FM-002', official: true, staff: true, title: 'บันทึกการควบคุมงานประจำวัน', use: 'รายละเอียดและปริมาณงาน ปัญหาและการแก้ไข วัสดุนำเข้า ผู้ปฏิบัติงานและเครื่องจักรทุนแรง — แบบฟอร์มตามคู่มือ QP-CMD-MS-005 (ระเบียบกระทรวงการคลังฯ พ.ศ. 2560 ข้อ 178)', where: 'รายงานประจำวัน', pdf: 'templates/egat/FM-002_QP-CMD-MS-005.pdf' },
  cdaily: { code: 'PT-F07', title: 'Daily Report and Daily Request (ผู้รับจ้าง)', use: 'ผู้รับจ้างรายงานงานที่ทำได้และขอทำงานวันถัดไป พร้อมความคืบหน้าตาม BOQ คนงาน เครื่องจักร และภาพประกอบการทำงาน', where: 'รายงานประจำวัน' },
  weekly: { code: 'PT-F03', staff: true, title: 'รายงานประจำสัปดาห์', use: 'บันทึกผู้ควบคุมงานถึงคณะกรรมการตรวจรับ: ตาราง % งานเทียบแผน สรุปความคืบหน้า ปัญหาอุปสรรค/วิธีแก้ไข การดำเนินงานรายวัน ลงนาม แผ่น S-Curve (แนวนอน) และรูปดำเนินงาน — ดึงจากรายงานประจำวัน', where: 'รายงานประจำวัน' },
  meeting: { code: 'PT-F04', staff: true, title: 'บันทึกการประชุม', use: 'บันทึกการประชุมโครงการ พร้อมรายชื่อผู้เข้าร่วมและงานที่มอบหมาย', where: 'การประชุม' },
  plan: { code: 'F-04-03-07', annex: true, land: true, editor: true, title: 'ตารางแผนงานก่อสร้าง', use: 'ผู้รับจ้างเสนอแผนงานก่อสร้างรายเดือน ร้อยละของงานแต่ละหมวด ราคางานและผลงานที่คาดหมายแต่ละเดือน (S-Curve) — ข้อมูลจากโครงการและ BOQ', where: 'เรื่องขออนุมัติแผนงาน' },
  safety: { code: 'F-04-03-08', annex: true, land: true, editor: true, title: 'ตารางแผนงานความปลอดภัยงานก่อสร้าง', use: 'ผู้รับจ้างเสนอแผนงานความปลอดภัยรายเดือน และมอบอำนาจเจ้าหน้าที่ความปลอดภัย (จป.) ประจำสถานที่ก่อสร้าง', where: 'เรื่องขออนุมัติแผนงาน' },
  pay: { code: 'F-04-03-09', annex: true, land: true, editor: true, title: 'ใบส่งงวดงาน (แผนการเบิกจ่าย)', use: 'ผู้รับจ้างส่งงวดงาน — ตารางงวดงานตามสัญญา ร้อยละของงาน/การเบิก ราคาต่องวด ยอดสะสม ผลงานครั้งนี้ และส่วนของคณะกรรมการตรวจรับ', where: 'ส่งมอบ/ตรวจรับงวดงาน' },
  engineer: { code: 'ผนวก ซ-5', short: 'วิศวกร/สถาปนิก', annex: true, title: 'หนังสือรับรองการเป็นวิศวกร/สถาปนิก', use: 'วิศวกร/สถาปนิกของผู้รับจ้างรับรองการควบคุมงานตลอดสัญญา — แนบกับเรื่องขออนุมัติวิศวกร/สถาปนิก พร้อมสำเนาใบอนุญาต', where: 'เรื่องขออนุมัติ (บุคลากร)' },
  sign: { code: 'ป้ายโครงการ', short: 'ป้าย', annex: true, maker: true, title: 'ป้ายแสดงรายละเอียดงานก่อสร้าง', use: 'ไฟล์ป้ายขนาดจริง (PDF/PNG) พื้นน้ำเงิน ตัวอักษรขาว ขนาดตามราคางาน — ข้อมูลจากโครงการ ส่งร้านทำป้ายได้เลย', where: 'เริ่มงาน' },
  instruction: { code: 'PT-F06', staff: true, title: 'ใบสั่งการ / ข้อแนะนำของผู้ควบคุมงาน', use: 'บันทึกแจ้งข้อสั่งการหรือข้อแนะนำเป็นลายลักษณ์อักษรต่อผู้รับจ้าง (หัวบันทึก จาก/เรียน/เรื่อง/วันที่) พร้อมช่องรับทราบ', where: 'รายงานประจำวัน' },
  // 1.0.29 หนังสือแจ้งให้เร่งรัดการดำเนินงาน — ใช้ได้ทุกงาน (ข้อมูลโครงการ ผลงานเทียบแผน ณ วันที่ กรอกให้อัตโนมัติ แก้ได้ทุกช่อง)
  accel: { code: 'PT-F10', short: 'เร่งรัดงาน', staff: true, title: 'หนังสือแจ้งให้เร่งรัดการดำเนินงาน', use: 'ผู้ควบคุมงานแจ้งผู้รับจ้างให้เร่งรัดงานที่ล่าช้า — หัวบันทึก อ้างถึงสัญญา สำเนาถึงคณะกรรมการ ผลงานเทียบแผน ณ วันที่ หมวดงานที่ช้า และช่องรับทราบของผู้รับจ้าง', where: 'รายงานประจำวัน · ทุกงาน' },
  // 1.0.18 ข้อมูลภายใน — เปิดได้จากแท็บค่า K เท่านั้น (ไม่แสดงในหน้าแบบฟอร์ม)
  // 1.0.26 ตารางแผนงานเทียบผลงาน + S-Curve (ไม่มีช่องลงนาม) — เปิดจาก BOQ › แผนงาน และลิงก์ในอีเมลรายงานประจำสัปดาห์
  pva: { code: 'PT-F09', short: 'แผนเทียบผลงาน', internal: true, staff: true, report: true, land: true, title: 'ตารางแผนงานเทียบผลงาน (S-Curve)', use: 'แผนงานและผลงานจริงของแต่ละรายการ/หมวดงาน % รายช่วงและสะสม ผลต่าง และ S-Curve ณ วันที่เลือก — ใช้ประกอบรายงาน ไม่มีช่องลงนาม', where: 'BOQ › แผนงาน' },
  kreport: { code: 'PT-F08', short: 'ค่า K', internal: true, staff: true, report: true, land: true, title: 'รายงานการคำนวณเงินชดเชยค่างานก่อสร้าง (ค่า K)', use: 'สรุปสูตร ดัชนีราคา และการคำนวณเงินเพิ่ม/เรียกคืนรายงวด ตามสัญญาแบบปรับราคาได้ — สำหรับรายงานเมื่อส่งมอบงาน', where: 'แท็บค่า K' },
};
/** แบบฟอร์มที่ใช้ข้อมูลรายงานประจำวันของวันที่เลือก */
export const DAILY_FORMS = ['daily', 'cdaily', 'instruction'];

/** ต้นฉบับ PDF ของ กฟผ. (เอาตรา CONTROLLED ออกแล้ว) — templates/egat/ */
export const EGAT_ORIGINALS = [
  { label: 'FM-001', title: 'รายละเอียดผลการตรวจวัสดุก่อสร้าง', href: 'templates/egat/FM-001_QP-CMD-MS-005.pdf' },
  { label: 'FM-002', title: 'บันทึกการควบคุมงานประจำวัน', href: 'templates/egat/FM-002_QP-CMD-MS-005.pdf' },
  { label: 'QP-CMD-MS-005', title: 'คู่มือ หน้า 15–17 และแบบฟอร์มทั้งชุด', href: 'templates/egat/QP-CMD-MS-005_forms.pdf' },
];

// ฟอนต์จาก Google Fonts โหลดด้วย <link> ท้ายหน้า (ไม่ใช้ @import) — ถ้าเครือข่ายหน่วยงานกันหรือช้า
// แบบฟอร์มยังเปิดและกรอกได้ทันทีด้วยฟอนต์ในเครื่อง ไม่ต้องรอ (สคริปต์กรอกแบบฟอร์มไม่ถูกบล็อกโดยสไตล์ชีตที่ค้าง)
export const FONTS_URL = 'https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&family=Taviraj:wght@400;600&display=swap';
const CSS = `
@page { size: A4; margin: 14mm 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: 'Sarabun', 'TH Sarabun New', Tahoma, sans-serif; font-size: 14.5px; line-height: 1.55; color: #111; margin: 0; background: #E9EBE6; }
.sheet { position: relative; background: #fff; width: 210mm; min-height: 297mm; margin: 12px auto; padding: 14mm; box-shadow: 0 2px 10px rgba(0,0,0,.12); }
.bar { position: sticky; top: 0; background: #1D4F91; color: #fff; padding: 8px 14px; display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; font-family: Tahoma, sans-serif; font-size: 13px; z-index: 6; }
.bar button { font: inherit; padding: 6px 14px; border-radius: 3px; border: 0; cursor: pointer; background: #fff; color: #1D4F91; font-weight: 700; }
.bar button.ghost { background: transparent; color: #fff; border: 1px solid rgba(255,255,255,.45); font-weight: 400; }
.bar button:focus-visible { outline: 2px solid #F2A900; outline-offset: 2px; }
.bar .bar-msg { flex: 1 1 280px; opacity: .88; line-height: 1.4; }
.bar .bar-src { background: rgba(255,255,255,.16); border-radius: 3px; padding: 3px 8px; font-weight: 700; }
.bar .bar-src[data-src="copy"] { background: #F2A900; color: #1B1B1B; }
/* 1.0.16 ภาพแบบฟอร์มในหน้ารายงานประจำวัน (ไม่มีแถบเครื่องมือ) */
body.inline-pv { margin: 0; background: #E9EDF3; }
body.inline-pv .bar { display: none !important; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
header.fh { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
header.fh .org { font-weight: 700; font-size: 15px; }
header.fh .code { text-align: right; font-size: 12px; color: #444; }
h1 { text-align: center; font-size: 19px; margin: 6px 0 12px; }
h2 { font-size: 15px; margin: 14px 0 6px; border-left: 4px solid #F2A900; padding-left: 8px; }
table { width: 100%; border-collapse: collapse; }
table.grid td, table.grid th { border: 1px solid #555; padding: 4px 6px; vertical-align: top; }
table.grid th { background: #F0F1EC; font-weight: 600; text-align: left; }
table.grid td.f { height: 1.9em; }
table.info td { padding: 3px 4px; vertical-align: top; }
table.info td.k { white-space: nowrap; color: #333; width: 1%; padding-right: 10px; }
.fill { display: inline-block; border-bottom: 1px dotted #555; min-height: 1.4em; padding: 0 4px; }
.box { border: 1px solid #555; padding: 6px 8px; min-height: 64px; white-space: pre-wrap; }
.box.tall { min-height: 120px; }
.lines > div { border-bottom: 1px dotted #555; min-height: 1.75em; line-height: 1.75em; }
.r { text-align: right; } .c { text-align: center; } .muted { color: #555; } .small { font-size: 12.5px; }
.ck { display: inline-block; width: 13px; height: 13px; border: 1px solid #333; vertical-align: -2px; margin-right: 4px; text-align: center; line-height: 11px; font-size: 11px; }
.signs { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 22px 18px; margin-top: 26px; page-break-inside: avoid; }
.sign { text-align: center; font-size: 13.5px; }
.sign .ln { border-bottom: 1px dotted #333; height: 34px; margin: 0 12px 4px; }
.sign small { display: block; color: #444; }
footer.ff { margin-top: 18px; font-size: 11px; color: #666; border-top: 1px solid #ccc; padding-top: 4px; display: flex; justify-content: space-between; }
.nb { page-break-inside: avoid; }
/* ---------- กรอกบนเว็บ ---------- */
[data-f] { white-space: pre-wrap; overflow-wrap: anywhere; }
span.f:empty { display: inline-block; min-width: 3em; min-height: 1.2em; vertical-align: bottom; }
[data-ph]:empty::before { content: attr(data-ph); }
[data-date] { cursor: pointer; white-space: nowrap; }
[data-ck] { cursor: pointer; }
.ph-input { position: absolute; left: 0; top: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
@media screen {
  body.ed [data-f], body.ed [data-date] { background-color: #EEF4FC; }
  body.ed [data-f]:hover, body.ed [data-date]:hover, body.ed [data-ck]:hover { background-color: #DCE8F8; }
  body.ed [data-f]:focus, body.ed [data-date]:focus, body.ed [data-ck]:focus, body.ed [data-photo]:focus { outline: 2px solid #1D4F91; outline-offset: -1px; background-color: #fff; }
  [data-hint]:empty::after { content: attr(data-hint); color: #7A8496; font-weight: 400; font-style: normal; }
  body.preview [data-f], body.preview [data-date] { background-color: transparent !important; }
  body.preview [data-hint]:empty::after, body.preview .ph-hint { visibility: hidden; }
}
@media print {
  body { background: #fff; } .bar, .ph-input, .ph-hint, .ph-x, .ph-mk { display: none !important; }
  .sheet { box-shadow: none; margin: 0; width: auto; min-height: 0; padding: 0; }
  .sheet + .sheet { break-before: page; page-break-before: always; }
  [data-f], [data-date] { background: none !important; outline: none !important; }
}
`;

function head(kind, p) {
  const f = FORMS[kind];
  const org = store.settings.orgName || 'การไฟฟ้าฝ่ายผลิตแห่งประเทศไทย';
  return `<header class="fh"><div><div class="org">${e(org)}</div><div class="small muted">${F(p ? `${p.code ? `${p.code} ` : ''}${p.name}` : '', { ph: 'โครงการ ……………………………………………', bind: 'proj' })}</div></div>
    <div class="code">แบบ ${f.code}<br>ระบบติดตามโครงการ</div></header><h1>${e(f.title)}</h1>`;
}
/** ท้ายกระดาษ: รหัสแบบเท่านั้น (1.0.29 ไม่พิมพ์วันเวลาที่พิมพ์และชื่อผู้พิมพ์) */
function foot(kind) {
  return `<footer class="ff"><span>แบบ ${FORMS[kind].code}</span></footer>`;
}
function projectInfo(p, extra = []) {
  const rows = [
    ['โครงการ', p ? `${p.code ? `${p.code} ` : ''}${p.name}` : ''],
    ['เลขที่สัญญา', p?.contractNo || ''],
    ['ผู้รับจ้าง', p?.contractor || ''],
    ['ระยะเวลาสัญญา', { html: `${FD(p?.startDate || '', 'short')} – ${FD(p?.endDate || '', 'short')}` }],
    ...extra,
  ];
  const BIND = { 'โครงการ': 'proj', 'เลขที่สัญญา': 'contractNo', 'ผู้รับจ้าง': 'contractor' };
  return `<table class="info">${rows.map(([k, v]) => `<tr><td class="k">${e(k)}</td><td>${typeof v === 'object' && v?.html ? v.html : val(v, '70%', BIND[k] || '')}</td></tr>`).join('')}</table>`;
}
const DOTS = '……………………………………';
const sign = (role, name = '', date = '') => `<div class="sign"><div class="ln">${SG()}</div>(${F(name, { cls: 'nm', ph: DOTS })})<small>${e(role)}</small><small>วันที่ ${FD(isoTh(date))}</small></div>`;
const signs = (list) => `<div class="signs">${list.join('')}</div>`;
const nameOf = (p, email) => (p ? R.memberName(p, email) : '') || email || '';
const supervisors = (p) => (p ? R.members(p).filter((m) => m.role === 'supervisor' || (m.role === 'owner' && R.ownerActsAs(p) === 'supervisor')) : []);
const committee = (p) => (p ? R.committeeSeats(p).slice().sort((a, b) => (+a.seat === 0 ? -1 : +b.seat === 0 ? 1 : +a.seat - +b.seat)) : []);

// ---------- แบบฟอร์มทางการ QP-CMD-MS-005 (จัดหน้าตามต้นฉบับ ไม่มีตรา CONTROLLED) ----------
const OFFICIAL_CSS = `
@page { size: A4; margin: 0; }
/* ตัวอักษรใกล้เคียงต้นฉบับ (Angsana New) — Taviraj จาก Google Fonts ถ้าออฟไลน์ใช้ฟอนต์ไทยในเครื่อง */
body.official .sheet { width: 210mm; height: 297mm; overflow: hidden; padding: 21mm 14mm 30mm 18mm; display: flex; flex-direction: column;
  font-family: 'Taviraj', 'Angsana New', 'AngsanaUPC', 'TH Sarabun New', serif; font-size: 12.6px; line-height: 1.4; }
body.official.of-long .sheet { height: auto; min-height: 297mm; overflow: visible; }
body.official .of-main { flex: 1 0 auto; }
.of-title { text-align: center; font-size: 20.5px; margin: 0 0 1.5mm; }
.of-sub { text-align: center; font-size: 13.6px; margin: 0 0 1.2mm; }
table.of { width: 100%; border-collapse: collapse; table-layout: fixed; }
table.of td, table.of th { border: 1px solid #000; padding: 1px 5px; height: 24px; font-weight: 400; vertical-align: middle; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
table.of td[data-f] { white-space: pre-wrap; overflow: visible; text-overflow: clip; }
table.of td.wrap { white-space: normal; }
table.of th { text-align: center; }
table.of td.c { text-align: center; }
table.of .v { font-weight: 600; }
table.of tr.big td { height: 60px; text-align: center; font-size: 15.5px; }
table.of tr.blank td { height: 18.5px; }
table.of tr.head2 th { height: 36px; }
.lf { display: flex; align-items: baseline; gap: 3px; min-width: 0; }
.lf > span:first-child { flex: none; }
.lf .dl { flex: 1; min-width: 12px; border-bottom: 1px dotted #000; height: 1.05em; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1; font-weight: 600; }
.lf .dl.has { border-bottom: 0; height: auto; line-height: 1.4; white-space: pre-wrap; overflow: visible; }
.sp { display: inline-flex; gap: 4px; align-items: baseline; vertical-align: top; width: 100%; }
.sp > span:first-child { flex: none; }
.sp .v { flex: 1; min-width: 2em; }
.of-gap { height: 5.2mm; }
.of-sign { margin: 8mm 0 0 auto; width: 46%; text-align: center; line-height: 2; }
.of-sign .ln { display: block; width: 58%; margin: 0 auto; border-bottom: 1px dotted #000; height: 1.6em; }
.of-sign .nm { display: inline-flex; gap: 2px; align-items: baseline; }
.of-sign .nm .dl { display: inline-block; min-width: 150px; border-bottom: 1px dotted #000; min-height: 1.1em; line-height: 1.4; }
.of-sign .nm .dl.has { border-bottom: 0; font-weight: 600; }
.of-notes { margin-top: 3mm; } .of-notes ol { margin: 2mm 0 0 17mm; padding: 0; } .of-notes li { margin-bottom: 1.5mm; }
.u { text-decoration: underline; }
table.of-foot { width: 100%; border-collapse: collapse; margin-top: 5mm; }
table.of-foot td { border: 1px solid #000; padding: 4px 8px; text-align: center; }
@media print { body.official .sheet { margin: 0; box-shadow: none; } body.official:not(.of-long) .sheet { height: 297mm; } body.official.of-long .sheet { min-height: 0; } }
`;
/** ช่อง "หัวข้อ......" แบบ FM-001: มีค่า = แสดงค่า · ไม่มีค่า = เส้นประยาวถึงขอบช่อง */
const lf = (label, v, bind = '') => `<div class="lf"><span>${e(label)}</span><span class="dl f${v === '' || v == null ? '' : ' has'}" data-f${bind ? ` data-bind="${bind}"` : ''}>${v === '' || v == null ? '' : e(v)}</span></div>`;
const lfd = (label, iso) => `<div class="lf"><span>${e(label)}</span>${FD(iso, 'short', { cls: `dl${iso ? ' has' : ''}`, ph: '' })}</div>`;
/** ช่องแบบ FM-002: หัวข้อแล้วตามด้วยค่า (ต้นฉบับไม่มีเส้นประ) — w = ความกว้างเมื่อมีหลายช่องในแถวเดียว */
const pv = (label, v, w = '', bind = '') => `<span class="sp"${w ? ` style="width:${w}"` : ''}><span>${e(label)}</span><span class="v f" data-f${bind ? ` data-bind="${bind}"` : ''}>${e(v ?? '')}</span></span>`;
const pvd = (label, iso, w = '') => `<span class="sp"${w ? ` style="width:${w}"` : ''}><span>${e(label)}</span>${FD(iso, 'short', { cls: 'v', ph: '' })}</span>`;
/** ท้ายกระดาษตามต้นฉบับ (รหัสเอกสารและครั้งที่แก้ไข) */
const ofFoot = (kind) => `<table class="of-foot"><tr><td style="width:40%">รองผู้ว่าการธุรกิจเกี่ยวเนื่อง</td><td>รหัสเอกสาร ${e(FORMS[kind].code)}</td><td style="width:20%">แก้ไขครั้งที่ 00</td></tr></table>`;
const ORG = 'การไฟฟ้าฝ่ายผลิตแห่งประเทศไทย';
/** แยก "ขุดดินฐานราก 45 ลบ.ม." → [รายการ, ปริมาณ] — รับเฉพาะตัวเลขที่ตามด้วยหน่วยงานก่อสร้าง (กัน "ชั้น 2" ถูกนับเป็นปริมาณ) */
function splitQty(text) {
  const t = String(text || '').replace(/^\s*(?:\d+[.)]|[-•·])\s+/, '').trim();
  // 1.0.14 แยกด้วย vocab.splitLine ("รายการ<TAB>ปริมาณ หน่วย" หรือ "รายการ 45 ลบ.ม.")
  const [w, q, u] = splitLine(t);
  return [w, q ? `${q} ${u}`.trim() : (t.includes('\t') ? u : '')];
}
const linesOf = (text) => String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const pad = (list, n, blank) => { const out = list.slice(); while (out.length < n) out.push(blank); return out; };
const contractorRep = (p) => p?.contractorRep || (p ? (R.members(p).find((m) => m.role === 'contractor')?.name || '') : '');
const supervisorName = (p) => p?.manager || (supervisors(p)[0] ? nameOf(p, supervisors(p)[0].email) : '');
/** งานที่บันทึกความคืบหน้า BOQ ในวันนั้น → [[รายการ, ปริมาณ, หน่วย]]
 *  dy = รายงานประจำวัน: 1.0.15 ที่กรอกปริมาณตามรายการ BOQ แล้ว ไม่นับบันทึกที่ผูกกับรายงานนั้นซ้ำ · รายงานของผู้รับจ้างไม่ดึงบันทึกของผู้ควบคุมงาน */
function boqDone(p, day, dy) {
  if (!p || !day) return [];
  if (dy && R.dailyKind(dy) === 'contractor') return [];
  const skip = dy?.id && Array.isArray(dy.rows) && dy.rows.length ? store.dailyUpdateId(dy.id) : '';
  const boq = store.boqOf(p.id);
  const out = [];
  store.updatesOf(p.id).filter((u) => u.date === day && u.id !== skip).forEach((u) => {
    Object.entries(u.entries || {}).forEach(([id, q]) => {
      const it = boq.find((b) => b.id === id);
      if (it && +q) out.push([`${it.no ? `${it.no} ` : ''}${it.desc}`, qtyTxt(q), it.unit || '']);
    });
  });
  return out;
}

// ---------- FM-001/QP-CMD-MS-005 รายละเอียดผลการตรวจวัสดุก่อสร้าง ----------
function formMaterial({ p, sub, date, today }) {
  const mat = sub ? String(sub.title || '').replace(/^ขออนุมัติ(?:ใช้)?\s*/, '') : '';
  const when = sub ? isoTh(sub.closedAt || sub.submittedAt) : (date || today || '');
  const rows = pad([], 9, `<tr>${TD()}${TD()}${TD()}${TD()}${TD()}</tr>`).join('');
  const sup = supervisorName(p);
  return `<div class="of-main">
  <div class="of-title">${e(ORG)}</div>
  <table class="of">
    <colgroup><col style="width:33.3%"><col style="width:30.8%"><col style="width:35.9%"></colgroup>
    <tr><td colspan="3">${lf('งานก่อสร้าง', p ? `${p.code ? `${p.code} ` : ''}${p.name}` : '', 'proj')}</td></tr>
    <tr><td colspan="2">${lf('สถานที่', p?.location, 'location')}</td><td>${lf('เลขที่งาน (PM-Orderกอง)', p?.pmOrder, 'pmOrder')}</td></tr>
    <tr><td colspan="2">${lf('ผู้รับจ้าง', p?.contractor, 'contractor')}</td><td>${lf('สัญญาเลขที่', p?.contractNo, 'contractNo')}</td></tr>
    <tr class="big"><td colspan="3">รายละเอียดผลการตรวจวัสดุก่อสร้าง</td></tr>
    <tr><td colspan="2">${lf('วัสดุ', mat)}</td><td>${lfd('วันที่', when)}</td></tr>
    <tr><td>${lf('จำนวนนำเข้าใช้งาน', '')}</td><td>${lf('จำนวนสุ่มตรวจ', '')}</td><td>${lf('มาตรฐานของวัสดุ', '')}</td></tr>
  </table>
  <div class="of-gap"></div>
  <table class="of">
    <colgroup><col style="width:32.5%"><col style="width:13.7%"><col style="width:14.3%"><col style="width:19.5%"><col style="width:20%"></colgroup>
    <tr class="head2"><th rowspan="2">รายละเอียดวัสดุ</th><th colspan="2">ขนาด หรือรูปแบบของวัสดุ</th><th rowspan="2">ผลการตรวจ</th><th rowspan="2">หมายเหตุ</th></tr>
    <tr class="head2"><th>ตัวอย่าง</th><th>มาตรฐาน</th></tr>
    ${rows}
  </table>
  <div class="of-sign"><span class="ln">${SG()}</span><span class="nm">(<span class="dl f${sup ? ' has' : ''}" data-f>${e(sup)}</span>)</span><br>ผู้ควบคุมงาน</div>
  <div class="of-notes">หมายเหตุ
    <ol>
      <li>มาตรฐานที่ใช้อ้างอิง เป็นมาตรฐานของผู้ออกแบบ หรือมาตรฐานของผู้ผลิต หรือมาตรฐานสากลที่สามารถยอมรับได้</li>
      <li>จำนวนตัวอย่างตรวจสอบ ตามข้อกำหนดของผู้ออกแบบ<br>หรือตามข้อกำหนดของผลิตภัณฑ์ หรือตามข้อกำหนดของมาตรฐานสากลที่สามารถยอมรับได้</li>
    </ol>
  </div></div>
  ${ofFoot('material')}`;
}

// ---------- FM-002/QP-CMD-MS-005 บันทึกการควบคุมงานประจำวัน ----------
function formDaily({ p, daily: dy, date, today }) {
  const day = dy?.date || date || today || '';
  const W = R.WEATHER;
  const wx = dy ? [dy.weather?.am && `เช้า ${W[dy.weather.am] || ''}`, dy.weather?.pm && `บ่าย ${W[dy.weather.pm] || ''}`].filter(Boolean).join(' · ') : '';
  const [from, to] = String(dy?.workHours || '').slice(0, 60).split(/–|-|—|ถึง/).map((x) => x.trim()).concat(['', '']);
  // รายละเอียดของงาน: งานที่บันทึก + ปริมาณงานจากบันทึกความคืบหน้าวันเดียวกัน (ถ้ามี)
  const work = linesOf(dy?.work).map(splitQty);
  const up = p && day ? store.updatesOf(p.id).find((u) => u.date === day) : null;
  if (dy || date) boqDone(p, day, dy).forEach(([w, q, u]) => work.push([w, `${q} ${u}`.trim()]));
  const workRows = pad(work.map(([w, q], i) => `<tr>${TD(String(i + 1), 'class="c"')}${TD(w, 'data-sug="work"')}${TD(q)}</tr>`), 11, `<tr>${TD('', 'class="c"')}${TD('', 'data-sug="work"')}${TD()}</tr>`).join('');
  // ปัญหา / การแก้ไข
  // 1.0.31 ปัญหาและอุปสรรค / การแก้ไข ที่กรอกในรายงานประจำวัน มาก่อน
  const probs = [
    ...linesOf(dy?.problems),
    ...(dy?.stoppage?.stopped ? [`หยุดงาน${dy.stoppage.hours ? ` ${dy.stoppage.hours} ชั่วโมง` : ''}${dy.stoppage.reason ? ` — ${dy.stoppage.reason}` : ''}`] : []),
    ...(up?.issues ? linesOf(up.issues) : []),
    ...(dy?.incident && R.INCIDENT?.[dy.incident] ? [`เหตุด้านความปลอดภัย: ${R.INCIDENT[dy.incident]}`] : []), // 1.0.45
    ...(dy?.safety ? linesOf(dy.safety).map((x) => `ความปลอดภัย: ${x}`) : []),
  ];
  const fixes = [...linesOf(dy?.solutions), ...linesOf(dy?.instructions)];
  const lineRows = (list, n) => pad(list.map((x) => `<tr class="blank">${TD(x, 'colspan="6"')}</tr>`), n, `<tr class="blank">${TD('', 'colspan="6"')}</tr>`).join('');
  // วัสดุนำเข้า · ผู้ปฏิบัติงาน · เครื่องจักรทุนแรง
  const mats = linesOf(dy?.materials).map(splitQty);
  const men = dy?.manpower || [];
  const eq = dy?.equipment || [];
  const n = Math.max(5, mats.length, men.length, eq.length);
  const resRows = Array.from({ length: n }, (_, i) => `<tr>${TD(mats[i]?.[0] || '', 'data-sug="mat"')}${TD(mats[i]?.[1] || '')}${TD(men[i] ? tradeLabel(men[i].trade) : '', 'data-sug="trade"')}${TD(men[i]?.count ?? '', 'class="c"')}${TD(eq[i]?.name || '', 'data-sug="equip"')}${TD(eq[i]?.count ?? '', 'class="c"')}</tr>`).join('');
  return `<div class="of-main">
  <div class="of-title">${e(ORG)}</div>
  <div class="of-sub">บันทึกการควบคุมงานประจำวัน</div>
  <table class="of">
    <colgroup><col style="width:50.4%"><col style="width:49.6%"></colgroup>
    <tr><td colspan="2">${pv('แผนก', p?.orgSection, '36%')}${pv('กอง', p?.orgDivision, '33%')}${pv('ฝ่าย', p?.orgDept, '31%')}</td></tr>
    <tr><td>${pv('งาน', p?.name)}</td><td>${pv('ผู้รับจ้าง', p?.contractor, '', 'contractor')}</td></tr>
    <tr><td>${pv('สถานที่', dy?.location || p?.location, '', 'location')}</td><td>${pv('ผู้แทนผู้รับจ้าง', dy?.rep || contractorRep(p), '', 'rep')}</td></tr>
    <tr><td>${pvd('วันที่', day, '38%')}${pv('เวลา จาก', from, '34%')}${pv('ถึง', to, '28%')}</td><td>${pv('สภาพอากาศ', wx)}</td></tr>
    <tr class="blank">${TD('', 'colspan="2"')}</tr>
  </table>
  <div class="of-gap"></div>
  <table class="of">
    <colgroup><col style="width:9%"><col style="width:45.5%"><col style="width:45.5%"></colgroup>
    <tr><th>ลำดับ</th><th>รายละเอียดของงาน</th><th>ปริมาณงาน</th></tr>
    ${workRows}
  </table>
  <table class="of" style="border-top:0">
    <colgroup><col style="width:31.6%"><col style="width:18.1%"><col style="width:18%"><col style="width:9.1%"><col style="width:15.8%"><col style="width:7.4%"></colgroup>
    <tr class="blank"><td colspan="6">หมายเหตุ - <span class="u">ปัญหา</span></td></tr>
    ${lineRows(probs, Math.min(6, Math.max(2, probs.length)))}
    <tr class="blank"><td colspan="6"><span style="padding-left:12mm" class="u">การแก้ไข</span></td></tr>
    ${lineRows(fixes, Math.min(6, Math.max(2, fixes.length)))}
    <tr><th colspan="2">วัสดุนำเข้า</th><th colspan="4">ผู้ปฏิบัติงานและเครื่องจักรทุนแรง</th></tr>
    <tr><th>ชนิด</th><th>ปริมาณ</th><th>ประเภท</th><th>จำนวน</th><th>ชนิด</th><th>จำนวน</th></tr>
    ${resRows}
  </table>
  <div class="of-gap"></div>
  <table class="of"><tr><td style="height:30px;overflow:visible">${pv('ผู้ควบคุมงาน', dy?.createdBy || supervisorName(p), '60%')}<span class="sp" style="width:40%"><span>ลงชื่อ</span>${SG('sg-in')}</span></td></tr></table>
  ${dy?.files?.length ? `<p class="small" style="margin-top:2mm">ภาพประกอบ ${dy.files.length} รูป (แนบท้าย)</p>` : ''}
  </div>
  ${ofFoot('daily')}`;
}
/** 1.0.14 หน้าภาพประกอบ (เรียงตามรายงาน + "รูปที่ n คำบรรยาย") — หน้าละ 6 รูป · รูปจากระบบใส่ให้หลังเปิดแบบฟอร์ม */
function photoPages(dy, title, { min = 0, cls = 'ph' } = {}) {
  const ids = (dy?.files || []);
  const n = Math.max(min, Math.ceil(ids.length / 6) * 6);
  const pages = [];
  for (let s = 0; s < n; s += 6) {
    const cell = (i) => `<td class="ph-cell" data-photo="${i}"><span class="ph-hint">คลิกเพื่อเลือกรูป หรือลากรูปมาวาง</span><button type="button" class="ph-x" aria-label="เอารูปออก">×</button><button type="button" class="ph-mk" aria-label="มาร์ค/โน้ตบนรูป">มาร์ค</button></td>`;
    const cap = (i) => {
      const id = ids[i];
      const c = id ? `รูปที่ ${i + 1}${dy.captions?.[id] ? ` ${dy.captions[id]}` : ''}` : '';
      return TD(c, 'class="cap" data-sug="cap"');
    };
    pages.push({ cls, html: `<table class="phg">
      <tr><th colspan="2">${e(title)}${n > 6 ? ` (${s / 6 + 1}/${n / 6})` : ''}</th></tr>
      ${[0, 2, 4].map((k) => `<tr>${cell(s + k)}${cell(s + k + 1)}</tr><tr>${cap(s + k)}${cap(s + k + 1)}</tr>`).join('')}
    </table>` });
  }
  return pages;
}
const PHOTO_CSS = `
.sheet.ph { padding: 10mm 14mm; font-size: 13px; font-family: 'Sarabun', Tahoma, sans-serif; }
table.phg { width: 100%; border-collapse: collapse; table-layout: fixed; }
table.phg th { border: 1px solid #000; font-size: 15px; padding: 3px; }
table.phg td { border: 1px solid #000; padding: 3px; text-align: center; }
table.phg td.ph-cell { height: 72mm; position: relative; cursor: pointer; }
table.phg td.ph-cell img { max-width: 100%; max-height: 70mm; object-fit: contain; display: block; margin: 0 auto; }
table.phg td.cap { height: 7mm; font-weight: 600; }
.ph-hint { color: #7A8496; font-size: 12px; }
.ph-cell.has-img .ph-hint { display: none; }
.ph-x, .ph-mk { position: absolute; top: 4px; display: none; height: 24px; border-radius: 12px; border: 0; background: rgba(0,0,0,.62); color: #fff; font-size: 12px; line-height: 24px; cursor: pointer; }
.ph-x { right: 4px; width: 24px; font-size: 15px; } .ph-mk { right: 32px; padding: 0 10px; font-family: inherit; }
.ph-cell.has-img:hover .ph-x, .ph-cell.has-img:focus-within .ph-x, .ph-cell.has-img:hover .ph-mk, .ph-cell.has-img:focus-within .ph-mk { display: block; }
body.official .sheet.ph { height: auto; min-height: 297mm; display: block; padding: 14mm 14mm; }
@media print { .sheet.ph { padding: 0; } body.official .sheet.ph { padding: 12mm; min-height: 0; } .ph-x, .ph-mk { display: none !important; } }
`;

// ---------- PT-F01 หนังสือขออนุมัติ + บันทึกการขออนุมัติ/ผลการตรวจสอบการขออนุมัติ ----------
const SUB_CSS = `
.sheet.letter { padding: 16mm 22mm 18mm; font-size: 15px; line-height: 1.7; }
.lh { border-bottom: 1.5px solid #555; padding-bottom: 4px; margin-bottom: 14px; min-height: 16mm; }
.lh .lh-name { display: block; font-size: 18px; font-weight: 700; }
.lh .lh-addr { display: block; font-size: 12.5px; color: #333; min-height: 1.2em; }
.lt-date { text-align: center; margin: 4px 0 16px; padding-left: 30%; }
table.lt-info { width: 100%; margin-bottom: 14px; }
table.lt-info td { padding: 1px 0; vertical-align: top; }
table.lt-info td.k { width: 1%; white-space: nowrap; padding-right: 8px; }
.att-row { display: flex; gap: 12px; } .att-row .att-t { flex: 1; } .att-row .att-q { flex: none; width: 31%; }
.para { margin: 0 0 12px; text-indent: 2.4em; text-align: left; min-height: 1.7em; }
.lt-close { margin: 26px 0 0 2.4em; }
.lt-sign { margin: 22px 0 0 46%; text-align: center; }
.lt-sign .sg-space { height: 46px; }
.sheet.tv { font-family: 'Taviraj', 'Angsana New', 'TH Sarabun New', serif; font-size: 13px; line-height: 1.45; }
table.rec { width: 100%; border-collapse: collapse; border: 2px solid #000; table-layout: fixed; }
table.rec th, table.rec td { border: 1px solid #000; padding: 2px 5px; font-weight: 400; }
table.rec .rec-t { text-align: center; font-size: 14px; padding: 3px; }
.rh { display: flex; gap: 10px; } .rh-l { flex: 1; } .rh-r { flex: none; width: 41%; text-align: right; }
.kv { display: flex; gap: 6px; align-items: baseline; } .kv .k { flex: none; width: 74px; } .kv .f { flex: 1; }
.rh-r .kv .k { width: auto; } .rh-r .kv { justify-content: flex-end; } .rh-r .kv .f { flex: 0 1 auto; text-align: left; }
.rh-gap { height: 14px; }
.ckgrid { display: grid; gap: 3px 14px; align-items: baseline; padding: 3px 0; font-size: 12.5px; }
.ckgrid > span { white-space: nowrap; }
.ckgrid.g3 { grid-template-columns: 74px repeat(3, max-content); column-gap: 30px; } .ckgrid.g5 { grid-template-columns: 74px repeat(5, max-content); }
.ckgrid .lbl { grid-column: 1; }
.ckgrid .q { display: inline-block; min-width: 2.2em; border-bottom: 1px dotted #000; text-align: center; }
.rec-items th { text-align: center; line-height: 1.3; vertical-align: middle; }
.rec-items td { height: 70px; text-align: center; vertical-align: middle; font-size: 12px; line-height: 1.35; }
.rec-note { margin-top: 3px; min-height: 1.4em; }
.rec-wrap { margin-top: 8mm; }
table.apv { width: 100%; border-collapse: collapse; border: 2px solid #000; table-layout: fixed; }
table.apv > tbody > tr > td { border: 2px solid #000; vertical-align: top; padding: 12px 14px 14px; height: 75mm; }
.ab { display: flex; flex-direction: column; gap: 3px; height: 100%; }
.ab .ah { margin-bottom: 8px; }
.ab .dline { display: flex; gap: 4px; align-items: baseline; } .ab .dline > span:first-child { flex: none; }
.ab .dline .f, .ab .dline .fd { flex: 1; border-bottom: 1px dotted #000; min-height: 1.35em; }
.ab .dline .f.has, .ab .dline .fd.has { border-bottom-color: transparent; }
.ab .ind { padding-left: 2.2em; }
.ab .cen { text-align: center; }
.ab .sgl { display: block; width: 52%; margin: 6px auto 2px; border-bottom: 1px dotted #000; height: 1.6em; }
.ab .nm { display: inline-block; min-width: 46%; }
.ab .role { font-size: 11.5px; color: #333; }
.ab .opt { display: flex; gap: 4px; align-items: baseline; padding-left: 0.4em; }
.ab .opt .f { flex: 1; border-bottom: 1px dotted #000; min-height: 1.35em; }
.ab .opt .f.has { border-bottom-color: transparent; }
@media print { .sheet.letter { padding: 2mm 8mm 0; } .sheet.tv { padding: 0; } }
`;
function formSub({ p, sub, today }) {
  const contractor = p?.contractor || '';
  const firm = /^บริษัท/.test(contractor) ? 'บริษัทฯ' : /^ห้าง/.test(contractor) ? 'ห้างฯ' : 'ผู้รับจ้าง';
  const files = sub ? (sub.files || []).map((id) => store.data.files.find((f) => f.id === id)).filter(Boolean) : [];
  const steps = sub?.steps || [];
  const no = sub ? (sub.form?.ref || `${R.subNo(sub)}${+sub.rev > 1 ? ` (ส่งครั้งที่ ${sub.rev})` : ''}`) : '';
  const title = sub?.title || '';
  const date = sub ? isoTh(sub.submittedAt) : today;
  const value = p?.contractValue !== '' && p?.contractValue != null && +p.contractValue > 0 ? +p.contractValue : 0;
  const days = p?.startDate && p?.endDate ? Math.round((Date.parse(p.endDate) - Date.parse(p.startDate)) / 864e5) + 1 : 0;
  const detail = String(sub?.detail || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join(' ').slice(0, 600);
  const P1 = `ตามที่ ${contractor || '………………………………'} ได้เป็นผู้รับจ้างทำ${p?.name || '………………………………………………'} มูลค่างาน ${value ? `${money(value)} บาท (${bahtText(value)})` : '……………………… บาท (………………………………)'} รวมภาษีมูลค่าเพิ่ม ระยะเวลาทำงาน ${days ? days.toLocaleString('th-TH') : '………'} วัน ตามสัญญาที่อ้างถึงนั้น`;
  const P2 = `ทาง${firm} มีความประสงค์${title ? `${title.replace(/^ขอ/, 'ขอ')}` : 'ขออนุมัติใช้วัสดุ ………………………………………………'}${detail ? ` ${detail}` : ''} เพื่อประกอบการดำเนินงานในโครงการฯ โดยมีรายละเอียดตามเอกสารแนบท้าย`;
  const P3 = `ในการนี้ ${firm} ขอความอนุเคราะห์จากท่าน โปรดพิจารณาอนุมัติตามที่เสนอ เพื่อให้การดำเนินโครงการเป็นไปอย่างต่อเนื่องและแล้วเสร็จตามแผนที่กำหนด`;
  const submitter = sub?.submittedByName || contractorRep(p);
  const atts = [
    `<div class="att-row">${F('1. ใบบันทึกการขออนุมัติ/ผลการตรวจสอบการขออนุมัติ', { cls: 'att-t' })}<span class="att-q">จำนวน ${F('2', { cls: 'q' })} แผ่น</span></div>`,
    ...files.map((f, i) => `<div class="att-row">${F(`${i + 2}. ${f.name}`, { cls: 'att-t' })}<span class="att-q">จำนวน ${F('1', { cls: 'q' })} ชุด</span></div>`),
  ];
  while (atts.length < 3) atts.push(`<div class="att-row">${F('', { cls: 'att-t', hint: `${atts.length + 1}. เอกสารแนบเพิ่ม (ถ้ามี)` })}</div>`);
  const letter = `
  <div class="lh">${F(contractor, { cls: 'lh-name', hint: 'ชื่อผู้รับจ้าง', bind: 'contractor' })}${F('', { cls: 'lh-addr', hint: 'ที่อยู่ / โทรศัพท์ของผู้รับจ้าง (ถ้ามี)' })}</div>
  <div class="lt-date">วันที่ ${FD(date, 'long', { ph: '…………………………………' })}</div>
  <table class="lt-info">
    <tr><td class="k">เลขที่</td><td>: ${F(no, { ph: DOTS })}</td></tr>
    <tr><td class="k">เรื่อง</td><td>: ${F(title, { ph: DOTS })}</td></tr>
    <tr><td class="k">เรียน</td><td>: ${F('ผู้ควบคุมงาน')}</td></tr>
    <tr><td class="k">อ้างถึง</td><td>: สัญญาเลขที่ ${F(p?.contractNo || '', { ph: '…………………', bind: 'contractNo' })} ลงวันที่ ${FD(p?.contractDate || '', 'long', { ph: '…………………………', bind: 'contractDate' })}</td></tr>
    <tr><td class="k">สิ่งที่แนบมาด้วย</td><td>${atts.join('')}</td></tr>
  </table>
  <p class="para f multi" data-f>${e(P1)}</p>
  <p class="para f multi" data-f>${e(P2)}</p>
  <p class="para f multi" data-f>${e(P3)}</p>
  <p class="lt-close">จึงเรียนมาเพื่อโปรดพิจารณา</p>
  <div class="lt-sign">ขอแสดงความนับถือ<br>${F(contractor, { ph: DOTS, bind: 'contractor' })}<div class="sg-space">${SG('sg-big')}</div>(${F(submitter, { ph: DOTS })})<br>${F('', { hint: 'ตำแหน่ง' })}</div>`;

  // หน้า 2 บันทึกการขออนุมัติ
  const vote = sub?.vote?.status === 'closed' ? (sub.vote.options || []).find((o) => o.id === sub.vote.result)?.label || '' : '';
  const ck = (on, label, q = null) => `<span>${CK(on)}${e(label)}${q != null ? `จำนวน${F(q, { cls: 'q' })}ชุด` : ''}</span>`;
  // 1.0.14 ข้อมูลที่ผู้รับจ้างกรอกตอนส่งเรื่อง (ตารางสิ่งที่เสนอ เอกสารแนบ ประเภทงาน)
  const sf = sub?.form || {};
  const at = sf.attach || {};
  const tp = (k) => (sf.types || []).includes(k);
  const attQ = (k) => (at[k] ? String(at[k]) : '');
  const docsN = at.docs ? String(at.docs) : (files.length ? String(files.length) : '');
  const specRows = (sf.specs || []).map((r, i) => `<tr>${TD(String(i + 1))}${TD(r.dwg)}${TD(r.tech)}${TD(r.prop)}${TD()}${TD()}${TD()}</tr>`);
  const items = pad(specRows, Math.max(8, specRows.length), `<tr>${TD()}${TD()}${TD()}${TD()}${TD()}${TD()}${TD()}</tr>`).join('');
  const record = `
  <table class="rec">
    <tr><th class="rec-t">บันทึกการขออนุมัติ/ผลการตรวจสอบการขออนุมัติ</th></tr>
    <tr><td>
      <div class="rh">
        <div class="rh-l">
          <div class="kv"><span class="k">เลขที่ :</span>${F(no)}</div>
          <div class="kv"><span class="k">เรื่อง :</span>${F(title)}</div>
          <div class="kv"><span class="k">วันที่ :</span>${FD(date, 'long', { ph: '' })}</div>
          <div class="kv"><span class="k">โครงการ :</span>${F(p?.name || '')}</div>
          <div class="kv"><span class="k">ผู้รับจ้าง :</span>${F(contractor, { bind: 'contractor' })}</div>
        </div>
        <div class="rh-r">
          <div class="kv"><span class="k">เรียน</span>${F('คณะกรรมการตรวจรับ ผ่านผู้ควบคุมงาน')}</div>
          <div class="kv"><span class="k">ตามสัญญาเลขที่ :</span>${F(p?.contractNo || '', { bind: 'contractNo' })}</div>
        </div>
      </div>
      <div class="rh-gap"></div>
    </td></tr>
    <tr><td>
      <div class="ckgrid g3">
        <span class="lbl">แนบเอกสาร</span>${ck(!!at.catalog, 'แค็ตตาล็อก', attQ('catalog'))}${ck(!!at.sample, 'ตัวอย่างวัสดุ', attQ('sample'))}${ck(!!docsN, 'เอกสารประกอบ', docsN)}
        <span class="lbl"></span>${ck(!!at.shop, 'Shop Drawing ', attQ('shop'))}${ck(!!at.other, 'อื่น', attQ('other'))}<span></span>
      </div>
      <div class="ckgrid g5">
        <span class="lbl">ประเภทงาน</span>${ck(tp('structure'), 'งานโครงสร้าง')}${ck(tp('arch'), 'งานสถาปัตยกรรม')}${ck(tp('sanitary'), 'งานระบบสุขาภิบาล')}${ck(tp('electric'), 'งานระบบไฟฟ้า')}${ck(tp('mech'), 'งานระบบเครื่องกล')}
        <span class="lbl"></span>${ck(tp('water'), 'งานระบบประปา')}<span style="grid-column:span 3">${CK(tp('other'))}งานอื่นๆ ${F(sf.typeOther || '', { ph: '……………………………………………' })}</span><span></span>
      </div>
    </td></tr>
  </table>
  <table class="rec rec-items" style="margin-top:4px">
    <colgroup><col style="width:8%"><col style="width:14.5%"><col style="width:18%"><col style="width:18%"><col style="width:14.5%"><col style="width:14.5%"><col style="width:12.5%"></colgroup>
    <tr><th colspan="4">สิ่งที่ผู้รับจ้างเสนอ</th><th colspan="3">ผลการตรวจสอบของ กฟผ.</th></tr>
    <tr><th>ลำดับ</th><th>หมายเลขแบบอ้างอิง<br>(Drawing No.)</th><th>คุณสมบัติ/ข้อกำหนดใน<br>สัญญา (Technical Spec.)</th><th>คุณสมบัติ/ข้อกำหนดที่เสนอ<br>(Submitted Spec.)</th><th>สิ่งที่ไม่สอดคล้อง<br>(Deviation)</th><th>เห็นชอบ/ไม่เห็นชอบ<br>(Accept/No.)</th><th>หมายเหตุ<br>(Remark)</th></tr>
    ${items}
  </table>
  <div class="rec-note">${F(vote ? `ผลโหวตเลือกรูปแบบ: ${vote}` : '', { hint: 'หมายเหตุใต้ตาราง (ถ้ามี)' })}</div>`;

  // หน้า 3 ช่องพิจารณา — จับคู่กับขั้นตอนพิจารณาในระบบ (ผู้ควบคุมงาน กรรมการตามลำดับ ประธานกรรมการ)
  const decided = (s) => s && (s.status === 'approved' || s.status === 'rejected');
  const supStep = steps.find((s) => s.role === 'supervisor');
  const comSteps = steps.filter((s) => s.role === 'committee');
  const hasSeat = (s) => s && s.seat !== '' && s.seat != null;
  const chairStep = comSteps.find((s) => hasSeat(s) && +s.seat === 0);
  const seats = committee(p);
  const chairMember = seats.find((m) => +m.seat === 0);
  let members = seats.filter((m) => +m.seat !== 0).map((m) => ({ m, s: comSteps.find((s) => hasSeat(s) && String(s.seat) === String(m.seat)) }));
  if (!members.length && comSteps.some((s) => !hasSeat(s))) members = comSteps.filter((s) => !hasSeat(s)).map((s) => ({ m: null, s }));
  while (members.length < 2) members.push({ m: null, s: null });
  const who = (s, m) => (decided(s) ? s.byName || nameOf(p, s.by) : '') || (m ? nameOf(p, m.email) : '');
  const when = (s) => (decided(s) ? isoTh(s.at) : '');
  const dl = (label, v, opts = {}) => `<div class="dline"><span>${e(label)}</span>${F(v, opts)}</div>`;
  const signBlock = (name, date, role = '', { dept = false } = {}) => `<span class="sgl">${SG()}</span>
    <div class="cen">(${F(name, { cls: 'nm', ph: DOTS })})</div>
    ${dept ? `<div class="dline ind" style="justify-content:center"><span>แผนก/หมวด</span>${F('', { style: 'flex:0 1 46%' })}</div>` : ''}
    <div class="cen">วันที่ ${FD(date, 'slash', { ph: '…………/…………/…………' })}</div>
    ${role ? `<div class="cen role">${F(role)}</div>` : ''}`;
  const boxSender = (comment, name, date, role) => `<div class="ab">${dl('หมายเหตุ', comment)}<div class="ind">จึงเรียนมาเพื่อโปรดพิจารณา</div>${signBlock(name, date, role)}</div>`;
  const boxChair = () => {
    const s = chairStep;
    const ok = decided(s) && s.status === 'approved';
    const no2 = decided(s) && s.status === 'rejected';
    return `<div class="ab" data-ckg><div class="ah">เรียน ประธานกรรมการ</div>
      <div class="opt">${CK(ok && !s.comment, 'chair')}<span>อนุมัติ</span></div>
      <div class="opt">${CK(ok && !!s.comment, 'chair')}<span>อนุมัติ โดย</span>${F(ok ? s.comment || '' : '')}</div>
      <div class="opt">${F('')}</div>
      <div class="opt">${CK(no2, 'chair')}<span>ไม่อนุมัติ โดย</span>${F(no2 ? s.comment || '' : '')}</div>
      <div class="opt">${F('')}</div>
      <div class="cen" style="margin-top:4px">ลงชื่อ</div>${signBlock(who(s, chairMember), when(s), 'ประธานกรรมการ', { dept: true })}</div>`;
  };
  const boxMember = ({ m, s }, i) => `<div class="ab" data-ckg><div class="ah">กรรมการ${m && +m.seat ? ` ลำดับที่ ${+m.seat}` : members.length > 2 ? ` ลำดับที่ ${i + 1}` : ''}</div>
      <div class="opt">${CK(decided(s) && s.status === 'approved', 'cm')}<span>เห็นชอบ</span></div>
      <div class="opt">${CK(decided(s) && s.status === 'rejected', 'cm')}<span>ไม่เห็นชอบ</span></div>
      ${dl('หมายเหตุ', decided(s) ? s.comment || '' : '')}
      <div class="opt">${F('')}</div>
      <div class="ind">จึงเรียนมาเพื่อโปรดพิจารณา</div>
      <div class="cen">ลงชื่อ</div>${signBlock(who(s, m), when(s), '', { dept: true })}</div>`;
  const boxAck = `<div class="ab"><div class="ah">หมายเหตุ</div><div style="margin-top:14px">ผู้รับจ้างลงนามรับทราบเพื่อดำเนินการต่อไป</div>${LINES(3)}</div>`;
  const cells = [
    boxSender('', submitter, date, 'ผู้รับจ้าง'),
    boxSender(decided(supStep) ? supStep.comment || '' : '', who(supStep, null) || supervisorName(p), when(supStep), 'ผู้ควบคุมงาน'),
    boxChair(),
    ...members.map(boxMember),
    boxAck,
  ];
  if (cells.length % 2) cells.push('');
  const rows = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(`<tr><td${i === 0 ? ' style="height:62mm"' : ''}>${cells[i]}</td><td${i === 0 ? ' style="height:62mm"' : ''}>${cells[i + 1]}</td></tr>`);
  const approvals = `<div class="rec-wrap"><table class="apv"><colgroup><col style="width:50%"><col style="width:50%"></colgroup><tbody>${rows.join('')}</tbody></table></div>`;
  return [{ cls: 'letter', html: letter }, { cls: 'tv', html: record }, { cls: 'tv', html: approvals }];
}

// ---------- PT-F07 Daily Report and Daily Request (ผู้รับจ้าง) ----------
const CDAILY_CSS = `
@page { size: A4; margin: 8mm; }
.sheet.cd { padding: 8mm; font-size: 9.6px; line-height: 1.3; font-family: 'Sarabun', Tahoma, sans-serif; }
table.cd { width: 100%; border-collapse: collapse; table-layout: fixed; }
table.cd td, table.cd th { border: 1px solid #000; padding: 1px 3px; height: 15px; vertical-align: middle; font-weight: 400; }
table.cd th { text-align: center; font-weight: 600; }
table.cd td.c, table.cd th.c { text-align: center; } table.cd td.r { text-align: right; }
.cd .blue { background: #0070C0; color: #fff; font-weight: 700; text-align: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.cd .yel { background: #FFFF00; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.cd .hd-t { font-size: 11.5px; font-weight: 700; text-decoration: underline; text-align: center; height: 22px; }
.cd .red { color: #C00000; }
.cd .kv { display: flex; gap: 4px; align-items: baseline; } .cd .kv .k { flex: none; width: 54px; } .cd .kv .f { flex: 1; }
.cd .wx { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-top: 2px; } .cd .wx .f { min-width: 5em; }
.cd .rt { text-align: right; } .cd .rt .f { min-width: 6em; }
.cd .fdrow { display: flex; justify-content: center; gap: 22px; }
.cd .g { font-weight: 600; } .cd .g1 { padding-left: 10px !important; } .cd .g2 { padding-left: 18px !important; } .cd .g3 { padding-left: 26px !important; }
.cd .gap { height: 4px; }
.cd .sgt td { height: 17px; } .cd .sgt .lbl { width: 50px; white-space: nowrap; } .cd .sgt .ln { border-bottom: 1px dotted #000; position: relative; }
@media print { .sheet.cd, .sheet.ph { padding: 0; } }
`;
const MP_DEFAULT = ['Project Manager', 'Site Engineer', 'Office Engineer', 'Supervisor', 'Foreman', 'Operator/Driver', 'M&E technician', 'Safety', 'Headman', 'Worker', 'Welder'];
function formCDaily({ p, daily: dy, date, today }) {
  const doc = today || todayTh();
  const rep = dy?.date || date || doc;
  const req = R.addDaysIso(rep, 1);
  const hours = dy?.workHours ? `${dy.workHours}${/น\.?$/.test(dy.workHours) ? '' : ' น.'}` : '08.00-17.00 น.';
  const W = R.WEATHER;
  const contractor = p?.contractor || '';
  // งานที่ทำได้ (รายงาน) — จากรายงานประจำวัน + บันทึกความคืบหน้า BOQ ของวันนั้น
  const done = linesOf(dy?.work).map((ln) => splitLine(ln.replace(/^\s*(?:\d+[.)]|[-•·])\s+/, '')));
  if (p) boqDone(p, rep, dy).forEach((x) => done.push(x));
  // งานที่ขอทำวันถัดไป (Daily Request) — กรอกในรายงานประจำวัน 1.0.14
  const reqs = (dy?.request || []);
  // 1.0.42 ผลอนุญาตคำขอ (ถ้าพิจารณาแล้วและคำขอไม่ถูกแก้หลังจากนั้น) — รายการที่ไม่อนุญาตมีหมายเหตุในช่อง
  const rAck = dy && ['ok', 'partial', 'no'].includes(R.dailyReqState(dy)) ? dy.reqAck : null;
  const nRows = Math.max(14, done.length, reqs.length);
  const dRows = Array.from({ length: nRows }, (_, i) => {
    const x = done[i], r = reqs[i];
    return `<tr>${TD(x ? String(i + 1) : '', 'class="c"')}${TD(x?.[0] || '', 'data-sug="work"')}${TD(x?.[1] || '', 'class="c"')}${TD(x?.[2] || '', 'class="c" data-sug="unit"')}${TD(r ? String(i + 1) : '', 'class="c"')}${TD(r ? `${r.work || ''}${rAck && !rAck.rows[i] ? ' (ไม่อนุญาต)' : ''}` : '', 'data-sug="req"')}${TD(r ? `${r.qty || ''}${r.unit ? ` ${r.unit}` : ''}`.trim() : '', 'class="c"')}${TD(r && r.men !== '' && r.men != null ? String(r.men) : '', 'class="c"')}</tr>`;
  }).join('');
  // ความคืบหน้าตาม BOQ ณ วันที่รายงาน
  const items = p ? store.boqOf(p.id) : [];
  const ups = p ? store.updatesOf(p.id).filter((u) => u.date && u.date <= rep) : [];
  const accum = Object.create(null), day = Object.create(null);
  ups.forEach((u) => Object.entries(u.entries || {}).forEach(([k, q]) => {
    accum[k] = (accum[k] || 0) + (+q || 0);
    if (u.date === rep) day[k] = (day[k] || 0) + (+q || 0);
  }));
  const dash = (v) => (v ? qtyTxt(v) : '-');
  const boqRows = [];
  let prev = [];
  items.forEach((it) => {
    const path = String(it.group || '').split(' › ').map((x) => x.trim()).filter(Boolean);
    path.forEach((g, i) => {
      if (prev[i] !== g || prev.slice(0, i).join('›') !== path.slice(0, i).join('›')) {
        boqRows.push(`<tr>${TD(g, `class="g g${Math.min(i, 3)}"`)}${TD()}${TD('', 'class="c"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD()}</tr>`);
      }
    });
    prev = path;
    const q = +it.qty || 0;
    const a = accum[it.id] || 0;
    const r = q > 0 ? Math.max(0, a / q) : 0;
    boqRows.push(`<tr>${TD(`${it.no ? `${it.no} ` : ''}${it.desc || ''}`, `class="g${Math.min(path.length, 3)}"`)}${TD(q ? qtyTxt(q) : '', 'class="r"')}${TD(it.unit || '', 'class="c"')}${TD(dash(day[it.id]), 'class="r"')}${TD(dash(a), 'class="r"')}${TD(q > 0 ? `${(r * 100).toFixed(1)}%` : '', 'class="r"')}${TD(q > 0 ? `${(Math.max(0, 1 - r) * 100).toFixed(1)}%` : '', 'class="r"')}${TD()}</tr>`);
  });
  while (boqRows.length < 10) boqRows.push(`<tr>${TD()}${TD('', 'class="r"')}${TD('', 'class="c"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD('', 'class="r"')}${TD()}</tr>`);
  const issues = [
    ...linesOf(dy?.problems),
    ...(dy?.stoppage?.stopped ? [`หยุดงาน${dy.stoppage.hours ? ` ${dy.stoppage.hours} ชม.` : ''}${dy.stoppage.reason ? ` — ${dy.stoppage.reason}` : ''}`] : []),
    ...ups.filter((u) => u.date === rep && u.issues).flatMap((u) => linesOf(u.issues)),
    ...linesOf(dy?.solutions).map((x) => `การแก้ไข: ${x}`),
  ].join('\n');
  // แทรกช่อง "ปัญหาและอุปสรรค" (ช่องเดียวสูงตลอดตาราง) ในแถวแรก
  boqRows[0] = boqRows[0].replace(/<\/tr>$/, `<td class="f multi" data-f rowspan="${boqRows.length}" style="vertical-align:top">${e(issues)}</td></tr>`);
  // คนงาน: สะสมจากรายงานประจำวันก่อนหน้า + วันนี้
  // 1.0.15 นับจากรายงานชนิดเดียวกัน (Daily Report ของผู้รับจ้าง หรือรายงานผู้ควบคุมงานเมื่อผู้รับจ้างยังไม่ได้บันทึกในระบบ)
  const cKind = dy ? R.dailyKind(dy) : (p && store.dailyOf(p.id, 'contractor').length ? 'contractor' : '');
  const dys = p ? store.dailyOf(p.id, cKind).filter((x) => x.date <= rep && x.id !== dy?.id) : [];
  const trades = [];
  const upto = Object.create(null), now = Object.create(null);
  // ชื่อตำแหน่งเดียวกัน (รวม "กรรมกร" = "ผู้ปฏิบัติงาน") นับเป็นแถวเดียว
  [...(dy ? [dy] : []), ...dys].forEach((x) => (x.manpower || []).forEach((m) => { const t = tradeLabel(m.trade); if (t && !trades.includes(t)) trades.push(t); }));
  dys.filter((x) => x.date < rep).forEach((x) => (x.manpower || []).forEach((m) => { const t = tradeLabel(m.trade); upto[t] = (upto[t] || 0) + (+m.count || 0); }));
  (dy?.manpower || []).forEach((m) => { const t = tradeLabel(m.trade); now[t] = (now[t] || 0) + (+m.count || 0); });
  const mpList = trades.length ? trades : MP_DEFAULT;
  const eq = (dy?.equipment || []).filter((x) => x.name);
  const half = Math.max(15, Math.ceil(eq.length / 2));
  const nMp = Math.max(16, mpList.length, half);
  // แถวเดียวกัน: คนงาน (ซ้าย) และเครื่องจักร 2 ชุดคอลัมน์ (ขวา) — ผลรวม Accumulate และ Total คำนวณใหม่เมื่อแก้ตัวเลข
  const resRows = Array.from({ length: nMp }, (_, i) => {
    const t = mpList[i];
    const u = t && trades.length ? qtyTxt(upto[t] || 0) : '';
    const n = t && trades.length ? qtyTxt(now[t] || 0) : '';
    const a = eq[i], b = eq[i + nMp];
    return `<tr>${TD(t ? `${i + 1}. ${t}` : '', 'data-sug="trade"')}${TD(u, 'class="r" data-col="ud"')}${TD('', 'class="r" data-col="uo"')}${TD(n, 'class="r" data-col="dd"')}${TD('', 'class="r" data-col="do"')}<td class="r" data-calc="ud+dd" data-col="ad"></td><td class="r" data-calc="uo+do" data-col="ao"></td>`
      + `${TD(a ? `${i + 1}. ${a.name}` : '', 'data-sug="equip"')}${TD(a ? qtyTxt(a.count) : '', 'class="c" data-col="eq"')}${TD()}${TD(b ? `${i + nMp + 1}. ${b.name}` : '', 'data-sug="equip"')}${TD(b ? qtyTxt(b.count) : '', 'class="c" data-col="eq"')}${TD()}</tr>`;
  }).join('');
  const wx = dy ? [dy.weather?.am && W[dy.weather.am], dy.weather?.pm && W[dy.weather.pm]].filter(Boolean).join(' / ') : '';
  const wxNight = dy?.weather?.night ? W[dy.weather.night] || '' : '';
  const pm25 = dy?.weather?.pm25 !== '' && dy?.weather?.pm25 != null ? String(dy.weather.pm25) : '';
  const rainMm = dy?.weather?.rain !== '' && dy?.weather?.rain != null ? String(dy.weather.rain) : ''; // 1.0.38
  const sgCell = (name, role, dateIso) => `<td style="padding:2px 4px;vertical-align:top"><table class="cd sgt"><colgroup><col style="width:50px"><col></colgroup>
    <tr><td class="lbl" style="border:0">Signature :</td><td style="border:0" class="ln">${SG()}</td></tr>
    <tr><td class="lbl" style="border:0">Name :</td><td style="border:0">${F(name, { ph: '…………………………' })}</td></tr>
    <tr><td class="lbl" style="border:0">Date :</td><td style="border:0">${FD(dateIso, 'med', { ph: '……………………………' })}</td></tr>
    <tr><td style="border:0"></td><td style="border:0" class="c">${F(role, { hint: 'ตำแหน่ง' })}</td></tr></table></td>`;
  const page1 = `
  <table class="cd">
    <colgroup><col style="width:50%"><col style="width:50%"></colgroup>
    <tr><td class="hd-t">Daily Report and Daily Request</td><td class="hd-t">${F(contractor, { hint: 'ชื่อผู้รับจ้าง', bind: 'contractor' })}</td></tr>
    <tr><td style="padding:3px 4px">
        <div class="kv"><span class="k">Project :</span>${F(p ? `${p.code ? `${p.code} ` : ''}${p.name}` : '', { bind: 'proj' })}</div>
        <div class="kv"><span class="k">Owner :</span>${F(ORG)}</div>
        <div class="kv"><span class="k">Contractor :</span>${F(contractor, { bind: 'contractor' })}</div>
        <div class="wx"><span>สภาพอากาศ 06.00–18.00 น. ${F(wx)}</span><span>18.00–06.00 น. ${F(wxNight)}</span><span>PM 2.5 ${F(pm25)} µg/m³</span>${rainMm ? `<span>ฝน ${F(rainMm)} มม.</span>` : ''}</div>
      </td>
      <td style="padding:3px 6px">
        <div class="rt">สัญญาเลขที่ ${F(p?.contractNo || '', { ph: '……………………', bind: 'contractNo' })} ลงวันที่ ${FD(p?.contractDate || '', 'long', { ph: '……………………', bind: 'contractDate' })}</div>
        <div class="rt" style="margin-top:14px">Date: <span class="red">${FD(doc, 'long')}</span></div>
      </td></tr>
  </table>
  <table class="cd" style="border-top:0">
    <colgroup><col style="width:4%"><col style="width:29%"><col style="width:6%"><col style="width:6%"><col style="width:4%"><col style="width:39%"><col style="width:5%"><col style="width:7%"></colgroup>
    <tr><td colspan="4" class="blue">Daily Report</td><td colspan="4" class="blue">Daily Request</td></tr>
    <tr><td colspan="4"><div class="fdrow red"><span>For date : ${FD(rep, 'short', { id: 'rep' })}</span><span>Time : ${F(hours)}</span></div></td>
      <td colspan="4"><div class="fdrow red"><span>For date : ${FD(req, 'short', { follow: 'rep:1' })}</span><span>Time : ${F(hours)}</span></div></td></tr>
    <tr><th rowspan="2">ลำดับ</th><th rowspan="2">รายละเอียดของงาน</th><th colspan="2">ปริมาณที่ทำได้</th><th rowspan="2">ลำดับ</th><th rowspan="2">รายละเอียดของงาน</th><th rowspan="2">ปริมาณ</th><th rowspan="2">ช่าง/คนงาน</th></tr>
    <tr><th>จำนวน</th><th>หน่วย</th></tr>
    ${dRows}
    <tr><td colspan="8"><div class="kv"><span class="k" style="width:auto;color:#0070C0">Miscellaneous works :</span>${F('')}</div></td></tr>
    <tr>${TD('', 'colspan="8"')}</tr>
  </table>
  <div class="gap"></div>
  <table class="cd">
    <colgroup><col style="width:33%"><col style="width:7%"><col style="width:5%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:9%"><col style="width:18%"></colgroup>
    <tr><th class="blue">Description</th><th class="blue">Est. Qty.</th><th class="blue">Unit</th><th class="blue">Yesterday Qty.</th><th class="blue">Accum. Qty.</th><th class="blue">Progress (%)</th><th class="blue">Remaining Qty.</th><th class="blue">Remark</th><th class="yel">ปัญหาและอุปสรรค</th></tr>
    ${boqRows.join('')}
  </table>
  <div class="gap"></div>
  <table class="cd">
    <colgroup><col style="width:16%"><col style="width:5.8%"><col style="width:5.8%"><col style="width:5.8%"><col style="width:5.8%"><col style="width:5.8%"><col style="width:5.8%"><col style="width:14.5%"><col style="width:4.2%"><col style="width:5.5%"><col style="width:14.5%"><col style="width:4.2%"><col style="width:6.3%"></colgroup>
    <tr><th rowspan="2" class="blue">Description</th><th colspan="2" class="blue">Upto last day</th><th colspan="2" class="blue">To day</th><th colspan="2" class="blue">Accumulate</th><th colspan="6" class="blue">Const. Equipment Status (S/D)</th></tr>
    <tr><th class="blue">Day</th><th class="blue">O/T(hr.)</th><th class="blue">Day</th><th class="blue">O/T(hr.)</th><th class="blue">Day</th><th class="blue">O/T(hr.)</th><th class="blue">Description</th><th class="blue">Qty.</th><th class="blue">Remark</th><th class="blue">Description</th><th class="blue">Qty.</th><th class="blue">Remark</th></tr>
    ${resRows}
    <tr><td class="c">Total (MD)</td><td class="r" data-sum="ud"></td><td class="r" data-sum="uo"></td><td class="r" data-sum="dd"></td><td class="r" data-sum="do"></td><td class="r" data-sum="ad"></td><td class="r" data-sum="ao"></td><td colspan="4" class="c">Total (SD)</td><td class="c" data-sum="eq"></td><td></td></tr>
  </table>
  <table class="cd" style="margin-top:-1px">
    <colgroup><col style="width:20%"><col style="width:20%"><col style="width:20%"><col style="width:40%"></colgroup>
    <tr><th colspan="3">ผู้รับจ้าง</th><th>ผู้ควบคุมงาน</th></tr>
    <tr>${sgCell(dy?.rep || contractorRep(p), 'วิศวกรโครงการ', doc)}${sgCell('', 'วิศวกรสนาม', doc)}${sgCell('', 'เจ้าหน้าที่ความปลอดภัย', doc)}${sgCell(rAck?.by || supervisorName(p), 'ผู้ควบคุมงาน', rAck && Date.parse(rAck.at) ? new Date(Date.parse(rAck.at) + 7 * 3600e3).toISOString().slice(0, 10) : '')}</tr>
    ${rAck ? `<tr><td colspan="4" class="f">Daily Request: ${e(R.DAILY_REQ_STATE[R.dailyReqState(dy)])}${rAck.note ? ` — ${e(rAck.note)}` : ''}</td></tr>` : ''}
  </table>`;
  return [{ cls: 'cd', html: page1 }, ...photoPages(dy, 'ภาพประกอบการทำงาน', { min: 6 })];
}

// ---------- F03 รายงานประจำสัปดาห์ (1.0.14: เลือกสัปดาห์ที่ · เปอร์เซ็นต์งานตาม BOQ · S-Curve · ดึงจากรายงานประจำวัน) ----------
/** ช่วงวันของสัปดาห์ที่ N ของสัญญา (ตรงกับ weekNo: สัปดาห์ที่ 1 เริ่มวันเริ่มสัญญา) */
export function weekRange(p, week, to) {
  if (p?.startDate && week >= 1) {
    const from = week === 1 ? p.startDate : R.addDaysIso(p.startDate, 7 * (week - 1) + 1);
    return { from, to: R.addDaysIso(p.startDate, 7 * week), week };
  }
  return { from: R.addDaysIso(to, -6), to, week: null };
}
/** สัปดาห์ที่เลือกได้ (ตั้งแต่เริ่มสัญญาถึงสัปดาห์ปัจจุบันหรือสิ้นสัญญา) */
export function weekOptions(p, today) {
  if (!p?.startDate) return [];
  const last = Math.max(1, Math.min(weekNo(p, today) || 1, p.endDate ? weekNo(p, p.endDate) || 1 : 9999));
  const out = [];
  for (let w = last; w >= 1 && out.length < 400; w--) { const r = weekRange(p, w); out.push({ week: w, label: `สัปดาห์ที่ ${w} (${fmtDate(r.from)} – ${fmtDate(r.to)})` }); }
  return out;
}
function sCurveSvg(p, items, ups, from, to, week) {
  const plan = planSeries(p, 80, items);
  const act = p ? actualSeries(p, items, ups, to, store.attendanceOf(p.id)) : [];
  if (!p?.startDate || !p?.endDate || (!plan.length && !act.length)) return '<p class="muted small">ใส่วันเริ่ม/สิ้นสุดสัญญาที่ตั้งค่าโครงการ เพื่อแสดง S-Curve</p>';
  const s = p.startDate, e = p.endDate > to ? p.endDate : to;
  const span = Math.max(1, diffDays(s, e));
  const W = 660, H = 236, L = 40, Rm = 12, T = 12, B = 30;
  const top = Math.max(1, ...plan.map((x) => x.v), ...act.map((x) => x.v));
  const x = (d) => L + (Math.min(span, Math.max(0, diffDays(s, d))) / span) * (W - L - Rm);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const path = (pts) => pts.map((pt, i) => `${i ? 'L' : 'M'}${x(pt.date).toFixed(1)},${y(pt.v).toFixed(1)}`).join('');
  const grid = [0, 0.25, 0.5, 0.75, 1].map((g) => `<line x1="${L}" x2="${W - Rm}" y1="${y(g).toFixed(1)}" y2="${y(g).toFixed(1)}" stroke="#D5DAE3" stroke-width="1"/><text x="${L - 4}" y="${(y(g) + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#5B6577">${g * 100}%</text>`).join('');
  const ticks = [s, R.addDaysIso(s, Math.round(span / 2)), e].map((d, i) => `<text x="${x(d).toFixed(1)}" y="${H - 10}" text-anchor="${['start', 'middle', 'end'][i]}" font-size="10" fill="#5B6577">${e2(fmtDate(d))}</text>`).join('');
  const band = `<rect x="${x(from).toFixed(1)}" y="${T}" width="${Math.max(2, x(to) - x(from)).toFixed(1)}" height="${H - T - B}" fill="#F2A900" fill-opacity=".14"/>`;
  const last = act.length ? act[act.length - 1] : null;
  return `<svg class="scurve" viewBox="0 0 ${W} ${H}" role="img" aria-label="S-Curve แผนงานเทียบผลงานสะสม">
    ${grid}${band}
    <line x1="${x(to).toFixed(1)}" x2="${x(to).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="#E8590C" stroke-width="1.2" stroke-dasharray="3 3"/>
    <text x="${(x(to) + 4).toFixed(1)}" y="${T + 10}" font-size="10" fill="#B4430A">${week ? `สัปดาห์ที่ ${week}` : e2(fmtDate(to))}</text>
    ${plan.length ? `<path d="${path(plan)}" fill="none" stroke="#7A8496" stroke-width="2" stroke-dasharray="6 4"/>` : ''}
    ${act.length ? `<path d="${path(act)}" fill="none" stroke="#1D4F91" stroke-width="2.6"/>` : ''}
    ${last ? `<circle cx="${x(last.date).toFixed(1)}" cy="${y(last.v).toFixed(1)}" r="3.5" fill="#1D4F91"/>` : ''}
    ${ticks}
    <g font-size="10.5" fill="#333"><line x1="${L + 8}" x2="${L + 30}" y1="${T + 6}" y2="${T + 6}" stroke="#7A8496" stroke-width="2" stroke-dasharray="6 4"/><text x="${L + 34}" y="${T + 10}">แผนงานสะสม</text>
    <line x1="${L + 112}" x2="${L + 134}" y1="${T + 6}" y2="${T + 6}" stroke="#1D4F91" stroke-width="2.6"/><text x="${L + 138}" y="${T + 10}">ผลงานสะสม</text></g>
  </svg>`;
}
const e2 = (t) => e(t);
// ---------- 1.0.29 หัวบันทึก (จาก/เรื่อง/วันที่ · เรียน) แบบบันทึกข้อความของ กฟผ. ----------
/** ผู้ลงนามของบันทึกที่ผู้ควบคุมงานออก: ผู้ใช้ (ถ้าเป็นผู้ควบคุมงาน/เจ้าของโครงการ) หรือผู้ควบคุมงานคนแรก · ตำแหน่งจากบัญชีผู้ใช้ */
function signer(p) {
  const me = store.me;
  const mine = p && me?.email && (R.isOwner(p, me) || R.roleOf(p, me.email) === 'supervisor');
  const email = mine ? R.norm(me.email) : supervisors(p)[0]?.email || '';
  const name = mine ? (me.name || nameOf(p, email)) : email ? nameOf(p, email) : '';
  const title = email && store.profilesOn ? store.profileOf(email)?.title || '' : '';
  return { name: name && name !== email ? name : '', title: [title, p?.orgSection].filter(Boolean).join(' ') };
}
function memoHead({ from = '', subject = [], date = '', to = '' }) {
  const org = store.settings.orgName || ORG;
  return `<div class="mm-org">${e(org)}</div><div class="mm-kind">บันทึก</div>
  <table class="mm-head"><tr><td class="mm-l">
    <div class="mm-row"><span class="mm-k">จาก</span>${F(from, { ph: '……………………………………' })}</div>
    <div class="mm-row"><span class="mm-k">เรื่อง</span>${F(subject[0] || '', { ph: '……………………………………' })}</div>
    ${subject.slice(1).map((x) => `<div class="mm-row">${F(x)}</div>`).join('')}
    <div class="mm-row"><span class="mm-k">วันที่</span>${FD(date, 'long', { ph: '…………………………' })}</div>
  </td><td class="mm-r"><div class="mm-k">เรียน</div><div class="mm-to">${F(to, { ph: '……………………………………' })}</div></td></tr></table>`;
}
/** ช่องลงนามท้ายบันทึก (ขวา) */
const memoSign = (lead, name, title, role) => `<div class="mm-sign">
  ${lead ? `<div class="mm-lead">${F(lead)}</div>` : ''}
  <div class="mm-sgl"><span>ลงชื่อ</span>${SG('sg-in')}</div>
  <div>(${F(name, { cls: 'nm', ph: DOTS })})</div>
  <div>${F(title, { ph: 'ตำแหน่ง ……………………' })}</div>
  <div>${F(role)}</div></div>`;
/** ช่องรับทราบของผู้รับจ้าง (ซ้าย) */
const memoAck = (p) => `<div class="mm-ack"><div class="mm-lead">รับทราบ</div>
  <div class="mm-sgl"><span>ลงชื่อ</span>${SG('sg-in')}</div>
  <div>(${F(contractorRep(p), { cls: 'nm', ph: DOTS })})</div>
  <div>${F(p?.contractor || '', { ph: 'ผู้รับจ้าง ……………………' })}</div>
  <div>วันที่ ${FD('', 'slash', { ph: '……/……/……' })}</div></div>`;
/** บรรทัดข้อความที่แก้ได้ (บรรทัดละช่อง) — n = จำนวนบรรทัดขั้นต่ำ */
const mmLines = (vals, n = 1, ph = '-') => pad(vals, n, '').map((v) => `<div class="mm-l f" data-f data-ph="${e(ph)}">${e(v)}</div>`).join('');
const mmList = (vals, n = 1) => `<ol class="mm-list">${pad(vals, n, '').map((v) => `<li><div class="mm-l f" data-f>${e(v)}</div></li>`).join('')}</ol>`;
const pct2 = (v) => (Math.abs(v) < 0.005 ? '-' : (Math.round(v * 100) / 100).toFixed(2));
const contractDays = (p) => (p?.startDate && p?.endDate ? diffDays(p.startDate, p.endDate) + 1 : 0);

/** รูปจากรายงานประจำวันในช่วงวันที่ (ทุกชนิดที่ผู้ใช้เห็น) — [{ f, cap, date }] */
export function weekPhotoList(p, from, to) {
  if (!p) return [];
  const seen = new Set();
  const out = [];
  store.dailyOf(p.id).filter((d) => d.date >= from && d.date <= to).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : R.dailyKind(a) ? 1 : -1)).forEach((d) => {
    for (const [, f] of dailyPhotos(d)) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push({ f, cap: d.captions?.[f.id] || '', date: d.date });
    }
  });
  return out;
}
/** หน้ารูปดำเนินงาน หน้าละ 2 รูป (แบบตัวอย่างรายงานประจำสัปดาห์) */
function photoPages2(list, title) {
  const n = Math.max(2, Math.ceil(list.length / 2) * 2);
  const pages = [];
  for (let s0 = 0; s0 < n; s0 += 2) {
    const cell = (i) => `<div class="ph2-cell ph-cell" data-photo="${i}"><span class="ph-hint">คลิกเพื่อเลือกรูป หรือลากรูปมาวาง</span><button type="button" class="ph-x" aria-label="เอารูปออก">×</button><button type="button" class="ph-mk" aria-label="มาร์ค/โน้ตบนรูป">มาร์ค</button></div>
      <div class="ph2-cap f" data-f data-sug="cap">${e(list[i] ? (list[i].cap || `วันที่ ${fmtDate(list[i].date, 'long')}`) : '')}</div>`;
    pages.push({ cls: 'ph2', html: `${s0 === 0 ? `<div class="ph2-t">${e(title)}</div>` : ''}${cell(s0)}${cell(s0 + 1)}` });
  }
  return pages;
}

/**
 * PT-F03 รายงานประจำสัปดาห์ (1.0.29 ตามแบบบันทึกของผู้ควบคุมงาน):
 * หัวบันทึก → บทนำ → ตาราง % งานเทียบแผน (หมวด/หมวดย่อย) → สรุป → ปัญหาอุปสรรค/วิธีแก้ไข → หมายเหตุ → การดำเนินงานรายวัน
 * → ลงนามผู้ทำ → แผ่น S-Curve (กระดาษแนวนอน) → รูปดำเนินงาน
 */
function formWeekly({ p, to, today, week }) {
  const t0 = to || today || todayTh();
  const wk = week || (p?.startDate ? weekNo(p, t0) : null);
  const rng = weekRange(p, wk, t0);
  const from = rng.from;
  to = rng.to;
  const days = [];
  for (let d0 = from; d0 <= to; d0 = R.addDaysIso(d0, 1)) days.push(d0);
  const dys = p ? store.dailyOf(p.id) : [];
  const items = p ? store.boqOf(p.id) : [];
  const ups = p ? sortUpdates(store.updatesOf(p.id)) : [];
  const att = p ? store.attendanceOf(p.id) : null;
  // ผลงาน/แผน "ถึงปัจจุบัน": สัปดาห์ที่ยังไม่จบใช้วันนี้ · สัปดาห์ที่ผ่านแล้วใช้วันสุดท้ายของสัปดาห์
  const asOf = today && today < to ? (today < from ? from : today) : to;
  const a = p ? analyze(p, items, ups, store.settings, asOf, att) : null;
  const subs = p ? store.subsOf(p.id) : [];
  const inWeek = (iso) => String(iso || '').slice(0, 10) >= from && String(iso || '').slice(0, 10) <= to;
  const weekDys = dys.filter((x) => inWeek(x.date));
  const issues = [
    ...weekDys.filter((x) => String(x.problems || '').trim()).map((x) => `${d(x.date)}: ${x.problems}`),
    ...ups.filter((u) => inWeek(u.date) && u.issues).map((u) => `${d(u.date)}: ${u.issues}`),
    ...weekDys.filter((x) => x.stoppage?.stopped).map((x) => `${d(x.date)}: หยุดงาน${x.stoppage.hours ? ` ${x.stoppage.hours} ชม.` : ''}${x.stoppage.reason ? ` — ${x.stoppage.reason}` : ''}`),
    ...weekDys.filter((x) => R.dailyKind(x) === '' && String(x.safety || '').trim()).map((x) => `${d(x.date)}: ความปลอดภัย — ${x.safety}`),
    ...weekDys.filter((x) => x.incident && R.INCIDENT?.[x.incident]).map((x) => `${d(x.date)}: เหตุด้านความปลอดภัย — ${R.INCIDENT[x.incident]}${R.dailyKind(x) === 'contractor' ? ' (รายงานผู้รับจ้าง)' : ''}`), // 1.0.45
  ];
  // 1.0.31 การแก้ไขจากรายงานประจำวันในสัปดาห์
  const fixWeek = weekDys.filter((x) => String(x.solutions || '').trim()).map((x) => `${d(x.date)}: ${x.solutions}`);
  const pend = subs.filter((x) => x.status === 'pending');
  // ตาราง % งาน: หมวด (และหมวดย่อยตามชื่อหมวด "หมวด › หมวดย่อย") — น้ำหนัก · ทำได้ในสัปดาห์ · แล้วเสร็จสะสม (ร้อยละของงานทั้งหมด)
  const cumPrev = cumulative(ups.filter((u) => u.date && u.date < from));
  const cumTo = cumulative(ups.filter((u) => u.date && u.date <= asOf));
  const wf = p ? weightFn(p, items) : () => 0;
  const tw = items.reduce((s0, it) => s0 + (+wf(it) || 0), 0);
  const rPrev = p ? itemRatioFn(p, items, cumPrev, att, R.addDaysIso(from, -1)) : () => 0;
  const rTo = p ? itemRatioFn(p, items, cumTo, att, asOf) : () => 0;
  const tops = [];
  items.forEach((it) => {
    const parts = String(it.group || 'ไม่ระบุหมวด').split(' › ');
    const g = parts[0], sg = parts[1] || '';
    let o = tops.find((x) => x.g === g);
    if (!o) { o = { g, w: 0, pre: 0, now: 0, subs: [] }; tops.push(o); }
    const w = +wf(it) || 0;
    const add = (x) => { x.w += w; x.pre += w * rPrev(it); x.now += w * rTo(it); };
    add(o);
    let so = o.subs.find((x) => x.g === sg);
    if (!so) { so = { g: sg, w: 0, pre: 0, now: 0 }; o.subs.push(so); }
    add(so);
  });
  const P = (v) => (tw ? (v / tw) * 100 : 0);
  const vcell = (v) => { const t = pct2(v); return `<td class="v${t === '-' ? '' : ' red'}">${t}</td>`; };
  const trow = (no, name, o, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td class="c">${e(no)}</td><td>${e(name)}</td>${o ? `<td class="c">${P(o.w).toFixed(2)}%</td>${vcell(P(o.now - o.pre))}${vcell(P(o.now))}` : '<td></td><td class="v">-</td><td class="v">-</td>'}</tr>`;
  const tbody = tops.map((o, i) => {
    const named = o.subs.filter((x) => x.g);
    if (!named.length) return trow(`${i + 1}.`, o.g, o, 'grp');
    const rest = o.subs.find((x) => !x.g);
    return trow(`${i + 1}.`, o.g, null, 'grp') + [...named, ...(rest ? [{ ...rest, g: 'รายการอื่นในหมวด' }] : [])].map((x, j) => trow('', `${i + 1}.${j + 1} ${x.g}`, x)).join('');
  }).join('');
  const sum = tops.reduce((acc, o) => ({ pre: acc.pre + o.pre, now: acc.now + o.now }), { pre: 0, now: 0 });
  const actual = a ? a.actual * 100 : P(sum.now);
  const plan = a ? a.plan * 100 : 0;
  const diff = Math.round((plan - actual) * 100) / 100;
  // การดำเนินงานรายวัน
  const dayLine = (iso) => {
    const list = weekDys.filter((x) => x.date === iso).sort((x, y) => (R.dailyKind(x) ? 1 : 0) - (R.dailyKind(y) ? 1 : 0));
    const x = list[0];
    let txt;
    if (!x) txt = 'ไม่มีรายงานประจำวัน';
    else {
      const work = list.flatMap((y) => linesOf(y.work)).map((ln) => { const [ww, q, u] = splitLine(ln); return `${ww}${q ? ` ${q}${u ? ` ${u}` : ''}` : ''}`; });
      const uniq = [...new Set(work)];
      txt = uniq.length ? uniq.join(' และ ') : (R.manpowerTotal(x) ? 'ดำเนินงาน (ไม่ได้ระบุรายละเอียด)' : 'ผู้รับจ้างไม่ได้เข้าดำเนินงาน');
      const st = list.find((y) => y.stoppage?.stopped)?.stoppage;
      if (st) txt += ` (หยุดงาน${st.hours ? ` ${st.hours} ชม.` : ''}${st.reason ? ` — ${st.reason}` : ''})`;
    }
    return `วันที่ ${fmtDate(iso, 'long')} ${txt}`;
  };
  const notes = pend.slice(0, 6).map((x) => `เรื่อง${x.title ? ` "${x.title}"` : ''} (${R.subNo(x)}) อยู่ระหว่าง${x.steps?.[x.currentStep || 0]?.label || 'พิจารณา'} ${Math.floor(R.subSla(x, p, store.settings).age)} วัน`);
  const sg = signer(p);
  const intro = p
    ? `ตามที่มีงาน "${p.name}"${p.location ? ` ที่ ${p.location}` : ''}${p.contractor ? ` โดย ผู้รับจ้าง ${p.contractor}` : ''}${p.contractNo ? ` สัญญาเลขที่ ${p.contractNo}` : ''}${p.startDate ? ` เริ่มสัญญาวันที่ ${fmtDate(p.startDate, 'long')}` : ''}${p.endDate ? ` ถึง วันที่ ${fmtDate(p.endDate, 'long')}` : ''}${contractDays(p) ? ` รวมระยะเวลาดำเนินการ ${contractDays(p).toLocaleString('th-TH')} วัน` : ''}${+p.contractValue ? ` ราคางานก่อสร้าง ${money(p.contractValue)} บาท (รวมภาษีมูลค่าเพิ่ม)` : ''}`
    : '';
  const intro2 = `ขอรายงานความก้าวหน้าผลงานประจำสัปดาห์ตั้งแต่วันที่ ${fmtDate(from, 'long')} ถึง ${fmtDate(to, 'long')} โดยมีรายละเอียดดังนี้`;
  const memo = `${memoHead({ from: `ผู้ควบคุมงาน${p?.orgSection ? ` ${p.orgSection}` : ''}`, subject: [`รายงานประจำสัปดาห์ ครั้งที่ ${wk || '…'}`, p ? `งาน${p.name}` : ''], date: today || todayTh(), to: 'คณะกรรมการตรวจรับงานจ้างฯ และผู้เกี่ยวข้อง' })}
  <div class="mm-para f" data-f data-ph="ตามที่มีงาน …">${e(intro)}</div>
  <div class="mm-para f" data-f>${e(intro2)}</div>
  ${tops.length ? `<table class="wk-t"><colgroup><col style="width:8%"><col><col style="width:13%"><col style="width:15%"><col style="width:14%"></colgroup>
    <thead><tr><th>ลำดับ<br>ที่</th><th>รายละเอียดของงาน</th><th>เปอร์เซ็นต์<br>งาน<br>(%)</th><th>เปอร์เซ็นต์<br>งานที่ทำได้<br>ในสัปดาห์</th><th>เปอร์เซ็นต์<br>ที่แล้วเสร็จ<br>(%)</th></tr></thead>
    <tbody>${tbody}<tr class="tot"><td></td><td>รวมทุกรายการ</td><td class="c">100%</td>${vcell(P(sum.now - sum.pre))}${vcell(P(sum.now))}</tr></tbody></table>`
    : '<p class="small muted">ยังไม่มี BOQ ของโครงการ — ใส่ BOQ เพื่อแสดงตารางเปอร์เซ็นต์งาน</p>'}
  <div class="mm-sum"><span class="u">สรุป</span><span>-</span><div>
    <div class="f" data-f>${e(`ผลการดำเนินงานถึงปัจจุบันประมาณ ${actual.toFixed(2)} %  แผนงานถึงปัจจุบัน ${plan.toFixed(2)} %`)}</div>
    <div class="f${diff > 0.005 ? ' red' : ''}" data-f>${e(`ความก้าวหน้าของผลการดำเนินงาน ${diff > 0.005 ? `ช้า กว่าแผน ${diff.toFixed(2)} %` : diff < -0.005 ? `เร็ว กว่าแผน ${Math.abs(diff).toFixed(2)} %` : 'เป็นไปตามแผน'}`)}</div></div></div>
  <div class="mm-sec"><span class="mm-h">ปัญหาอุปสรรค</span><div>${mmLines(issues.length ? issues : ['-'])}</div></div>
  <div class="mm-sec"><span class="mm-h">วิธีแก้ไข</span><div>${mmLines(fixWeek.length ? fixWeek : ['-'])}</div></div>
  <div class="mm-h">หมายเหตุ</div>${notes.length ? mmList(notes) : `<div style="padding-left:2.6em">${mmLines(['-'])}</div>`}
  <div class="mm-h">การดำเนินงานในสัปดาห์ ที่ ${e(wk || '…')}</div>
  ${mmList(days.map(dayLine))}
  ${memoSign('จึงเรียนมาเพื่อโปรดทราบ', sg.name, sg.title, 'ผู้ควบคุมงาน')}
  ${foot('weekly')}`;
  const pages = [{ cls: 'memo', html: memo }];
  // แผ่น S-Curve (แบบตารางแผนงาน ไม่มีช่องลงนาม) — กระดาษแนวนอน
  if (p?.startDate && p?.endDate) formPva({ p, date: asOf, today: asOf, level: 'group' }).forEach((pg) => pages.push({ cls: `${pg.cls} wk-land land`, html: pg.html }));
  photoPages2(weekPhotoList(p, from, to), 'รูปดำเนินงาน').forEach((pg) => pages.push(pg));
  return pages;
}

// ---------- F04 บันทึกการประชุม ----------
function formMeeting({ p, m, today }) {
  const att = m ? m.attendees || [] : [];
  const acts = m ? m.actions || [] : [];
  return `${head('meeting', p)}
  <table class="info">
    <tr><td class="k">เรื่อง</td><td>${val(m?.title || '', '80%')}</td></tr>
    <tr><td class="k">วันเวลา</td><td>${m ? val(R.meetingWhen(m), '60%') : `${FD(today, 'long')} เวลา ${line('120px')}`}</td></tr>
    <tr><td class="k">สถานที่</td><td>${val(m ? m.place || (m.link ? 'ประชุมออนไลน์' : '') : '', '60%')}</td></tr>
  </table>
  <h2>ผู้เข้าประชุม</h2>
  <table class="grid small"><tr><th style="width:6%">ที่</th><th>ชื่อ</th><th style="width:30%">ตำแหน่ง/บทบาท</th><th style="width:22%">ลงชื่อ</th></tr>
    ${(att.length ? att : Array(8).fill('')).map((x, i) => `<tr><td class="c">${i + 1}</td>${TD(x ? nameOf(p, x) : '')}${TD(x && p && R.roleOf(p, x) ? R.ROLES[R.roleOf(p, x)].label : '')}<td></td></tr>`).join('')}</table>
  <h2>วาระการประชุม</h2>${LINES(Math.max(4, linesOf(m?.agenda).length), linesOf(m?.agenda))}
  <h2>สรุปการประชุม</h2>${LINES(Math.max(8, linesOf(m?.minutes).length), linesOf(m?.minutes))}
  <h2>งานที่มอบหมาย</h2>
  <table class="grid small"><tr><th style="width:6%">ที่</th><th>งาน</th><th style="width:24%">ผู้รับผิดชอบ</th><th style="width:16%">กำหนดเสร็จ</th><th style="width:10%">สถานะ</th></tr>
    ${(acts.length ? acts : Array(4).fill(null)).map((a, i) => `<tr><td class="c">${i + 1}</td>${TD(a?.text || '')}${TD(a?.owner ? nameOf(p, a.owner) : '')}<td>${FD(a?.due || '', 'short', { ph: '' })}</td>${TD(a ? (a.done ? 'เสร็จแล้ว' : 'ยังไม่เสร็จ') : '')}</tr>`).join('')}</table>
  ${signs([sign('ผู้จดบันทึกการประชุม', m?.updatedByName || m?.createdByName || '', m?.date || today), sign('ประธานในที่ประชุม')])}${foot('meeting')}`;
}

// ---------- 1.0.17 แบบผนวกท้ายสัญญา กฟผ.: F-04-03-07 แผนงานก่อสร้าง · F-04-03-08 แผนงานความปลอดภัย · F-04-03-09 ใบส่งงวดงาน · หนังสือรับรองวิศวกร/สถาปนิก ----------
const annexFoot = (kind, rev = 'ประกาศใช้ 28/02/63') => `<div class="an-foot"><span></span><span>${e(FORMS[kind].code)} ${e(rev)}</span></div>`;
const moneyOr = (v) => (v === '' || v == null || !Number.isFinite(+v) ? '' : money(+v));
const approvalBox = (head, lines) => `<div class="an-ap"><div class="an-aph">${e(head)}</div><div class="an-apb">${lines.join('')}</div></div>`;
const apSign = (nameV = '', extra = []) => [`<div class="lf an-sgl"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span></div>`, `<div class="an-nm">(${F(nameV, { cls: 'nm', ph: '………………………………………' })})</div>`, ...extra];
const apLine = (label, v = '', bind = '') => lf(label, v, bind);

// ---------- 1.0.19 ข้อมูลแบบผนวก (ตัวช่วยกรอก annex.js ↔ หน้าพิมพ์) ----------
// แผนงาน/ความปลอดภัย: แถว = { desc, value (บาท), pct (กรอกเอง), bars: [{ from, to }] (วันที่จริง) } · ช่วงเดือน tl = { from: 'YYYY-MM', to, per (ช่องย่อย/เดือน 0=อัตโนมัติ) }
// เบิกจ่าย: inst = [{ desc, workPct, payPct, due }] · cur = งวดที่ส่ง · ret = % หัก · ผู้ลงนามเพิ่ม/ลดได้
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ymOf = (iso) => String(iso || '').slice(0, 7);
export const ymAdd = (ym, n) => { let y = +ym.slice(0, 4); let m = +ym.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return `${y}-${String(m + 1).padStart(2, '0')}`; };
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
/** เดือนในตาราง [{ y, m, start, end }] (สูงสุด 48 เดือน) */
export function annexMonths(tl) {
  if (!tl || !YM_RE.test(tl.from || '') || !YM_RE.test(tl.to || '') || tl.to < tl.from) return [];
  const out = [];
  for (let ym = tl.from; ym <= tl.to && out.length < 48; ym = ymAdd(ym, 1)) {
    const y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    out.push({ y, m, ym, start: `${ym}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) });
  }
  return out;
}
/** 1.0.24 สัปดาห์จริงของเดือน (จันทร์–อาทิตย์): นับสัปดาห์ที่วันพฤหัสบดีอยู่ในเดือนนั้น = 4–5 สัปดาห์
 *  วันต้น/ท้ายเดือนที่เป็นเศษสัปดาห์รวมเข้าสัปดาห์แรก/สุดท้ายของเดือน — ช่องต่อกันครบทั้งเดือน */
export function monthWeeks(mo) {
  const dow = new Date(`${mo.start}T00:00:00Z`).getUTCDay(); // 0 = อาทิตย์ … 4 = พฤหัสบดี
  const out = [];
  for (let thu = R.addDaysIso(mo.start, (4 - dow + 7) % 7); thu <= mo.end; thu = R.addDaysIso(thu, 7)) {
    const mon = R.addDaysIso(thu, -3), sun = R.addDaysIso(thu, 3);
    out.push({ start: mon < mo.start ? mo.start : mon, end: sun > mo.end ? mo.end : sun });
  }
  out[0].start = mo.start;
  out[out.length - 1].end = mo.end;
  return out;
}
/** ช่องย่อยของแต่ละเดือน — per 0 = อัตโนมัติ (≤6 เดือน 4 ช่อง · ≤15 เดือน 2 ช่อง · นอกนั้น 1 ช่อง) · 1/2/4 = แบ่งเดือนเท่า ๆ กัน
 *  7 = สัปดาห์จริง (1.0.24 เลือกเองได้ · เดือนละ 4–5 ช่อง) · spans = จำนวนช่องของแต่ละเดือน */
export function annexCols(months, per = 0) {
  const k = [1, 2, 4, 7].includes(+per) ? +per : months.length <= 6 ? 4 : months.length <= 15 ? 2 : 1;
  const cols = [];
  const spans = [];
  months.forEach((mo, i) => {
    let parts;
    if (k === 7) parts = monthWeeks(mo);
    else {
      const days = diffDays(mo.start, mo.end) + 1;
      parts = [];
      for (let j = 0; j < k; j++) {
        const a = R.addDaysIso(mo.start, Math.floor((days * j) / k));
        const b = R.addDaysIso(mo.start, Math.max(0, Math.floor((days * (j + 1)) / k) - 1));
        parts.push({ start: a, end: b < a ? a : b });
      }
    }
    parts.forEach((c, j) => cols.push({ mi: i, start: c.start, end: c.end, wk: k === 7 ? j + 1 : 0, last: j === parts.length - 1 }));
    spans.push(parts.length);
  });
  return { per: k, cols, spans };
}
/** ช่วงบาร์: เรียง รวมช่วงที่ทับกัน ตัดช่วงที่ผิด */
export function cleanBars(bars) {
  const list = (Array.isArray(bars) ? bars : []).filter((b) => b && isoOk(b.from) && isoOk(b.to)).map((b) => (b.from <= b.to ? { from: b.from, to: b.to } : { from: b.to, to: b.from }))
    .sort((a, b) => a.from.localeCompare(b.from));
  const out = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (last && R.addDaysIso(last.to, 1) >= b.from) { if (b.to > last.to) last.to = b.to; } else out.push({ ...b });
  }
  return out.slice(0, 24);
}
const span = (a, b) => diffDays(a, b) + 1;
function overlap(bars, a, b) {
  let n = 0;
  for (const x of bars) { const s = x.from > a ? x.from : a, t = x.to < b ? x.to : b; if (s <= t) n += span(s, t); }
  return n;
}
/** ส่วนของบาร์ในช่อง (ร้อยละของความกว้างช่อง) [{ l, w }] — ความยาวบาร์ตรงตามจำนวนวันจริง */
export function cellFill(bars, col) {
  const days = span(col.start, col.end);
  const out = [];
  for (const x of bars) {
    const s = x.from > col.start ? x.from : col.start, t = x.to < col.end ? x.to : col.end;
    if (s > t) continue;
    out.push({ l: (diffDays(col.start, s) / days) * 100, w: (span(s, t) / days) * 100 });
  }
  return out;
}
/** ร้อยละของงานแต่ละแถว: แถวที่มีมูลค่า = มูลค่า ÷ มูลค่ารวม (ของส่วนที่เหลือจากแถวที่กรอกร้อยละเอง) */
export function rowPcts(rows) {
  const val = rows.map((r) => (!r.head && num(r.value) > 0 ? num(r.value) : 0));
  const man = rows.map((r, i) => (!r.head && !val[i] && r.pct !== '' && r.pct != null && num(r.pct) > 0 ? num(r.pct) : 0));
  const sv = val.reduce((a, v) => a + v, 0), sm = man.reduce((a, v) => a + v, 0);
  const rest = Math.max(0, 100 - sm);
  return rows.map((r, i) => (val[i] ? (sv ? (val[i] / sv) * rest : 0) : man[i]));
}
/** คำนวณตารางแผนงาน: ร้อยละรายแถว · ร้อยละ/ราคารายเดือน · สะสม (กระจายตามจำนวนวันของบาร์) */
export function annexCalc(a) {
  const months = annexMonths(a.tl);
  const { per, cols, spans } = annexCols(months, a.tl?.per);
  const rows = a.rows || [];
  const pcts = rowPcts(rows);
  const mon = months.map(() => 0);
  const col = cols.map(() => 0); // 1.0.24 ร้อยละของแต่ละช่อง (สัปดาห์/ช่วง) — ซอยตามช่องของบาร์
  let outside = 0, noBar = 0;
  rows.forEach((r, i) => {
    const bars = cleanBars(r.bars);
    const d = bars.reduce((s, x) => s + span(x.from, x.to), 0);
    if (!d) { if (pcts[i] > 0) noBar++; return; }
    let inside = 0;
    months.forEach((mo, j) => { const o = overlap(bars, mo.start, mo.end); inside += o; mon[j] += (pcts[i] * o) / d; });
    cols.forEach((c, k) => { const o = overlap(bars, c.start, c.end); if (o) col[k] += (pcts[i] * o) / d; });
    if (inside < d) outside += (pcts[i] * (d - inside)) / d;
  });
  const cum = [];
  mon.forEach((v, j) => cum.push(Math.min(100, (cum[j - 1] || 0) + v)));
  const colCum = [];
  col.forEach((v, k) => colCum.push(Math.min(100, (colCum[k - 1] || 0) + v)));
  const cv = num(a.h?.contractValue);
  return {
    months, per, cols, spans, pcts, mon: mon.map((v) => Math.round(v * 100) / 100), cum: cum.map((v) => Math.round(v * 100) / 100),
    // รายช่อง = ผลต่างของสะสมที่ปัดแล้ว → บวกกันได้เท่ากับสะสมพอดี (ไม่คลาดจากการปัดเศษทีละช่อง)
    colCum: colCum.map((v) => Math.round(v * 100) / 100),
    col: colCum.map((v, k) => Math.round((Math.round(v * 100) - (k ? Math.round(colCum[k - 1] * 100) : 0))) / 100),
    amount: mon.map((v) => (cv ? r2((cv * v) / 100) : 0)),
    // 1.0.31 ราคางานรายช่องย่อย (ตามช่องของบาร์) — ผลต่างของยอดสะสมที่ปัดแล้ว บวกกันได้เท่ายอดรวมพอดี
    colAmt: colCum.map((v, k) => (cv ? r2(r2((cv * Math.round(v * 100)) / 10000) - (k ? r2((cv * Math.round(colCum[k - 1] * 100)) / 10000) : 0)) : 0)), total: Math.round(pcts.reduce((s, v) => s + v, 0) * 100) / 100, noBar, outside: Math.round(outside * 100) / 100,
  };
}
/** แถวแผนงานจาก BOQ ของโครงการ — level: group (ตามหมวด) | item (รายรายการ) · บาร์จากแผนรายรายการ (ps/pe) */
export function planRowsFrom(p, level = 'group') {
  if (!p) return [];
  const items = store.boqOf(p.id);
  const amt = (it) => contractAmount(p, it, 'total'); // 1.0.20 เทียบเท่าราคาสัญญา (รวม Factor F/VAT ตามการตั้งค่าราคาใน BOQ)
  const bar = (list) => {
    const pl = list.filter(hasPlan);
    if (!pl.length || !p.startDate) return [];
    return [{ from: dayToIso(p, Math.min(...pl.map((x) => num(x.ps)))), to: dayToIso(p, Math.max(...pl.map((x) => num(x.pe)))) }];
  };
  const itemRow = (it) => ({ desc: `${it.no ? `${it.no} ` : ''}${it.desc || ''}`.trim(), value: r2(amt(it)), pct: '', bars: bar([it]), src: `i:${it.id}` });
  if (level === 'item') return items.map(itemRow);
  const groups = [];
  items.forEach((it) => { const g = it.group || 'ไม่ระบุหมวด'; let x = groups.find((y) => y.name === g); if (!x) { x = { name: g, key: it.group || '', list: [] }; groups.push(x); } x.list.push(it); });
  // 1.0.31 both: หัวข้อหมวด (ไม่มีมูลค่า/ร้อยละ — บาร์รวมของหมวด) ตามด้วยทุกรายการในหมวด
  if (level === 'both') return groups.flatMap((g) => [{ desc: g.name, value: '', pct: '', bars: bar(g.list), src: `h:${g.key}`, head: 1 }, ...g.list.map(itemRow)]);
  return groups.map((g) => ({ desc: g.name, value: r2(g.list.reduce((s, it) => s + amt(it), 0)), pct: '', bars: bar(g.list), src: `g:${g.key}` }));
}
/** 1.0.31 จำนวนแถวที่จะได้จาก BOQ แต่ละแบบ (แสดงในตัวเลือก) */
export function planRowCounts(p) {
  const items = p ? store.boqOf(p.id) : [];
  const g = new Set(items.map((it) => it.group || 'ไม่ระบุหมวด')).size;
  return { group: g, item: items.length, both: g + items.length };
}
// ---------- 1.0.24 ตารางแผนงานเทียบผลงาน (รูปแบบเดียวกับ F-04-03-07) ----------
/** ข้อมูลตาราง: แถว = หมวดงาน (บาร์แผนจากตารางแผนงาน + บาร์ผลงานจริง) · ช่อง = เดือน/ช่วงย่อย
 *  แผน/จริง รายช่วงและสะสม คิดแบบเดียวกับ S-Curve ของโครงการ (ณ วันสุดท้ายของแต่ละช่อง) */
export function planVsActual(p, { today = todayTh(), per = 0, level = 'group' } = {}) {
  if (!p?.startDate || !p?.endDate) return null;
  const items = store.boqOf(p.id);
  const ups = sortUpdates(store.updatesOf(p.id));
  const att = store.attendanceOf(p.id);
  let to = ymOf(p.endDate);
  for (const it of items) if (hasPlan(it)) { const e = ymOf(dayToIso(p, Math.max(num(it.pe), num(it.ps)))); if (e > to) to = e; }
  const months = annexMonths({ from: ymOf(p.startDate), to });
  const { per: k, cols, spans } = annexCols(months, per);
  const byItem = level === 'item'; // 1.0.26 แสดงตามรายการ BOQ (ระบุรายการ) หรือตามหมวดงาน
  const rows = planRowsFrom(p, byItem ? 'item' : 'group');
  const pcts = rowPcts(rows);
  const cum = cumulative(ups.filter((u) => u.date && u.date <= today));
  const gb = byItem ? [] : groupBreakdown(p, items, cum, today, att);
  const rf = byItem ? itemRatioFn(p, items, cum, att, today) : null;
  const itemOf = (src) => (src && src.startsWith('i:') ? items.find((it) => it.id === src.slice(2)) : null);
  const r100 = (v) => Math.round(v * 10000) / 100;
  const planCum = cols.map((c) => r100(planAt(p, c.end < p.startDate ? p.startDate : c.end, items)));
  const actCum = cols.map((c) => (c.start > today ? null : r100(progressAt(p, items, ups, c.end < today ? c.end : today, att))));
  const diffs = (arr) => arr.map((v, i) => (v == null ? null : Math.round((v - (i && arr[i - 1] != null ? arr[i - 1] : 0)) * 100) / 100));
  const out = rows.map((r, i) => {
    let g = gb.find((x) => (x.name || '') === (r.desc || '')) || {};
    if (byItem) {
      // รายการเดียว: ผลงาน = ปริมาณที่ทำได้/ปริมาณตามสัญญา · แผน = สัดส่วนของช่วงเวลาแผนที่ผ่านไปแล้ว
      const it = itemOf(r.src);
      let planPct = null;
      if (it && hasPlan(it) && p.startDate) {
        const a = dayToIso(p, num(it.ps)), b = dayToIso(p, num(it.pe));
        planPct = today < a ? 0 : today >= b ? 1 : (diffDays(a, today) + 1) / (diffDays(a, b) + 1);
      }
      g = { pct: it ? rf(it) : 0, planPct };
    }
    const bars = cleanBars(r.bars);
    // บาร์ผลงานจริง: ยาวตาม % ที่ทำได้ของระยะเวลาแผนของหมวด (นับจากวันเริ่มตามแผน)
    let act = [];
    if (bars.length && g.pct > 0) {
      const a = bars[0].from, b = bars[bars.length - 1].to;
      const days = diffDays(a, b) + 1;
      act = [{ from: a, to: R.addDaysIso(a, Math.max(0, Math.round(days * Math.min(1, g.pct)) - 1)) }];
    }
    return { desc: r.desc, w: Math.round(pcts[i] * 100) / 100, bars, act, plan: g.planPct == null ? null : r100(g.planPct), actual: r100(g.pct || 0) };
  }).filter((r) => !byItem || r.w > 0 || r.bars.length); // รายการที่ไม่มีมูลค่าและไม่มีแผน (เช่น หัวข้อ) ไม่ต้องแสดง
  const todayCol = cols.findIndex((c) => c.start <= today && today <= c.end);
  const a = analyze(p, items, ups, store.settings, today, att);
  return { months, cols, spans, per: k, rows: out, planCum, planCol: diffs(planCum), actCum, actCol: diffs(actCum), todayCol, today,
    plan: r100(a?.plan || 0), actual: r100(a?.actual || 0), scheduled: hasSchedule(items), mode: planModeOf(p, items), level: byItem ? 'item' : 'group' };
}
/** 1.0.28 เส้น S-Curve แผน (แดง) และผลงาน (น้ำเงิน) ทับช่องบาร์ — พิกัด 0–100 ตามช่อง · เส้นส้ม = วันที่รายงาน */
export function pvaCurveSvg(x, cls, style = '') {
  const nc = Math.max(1, x.cols.length);
  const X = (i) => ((i / nc) * 100).toFixed(3);
  const Y = (v) => (100 - Math.min(100, Math.max(0, +v || 0))).toFixed(3);
  const tc = x.cols[x.todayCol];
  const tfrac = tc ? (diffDays(tc.start, x.today) + 1) / (diffDays(tc.start, tc.end) + 1) : 0;
  const tX = x.todayCol >= 0 ? ((x.todayCol + tfrac) / nc) * 100 : null;
  const planPts = ['0,100', ...x.planCum.map((v, i) => `${X(i + 1)},${Y(v)}`)].join(' ');
  const actPts = ['0,100'];
  x.actCum.forEach((v, i) => { if (v != null) actPts.push(`${i === x.todayCol && tX != null ? tX.toFixed(3) : X(i + 1)},${Y(v)}`); });
  const last = actPts[actPts.length - 1].split(',');
  return `<svg class="${cls}"${style ? ` style="${style}"` : ''} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    ${tX != null ? `<line x1="${tX.toFixed(3)}" y1="0" x2="${tX.toFixed(3)}" y2="100" stroke="#E8590C" stroke-width="1" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>` : ''}
    <polyline points="${planPts}" fill="none" stroke="#C0392B" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    ${actPts.length > 1 ? `<polyline points="${actPts.join(' ')}" fill="none" stroke="#1D4F91" stroke-width="2.4" vector-effect="non-scaling-stroke"/><line x1="${last[0]}" y1="${last[1]}" x2="${last[0]}" y2="${last[1]}" stroke="#1D4F91" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"/>` : ''}</svg>`;
}
/** HTML ของตารางแผนงานเทียบผลงาน — ใช้ทั้งในหน้าเว็บและในแบบพิมพ์ (คลาส pva-*) */
export function pvaTable(x, { vertAt = 20, rows = null, off = 0, foot: showFoot = true, curve = false } = {}) {
  if (!x) return '';
  const list = rows || x.rows; // 1.0.26 แบ่งหน้า: แสดงบางแถว (ลำดับที่ต่อเนื่อง)
  const { months, cols, spans } = x;
  const vert = cols.length > vertAt;
  const f = (v) => (v == null || !v ? '' : (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }));
  const fd = (v) => (v == null ? '' : `${v > 0 ? '+' : ''}${(+v).toLocaleString('th-TH', { maximumFractionDigits: 2 })}`);
  const years = [];
  months.forEach((mo, j) => { const l = years[years.length - 1]; if (l && l.y === mo.y) l.n += spans[j]; else years.push({ y: mo.y, n: spans[j] }); });
  const cls = (c, k) => `${c.last ? ' pva-mend' : ''}${k === x.todayCol ? ' pva-now' : ''}`;
  const cell = (v, k, c, extra = '') => `<td class="pva-v${vert ? ' is-v' : ''}${cls(c, k)}${extra}"><span>${v}</span></td>`;
  // 1.0.28 เส้น S-Curve ทับช่องบาร์ (แบบแบบฟอร์มแผนงาน): SVG ในช่องแรกของแถวแรก ขยายเท่าพื้นที่บาร์ทั้งหมด (ช่องกว้างเท่ากัน · แถวสูงเท่ากัน · เส้นขอบ 1px)
  const nr = list.length, ncol = cols.length;
  const ov = curve && nr && ncol ? `<div class="pva-ov" style="width:calc(${ncol} * (100% + 1px) - 1px);height:calc(${nr} * (100% + 1px) - 1px)">${pvaCurveSvg(x, 'pva-curve')}${[100, 80, 60, 40, 20].map((v) => `<b style="top:${100 - v}%">${v}</b>`).join('')}</div>` : '';
  const bar = (r, c, k, i) => `<td class="pva-c${cls(c, k)}">${ov && !i && !k ? ov : ''}${cellFill(r.bars, c).map((b) => `<i class="pva-pb" style="left:${b.l.toFixed(2)}%;width:${b.w.toFixed(2)}%"></i>`).join('')}${cellFill(r.act, c).map((b) => `<i class="pva-ab" style="left:${b.l.toFixed(2)}%;width:${b.w.toFixed(2)}%"></i>`).join('')}</td>`;
  const foot = (label, vals, fmtV, extra = '') => `<tr class="pva-f${extra}"><td colspan="3" class="pva-fl">${label}</td>${cols.map((c, k) => cell(fmtV(vals[k]), k, c, vals[k] != null && extra === ' pva-diff' ? (vals[k] < -0.005 ? ' is-bad' : vals[k] > 0.005 ? ' is-ok' : '') : '')).join('')}<td colspan="2"></td></tr>`;
  const diff = x.actCum.map((v, k) => (v == null ? null : Math.round((v - x.planCum[k]) * 100) / 100));
  return `<table class="pva${vert ? ' is-narrow' : ''}${ov ? ' has-curve' : ''}"${ov ? ` style="--nc:${ncol};--nr:${nr}"` : ''}>
    <colgroup><col class="pva-k-no"><col class="pva-k-desc"><col class="pva-k-w">${cols.map(() => '<col>').join('')}<col class="pva-k-s"><col class="pva-k-s"></colgroup>
    <thead><tr><th rowspan="2" class="pva-no">ที่</th><th rowspan="2" class="pva-desc">${x.level === 'item' ? 'รายการ' : 'หมวดงาน'}</th><th rowspan="2" class="pva-w">ร้อยละ<br>ของงาน</th>${years.map((y) => `<th colspan="${y.n}">${y.y + 543}</th>`).join('')}<th colspan="2">ณ ${e(d(x.today))}</th></tr>
      <tr>${months.map((mo, j) => `<th colspan="${spans[j]}">${SHORT_MONTHS[mo.m - 1]}</th>`).join('')}<th class="pva-s">แผน</th><th class="pva-s">จริง</th></tr></thead>
    <tbody>${list.map((r, i) => `<tr><td class="c">${off + i + 1}</td><td class="pva-desc">${e(r.desc)}</td><td class="r">${f(r.w)}</td>${cols.map((c, k) => bar(r, c, k, i)).join('')}<td class="r">${r.plan == null ? '–' : f(r.plan) || '0'}</td><td class="r${r.plan != null && r.actual < r.plan - 0.05 ? ' is-bad' : ''}"><b>${f(r.actual) || '0'}</b></td></tr>`).join('')}</tbody>
    ${showFoot ? `<tfoot>
      ${foot('แผนงาน % รายช่วง', x.planCol, f)}
      ${foot('แผนงาน % สะสม', x.planCum, f, ' pva-plan')}
      ${foot('ผลงานจริง % รายช่วง', x.actCol, f)}
      ${foot('ผลงานจริง % สะสม', x.actCum, f, ' pva-act')}
      ${foot('ผลต่างสะสม (จริง − แผน)', diff, fd, ' pva-diff')}
    </tfoot>` : ''}</table>`;
}

/** ข้อมูลตั้งต้นของแบบผนวก (จากโครงการ) */
export function annexDefaults(kind, p, ctx = {}) {
  const today = ctx.today || todayTh();
  const h = {
    pid: p?.id || '', to: kind === 'safety' ? 'หัวหน้ากองบริหารงานก่อสร้าง' : kind === 'pay' ? 'กรรมการตรวจรับงานจ้าง ผ่านผู้ควบคุมงาน' : '', date: today,
    name: p?.name || '', location: p?.location || '', contractNo: p?.contractNo || '', contractValue: p?.contractValue || '', startDate: p?.startDate || '', endDate: p?.endDate || '', endDate2: '',
    contractor: p?.contractor || '', rep: contractorRep(p), jp: p?.sign?.safety || '', budget: '', sheet: '1', sheets: '1',
  };
  const from = ymOf(p?.startDate) || ymOf(today);
  const tl = { from, to: ymOf(p?.endDate) && ymOf(p.endDate) >= from ? ymOf(p.endDate) : ymAdd(from, 5), per: 0 };
  if (kind === 'plan') {
    return { kind, v: 1, h, tl, level: 'group', rows: planRowsFrom(p, 'group'),
      boxes: [{ head: 'เห็นควรเสนอเพื่ออนุมัติ', name: supervisorName(p), title: 'ผู้ควบคุมงาน' }, { head: 'เห็นควรอนุมัติ', name: '', title: '' }, { head: 'อนุมัติ', name: '', title: '' }] };
  }
  if (kind === 'safety') {
    const whole = p?.startDate && p?.endDate ? [{ from: p.startDate, to: p.endDate }] : [];
    return { kind, v: 1, h, tl, rows: SAFETY_SEED.map((desc) => ({ desc, value: '', pct: '', bars: whole.map((x) => ({ ...x })), src: '' })),
      boxes: [{ head: 'เห็นควรเสนออนุมัติ', name: '', title: 'จป. ออก.' }, { head: 'อนุมัติ', name: '', title: 'กบก-ห.' }] };
  }
  const sups = supervisors(p).map((m) => nameOf(p, m.email));
  if (!sups.length) sups.push(supervisorName(p) || '');
  const com = committee(p).map((c) => ({ name: nameOf(p, c.email) || c.name || '', label: +c.seat === 0 ? 'ประธานกรรมการ' : 'กรรมการ' }));
  return { kind, v: 1, h, inst: (p?.installments || []).map((x) => ({ desc: x.desc || '', workPct: x.workPct ?? '', payPct: x.payPct ?? '', due: x.due || '' })),
    cur: +ctx.inst || currentInstallment(p, today) || 1, ret: 10,
    sups: sups.slice(0, 4).map((name) => ({ name })), checks: [{ name: '', unit: 'แผนก' }, { name: '', unit: 'กอง' }], com: (com.length ? com : [{ name: '', label: 'กรรมการ' }]).slice(0, 7) };
}
const SAFETY_SEED = ['ปฐมนิเทศความปลอดภัยผู้ปฏิบัติงานใหม่', 'ประชุมความปลอดภัยก่อนเริ่มงาน (Toolbox Talk)', 'ตรวจอุปกรณ์ป้องกันอันตรายส่วนบุคคล (PPE)', 'ติดตั้งป้ายเตือนและแผงกั้นพื้นที่ทำงาน',
  'ตรวจสภาพเครื่องจักรและเครื่องมือ', 'ตรวจถังดับเพลิงและอุปกรณ์ปฐมพยาบาล', 'ตรวจความปลอดภัยประจำสัปดาห์ร่วมกับ จป. กฟผ.', 'รายงานผลการดำเนินงานด้านความปลอดภัยประจำเดือน'];
/** คำนวณใบส่งงวดงาน: ราคาต่องวด = มูลค่าสัญญา × ร้อยละการเบิก · สะสม · ผลงานครั้งนี้ · หัก ret% · คงเหลือเบิก */
export function payCalc(a) {
  const cv = num(a.h?.contractValue);
  let acc = 0;
  const rows = (a.inst || []).map((x, i) => {
    const pay = x.payPct !== '' && x.payPct != null ? num(x.payPct) : num(x.workPct);
    const amount = r2((cv * pay) / 100);
    acc += amount;
    return { no: i + 1, desc: x.desc || '', workPct: x.workPct, payPct: x.payPct !== '' && x.payPct != null ? x.payPct : x.workPct, amount, cum: r2(acc), due: x.due || '' };
  });
  const k = rows.length ? Math.min(Math.max(1, +a.cur || 1), rows.length) : 0;
  const cur = k ? rows[k - 1] : null;
  const ret = Math.min(100, Math.max(0, num(a.ret)));
  const amt = cur ? cur.amount : null;
  const sum = (f) => Math.round(rows.reduce((s, r) => s + num(r[f]), 0) * 100) / 100;
  return { rows, k, cur, last: !!cur && k === rows.length, amt, retAmt: amt == null ? null : r2((amt * ret) / 100), net: amt == null ? null : r2(amt - (amt * ret) / 100), ret, sumWork: sum('workPct'), sumPay: sum('payPct'), sumAmount: r2(acc) };
}

// ----- F-04-03-07 ตารางแผนงานก่อสร้าง · F-04-03-08 ตารางแผนงานความปลอดภัย (ข้อมูลจากตัวช่วยกรอก) -----
/** หัวตาราง ปี/เดือน จากเดือนในตาราง */
function monthHead2(months, spans, lead) {
  const years = [];
  months.forEach((mo, i) => { const last = years[years.length - 1]; if (last && last.y === mo.y) last.n += spans[i]; else years.push({ y: mo.y, n: spans[i] }); });
  return `<tr class="an-h">${lead[0]}<th class="an-yl">ปี</th>${years.length ? years.map((x) => `<th colspan="${x.n}">${x.y + 543}</th>`).join('') : '<th class="an-emptyh"></th>'}${lead[1] || ''}</tr>
    <tr class="an-h"><th class="an-yl">เดือน</th>${months.length ? months.map((mo, i) => `<th colspan="${spans[i]}">${SHORT_MONTHS[mo.m - 1]}</th>`).join('') : '<th class="an-emptyh"></th>'}</tr>`;
}
/** ช่องบาร์: ความยาวตามวันจริงของแต่ละช่อง */
const barCell = (bars, col) => `<td class="gc">${cellFill(bars, col).map((x) => `<i class="gb" style="left:${x.l.toFixed(2)}%;width:${x.w.toFixed(2)}%"></i>`).join('')}</td>`;
const annexBox = (b) => approvalBox(b.head || '', [...apSign(b.name || ''), apLine('ตำแหน่ง', b.title || ''), lfd('วันที่', '')]);
/** แบ่งแถวเป็นแผ่น: ไม่เกิน fit แถว = แผ่นเดียว (แถวเตี้ยลงจนถึง minH) · มากกว่านั้น = แผ่นละ per แถว (ลำดับที่ต่อเนื่อง)
 *  base = จำนวนแถวของแบบฟอร์มเดิม · baseH = ความสูงแถวเดิม (มม.) */
function annexSheets(list, base, baseH, minH, per, { exact = false, fillH = 7, area: areaIn = 0, noPad = false, maxH = 40 } = {}) {
  const area = areaIn || base * baseH;
  const fit = Math.floor(area / minH);
  // 1.0.31 noPad: ไม่เติมแถวว่าง — แถวสูงตามจำนวนรายการให้เต็มพื้นที่ตาราง (สูงไม่เกิน maxH มม.) · หลายแผ่น: แผ่นสุดท้ายไม่เติมแถวว่าง (แถวสูงเท่าแผ่นแรก)
  if (noPad) {
    if (!list.length) return [{ rows: [null], off: 0, rh: Math.min(maxH, area) }];
    if (list.length <= fit) return [{ rows: [...list], off: 0, rh: Math.min(maxH, area / list.length) }];
    const out = [];
    for (let i = 0; i < list.length; i += per) out.push({ rows: list.slice(i, i + per), off: i, rh: area / per });
    return out;
  }
  // 1.0.24 exact: แถวเท่ากับรายการที่กรอก — รายการน้อยมากเติมแถวว่างให้พอดีแบบฟอร์ม (แถวสูงราว fillH มม. ไม่ยืดจนเกินไป)
  if (exact && list.length <= fit) {
    const n = Math.max(list.length, Math.floor(area / fillH), 1);
    return [{ rows: pad(list, n, null), off: 0, rh: area / n }];
  }
  if (list.length <= fit) { const n = Math.max(base, list.length); return [{ rows: pad(list, n, null), off: 0, rh: Math.min(baseH, area / n) }]; }
  const out = [];
  for (let i = 0; i < list.length; i += per) out.push({ rows: pad(list.slice(i, i + per), per, null), off: i, rh: area / per });
  return out;
}
/** เลขแผ่น: แผ่นที่/รวม ที่กรอกไว้ + แผ่นต่อเนื่อง */
const sheetNo = (h, i, n) => { const b = Math.max(1, Math.round(num(h.sheet)) || 1); return { no: b + i, of: Math.max(Math.round(num(h.sheets)) || 1, b + n - 1) }; };
// 1.0.31 แถวสูง (รายการน้อย) → ตัวอักษรใหญ่ขึ้นและรายละเอียดยาวตัดขึ้นบรรทัดใหม่ได้ (2–3 บรรทัดตามความสูงแถว)
const tight = (rh) => (rh < 4.2 ? ' an-tight' : rh >= 9 ? ' an-roomy an-roomy2' : rh >= 6.5 ? ' an-roomy' : '');
const descTd = (r, rh, extra = '') => (r && rh >= 6.5
  ? `<td class="an-desc an-dwrap"><div class="f an-dw"${extra ? ` ${extra}` : ''} data-f>${e(r.desc ?? '')}</div></td>`
  : TD(r ? r.desc : '', `class="an-desc"${extra ? ` ${extra}` : ''}`));
function formPlan(ctx) {
  const { p, today } = ctx;
  const a = ctx.annex || annexDefaults('plan', p, ctx);
  const h = a.h;
  const c = annexCalc(a);
  const { months, cols, spans } = c;
  const pctTxt = (v) => (v ? (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }) : '');
  const nc = Math.max(1, cols.length);
  // 1.0.24 ช่องย่อยแคบ (รายสัปดาห์) → ตัวเลข % รายช่องและสะสมเขียนแนวตั้ง แถวสรุปสูงขึ้น (พื้นที่ตารางลดลงเท่ากัน)
  const narrow = cols.length > 20; // ช่องกว้างน้อยกว่า ~7 มม.
  const sumH = narrow ? 8 : 5;
  const cv = num(h.contractValue);
  // 1.0.31 ราคางานทุกช่องย่อยตามที่ซอยไว้ (เดิมรวมเป็นรายเดือน) — ผลต่างของยอดสะสมที่ปัดแล้ว จึงบวกกันได้เท่ายอดรวมพอดี
  const amtCol = c.colAmt;
  const moneyTxt = (v) => (cv && v ? money(v) : '');
  // ช่องแคบเกินกว่าจะเขียนจำนวนเงินแนวนอน → เขียนแนวตั้ง และแถวราคางานสูงตามตัวเลขที่ยาวที่สุด
  const longest = Math.max(1, ...amtCol.map((v) => moneyTxt(v).length));
  const colW = 144 / Math.max(1, cols.length);
  const vPrice = cols.length > 0 && longest * 8.5 * 0.55 * 0.2646 > colW - 0.6;
  const vfsP = Math.max(6, Math.min(8, (colW * 0.8) / 0.2646));
  const priceH = vPrice ? Math.max(5, Math.min(22, longest * vfsP * 0.6 * 0.2646 + 1.6)) : 5;
  const sheets = annexSheets(a.rows.map((r, i) => ({ ...r, pct: c.pcts[i], bars: cleanBars(r.bars) })), 25, 4.55, 3.5, 30, { exact: true, noPad: true, area: 25 * 4.55 - (sumH - 5) * 2 - (priceH - 5) });
  // 1.0.31 แบบหมวด + รายการ: เลขลำดับเฉพาะหัวข้อหมวด (รายการมีเลขข้อ BOQ ในรายละเอียดแล้ว) · หัวข้อหมวดตัวหนา ไม่มีร้อยละ
  const anyHead = a.rows.some((r) => r.head);
  let gi = 0;
  const labels = a.rows.map((r, i) => (anyHead ? (r.head ? String(++gi) : '') : String(i + 1)));
  const bodyOf = (sh) => sh.rows.map((r, i) => `<tr${r?.head ? ' class="an-head"' : ''}>${TD(r ? labels[sh.off + i] : '', 'class="c"')}${descTd(r, sh.rh)}<td class="an-sc"></td>${cols.length
    ? cols.map((col) => (r ? barCell(r.bars, col) : '<td class="gc"></td>')).join('')
    : '<td class="gc"></td>'}${TD(r && !r.head ? pctTxt(Math.round(r.pct * 100) / 100) : '', 'class="r"')}</tr>`).join('');
  const pts = cols.length ? [[0, 0], ...c.colCum.map((v, i) => [((i + 1) / cols.length) * 100, Math.min(100, Math.max(0, v))])] : [];
  const curve = pts.length ? `<svg class="an-curve" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.map(([x, y]) => `${x.toFixed(2)},${(100 - y).toFixed(2)}`).join(' ')}" fill="none" stroke="#C0392B" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>` : '';
  const scale = [100, 80, 60, 40, 20, 0].map((v) => `<span style="top:${100 - v}%">${v}</span>`).join('');
  // ช่องละค่า (ตามช่องของบาร์) — แคบ: ตัวเลขแนวตั้ง
  const colCells = (vals, fmtV) => (cols.length ? vals.map((v) => (narrow ? `<td class="an-vv" data-f><span>${e(fmtV(v))}</span></td>` : `<td class="f r an-mv" data-f>${e(fmtV(v))}</td>`)).join('') : '<td class="f" data-f></td>');
  const unit = c.per === 7 || c.per === 4 ? 'รายสัปดาห์' : c.per === 2 ? 'ครึ่งเดือน' : 'รายเดือน';
  // ขนาดตัวเลขแนวตั้งตามความกว้างช่อง (พื้นที่ช่องบาร์ราว 144 มม.) — 6–8 px
  const vfs = Math.max(6, Math.min(8, ((144 / nc) * 0.8) / 0.2646)).toFixed(1);
  const priceCells = cols.length
    ? amtCol.map((v) => (vPrice ? `<td class="an-vv" data-f style="height:${priceH.toFixed(2)}mm"><span>${e(moneyTxt(v))}</span></td>` : `<td class="f r an-mv" data-f>${e(moneyTxt(v))}</td>`)).join('')
    : '<td class="f" data-f></td>';
  const priceLabel = c.per === 1 || !c.per ? 'ราคางานแต่ละเดือน' : `ราคางานแต่ละช่วง (${unit})`;
  return sheets.map((sh, si) => ({ cls: '', html: `${annexTop2(h, 'ตารางแผนงานก่อสร้าง', sheetNo(h, si, sheets.length))}
  ${annexHead2(h)}
  <div class="an-body">
    <div class="an-left">
      <div class="an-gwrap${tight(sh.rh)}" style="--n:${sh.rows.length};--rh:${sh.rh.toFixed(3)}mm">
        <table class="an an-grid" style="--vfs:${vfs}px"><colgroup><col style="width:7mm"><col style="width:50mm"><col style="width:13mm">${Array.from({ length: nc }, () => '<col>').join('')}<col style="width:13mm"></colgroup>
          ${monthHead2(months, spans, ['<th rowspan="2" class="an-no">ลำดับที่</th><th rowspan="2">รายละเอียด</th>', '<th rowspan="2" class="an-pc">ร้อยละ<br>ของงาน</th>'])}
          <tbody class="an-rows">${bodyOf(sh)}</tbody>
          <tr class="an-sum${vPrice ? ' an-sump' : ''}"><td colspan="3">${priceLabel}</td>${priceCells}<td class="r an-tot">${pctTxt(c.total)}</td></tr>
          <tr class="an-sum${narrow ? ' an-sumv' : ''}"><td colspan="2" rowspan="2">% ผลงานที่คาดหมาย</td><td class="c an-mini">${unit}</td>${colCells(c.col, pctTxt)}<td rowspan="2"></td></tr>
          <tr class="an-sum${narrow ? ' an-sumv' : ''}"><td class="c an-mini">สะสม</td>${colCells(c.colCum, pctTxt)}</tr>
        </table>
        <div class="an-scale">${scale}</div>
        ${curve}
      </div>
      <table class="an an-con"><colgroup><col style="width:66%"><col style="width:34%"></colgroup>
        <tr><td>${lf('ข้าพเจ้า (บริษัท,ห้าง,ร้าน)', h.contractor, 'contractor')}${lf('ขอมอบอำนาจให้', h.rep, 'rep')}<div>เป็นตัวแทนข้าพเจ้าควบคุมงานประจำ โดยข้าพเจ้าขอรับผิดชอบทุกประการ</div></td>
          <td><div class="lf an-sgl"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span><span>ผู้รับจ้าง</span></div>${lf('บริษัท/ห้าง/ร้าน', h.contractor, 'contractor')}${lfd('วันที่', '')}</td></tr>
        <tr><td colspan="2" class="c an-for">สำหรับผู้รับจ้าง</td></tr>
      </table>
    </div>
    <div class="an-right${a.boxes.length > 3 ? ' an-many' : ''}">
      ${a.boxes.map(annexBox).join('')}
      <div class="an-for c">สำหรับ กฟผ.</div>
    </div>
  </div>
  ${annexFoot('plan')}` }));
}
/** หัวกระดาษจากข้อมูลตัวช่วยกรอก */
const annexTop2 = (h, title, sn) => `<div class="an-ref">เอกสารแนบท้ายสัญญาเลขที่ ${F(h.contractNo || '', { ph: '……………………', bind: 'contractNo' })}</div>
  <div class="an-org">${e(ORG)}</div>
  <div class="an-title"><span>${e(title)}</span><span class="an-sheetno">แผ่นที่ ${F(String(sn.no), { ph: '……' })} รวม ${F(String(sn.of), { ph: '……' })} แผ่น</span></div>`;
function annexHead2(h) {
  return `<table class="an an-top"><colgroup><col style="width:24%"><col style="width:28%"><col style="width:26%"><col style="width:22%"></colgroup><tr>
    <td>${lf('เรียน', h.to)}${lfd('วันที่', h.date)}</td>
    <td>${lf('งาน', h.name, 'proj')}${lf('สถานที่', h.location, 'location')}</td>
    <td>${lf('สัญญาเลขที่', h.contractNo, 'contractNo')}<div class="lf"><span>ราคางาน</span><span class="dl f${h.contractValue ? ' has' : ''}" data-f>${e(moneyOr(h.contractValue))}</span><span>บาท</span></div></td>
    <td>${lfd('เริ่มสัญญาวันที่', h.startDate)}${lfd('สิ้นสุดสัญญาวันที่', h.endDate)}</td></tr></table>`;
}

function formSafety(ctx) {
  const { p } = ctx;
  const a = ctx.annex || annexDefaults('safety', p, ctx);
  const h = a.h;
  const months = annexMonths(a.tl);
  const { cols, spans } = annexCols(months, a.tl?.per);
  const nc = Math.max(1, cols.length);
  const sheets = annexSheets(a.rows.map((r) => ({ ...r, bars: cleanBars(r.bars) })), 29, 4.55, 3.5, 34, { exact: true, noPad: true });
  const bodyOf = (sh) => sh.rows.map((r, i) => `<tr>${TD(r ? String(sh.off + i + 1) : '', 'class="c"')}${descTd(r, sh.rh, 'data-sug="safety"')}<td class="an-sc"></td>${cols.length ? cols.map((col) => (r ? barCell(r.bars, col) : '<td class="gc"></td>')).join('') : '<td class="gc"></td>'}</tr>`).join('');
  return sheets.map((sh, si) => ({ cls: '', html: `${annexTop2(h, 'ตารางแผนงานความปลอดภัยงานก่อสร้าง', sheetNo(h, si, sheets.length))}
  ${annexHead2(h)}
  <div class="an-body">
    <div class="an-left">
      <div class="an-gwrap${tight(sh.rh)}" style="--rh:${sh.rh.toFixed(3)}mm">
        <table class="an an-grid"><colgroup><col style="width:7mm"><col style="width:58mm"><col style="width:11mm">${Array.from({ length: nc }, () => '<col>').join('')}</colgroup>
          ${monthHead2(months, spans, ['<th rowspan="2" class="an-no">ลำดับที่</th><th rowspan="2">รายละเอียด</th>', ''])}
          <tbody class="an-rows">${bodyOf(sh)}</tbody>
        </table>
      </div>
      <table class="an an-con"><colgroup><col style="width:66%"><col style="width:34%"></colgroup>
        <tr><td>${lf('ข้าพเจ้า (บริษัท,ห้าง,ร้าน)', h.contractor, 'contractor')}<div class="lf"><span>ขอมอบอำนาจให้</span><span class="dl f${h.jp ? ' has' : ''}" data-f>${e(h.jp)}</span><span>เป็นเจ้าหน้าที่ความปลอดภัย (จป.)</span></div><div>ทำหน้าที่ควบคุมงานด้านความปลอดภัยประจำสถานที่ก่อสร้าง โดย (บริษัท,ห้าง,ร้าน) ขอรับผิดชอบทุกประการ</div></td>
          <td><div class="lf an-sgl"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span><span>ผู้รับจ้าง</span></div>${lf('ตำแหน่ง', '')}${lfd('วันที่', '')}</td></tr>
        <tr><td colspan="2" class="c an-for">สำหรับผู้รับจ้าง</td></tr>
      </table>
    </div>
    <div class="an-right${a.boxes.length > 3 ? ' an-many' : ''}">
      ${a.boxes.map(annexBox).join('')}
      <div class="an-for c">สำหรับ กฟผ.</div>
    </div>
  </div>
  ${annexFoot('safety')}` }));
}

// ----- F-04-03-09 ใบส่งงวดงาน -----
/** งวดงานของโครงการพร้อมราคา: [{ no, desc, workPct, payPct, amount, cumAmount, due }] */
export function installmentPlan(p) {
  const cv = Number(p?.contractValue) || 0;
  let acc = 0;
  return (p?.installments || []).map((x, i) => {
    const pay = x.payPct !== '' && x.payPct != null ? +x.payPct : (x.workPct !== '' && x.workPct != null ? +x.workPct : 0);
    const amount = Math.round(cv * pay) / 100;
    acc += amount;
    return { no: i + 1, desc: x.desc || '', workPct: x.workPct, payPct: x.payPct !== '' && x.payPct != null ? x.payPct : x.workPct, amount, cumAmount: Math.round(acc * 100) / 100, due: x.due || '' };
  });
}
/** งวดที่ควรส่ง: งวดแรกที่กำหนดยังไม่ผ่าน (หรืองวดสุดท้าย) */
export function currentInstallment(p, today = todayTh()) {
  const list = installmentPlan(p);
  if (!list.length) return 0;
  const hit = list.find((x) => x.due && x.due >= today);
  return hit ? hit.no : list[list.length - 1].no;
}
function formPay(ctx) {
  const { p, today } = ctx;
  const a = ctx.annex || annexDefaults('pay', p, { ...ctx, inst: ctx.inst });
  const h = a.h;
  const c = payCalc(a);
  const { k, cur } = c;
  const pctTxt = (v) => (v === '' || v == null ? '' : (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }));
  const sheets = annexSheets(c.rows, 21, 5.6, 4.2, 26);
  const rowsOf = (sh) => sh.rows.map((r) => {
    const mine = r && cur && r.no === cur.no;
    return `<tr${mine ? ' class="an-cur"' : ''}>${TD(r ? String(r.no) : '', 'class="c"')}${TD(r ? r.desc : '', 'class="an-desc"')}${TD(r ? pctTxt(r.workPct) : '', 'class="r"')}${TD(r ? pctTxt(r.payPct) : '', 'class="r"')}${TD(r ? moneyOr(r.amount) : '', 'class="r"')}${TD(r ? moneyOr(r.cum) : '', 'class="r"')}<td class="c">${r ? FD(r.due, 'short', { ph: '' }) : ''}</td>${TD(mine ? pctTxt(r.workPct) : '', 'class="r"')}${TD(mine ? moneyOr(r.amount) : '', 'class="r"')}${TD(mine ? moneyOr(r.cum) : '', 'class="r"')}</tr>`;
  }).join('');
  const sgRow = (label, name, after = '') => `<div class="lf an-sgl"><span>${e(label)}</span><span class="dl">${SG('sg-in')}</span>${FD('', 'slash', { cls: 'dl an-dshort', ph: '……/……/……' })}</div><div class="an-nm">(${F(name || '', { cls: 'nm', ph: '………………………………' })})${after ? ` ${e(after)}` : ''}</div>`;
  const nSign = a.sups.length + a.checks.length + a.com.length;
  return sheets.map((sh, si) => ({ cls: '', html: `${annexTop2(h, 'ใบส่งงวดงาน', sheetNo(h, si, sheets.length))}
  <table class="an an-top an-pay-top"><colgroup><col style="width:21%"><col style="width:33%"><col style="width:23%"><col style="width:23%"></colgroup><tr>
    <td>${lf('จาก', h.contractor, 'contractor')}<div class="lf"><span>เรียน</span><span>${e(h.to || 'กรรมการตรวจรับงานจ้าง ผ่านผู้ควบคุมงาน')}</span></div>${lfd('วันที่', h.date)}</td>
    <td><div class="lf"><span>ใบส่งงานครั้งที่</span><span class="dl f${k ? ' has' : ''}" data-f>${k || ''}</span><span data-ckg>${CK(!c.last && !!k, 'kind')} งวดที่ <span class="f an-inl" data-f>${k || ''}</span> ${CK(c.last, 'kind')} งวดสุดท้าย</span></div>
      ${lf('สัญญาเลขที่', h.contractNo, 'contractNo')}
      <div class="lf an-dates"><span>เริ่มงาน</span>${FD(h.startDate || '', 'slash', { cls: 'dl', ph: '……/……/……' })}<span>สิ้นสุดสัญญา</span>${FD(h.endDate || '', 'slash', { cls: 'dl', ph: '……/……/……' })}<span>(สิ้นสุดสัญญาหลังแก้ไขสัญญา</span>${FD(h.endDate2 || '', 'slash', { cls: 'dl', ph: '……/……/……' })}<span>)</span></div></td>
    <td>${lf('งาน', h.name, 'proj')}${lf('สถานที่', h.location, 'location')}</td>
    <td>${lf('รหัสงบประมาณ', h.budget || '')}<div class="lf"><span class="dl f" data-f></span></div></td></tr></table>
  <div class="an-body">
    <div class="an-left">
      <table class="an an-paygrid${tight(sh.rh)}" style="--rh:${sh.rh.toFixed(3)}mm"><colgroup><col style="width:6%"><col style="width:22%"><col style="width:8%"><col style="width:8%"><col style="width:10%"><col style="width:10%"><col style="width:9%"><col style="width:8%"><col style="width:9.5%"><col style="width:9.5%"></colgroup>
        <tr class="an-h"><th rowspan="2" class="an-no">ลำดับที่</th><th rowspan="2">รายละเอียด</th><th colspan="4">งานตามสัญญา</th><th rowspan="2" class="an-wrap">วันที่ผลงานถึงเกณฑ์ที่กำหนดแต่ละงวด</th><th colspan="2">ผลงานครั้งนี้</th><th class="an-wrap">เบิกสะสม (รวมครั้งนี้)</th></tr>
        <tr class="an-h"><th>ร้อยละของงาน</th><th>ร้อยละการเบิก</th><th>ราคาต่องวด (บาท)</th><th>ราคางานสะสม (บาท)</th><th>ร้อยละของงาน</th><th>ราคาต่องวด (บาท)</th><th class="an-wrap">รวมภาษีมูลค่าเพิ่ม</th></tr>
        <tbody class="an-rows">${rowsOf(sh)}</tbody>
      </table>
      <table class="an an-con an-payfoot"><colgroup><col style="width:28%"><col style="width:16%"><col style="width:23%"><col style="width:14%"><col style="width:19%"></colgroup>
        <tr><td rowspan="3"><div class="lf an-sgl"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span><span>ผู้รับจ้าง</span></div>${lf('บริษัท/หจก./ร้าน', h.contractor, 'contractor')}${lfd('วันที่', '')}</td>
          <td rowspan="3" class="c">ราคาตามสัญญา<br>(รวมภาษีมูลค่าเพิ่ม)</td><td rowspan="3" class="c f an-big" data-f>${e(moneyOr(h.contractValue))}</td><td class="c">รวมทั้งสิ้น</td>${TD(moneyOr(c.amt), 'class="r"')}</tr>
        <tr><td class="c">หัก ${e(pctTxt(c.ret))}%</td>${TD(c.retAmt == null ? '' : money(c.retAmt), 'class="r"')}</tr>
        <tr><td class="c">คงเหลือเบิก</td>${TD(c.net == null ? '' : money(c.net), 'class="r"')}</tr>
        <tr><td colspan="5" class="c an-for">สำหรับผู้รับจ้าง</td></tr>
      </table>
    </div>
    <div class="an-right an-payright${nSign > 8 ? ' an-many' : ''}">
      ${approvalBox('เสนอ กรรมการตรวจรับงานจ้าง', [
        '<div class="an-txt">ผลงานที่เสนอถูกต้องครบถ้วนเป็นไปตามรูปแบบ รายละเอียดและข้อกำหนดในสัญญาทุกประการ</div>',
        lfd('งานแล้วเสร็จเมื่อวันที่', ''),
        ...a.sups.map((x) => sgRow('ผู้ควบคุมงาน', x.name)),
        ...a.checks.map((x) => sgRow('ลงชื่อ', x.name, x.unit || '')),
      ])}
      ${approvalBox('เสนอ หน่วยงานตรวจจ่าย', [
        '<div class="an-txt">กรรมการฯ ได้ตรวจรับมอบงานนี้เรียบร้อยแล้ว</div>',
        `<div class="an-txt" data-ckg>${CK(false, 'late')} งานแล้วเสร็จภายในกำหนดสัญญา</div>`,
        `<div class="an-txt" data-ckg>${CK(false, 'late')} งานแล้วเสร็จล่าช้าเกินกำหนดสัญญา <span class="f an-inl" data-f></span> วัน</div>`,
        ...a.com.map((x) => `<div class="lf an-sgl"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span><span>${e(x.label || 'กรรมการ')}</span></div><div class="an-nm">(${F(x.name || '', { cls: 'nm', ph: '………………………………' })})</div>`),
      ])}
      <div class="an-for c">สำหรับ กฟผ.</div>
    </div>
  </div>
  ${annexFoot('pay', 'แก้ไขครั้งที่ 1 ประกาศใช้ 30/04/64')}` }));
}

// ----- 1.0.18 รายงานการคำนวณค่า K (แนวนอน · ตัวเลขจากระบบ แก้ในหน้าแบบฟอร์มไม่ได้ เพื่อไม่ให้รายงานต่างจากที่คำนวณ) -----
const k3 = (m) => (m == null ? '–' : R.k3(m));
const kMonth = (m) => R.kMonthTh(m) || '–';
const kSigned = (v) => (v > 0 ? money(v) : v < 0 ? `(${money(-v)})` : '–');
function kHead(p, sub) {
  const org = store.settings.orgName || 'การไฟฟ้าฝ่ายผลิตแห่งประเทศไทย';
  return `<header class="kr-h"><div><div class="kr-org">${e(org)}</div><div class="kr-proj">${e(p ? `${p.code ? `${p.code} ` : ''}${p.name}` : '')}</div></div>
    <div class="kr-code">แบบ ${FORMS.kreport.code}${sub ? `<br>${e(sub)}` : ''}</div></header>`;
}
function kFoot(today) {
  return `<footer class="kr-f"><span>${FORMS.kreport.code} · ${e(FORMS.kreport.title)}</span><span>ดัชนีราคา: สำนักงานนโยบายและยุทธศาสตร์การค้า กระทรวงพาณิชย์ · ข้อมูล ณ ${e(fmtDate(today, 'med'))}</span></footer>`;
}
function formKReport({ p, k, kd, today }) {
  if (!k || !kd) return '<p>ไม่มีข้อมูลค่า K — เปิดรายงานจากแท็บค่า K ของโครงการ</p>';
  const vat = kd.vat;
  const t = k.totals;
  const used = k.formulas;
  const info = [
    ['งาน', p ? `${p.code ? `${p.code} ` : ''}${p.name}` : ''], ['ผู้รับจ้าง', p?.contractor || ''], ['สัญญาเลขที่', p?.contractNo || ''],
    ['มูลค่าสัญญา', p?.contractValue ? `${money(p.contractValue)} บาท` : ''], ['ระยะเวลาสัญญา', p?.startDate ? `${fmtDate(p.startDate, 'med')} – ${fmtDate(p.endDate, 'med')}` : ''],
    ['วันเปิดซองประกวดราคา', fmtDate(kd.bidDate, 'med')], ['วันที่เห็นชอบราคากลาง', fmtDate(kd.priceDate, 'med')], ['วันที่ลงนามสัญญา', fmtDate(kd.signDate, 'med')],
    ['เดือนฐานของดัชนี (o)', k.base.month ? `${kMonth(k.base.month)} — ${k.base.label}` : 'ยังไม่ได้กำหนด'],
  ];
  const measures = [...new Set(k.inst.filter((x) => x.th.id === 'w190').map((x) => x.th.ref))];
  const fRows = used.map((x) => `<tr><td class="c"><b>${e(x.f ? x.id : '–')}</b></td><td>${e(x.f ? x.f.name : 'ไม่คิดค่า K (ครุภัณฑ์/งานที่ไม่เข้าเงื่อนไข)')}</td><td class="kr-mono">${e(x.f ? R.kFormulaText(x.f) : '')}</td><td class="r">${k.boqTotal ? money(x.amount) : '–'}</td><td class="r">${(x.share * 100).toFixed(2)}%</td></tr>`).join('');
  const keys = k.keys;
  const iRows = k.months.map((mo) => `<tr><td>${e(kMonth(mo.m))}</td><td class="kr-small">${e(mo.roles.join(', '))}</td>${keys.map((kk) => `<td class="r">${mo.have && mo.have[kk] != null ? e(mo.have[kk]) : '<span class="kr-miss">ไม่มี</span>'}</td>`).join('')}</tr>`).join('');
  const page1 = `${kHead(p, 'หน้า 1 ข้อมูลสัญญา สูตร และดัชนี')}
    <h1 class="kr-t">${e(FORMS.kreport.title)}</h1>
    <table class="kr-info">${info.reduce((acc, r, i) => (i % 3 === 0 ? acc.concat([[r]]) : (acc[acc.length - 1].push(r), acc)), []).map((row) => `<tr>${row.map(([a, b]) => `<th>${e(a)}</th><td>${e(b || '–')}</td>`).join('')}</tr>`).join('')}</table>
    <div class="kr-basis"><b>หลักเกณฑ์:</b> P = Po × K ตาม${e(R.K_BASIS)} — ใช้ดัชนีราคาของกระทรวงพาณิชย์ (ปีฐาน 2530) ทศนิยม 3 ตำแหน่งทุกขั้นตอนโดยไม่ปัดเศษ ปรับเฉพาะส่วนที่เปลี่ยนแปลงเกินเกณฑ์ แยกตามประเภทงานทีละงวด ส่งงานล่าช้าใช้ K เดือนครบกำหนดหรือเดือนที่ส่งจริงที่น้อยกว่า${measures.length ? `<br><b>มาตรการที่ใช้:</b> ${measures.map((x) => e(x)).join(' · ')} (หัก ±2% สำหรับงวดที่ส่งมอบ 28 ก.พ. – 30 ก.ย. 2569)` : ''}${k.base.by === 'price' && k.base.rule ? `<br><b>เดือนฐาน:</b> ${e(k.base.rule.label)}` : ''}</div>
    <h2 class="kr-s">1. ประเภทงานและสูตรที่ใช้</h2>
    <table class="kr-tab"><thead><tr><th style="width:8%">สูตร</th><th style="width:32%">ประเภทงาน</th><th>สูตร K</th><th style="width:14%" class="r">มูลค่าตาม BOQ (บาท)</th><th style="width:9%" class="r">สัดส่วน</th></tr></thead><tbody>${fRows}</tbody></table>
    <h2 class="kr-s">2. ดัชนีราคาที่ใช้</h2>
    ${keys.length && k.months.length ? `<table class="kr-tab"><thead><tr><th style="width:12%">เดือน</th><th>ใช้เป็น</th>${keys.map((kk) => `<th class="r" title="${e(R.K_INDEX[kk])}">${e(kk)}</th>`).join('')}</tr></thead><tbody>${iRows}</tbody></table>
    <p class="kr-small">${keys.map((kk) => `${e(kk)} = ${e(R.K_INDEX[kk])}`).join(' · ')}</p>` : '<p class="kr-small">ยังไม่มีเดือนที่ต้องใช้ดัชนี</p>'}
    ${kFoot(today)}`;
  // หน้า 2: ผลการคำนวณรายงวด (แถวละ 1 สูตร)
  const lines = [];
  k.inst.forEach((x) => {
    const parts = x.parts.length ? x.parts : [null];
    parts.forEach((pt, j) => {
      const first = j === 0;
      const span = parts.length;
      const head = first ? `<td class="c" rowspan="${span}">${x.no}</td><td rowspan="${span}">${e(x.desc || '')}${x.note ? `<br><span class="kr-small">${e(x.note)}</span>` : ''}</td><td class="c" rowspan="${span}">${e(fmtDate(x.due, 'med') || '–')}</td><td class="c" rowspan="${span}">${x.date ? e(fmtDate(x.date, 'med')) : '<span class="kr-miss">ยังไม่ส่ง</span>'}${x.late ? `<br><span class="kr-small">ล่าช้า ${R.daysBetween(x.due, x.date)} วัน</span>` : ''}</td><td class="r" rowspan="${span}">${x.po == null ? '–' : money(x.po)}</td>` : '';
      if (!pt) { lines.push(`<tr>${head}<td colspan="7" class="kr-small">${x.status === 'noamount' ? 'ยังไม่ได้ใส่ค่างาน' : '–'}</td></tr>`); return; }
      if (!pt.f) { lines.push(`<tr>${head}<td class="c">–</td><td class="r">${money(pt.amount)}</td><td colspan="5" class="kr-small">ไม่คิดค่า K</td></tr>`); return; }
      const est = x.status === 'estimate';
      const kTxt = pt.k == null ? '<span class="kr-miss">รอดัชนี</span>' : `${k3(pt.k)}${pt.kd && pt.k != null ? `<br><span class="kr-small">${pt.kFrom === 'due' ? 'K เดือนครบกำหนด' : 'K เดือนที่ส่ง'} (ต่ำกว่า)</span>` : ''}`;
      const pay = pt.comp.dir === 'pay' ? money(pt.comp.value) : '–';
      const back = pt.comp.dir === 'back' ? money(pt.comp.value) : '–';
      lines.push(`<tr class="${est ? 'kr-est' : ''}">${head}<td class="c">${e(pt.id)}</td><td class="r">${money(pt.amount)}</td><td class="c">${e(kMonth(x.tMonth))}${est ? '<br><span class="kr-small">ประมาณการ</span>' : ''}</td><td class="r">${kTxt}</td><td class="c">±${x.th.pct}%${x.th.id === 'w190' ? '<br><span class="kr-small">ว 190</span>' : ''}</td><td class="r">${est ? `≈ ${pay}` : pay}</td><td class="r">${est ? `≈ ${back}` : back}</td></tr>`);
    });
  });
  const vs = (v) => { const ex = Math.round((v / 1.07) * 100) / 100; return { ex, vat: Math.round((v - ex) * 100) / 100 }; };
  const sumRow = (label, v, cls = '') => `<tr class="${cls}"><th>${e(label)}</th><td class="r">${kSigned(v)}</td>${vat ? `<td class="r">${kSigned(vs(v).ex)}</td><td class="r">${kSigned(vs(v).vat)}</td>` : ''}</tr>`;
  const page2 = `${kHead(p, 'หน้า 2 ผลการคำนวณรายงวด')}
    <h2 class="kr-s">3. ผลการคำนวณเงินชดเชยรายงวด</h2>
    <table class="kr-tab kr-res"><thead><tr><th style="width:4%">งวด</th><th>รายละเอียด</th><th style="width:8%">กำหนดส่ง</th><th style="width:8%">ส่งมอบ</th><th style="width:10%" class="r">ค่างาน Po (บาท)</th><th style="width:5%">สูตร</th><th style="width:10%" class="r">ค่างานตามสูตร</th><th style="width:7%">เดือน t</th><th style="width:7%" class="r">ค่า K</th><th style="width:5%">เกณฑ์</th><th style="width:9%" class="r">เงินเพิ่ม (บาท)</th><th style="width:9%" class="r">เรียกคืน (บาท)</th></tr></thead><tbody>${lines.join('') || '<tr><td colspan="12" class="c">ยังไม่มีงวดงาน</td></tr>'}</tbody></table>
    <div class="kr-sumwrap">
      <table class="kr-tab kr-sum"><thead><tr><th>สรุป (งวดที่ส่งมอบและคำนวณครบ ${t.ok}/${t.count} งวด)</th><th class="r">จำนวนเงิน (บาท)</th>${vat ? '<th class="r">ไม่รวม VAT</th><th class="r">VAT 7%</th>' : ''}</tr></thead><tbody>
        ${sumRow('ผู้รับจ้างได้รับเงินเพิ่ม', t.pay)}${sumRow('เรียกเงินคืนจากผู้รับจ้าง', -t.back)}${sumRow('สุทธิ', t.net, 'kr-net')}
        ${t.extra ? sumRow('ในยอดสุทธิเป็นส่วนต่างจากมาตรการ ว 190 (±2% แทน ±4%)', t.extra) : ''}
        ${t.estPay || t.estBack ? sumRow('ประมาณการงวดที่ยังไม่ส่งมอบ (ไม่รวมในยอดข้างต้น)', t.estNet, 'kr-est') : ''}
      </tbody></table>
      <div class="kr-notes">${k.deadlines.length ? `<b>กำหนดยื่นขอ</b><ul>${k.deadlines.map((x) => `<li>${e(x.label)} <b>${e(fmtDate(x.date, 'long'))}</b><br><span class="kr-small">${e(x.ref)}</span></li>`).join('')}</ul>` : ''}
        ${kd.note ? `<b>หมายเหตุ</b><p>${e(kd.note)}</p>` : ''}
        <p class="kr-small">${vat ? 'ค่างานงวดรวมภาษีมูลค่าเพิ่มแล้ว จึงแยกยอดไม่รวม VAT ให้ · ' : ''}ตัวเลขในวงเล็บ = เรียกคืน · ≈ = ประมาณการด้วยดัชนีล่าสุดที่มี</p></div>
    </div>
    ${kFoot(today)}`;
  // หน้า 3: รายละเอียดการคำนวณ + ลงนาม
  const det = [];
  k.inst.forEach((x) => x.parts.forEach((pt) => {
    if (!pt.f || pt.k == null) return;
    const step = (kc, mo) => `<span class="kr-mono">K(${e(kMonth(mo))}) = ${pt.f.c ? `${k3(pt.f.c)} + ` : ''}${kc.terms.map((tm) => `${(tm.coef / 1000).toFixed(2)}×(${e(tm.xt)}/${e(tm.xo)}=${k3(tm.r)}) → ${k3(tm.v)}`).join(' + ')} = <b>${k3(kc.k)}</b></span>`;
    det.push(`<tr class="${x.status === 'estimate' ? 'kr-est' : ''}"><td class="c">${x.no}</td><td class="c">${e(pt.id)}</td><td>${x.status === 'estimate' ? '<span class="kr-small">ประมาณการ — งวดยังไม่ส่งมอบ ใช้ดัชนีล่าสุดที่มี</span><br>' : ''}${step(pt.kt, x.tMonth)}${pt.kd ? `<br>${step(pt.kd, x.due.slice(0, 7))}<br><span class="kr-small">ส่งล่าช้า ใช้ K ที่น้อยกว่า = ${k3(pt.k)}</span>` : ''}</td>
      <td class="r">${pt.comp.dir === 'pay' ? `(${k3(pt.k)} − ${k3(1000 + x.th.pct * 10)}) × ${money(pt.amount)} = ${money(pt.comp.value)}` : pt.comp.dir === 'back' ? `(${k3(1000 - x.th.pct * 10)} − ${k3(pt.k)}) × ${money(pt.amount)} = (${money(pt.comp.value)})` : `อยู่ในช่วง ±${x.th.pct}% ไม่ปรับ`}</td></tr>`);
  }));
  const sups = supervisors(p).map((mm) => nameOf(p, mm.email));
  if (!sups.length && supervisorName(p)) sups.push(supervisorName(p));
  const com = committee(p).map((c) => nameOf(p, c.email) || c.name || '');
  const sign = (role, name) => `<div class="kr-sg"><div class="kr-sgl">${SG()}</div><div>(${F(name || '', { cls: 'nm', ph: '……………………………………' })})</div><div>${e(role)}</div><div>วันที่ ${FD('', 'short', { ph: '……/……/……' })}</div></div>`;
  const page3 = `${kHead(p, 'หน้า 3 รายละเอียดการคำนวณและการรับรอง')}
    <h2 class="kr-s">4. รายละเอียดการคำนวณค่า K (หารดัชนีก่อน แล้วคูณสัมประสิทธิ์ ทศนิยม 3 ตำแหน่ง ไม่ปัดเศษ)</h2>
    ${det.length ? `<table class="kr-tab kr-det"><thead><tr><th style="width:4%">งวด</th><th style="width:5%">สูตร</th><th>การคำนวณ</th><th style="width:30%" class="r">เงินเพิ่ม/(คืน) = ส่วนที่เกินเกณฑ์ × ค่างาน</th></tr></thead><tbody>${det.join('')}</tbody></table>` : '<p class="kr-small">ยังไม่มีงวดที่คำนวณได้ครบ</p>'}
    <div class="kr-cert">ข้าพเจ้าได้ตรวจสอบสูตร ดัชนีราคา และการคำนวณเงินชดเชยค่างานก่อสร้างข้างต้นแล้ว เห็นว่าถูกต้องตามเงื่อนไขในสัญญาและหลักเกณฑ์ที่เกี่ยวข้อง</div>
    <div class="kr-signs">${sign('ผู้ควบคุมงาน (ผู้คำนวณ)', sups[0])}${sign('ผู้ควบคุมงาน', sups[1])}${[0, 1, 2].map((i) => sign(i === 0 && com.length ? 'ประธานกรรมการตรวจรับ' : 'กรรมการตรวจรับ', com[i])).join('')}</div>
    ${kFoot(today)}`;
  return [{ cls: 'kr', html: page1 }, { cls: 'kr', html: page2 }, { cls: 'kr', html: page3 }];
}
const K_CSS = `
@page { size: A4 landscape; margin: 0; }
body.kr-doc .sheet.land { width: 297mm; min-height: 210mm; padding: 9mm 11mm 8mm; font-size: 11.5px; line-height: 1.4; display: flex; flex-direction: column; }
@media print { body.kr-doc .sheet.land { width: 297mm; min-height: 210mm; padding: 9mm 11mm 8mm; } }
.kr-h { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1.5px solid #111; padding-bottom: 4px; margin-bottom: 6px; }
.kr-org { font-weight: 700; font-size: 13px; } .kr-proj { font-size: 11.5px; color: #333; } .kr-code { text-align: right; font-size: 10.5px; color: #444; }
.kr-t { font-size: 16px; margin: 2px 0 8px; text-align: center; }
.kr-s { font-size: 12.5px; margin: 10px 0 4px; border-left: 3px solid #1D4F91; padding-left: 6px; }
table.kr-info { width: 100%; border-collapse: collapse; margin-bottom: 6px; table-layout: fixed; }
table.kr-info th { text-align: left; font-weight: 600; color: #333; width: 11%; padding: 2px 6px; background: #F1F3F6; border: 1px solid #C9CED6; vertical-align: top; }
table.kr-info td { padding: 2px 6px; border: 1px solid #C9CED6; vertical-align: top; }
.kr-basis { border: 1px solid #C9CED6; background: #FAFBFC; padding: 4px 8px; font-size: 10.5px; }
table.kr-tab { width: 100%; border-collapse: collapse; font-size: 10.5px; }
table.kr-tab th, table.kr-tab td { border: 1px solid #8E97A5; padding: 2px 4px; vertical-align: top; }
table.kr-tab thead th { background: #E9EDF3; font-weight: 600; text-align: center; vertical-align: middle; }
table.kr-tab tr { page-break-inside: avoid; break-inside: avoid; }
.kr-mono { font-family: 'Sarabun', monospace; font-size: 10px; }
.kr-small { font-size: 9.5px; color: #444; }
.kr-miss { color: #9A5B00; font-size: 9.5px; }
tr.kr-est td { color: #555; font-style: italic; }
.kr-sumwrap { display: flex; gap: 10px; margin-top: 8px; align-items: flex-start; }
table.kr-sum { width: 58%; }
table.kr-sum th { text-align: left; font-weight: 400; }
table.kr-sum tr.kr-net th, table.kr-sum tr.kr-net td { font-weight: 700; background: #F1F3F6; }
.kr-notes { flex: 1; font-size: 10.5px; } .kr-notes ul { margin: 2px 0 6px 16px; padding: 0; } .kr-notes p { margin: 2px 0 6px; white-space: pre-wrap; }
table.kr-det td { font-size: 10px; }
.kr-cert { margin: 10px 0 4px; font-size: 11px; }
.kr-signs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px 10px; margin-top: 6px; text-align: center; font-size: 10.5px; page-break-inside: avoid; }
.kr-sgl { height: 15mm; border-bottom: 1px dotted #333; margin: 0 6px 2px; display: flex; align-items: flex-end; justify-content: center; }
.kr-sgl .sg { display: block; width: 100%; height: 100%; }
.kr-f { margin-top: auto; padding-top: 6px; display: flex; justify-content: space-between; gap: 10px; font-size: 9px; color: #666; border-top: 1px solid #ccc; }
`;

// ----- หนังสือรับรองการเป็นวิศวกร/สถาปนิก (แนวตั้ง) -----
function formEngineer({ p, today }) {
  const eng = p?.sign?.eng || '';
  const co = p?.contractor || '';
  const dl = (v = '', w = '', bind = '') => `<span class="en-f f${v ? ' has' : ''}" data-f${bind ? ` data-bind="${bind}"` : ''}${w ? ` style="min-width:${w}"` : ''}>${e(v)}</span>`;
  return `<div class="en">
    <div class="en-ref">เอกสารแนบท้ายสัญญาเลขที่ ${dl(p?.contractNo || '', '30mm', 'contractNo')}<br>(ถือเป็นส่วนหนึ่งของสัญญา)</div>
    <h1 class="en-title">หนังสือรับรองการเป็นวิศวกร/สถาปนิก</h1>
    <p class="en-date">วันที่ ${FD(today, 'long', { ph: '…… เดือน ……………… พ.ศ. ……' })}</p>
    <p class="en-p">ข้าพเจ้า ${dl(eng, '70mm')} คุณวุฒิ ${dl('', '45mm')}</p>
    <p>อยู่บ้านเลขที่ ${dl('', '15mm')} ซอย/ตรอก ${dl('', '28mm')} ถนน ${dl('', '28mm')} เขต ${dl('', '24mm')}</p>
    <p>จังหวัด ${dl('', '24mm')} ได้รับอนุญาตจาก ก.ว./ก.ส. ให้มีสิทธิ์ในการประกอบอาชีพวิศวกรรม/สถาปัตยกรรม</p>
    <p>ควบคุมประเภท ${dl('', '70mm')} สาขา ${dl('', '45mm')}</p>
    <p>เลขทะเบียนที่ ${dl('', '36mm')} ตั้งแต่วันที่ ${FD('', 'long', { ph: '…… เดือน …………… พ.ศ. ……' })}</p>
    <p>ถึงวันที่ ${FD('', 'long', { ph: '…… เดือน …………… พ.ศ. ……' })}</p>
    <p class="en-p">ปัจจุบัน ข้าพเจ้าเป็นวิศวกร/สถาปนิก ประจำบริษัท/ห้างฯ ${dl(co, '60mm', 'contractor')} และขอรับรองว่า ข้าพเจ้าเป็นผู้รับผิดชอบและควบคุมขบวนการผลิตวัสดุ และควบคุมงานในการก่อสร้างและติดตั้งของบริษัท/ห้างฯ</p>
    <p class="en-p">หนังสือรับรองฉบับนี้ ข้าพเจ้าจะไม่เพิกถอนในระหว่างเวลาที่บริษัท/ห้างฯ ${dl(co, '55mm', 'contractor')} ต้องรับผิดชอบอยู่ตามสัญญาจ้างเหมาทำการก่อสร้าง ${dl(p?.name || '', '70mm', 'proj')} กับ การไฟฟ้าฝ่ายผลิตแห่งประเทศไทย และรับผิดชอบในการทำงานตลอดระยะเวลาที่ข้าพเจ้าควบคุมงานด้วย</p>
    <div class="en-sign"><div class="lf"><span>ลงชื่อ</span><span class="dl">${SG('sg-in')}</span></div><div>(${F(eng, { cls: 'nm', ph: '………………………………………………' })})</div></div>
    <p class="en-note"><span class="u">หมายเหตุ</span> ใบอนุญาตต้องมีกำหนดอายุ ครอบคลุมจนงานก่อสร้างแล้วเสร็จ</p>
  </div>`;
}

const ANNEX_CSS = `
.lf { display: flex; align-items: baseline; gap: 4px; min-width: 0; }
.lf > span:first-child { flex: none; }
.lf .dl { flex: 1; min-width: 12px; border-bottom: 1px dotted #000; min-height: 1.05em; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1.25; font-weight: 600; }
.lf .dl.has { border-bottom: 0; white-space: pre-wrap; overflow: visible; }
.lf > span:not(:first-child):not(.dl) { flex: none; }
.u { text-decoration: underline; }
body.annex .sheet { font-family: 'Sarabun', 'TH Sarabun New', Tahoma, sans-serif; font-size: 11px; line-height: 1.35; padding: 8mm 9mm 7mm; display: flex; flex-direction: column; }
body.annex .sheet.land { width: 297mm; height: 210mm; min-height: 0; overflow: hidden; }
@page { size: A4 landscape; margin: 0; }
.an-ref { text-align: right; font-size: 11px; }
.an-org { text-align: center; font-weight: 700; font-size: 13.5px; margin-top: -1mm; }
.an-title { position: relative; text-align: center; margin: 1.2mm 0 1.6mm; }
.an-title > span:first-child { font-weight: 700; font-size: 13.5px; text-decoration: underline; }
.an-sheetno { position: absolute; right: 0; bottom: 0; font-size: 11px; }
table.an { width: 100%; border-collapse: collapse; table-layout: fixed; }
table.an td, table.an th { border: 1px solid #000; padding: 0 3px; vertical-align: middle; font-weight: 400; overflow: hidden; }
table.an th { text-align: center; font-size: 10.5px; line-height: 1.15; }
table.an-top td { padding: 1px 6px; height: 13mm; vertical-align: top; }
table.an-top .lf { margin: 1px 0; }
.an-body { display: flex; flex: 1 1 auto; min-height: 0; margin-top: -1px; }
.an-left { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.an-right { flex: 0 0 50mm; display: flex; flex-direction: column; border: 1px solid #000; border-left: 0; }
.an-ap { flex: 1 1 auto; display: flex; flex-direction: column; border-bottom: 1px solid #000; min-height: 0; }
.an-aph { text-align: center; font-weight: 700; padding: 1.2mm 0; border-bottom: 1px solid #000; }
.an-apb { padding: 1.5mm 2.5mm; display: flex; flex-direction: column; justify-content: flex-end; gap: 1mm; flex: 1; }
.an-nm { text-align: center; }
.an-for { padding: 1mm 0; font-size: 10.5px; }
.an-right > .an-for { border-top: 0; }
.an-gwrap { position: relative; flex: 0 0 auto; }
table.an-con { margin-top: auto !important; }
table.an-grid tr.an-h th { height: 5mm; }
table.an-grid td { height: var(--rh, 4.55mm); font-size: 10px; white-space: nowrap; text-overflow: ellipsis; }
table.an-grid td.an-desc, table.an-paygrid td.an-desc { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
table.an-grid td.gc { padding: 0; position: relative; border-top-color: #bbb; border-bottom-color: #bbb; }
.an-sc { border-top-color: transparent !important; border-bottom-color: transparent !important; }
table.an-grid tr.an-sum td { height: 5mm; font-size: 9.5px; }
.an-mv { font-size: 8.5px !important; padding: 0 1px !important; }
/* 1.0.24 ตัวเลขรายช่อง (สัปดาห์) แนวตั้ง — อ่านจากล่างขึ้นบน */
table.an-grid tr.an-sumv td { height: 8mm; }
/* 1.0.31 แถวรายการสูงตามจำนวนรายการ (ไม่เติมแถวว่าง) */
.an-roomy table.an-grid tbody.an-rows td { font-size: 11px; }
table.an-grid tr.an-head td { font-weight: 700; }
table.an-grid td.an-dwrap { white-space: normal; padding-top: 0; padding-bottom: 0; }
.an-dw { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; line-height: 1.2; max-height: calc(var(--rh) - .6mm); white-space: normal; word-break: break-word; }
.an-roomy2 table.an-grid tbody.an-rows td { font-size: 12px; }
.an-roomy2 .an-dw { -webkit-line-clamp: 3; }
table.an-grid td.an-vv { padding: 0 !important; text-align: center; vertical-align: middle; overflow: hidden; }
table.an-grid td.an-vv span { display: inline-block; writing-mode: vertical-rl; transform: rotate(180deg); font-size: var(--vfs, 6.5px); line-height: 1; letter-spacing: -.2px; white-space: nowrap; }
.an-mini { font-size: 8.5px; padding: 0 1px !important; letter-spacing: -.2px; white-space: normal !important; line-height: 1.05; }
.an-tot { font-weight: 700; }
.an-scale { position: absolute; left: 57mm; width: 13mm; top: 10mm; height: calc(var(--n, 23) * var(--rh, 4.55mm)); pointer-events: none; }
.an-scale span { position: absolute; right: 1.5mm; transform: translateY(-50%); font-size: 9px; }
.an-curve { position: absolute; left: 70mm; top: 10mm; height: calc(var(--n, 23) * var(--rh, 4.55mm)); width: calc(100% - 83mm); pointer-events: none; overflow: visible; }
table.an-con { position: relative; top: -1px; }
table.an-con td { height: 5mm; padding: 1px 6px; vertical-align: top; }
table.an-con .lf { margin: 0.5mm 0; }
.an-sgl .dl { min-width: 25mm; }
.an-foot { display: flex; justify-content: space-between; font-size: 10px; margin-top: 1.5mm; }
.an-inl { display: inline-block; min-width: 8mm; border-bottom: 1px dotted #000; text-align: center; }
.an-dates { flex-wrap: wrap; row-gap: 0; }
.an-dates .dl { flex: none; min-width: 16mm; text-align: center; }
.an-dshort { flex: 0 0 15mm !important; text-align: center; font-size: 9.5px; }
table.an-paygrid tr.an-h th { height: 7mm; font-size: 9.5px; }
table.an-paygrid th.an-wrap { white-space: normal; }
table.an-paygrid td { height: var(--rh, 5.6mm); font-size: 10px; white-space: nowrap; }
.an-tight table.an-grid td, table.an-paygrid.an-tight td { font-size: 8.5px; line-height: 1; }
/* 1.0.19 บาร์ยาวตามวันจริง · ผู้ลงนามหลายคน */
table.an-grid td.gc .gb { position: absolute; top: 0.9mm; bottom: 0.9mm; background: #1D4F91; display: block; }
/* 1.0.31 แถวสูง: บาร์หนาไม่เกิน 5 มม. อยู่กลางแถว */
.an-roomy table.an-grid td.gc .gb { top: 50%; bottom: auto; height: min(5mm, calc(var(--rh) - 1.8mm)); transform: translateY(-50%); }
.an-right.an-many .an-aph { padding: 0.6mm 0; font-size: 10px; }
.an-right.an-many .an-apb { padding: 0.8mm 2mm; gap: 0.4mm; font-size: 10px; }
.an-right.an-many .an-sgl .dl { min-height: 5mm; }
.an-payfoot td { vertical-align: middle !important; }
.an-big { font-weight: 700; font-size: 11.5px; }
.an-payright .an-apb { gap: 0.4mm; justify-content: flex-start; font-size: 10px; }
.an-txt { line-height: 1.35; }
.an-txt .ck { margin-right: 4px; }
/* หนังสือรับรองวิศวกร/สถาปนิก (แนวตั้ง) */
body.annex-p .sheet { font-family: 'Sarabun', 'TH Sarabun New', Tahoma, sans-serif; font-size: 14px; line-height: 2.15; padding: 22mm 20mm 20mm 25mm; }
body.annex-p { --pg: portrait; }
.en-ref { text-align: right; font-size: 13px; line-height: 1.6; }
.en-title { font-size: 18px; text-decoration: underline; margin: 10mm 0 6mm; }
.en-date { text-align: right; margin: 0 0 4mm; }
.en p { margin: 0; }
.en .en-p { text-indent: 18mm; }
.en-f { display: inline-block; border-bottom: 1px dotted #000; min-height: 1.2em; line-height: 1.5; padding: 0 3px; text-indent: 0; vertical-align: baseline; }
.en-f.has { font-weight: 600; }
.en-sign { margin: 18mm 0 0 auto; width: 55%; text-align: center; }
.en-sign .lf { justify-content: center; }
.en-sign .dl { flex: 0 0 55mm; }
.en-note { margin-top: 30mm !important; font-size: 13px; }
`;

// ---------- F06 ใบสั่งการ ----------
function formInstruction({ p, daily: dy, date, today }) {
  const ins = linesOf(dy?.instructions);
  const day = dy?.date || date || today;
  const sg = signer(p);
  return `${memoHead({ from: `ผู้ควบคุมงาน${p?.orgSection ? ` ${p.orgSection}` : ''}`, subject: ['ใบสั่งการ / ข้อแนะนำของผู้ควบคุมงาน', p ? `งาน${p.name}` : ''], date: day, to: p?.contractor ? `ผู้แทนผู้รับจ้าง ${p.contractor}` : '' })}
  <div class="mm-row"><span class="mm-k">อ้างถึง</span>${F(p?.contractNo ? `สัญญาเลขที่ ${p.contractNo}` : '', { ph: 'สัญญาเลขที่ ……………………' })}</div>
  <div class="mm-row"><span class="mm-k">เลขที่</span>${F('', { ph: '…………' })}</div>
  <div class="mm-h">ข้อสั่งการ / ข้อแนะนำ</div>${mmList(ins, Math.max(5, ins.length))}
  <div class="mm-row" style="margin-top:3mm"><span class="mm-k">กำหนดดำเนินการแล้วเสร็จ</span>${FD('', 'long', { ph: '…………………………………………' })}</div>
  <div class="mm-signs">${memoAck(p)}${memoSign('จึงแจ้งมาเพื่อดำเนินการ', sg.name || dy?.createdBy || '', sg.title, 'ผู้ควบคุมงาน (ผู้สั่งการ)')}</div>
  <div class="mm-h">ผลการดำเนินการของผู้รับจ้าง</div>${LINES(3)}
  ${foot('instruction')}`;
}

/** 1.0.29 PT-F10 หนังสือแจ้งให้เร่งรัดการดำเนินงาน — ใช้ได้ทุกงาน */
function formAccel({ p, today, date }) {
  const day = date || today || todayTh();
  const items = p ? store.boqOf(p.id) : [];
  const ups = p ? sortUpdates(store.updatesOf(p.id)) : [];
  const a = p?.startDate ? analyze(p, items, ups, store.settings, day, store.attendanceOf(p.id)) : null;
  const act = a ? a.actual * 100 : null, plan = a ? a.plan * 100 : null;
  const late = a ? Math.round((plan - act) * 100) / 100 : 0;
  const pv = p ? planVsActual(p, { today: day }) : null;
  const behind = (pv?.rows || []).filter((r) => r.plan != null && r.actual < r.plan - 0.05).sort((x, y) => (y.plan - y.actual) - (x.plan - x.actual)).slice(0, 5)
    .map((r) => `${r.desc} — แผน ${(+r.plan).toFixed(2)}% ทำได้ ${(+r.actual).toFixed(2)}%`);
  const sg = signer(p);
  const para1 = p
    ? `ตามที่ผู้รับจ้างได้ทำสัญญากับ${store.settings.orgName || ORG}${p.contractNo ? ` สัญญาเลขที่ ${p.contractNo}` : ''} เพื่อดำเนินงาน${p.name}${p.location ? ` ${p.location}` : ''}${p.startDate ? ` เริ่มสัญญาวันที่ ${fmtDate(p.startDate, 'long')}` : ''}${p.endDate ? ` สิ้นสุดสัญญาวันที่ ${fmtDate(p.endDate, 'long')}` : ''} ซึ่งปัจจุบัน วันที่ ${fmtDate(day, 'long')}${a ? ` ผลการดำเนินงานถึงปัจจุบันประมาณ ${act.toFixed(2)}% แผนงานถึงปัจจุบัน ${plan.toFixed(2)}%${late > 0.005 ? ` ล่าช้ากว่าแผน ${late.toFixed(2)}%` : ''}` : ''} ซึ่งอาจส่งผลกระทบต่อการส่งมอบงานให้แล้วเสร็จตามกำหนดในสัญญา`
    : '';
  const para2 = `ดังนั้น เพื่อให้การดำเนินงานเป็นไปตามเงื่อนไขสัญญา และ ${store.settings.orgName ? store.settings.orgName : 'กฟผ.'} สามารถใช้งานได้ตามวัตถุประสงค์ จึงขอให้ผู้รับจ้างเร่งรัดการดำเนินงานในส่วนที่ล่าช้า และปรับแผนการทำงานเพื่อให้แล้วเสร็จตามกำหนดในสัญญา`;
  return `${memoHead({ from: `ผู้ควบคุมงาน${p?.orgSection ? ` ${p.orgSection}` : ''}`, subject: ['แจ้งให้เร่งรัดการดำเนินงานก่อสร้าง ครั้งที่ 1'], date: day, to: p?.contractor ? `กรรมการผู้จัดการ ${p.contractor}` : '' })}
  <div class="mm-row"><span class="mm-k">อ้างถึง</span>${F(p?.contractNo ? `สัญญาเลขที่ ${p.contractNo}` : '', { ph: 'สัญญา/ใบสั่งจ้างเลขที่ ……………………' })}</div>
  <div class="mm-row"><span class="mm-k">สำเนาถึง</span>${F('คณะกรรมการตรวจรับงานจ้าง')}</div>
  <div class="mm-para f" data-f data-ph="ตามที่ผู้รับจ้างได้ทำสัญญา …" style="margin-top:4mm">${e(para1)}</div>
  ${behind.length ? `<div class="mm-para f" data-f>${e('งานที่ล่าช้ากว่าแผน ได้แก่')}</div>${mmList(behind)}` : ''}
  <div class="mm-para f" data-f>${e(para2)}</div>
  <div class="mm-lead2 f" data-f>${e('จึงเรียนมาเพื่อโปรดทราบ และขอให้รีบดำเนินการ')}</div>
  ${memoSign('', sg.name, sg.title, 'ผู้ควบคุมงาน')}
  ${memoAck(p)}
  ${foot('accel')}`;
}

function formDailyAll(ctx) {
  const pages = [{ cls: '', html: formDaily(ctx) }];
  if (ctx.daily?.files?.length) photoPages(ctx.daily, `ภาพประกอบบันทึกการควบคุมงานประจำวัน วันที่ ${fmtDate(ctx.daily.date, 'long')}`).forEach((pg) => pages.push(pg));
  return pages;
}
// ----- 1.0.26 PT-F09 ตารางแผนงานเทียบผลงาน (S-Curve) — ไม่มีช่องลงนาม -----
function pvHead(p, today, x, pg) {
  const org = store.settings.orgName || ORG;
  const f2 = (v) => (v == null ? '–' : `${(+v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
  const diff = x ? Math.round((x.actual - x.plan) * 100) / 100 : null;
  const day = p?.startDate ? Math.max(0, diffDays(p.startDate, today) + 1) : null;
  const total = p?.startDate && p?.endDate ? diffDays(p.startDate, p.endDate) + 1 : null;
  return `<header class="kr-h"><div><div class="kr-org">${e(org)}</div><div class="kr-proj">${e(p ? `${p.code ? `${p.code} ` : ''}${p.name}` : '')}</div></div>
    <div class="kr-code">แบบ ${FORMS.pva.code}${pg ? `<br>หน้า ${pg}` : ''}</div></header>
    <h1 class="kr-t">ตารางแผนงานเทียบผลงาน ณ วันที่ ${e(fmtDate(today, 'long'))}</h1>
    <table class="kr-info pv-info"><tr><th>งาน</th><td colspan="3">${e(p?.name || '')}</td><th>สัญญาเลขที่</th><td>${e(p?.contractNo || '–')}</td></tr>
      <tr><th>ผู้รับจ้าง</th><td colspan="3">${e(p?.contractor || '–')}</td><th>ราคางาน</th><td>${p?.contractValue ? `${e(money(p.contractValue))} บาท` : '–'}</td></tr>
      <tr><th>ระยะเวลา</th><td colspan="3">${e(fmtDate(p?.startDate, 'med'))} – ${e(fmtDate(p?.endDate, 'med'))}${total ? ` (${total.toLocaleString('th-TH')} วัน)` : ''}${day != null && total ? ` · วันที่ ${Math.min(day, total).toLocaleString('th-TH')}${day > total ? ` (เลยกำหนด ${(day - total).toLocaleString('th-TH')} วัน)` : ''}` : ''}</td>
        <th>ผลงาน ณ วันที่</th><td>แผน <b>${f2(x?.plan)}</b> · จริง <b class="pv-act">${f2(x?.actual)}</b>${diff == null ? '' : ` · <b class="${diff < -0.005 ? 'is-bad' : 'is-ok'}">${diff > 0 ? '+' : ''}${diff.toFixed(2)}%</b>`}</td></tr></table>`;
}
/**
 * 1.0.28 PT-F09 แบบเดียวกับ F-04-03-07 ตารางแผนงานก่อสร้าง แต่ไม่มีช่องลงนาม — แผ่นเดียว (รายการมากแบ่งแผ่น เส้น S-Curve ทุกแผ่น)
 * แถบเทาเข้ม (บน) = ช่วงเวลาตามแผน · แถบน้ำเงิน (ล่าง) = ผลงานที่ทำได้ · เส้นแดง = แผนงานสะสม · เส้นน้ำเงิน = ผลงานสะสม · ส้ม = วันที่รายงาน
 */
function formPva(ctx) {
  const { p } = ctx;
  const today = ctx.date || ctx.today;
  const x = p ? planVsActual(p, { today, per: +ctx.per || 0, level: ctx.level === 'item' ? 'item' : 'group' }) : null;
  const h = { ...annexDefaults('plan', p, ctx).h, date: today };
  const top = (sn) => `<div class="an-org">${e(store.settings.orgName || ORG)}</div>
  <div class="an-title"><span>ตารางแผนงานเทียบผลงาน (S-Curve) ณ วันที่ ${e(fmtDate(today, 'long'))}</span><span class="an-sheetno">แบบ ${FORMS.pva.code}${sn ? ` · แผ่นที่ ${sn.no} รวม ${sn.of} แผ่น` : ''}</span></div>`;
  const f2 = (v) => (v == null ? '–' : `${(+v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
  const diff = x ? Math.round((x.actual - x.plan) * 100) / 100 : null;
  const head = `<table class="an an-top"><colgroup><col style="width:30%"><col style="width:24%"><col style="width:20%"><col style="width:26%"></colgroup><tr>
    <td>${lf('งาน', h.name)}${lf('สถานที่', h.location)}</td>
    <td>${lf('สัญญาเลขที่', h.contractNo)}<div class="lf"><span>ราคางาน</span><span class="dl f${h.contractValue ? ' has' : ''}">${e(moneyOr(h.contractValue))}</span><span>บาท</span></div></td>
    <td>${lfd('เริ่มสัญญาวันที่', h.startDate)}${lfd('สิ้นสุดสัญญาวันที่', h.endDate)}</td>
    <td>${lf('ผู้รับจ้าง', h.contractor)}<div class="lf"><span>ผลงาน ณ วันที่</span><span class="dl has">แผน <b>${f2(x?.plan)}</b> · จริง <b class="pvx-act">${f2(x?.actual)}</b>${diff == null ? '' : ` · <b class="${diff < -0.005 ? 'pvx-bad' : 'pvx-ok'}">${diff > 0 ? '+' : ''}${diff.toFixed(2)}%</b>`}</span></div></td></tr></table>`;
  const foot = `<div class="an-foot pvx-foot"><span>${FORMS.pva.code} · ${e(FORMS.pva.title)}</span><span>เอกสารประกอบรายงาน — ไม่มีช่องลงนาม</span></div>`;
  if (!x) return [{ cls: 'pvx', html: `${top(null)}${head}<p>ใส่วันเริ่ม/สิ้นสุดสัญญาที่ตั้งค่าโครงการก่อน จึงจะสร้างตารางแผนงานเทียบผลงานได้</p>${foot}` }];
  const { months, cols, spans } = x;
  const nc = Math.max(1, cols.length);
  const narrow = cols.length > 20;
  const sumH = narrow ? 8 : 5;
  // พื้นที่แถวรายการ: แบบฟอร์มแผนงาน (25 แถว × 4.55 มม.) + ที่ของช่องลงนามที่ไม่มี − แถวสรุปที่เพิ่ม − คำอธิบาย
  const area = 25 * 4.55 + 19 - (4 * sumH - (5 + 2 * sumH)) - 6;
  const sheets = annexSheets(x.rows, 25, 4.55, 3.5, 30, { exact: true, noPad: true, area });
  const f = (v) => (v == null || !v ? '' : (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 }));
  const now = (k) => (k === x.todayCol ? ' pvx-now' : '');
  const barTd = (r, c, k) => `<td class="gc${now(k)}">${cellFill(r.bars, c).map((b) => `<i class="gb" style="left:${b.l.toFixed(2)}%;width:${b.w.toFixed(2)}%"></i>`).join('')}${cellFill(r.act, c).map((b) => `<i class="gba" style="left:${b.l.toFixed(2)}%;width:${b.w.toFixed(2)}%"></i>`).join('')}</td>`;
  const bodyOf = (sh) => sh.rows.map((r, i) => `<tr>${TD(r ? String(sh.off + i + 1) : '', 'class="c"')}${descTd(r, sh.rh)}<td class="an-sc"></td>${cols.map((c, k) => (r ? barTd(r, c, k) : `<td class="gc${now(k)}"></td>`)).join('')}${TD(r ? f(r.w) : '', 'class="r"')}${TD(r ? (r.plan == null ? '–' : f(r.plan) || '0') : '', 'class="r"')}<td class="r${r && r.plan != null && r.actual < r.plan - 0.05 ? ' pvx-bad' : ''}">${r ? `<b>${f(r.actual) || '0'}</b>` : ''}</td></tr>`).join('');
  const colCells = (vals, cls = '') => cols.map((c, k) => (narrow ? `<td class="an-vv${now(k)}${cls}"><span>${e(f(vals[k]))}</span></td>` : `<td class="r an-mv${now(k)}${cls}">${e(f(vals[k]))}</td>`)).join('');
  const sumRow = (label, vals, cls = '') => `<tr class="an-sum${narrow ? ' an-sumv' : ''}"><td colspan="3" class="pvx-sl">${label}</td>${colCells(vals, cls)}<td colspan="3"></td></tr>`;
  const curve = pvaCurveSvg(x, 'an-curve pvx-curve');
  const scale = [100, 80, 60, 40, 20, 0].map((v) => `<span style="top:${100 - v}%">${v}</span>`).join('');
  const vfs = Math.max(6, Math.min(8, ((150 / nc) * 0.8) / 0.2646)).toFixed(1);
  const unit = x.per === 7 || x.per === 4 ? 'รายสัปดาห์' : x.per === 2 ? 'ครึ่งเดือน' : 'รายเดือน';
  const legend = `<div class="pvx-leg"><span><i class="l-pb"></i>ช่วงเวลาตามแผน</span><span><i class="l-ab"></i>ผลงานที่ทำได้ (สัดส่วนของช่วงแผน)</span><span><i class="l-pl"></i>แผนงานสะสม</span><span><i class="l-al"></i>ผลงานสะสม</span><span><i class="l-now"></i>ช่วงวันที่รายงาน</span>
    <span class="pvx-src">แผนคิด${x.scheduled ? 'จากตารางแผนงานของโครงการ (ถ่วงตามมูลค่า)' : 'แบบ S-Curve มาตรฐาน'} · ผลงานจากบันทึกความคืบหน้าและรายงานประจำวัน</span></div>`;
  return sheets.map((sh, si) => ({ cls: 'pvx', html: `${top(sheets.length > 1 ? { no: si + 1, of: sheets.length } : null)}
  ${head}
  <div class="an-body">
    <div class="an-left">
      <div class="an-gwrap${tight(sh.rh)}" style="--n:${sh.rows.length};--rh:${sh.rh.toFixed(3)}mm">
        <table class="an an-grid" style="--vfs:${vfs}px"><colgroup><col style="width:7mm"><col style="width:50mm"><col style="width:13mm">${cols.map(() => '<col>').join('')}<col style="width:12mm"><col style="width:12mm"><col style="width:12mm"></colgroup>
          ${monthHead2(months, spans, [`<th rowspan="2" class="an-no">ลำดับที่</th><th rowspan="2">${x.level === 'item' ? 'รายการ' : 'หมวดงาน'}</th>`, `<th rowspan="2" class="an-pc">ร้อยละ<br>ของงาน</th><th colspan="2">ณ ${e(fmtDate(today, 'short'))}</th>`]).replace(/(<tr class="an-h"><th class="an-yl">เดือน<\/th>[\s\S]*?)<\/tr>$/, '$1<th class="an-pc">แผน</th><th class="an-pc">จริง</th></tr>')}
          <tbody class="an-rows">${bodyOf(sh)}</tbody>
          ${sumRow(`แผนงาน % ${unit}`, x.planCol)}
          ${sumRow('แผนงาน % สะสม', x.planCum, ' pvx-pl')}
          ${sumRow(`ผลงานจริง % ${unit}`, x.actCol)}
          ${sumRow('ผลงานจริง % สะสม', x.actCum, ' pvx-al')}
        </table>
        <div class="an-scale">${scale}</div>
        ${curve}
      </div>
      ${legend}
    </div>
  </div>
  ${foot}` }));
}
const PVX_CSS = `
/* 1.0.28 PT-F09 แบบเดียวกับแบบฟอร์มแผนงาน (ไม่มีช่องลงนาม) */
.pvx .an-curve.pvx-curve { width: calc(100% - 106mm); }
table.an-grid td.gc .gb { top: 18%; bottom: auto; height: 28%; background: #3A3F4A; }
table.an-grid td.gc .gba { position: absolute; bottom: 18%; height: 28%; background: #2F6DB5; display: block; }
/* 1.0.31 แถวสูง: บาร์แผน/ผลงานคู่กันกลางแถว หนาไม่เกิน 4 มม. */
.pvx .an-roomy table.an-grid td.gc .gb { top: auto; bottom: 50%; height: min(4mm, 28%); transform: none; margin-bottom: .3mm; }
.pvx .an-roomy table.an-grid td.gc .gba { top: 50%; bottom: auto; height: min(4mm, 28%); margin-top: .3mm; }
table.an-grid td.pvx-now { background: #FFF6D6; }
table.an-grid td.pvx-sl { text-align: right; font-weight: 600; padding-right: 2mm; }
table.an-grid td.pvx-pl { color: #C0392B; font-weight: 700; } table.an-grid td.pvx-al { color: #1D4F91; font-weight: 700; }
.pvx .pvx-bad { color: #B42318; } .pvx .pvx-ok { color: #1E6B43; } .pvx b.pvx-act { color: #1D4F91; }
.pvx-leg { display: flex; flex-wrap: wrap; gap: 1mm 4mm; align-items: center; font-size: 9.5px; color: #333; margin-top: 1.5mm; }
.pvx-leg i { display: inline-block; width: 7mm; vertical-align: middle; margin-right: 1mm; }
.pvx-leg .l-pb { height: 1.6mm; background: #3A3F4A; } .pvx-leg .l-ab { height: 1.6mm; background: #2F6DB5; }
.pvx-leg .l-pl { height: 0; border-top: 2px solid #C0392B; } .pvx-leg .l-al { height: 0; border-top: 3px solid #1D4F91; }
.pvx-leg .l-now { width: 4mm; height: 3mm; background: #FFF6D6; border: 1px dashed #E8590C; }
.pvx-leg .pvx-src { margin-left: auto; color: #555; }
.pvx-foot { display: flex; justify-content: space-between; gap: 8mm; font-size: 9px; color: #555; margin-top: auto; padding-top: 1mm; }
`;
const PVA_PRINT_CSS = `
.pv .pva-wrap { margin: 2mm 0; }
.pv table.pva { font-size: 9.5px; } .pv table.pva thead th { font-size: 9px; }
.pv table.pva col.pva-k-desc { width: 60mm; }
.pv .pv-note { font-size: 9.5px; color: #444; margin: 1mm 0 2mm; }
.pv .pv-chart { border: 1px solid #C9CED6; padding: 2mm 3mm; margin-top: 2mm; break-inside: avoid; }
.pv .pv-chart-h { font-weight: 700; font-size: 11.5px; margin-bottom: 1mm; }
.pv .pv-chart svg { width: 100%; height: auto; max-height: 105mm; display: block; }
.pv .pv-info td b.pv-act { color: #1D4F91; } .pv .is-bad { color: #B42318; } .pv .is-ok { color: #1E6B43; }
.pv .kr-f { margin-top: auto; display: flex; justify-content: space-between; gap: 8mm; font-size: 9px; color: #555; border-top: 1px solid #C9CED6; padding-top: 1.5mm; }
`;
const BUILD = { pva: formPva, sub: formSub, material: formMaterial, daily: formDailyAll, cdaily: formCDaily, weekly: formWeekly, meeting: formMeeting, instruction: formInstruction, accel: formAccel,
  plan: formPlan, safety: formSafety, pay: formPay, engineer: formEngineer, kreport: formKReport };
// 1.0.29 บันทึก (หัวบันทึก จาก/เรียน/เรื่อง/วันที่) — PT-F03 PT-F06 PT-F10
const MEMO_CSS = `
.sheet.memo { padding: 15mm 17mm 14mm 22mm; font-size: 15px; line-height: 1.6; }
.mm-org { text-align: center; font-weight: 700; font-size: 17.5px; }
.mm-kind { text-align: center; text-decoration: underline; font-weight: 600; margin: 1mm 0 2mm; }
table.mm-head { width: 100%; border-collapse: collapse; border-bottom: 2px solid #000; margin-bottom: 5mm; }
table.mm-head td { vertical-align: top; padding: 0 3mm 2.5mm 0; }
table.mm-head td.mm-r { width: 46%; border-left: 1px solid #000; padding-left: 4mm; }
.mm-row { display: flex; gap: 2mm; align-items: baseline; }
.mm-row > .f, .mm-row > .fd { flex: 1; min-width: 0; }
.mm-k { font-weight: 700; flex: none; }
.mm-to { padding-left: 2.6em; margin-top: 2mm; }
.mm-para { text-indent: 2.6em; margin: 0 0 2mm; text-align: left; min-height: 1.6em; }
.mm-lead2 { margin: 5mm 0 0 2.6em; }
table.wk-t { width: 94%; margin: 3mm auto 4mm; border-collapse: collapse; table-layout: fixed; font-size: 13.5px; line-height: 1.35; page-break-inside: auto; }
table.wk-t th, table.wk-t td { border: 1px solid #000; padding: 1.2mm 2mm; vertical-align: middle; }
table.wk-t th { font-weight: 700; text-align: center; }
table.wk-t tr { page-break-inside: avoid; }
table.wk-t td.c, table.wk-t td.v { text-align: center; }
table.wk-t td.v.red, .mm-sum .red { color: #C00000; }
table.wk-t tr.grp td:nth-child(2), table.wk-t tr.tot td { font-weight: 700; }
.mm-sum { display: grid; grid-template-columns: auto auto 1fr; gap: 0 4mm; font-weight: 700; font-size: 16px; margin: 4mm 0 5mm; }
.mm-h { font-weight: 700; text-decoration: underline; margin: 4mm 0 1mm; }
.mm-sec { display: grid; grid-template-columns: 8.5em 1fr; gap: 3mm; align-items: baseline; margin: 2mm 0; }
.mm-sec .mm-h { margin: 0; }
ol.mm-list { margin: 1mm 0 0 2.2em; padding-left: 1.4em; }
ol.mm-list li { margin-bottom: .6mm; }
.mm-l { min-height: 1.55em; }
.mm-signs { display: flex; justify-content: space-between; gap: 8mm; align-items: flex-start; }
.mm-sign { margin: 8mm 0 0 auto; width: 52%; text-align: center; line-height: 2; page-break-inside: avoid; }
.mm-signs .mm-sign { margin-left: 0; }
.mm-ack { margin: 8mm 0 0; width: 44%; text-align: center; line-height: 2; page-break-inside: avoid; }
.mm-sgl { display: flex; gap: 2mm; align-items: flex-end; justify-content: center; padding: 0 6mm; }
.mm-sgl .sg.sg-in { height: 1.5em; }
.mm-lead { margin-bottom: 3mm; }
.sheet.memo footer.ff { border-top: 0; justify-content: flex-end; color: #777; }
@media print { .sheet.memo { padding: 0 4mm 0 8mm; } }
`;
// แผ่น S-Curve แนวนอนในรายงานประจำสัปดาห์ (หน้าอื่นแนวตั้ง) — ใช้ @page ชื่อ wkland
const WK_LAND_CSS = ANNEX_CSS.replace(/@page \{[^}]*\}/, '@page wkland { size: A4 landscape; margin: 0; }').split('body.annex .sheet').join('.sheet.wk-land') + `
.sheet.wk-land { page: wkland; }
@media print { .sheet.wk-land { break-before: page; } }
`;
const PHOTO2_CSS = `
.sheet.ph2 { padding: 14mm 18mm; font-size: 14.5px; }
.ph2-t { text-align: center; font-weight: 700; text-decoration: underline; font-size: 16px; margin-bottom: 4mm; }
.ph2-cell { position: relative; width: 78%; height: 108mm; margin: 0 auto; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.ph2-cell img { max-width: 100%; max-height: 108mm; object-fit: contain; display: block; }
.ph2-cell:not(.has-img) { border: 1px dashed #9AA4B2; }
.ph2-cap { text-align: center; margin: 3mm auto 7mm; width: 78%; min-height: 1.5em; }
@media print { .sheet.ph2 { padding: 0; } .ph2-cell:not(.has-img) { border: 0; } }
`;
const EXTRA_CSS = { pva: ANNEX_CSS + PVX_CSS, weekly: MEMO_CSS + WK_LAND_CSS + PVX_CSS + PHOTO_CSS + PHOTO2_CSS, instruction: MEMO_CSS, accel: MEMO_CSS, kreport: K_CSS, sub: SUB_CSS, cdaily: CDAILY_CSS + PHOTO_CSS, daily: PHOTO_CSS, plan: ANNEX_CSS, safety: ANNEX_CSS, pay: ANNEX_CSS, engineer: ANNEX_CSS.replace(/@page \{[^}]*\}/, '@page { size: A4; margin: 0; }') };

/** คีย์จำร่างที่กรอก: แบบฟอร์ม + โครงการ + เรื่อง/รายงาน/วันที่ (รายงานประจำสัปดาห์: สัปดาห์ที่) */
function draftKey(kind, ctx) {
  const rec = ctx.sub?.id || ctx.daily?.id || ctx.m?.id || (kind === 'weekly' && ctx.week ? `w${ctx.week}` : '')
    || (kind === 'pay' ? `i${ctx.annex ? payCalc(ctx.annex).k : +ctx.inst || currentInstallment(ctx.p, ctx.today || todayTh()) || 0}` : '')
    || (kind === 'plan' || kind === 'safety' || kind === 'engineer' || kind === 'kreport' ? 'main' : '') || ctx.date || ctx.to || 'blank';
  // 1.0.16 สำเนาใช้ภายนอก (ctx.copy) จำร่างแยกจากฉบับของโครงการ
  return `${kind}|${ctx.p?.id || '-'}|${rec}${ctx.copy ? '|x' : ''}`;
}
const HINT = 'คลิกช่องสีฟ้าอ่อนเพื่อพิมพ์ · Enter = ช่องถัดไป · คลิกวันที่เพื่อเลือกจากปฏิทิน · คลิกช่องลงชื่อเพื่อเซ็น · ที่กรอกจำไว้ในเครื่องนี้';
// ปฏิทิน ลายมือชื่อ คำแนะนำ (หน้าต่างแบบฟอร์ม — แสดงบนจอเท่านั้น)
const EDIT_CSS = `
.ptcal, .ptsig, .ptsug { position: fixed; z-index: 50; background: #fff; color: #111; border: 1px solid #C9D3E3; border-radius: 6px; box-shadow: 0 8px 28px rgba(15,27,45,.22); font-family: Tahoma, 'Sarabun', sans-serif; font-size: 13px; line-height: 1.4; }
.ptcal { width: 280px; padding: 8px; }
.ptcal-h { display: flex; gap: 4px; align-items: center; margin-bottom: 6px; }
.ptcal-h select { flex: 1; min-width: 0; font: inherit; padding: 4px 2px; border: 1px solid #C9D3E3; border-radius: 4px; background: #fff; }
.ptcal-h button, .ptcal-f button { font: inherit; border: 1px solid #C9D3E3; background: #fff; border-radius: 4px; cursor: pointer; padding: 4px 9px; color: #1D4F91; }
.ptcal-g { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
.ptcal-wd { text-align: center; font-size: 11.5px; color: #5B6577; padding: 2px 0; }
.ptcal-g button { font: inherit; border: 0; background: transparent; border-radius: 4px; height: 32px; cursor: pointer; color: #111; }
.ptcal-g button:hover { background: #EEF4FC; }
.ptcal-g button.is-today { box-shadow: inset 0 0 0 1px #1D4F91; }
.ptcal-g button.is-sel { background: #1D4F91; color: #fff; }
.ptcal button:focus-visible, .ptcal select:focus-visible, .ptsig button:focus-visible { outline: 2px solid #F2A900; outline-offset: 1px; }
.ptcal-f { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
.ptsig { width: 270px; padding: 8px; display: grid; gap: 6px; }
.ptsig-h { font-weight: 700; color: #1D4F91; }
.ptsig button { font: inherit; text-align: left; padding: 7px 10px; border: 1px solid #C9D3E3; background: #fff; border-radius: 4px; cursor: pointer; color: #111; }
.ptsig button:hover { background: #EEF4FC; }
.ptsig-saved { display: flex !important; align-items: center; gap: 8px; } .ptsig-saved img { height: 28px; max-width: 110px; object-fit: contain; }
.ptsig-rem { font-size: 12px; display: flex; gap: 6px; align-items: flex-start; }
.ptsig-tip { margin: 0; font-size: 11.5px; color: #5B6577; }
.ptsig .ptsig-forget { color: #B42318; font-size: 12px; }
.ptsug { list-style: none; margin: 0; padding: 4px; max-height: 240px; overflow: auto; }
.ptsug li { padding: 6px 8px; border-radius: 4px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ptsug li:hover, .ptsug li.is-on { background: #EEF4FC; }
/* ลายมือชื่อ: รูปวางทับเส้นลงชื่อ */
.sg { position: relative; display: block; width: 100%; height: 100%; min-height: 1.1em; cursor: pointer; }
.sg-img { position: absolute; left: 50%; bottom: -2mm; transform: translateX(-50%); max-height: 15mm; max-width: 120%; pointer-events: none; }
.sg.sg-in { display: inline-block; flex: 1; min-width: 30mm; height: 1.3em; border-bottom: 1px dotted #000; }
.sg.sg-in .sg-img { max-height: 10mm; bottom: -1mm; }
.sg.sg-big { height: 46px; }
.sig-chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; background: #fff; color: #1D4F91; border-radius: 3px; cursor: grab; font-weight: 600; }
.sig-chip img { height: 22px; max-width: 70px; object-fit: contain; }
.bar select { font: inherit; padding: 5px 6px; border-radius: 3px; border: 0; max-width: 260px; }
svg.scurve { width: 100%; height: auto; display: block; }
@media screen {
  body.ed .sg:not(.has)::after { content: '✎ คลิกเพื่อลงชื่อ'; position: absolute; left: 0; right: 0; bottom: 1px; text-align: center; font-size: 11px; color: #7A8496; font-family: Tahoma, sans-serif; white-space: nowrap; }
  body.ed .sg:hover, body.ed .sg.is-over, body.ed .sg:focus { background: rgba(29,79,145,.08); outline: none; }
  body.preview .sg::after { content: none !important; }
  [data-photo].is-over { outline: 2px dashed #1D4F91; outline-offset: -2px; }
}
@media print { .ptcal, .ptsig, .ptsug, .sig-chip { display: none !important; } .sg.sg-in { border-bottom-style: dotted; } }
`;

/** หน้า + ข้อมูลประกอบของแบบฟอร์ม */
function renderPages(kind, ctx) {
  const f = FORMS[kind];
  const out = BUILD[kind](ctx);
  const pages = (Array.isArray(out) ? out : [{ cls: kind === 'instruction' || kind === 'accel' ? 'memo' : '', html: out }]); // 1.0.29 บันทึก (หัวบันทึก)
  // แบบฟอร์มทางการที่ข้อมูลยาวเกิน 1 หน้า → ให้ขึ้นหน้าใหม่ได้ (ปกติพอดี A4 หน้าเดียวเหมือนต้นฉบับ)
  const long = f.official && (pages[0].html.match(/<tr/g) || []).length > 60;
  let dateKey = ctx.sub ? isoTh(ctx.sub.submittedAt) : ctx.daily?.date || ctx.date || ctx.to || ctx.today;
  if (kind === 'weekly' && ctx.p?.startDate) {
    const wk = ctx.week || weekNo(ctx.p, ctx.to || ctx.today);
    if (wk) dateKey = `สัปดาห์ที่ ${wk}`;
  }
  if (kind === 'pay') { const k = ctx.annex ? payCalc(ctx.annex).k : installmentPlan(ctx.p).length ? (+ctx.inst || currentInstallment(ctx.p, ctx.today)) : 0; dateKey = k ? `งวดที่ ${k}` : ''; }
  if (kind === 'plan' || kind === 'safety' || kind === 'engineer') dateKey = '';
  if (kind === 'kreport') dateKey = ctx.today ? fmtDate(ctx.today, 'med') : '';
  if (kind === 'pva') dateKey = `ณ ${fmtDate(ctx.date || ctx.today, 'med')}`;
  const title = `${f.short || f.code} ${f.title}${ctx.p ? ` ${ctx.p.code || ctx.p.name}` : ''} ${dateKey || ''}`.trim();
  const sheets = pages.map((pg) => `<div class="sheet${pg.cls ? ` ${pg.cls}` : ''}${f.land ? ' land' : ''}">${pg.html}</div>`).join('');
  return { f, pages, long, title, sheets, key: draftKey(kind, ctx) };
}

/** HTML ของแบบฟอร์ม (ใช้ทดสอบและพิมพ์) — editor/annotate = URL ของสคริปต์กรอกแบบฟอร์ม */
const SRC_NOTE = {
  linked: 'ฉบับเดียวกับรายงานในโครงการ — แก้ข้อมูลที่หน้ารายงานประจำวัน แบบฟอร์มทุกหน้าจะเปลี่ยนตาม',
  copy: 'สำเนาสำหรับใช้ภายนอก — แก้ได้อิสระ ไม่บันทึกกลับเข้าโครงการ',
  header: 'แบบเปล่า มีหัวกระดาษของโครงการ',
};
export function formHtml(kind, ctx = {}, { inline = false, editor = '', annotate = '', saveDoc = false, preview = false } = {}) {
  if (!FORMS[kind]) throw new Error(`ไม่รู้จักแบบฟอร์ม ${kind}`);
  ctx = { today: todayTh(), ...ctx };
  const { f, long, title, sheets, key } = renderPages(kind, ctx);
  const cls = [f.official ? 'official' : '', long ? 'of-long' : '', preview ? 'preview inline-pv' : '', (f.land && !f.report) || kind === 'pva' ? 'annex' : '', f.report && kind !== 'pva' ? 'kr-doc' : '', kind === 'engineer' ? 'annex-p' : ''].filter(Boolean).join(' ');
  const src = SRC_NOTE[ctx.src] ? `<span class="bar-src" data-src="${e(ctx.src)}">${e(SRC_NOTE[ctx.src])}</span>` : '';
  const fallback = inline ? `<script>if(document.body.getAttribute('data-ed')!=='1'){document.querySelector('[data-pt="print"]').onclick=function(){window.print()};document.querySelector('[data-pt="close"]').onclick=function(){window.close()};}</script>` : '';
  // รายงานประจำสัปดาห์: เลือกสัปดาห์ที่ในแถบด้านบน (ดึงข้อมูลสัปดาห์นั้นจากรายงานประจำวันใหม่)
  const weeks = kind === 'weekly' && ctx.p ? weekOptions(ctx.p, ctx.today) : [];
  const curWeek = kind === 'weekly' && ctx.p?.startDate ? (ctx.week || weekNo(ctx.p, ctx.to || ctx.today)) : null;
  // 1.0.17 ใบส่งงวดงาน: เลือกงวดที่บนแถบด้านบน
  const pc = kind === 'pay' && ctx.annex ? payCalc(ctx.annex) : null;
  const insts = pc ? pc.rows : kind === 'pay' && ctx.p ? installmentPlan(ctx.p) : [];
  const curInst = pc ? pc.k : insts.length ? (+ctx.inst || currentInstallment(ctx.p, ctx.today)) : 0;
  const instSel = insts.length ? `<label class="bar-week"><span class="sr">เลือกงวดที่</span><select data-pt="inst" aria-label="เลือกงวดที่">${insts.map((x) => `<option value="${x.no}" ${x.no === curInst ? 'selected' : ''}>งวดที่ ${x.no}${x.desc ? ` — ${e(x.desc.slice(0, 40))}` : ''}</option>`).join('')}</select></label>` : '';
  const weekSel = weeks.length ? `<label class="bar-week"><span class="sr">เลือกสัปดาห์</span><select data-pt="week" aria-label="เลือกสัปดาห์ที่">${weeks.map((w) => `<option value="${w.week}" ${w.week === curWeek ? 'selected' : ''}>${e(w.label)}</option>`).join('')}</select></label>` : '';
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>${e(title)}</title><style>${CSS}${f.official ? OFFICIAL_CSS : ''}${EXTRA_CSS[kind] || ''}${EDIT_CSS}</style></head>
  <body${cls ? ` class="${cls}"` : ''}${long ? ' data-long="1"' : ''} data-form="${kind}" data-key="${e(key)}" data-sig="${e(sigKey())}"${sigSession() ? ' data-priv="session"' : ''}><div class="bar" role="toolbar" aria-label="แบบฟอร์ม"><button type="button" data-pt="print">บันทึก PDF / พิมพ์</button><button type="button" class="ghost" data-pt="preview" aria-pressed="false">ดูแบบพิมพ์</button>${saveDoc ? '<button type="button" data-pt="savedoc" title="เก็บหน้าที่กรอกและลงชื่อแล้วเป็นไฟล์ PDF ในแท็บเอกสารของโครงการ">บันทึกเข้าเอกสาร</button>' : ''}<button type="button" class="ghost" data-pt="reset" hidden>ล้างที่กรอก</button><button type="button" class="ghost" data-pt="close">ปิด</button>${weekSel}${instSel}${src}<span class="bar-msg" data-pt="msg" role="status">${e(f.code)} · ${ctx.p ? 'กรอกข้อมูลจากระบบแล้ว ตรวจทานและแก้ได้ก่อนพิมพ์' : 'แบบเปล่า'} — ${HINT}${f.official ? ' · ตอนพิมพ์ตั้งระยะขอบกระดาษเป็น "ไม่มี"' : ''}</span></div>
  <div class="sheets">${sheets}</div>
  ${annotate ? `<script src="${e(annotate)}"></script>` : ''}${editor ? `<script src="${e(editor)}"></script>` : ''}${fallback}<link rel="stylesheet" href="${FONTS_URL}"></body></html>`;
}

/** รูปภาพในรายงานประจำวัน → ช่องภาพประกอบตามลำดับ (ลำดับเดียวกับ files ของรายงาน) */
export function dailyPhotos(dy) {
  return (dy?.files || []).map((id, i) => [i, store.data.files.find((f) => f.id === id)])
    .filter(([, f]) => f && (/^image\//.test(f.mime || '') || /\.(jpe?g|png|gif|webp|heic)$/i.test(f.name || '')));
}

/** เปิดแบบฟอร์มในแท็บใหม่ (ถ้าเบราว์เซอร์กันหน้าต่างใหม่ จะดาวน์โหลดเป็นไฟล์ .html แทน) */
export function openForm(kind, ctx = {}) {
  // 1.0.17 ป้ายโครงการไม่ใช่หน้าแบบฟอร์ม — เปิดหน้าต่างทำป้ายแทน
  if (FORMS[kind]?.maker) { import('./sign.js').then((m) => m.openSignMaker(ctx.p || null)); return null; }
  // 1.0.19 แบบผนวกแผนงาน/ความปลอดภัย/งวดงาน — เปิดตัวช่วยกรอกก่อน (ปุ่มพิมพ์ในตัวช่วยกรอกส่ง ctx.annex กลับมา)
  if (FORMS[kind]?.editor && !ctx.annex) { import('./annex.js').then((m) => m.openAnnex(kind, ctx)); return null; }
  // 1.0.29 แบบฟอร์มที่ผู้ควบคุมงานออก: คนนอกแผนก (รวมผู้รับจ้าง) เปิดไม่ได้
  if (FORMS[kind]?.staff && !R.canUseStaffForms(store.me, ctx.p || null)) {
    toast(ctx.p ? 'แบบฟอร์มนี้ใช้ได้เฉพาะคนในแผนก และเจ้าของโครงการ/ผู้ควบคุมงานของโครงการนี้' : 'แบบฟอร์มนี้ใช้ได้เฉพาะคนในแผนก', 'bad', 6000);
    return null;
  }
  ctx = { today: todayTh(), ...ctx };
  const editor = new URL(`assets/js/form-editor.js?v=${APP_VERSION}`, location.href).href;
  const annotate = new URL(`assets/js/annotate.js?v=${APP_VERSION}`, location.href).href;
  const w = window.open('', '_blank');
  if (!w) {
    download(`${(FORMS[kind].short || FORMS[kind].code).replace(/[^A-Za-z0-9-]/g, '-')}${ctx.p ? `-${ctx.p.code || 'project'}` : ''}.html`, formHtml(kind, ctx, { inline: true, editor, annotate }), 'text/html;charset=utf-8');
    return null;
  }
  // คำแนะนำในช่องกรอก (คำของหน่วยงาน + คำที่โครงการใช้ครบ 3 วัน) และสร้างหน้าสัปดาห์อื่น — หน้าต่างแบบฟอร์มเรียกใช้
  try { w.ptSug = allSuggestions(ctx.p?.id); } catch { /* ไม่มีคำแนะนำก็กรอกได้ */ }
  if (kind === 'pay') {
    w.ptRebuild = ({ inst } = {}) => {
      const r = renderPages(kind, { ...ctx, inst: +inst || null, annex: ctx.annex ? { ...ctx.annex, cur: +inst || ctx.annex.cur } : undefined });
      return { html: r.sheets, key: r.key, title: r.title, msg: `งวดที่ ${inst} — ราคาต่องวด ยอดสะสม และผลงานครั้งนี้ตามตารางงวดงานของโครงการ` };
    };
  }
  if (kind === 'weekly') {
    w.ptRebuild = ({ week } = {}) => {
      const r = renderPages(kind, { ...ctx, week: +week || null, to: null });
      // 1.0.29 รูปดำเนินงานของสัปดาห์ที่เลือก (ใส่ให้หลังเปลี่ยนสัปดาห์)
      const rg = weekRange(ctx.p, +week || null, ctx.today);
      photos = weekPhotoList(ctx.p, rg.from, rg.to).map((x, i) => [i, x.f]);
      return { html: r.sheets, key: r.key, title: r.title, msg: `สัปดาห์ที่ ${week} — ดึงข้อมูลจากรายงานประจำวันและความคืบหน้าแล้ว` };
    };
  }
  // 1.0.15 ปุ่ม "บันทึกเข้าเอกสาร" (แบบฟอร์มที่เปิดจากรายงานประจำวัน) — ctx.saveDoc(w, onProgress) สร้างไฟล์ PDF จากหน้าที่กรอก/ลงชื่อ
  const saveDoc = typeof ctx.saveDoc === 'function';
  if (saveDoc) w.ptSaveDoc = (onProgress) => ctx.saveDoc(w, onProgress);
  w.document.open();
  w.document.write(formHtml(kind, ctx, { editor, annotate, saveDoc }));
  w.document.close();
  // ปุ่มพิมพ์/ปิดสำรอง — ใช้เมื่อสคริปต์กรอกแบบฟอร์มยังโหลดไม่เสร็จหรือโหลดไม่ได้ (ถ้าโหลดแล้ว สคริปต์นั้นจัดการเอง)
  const doc0 = w.document;
  const fb = (act) => () => { if (doc0.body?.getAttribute('data-ed') !== '1') act(); };
  doc0.querySelector('[data-pt="print"]')?.addEventListener('click', fb(() => w.print()));
  doc0.querySelector('[data-pt="close"]')?.addEventListener('click', fb(() => w.close()));
  doc0.querySelector('[data-pt="savedoc"]')?.addEventListener('click', fb(async () => {
    const m = doc0.querySelector('[data-pt="msg"]');
    try { const rec = await w.ptSaveDoc((t) => { if (m) m.textContent = `${t}…`; }); if (m) m.textContent = `บันทึกไฟล์ "${rec?.name || 'PDF'}" ในแท็บเอกสารแล้ว`; } catch (e) { if (m) m.textContent = `บันทึกเข้าเอกสารไม่สำเร็จ: ${e.message}`; }
  }));
  let photos = kind === 'cdaily' || kind === 'daily' ? dailyPhotos(ctx.daily) : [];
  if (kind === 'weekly' && ctx.p) {
    const t0 = ctx.to || ctx.today;
    const rg = weekRange(ctx.p, ctx.week || (ctx.p.startDate ? weekNo(ctx.p, t0) : null), t0);
    photos = weekPhotoList(ctx.p, rg.from, rg.to).map((x, i) => [i, x.f]);
  }
  // 1.0.21 รูปจากระบบ: ดึงเนื้อรูปผ่านระบบแล้วย่อเป็น data URL (รูปย่อของ Google Drive ไม่ขึ้นในหน้าต่างนี้ถ้าเบราว์เซอร์กันคุกกี้/ไม่ได้ล็อกอินบัญชีเจ้าของไฟล์)
  const fillPhotos = () => photos.forEach(async ([i, f]) => {
    const cell = () => w.document.querySelectorAll('.sheets [data-photo]')[i];
    const hint = (t) => { const h = cell()?.querySelector('.ph-hint'); if (h) { if (!h.dataset.orig) h.dataset.orig = h.textContent; h.textContent = t || h.dataset.orig; } };
    if (cell() && !cell().classList.contains('has-img')) hint('กำลังโหลดรูปจากระบบ…');
    try {
      const u = await store.photoSrc(f, { max: 1600 });
      if (w.closed) return;
      if (u && w.ptForm) { w.ptForm.setPhoto(i, u); hint(''); } else hint('โหลดรูปไม่ได้ — คลิกเพื่อเลือกรูป หรือลากรูปมาวาง');
    } catch { if (!w.closed) hint('โหลดรูปไม่ได้ — คลิกเพื่อเลือกรูป หรือลากรูปมาวาง'); }
  });
  let done = false;
  const ready = () => {
    if (done || w.closed) return;
    if (w.document.body?.getAttribute('data-ed') !== '1') return;
    done = true;
    fillPhotos();
    w.addEventListener('pt-form-reset', fillPhotos);
  };
  w.addEventListener('load', ready);
  w.addEventListener('pt-form-ready', ready);
  // บางเบราว์เซอร์ไม่ส่ง load ให้หน้าที่เขียนด้วย document.write — ตรวจซ้ำเมื่อสคริปต์พร้อมแล้ว
  setTimeout(ready, 6000);
  return w;
}
