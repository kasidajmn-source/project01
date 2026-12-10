// ค่าเริ่มต้นของระบบ — แก้ไขได้จากหน้า "ตั้งค่า" ในแอป

export const APP_VERSION = '1.0.23';

/** หมวดในคลังเอกสารสำหรับไฟล์แนบของเรื่องขออนุมัติ */
export const SUB_FILE_CATEGORY = 'เอกสารแนบเรื่องขออนุมัติ';

export const DEFAULT_DOC_CATEGORIES = [
  'สัญญาและเอกสารจัดจ้าง',
  'แบบก่อสร้าง',
  'BOQ / ปร.4 / ปร.5',
  'รายงานประจำวัน/สัปดาห์',
  'รูปถ่ายความคืบหน้า',
  'หนังสือ/บันทึกข้อความ',
  'ผลทดสอบวัสดุ',
  'เอกสารตรวจรับงาน',
  'เอกสารเบิกจ่าย',
  'อื่นๆ',
];

export const DEFAULT_PROJECT_TYPES = [
  'อาคาร',
  'ถนน/ลานจอด',
  'ระบบสาธารณูปโภค',
  'งานโครงสร้างพิเศษ',
  'งานซ่อมแซม/ปรับปรุง',
  'อื่นๆ',
];

export const PROJECT_STATUS = {
  planning: 'เตรียมการ',
  active: 'กำลังดำเนินการ',
  paused: 'หยุดชั่วคราว',
  done: 'แล้วเสร็จ',
  cancelled: 'ยกเลิก',
};

export const DEFAULT_SETTINGS = {
  orgName: '',
  projectTypes: DEFAULT_PROJECT_TYPES,
  docCategories: DEFAULT_DOC_CATEGORIES,
  watchThreshold: 2,   // ต่างจากแผนเกินกี่ % ถือว่า "เฝ้าระวัง"
  behindThreshold: 5,  // ต่างจากแผนเกินกี่ % ถือว่า "ล่าช้ากว่าแผน"
  staleDays: 14,       // ไม่ได้อัปเดตเกินกี่วันให้แจ้งเตือน
  // ---------- ผู้ใช้และสิทธิ์ (1.0.1) ----------
  admins: '',          // อีเมลผู้ดูแลระบบ (คั่นด้วยจุลภาค) — ดูและแก้ได้ทุกโครงการ เปลี่ยนการตั้งค่ากลางได้
  executives: '',
  deptMembers: '',     // สมาชิกแผนก — อ่านความเคลื่อนไหว/ห้องสนทนาทุกโครงการ คุยในห้องแผนก
  projectCreators: '', // อีเมลหรือโดเมน (@egat.co.th) ที่สร้างโครงการได้ — เว้นว่าง = ทุกคนที่เข้าระบบได้
  slaWarnDays: 7,      // เรื่องค้างพิจารณาเกินกี่วัน = สีเหลือง
  slaLateDays: 14,     // เรื่องค้างพิจารณาเกินกี่วัน = สีแดง
  appUrl: '',          // ลิงก์ของเว็บที่ใส่ในอีเมล (เว้นว่าง = ใช้ที่อยู่ปัจจุบัน)
  spMail: false,       // SharePoint: ส่งอีเมลแจ้งเตือนจากบัญชีผู้ใช้ผ่าน Microsoft Graph
  // ---------- อีเมลอัตโนมัติ (1.0.5) ----------
  autoReminders: true, // เตือนงานค้างทุกวัน
  reportDaily: true,   // รายงานประจำวัน
  reportWeekly: true,  // รายงานประจำสัปดาห์
  reportMonthly: true, // รายงานความคืบหน้าประจำเดือน
  reminderHour: 8,     // เวลาเตือนงานค้าง / รายงานประจำเดือน
  reportHour: 17,      // เวลารายงานประจำวัน/สัปดาห์
  reportWeekday: 5,    // วันส่งรายงานประจำสัปดาห์ (0 = อาทิตย์ … 5 = ศุกร์)
  reportMonthlyTo: '', // ผู้รับรายงานประจำเดือนเพิ่มเติม
  clientAutoSend: false, // Microsoft 365: ส่งตามรอบเมื่อผู้ดูแลระบบเปิดแอป
};

export const PHOTO_CATEGORY_HINT = 'รูป';

export function newProject(settings) {
  return {
    id: '',
    code: '',
    name: '',
    type: settings.projectTypes[0] || '',
    tags: [],
    status: 'active',
    owner: '',
    manager: '',
    contractor: '',
    contractNo: '',
    location: '',
    orgSection: '', orgDivision: '', orgDept: '', pmOrder: '', contractorRep: '', // 1.0.12 หัวแบบฟอร์ม กฟผ. (FM-001/FM-002)
    contractDate: '', // 1.0.13 วันที่ลงนามสัญญา (PT-F01 หนังสือขออนุมัติ · PT-F07)
    startDate: '',
    endDate: '',
    countStart: true, // 1.0.20 นับวันเริ่มสัญญาเป็นวันที่ 1 (false = เริ่มนับถัดจากวันเริ่ม · โครงการก่อน 1.0.20 ไม่มีค่านี้ = false)
    contractValue: '',
    description: '',
    progressMethod: 'boq_value',
    priceBasis: 'total',
    allowOver: false,
    planMode: 'scurve',
    planPoints: [],
    docCategories: [...settings.docCategories],
    folderId: '',
    folderUrl: '',
    ownerEmail: '',
    ownerName: '',
    members: [],
  };
}
