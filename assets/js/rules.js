/*
 * กฎกลางของระบบ: บทบาท สิทธิ์ ขั้นตอนอนุมัติ การแจ้งเตือน และรูปแบบอีเมล
 * ไฟล์นี้ใช้ร่วมกัน 2 ที่ (แก้ที่เดียวแล้วคัดลอกให้ตรงกัน):
 *   1) หน้าเว็บ  — โหลดผ่าน <script src="assets/js/rules.js"> ใช้งานผ่าน globalThis.PTRules
 *   2) Apps Script — ส่วนท้ายของ backend/Code.gs (ระหว่างบรรทัด RULES BEGIN / RULES END)
 * เขียนแบบ JavaScript ทั่วไป (ไม่ใช้ import/export) เพื่อให้รันได้ทั้งสองที่
 */
(function (root) {
  'use strict';

  var DAY = 864e5;

  var ROLES = {
    owner: { label: 'เจ้าของโครงการ', desc: 'ผู้สร้างโครงการ ทำได้ทุกอย่าง และเป็นผู้เดียวที่แต่งตั้งหรือถอดถอนสมาชิกได้' },
    supervisor: { label: 'ผู้ควบคุมงาน', desc: 'ตรวจสอบและอนุมัติเอกสารของผู้รับจ้าง บันทึกความคืบหน้า ดูแล BOQ และแผนงาน' },
    committee: { label: 'คณะกรรมการตรวจรับ', desc: 'พิจารณาเรื่องที่ต้องผ่านคณะกรรมการ เช่น การส่งมอบงานงวด' },
    contractor: { label: 'ผู้รับจ้าง', desc: 'ส่งเอกสารขออนุมัติ แจ้งปัญหา และติดตามผลการพิจารณา' },
    head: { label: 'หัวหน้า/ผู้บริหาร', desc: 'ดูข้อมูลได้อย่างเดียว รับอีเมลเมื่อมีผลการพิจารณาหรือมีการอัปเดตความคืบหน้า' },
    viewer: { label: 'ผู้ติดตาม', desc: 'ดูข้อมูลได้อย่างเดียว' },
  };
  var MEMBER_ROLES = ['supervisor', 'committee', 'contractor', 'head', 'viewer'];
  // ลำดับในคณะกรรมการ: 1..n = กรรมการลำดับที่ n, 0 = ประธานกรรมการ (พิจารณาเป็นคนสุดท้าย)
  var MAX_SEAT = 9;
  function seatLabel(seat) {
    if (seat == null || seat === '') return '';
    return +seat === 0 ? 'ประธานกรรมการ' : 'กรรมการลำดับที่ ' + (+seat);
  }
  function seatStepLabel(seat) { var l = seatLabel(seat); return /\d$/.test(l) ? l + ' พิจารณา' : l + 'พิจารณา'; }
  /** ลำดับการพิจารณา: กรรมการลำดับ 1, 2, 3 … แล้วจึงประธานกรรมการ */
  function seatOrder(seat) { return +seat === 0 ? 1000 : +seat; }
  // วิธีพิจารณาในแต่ละขั้น
  var STEP_MODES = {
    any: 'คนใดคนหนึ่งในบทบาทนี้พิจารณาได้',
    seq: 'ทุกคนพิจารณาเรียงตามลำดับ (กรรมการลำดับ 1 → 2 → 3 … → ประธานกรรมการ)',
  };
  // เจ้าของโครงการทำหน้าที่ใดในงาน (ใช้หาผู้พิจารณาแต่ละขั้น)
  var OWNER_ACTS = { supervisor: 'ผู้ควบคุมงาน', committee: 'คณะกรรมการตรวจรับ', head: 'หัวหน้า/ผู้บริหาร', none: 'ไม่ร่วมพิจารณา (พิจารณาแทนได้เมื่อจำเป็น)' };

  var PERMS = {
    editProject: 'แก้ไขข้อมูลและตั้งค่าโครงการ',
    editBoq: 'แก้ไข BOQ และแผนงาน',
    recordProgress: 'บันทึกความคืบหน้า',
    uploadDocs: 'อัปโหลด/จัดการคลังเอกสาร',
    submit: 'ส่งเรื่องขออนุมัติ/แจ้งปัญหา',
    approve: 'พิจารณาอนุมัติ/ตีกลับ',
    manageRequired: 'กำหนดรายการเอกสารที่ต้องส่ง',
  };
  var PERM_KEYS = Object.keys(PERMS);

  var DEFAULT_ROLE_PERMS = {
    supervisor: ['editProject', 'editBoq', 'recordProgress', 'uploadDocs', 'submit', 'approve', 'manageRequired'],
    committee: ['submit', 'approve'],
    contractor: ['submit'],
    head: [],
    viewer: [],
  };

  var NOTIFY = {
    all: 'ทุกเรื่องในโครงการ',
    decisions: 'เฉพาะผลการพิจารณาและการอัปเดตความคืบหน้า',
    mine: 'เฉพาะเรื่องที่ตนส่งหรือต้องพิจารณา',
    none: 'ไม่รับอีเมลแจ้งเพื่อทราบ',
  };
  var DEFAULT_NOTIFY = { owner: 'all', supervisor: 'all', committee: 'mine', contractor: 'mine', head: 'decisions', viewer: 'none' };

  // หมวดเรื่องขออนุมัติ และขั้นตอนพิจารณาเริ่มต้น (ปรับได้ในแต่ละโครงการ)
  var DEFAULT_WORKFLOWS = [
    { name: 'ขออนุมัติวัสดุ/อุปกรณ์', steps: [{ role: 'supervisor', days: 7, mode: 'any' }, { role: 'committee', days: 3, mode: 'seq' }] },
    { name: 'ขออนุมัติแบบ (Shop Drawing)', steps: [{ role: 'supervisor', days: 7, mode: 'any' }, { role: 'committee', days: 3, mode: 'seq' }] },
    { name: 'ขออนุมัติแผนงาน/วิธีการทำงาน', steps: [{ role: 'supervisor', days: 7, mode: 'any' }, { role: 'committee', days: 3, mode: 'seq' }] },
    { name: 'แจ้งปัญหา/อุปสรรค', steps: [{ role: 'supervisor', days: 3, mode: 'any' }] },
    { name: 'ขอขยายเวลา/เปลี่ยนแปลงงาน', steps: [{ role: 'supervisor', days: 7, mode: 'any' }, { role: 'committee', days: 5, mode: 'seq' }] },
    { name: 'ส่งมอบงาน/ขอตรวจรับงวดงาน', steps: [{ role: 'supervisor', days: 3, mode: 'any' }, { role: 'committee', days: 2, mode: 'seq' }] },
    { name: 'อื่นๆ', steps: [{ role: 'supervisor', days: 7, mode: 'any' }] },
  ];

  // รายการเอกสารที่ผู้รับจ้างต้องส่งตามสัญญา (แม่แบบ ปรับแก้ได้)
  var REQUIRED_TEMPLATE = [
    { title: 'แผนการทำงาน (Work Schedule)', category: 'ขออนุมัติแผนงาน/วิธีการทำงาน', dueType: 'afterStart', dueDays: 15 },
    { title: 'รายชื่อวิศวกรและผู้ควบคุมงานของผู้รับจ้าง พร้อมใบอนุญาต', category: 'อื่นๆ', dueType: 'afterStart', dueDays: 7 },
    { title: 'แผนความปลอดภัยในการทำงาน (Safety Plan)', category: 'ขออนุมัติแผนงาน/วิธีการทำงาน', dueType: 'afterStart', dueDays: 15 },
    { title: 'แบบขยายรายละเอียด (Shop Drawing)', category: 'ขออนุมัติแบบ (Shop Drawing)', dueType: 'afterStart', dueDays: 30 },
    { title: 'รายการวัสดุและผลิตภัณฑ์ที่ใช้ (Material Submittal)', category: 'ขออนุมัติวัสดุ/อุปกรณ์', dueType: 'afterStart', dueDays: 30 },
    { title: 'แบบก่อสร้างจริง (As-built Drawing)', category: 'ส่งมอบงาน/ขอตรวจรับงวดงาน', dueType: 'afterEnd', dueDays: 30 },
  ];

  var DUE_TYPES = {
    afterStart: 'ภายใน {n} วันหลังเริ่มสัญญา',
    beforeEnd: 'ก่อนสิ้นสุดสัญญา {n} วัน',
    afterEnd: 'ภายใน {n} วันหลังสิ้นสุดสัญญา',
    date: 'ภายในวันที่กำหนด',
  };

  var SUB_STATUS = {
    pending: { label: 'รอพิจารณา', tone: 'warn' },
    approved: { label: 'ผ่าน', tone: 'ok' },
    rejected: { label: 'ไม่ผ่าน', tone: 'bad' },
    cancelled: { label: 'ยกเลิก', tone: 'muted' },
  };

  var ACTIONS = {
    submit: 'ส่งเรื่อง',
    resubmit: 'แก้ไขและส่งใหม่',
    approve: 'ผ่าน',
    reject: 'ไม่ผ่าน',
    comment: 'แสดงความเห็น',
    cancel: 'ยกเลิกเรื่อง',
    openVote: 'เปิดโหวต',
    vote: 'โหวต',
    closeVote: 'ปิดโหวต',
    nudge: 'ส่งเตือนผู้พิจารณา', // 1.0.43
  };

  // ---------- ตัวช่วยทั่วไป ----------
  function norm(e) { return String(e || '').trim().toLowerCase(); }
  function uniq(arr) {
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) { var v = norm(arr[i]); if (v && !seen[v]) { seen[v] = 1; out.push(v); } }
    return out;
  }
  function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim()); }
  /** รายการอีเมลหรือโดเมน (เช่น @egat.co.th) */
  function listHas(list, email) {
    var e = norm(email);
    if (!e) return false;
    var items = Array.isArray(list) ? list : String(list || '').split(/[\s,;]+/);
    for (var i = 0; i < items.length; i++) {
      var x = norm(items[i]);
      if (!x) continue;
      if (x.charAt(0) === '@' ? e.slice(-x.length) === x : e === x) return true;
    }
    return false;
  }
  function parseList(v) {
    return (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(norm).filter(Boolean);
  }
  function pad3(n) { var s = String(n); while (s.length < 3) s = '0' + s; return s; }
  function subNo(sub) { return '#' + pad3(sub.no || 0); }
  function toDate(iso) {
    if (!iso) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(iso);
  }
  function isoDate(d) {
    var z = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
  }
  function addDaysIso(iso, n) { var d = toDate(iso); d.setDate(d.getDate() + n); return isoDate(d); }
  function daysBetween(a, b) { return Math.round((toDate(b) - toDate(a)) / DAY); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  /** ตัดข้อความยาวเกิน (กันข้อมูลล้นช่องของ Google Sheet ที่เก็บได้ราว 50,000 ตัวอักษร) */
  var MAX_TITLE = 200, MAX_DETAIL = 8000, MAX_COMMENT = 3000;
  function cut(s, n) { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n) : s; }

  // ---------- 1.0.16 ข้อความที่พิมพ์ผิดแป้น (ลืมสลับภาษา) ----------
  // แป้นเกษมณี: อักษรไทย → ปุ่มภาษาอังกฤษตำแหน่งเดียวกัน (ไม่กด Shift / กด Shift)
  var TH_KEYS = 'ๅ/-ภถุึคตจขชๆไำพะัีรนยบลฃฟหกดเ้่าสวงผปแอิืทมใฝ';
  var EN_KEYS = '1234567890-=qwertyuiop[]\\asdfghjkl;\'zxcvbnm,./';
  var TH_SHIFT = '+๑๒๓๔ู฿๕๖๗๘๙๐"ฎฑธํ๊ณฯญฐ,ฅฤฆฏโฌ็๋ษศซ.()ฉฮฺ์?ฒฬฦ';
  var EN_SHIFT = '!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"ZXCVBNM<>?';
  /** สระ/วรรณยุกต์ที่ต้องตามหลังพยัญชนะ */
  function thaiMark(ch) { var c = ch.charCodeAt(0); return c === 0x0E31 || (c >= 0x0E34 && c <= 0x0E3A) || (c >= 0x0E47 && c <= 0x0E4E); }
  function thaiCons(ch) { var c = ch.charCodeAt(0); return c >= 0x0E01 && c <= 0x0E2E; }
  /** ข้อความไทยที่สะกดไม่ได้ (สระ/วรรณยุกต์ไม่มีพยัญชนะนำ) — มักเกิดจากพิมพ์ภาษาอังกฤษบนแป้นไทย */
  function looksMistyped(text) {
    var t = String(text || '').trim();
    if (!/[\u0E00-\u0E7F]/.test(t)) return false;
    var prev = '';
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (thaiMark(ch) && !(prev && (thaiCons(prev) || thaiMark(prev)))) return true;
      if (/[เแโใไ]/.test(prev) && !thaiCons(ch)) return true;
      prev = ch;
    }
    return /[เแโใไ]$/.test(t);
  }
  /** แปลงข้อความที่พิมพ์บนแป้นไทยกลับเป็นปุ่มภาษาอังกฤษ (ใช้กับรหัส เช่น รหัสโครงการ) */
  function thaiKeysToEn(text) {
    return String(text || '').split('').map(function (ch) {
      if (!/[\u0E00-\u0E7F]/.test(ch)) return ch; // ตัวอักษรอังกฤษ ตัวเลข และเครื่องหมายเดิมคงไว้
      var i = TH_KEYS.indexOf(ch);
      if (i >= 0) return EN_KEYS.charAt(i);
      i = TH_SHIFT.indexOf(ch);
      return i >= 0 ? EN_SHIFT.charAt(i) : ch;
    }).join('');
  }
  /** ข้อผิดพลาดพร้อมรหัส: forbidden = ไม่มีสิทธิ์, invalid = ข้อมูลไม่ถูกต้อง */
  function fail(msg, code) { var e = new Error(msg); e.code = code; return e; }

  // ---------- สมาชิกและสิทธิ์ ----------
  function seatValue(v) {
    if (v === '' || v == null || !isFinite(+v)) return null;
    var n = Math.round(+v);
    return n >= 0 && n <= MAX_SEAT ? n : null;
  }
  /**
   * สมาชิกทั้งหมดรวมเจ้าของ: [{email, name, role, notify, seat}]
   * seat ใช้กับคณะกรรมการ (และเจ้าของที่ทำหน้าที่กรรมการ) — ผู้ที่ยังไม่ได้กำหนดลำดับ จะได้ลำดับว่างถัดไปตามลำดับในรายชื่อ
   */
  function members(p) {
    var out = [];
    if (p && p.ownerEmail) out.push({ email: norm(p.ownerEmail), name: p.ownerName || '', role: 'owner', notify: p.ownerNotify || 'all', seat: null });
    var ms = (p && p.members) || [];
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i];
      if (!m || !m.email || norm(m.email) === norm(p.ownerEmail)) continue;
      out.push({ email: norm(m.email), name: m.name || '', role: m.role || 'viewer', notify: m.notify || DEFAULT_NOTIFY[m.role] || 'mine', seat: m.role === 'committee' ? seatValue(m.seat) : null });
    }
    // ลำดับกรรมการ
    var ownerCommittee = p && OWNER_ACTS[p.ownerRole] && p.ownerRole === 'committee';
    var taken = {}, j, x;
    for (j = 0; j < out.length; j++) {
      x = out[j];
      if (x.role === 'owner') { if (ownerCommittee) x.seat = seatValue(p.ownerSeat); else continue; }
      if (x.role !== 'committee' && x.role !== 'owner') continue;
      if (x.seat != null) { if (taken[x.seat]) x.seat = null; else taken[x.seat] = 1; }
    }
    for (j = 0; j < out.length; j++) {
      x = out[j];
      var inCommittee = x.role === 'committee' || (x.role === 'owner' && ownerCommittee);
      if (!inCommittee || x.seat != null) continue;
      var s = 0;
      while (taken[s]) s++;
      x.seat = s; taken[s] = 1;
    }
    return out;
  }
  /** คณะกรรมการเรียงตามลำดับพิจารณา (กรรมการลำดับ 1, 2, 3 … ประธานกรรมการเป็นคนสุดท้าย) — เฉพาะผู้มีสิทธิ์พิจารณา ไม่นับ excludeEmail */
  function committeeSeats(p, excludeEmail) {
    var ex = norm(excludeEmail);
    return members(p).filter(function (m) {
      if (m.seat == null || m.email === ex) return false;
      return m.role === 'owner' || permsOf(p, m.role).indexOf('approve') >= 0;
    }).sort(function (a, b) { return seatOrder(a.seat) - seatOrder(b.seat); });
  }
  function seatOf(p, email) {
    var e = norm(email), all = members(p);
    for (var i = 0; i < all.length; i++) if (all[i].email === e) return all[i].seat;
    return null;
  }
  function roleOf(p, email) {
    var e = norm(email);
    if (!p || !e) return null;
    if (norm(p.ownerEmail) === e) return 'owner';
    var ms = p.members || [];
    for (var i = 0; i < ms.length; i++) if (norm(ms[i].email) === e) return ms[i].role || 'viewer';
    return null;
  }
  function memberName(p, email) {
    var e = norm(email);
    var all = members(p);
    for (var i = 0; i < all.length; i++) if (all[i].email === e) return all[i].name || e;
    return e;
  }
  function permsOf(p, role) {
    if (role === 'owner') return PERM_KEYS.slice();
    var custom = p && p.rolePerms && p.rolePerms[role];
    return Array.isArray(custom) ? custom.slice() : (DEFAULT_ROLE_PERMS[role] || []).slice();
  }
  /** เจ้าของโครงการ — โครงการเก่าที่ยังไม่มีเจ้าของ ให้ผู้ดูแลระบบทำหน้าที่แทน */
  function isOwner(p, user) {
    if (!p || !user) return false;
    if (!p.ownerEmail) return !!user.isAdmin;
    return norm(p.ownerEmail) === norm(user.email);
  }
  /** 1.0.31 ผู้สร้างโครงการ (อีเมลที่สร้าง) — ยังลบโครงการได้แม้โอนความเป็นเจ้าของไปแล้ว */
  function isCreator(p, user) {
    return !!(p && user && p.createdByEmail && user.email && norm(p.createdByEmail) === norm(user.email));
  }
  function canView(p, user) {
    if (!p || !user) return false;
    if (closedLocked(p, user)) return false;
    return !!(user.isAdmin || user.isExec || user.isDept || roleOf(p, user.email) || isOwner(p, user));
  }
  /** user = { email, isAdmin, isExec } ; perm = คีย์ใน PERMS หรือ 'view' | 'manageMembers' | 'deleteProject' */
  function can(p, user, perm) {
    if (!p || !user) return false;
    if (perm === 'manageMembers') return isOwner(p, user);
    // 1.0.31 ลบโครงการ (ย้ายเข้าถังขยะ): เจ้าของ · ผู้สร้างโครงการ · ผู้ดูแลระบบ — กู้คืน/ลบถาวรได้เฉพาะผู้ดูแลระบบ
    if (perm === 'deleteProject') return isOwner(p, user) || isCreator(p, user) || !!user.isAdmin;
    if (perm === 'transferOwner') return isOwner(p, user) || !!user.isAdmin;
    if (perm === 'view') return canView(p, user);
    if (closedLocked(p, user)) return false;
    if (isOwner(p, user)) return true;
    var role = roleOf(p, user.email);
    if (!role) return !!user.isAdmin && perm !== 'submit' && perm !== 'approve';
    if (permsOf(p, role).indexOf(perm) >= 0) return true;
    return !!user.isAdmin && perm !== 'submit' && perm !== 'approve';
  }
  /** 1.0.15 ผู้ใช้ใหม่ต้องลงทะเบียนและได้รับอนุมัติก่อน (Google: เปิดเป็นค่าเริ่มต้น) */
  function approvalOn(settings) { return String(settings && settings.accessApproval) === '1'; }
  function canCreateProject(settings, user) {
    if (!user || !user.email) return false;
    if (user.isAdmin) return true;
    // 1.0.24 คนในแผนกสร้างโครงการได้เสมอ (และดูได้ทุกโครงการ) · ผู้ควบคุมงานนอกแผนกทำงานได้เฉพาะโครงการที่ได้รับสิทธิ์
    if (user.isDept || isDept(settings, user)) return true;
    // 1.0.26 ผู้บริหารสร้างโครงการได้ (เป็นเจ้าของโครงการที่สร้าง)
    if (user.isExec || listHas(settings && settings.executives, user.email)) return true;
    var list = parseList(settings && settings.projectCreators);
    // ไม่ได้กำหนดรายชื่อ: เดิม = ทุกคนสร้างได้ · โหมดลงทะเบียน = เฉพาะผู้ดูแลระบบและผู้ควบคุมงานที่ได้รับอนุมัติ
    if (!list.length) return !approvalOn(settings);
    return listHas(list, user.email);
  }

  // ---------- 1.0.15 ลงทะเบียนขอสิทธิ์ ----------
  // by: admin = ผู้ดูแลระบบอนุมัติ · owner = ผู้ควบคุมงานที่สร้างโครงการ (เจ้าของโครงการ) อนุมัติ
  // 1.0.24 คนในแผนก = สร้างโครงการได้และเห็นทุกโครงการ (ผู้ดูแลระบบอนุมัติ)
  //        ผู้ควบคุมงานนอกแผนก = ทำงานเฉพาะโครงการที่ขอเข้าร่วม ไม่เห็นและสร้างโครงการอื่นไม่ได้ (เจ้าของโครงการอนุมัติ)
  var ACCESS_ROLES = {
    dept: { label: 'คนในแผนก', desc: 'สร้างและดูแลโครงการของตนเอง และดูข้อมูลทุกโครงการของแผนก', by: 'admin' },
    supervisor: { label: 'ผู้ควบคุมงาน (นอกแผนก)', desc: 'ควบคุมงานเฉพาะโครงการที่ขอเข้าร่วม — ไม่เห็นโครงการอื่น และสร้างโครงการใหม่ไม่ได้', by: 'owner' },
    exec: { label: 'ผู้บริหาร', desc: 'ดูข้อมูลทุกโครงการ รับรายงานสรุป และสร้างโครงการได้', by: 'admin' },
    contractor: { label: 'ผู้รับจ้าง', desc: 'ส่งเอกสารขออนุมัติ และบันทึก Daily Report & Request ของโครงการ', by: 'owner' },
    committee: { label: 'คณะกรรมการตรวจรับ', desc: 'พิจารณาเรื่องที่ต้องผ่านคณะกรรมการของโครงการ', by: 'owner' },
    head: { label: 'หัวหน้า/ผู้บริหารโครงการ', desc: 'ดูข้อมูลโครงการ รับอีเมลผลการพิจารณา', by: 'owner' },
    viewer: { label: 'ผู้ติดตาม', desc: 'ดูข้อมูลโครงการอย่างเดียว', by: 'owner' },
  };
  var ACCESS_STATUS = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิก' };
  /** ข้อมูลคำขอจากผู้ลงทะเบียน (อีเมลมาจากการยืนยันรหัสเท่านั้น ไม่รับจากแบบฟอร์ม) */
  function cleanAccessRequest(input, email) {
    input = isPlainObj(input) ? input : {};
    // 1.0.26 รับเฉพาะข้อความ/ตัวเลข (ออบเจกต์/อาร์เรย์ = ค่าว่าง)
    var src = {};
    Object.keys(input).forEach(function (k) { var v = input[k]; src[k] = typeof v === 'string' || typeof v === 'number' ? v : ''; });
    input = src;
    var role = ownKey(ACCESS_ROLES, input.role) ? input.role : '';
    if (!role) throw fail('กรุณาเลือกตำแหน่งที่ขอสิทธิ์', 'invalid');
    var o = {
      email: norm(email), role: role,
      name: cut(input.name, 120), org: cut(input.org, 200), phone: cut(String(input.phone || '').replace(/[^\d+\-\s()]/g, ''), 30),
      projectCode: ACCESS_ROLES[role].by === 'owner' ? cut(input.projectCode, 60) : '', note: cut(input.note, 1000),
      projectId: ACCESS_ROLES[role].by === 'owner' && /^[\w-]{1,64}$/.test(String(input.projectId || '')) ? String(input.projectId) : '',
      scope: ACCESS_ROLES[role].by === 'owner' ? cut(input.scope, 200) : '',
    };
    if (!validEmail(o.email)) throw fail('อีเมลไม่ถูกต้อง', 'invalid');
    if (!o.name) throw fail('กรุณาระบุชื่อ-นามสกุล', 'invalid');
    if (ACCESS_ROLES[role].by === 'owner' && !o.projectCode && !o.projectId) throw fail('กรุณาเลือกโครงการที่ขอเข้าร่วม', 'invalid');
    return o;
  }
  /** ผู้มีสิทธิ์อนุมัติคำขอนี้ไหม: ตำแหน่งระดับระบบ = ผู้ดูแลระบบ · ตำแหน่งในโครงการ = เจ้าของโครงการ (ผู้ควบคุมงานที่สร้างโครงการ) */
  /** ผู้อนุมัติคำขอ: admin | owner · คำขอ "ผู้ควบคุมงาน" แบบเดิม (ก่อน 1.0.24 ไม่ระบุโครงการ) = ผู้ดูแลระบบ (อนุมัติแล้วเป็นคนในแผนก) */
  function accessBy(req) {
    if (!req || !ownKey(ACCESS_ROLES, req.role)) return '';
    if (req.role === 'supervisor' && !req.projectId) return 'admin';
    return ACCESS_ROLES[req.role].by;
  }
  function canDecideAccess(user, req, project) {
    if (!user || !req || !ownKey(ACCESS_ROLES, req.role)) return false;
    if (accessBy(req) === 'admin') return !!user.isAdmin;
    return !!project && project.id === req.projectId && !!project.ownerEmail && norm(project.ownerEmail) === norm(user.email);
  }
  /** 1.0.15 โครงการที่ผู้ลงทะเบียนเลือกขอเข้าร่วมได้ (ยังไม่ปิด/ยกเลิก และมีผู้ควบคุมงานเจ้าของโครงการ) — แสดงหลังยืนยันอีเมลแล้วเท่านั้น */
  function joinableProjects(projects) {
    return (projects || []).filter(function (p) { return p && p.ownerEmail && ['done', 'cancelled'].indexOf(p.status) < 0; })
      .map(function (p) { return { id: p.id, code: cut(p.code, 60), name: cut(p.name, 200) }; })
      .sort(function (a, b) { return String(a.code || a.name).localeCompare(String(b.code || b.name)); }).slice(0, 300);
  }
  /** หาโครงการจากรหัสโครงการ (ไม่สนตัวพิมพ์เล็ก/ใหญ่และช่องว่าง) — รหัสซ้ำกันหลายโครงการ = ไม่ระบุได้ */
  function projectByCode(projects, code) {
    var c = String(code || '').replace(/\s+/g, '').toLowerCase();
    if (!c) return null;
    var hit = (projects || []).filter(function (p) { return p && p.status !== 'cancelled' && String(p.code || '').replace(/\s+/g, '').toLowerCase() === c; });
    return hit.length === 1 ? hit[0] : null;
  }
  /** อีเมลถึงผู้อนุมัติ */
  function accessRequestEmail(req, project, link) {
    var R0 = ACCESS_ROLES[req.role] || {};
    var rows = [['ชื่อ', esc(req.name)], ['อีเมล (ยืนยันแล้ว)', esc(req.email)], ['ตำแหน่งที่ขอ', '<b>' + esc(R0.label || req.role) + '</b>']];
    if (req.current) rows.push(['บทบาทปัจจุบันในโครงการ', esc(req.current) + ' <span style="color:#737D90">(ขอเปลี่ยน)</span>']);
    if (project) rows.push(['โครงการ', esc((project.code ? project.code + ' ' : '') + project.name)]);
    if (req.scope) rows.push(['ขอบเขตงาน', esc(req.scope)]);
    if (req.org) rows.push(['หน่วยงาน/บริษัท', esc(req.org)]);
    if (req.phone) rows.push(['โทรศัพท์', esc(req.phone)]);
    if (req.note) rows.push(['หมายเหตุ', esc(req.note)]);
    return {
      subject: (req.current ? 'คำขอเปลี่ยนบทบาท: ' : 'คำขอสิทธิ์: ') + (req.name || req.email) + ' — ' + (R0.label || req.role) + (project ? ' (' + (project.code || project.name) + ')' : ''),
      html: layout(req.current ? 'มีผู้ขอเปลี่ยนบทบาท' : 'มีผู้ขอสิทธิ์ใช้ระบบ', esc(req.name || req.email) + (req.current ? ' ขอเปลี่ยนจาก' + esc(req.current) + 'เป็น<b>' : ' ยืนยันอีเมลแล้ว และขอสิทธิ์เป็น<b>') + esc(R0.label || req.role) + '</b>', rows,
        '<p>' + (project ? 'คุณเป็นผู้ควบคุมงานที่สร้างโครงการนี้ จึงเป็นผู้อนุมัติ' : 'ตำแหน่งนี้ต้องได้รับอนุมัติจากผู้ดูแลระบบ') + ' — กดปุ่มด้านล่างเพื่อดูรายละเอียดแล้วเลือก "อนุมัติ" หรือ "ไม่อนุมัติ" (หรืออนุมัติในเว็บที่หน้า' + (project ? 'สมาชิกของโครงการ' : 'ตั้งค่า › คำขอสิทธิ์') + ') ลิงก์ใช้ได้ 14 วัน</p>' +
        '<p style="color:#737D90;font-size:13px">ถ้าไม่รู้จักผู้ขอ ให้เลือก "ไม่อนุมัติ" — ห้ามส่งต่ออีเมลนี้ให้ผู้อื่น</p>', link, 'พิจารณาคำขอ'),
    };
  }
  /** อีเมลแจ้งผลถึงผู้ขอ */
  function accessResultEmail(req, project, ok, reason, link) {
    var R0 = ACCESS_ROLES[req.role] || {};
    return {
      subject: (ok ? 'อนุมัติสิทธิ์แล้ว: ' : 'ไม่อนุมัติคำขอสิทธิ์: ') + (R0.label || req.role) + (project ? ' — ' + project.name : ''),
      html: layout(ok ? 'ได้รับอนุมัติสิทธิ์แล้ว' : 'คำขอสิทธิ์ไม่ได้รับอนุมัติ', '', [['ตำแหน่ง', esc(R0.label || req.role)]].concat(project ? [['โครงการ', esc(project.name)]] : []).concat(reason ? [['เหตุผล', esc(reason)]] : []),
        ok ? '<p>เข้าสู่ระบบด้วยอีเมลนี้ (' + esc(req.email) + ') ระบบจะส่งรหัสยืนยัน 6 หลักให้ทางอีเมล</p>' : '<p>สอบถามผู้ควบคุมงานหรือผู้ดูแลระบบของหน่วยงาน</p>', ok ? link : '', 'เข้าสู่ระบบ'),
    };
  }

  // ---------- ขั้นตอนอนุมัติ ----------
  function workflows(p) {
    return (p && Array.isArray(p.workflow) && p.workflow.length) ? p.workflow : DEFAULT_WORKFLOWS;
  }
  function workflowFor(p, category) {
    var wfs = workflows(p);
    for (var i = 0; i < wfs.length; i++) if (wfs[i].name === category) return wfs[i];
    return wfs[wfs.length - 1] || DEFAULT_WORKFLOWS[DEFAULT_WORKFLOWS.length - 1];
  }
  function stepMode(step) {
    if (!step) return 'any';
    if (step.mode === 'any' || step.mode === 'seq') return step.role === 'committee' ? step.mode : 'any';
    return step.role === 'committee' ? 'seq' : 'any';
  }
  function stepLabel(step) {
    if (!step) return '';
    if (step.label) return step.label;
    if (step.seat != null && step.seat !== '') return seatStepLabel(step.seat);
    return ((ROLES[step.role] || {}).label || step.role) + 'พิจารณา';
  }
  /** บทบาทในงานของเจ้าของโครงการ (ค่าเริ่มต้น: ผู้ควบคุมงาน) — ใช้หาผู้พิจารณา */
  function ownerActsAs(p) { return (p && ownKey(OWNER_ACTS, p.ownerRole)) ? p.ownerRole : 'supervisor'; }
  /** ผู้มีสิทธิ์พิจารณาขั้นนี้: สมาชิกบทบาทนั้นที่มีสิทธิ์ approve (ไม่นับผู้ส่ง) — ถ้าไม่มี ให้เจ้าของโครงการ */
  function approversFor(p, step, submitterEmail) {
    if (!step) return [];
    var sub = norm(submitterEmail);
    var list = [];
    var all = members(p);
    var acts = ownerActsAs(p);
    if (step.seat != null && step.seat !== '') {
      // ขั้นที่ผูกกับลำดับกรรมการ: เฉพาะผู้ที่อยู่ในลำดับนั้น — ไม่มีผู้ใดอยู่ในลำดับนั้นแล้ว ให้เจ้าของโครงการพิจารณาแทน
      var seated = committeeSeats(p, sub).filter(function (m) { return m.seat === +step.seat; }).map(function (m) { return m.email; });
      if (seated.length) return seated;
      return p.ownerEmail && norm(p.ownerEmail) !== sub ? [norm(p.ownerEmail)] : [];
    }
    for (var i = 0; i < all.length; i++) {
      var m = all[i];
      if (m.role === 'owner') { if (step.role === 'owner' || acts === step.role) list.push(m.email); continue; }
      if (m.role !== step.role) continue;
      if (permsOf(p, m.role).indexOf('approve') < 0) continue;
      list.push(m.email);
    }
    var others = list.filter(function (e) { return e !== sub; });
    if (others.length) return others;
    if (p.ownerEmail && norm(p.ownerEmail) !== sub) return [norm(p.ownerEmail)];
    return list.length ? list : (p.ownerEmail ? [norm(p.ownerEmail)] : []);
  }
  function currentApprovers(sub, p) {
    if (!sub || sub.status !== 'pending') return [];
    var step = (sub.steps || [])[sub.currentStep || 0];
    return approversFor(p, step, sub.submittedBy);
  }
  function currentStep(sub) { return sub ? (sub.steps || [])[sub.currentStep || 0] || null : null; }
  function canDecide(sub, p, user) {
    if (!sub || sub.status !== 'pending' || !user) return false;
    if (currentApprovers(sub, p).indexOf(norm(user.email)) >= 0) return true;
    // ขั้นของกรรมการแต่ละลำดับ: เฉพาะกรรมการในลำดับนั้นเท่านั้น (เจ้าของพิจารณาแทนไม่ได้ เว้นแต่ไม่มีผู้ใดอยู่ในลำดับนั้น)
    var step = currentStep(sub);
    if (step && step.seat != null && step.seat !== '') return false;
    return isOwner(p, user) && norm(user.email) !== norm(sub.submittedBy);
  }
  function canComment(sub, p, user) {
    if (!sub || !canView(p, user)) return false;
    var r = roleOf(p, user.email);
    return norm(user.email) === norm(sub.submittedBy) || isOwner(p, user) ||
      (r && (permsOf(p, r).indexOf('submit') >= 0 || permsOf(p, r).indexOf('approve') >= 0));
  }
  function canResubmit(sub, p, user) {
    return !!sub && sub.status === 'rejected' && !!user && norm(user.email) === norm(sub.submittedBy) && can(p, user, 'submit');
  }
  function canCancel(sub, p, user) {
    return !!sub && sub.status === 'pending' && !!user && (norm(user.email) === norm(sub.submittedBy) || isOwner(p, user));
  }

  /** คัดลอกขั้นตอนพิจารณาไว้ในเรื่อง — ขั้นคณะกรรมการแบบเรียงลำดับ แตกเป็นขั้นละ 1 คนตามลำดับกรรมการ */
  function snapshotSteps(p, category, submitterEmail) {
    var wf = workflowFor(p, category);
    var out = [];
    (wf.steps || []).forEach(function (s) {
      var base = { role: s.role, days: +s.days || 7, status: 'waiting', by: '', byName: '', at: '', comment: '' };
      if (s.role === 'committee' && stepMode(s) === 'seq') {
        var seats = committeeSeats(p, submitterEmail);
        if (seats.length) {
          seats.forEach(function (m) {
            out.push(Object.assign({}, base, { seat: m.seat, label: seatStepLabel(m.seat), mode: 'seq' }));
          });
          return;
        }
      }
      out.push(Object.assign({}, base, { label: stepLabel(s), mode: stepMode(s) }));
    });
    return out;
  }

  function hist(actor, action, extra) {
    return Object.assign({ at: extra.at, by: norm(actor.email), byName: actor.name || '', action: action }, extra);
  }

  function nextNo(subs, pid) {
    var max = 0;
    for (var i = 0; i < (subs || []).length; i++) if (subs[i].projectId === pid && +subs[i].no > max) max = +subs[i].no;
    return max + 1;
  }

  /** สร้างเรื่องใหม่ — input: { id, category, title, detail, requiredId, files } */
  function createSubmission(p, input, actor, nowIso, existing) {
    if (!can(p, actor, 'submit')) throw fail('คุณไม่มีสิทธิ์ส่งเรื่องในโครงการนี้', 'forbidden');
    var title = cut(input.title, MAX_TITLE);
    if (!title) throw fail('กรุณาระบุชื่อเรื่อง', 'invalid');
    var steps = snapshotSteps(p, input.category, actor.email);
    if (!steps.length) throw fail('หมวดเรื่องนี้ยังไม่มีขั้นตอนพิจารณา', 'invalid');
    var files0 = (input.files || []).slice();
    var vote = input.vote ? cleanVote(input.vote, files0, actor, nowIso) : null;
    steps[0].status = 'current';
    steps[0].startedAt = nowIso;
    var sub = {
      id: input.id, projectId: p.id, no: nextNo(existing, p.id), rev: 1,
      category: workflowFor(p, input.category).name, title: title, detail: cut(input.detail, MAX_DETAIL),
      requiredId: input.requiredId || '', files: (input.files || []).slice(),
      submittedBy: norm(actor.email), submittedByName: actor.name || '', submittedAt: nowIso,
      status: 'pending', currentStep: 0, stepStartedAt: nowIso, steps: steps, updatedAt: nowIso,
      history: [],
    };
    if (vote) sub.vote = vote;
    var sf = cleanSubForm(input.form);
    if (sf) sub.form = sf;
    sub.history.push(hist(actor, 'submit', { at: nowIso, step: 0, comment: '', files: sub.files.slice(), rev: 1 }));
    return { sub: sub, event: 'submitted' };
  }

  /** 1.0.14 ข้อมูลหนังสือขออนุมัติ PT-F01 ที่กรอกตอนส่งเรื่อง: ตารางสิ่งที่เสนอ เอกสารแนบ ประเภทงาน */
  var SUB_ATTACH = { catalog: 'แค็ตตาล็อก', sample: 'ตัวอย่างวัสดุ', docs: 'เอกสารประกอบ', shop: 'Shop Drawing', other: 'อื่น' };
  var WORK_TYPES = { structure: 'งานโครงสร้าง', arch: 'งานสถาปัตยกรรม', sanitary: 'งานระบบสุขาภิบาล', electric: 'งานระบบไฟฟ้า', mech: 'งานระบบเครื่องกล', water: 'งานระบบประปา', other: 'งานอื่นๆ' };
  function cleanSubForm(f) {
    if (!isPlainObj(f)) return null;
    var att = {};
    var a = isPlainObj(f.attach) ? f.attach : {};
    Object.keys(SUB_ATTACH).forEach(function (k) {
      var n = a[k];
      if (n !== '' && n != null && isFinite(+n) && +n > 0) att[k] = Math.min(999, Math.round(+n));
    });
    var out = {
      ref: cut(f.ref, 120),
      specs: (Array.isArray(f.specs) ? f.specs : []).slice(0, 20).map(function (r) {
        r = isPlainObj(r) ? r : {};
        return { dwg: cut(r.dwg, 200), tech: cut(r.tech, 500), prop: cut(r.prop, 500) };
      }).filter(function (r) { return r.dwg || r.tech || r.prop; }),
      attach: att,
      types: (Array.isArray(f.types) ? f.types : []).filter(function (k, i, arr) { return Object.prototype.hasOwnProperty.call(WORK_TYPES, k) && arr.indexOf(k) === i; }),
      typeOther: cut(f.typeOther, 120),
    };
    return out.ref || out.specs.length || Object.keys(att).length || out.types.length || out.typeOther ? out : null;
  }

  /** พิจารณา: decision = 'approve' | 'reject' */
  function decide(subIn, p, actor, decision, comment, nowIso, files) {
    var sub = clone(subIn);
    if (!canDecide(sub, p, actor)) throw fail('เรื่องนี้ไม่ได้รอการพิจารณาจากคุณ', 'forbidden');
    comment = cut(comment, MAX_COMMENT);
    if (decision === 'reject' && !comment) throw fail('กรุณาระบุเหตุผลที่ไม่ผ่าน', 'invalid');
    if (decision !== 'approve' && decision !== 'reject') throw fail('ผลการพิจารณาไม่ถูกต้อง', 'invalid');
    var i = sub.currentStep || 0;
    var step = sub.steps[i];
    if (decision === 'approve' && sub.vote && sub.vote.status === 'open' && (step.role === 'committee' || i === sub.steps.length - 1)) {
      throw fail('ยังมีการโหวตเลือกรูปแบบที่ยังไม่ได้ข้อยุติ — ต้องโหวตให้ครบหรือปิดโหวตก่อนจึงจะอนุมัติขั้นนี้ได้', 'invalid');
    }
    step.status = decision === 'approve' ? 'approved' : 'rejected';
    step.by = norm(actor.email); step.byName = actor.name || ''; step.at = nowIso; step.comment = comment;
    sub.history.push(hist(actor, decision, { at: nowIso, step: i, comment: comment, files: (files || []).slice() }));
    if (files && files.length) sub.files = (sub.files || []).concat(files);
    var event;
    if (decision === 'reject') { sub.status = 'rejected'; event = 'rejected'; }
    else if (i + 1 < sub.steps.length) {
      sub.currentStep = i + 1;
      sub.stepStartedAt = nowIso;
      sub.steps[i + 1].status = 'current';
      sub.steps[i + 1].startedAt = nowIso;
      event = 'advanced';
    } else { sub.status = 'approved'; event = 'approved'; }
    sub.closedAt = sub.status === 'pending' ? '' : nowIso;
    sub.updatedAt = nowIso;
    return { sub: sub, event: event };
  }

  function resubmit(subIn, p, actor, changes, nowIso, files) {
    var sub = clone(subIn);
    if (!canResubmit(sub, p, actor)) throw fail('ส่งใหม่ได้เฉพาะผู้ส่งเรื่อง เมื่อเรื่องไม่ผ่านการพิจารณา', 'forbidden');
    changes = changes || {};
    if (changes.title != null && String(changes.title).trim()) sub.title = cut(changes.title, MAX_TITLE);
    if (changes.detail != null) sub.detail = cut(changes.detail, MAX_DETAIL);
    if (changes.form !== undefined) { var cf = cleanSubForm(changes.form); if (cf) sub.form = cf; else delete sub.form; }
    sub.rev = (+sub.rev || 1) + 1;
    sub.steps = snapshotSteps(p, sub.category, sub.submittedBy);
    if (files && files.length) sub.files = (sub.files || []).concat(files);
    if (changes.vote) sub.vote = cleanVote(changes.vote, sub.files || [], actor, nowIso);
    else if (sub.vote) { sub.vote.status = 'open'; sub.vote.ballots = []; sub.vote.result = ''; sub.vote.closedAt = ''; sub.vote.closedBy = ''; sub.vote.closeReason = ''; }
    sub.steps[0].status = 'current';
    sub.steps[0].startedAt = nowIso;
    sub.currentStep = 0;
    sub.stepStartedAt = nowIso;
    sub.status = 'pending';
    sub.closedAt = '';
    sub.history.push(hist(actor, 'resubmit', { at: nowIso, step: 0, comment: cut(changes.comment, MAX_COMMENT), files: (files || []).slice(), rev: sub.rev }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'resubmitted' };
  }

  function cancelSub(subIn, p, actor, comment, nowIso) {
    var sub = clone(subIn);
    if (!canCancel(sub, p, actor)) throw fail('ยกเลิกได้เฉพาะผู้ส่งเรื่องขณะรอพิจารณา', 'forbidden');
    sub.status = 'cancelled';
    sub.closedAt = nowIso;
    sub.history.push(hist(actor, 'cancel', { at: nowIso, step: sub.currentStep || 0, comment: cut(comment, MAX_COMMENT) }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'cancelled' };
  }

  /** "@คำ" ที่ตามด้วยช่องว่าง/เครื่องหมาย/จบข้อความ (กัน @v ไปตรงกับ @vendor) */
  function hasMention(t, k) {
    var from = 0, i;
    while ((i = t.indexOf('@' + k, from)) >= 0) {
      var nx = t.charAt(i + k.length + 1);
      if (!nx || /[\s,.!?;:)\]}"'\u0e2f\u0e46]/.test(nx)) return true;
      from = i + 1;
    }
    return false;
  }
  /** 1.0.38 @กล่าวถึง: สมาชิกที่ถูกพิมพ์ "@ชื่อ" หรือ "@อีเมล" ในความเห็น → [อีเมล] (ไม่รวมผู้เขียน · สูงสุด 10 คน) */
  function mentionsIn(text, p, actorEmail) {
    var t = ' ' + String(text || '').toLowerCase();
    if (t.indexOf('@') < 0) return [];
    var me = norm(actorEmail);
    var out = [];
    members(p).forEach(function (m) {
      var e = norm(m.email);
      if (!e || e === me || out.indexOf(e) >= 0) return;
      var name = String(m.name || '').trim().toLowerCase();
      var keys = [e, e.split('@')[0]];
      if (name) { keys.push(name); var parts = name.replace(/^(นาย|นางสาว|นาง|น\.ส\.|ดร\.|ว่าที่ ?ร\.ต\.)\s*/, '').split(/\s+/); if (parts[0] && parts[0].length >= 2) keys.push(parts[0]); }
      if (keys.some(function (k) { return k && hasMention(t, k); })) out.push(e);
    });
    return out.slice(0, 10);
  }

  function commentSub(subIn, p, actor, text, nowIso, files) {
    var sub = clone(subIn);
    if (!canComment(sub, p, actor)) throw fail('คุณไม่มีสิทธิ์แสดงความเห็นในเรื่องนี้', 'forbidden');
    text = cut(text, MAX_COMMENT);
    if (!text && !(files && files.length)) throw fail('กรุณาพิมพ์ความเห็น', 'invalid');
    if (files && files.length) sub.files = (sub.files || []).concat(files);
    var ment = mentionsIn(text, p, actor.email);
    sub.history.push(hist(actor, 'comment', { at: nowIso, step: sub.currentStep || 0, comment: text, files: (files || []).slice(), mentions: ment }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'commented' };
  }

  /** 1.0.43 ส่งเตือนผู้พิจารณา (แนวคิด Procore "Send reminder" / DocuSign "Remind") — ผู้ส่งเรื่องหรือเจ้าของโครงการ
   *  เรื่องรอพิจารณาในขั้นนี้มาแล้วอย่างน้อย 1 วัน และเตือนครั้งก่อน (ขั้นเดียวกัน) เกิน 24 ชั่วโมง — กันส่งอีเมลรัว */
  var NUDGE_GAP_MS = 24 * 3600e3;
  function nudgeInfo(sub, p, actor, nowIso) {
    var out = { can: false, why: '', next: '', last: '' };
    if (!sub || sub.status !== 'pending') { out.why = 'เรื่องนี้ไม่ได้รอพิจารณา'; return out; }
    var me = norm(actor && actor.email);
    var mine = norm(sub.submittedBy) === me || isOwner(p, actor);
    if (!mine) { out.why = 'ส่งเตือนได้เฉพาะผู้ส่งเรื่องหรือเจ้าของโครงการ'; return out; }
    if (currentApprovers(sub, p).indexOf(me) >= 0) { out.why = 'คุณเป็นผู้พิจารณาขั้นนี้เอง'; return out; }
    var now = Date.parse(nowIso) || Date.now();
    var from = Date.parse(sub.stepStartedAt || sub.submittedAt) || 0;
    var last = (sub.history || []).filter(function (h) { return h.action === 'nudge' && (h.step || 0) === (sub.currentStep || 0); }).pop();
    if (last) out.last = last.at;
    var t = Math.max(from + NUDGE_GAP_MS, last ? (Date.parse(last.at) || 0) + NUDGE_GAP_MS : 0);
    if (now < t) { out.why = last ? 'เพิ่งส่งเตือนไป — ส่งได้อีกครั้งหลัง 24 ชั่วโมง' : 'ส่งเตือนได้เมื่อรอพิจารณาครบ 1 วัน'; out.next = new Date(t).toISOString(); return out; }
    out.can = true;
    return out;
  }
  function nudgeSub(subIn, p, actor, text, nowIso) {
    var info = nudgeInfo(subIn, p, actor, nowIso);
    if (!info.can) throw fail(info.why, /เฉพาะ|เอง/.test(info.why) ? 'forbidden' : 'invalid');
    var sub = clone(subIn);
    sub.history.push(hist(actor, 'nudge', { at: nowIso, step: sub.currentStep || 0, comment: cut(text, 500) }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'nudged' };
  }

  /** ทำรายการกับเรื่อง: action = approve | reject | resubmit | cancel | comment */
  function act(sub, p, actor, action, opts, nowIso) {
    opts = opts || {};
    if (action === 'approve' || action === 'reject') return decide(sub, p, actor, action, opts.comment, nowIso, opts.files);
    if (action === 'resubmit') return resubmit(sub, p, actor, opts.changes || { comment: opts.comment }, nowIso, opts.files);
    if (action === 'cancel') return cancelSub(sub, p, actor, opts.comment, nowIso);
    if (action === 'comment') return commentSub(sub, p, actor, opts.comment, nowIso, opts.files);
    if (action === 'openVote') return openVote(sub, p, actor, opts.vote, nowIso, opts.files);
    if (action === 'vote') return castVote(sub, p, actor, opts.option, opts.comment, nowIso);
    if (action === 'closeVote') return closeVote(sub, p, actor, opts.option, opts.comment, nowIso);
    if (action === 'nudge') return nudgeSub(sub, p, actor, opts.comment, nowIso);
    throw fail('ไม่รู้จักคำสั่ง ' + action, 'invalid');
  }

  // ---------- โหวตเลือกรูปแบบ/สี (คณะกรรมการตัดสิน เมื่อแบบไม่ได้กำหนดไว้) ----------
  var VOTE_STATUS = { open: 'กำลังโหวต', closed: 'ได้ข้อยุติแล้ว' };
  /** ตรวจและจัดรูปข้อมูลโหวต: { question, options:[{label, detail, fileId}] } */
  // ---------- 1.0.8 ตรวจข้อมูลโครงการ/สมาชิก (ใช้ร่วมกันทั้งหน้าเว็บและ Apps Script) ----------
  function validIsoDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
    var d = new Date(v + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === v;
  }
  // ---------- 1.0.9 คีย์/รหัสที่ผู้ใช้ส่งมา: ห้ามชื่อพิเศษของ JavaScript (กัน prototype pollution / ทับฟังก์ชันของออบเจกต์) ----------
  var RESERVED_KEYS = ['__proto__', 'constructor', 'prototype', 'toString', 'toLocaleString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf',
    'propertyIsEnumerable', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__'];
  function safeKey(k) { return typeof k === 'string' && k.length > 0 && RESERVED_KEYS.indexOf(k) < 0; }
  /** รหัสข้อมูลที่ผู้ใช้กำหนดเองได้: ขึ้นต้นด้วยตัวอักษร/ตัวเลข ตามด้วย a-z 0-9 _ - รวม min–60 ตัว */
  function safeId(id, min) {
    min = min || 4;
    return typeof id === 'string' && id.length >= min && id.length <= 60 && /^[A-Za-z0-9][\w-]*$/.test(id) && safeKey(id);
  }
  function isPlainObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  /** ค่าที่เลือกจากรายการคงที่ — ต้องเป็นคีย์ของรายการนั้นเอง (กัน "__proto__", "constructor" ฯลฯ) (1.0.14) */
  function ownKey(map, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(map, k); }
  /** ปริมาณงานที่บันทึกในแต่ละรายการ BOQ: { boqId: จำนวน } — คีย์ต้องเป็นรหัสที่ปลอดภัย (และอยู่ใน allow ถ้าระบุ) ค่าต้องเป็นตัวเลขจริง */
  function cleanEntries(e, allow) {
    var out = {};
    if (!isPlainObj(e)) return out;
    var ok = null;
    if (allow) { ok = {}; allow.forEach(function (id) { ok['k' + id] = true; }); }
    Object.keys(e).slice(0, 5000).forEach(function (k) {
      if (!safeId(k, 1) || (ok && !ok['k' + k])) return;
      var v = Number(e[k]);
      if (!isFinite(v) || Math.abs(v) < 1e-12 || Math.abs(v) > 1e13) return;
      out[k] = Math.round(v * 1e6) / 1e6;
    });
    return out;
  }
  /** บันทึกความคืบหน้า: วันที่ถูกต้องและไม่เกินพรุ่งนี้ (เวลาไทย) เปอร์เซ็นต์ 0–100 ข้อความยาวไม่เกินกำหนด */
  function checkUpdate(u, nowMs) {
    if (!isPlainObj(u)) throw fail('ข้อมูลบันทึกความคืบหน้าไม่ถูกต้อง', 'invalid');
    if (!validIsoDate(u.date)) throw fail('วันที่ไม่ถูกต้อง', 'invalid');
    var max = new Date((nowMs || Date.now()) + 7 * 3600e3 + 864e5).toISOString().slice(0, 10);
    if (u.date > max) throw fail('บันทึกความคืบหน้าล่วงหน้าไม่ได้', 'invalid');
    var o = {};
    Object.keys(u).forEach(function (k) { if (safeKey(k)) o[k] = u[k]; });
    o.note = cut(u.note, 5000);
    o.issues = cut(u.issues, 5000);
    if (u.manualPct === '' || u.manualPct == null) o.manualPct = '';
    else {
      var m = Number(u.manualPct);
      if (!isFinite(m)) throw fail('เปอร์เซ็นต์ผลงานต้องเป็นตัวเลข', 'invalid');
      o.manualPct = Math.min(100, Math.max(0, m));
    }
    var w = Number(u.week);
    o.week = u.week === '' || u.week == null || !isFinite(w) ? '' : Math.max(0, Math.min(9999, Math.round(w)));
    return o;
  }
  function seatOf_(v) {
    if (v === '' || v == null || !isFinite(+v)) return '';
    var n = Math.round(+v);
    return n >= 0 && n <= MAX_SEAT ? n : '';
  }
  /** สมาชิก: อีเมลต้องถูกต้อง ไม่ซ้ำ ไม่ใช่เจ้าของ ลำดับกรรมการไม่ซ้ำ */
  function cleanMembers(list, ownerEmail) {
    var seen = {}, seats = {}, out = [];
    (Array.isArray(list) ? list : []).forEach(function (m) {
      var e = norm(m && m.email);
      if (!e) return;
      if (!validEmail(e)) throw fail('อีเมล "' + e + '" ไม่ถูกต้อง', 'invalid');
      if (seen[e] || e === norm(ownerEmail)) return;
      seen[e] = true;
      var role = MEMBER_ROLES.indexOf(m.role) >= 0 ? m.role : 'viewer';
      var rec = { email: e, name: String(m.name || '').trim().slice(0, 120), role: role, notify: ownKey(NOTIFY, m.notify) ? m.notify : DEFAULT_NOTIFY[role] };
      // 1.0.15 ขอบเขตงานที่รับผิดชอบ (จากการลงทะเบียน หรือเจ้าของโครงการกรอก)
      if (m.scope) rec.scope = cut(m.scope, 200);
      if (role === 'committee') {
        var st = seatOf_(m.seat);
        if (st !== '' && seats[st]) throw fail('ลำดับกรรมการ "' + seatLabel(st) + '" ซ้ำกัน', 'invalid');
        if (st !== '') { seats[st] = true; rec.seat = st; }
      }
      out.push(rec);
    });
    return out;
  }
  /** ข้อมูลหลักของโครงการ: ชื่อ วันที่ มูลค่า (แก้ไขรายการเดิมในที่) */
  /** 1.0.20 ระยะเวลาสัญญา — countStart: นับวันเริ่มสัญญาเป็นวันที่ 1 (สิ้นสุด = เริ่ม + ระยะเวลา − 1)
   *  ไม่ติ๊ก (ค่าเดิมของโครงการก่อน 1.0.20): เริ่มนับถัดจากวันเริ่มสัญญา (สิ้นสุด = เริ่ม + ระยะเวลา) */
  function contractEnd(start, n, countStart) {
    n = Math.round(Number(n));
    if (!validIsoDate(start) || !(n > 0)) return '';
    return addDaysIso(start, countStart ? n - 1 : n);
  }
  function contractDuration(start, end, countStart) {
    if (!validIsoDate(start) || !validIsoDate(end) || end < start) return 0;
    return daysBetween(start, end) + (countStart ? 1 : 0);
  }
  /** 1.0.20 ถังขยะโครงการ: ลบแล้วผู้ใช้ไม่เห็นทันที ผู้ดูแลระบบกู้คืนได้ภายใน TRASH_DAYS วัน จากนั้นลบถาวร */
  var TRASH_DAYS = 3;
  function trashPurgeAt(deletedAt) { var t = Date.parse(deletedAt); return isFinite(t) ? new Date(t + TRASH_DAYS * 864e5).toISOString() : ''; }
  function trashExpired(deletedAt, now) { var t = Date.parse(deletedAt); return isFinite(t) && (now == null ? Date.now() : +now) >= t + TRASH_DAYS * 864e5; }
  function projectDays(p) { return p ? contractDuration(p.startDate, p.endDate, isTrue(p.countStart)) : 0; }
  function isTrue(v) { return v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true'; }

  function checkProject(p) {
    p.name = String(p.name || '').trim().slice(0, 200);
    if (!p.name) throw fail('กรุณาระบุชื่อโครงการ', 'invalid');
    // 1.0.9 จำกัดความยาวข้อความ และชนิดข้อมูลของรายการ
    ['code', 'contractNo'].forEach(function (k) { if (p[k] != null) p[k] = cut(p[k], 60); });
    ['type', 'contractor', 'manager', 'location', 'owner', 'contractorRep'].forEach(function (k) { if (p[k] != null) p[k] = cut(p[k], 200); });
    // 1.0.37 พิกัดหน้างาน "lat,lon" (ใช้ดึงสภาพอากาศอัตโนมัติ) — รูปแบบไม่ถูกต้อง = ว่าง
    if (p.geo != null) { var gm = /^\s*(-?\d{1,2}(?:\.\d{1,7})?)\s*,\s*(-?\d{1,3}(?:\.\d{1,7})?)\s*$/.exec(String(p.geo)); p.geo = gm && Math.abs(+gm[1]) <= 90 && Math.abs(+gm[2]) <= 180 ? (+gm[1]) + ',' + (+gm[2]) : ''; }
    // 1.0.11 ข้อมูลหัวแบบฟอร์ม กฟผ. (FM-001/FM-002): แผนก กอง ฝ่าย เลขที่งาน PM-Order
    ['orgSection', 'orgDivision', 'orgDept', 'pmOrder'].forEach(function (k) { if (p[k] != null) p[k] = cut(p[k], 120); });
    if (p.description != null) p.description = cut(p.description, 5000);
    if (p.tags != null) p.tags = (Array.isArray(p.tags) ? p.tags : []).map(function (t) { return cut(t, 40); }).filter(Boolean).slice(0, 20);
    if (p.docCategories != null) p.docCategories = (Array.isArray(p.docCategories) ? p.docCategories : []).map(function (t) { return cut(t, 80); }).filter(Boolean).slice(0, 60);
    ['startDate', 'endDate', 'contractDate'].forEach(function (k) { if (p[k] && !validIsoDate(p[k])) p[k] = ''; });
    if (p.startDate && p.endDate && p.endDate < p.startDate) throw fail('วันสิ้นสุดสัญญาต้องไม่ก่อนวันเริ่มสัญญา', 'invalid');
    if (p.countStart != null && p.countStart !== '') p.countStart = isTrue(p.countStart);
    // 1.0.20 ราคาใน BOQ: Factor F ที่ยังไม่ได้คูณ (ว่าง = รวมแล้ว) · ยังไม่รวม VAT · อัตรา VAT (%)
    if (p.boqF != null && p.boqF !== '') { var bf = Number(String(p.boqF).replace(/,/g, '')); if (!isFinite(bf) || bf < 0.5 || bf > 3) throw fail('Factor F ควรอยู่ระหว่าง 0.5–3', 'invalid'); p.boqF = Math.round(bf * 1e4) / 1e4; }
    if (p.boqVat != null && p.boqVat !== '') p.boqVat = isTrue(p.boqVat);
    if (p.vatRate != null && p.vatRate !== '') { var vr = Number(p.vatRate); if (!isFinite(vr) || vr < 0 || vr > 30) throw fail('อัตราภาษีมูลค่าเพิ่มควรอยู่ระหว่าง 0–30%', 'invalid'); p.vatRate = Math.round(vr * 100) / 100; }
    if (p.contractValue !== '' && p.contractValue != null) {
      var v = Number(String(p.contractValue).replace(/,/g, ''));
      if (!isFinite(v) || v < 0) throw fail('มูลค่าสัญญาต้องเป็นตัวเลขที่ไม่ติดลบ', 'invalid');
      p.contractValue = v;
    }
    // 1.0.17 งวดงาน/แผนการเบิกจ่าย และข้อมูลป้ายโครงการ
    if (p.installments != null) p.installments = cleanInstallments(p.installments);
    if (p.sign != null) p.sign = cleanSign(p.sign);
    return p;
  }
  // ---------- 1.0.17 งวดงาน (ใบส่งงวดงาน F-04-03-09) และป้ายโครงการ ----------
  var INSTALL_MAX = 60;
  function pctNum(v) {
    if (v === '' || v == null) return '';
    var n = Number(String(v).replace(/[,%\s]/g, ''));
    return isFinite(n) ? Math.round(Math.min(100, Math.max(0, n)) * 1e8) / 1e8 : '';
  }
  /** [{ desc, workPct, payPct, due }] — งวดที่ = ลำดับในรายการ · due = วันที่ผลงานถึงเกณฑ์ (ISO) */
  function cleanInstallments(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, INSTALL_MAX).filter(isPlainObj).map(function (x) {
      return { desc: cut(x.desc, 300), workPct: pctNum(x.workPct), payPct: pctNum(x.payPct), due: validIsoDate(x.due) ? x.due : '' };
    }).filter(function (x) { return x.desc || x.workPct !== '' || x.payPct !== '' || x.due; });
  }
  var SIGN_KEYS = ['by', 'addr', 'tel', 'rep', 'repTel', 'eng', 'engTel', 'safety', 'safetyTel', 'sup1', 'sup1Tel', 'sup2', 'sup2Tel', 'sup3', 'sup3Tel', 'officeTel', 'officeFax', 'size'];
  var SIGN_SIZES = { s: { w: 2400, h: 1200, label: '1.20 × 2.40 เมตร (ราคางานไม่เกิน 50 ล้านบาท)' }, l: { w: 4800, h: 2400, label: '2.40 × 4.80 เมตร (ราคางานเกิน 50 ล้านบาท)' }, i: { w: 1200, h: 600, label: '0.60 × 1.20 เมตร (งานก่อสร้างภายในอาคาร)' } };
  function cleanSign(o) {
    var out = {};
    if (!isPlainObj(o)) return out;
    SIGN_KEYS.forEach(function (k) { if (o[k] != null && o[k] !== '') out[k] = cut(o[k], k === 'size' ? 1 : 200); });
    if (out.size && !SIGN_SIZES[out.size]) delete out.size;
    return out;
  }
  /** ขนาดป้ายตามหมายเหตุในแบบ: ราคางาน < 50 ล้านบาท 1.20×2.40 ม. · > 50 ล้านบาท 2.40×4.80 ม. */
  function signSizeFor(p) {
    if (p && p.sign && SIGN_SIZES[p.sign.size]) return p.sign.size;
    return p && Number(p.contractValue) > 50000000 ? 'l' : 's';
  }
  /** ค่ากลาง: จำนวนวัน/เปอร์เซ็นต์ต้องเป็นตัวเลขบวก */
  function checkSettings(s) {
    var o = {};
    if (!isPlainObj(s)) s = {};
    Object.keys(s).forEach(function (k) { if (safeKey(k)) o[k] = s[k]; });
    ['slaWarnDays', 'slaLateDays', 'staleDays'].forEach(function (k) {
      if (o[k] === '' || o[k] == null) return;
      var n = Math.round(Number(o[k]));
      if (!isFinite(n) || n < 1) throw fail('จำนวนวันต้องเป็นตัวเลขตั้งแต่ 1 ขึ้นไป', 'invalid');
      o[k] = n;
    });
    ['watchThreshold', 'behindThreshold'].forEach(function (k) {
      if (o[k] === '' || o[k] == null) return;
      var n = Number(o[k]);
      if (!isFinite(n) || n < 0) throw fail('เกณฑ์เปอร์เซ็นต์ต้องเป็นตัวเลขที่ไม่ติดลบ', 'invalid');
      o[k] = n;
    });
    if (o.slaWarnDays && o.slaLateDays && o.slaLateDays < o.slaWarnDays) throw fail('จำนวนวันของสีแดงต้องไม่น้อยกว่าสีเหลือง', 'invalid');
    if (o.accessApproval != null) o.accessApproval = String(o.accessApproval) === '1' ? '1' : '0';
    if (o.mailRules != null && o.mailRules !== '') o.mailRules = cleanMailRules(o.mailRules); // 1.0.26
    // 1.0.33 นโยบายความปลอดภัย (0 = ปิด)
    if (o.inactiveDays != null) o.inactiveDays = pickDays(o.inactiveDays, INACTIVE_OPTIONS);
    if (o.closedGraceDays != null) o.closedGraceDays = pickDays(o.closedGraceDays, CLOSED_GRACE_OPTIONS);
    if (o.previewWatermark != null) o.previewWatermark = ['outside', 'all'].indexOf(String(o.previewWatermark)) >= 0 ? String(o.previewWatermark) : ''; // 1.0.34
    return o;
  }
  /** 1.0.33 ตัวเลือกนโยบาย: ระงับบัญชีที่ไม่ได้ใช้ (วัน) · ผู้รับจ้างดูโครงการที่ปิดแล้วได้อีก (วัน) */
  var INACTIVE_OPTIONS = [0, 60, 90, 180, 365];
  var CLOSED_GRACE_OPTIONS = [0, 7, 30, 60, 90];
  function pickDays(v, opts) {
    var n = Math.round(Number(v));
    return opts.indexOf(n) >= 0 ? n : 0;
  }
  /** บทบาทของบุคคลภายนอก (ฝั่งผู้รับจ้าง) — ใช้กับนโยบายปิดสิทธิ์หลังปิดโครงการ */
  var OUTSIDE_ROLES = ['contractor', 'staff'];
  /** วันที่ปิดโครงการ (โครงการที่ปิดก่อน 1.0.33 ไม่มี closedAt → ใช้วันที่แก้ไขล่าสุด) */
  function closedSince(p) {
    if (!p || p.status !== 'closed') return '';
    return String(p.closedAt || p.updatedAt || '');
  }
  /**
   * 1.0.33 ผู้รับจ้าง/ทีมผู้รับจ้างหมดสิทธิ์เข้าโครงการที่ปิดครบ N วันแล้ว (user.closedGraceDays มาจากการตั้งค่ากลาง · 0 = ไม่จำกัด)
   * ผู้ดูแลระบบ ผู้บริหาร คนในแผนก และเจ้าของโครงการไม่ถูกจำกัด
   */
  function closedLocked(p, user, nowMs) {
    if (!p || !user || user.isAdmin || user.isExec || user.isDept) return false;
    var days = +user.closedGraceDays || 0;
    if (!days || p.status !== 'closed' || isOwner(p, user)) return false;
    if (OUTSIDE_ROLES.indexOf(roleOf(p, user.email)) < 0) return false;
    var t = Date.parse(closedSince(p));
    if (!isFinite(t)) return false;
    return (nowMs || Date.now()) - t > days * 864e5;
  }
  /** 1.0.34 ลายน้ำบนตัวอย่างไฟล์: '' ปิด · 'outside' เฉพาะผู้รับจ้าง/ทีมผู้รับจ้างของโครงการนั้น · 'all' ทุกคน */
  function watermarkFor(settings, p, user) {
    var w = String((settings && settings.previewWatermark) || '');
    if (!w || !user) return false;
    if (w === 'all') return true;
    return !!(p && OUTSIDE_ROLES.indexOf(roleOf(p, user.email)) >= 0 && !isOwner(p, user));
  }
  /** 1.0.33 บัญชีที่ไม่ได้ใช้งานเกินกำหนด (ใช้ตอนเข้าสู่ระบบ) — u = แถวใน Users · ผู้ใช้ใหม่ (ยังไม่เคยเข้า) ไม่ถูกระงับ */
  function inactiveLocked(u, days, nowMs) {
    days = +days || 0;
    if (!days || !u) return false;
    var last = 0;
    ['lastSeenAt', 'lastLoginAt', 'enabledAt'].forEach(function (k) { var t = Date.parse(u[k] || ''); if (isFinite(t) && t > last) last = t; });
    if (!last) return false;
    return (nowMs || Date.now()) - last > days * 864e5;
  }

  function cleanVote(v, allowedFiles, actor, nowIso) {
    v = v || {};
    var seen = {}, opts = [];
    var src = Array.isArray(v.options) ? v.options : [];
    for (var i = 0; i < src.length && opts.length < 12; i++) {
      var o = src[i] || {};
      var label = cut(o.label, 120);
      if (!label || seen[label.toLowerCase()]) continue;
      seen[label.toLowerCase()] = 1;
      var fid = String(o.fileId || '');
      opts.push({ id: 'o' + (opts.length + 1), label: label, detail: cut(o.detail, 500), fileId: fid && (allowedFiles || []).indexOf(fid) >= 0 ? fid : '' });
    }
    if (opts.length < 2) throw fail('การโหวตต้องมีตัวเลือกอย่างน้อย 2 แบบ (ชื่อไม่ซ้ำกัน)', 'invalid');
    return {
      question: cut(v.question, 200) || 'เลือกรูปแบบ/สีที่จะใช้', options: opts, status: 'open',
      openedBy: norm(actor.email), openedByName: actor.name || '', openedAt: nowIso,
      ballots: [], result: '', closedAt: '', closedBy: '', closedByName: '', closeReason: '',
    };
  }
  /** ผู้มีสิทธิ์โหวต: คณะกรรมการทุกลำดับ (ไม่นับผู้ส่งเรื่อง) — ถ้าไม่มีคณะกรรมการ ให้เจ้าของโครงการ */
  function voters(p, sub) {
    var list = committeeSeats(p, sub && sub.submittedBy).map(function (m) { return m.email; });
    if (list.length) return list;
    return p && p.ownerEmail && norm(p.ownerEmail) !== norm(sub && sub.submittedBy) ? [norm(p.ownerEmail)] : [];
  }
  /** ประธานกรรมการ (ผู้ชี้ขาดเมื่อคะแนนเท่ากัน) — ถ้าไม่มีประธาน ให้เจ้าของโครงการ */
  function voteChair(p, sub) {
    var chair = committeeSeats(p, sub && sub.submittedBy).filter(function (m) { return m.seat === 0; })[0];
    return chair ? chair.email : (p && p.ownerEmail ? norm(p.ownerEmail) : '');
  }
  function optionLabel(vote, id) {
    var o = (vote && vote.options || []).filter(function (x) { return x.id === id; })[0];
    return o ? o.label : '';
  }
  /** นับคะแนน: { counts:{id:n}, total, eligible, leaders:[id], missing:[email] } — นับเฉพาะผู้มีสิทธิ์โหวตปัจจุบัน */
  function tally(sub, p) {
    var v = sub && sub.vote;
    var res = { counts: {}, total: 0, eligible: 0, leaders: [], missing: [], top: 0 };
    if (!v) return res;
    var elig = voters(p, sub);
    res.eligible = elig.length;
    (v.options || []).forEach(function (o) { res.counts[o.id] = 0; });
    var voted = {};
    (v.ballots || []).forEach(function (b) {
      if (elig.indexOf(b.by) < 0 || res.counts[b.option] == null) return;
      res.counts[b.option]++; res.total++; voted[b.by] = 1;
    });
    res.missing = elig.filter(function (e) { return !voted[e]; });
    for (var id in res.counts) if (res.counts[id] > res.top) res.top = res.counts[id];
    if (res.top > 0) for (var k in res.counts) if (res.counts[k] === res.top) res.leaders.push(k);
    return res;
  }
  function ballotOf(sub, email) {
    var e = norm(email);
    return ((sub && sub.vote && sub.vote.ballots) || []).filter(function (b) { return b.by === e; })[0] || null;
  }
  function canVote(sub, p, user) {
    return !!(sub && user && sub.status === 'pending' && sub.vote && sub.vote.status === 'open' && voters(p, sub).indexOf(norm(user.email)) >= 0);
  }
  function canOpenVote(sub, p, user) {
    if (!sub || !user || sub.status !== 'pending' || (sub.vote && sub.vote.status === 'open')) return false;
    var e = norm(user.email);
    if (e === norm(sub.submittedBy) && can(p, user, 'submit')) return true;
    if (isOwner(p, user)) return true;
    var r = roleOf(p, e);
    return !!r && r !== 'contractor' && permsOf(p, r).indexOf('approve') >= 0;
  }
  /** ปิดโหวต: ประธานกรรมการ หรือเจ้าของโครงการ */
  function canCloseVote(sub, p, user) {
    if (!sub || !user || sub.status !== 'pending' || !sub.vote || sub.vote.status !== 'open') return false;
    var e = norm(user.email);
    return e === voteChair(p, sub) || (isOwner(p, user) && e !== norm(sub.submittedBy));
  }
  function finishVote(sub, actor, optionId, reason, nowIso) {
    sub.vote.status = 'closed';
    sub.vote.result = optionId;
    sub.vote.closedAt = nowIso;
    sub.vote.closedBy = actor ? norm(actor.email) : '';
    sub.vote.closedByName = actor ? actor.name || '' : '';
    sub.vote.closeReason = reason;
  }
  function openVote(subIn, p, actor, v, nowIso, files) {
    var sub = clone(subIn);
    if (!canOpenVote(sub, p, actor)) throw fail('คุณไม่มีสิทธิ์เปิดโหวตในเรื่องนี้ หรือมีการโหวตที่ยังเปิดอยู่', 'forbidden');
    if (files && files.length) sub.files = (sub.files || []).concat(files);
    sub.vote = cleanVote(v, sub.files || [], actor, nowIso);
    sub.history.push(hist(actor, 'openVote', { at: nowIso, step: sub.currentStep || 0, comment: sub.vote.question, files: (files || []).slice() }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'voteOpened' };
  }
  function castVote(subIn, p, actor, optionId, comment, nowIso) {
    var sub = clone(subIn);
    if (!canVote(sub, p, actor)) throw fail('คุณไม่มีสิทธิ์โหวตในเรื่องนี้ หรือการโหวตปิดแล้ว', 'forbidden');
    if (!optionLabel(sub.vote, optionId)) throw fail('กรุณาเลือกตัวเลือกที่จะโหวต', 'invalid');
    var e = norm(actor.email);
    sub.vote.ballots = (sub.vote.ballots || []).filter(function (b) { return b.by !== e; });
    sub.vote.ballots.push({ by: e, byName: actor.name || '', seat: seatOf(p, e), option: optionId, at: nowIso, comment: cut(comment, 500) });
    sub.history.push(hist(actor, 'vote', { at: nowIso, step: sub.currentStep || 0, comment: 'เลือก "' + optionLabel(sub.vote, optionId) + '"' + (comment ? ' — ' + cut(comment, 500) : '') }));
    sub.updatedAt = nowIso;
    var t = tally(sub, p);
    var event = 'voted';
    if (!t.missing.length) {
      if (t.leaders.length === 1) { finishVote(sub, null, t.leaders[0], 'majority', nowIso); event = 'voteClosed'; }
      else {
        // คะแนนเท่ากัน: ใช้เสียงของประธานกรรมการชี้ขาด
        var chairBallot = ballotOf(sub, voteChair(p, sub));
        if (chairBallot && t.leaders.indexOf(chairBallot.option) >= 0) { finishVote(sub, null, chairBallot.option, 'chair', nowIso); event = 'voteClosed'; }
        else event = 'voteTie';
      }
    }
    return { sub: sub, event: event };
  }
  /** ปิดโหวตก่อนครบ หรือชี้ขาดเมื่อคะแนนเท่ากัน: ผลคือคะแนนสูงสุด ถ้าเท่ากันต้องระบุ option */
  function closeVote(subIn, p, actor, optionId, comment, nowIso) {
    var sub = clone(subIn);
    if (!canCloseVote(sub, p, actor)) throw fail('ปิดโหวตได้เฉพาะประธานกรรมการหรือเจ้าของโครงการ', 'forbidden');
    var t = tally(sub, p);
    if (!t.total) throw fail('ยังไม่มีผู้โหวต — ปิดโหวตไม่ได้', 'invalid');
    var pick = '';
    if (t.leaders.length === 1) pick = t.leaders[0];
    else {
      if (!optionId || t.leaders.indexOf(optionId) < 0) throw fail('คะแนนเท่ากัน — กรุณาเลือกแบบที่ชี้ขาดจากตัวเลือกที่ได้คะแนนสูงสุด', 'invalid');
      pick = optionId;
    }
    finishVote(sub, actor, pick, t.leaders.length > 1 ? 'casting' : 'manual', nowIso);
    sub.history.push(hist(actor, 'closeVote', { at: nowIso, step: sub.currentStep || 0, comment: 'ผลโหวต: "' + optionLabel(sub.vote, pick) + '"' + (comment ? ' — ' + cut(comment, 500) : '') }));
    sub.updatedAt = nowIso;
    return { sub: sub, event: 'voteClosed' };
  }

  // ---------- ระยะเวลาพิจารณา (SLA) ----------
  function slaSettings(p, settings) {
    var warn = +(p && p.slaWarnDays) || +(settings && settings.slaWarnDays) || 7;
    var late = +(p && p.slaLateDays) || +(settings && settings.slaLateDays) || 14;
    return { warn: warn, late: Math.max(late, warn) };
  }
  /** สถานะเวลาของเรื่องที่รอพิจารณา: อายุ (วัน) นับจากวันที่ได้รับในขั้นปัจจุบัน */
  function subSla(sub, p, settings, nowIso) {
    var res = { age: 0, totalAge: 0, dueAt: '', dueDays: 0, overdue: 0, left: 0, tone: 'ok' };
    if (!sub) return res;
    var now = new Date(nowIso || new Date().toISOString());
    res.totalAge = Math.max(0, (now - new Date(sub.submittedAt)) / DAY);
    if (sub.status !== 'pending') { res.tone = 'done'; return res; }
    var step = (sub.steps || [])[sub.currentStep || 0] || {};
    var start = new Date(sub.stepStartedAt || sub.submittedAt);
    res.age = Math.max(0, (now - start) / DAY);
    res.dueDays = +step.days || 0;
    if (res.dueDays) {
      var due = new Date(start.getTime() + res.dueDays * DAY);
      res.dueAt = due.toISOString();
      res.left = (due - now) / DAY;
      res.overdue = Math.max(0, -res.left);
    }
    var s = slaSettings(p, settings);
    res.tone = res.age >= s.late ? 'late' : res.age >= s.warn ? 'warn' : (res.overdue > 0 ? 'warn' : 'ok');
    return res;
  }

  // ---------- เอกสารที่ต้องส่ง ----------
  function reqDueText(req) {
    var t = DUE_TYPES[req.dueType] || DUE_TYPES.afterStart;
    return t.replace('{n}', String(+req.dueDays || 0));
  }
  function reqDueDate(req, p) {
    if (req.dueType === 'date') return req.dueDate || '';
    var n = +req.dueDays || 0;
    if (req.dueType === 'beforeEnd') return p.endDate ? addDaysIso(p.endDate, -n) : '';
    if (req.dueType === 'afterEnd') return p.endDate ? addDaysIso(p.endDate, n) : '';
    return p.startDate ? addDaysIso(p.startDate, n) : '';
  }
  /** สถานะเอกสารที่ต้องส่ง เทียบกับเรื่องที่ส่งมา (เรื่องที่อ้างถึงรายการนี้) */
  function reqStatus(req, p, subs, todayIso) {
    var due = reqDueDate(req, p);
    var linked = (subs || []).filter(function (s) { return s.requiredId === req.id && s.status !== 'cancelled'; })
      .sort(function (a, b) { return String(a.submittedAt).localeCompare(String(b.submittedAt)); });
    var first = linked[0] || null;
    var last = linked[linked.length - 1] || null;
    var res = { due: due, sub: last, firstAt: first ? first.submittedAt : '', state: 'none', lateDays: 0, overdueDays: 0, leftDays: null, tone: 'muted' };
    if (first && due) res.lateDays = Math.max(0, daysBetween(due, first.submittedAt.slice(0, 10)));
    // 1.0.11: ส่ง/อนุมัติแล้วนอกระบบ (ก่อนเริ่มใช้ระบบ หรือส่งเป็นหนังสือ) — ไม่ติดตาม/ไม่เตือนอีก
    if (!last && /^\d{4}-\d{2}-\d{2}$/.test(String(req.doneDate || ''))) {
      res.state = 'offline'; res.tone = 'ok'; res.firstAt = req.doneDate;
      if (due) res.lateDays = Math.max(0, daysBetween(due, req.doneDate));
      return res;
    }
    if (last) res.state = last.status;
    if (res.state === 'approved') { res.tone = 'ok'; return res; }
    if (due) {
      res.leftDays = daysBetween(todayIso, due);
      if (res.state === 'none' || res.state === 'rejected') {
        if (res.leftDays < 0) { res.overdueDays = -res.leftDays; res.tone = 'bad'; }
        else if (res.leftDays <= 7) res.tone = 'warn';
      } else res.tone = 'warn';
    }
    return res;
  }

  // ---------- การแจ้งเตือน ----------
  function levelOf(m) { return m.notify || DEFAULT_NOTIFY[m.role] || 'mine'; }

  /** ผู้รับอีเมล: action = ต้องดำเนินการ, info = เพื่อทราบ */
  function recipients(p, event, sub, actorEmail) {
    var actor = norm(actorEmail);
    var action = [], info = [];
    var all = members(p);
    var byLevel = function (levels) { return all.filter(function (m) { return levels.indexOf(levelOf(m)) >= 0; }).map(function (m) { return m.email; }); };
    var deciders = sub ? (sub.history || []).filter(function (h) { return h.action === 'approve' || h.action === 'reject'; }).map(function (h) { return h.by; }) : [];
    switch (event) {
      case 'submitted':
      case 'resubmitted':
        action = currentApprovers(sub, p);
        info = byLevel(['all']);
        break;
      case 'advanced':
        // 1.0.11: ผ่านขั้นกลางทาง — แจ้งผู้ส่งและผู้ที่รับ "ทุกเรื่อง" เท่านั้น
        // (หัวหน้า/ผู้พิจารณาขั้นก่อนหน้ารับเฉพาะผลสุดท้าย ลดอีเมลซ้ำและประหยัดโควตาอีเมลรายวัน)
        action = currentApprovers(sub, p);
        info = [sub.submittedBy].concat(byLevel(['all']));
        break;
      case 'approved':
      case 'rejected':
        // ผลการพิจารณาแจ้งผู้รับจ้างทุกคนในโครงการ (ผู้แทนบริษัทเดียวกัน) ยกเว้นผู้ที่ปิดการแจ้งเตือน
        info = [sub.submittedBy].concat(byLevel(['all', 'decisions']), deciders,
          all.filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; }));
        break;
      case 'commented':
        info = [sub.submittedBy].concat(currentApprovers(sub, p), byLevel(['all']), deciders);
        break;
      case 'nudged':
        action = currentApprovers(sub, p); // 1.0.43 เตือนเฉพาะผู้พิจารณาขั้นปัจจุบัน
        break;
      case 'cancelled':
        info = currentApprovers(subWithStatus(sub, 'pending'), p).concat(byLevel(['all']));
        break;
      case 'progress':
        info = byLevel(['all', 'decisions']);
        break;
      case 'voteOpened':
        action = tally(sub, p).missing;
        info = [sub.submittedBy].concat(byLevel(['all']));
        break;
      case 'voteTie':
        action = [voteChair(p, sub)];
        break;
      case 'voteClosed':
        action = currentApprovers(sub, p);
        info = [sub.submittedBy].concat(voters(p, sub), byLevel(['all', 'decisions']));
        break;
      default:
        break;
    }
    action = uniq(action).filter(function (e) { return e !== actor; });
    var none = all.filter(function (m) { return levelOf(m) === 'none'; }).map(function (m) { return m.email; });
    var mustTell = sub ? [norm(sub.submittedBy)] : [];
    info = uniq(info).filter(function (e) {
      return e !== actor && action.indexOf(e) < 0 && (none.indexOf(e) < 0 || mustTell.indexOf(e) >= 0);
    });
    return { action: action, info: info };
  }
  function subWithStatus(sub, status) { var s = clone(sub); s.status = status; return s; }

  // ---------- อีเมล ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  /** วันที่และเวลาแบบไทย (เวลาประเทศไทย UTC+7) */
  function thaiDateTime(iso, withTime) {
    if (!iso) return '–';
    var d = new Date(iso);
    if (isNaN(d)) return '–';
    var hasTime = withTime !== false && String(iso).length > 10;
    var t = hasTime ? new Date(d.getTime() + 7 * 3600e3) : d;
    var day = hasTime ? t.getUTCDate() : t.getDate();
    var mon = hasTime ? t.getUTCMonth() : t.getMonth();
    var yr = (hasTime ? t.getUTCFullYear() : t.getFullYear()) + 543;
    var s = day + ' ' + THAI_MONTHS[mon] + ' ' + String(yr).slice(-2);
    if (hasTime) {
      var hh = t.getUTCHours(), mm = t.getUTCMinutes();
      s += ' ' + (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm + ' น.';
    }
    return s;
  }
  /**
   * ลิงก์ไปยังหน้าในระบบ — ถ้า appUrl มีข้อมูลเชื่อมต่อ (#/connect?…) จะพาเครื่องที่ยังไม่เคยเชื่อมต่อเข้าระบบของทีมก่อน
   * แล้วเปิดหน้านั้น (to=…) ให้ทันที (1.0.11)
   */
  function pageLink(appUrl, path) {
    if (!appUrl) return '';
    var s = String(appUrl);
    var base = s.split('#')[0];
    var m = s.match(/#\/connect\?([^#]*)$/);
    return m ? base + '#/connect?' + m[1] + '&to=' + encodeURIComponent(path) : base + '#' + path;
  }
  function appLink(appUrl, p, sub) {
    return pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + (sub ? '/subs/' + encodeURIComponent(sub.id) : ''));
  }
  function layout(title, lead, rows, body, link, linkLabel) {
    var rowHtml = rows.map(function (r) {
      return '<tr><td style="padding:4px 12px 4px 0;color:#737D90;white-space:nowrap;vertical-align:top">' + esc(r[0]) + '</td><td style="padding:4px 0;color:#172238">' + r[1] + '</td></tr>';
    }).join('');
    return '<div style="font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:1.6;color:#172238;max-width:620px">' +
      '<div style="border-left:4px solid #E8590C;padding:4px 0 4px 14px;margin-bottom:14px"><div style="font-size:12px;color:#737D90">ระบบติดตามโครงการ</div>' +
      '<div style="font-size:18px;font-weight:bold">' + esc(title) + '</div></div>' +
      (lead ? '<p style="margin:0 0 12px">' + lead + '</p>' : '') +
      '<table style="border-collapse:collapse;margin:0 0 12px">' + rowHtml + '</table>' +
      (body || '') +
      (link ? '<p style="margin:18px 0"><a href="' + esc(link) + '" style="background:#1D4F91;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block">' + esc(linkLabel || 'เปิดในระบบ') + '</a></p>' : '') +
      '<p style="font-size:12px;color:#737D90;margin-top:20px">อีเมลนี้ส่งอัตโนมัติจากระบบติดตามโครงการ ปรับการรับอีเมลได้ที่เจ้าของโครงการ</p></div>';
  }

  var VERB = {
    submit: 'ส่งเรื่องเข้ามา',
    resubmit: 'แก้ไขและส่งเรื่องใหม่',
    approve: 'พิจารณาให้ผ่าน',
    reject: 'พิจารณาว่าไม่ผ่าน',
    comment: 'แสดงความเห็น',
    cancel: 'ยกเลิกเรื่อง',
    openVote: 'เปิดให้คณะกรรมการโหวตเลือกรูปแบบ',
    vote: 'โหวต',
    closeVote: 'ปิดโหวต',
  };

  var EVENT_TEXT = {
    submitted: { action: 'มีเรื่องรอคุณพิจารณา', info: 'มีเรื่องใหม่ส่งเข้ามา' },
    resubmitted: { action: 'มีเรื่องแก้ไขส่งใหม่ รอคุณพิจารณา', info: 'มีเรื่องแก้ไขส่งใหม่' },
    advanced: { action: 'มีเรื่องรอคุณพิจารณา (ผ่านขั้นก่อนหน้าแล้ว)', info: 'เรื่องผ่านการพิจารณาขั้นที่' },
    approved: { action: 'ผลการพิจารณา: ผ่าน', info: 'ผลการพิจารณา: ผ่าน' },
    rejected: { action: 'ผลการพิจารณา: ไม่ผ่าน', info: 'ผลการพิจารณา: ไม่ผ่าน' },
    commented: { action: 'มีความเห็นใหม่', info: 'มีความเห็นใหม่' },
    nudged: { action: 'เตือน: เรื่องรอคุณพิจารณา', info: 'เตือน: เรื่องรอคุณพิจารณา' },
    cancelled: { action: 'เรื่องถูกยกเลิก', info: 'เรื่องถูกยกเลิก' },
    voteOpened: { action: 'ขอให้โหวตเลือกรูปแบบ', info: 'เปิดโหวตเลือกรูปแบบ' },
    voteTie: { action: 'ผลโหวตเท่ากัน รอประธานชี้ขาด', info: 'ผลโหวตเท่ากัน' },
    voteClosed: { action: 'ได้ผลโหวตแล้ว — ดำเนินการพิจารณาต่อได้', info: 'ผลโหวตเลือกรูปแบบ' },
  };
  function voteHtml(sub, p) {
    var v = sub.vote;
    if (!v) return '';
    var t = tally(sub, p);
    var items = (v.options || []).map(function (o) {
      var win = v.status === 'closed' && v.result === o.id;
      return '<li style="margin:2px 0">' + (win ? '<b>✔ ' : '') + esc(o.label) + (win ? '</b>' : '') +
        (o.detail ? ' <span style="color:#737D90">— ' + esc(o.detail) + '</span>' : '') +
        ' <span style="color:#737D90">(' + (t.counts[o.id] || 0) + ' เสียง)</span></li>';
    }).join('');
    return '<p style="margin:10px 0 4px"><b>' + esc(v.question) + '</b> <span style="color:#737D90">— โหวตแล้ว ' + t.total + '/' + t.eligible + ' คน</span></p>' +
      '<ul style="margin:0 0 8px;padding-left:20px">' + items + '</ul>';
  }

  function isVoteEv(ev) { return ev === 'voteOpened' || ev === 'voteTie' || ev === 'voteClosed'; }
  /** อีเมลแจ้งเรื่องอนุมัติ — kind: 'action' | 'info' */
  function subEmail(event, p, sub, actor, kind, appUrl, settings) {
    var t = EVENT_TEXT[event] || { action: event, info: event };
    var step = (sub.steps || [])[sub.currentStep || 0] || {};
    var last = (sub.history || [])[sub.history.length - 1] || {};
    var head = t[kind] || t.info;
    if (event === 'voteClosed' && sub.vote) head = (kind === 'action' ? t.action : 'ผลโหวต') + ': ' + optionLabel(sub.vote, sub.vote.result);
    if (event === 'advanced' && kind === 'info') head = 'ผ่านขั้น "' + ((sub.steps[(sub.currentStep || 1) - 1] || {}).label || '') + '" แล้ว';
    var code = p.code ? '[' + p.code + '] ' : '';
    var subject = code + head + ' — ' + subNo(sub) + ' ' + sub.title;
    var sla = subSla(sub, p, settings, last.at || sub.updatedAt);
    var actorName = actor.name || actor.email;
    var actorRole = (ROLES[roleOf(p, actor.email)] || {}).label || '';
    var rows = [
      ['โครงการ', esc(p.name)],
      ['เรื่อง', esc(subNo(sub) + ' ' + sub.title) + (sub.rev > 1 ? ' (ครั้งที่ ' + sub.rev + ')' : '')],
      ['หมวด', esc(sub.category)],
      ['ผู้ส่ง', esc(sub.submittedByName || sub.submittedBy)],
      ['ได้รับเมื่อ', esc(thaiDateTime(sub.stepStartedAt || sub.submittedAt))],
    ];
    if (sub.status === 'pending') {
      rows.push(['ขั้นตอนปัจจุบัน', esc('ขั้นที่ ' + ((sub.currentStep || 0) + 1) + '/' + sub.steps.length + ' ' + (step.label || ''))]);
      if (sla.dueAt) rows.push(['ต้องพิจารณาภายใน', esc(step.days + ' วัน (ภายใน ' + thaiDateTime(sla.dueAt) + ')')]);
    } else {
      rows.push(['สถานะ', '<b>' + esc((SUB_STATUS[sub.status] || {}).label || sub.status) + '</b>']);
    }
    var body = '';
    if (event === 'submitted' || event === 'resubmitted') {
      if (sub.detail) body += '<div style="background:#F0F2EE;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(sub.detail) + '</div>';
    } else if (last.comment && !isVoteEv(event)) {
      body += '<p style="margin:0 0 4px;color:#737D90">' + (last.action === 'reject' ? 'เหตุผลที่ไม่ผ่าน' : 'ความเห็น') + ' — ' + esc(actorName) + (actorRole ? ' (' + esc(actorRole) + ')' : '') + '</p>' +
        '<div style="background:' + (last.action === 'reject' ? '#FBE6E3' : '#F0F2EE') + ';padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(last.comment) + '</div>';
    }
    var isVote = event === 'voteOpened' || event === 'voteTie' || event === 'voteClosed';
    if (isVote || ((event === 'submitted' || event === 'resubmitted') && sub.vote)) body += voteHtml(sub, p);
    var nFiles = (last.files || []).length;
    if (nFiles) body += '<p style="color:#737D90">แนบไฟล์ ' + nFiles + ' ไฟล์ — เปิดดูในระบบ</p>';
    var who = '<b>' + esc(actorName) + '</b>' + (actorRole ? ' (' + esc(actorRole) + ')' : '');
    var lead;
    if (event === 'voteOpened') lead = kind === 'action' ? who + ' เปิดให้คณะกรรมการโหวตเลือกรูปแบบ — กรุณาเข้าระบบเพื่อเลือกแบบที่เห็นสมควร' : who + ' เปิดให้คณะกรรมการโหวตเลือกรูปแบบ';
    else if (event === 'voteTie') lead = 'กรรมการโหวตครบแล้วแต่คะแนนเท่ากัน — กรุณาเข้าระบบเพื่อชี้ขาด';
    else if (event === 'voteClosed') lead = 'การโหวตได้ข้อยุติแล้ว: <b>' + esc(optionLabel(sub.vote, sub.vote && sub.vote.result)) + '</b>' + (kind === 'action' ? ' — กรุณาพิจารณาเรื่องนี้ต่อในระบบ' : '');
    else lead = kind === 'action'
      ? who + ' ' + esc(VERB[last.action] || 'ส่งเรื่องเข้ามา') + ' — กรุณาพิจารณา <b>ผ่าน</b> หรือ <b>ไม่ผ่าน</b> พร้อมระบุเหตุผลในระบบ'
      : who + ' ' + esc(VERB[last.action] || '');
    var html = layout(head, lead, rows, body, appLink(appUrl, p, sub), event === 'voteOpened' && kind === 'action' ? 'เปิดเพื่อโหวต' : kind === 'action' ? 'เปิดเพื่อพิจารณา' : 'ดูรายละเอียด');
    return { subject: subject, html: html };
  }

  /** อีเมลทั้งหมดของเหตุการณ์หนึ่ง: [{ to, kind, event, subject, html }] — ส่งเรื่องที่มีโหวต แจ้งกรรมการให้โหวตด้วย */
  function mailPlan(p, event, sub, actor, appUrl, settings) {
    var out = [];
    var rc = recipients(p, event, sub, actor.email);
    var mk = function (to, kind, ev) {
      var m = subEmail(ev, p, sub, actor, kind, appUrl, settings);
      return { to: to, kind: kind, event: ev, subject: m.subject, html: m.html };
    };
    if (rc.action.length) out.push(mk(rc.action, 'action', event));
    if (rc.info.length) out.push(mk(rc.info, 'info', event));
    // 1.0.38 ผู้ถูก @กล่าวถึง ได้รับอีเมลเสมอ (แม้ตั้งไม่รับอีเมลเพื่อทราบ)
    if (event === 'commented' && sub && sub.history && sub.history.length) {
      var lastH = sub.history[sub.history.length - 1];
      var ment = (lastH.mentions || []).filter(function (e) { return validEmail(e) && rc.action.indexOf(e) < 0 && rc.info.indexOf(e) < 0 && e !== norm(actor.email); });
      if (ment.length) {
        var mm = mk(ment, 'info', event);
        mm.subject = (p.code ? '[' + p.code + '] ' : '') + (actor.name || actor.email) + ' กล่าวถึงคุณ — ' + subNo(sub) + ' ' + sub.title;
        out.push(mm);
      }
    }
    if ((event === 'submitted' || event === 'resubmitted') && sub && sub.vote && sub.vote.status === 'open') {
      var extra = recipients(p, 'voteOpened', sub, actor.email).action.filter(function (e) { return rc.action.indexOf(e) < 0; });
      if (extra.length) out.push(mk(extra, 'action', 'voteOpened'));
    }
    return out;
  }

  function progressEmail(p, update, actor, appUrl, info) {
    info = info || {};
    var code = p.code ? '[' + p.code + '] ' : '';
    var pct = function (r) { return r == null ? '–' : (r * 100).toFixed(1) + '%'; };
    var rows = [
      ['โครงการ', esc(p.name)],
      ['วันที่บันทึก', esc(thaiDateTime(update.date, false)) + (update.week ? ' (สัปดาห์ที่ ' + esc(update.week) + ')' : '')],
      ['ผลงานสะสม', '<b>' + esc(pct(info.actual)) + '</b>' + (info.plan != null ? ' — แผน ' + esc(pct(info.plan)) : '')],
      ['ผู้บันทึก', esc(actor.name || actor.email)],
    ];
    var body = '';
    if (update.note) body += '<p style="margin:0 0 4px;color:#737D90">ผลการดำเนินงาน</p><div style="background:#F0F2EE;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(update.note) + '</div>';
    if (update.issues) body += '<p style="margin:10px 0 4px;color:#B86E00">ปัญหาและอุปสรรค</p><div style="background:#FCEFD8;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(update.issues) + '</div>';
    return {
      subject: code + 'อัปเดตความคืบหน้า ' + pct(info.actual) + ' — ' + p.name,
      html: layout('อัปเดตความคืบหน้าโครงการ', '', rows, body, appLink(appUrl, p), 'ดูโครงการ'),
    };
  }

  function inviteEmail(p, member, actor, appUrl, mode) {
    var role = ROLES[member.role] || {};
    var how = mode === 'gas' ? 'เปิดลิงก์ด้านล่าง แล้วเข้าสู่ระบบด้วยอีเมลนี้ (ระบบจะส่งรหัสยืนยัน 6 หลักให้ทางอีเมล)'
      : (mode === 'sharepoint' || mode === 'onedrive') ? 'เปิดลิงก์ด้านล่าง แล้วลงชื่อเข้าใช้ด้วยบัญชี Microsoft ของคุณ (ต้องเป็นบัญชีของอีเมลนี้)' : 'เปิดลิงก์ด้านล่างเพื่อเข้าใช้งาน';
    return {
      subject: (p.code ? '[' + p.code + '] ' : '') + 'คุณได้รับแต่งตั้งเป็น' + (role.label || member.role) + ' — ' + p.name,
      html: layout('แต่งตั้งเป็น' + (role.label || member.role), esc(actor.name || actor.email) + ' แต่งตั้งคุณเป็นสมาชิกของโครงการ',
        [['โครงการ', esc(p.name)], ['บทบาท', '<b>' + esc(role.label || member.role) + '</b>'], ['สิทธิ์', esc(role.desc || '')]],
        '<p>' + esc(how) + '</p>', appLink(appUrl, p), 'เปิดโครงการ'),
    };
  }

  function reminderEmail(p, pendingSubs, dueReqs, appUrl, settings, nowIso, toFix) {
    var rows = [['โครงการ', esc(p.name)]];
    var body = '';
    if ((toFix || []).length) {
      body += '<p style="margin:8px 0 4px"><b>เรื่องที่ไม่ผ่านการพิจารณา รอแก้ไขส่งใหม่</b></p><ul style="margin:0;padding-left:20px">' + toFix.map(function (s) {
        var last = (s.history || []).filter(function (h) { return h.action === 'reject'; }).pop() || {};
        return '<li>' + esc(subNo(s) + ' ' + s.title) + ' — ตีกลับเมื่อ ' + esc(thaiDateTime(s.closedAt, false)) + (last.comment ? '<br><span style="color:#737D90">เหตุผล: ' + esc(cut(last.comment, 300)) + '</span>' : '') + '</li>';
      }).join('') + '</ul><p style="margin:4px 0 0;color:#737D90;font-size:13px">แก้ไขแล้วกด "ส่งใหม่" ในเรื่องเดิม หรือกด "ยกเลิกเรื่อง" หากไม่ดำเนินการต่อ</p>';
    }
    if (pendingSubs.length) {
      body += '<p style="margin:8px 0 4px"><b>เรื่องที่รอพิจารณานาน</b></p><ul style="margin:0;padding-left:20px">' + pendingSubs.map(function (s) {
        var sla = subSla(s, p, settings, nowIso);
        return '<li>' + esc(subNo(s) + ' ' + s.title) + ' — ค้าง ' + Math.floor(sla.age) + ' วัน' + (sla.overdue >= 1 ? ' (เกินกำหนด ' + Math.floor(sla.overdue) + ' วัน)' : sla.overdue > 0 ? ' (เกินกำหนดแล้ว)' : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (dueReqs.length) {
      body += '<p style="margin:12px 0 4px"><b>เอกสารที่ต้องส่ง</b></p><ul style="margin:0;padding-left:20px">' + dueReqs.map(function (r) {
        return '<li>' + esc(r.req.title) + ' — ' + (r.st.overdueDays ? 'เลยกำหนด ' + r.st.overdueDays + ' วัน' : 'ครบกำหนด ' + esc(thaiDateTime(r.st.due, false))) + '</li>';
      }).join('') + '</ul>';
    }
    return {
      subject: (p.code ? '[' + p.code + '] ' : '') + 'เตือน: มีงานค้างในโครงการ ' + p.name,
      html: layout('สรุปงานค้าง', '', rows, body, appLink(appUrl, p), 'เปิดโครงการ'),
    };
  }


  // ---------- สมาชิกแผนก ห้องสนทนา และการประชุม (1.0.4) ----------
  /** สมาชิกแผนก (ผู้ดูแลระบบกำหนดเป็นรายชื่ออีเมล): ดูทุกโครงการได้แบบอ่านอย่างเดียว คุยในห้องแผนก และอ่านห้องสนทนาของโครงการอื่น */
  function isDept(settings, user) {
    if (!user || !user.email) return false;
    var list = parseList(settings && settings.deptMembers).filter(function (x) { return x.charAt(0) !== '@'; });
    return list.indexOf(norm(user.email)) >= 0;
  }
  var CHANNELS = {
    dept: { label: 'ห้องแผนก', desc: 'คุยกันภายในแผนก — เฉพาะสมาชิกแผนก ผู้บริหาร และผู้ดูแลระบบ' },
    project: { label: 'ห้องโครงการ', desc: 'สมาชิกโครงการทุกคน รวมผู้รับจ้าง' },
    internal: { label: 'ภายใน กฟผ.', desc: 'สมาชิกโครงการที่ไม่ใช่ผู้รับจ้าง (สมาชิกแผนกอ่านได้)' },
    meeting: { label: 'ห้องประชุม', desc: 'ความเห็นต่อการประชุมครั้งนั้น' },
  };
  var AUDIENCES = { project: 'ประชุมโครงการ (รวมผู้รับจ้าง)', internal: 'ประชุมภายใน กฟผ. (ไม่รวมผู้รับจ้าง)', dept: 'ประชุมแผนก' };
  var MEETING_STATUS = { scheduled: 'นัดแล้ว', done: 'ประชุมแล้ว', cancelled: 'ยกเลิก' };
  /** 1.0.22 รูปแบบการประชุม: ที่สถานที่จริง · ออนไลน์ผ่าน Microsoft Teams · ทั้งสองแบบ */
  var MEETING_MODES = { onsite: 'ประชุมที่สถานที่', teams: 'ออนไลน์ (Microsoft Teams)', hybrid: 'ที่สถานที่ + Microsoft Teams' };
  /** รูปแบบของการประชุม (ข้อมูลก่อน 1.0.22 ไม่มี mode: เดาจากสถานที่/ลิงก์) */
  function meetingMode(m) {
    if (m && MEETING_MODES[m.mode]) return m.mode;
    return m && m.link ? (m.place ? 'hybrid' : 'teams') : 'onsite';
  }
  /** ลิงก์ Teams: แกะลิงก์ที่ Outlook ห่อไว้ (safelinks) · คืน '' ถ้าไม่ใช่ https */
  function teamsLink(url) {
    url = String(url == null ? '' : url).trim();
    var m = /^https:\/\/[^/]*safelinks\.protection\.outlook\.com\/.*[?&]url=([^&]+)/i.exec(url);
    if (m) { try { url = decodeURIComponent(m[1]); } catch (e) { /* ใช้ตามเดิม */ } }
    return /^https:\/\/\S+$/i.test(url) ? url : '';
  }
  function isTeamsLink(url) {
    var h = /^https:\/\/([^/?#:]+)/i.exec(String(url || ''));
    return !!h && /(^|\.)(teams\.microsoft\.com|teams\.live\.com|teams\.microsoft\.us|gov\.teams\.microsoft\.us)$/i.test(h[1]);
  }
  /** ไฟล์ปฏิทิน (.ics) — method: PUBLISH (เชิญ/แก้ไข/เตือน) หรือ CANCEL (ยกเลิก) · เวลาในระบบเป็นเวลาไทย */
  function meetingIcs(m, p, appUrl, method) {
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var utc = function (local, addMin) {
      var t = Date.parse(String(local || '') + ':00+07:00');
      var d = new Date((isFinite(t) ? t : Date.now()) + (addMin || 0) * 60000);
      return d.getUTCFullYear() + two(d.getUTCMonth() + 1) + two(d.getUTCDate()) + 'T' + two(d.getUTCHours()) + two(d.getUTCMinutes()) + two(d.getUTCSeconds()) + 'Z';
    };
    var e = function (x) { return String(x || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, function (c) { return '\\' + c; }); };
    var mode = meetingMode(m);
    var where = mode === 'teams' ? 'Microsoft Teams' : mode === 'hybrid' ? (m.place ? m.place + ' / ' : '') + 'Microsoft Teams' : (m.place || '');
    var desc = [m.link ? 'เข้าร่วมประชุม Microsoft Teams: ' + m.link : (mode !== 'onsite' ? 'ลิงก์ Microsoft Teams จะแจ้งภายหลัง' : ''),
      m.agenda ? 'วาระการประชุม:\n' + m.agenda : '', appUrl ? pageLink(appUrl, '/meetings/' + encodeURIComponent(m.id)) : ''].filter(Boolean).join('\n\n');
    var cancel = method === 'CANCEL' || m.status === 'cancelled';
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ProjectTracker//TH', 'CALSCALE:GREGORIAN', 'METHOD:' + (cancel ? 'CANCEL' : 'PUBLISH'), 'BEGIN:VEVENT',
      'UID:' + m.id + '@project-tracker', 'DTSTAMP:' + utc(null), 'SEQUENCE:' + Math.max(0, Math.floor(((Date.parse(m.updatedAt || '') || 1577836800000) - 1577836800000) / 60000)),
      'DTSTART:' + utc(m.startAt), 'DTEND:' + utc(m.startAt, +m.durationMin || 60),
      'SUMMARY:' + e((p && p.code ? '[' + p.code + '] ' : '') + m.title), where ? 'LOCATION:' + e(where) : '', 'DESCRIPTION:' + e(desc),
      m.link ? 'URL:' + m.link : '', 'STATUS:' + (cancel ? 'CANCELLED' : 'CONFIRMED'), 'END:VEVENT', 'END:VCALENDAR'];
    // พับบรรทัดยาวเกิน 75 ไบต์ตาม RFC 5545 (ภาษาไทยใช้ 3 ไบต์ต่ออักษร)
    var fold = function (line) {
      var out = '', n = 0;
      for (var i = 0; i < line.length; i++) {
        var c = line.charAt(i), code = line.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < line.length) { c += line.charAt(++i); }
        var b = code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xD800 && code <= 0xDBFF ? 4 : 3;
        if (n + b > 74) { out += '\r\n '; n = 1; }
        out += c; n += b;
      }
      return out;
    };
    return lines.filter(Boolean).map(fold).join('\r\n');
  }
  var MAX_MSG = 2000;
  function deptAccess(user) { return !!(user && (user.isDept || user.isAdmin || user.isExec)); }
  function isAttendee(m, user) { return !!(m && user && (m.attendees || []).map(norm).indexOf(norm(user.email)) >= 0); }
  function insider(p, user) {
    if (!p || !user) return false;
    if (isOwner(p, user)) return true;
    var r = roleOf(p, user.email);
    return !!r && r !== 'contractor';
  }
  function canSeeMeeting(m, p, user) {
    if (!m || !user) return false;
    if (isAttendee(m, user) || norm(m.createdBy) === norm(user.email)) return true;
    if (m.audience === 'dept') return deptAccess(user);
    if (!p || !canView(p, user)) return false;
    if (m.audience === 'internal') return roleOf(p, user.email) !== 'contractor';
    return true;
  }
  /** อ่านห้องได้หรือไม่: ch = dept | project | internal | meeting */
  function canReadChannel(ch, p, user, meeting) {
    if (!user || !user.email) return false;
    if (ch === 'dept') return deptAccess(user);
    if (ch === 'meeting') return canSeeMeeting(meeting, p, user);
    if (!p || !canView(p, user)) return false;
    if (ch === 'internal') return roleOf(p, user.email) !== 'contractor';
    return ch === 'project';
  }
  /** ส่งข้อความได้หรือไม่ — สมาชิกแผนก/ผู้บริหารอ่านห้องของโครงการอื่นได้อย่างเดียว */
  function canPostChannel(ch, p, user, meeting) {
    if (!canReadChannel(ch, p, user, meeting)) return false;
    if (ch === 'dept') return true;
    if (ch === 'meeting') return isAttendee(meeting, user) || norm(meeting.createdBy) === norm(user.email) || canPostChannel(meeting.audience, p, user);
    if (user.isAdmin) return true;
    if (ch === 'internal') return insider(p, user);
    return isOwner(p, user) || !!roleOf(p, user.email);
  }
  function canCreateMeeting(audience, p, user) {
    if (!user || !user.email || !AUDIENCES[audience]) return false;
    if (audience === 'dept') return !!(user.isDept || user.isAdmin || user.isExec);
    if (!p) return false;
    if (user.isAdmin || isOwner(p, user)) return true;
    var r = roleOf(p, user.email);
    return !!r && r !== 'contractor' && r !== 'viewer';
  }
  function canEditMeeting(m, p, user) {
    if (!m || !user || !user.email) return false;
    if (norm(m.createdBy) === norm(user.email) || user.isAdmin) return true;
    if (m.audience === 'dept') return false;
    return !!p && (isOwner(p, user) || can(p, user, 'editProject'));
  }
  function canToggleAction(m, p, user, action) {
    return canEditMeeting(m, p, user) || (!!action && !!user && norm(action.owner) === norm(user.email));
  }
  /** ข้อความใหม่ — input: { id, projectId, channel, refId, text, files } */
  function newMessage(input, p, actor, nowIso, meeting) {
    var ch = input.channel;
    if (!CHANNELS[ch]) throw fail('ไม่รู้จักห้องสนทนานี้', 'invalid');
    if (!canPostChannel(ch, p, actor, meeting)) throw fail('คุณอ่านห้องนี้ได้อย่างเดียว — พิมพ์ได้เฉพาะสมาชิกของห้อง', 'forbidden');
    var text = cut(input.text, MAX_MSG);
    var files = (input.files || []).slice(0, 10);
    if (!text && !files.length) throw fail('กรุณาพิมพ์ข้อความ', 'invalid');
    return {
      id: input.id, projectId: ch === 'dept' ? '' : (meeting ? meeting.projectId || '' : (p ? p.id : '')),
      channel: ch, refId: ch === 'meeting' ? meeting.id : '',
      by: norm(actor.email), byName: actor.name || '', at: nowIso, text: text, files: files, deleted: false, editedAt: '',
    };
  }
  function canDeleteMessage(msg, user) { return !!msg && !!user && !msg.deleted && (norm(msg.by) === norm(user.email) || !!user.isAdmin); }
  function validLocalDT(v) { return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(v || '')); }
  /** ตรวจและจัดรูปการประชุม — existing = ฉบับเดิม (แก้ไข) */
  function cleanMeeting(input, p, actor, nowIso, existing) {
    input = input || {};
    var audience = existing ? existing.audience : input.audience;
    if (!AUDIENCES[audience]) throw fail('กรุณาเลือกประเภทการประชุม', 'invalid');
    if (existing ? !canEditMeeting(existing, p, actor) : !canCreateMeeting(audience, p, actor)) throw fail('คุณไม่มีสิทธิ์นัดหรือแก้ไขการประชุมนี้', 'forbidden');
    var title = cut(input.title, 200);
    if (!title) throw fail('กรุณาระบุหัวข้อการประชุม', 'invalid');
    if (!validLocalDT(input.startAt)) throw fail('กรุณาระบุวันและเวลาประชุม', 'invalid');
    // 1.0.22 รูปแบบการประชุม · ลิงก์ Microsoft Teams (ประชุมที่สถานที่อย่างเดียวไม่เก็บลิงก์)
    var mode = MEETING_MODES[input.mode] ? input.mode : meetingMode(input);
    var rawLink = cut(input.link, 1000);
    var link = mode === 'onsite' ? '' : cut(teamsLink(rawLink), 500);
    if (mode !== 'onsite' && rawLink && !link) throw fail('ลิงก์ประชุม Microsoft Teams ต้องขึ้นต้นด้วย https://', 'invalid');
    var seen = {}, attendees = [];
    (Array.isArray(input.attendees) ? input.attendees : parseList(input.attendees)).forEach(function (e) {
      e = norm(e);
      if (!e || seen[e]) return;
      if (!validEmail(e)) throw fail('อีเมลผู้เข้าประชุม "' + e + '" ไม่ถูกต้อง', 'invalid');
      if (audience !== 'project' && p && roleOf(p, e) === 'contractor') throw fail(e + ' เป็นผู้รับจ้าง — เชิญได้เฉพาะ "ประชุมโครงการ"', 'invalid');
      seen[e] = 1; attendees.push(e);
    });
    if (attendees.length > 80) throw fail('ผู้เข้าประชุมได้ไม่เกิน 80 คน', 'invalid');
    var acts = (input.actions || []).slice(0, 60).map(function (a, i) {
      var owner = norm(a.owner);
      return {
        id: a.id || ('A' + (i + 1) + '-' + Date.parse(nowIso).toString(36)), text: cut(a.text, 300), owner: validEmail(owner) ? owner : '',
        due: /^\d{4}-\d{2}-\d{2}$/.test(String(a.due || '')) ? a.due : '', done: !!a.done, doneAt: a.done ? (a.doneAt || nowIso) : '',
      };
    }).filter(function (a) { return a.text; });
    var status = MEETING_STATUS[input.status] ? input.status : (existing ? existing.status : 'scheduled');
    return {
      id: existing ? existing.id : input.id, projectId: audience === 'dept' ? '' : (p ? p.id : ''), audience: audience,
      title: title, startAt: input.startAt, durationMin: Math.min(600, Math.max(15, Math.round(+input.durationMin || 60))),
      mode: mode, place: cut(input.place, 200), link: link, attendees: attendees, agenda: cut(input.agenda, 4000),
      minutes: cut(input.minutes, 20000), actions: acts, status: status,
      createdBy: existing ? existing.createdBy : norm(actor.email), createdByName: existing ? existing.createdByName : (actor.name || ''),
      createdAt: existing ? existing.createdAt : nowIso, updatedAt: nowIso, updatedBy: norm(actor.email), updatedByName: actor.name || '',
    };
  }
  /** สลับสถานะงานที่มอบหมาย (ผู้รับผิดชอบงานนั้นกดเองได้) */
  function toggleAction(m, p, actor, actionId, done, nowIso) {
    var out = clone(m);
    var a = (out.actions || []).filter(function (x) { return x.id === actionId; })[0];
    if (!a) throw fail('ไม่พบงานที่มอบหมายนี้', 'invalid');
    if (!canToggleAction(m, p, actor, a)) throw fail('เฉพาะผู้รับผิดชอบงานหรือผู้จัดการประชุมเท่านั้น', 'forbidden');
    a.done = !!done; a.doneAt = done ? nowIso : '';
    out.updatedAt = nowIso; out.updatedBy = norm(actor.email); out.updatedByName = actor.name || '';
    return out;
  }
  function meetingWhen(m) {
    if (!validLocalDT(m.startAt)) return '–';
    var d = m.startAt.slice(0, 10), t = m.startAt.slice(11, 16);
    var end = new Date(Date.parse(m.startAt + ':00Z') + (+m.durationMin || 60) * 60000).toISOString().slice(11, 16);
    return thaiDateTime(d, false) + ' เวลา ' + t + '–' + end + ' น.';
  }
  /** อีเมลการประชุม — kind: invite | update | minutes | cancel */
  function meetingEmail(kind, m, p, actor, appUrl) {
    var head = { invite: 'เชิญประชุม', update: 'เปลี่ยนแปลงการประชุม', minutes: 'บันทึกการประชุม', cancel: 'ยกเลิกการประชุม', remind: 'เตือนการประชุมพรุ่งนี้' }[kind] || 'การประชุม';
    var code = p && p.code ? '[' + p.code + '] ' : '';
    var rows = [['เรื่อง', '<b>' + esc(m.title) + '</b>'], ['วันเวลา', esc(meetingWhen(m))]];
    if (p) rows.unshift(['โครงการ', esc(p.name)]);
    var mode = meetingMode(m);
    rows.push(['รูปแบบ', esc(MEETING_MODES[mode])]);
    if (m.place && mode !== 'teams') rows.push(['สถานที่', esc(m.place)]);
    if (mode !== 'onsite') rows.push(['Microsoft Teams', m.link ? '<a href="' + esc(m.link) + '">เข้าร่วมประชุม</a>' : 'ลิงก์จะแจ้งภายหลัง']);
    rows.push(['ผู้นัดประชุม', esc(m.createdByName || m.createdBy)]);
    var body = '';
    // ปุ่มเข้าร่วม Teams เด่นกว่าลิงก์อื่น
    if (mode !== 'onsite' && m.link && kind !== 'cancel' && kind !== 'minutes') body += '<p style="margin:12px 0"><a href="' + esc(m.link) + '" style="background:#4B53BC;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:bold">เข้าร่วมประชุม Microsoft Teams</a></p>';
    if (kind !== 'minutes' && m.agenda) body += '<p style="margin:8px 0 4px"><b>วาระการประชุม</b></p><div style="background:#F0F2EE;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(m.agenda) + '</div>';
    if (kind === 'minutes') {
      if (m.minutes) body += '<p style="margin:8px 0 4px"><b>สรุปการประชุม</b></p><div style="background:#F0F2EE;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(m.minutes) + '</div>';
      var acts = (m.actions || []);
      if (acts.length) body += '<p style="margin:12px 0 4px"><b>งานที่มอบหมาย</b></p><ul style="margin:0;padding-left:20px">' + acts.map(function (a) {
        return '<li>' + (a.done ? '✔ ' : '') + esc(a.text) + (a.owner ? ' — ' + esc(p ? memberName(p, a.owner) : a.owner) : '') + (a.due ? ' (ภายใน ' + esc(thaiDateTime(a.due, false)) + ')' : '') + '</li>';
      }).join('') + '</ul>';
    }
    var link = pageLink(appUrl, '/meetings/' + encodeURIComponent(m.id));
    if (kind !== 'minutes') body += '<p style="margin:10px 0 0;font-size:12px;color:#737D90">แนบไฟล์ปฏิทิน (invite.ics) — เปิดเพื่อเพิ่มลงปฏิทิน Outlook / Google / มือถือ</p>';
    return {
      attachments: kind === 'minutes' ? [] : [{ name: kind === 'cancel' ? 'cancel.ics' : 'invite.ics', mime: 'text/calendar', content: meetingIcs(m, p, appUrl, kind === 'cancel' ? 'CANCEL' : 'PUBLISH') }],
      subject: code + head + ': ' + m.title + (kind === 'minutes' ? '' : ' — ' + meetingWhen(m)),
      html: layout(head, kind === 'remind' ? 'คุณมีนัดประชุมในวันพรุ่งนี้' : esc(actor.name || actor.email) + (kind === 'cancel' ? ' ยกเลิกการประชุมนี้' : kind === 'minutes' ? ' ส่งบันทึกการประชุม' : ' เชิญคุณเข้าร่วมประชุม'), rows, body, link, 'เปิดการประชุมในระบบ'),
    };
  }


  // ---------- รายงานประจำวัน คลังแบบฟอร์ม และรายงานทางอีเมล (1.0.5) ----------
  var WEATHER = { clear: 'แจ่มใส', cloudy: 'มีเมฆ', rain: 'ฝนตก', heavy: 'ฝนตกหนัก', storm: 'พายุ' };
  var LIB_KINDS = { form: 'แบบฟอร์ม', regulation: 'กฎหมาย/ระเบียบ', standard: 'มาตรฐานงาน', manual: 'คู่มือ/แนวปฏิบัติ', checklist: 'รายการตรวจสอบ' };
  var LIB_USE = { all: 'ใช้ได้ทุกงาน', sub: 'เรื่องขออนุมัติ', daily: 'รายงานประจำวัน', weekly: 'รายงานประจำสัปดาห์', monthly: 'รายงานประจำเดือน', meeting: 'การประชุม', required: 'เอกสารที่ต้องส่ง', handover: 'ส่งมอบ/ตรวจรับงาน' };
  function rows_(list, keys, max) {
    return (Array.isArray(list) ? list : []).slice(0, max).map(function (r) {
      var o = {};
      keys.forEach(function (k) { o[k] = k === 'count' ? Math.max(0, Math.round(+r[k] || 0)) : cut(r[k], 120); });
      return o;
    }).filter(function (r) { return r[keys[0]]; });
  }
  /** 1.0.15 ชนิดรายงานประจำวัน: '' = ผู้ควบคุมงาน (FM-002) · 'contractor' = ผู้รับจ้าง (PT-F07 Daily Report and Daily Request) */
  var DAILY_KINDS = { '': 'รายงานผู้ควบคุมงาน', contractor: 'Daily Report & Request ผู้รับจ้าง' };
  function dailyKind(d) { return d && d.kind === 'contractor' ? 'contractor' : ''; }
  /** ผู้ที่บันทึกรายงานชนิดนี้ได้: ผู้ควบคุมงาน = สิทธิ์บันทึกความคืบหน้า · ผู้รับจ้าง = ผู้รับจ้างในโครงการ (หรือผู้ควบคุมงานบันทึกแทน) */
  function canWriteDaily(p, user, kind) {
    if (!p || !user) return false;
    var isCon = roleOf(p, user.email) === 'contractor' && !isOwner(p, user);
    // ผู้รับจ้างบันทึกได้เฉพาะรายงานของผู้รับจ้าง (แม้เจ้าของโครงการให้สิทธิ์บันทึกความคืบหน้า)
    if (isCon) return kind === 'contractor';
    return can(p, user, 'recordProgress');
  }
  /** แถวงานที่ทำ: { w: รายละเอียด, q: ปริมาณ, u: หน่วย, boq: รหัสรายการ BOQ (ถ้าเลือก) } */
  function cleanWorkRows(list) {
    return (Array.isArray(list) ? list : []).slice(0, 60).map(function (r) {
      r = isPlainObj(r) ? r : {};
      var b = typeof r.boq === 'string' && safeKey(r.boq) && /^[\w-]{1,80}$/.test(r.boq) ? r.boq : '';
      var q = r.q == null ? '' : String(r.q).trim();
      return { w: cut(r.w, 300), q: cut(q, 40), u: cut(r.u, 40), boq: b };
    }).filter(function (r) { return r.w || r.boq; });
  }
  /** รายงานประจำวันของผู้ควบคุมงาน (ระเบียบฯ ข้อ 178) และของผู้รับจ้าง (1.0.15) */
  function cleanDaily(input, p, actor, nowIso, existing) {
    input = input || {};
    var kind = existing ? dailyKind(existing) : dailyKind(input);
    if (!canWriteDaily(p, actor, kind)) throw fail(kind === 'contractor' ? 'คุณไม่มีสิทธิ์บันทึก Daily Report ของผู้รับจ้างในโครงการนี้' : 'คุณไม่มีสิทธิ์บันทึกรายงานประจำวันของโครงการนี้', 'forbidden');
    if (!validIsoDate(input.date)) throw fail('กรุณาระบุวันที่ให้ถูกต้อง', 'invalid');
    // บันทึกล่วงหน้าไม่ได้ (เผื่อเขตเวลา 1 วัน)
    var todayTh = new Date(Date.parse(nowIso || new Date().toISOString()) + 7 * 3600e3).toISOString().slice(0, 10);
    if (input.date > addDaysIso(todayTh, 1)) throw fail('บันทึกรายงานประจำวันล่วงหน้าไม่ได้', 'invalid');
    var w = input.weather || {};
    var st = input.stoppage || {};
    var files = (Array.isArray(input.files) ? input.files : []).filter(function (x) { return typeof x === 'string' && safeKey(x); }).slice(0, 30);
    var caps = {};
    var capIn = isPlainObj(input.captions) ? input.captions : {};
    files.forEach(function (fid) { if (Object.prototype.hasOwnProperty.call(capIn, fid) && String(capIn[fid] || '').trim()) caps[fid] = cut(capIn[fid], 300); });
    var pm = w.pm25 === '' || w.pm25 == null || !isFinite(+w.pm25) ? '' : Math.max(0, Math.min(1000, Math.round(+w.pm25)));
    // 1.0.38 ปริมาณฝนรวมของวัน (มม.) — หลักฐานประกอบการขอขยายเวลา
    var rain = w.rain === '' || w.rain == null || !isFinite(+w.rain) ? '' : Math.max(0, Math.min(1000, Math.round(+w.rain * 10) / 10));
    var d = {
      id: existing ? existing.id : input.id, projectId: p.id, date: input.date, kind: kind,
      weather: { am: ownKey(WEATHER, w.am) ? w.am : '', pm: ownKey(WEATHER, w.pm) ? w.pm : '', night: ownKey(WEATHER, w.night) ? w.night : '', pm25: pm, rain: rain },
      workHours: cut(input.workHours, 40), manpower: rows_(input.manpower, ['trade', 'count'], 40), equipment: rows_(input.equipment, ['name', 'count'], 40),
      work: cut(input.work, 4000), rows: cleanWorkRows(input.rows), materials: cut(input.materials, 2000),
      stoppage: { stopped: !!st.stopped, hours: Math.max(0, Math.min(24, +st.hours || 0)), reason: cut(st.reason, 500) },
      safety: cut(input.safety, 2000), instructions: kind === 'contractor' ? '' : cut(input.instructions, 2000), files: files, captions: caps,
      // 1.0.31 สถานที่/จุดที่ทำงานวันนี้ · ผู้แทนผู้รับจ้างวันนี้ · ปัญหาและอุปสรรค · การแก้ไข
      location: cut(input.location, 200), rep: cut(input.rep, 120), problems: cut(input.problems, 2000), solutions: cut(input.solutions, 2000),
      incident: ownKey(INCIDENT, input.incident) ? input.incident : '', // 1.0.45
      // 1.0.14 งานที่ผู้รับจ้างขอทำวันถัดไป (Daily Request) — ใช้ในแบบ PT-F07
      request: (Array.isArray(input.request) ? input.request : []).slice(0, 30).map(function (r) {
        r = isPlainObj(r) ? r : {};
        return { work: cut(r.work, 300), qty: cut(r.qty, 40), unit: cut(r.unit, 40), men: r.men === '' || r.men == null || !isFinite(+r.men) ? '' : Math.max(0, Math.min(9999, Math.round(+r.men))) };
      }).filter(function (r) { return r.work; }),
      createdBy: existing ? existing.createdBy : (actor.name || ''), createdByEmail: existing ? existing.createdByEmail : norm(actor.email),
      createdAt: existing ? existing.createdAt : nowIso, updatedAt: nowIso,
      // 1.0.42 ผลอนุญาตคำขอทำงานวันถัดไป — ผู้รับจ้างแก้รายงานไม่ลบผล (ถ้าแก้คำขอ ผลเดิมใช้ไม่ได้ ดู dailyReqState)
      reqAck: kind === 'contractor' && existing && isPlainObj(existing.reqAck) ? existing.reqAck : null,
    };
    if (!d.work && !d.rows.length && !d.manpower.length && !d.stoppage.stopped && !d.problems && !d.incident && !(kind === 'contractor' && d.request.length)) throw fail('กรุณาบันทึกงานที่ทำ จำนวนคนงาน การหยุดงาน หรือปัญหาที่พบ', 'invalid');
    return d;
  }
  /** 1.0.42 คำขอทำงานวันถัดไป (Daily Request ในแบบ PT-F07) — ผู้ควบคุมงาน/เจ้าของโครงการอนุญาตทีละรายการ
   *  แนวคิด: Procore/Fieldwire "permit to work" — ผู้รับจ้างขอ → ผู้ควบคุมงานอนุญาตในระบบ ผู้รับจ้างรู้ผลทางอีเมลก่อนเริ่มงานพรุ่งนี้ */
  function canAckDailyReq(p, user) { return canWriteDaily(p, user, ''); }
  /**
   * 1.0.45 สรุปรายงานประจำวันเป็นข้อความสั้นสำหรับโพสต์ในกลุ่ม LINE/Teams (หน้างานไม่ต้องพิมพ์ซ้ำ)
   * o: { dateText, boqName(id) → ชื่อรายการ, url, ackText }
   */
  function dailyText(d, p, o) {
    o = o || {}; d = d || {}; p = p || {};
    var L = [];
    var line = function (s) { s = String(s == null ? '' : s).replace(/\s+$/, ''); if (s) L.push(s); };
    var one = function (s) { return String(s || '').replace(/\s*\n\s*/g, ' · ').trim(); };
    line((dailyKind(d) === 'contractor' ? 'Daily Report ' : 'รายงานประจำวัน ') + (o.dateText || d.date || ''));
    line(((p.code ? p.code + ' ' : '') + (p.name || '')).trim());
    var w = d.weather || {};
    var wt = [['เช้า', w.am], ['บ่าย', w.pm], ['กลางคืน', w.night]].filter(function (x) { return x[1]; }).map(function (x) { return x[0] + ' ' + (WEATHER[x[1]] || x[1]); });
    if (w.rain !== '' && w.rain != null && +w.rain > 0) wt.push('ฝน ' + w.rain + ' มม.');
    if (wt.length) line('อากาศ: ' + wt.join(' · '));
    if (d.location) line('จุดที่ทำงาน: ' + one(d.location));
    var mp = Array.isArray(d.manpower) ? d.manpower : [];
    if (mp.length) {
      var tot = mp.reduce(function (s, r) { return s + (isFinite(+r.count) ? +r.count : 0); }, 0);
      line('คนงาน ' + tot + ' คน (' + mp.map(function (r) { return (r.trade || 'ไม่ระบุ') + ' ' + (r.count || 0); }).join(' · ') + ')');
    }
    var eq = Array.isArray(d.equipment) ? d.equipment : [];
    if (eq.length) line('เครื่องจักร: ' + eq.map(function (r) { return (r.name || '') + (r.count ? ' ' + r.count : ''); }).join(' · '));
    var rows = Array.isArray(d.rows) ? d.rows : [];
    var wl = rows.map(function (r) {
      var name = r.w || (r.boq && o.boqName ? o.boqName(r.boq) : '') || '';
      return name ? '• ' + one(name) + (r.q ? ' — ' + r.q + (r.u ? ' ' + r.u : '') : '') : '';
    }).filter(Boolean);
    if (!wl.length && d.work) wl = String(d.work).split(/\n+/).map(function (x) { return x.trim(); }).filter(Boolean).map(function (x) { return '• ' + x; });
    if (wl.length) { line('งานที่ทำ:'); wl.slice(0, 20).forEach(line); if (wl.length > 20) line('… อีก ' + (wl.length - 20) + ' รายการ'); }
    var st = d.stoppage || {};
    if (st.stopped) line('หยุดงาน' + (st.hours ? ' ' + st.hours + ' ชม.' : '') + (st.reason ? ' — ' + one(st.reason) : ''));
    if (d.problems) line('ปัญหา/อุปสรรค: ' + one(d.problems));
    if (d.solutions) line('การแก้ไข: ' + one(d.solutions));
    if (ownKey(INCIDENT, d.incident)) line('เหตุด้านความปลอดภัย: ' + INCIDENT[d.incident]);
    if (d.safety) line('ความปลอดภัย: ' + one(d.safety));
    var rq = Array.isArray(d.request) ? d.request : [];
    if (rq.length) {
      line('ขอทำวันถัดไป' + (o.ackText ? ' (' + o.ackText + ')' : '') + ':');
      rq.forEach(function (r) { line('• ' + one(r.work) + (r.qty ? ' — ' + r.qty + (r.unit ? ' ' + r.unit : '') : '') + (r.men !== '' && r.men != null ? ' · ' + r.men + ' คน' : '')); });
    }
    if (o.url) line('ดูรายงานและรูป: ' + o.url);
    return L.join('\n');
  }
  /** ลายนิ้วมือของคำขอ (แก้คำขอหลังอนุญาต → ผลเดิมใช้ไม่ได้ ต้องอนุญาตใหม่) */
  function dailyReqSig(list) {
    var str = (Array.isArray(list) ? list : []).map(function (r) { return [r && r.work, r && r.qty, r && r.unit, r && r.men].join('|'); }).join('\n');
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return h.toString(36) + '.' + str.length;
  }
  /** สถานะคำขอ: '' = ไม่มีคำขอ · wait = รออนุญาต (หรือแก้คำขอหลังอนุญาต) · ok = อนุญาตทั้งหมด · partial = บางรายการ · no = ไม่อนุญาต */
  function dailyReqState(d) {
    if (!d || dailyKind(d) !== 'contractor' || !(d.request || []).length) return '';
    var a = d.reqAck;
    if (!isPlainObj(a) || a.sig !== dailyReqSig(d.request)) return 'wait';
    return a.st === 'ok' || a.st === 'partial' || a.st === 'no' ? a.st : 'wait';
  }
  var DAILY_REQ_STATE = { wait: 'รออนุญาต', ok: 'อนุญาตแล้ว', partial: 'อนุญาตบางรายการ', no: 'ไม่อนุญาต' };
  function dailyReqAck(d, p, actor, input, nowIso) {
    if (!d || dailyKind(d) !== 'contractor' || !(d.request || []).length) throw fail('รายงานนี้ไม่มีคำขอทำงานวันถัดไป', 'invalid');
    if (!p || d.projectId !== p.id) throw fail('ไม่พบรายงานนี้ในโครงการ', 'invalid');
    if (!canAckDailyReq(p, actor)) throw fail('เฉพาะผู้ควบคุมงาน/เจ้าของโครงการที่อนุญาตคำขอทำงานได้', 'forbidden');
    input = isPlainObj(input) ? input : {};
    var src = Array.isArray(input.rows) ? input.rows : [];
    var rows = d.request.map(function (r, i) { return src[i] !== false; });
    var ok = rows.filter(Boolean).length;
    var note = cut(input.note, 500);
    if (ok < rows.length && !note) throw fail('ไม่อนุญาตบางรายการ — กรุณาใส่เหตุผลให้ผู้รับจ้าง', 'invalid');
    return { st: ok === rows.length ? 'ok' : ok ? 'partial' : 'no', rows: rows, note: note, by: cut(actor.name || actor.email, 120), byEmail: norm(actor.email), at: nowIso, sig: dailyReqSig(d.request) };
  }
  /** งานของฉัน: คำขอที่รออนุญาต (เฉพาะรายงานล่าสุด 3 วัน — คำขอเก่ากว่านั้นเลยวันทำงานไปแล้ว) */
  function dailyReqNeedsMe(d, p, me, todayIso) {
    return !!(p && me && dailyReqState(d) === 'wait' && canAckDailyReq(p, me) && validIsoDate(d.date) && (!todayIso || d.date >= addDaysIso(todayIso, -2)));
  }
  /**
   * 1.0.45 เหตุการณ์ด้านความปลอดภัยในรายงานประจำวัน — นับ "ทำงานต่อเนื่องโดยไม่เกิดอุบัติเหตุ N วัน"
   * (ป้ายหน้างานที่ทุกไซต์ติด) และแจ้งเจ้าของโครงการทันทีเมื่อมีผู้บาดเจ็บ/ทรัพย์สินเสียหาย
   */
  var INCIDENT = { near: 'เกือบเกิดอุบัติเหตุ (Near miss)', first: 'บาดเจ็บเล็กน้อย (ปฐมพยาบาล)', lti: 'บาดเจ็บถึงหยุดงาน (LTI)', prop: 'ทรัพย์สินเสียหาย' };
  var INCIDENT_ALERT = { first: 1, lti: 1, prop: 1 };
  var INCIDENT_RANK = { '': 0, near: 1, prop: 2, first: 3, lti: 4 };
  /** 1.0.46 เหตุที่ร้ายแรงกว่า (รายงานหนึ่งวันเก็บเหตุที่ร้ายแรงที่สุดของวัน) */
  function worseIncident(a, b) { return (INCIDENT_RANK[b] || 0) > (INCIDENT_RANK[a] || 0) ? b : a; }
  /** { days, since, lastLti, counts } — นับจาก LTI ล่าสุด หรือวันเริ่มสัญญา/รายงานแรก · ไม่มีฐาน = null */
  function safeDays(p, dailies, today) {
    var list = (Array.isArray(dailies) ? dailies : []).filter(function (d) { return d && (!p || d.projectId === p.id) && validIsoDate(String(d.date || '')) && d.date <= today; });
    var counts = { near: 0, first: 0, lti: 0, prop: 0 };
    var lastLti = '', first = '';
    list.forEach(function (d) {
      if (!first || d.date < first) first = d.date;
      if (ownKey(INCIDENT, d.incident)) { counts[d.incident]++; if (d.incident === 'lti' && d.date > lastLti) lastLti = d.date; }
    });
    var base = lastLti || (p && validIsoDate(String(p.startDate || '')) && p.startDate <= today ? p.startDate : '') || first;
    if (!base || !validIsoDate(String(today || ''))) return null;
    var days = Math.max(0, Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(base + 'T00:00:00Z')) / 864e5));
    return { days: days, since: base, lastLti: lastLti, counts: counts };
  }
  /** 1.0.46 ทะเบียนเหตุการณ์ความปลอดภัย: แยกเหตุแต่ละครั้งจากบรรทัด "[HH:MM น.] ชนิด — รายละเอียด" ในช่องความปลอดภัย
   *  รายงานที่เลือกชนิดเหตุไว้แต่ไม่มีบรรทัดแบบนี้ (บันทึกเองในฟอร์ม) นับเป็น 1 ครั้งตามชนิดที่เลือก · เรียงวันที่/เวลา */
  function incidentLog(dailies, from, to) {
    var byLabel = {};
    Object.keys(INCIDENT).forEach(function (k) { byLabel[INCIDENT[k]] = k; });
    var rx = /^\[(\d\d:\d\d) น\.\]\s*(.+?)\s+—\s+([\s\S]*)$/;
    var out = [];
    (Array.isArray(dailies) ? dailies : []).forEach(function (d) {
      if (!d || !validIsoDate(String(d.date || '')) || (from && d.date < from) || (to && d.date > to)) return;
      var kind = dailyKind(d);
      var got = 0;
      String(d.safety || '').split(/\n+/).forEach(function (line) {
        var m = rx.exec(line.trim());
        if (!m || !ownKey(byLabel, m[2])) return;
        got++;
        out.push({ date: d.date, time: m[1], type: byLabel[m[2]], text: m[3].trim(), kind: kind, by: d.createdBy || '' });
      });
      if (!got && ownKey(INCIDENT, d.incident)) {
        var first = String(d.safety || '').split(/\n+/).map(function (x) { return x.trim(); }).filter(function (x) { return x && x.charAt(0) !== '✓'; })[0] || '';
        out.push({ date: d.date, time: '', type: d.incident, text: first, kind: kind, by: d.createdBy || '' });
      }
    });
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.time < b.time ? -1 : a.time > b.time ? 1 : 0); });
    // เหตุเดียวกันที่ทั้งผู้ควบคุมงานและผู้รับจ้างบันทึก (วันเดียวกัน ชนิดเดียวกัน เวลาห่างไม่เกิน 30 นาที หรือไม่ได้ระบุเวลา) → นับครั้งเดียว
    var mins = function (t) { var m = /^(\d\d):(\d\d)$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
    var kept = [];
    out.forEach(function (e) {
      var dup = null;
      for (var i = kept.length - 1; i >= 0 && kept[i].date === e.date; i--) {
        var k = kept[i];
        if (k.type !== e.type || k.kind === e.kind || k.also) continue;
        var a = mins(k.time), b = mins(e.time);
        if (a == null || b == null || Math.abs(a - b) <= 30) { dup = k; break; }
      }
      if (dup) { dup.also = e.kind; if (!dup.time && e.time) { dup.time = e.time; if (e.text) dup.text = e.text; } else if (!dup.text && e.text) dup.text = e.text; } else kept.push(e);
    });
    var counts = { near: 0, first: 0, lti: 0, prop: 0 };
    kept.forEach(function (e) { counts[e.type]++; });
    return { list: kept, counts: counts };
  }
  /** อีเมลแจ้งเหตุ (บาดเจ็บ/ทรัพย์สินเสียหาย) ถึงเจ้าของโครงการและผู้ควบคุมงาน — ครั้งแรกที่บันทึกเหตุนั้น */
  /** 1.0.46 ผู้รับอีเมลแจ้งเหตุตามที่ผู้ดูแลตั้ง (ตั้งค่า › อีเมลอัตโนมัติ) — ไม่ส่งถึงผู้รับจ้าง · ผู้ตั้ง "ไม่รับ" ยังได้รับ (เรื่องความปลอดภัย)
   *  เลือกไว้แต่ไม่มีใครในบทบาทนั้น → ผู้ควบคุมงาน/ผู้ตรวจ (ไม่ปล่อยให้เหตุบาดเจ็บไม่มีใครรู้) */
  function incidentRecipients(p, settings) {
    var r = mailRules(settings || {}).incident;
    var all = members(p);
    var contractors = all.filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return norm(m.email); });
    var out = all.filter(function (m) { return m.role !== 'contractor' && (r.to.indexOf(m.role) >= 0 || (m.role === 'owner' && r.to.indexOf('supervisor') >= 0 && ownerActsAs(p) === 'supervisor')); }).map(function (m) { return m.email; });
    r.to.forEach(function (k) { if (MAIL_TO[k] && MAIL_TO[k].sys) out = out.concat(emailList((settings || {})[MAIL_TO[k].sys], 50)); });
    out = out.concat(r.extra);
    var pi = projectMailRaw(p).incident; // อีเมลเพิ่มเติมของโครงการนี้
    if (isPlainObj(pi)) out = out.concat(emailList(pi.extra));
    var withCon = r.to.indexOf('contractor') >= 0;
    out = uniq(out.map(norm)).filter(function (e) { return e && validEmail(e) && contractors.indexOf(e) < 0; });
    if (!out.length) out = qcRequestTo(p);
    // ผู้รับจ้าง (เมื่อเลือกไว้) — ผู้แจ้งถูกตัดออกตอนส่ง (ผู้รับจ้างแจ้งเอง = ผู้รับจ้างคนอื่นในโครงการได้รับ)
    if (withCon) out = uniq(out.concat(contractors));
    return out;
  }
  function incidentMail(p, d, old, actor, appUrl, force, settings, files) {
    // force = ชนิดเหตุที่ "แจ้งเหตุด่วน" (1.0.46) — ส่งทุกครั้งที่แจ้ง แม้รายงานวันนั้นมีเหตุชนิดเดียวกันอยู่แล้ว
    var ev = typeof force === 'string' && INCIDENT_ALERT[force] ? force : (force === true ? d && d.incident : '');
    if (!p || !d) return [];
    if (!ev) {
      if (!INCIDENT_ALERT[d.incident] || (old && old.incident === d.incident)) return [];
      ev = d.incident;
    }
    var to = (settings ? incidentRecipients(p, settings) : qcRequestTo(p)).filter(function (e) { return e && e !== norm(actor.email) && validEmail(e); });
    if (!to.length) return [];
    var head = 'แจ้งเหตุด้านความปลอดภัย: ' + INCIDENT[ev];
    var lead = '<b>' + esc(actor.name || actor.email) + '</b> ' + (force ? 'แจ้งเหตุด่วน' : 'บันทึกเหตุในรายงานประจำวัน') + 'วันที่ ' + esc(thaiDateTime(d.date));
    var rows = [['โครงการ', esc(p.name)], ['เหตุการณ์', '<b style="color:#B3261E">' + esc(INCIDENT[ev]) + '</b>']];
    if (d.location) rows.push(['จุดที่ทำงาน', esc(d.location)]);
    var lines = String(d.safety || '').split(/\n+/).filter(function (x) { return x.trim(); });
    var latest = force && lines.length ? lines[lines.length - 1] : '';
    var body = latest
      ? '<div style="background:#FDECEA;padding:10px 14px;border-radius:6px;white-space:pre-wrap"><b>' + esc(latest) + '</b></div>' + (lines.length > 1 ? '<p style="margin:10px 0 4px;color:#5A6372">บันทึกด้านความปลอดภัยทั้งวัน</p><div style="white-space:pre-wrap;color:#46516A">' + esc(lines.slice(0, -1).join('\n')) + '</div>' : '')
      : d.safety ? '<div style="background:#FDECEA;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(d.safety) + '</div>' : '<p style="color:#5A6372">ยังไม่มีรายละเอียด — เปิดรายงานเพื่อดูเพิ่มเติม</p>';
    var code = p.code ? '[' + p.code + '] ' : '';
    var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/daily/' + (dailyKind(d) === 'contractor' ? 'c/' : '') + encodeURIComponent(d.date));
    // 1.0.46 รูปเหตุ (คำบรรยาย "เหตุ HH:MM น. …") — แจ้งด่วน = รูปของเหตุล่าสุด · บันทึกในฟอร์ม = รูปเหตุของวันนั้น (สูงสุด 3 รูป)
    var inl = [], photoHtml = '';
    if (Array.isArray(files) && files.length && Array.isArray(d.files)) {
      var byId = {}; files.forEach(function (f) { if (f && f.id) byId[f.id] = f; });
      var caps = isPlainObj(d.captions) ? d.captions : {};
      var ids = d.files.filter(function (id) { return byId[id] && /^image\//.test(byId[id].mime || '') && /^เหตุ /.test(String(caps[id] || '')); });
      var lt = (/^\[(\d\d:\d\d) น\.\]/.exec(String(latest || '')) || [])[1] || '';
      if (force && lt) ids = ids.filter(function (id) { return String(caps[id]).indexOf('เหตุ ' + lt + ' น.') === 0; });
      ids.slice(0, 3).forEach(function (id, n) {
        inl.push({ cid: 'incph' + (n + 1), file: photoRef(byId[id]) });
        photoHtml += '<div style="margin:8px 0">' + inlineImg('incph' + (n + 1), 'width="300" style="display:block;width:100%;max-width:300px;height:auto;border-radius:4px"', caps[id]) + '<div style="font-size:12px;color:#46516A;margin-top:2px">' + esc(caps[id]) + '</div></div>';
      });
    }
    var msg = { to: to, kind: 'action', event: 'incident', subject: code + head + ' — ' + thaiDateTime(d.date), html: layout(head, lead, rows, body + photoHtml, link, 'เปิดรายงานประจำวัน') };
    if (inl.length) msg.inline = inl;
    return [msg];
  }
  function dailyReqMail(p, d, actor, appUrl) {
    if (!p || !d || !isPlainObj(d.reqAck)) return [];
    var a = d.reqAck;
    var to = [norm(d.createdByEmail)].filter(function (e) { return e && e !== norm(actor.email) && validEmail(e); });
    if (!to.length) return [];
    var head = 'ผลคำขอทำงานวันถัดไป: ' + DAILY_REQ_STATE[a.st];
    var lead = '<b>' + esc(actor.name || actor.email) + '</b> พิจารณาคำขอทำงานใน Daily Report วันที่ ' + esc(thaiDateTime(d.date)) + ' แล้ว';
    var rows = [['โครงการ', esc(p.name)], ['ผล', '<b style="color:' + (a.st === 'ok' ? '#1F7A4D' : '#B3261E') + '">' + esc(DAILY_REQ_STATE[a.st]) + '</b>']];
    var list = '<ul style="margin:6px 0 0 18px;padding:0">' + d.request.map(function (r, i) {
      return '<li>' + (a.rows[i] ? '✔ ' : '✘ ') + esc(r.work) + (r.qty ? ' — ' + esc(r.qty) + ' ' + esc(r.unit || '') : '') + (a.rows[i] ? '' : ' <b style="color:#B3261E">(ไม่อนุญาต)</b>') + '</li>';
    }).join('') + '</ul>';
    var body = '<div style="background:#F0F2EE;padding:10px 14px;border-radius:6px"><b>งานที่ขอทำ</b>' + list + (a.note ? '<p style="margin:8px 0 0;white-space:pre-wrap">' + esc(a.note) + '</p>' : '') + '</div>';
    var code = p.code ? '[' + p.code + '] ' : '';
    var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/daily/c/' + encodeURIComponent(d.date));
    return [{ to: to, kind: a.st === 'ok' ? 'info' : 'action', event: 'daily-req', subject: code + head + ' — ' + thaiDateTime(d.date), html: layout(head, lead, rows, body, link, 'เปิด Daily Report') }];
  }
  function manpowerTotal(d) { return (d && d.manpower || []).reduce(function (a, r) { return a + (+r.count || 0); }, 0); }
  /** 1.0.15 วันที่มีคนเข้างาน (มีผู้ปฏิบัติงานในรายงานประจำวันชนิดใดก็ได้) เรียงจากน้อยไปมาก — ไม่มีรายงานเลย = null */
  function attendanceDates(list) {
    list = Array.isArray(list) ? list : [];
    if (!list.length) return null;
    var seen = Object.create(null), out = [];
    list.forEach(function (d) {
      if (d && validIsoDate(d.date) && manpowerTotal(d) > 0 && !seen[d.date]) { seen[d.date] = true; out.push(d.date); }
    });
    return out.sort();
  }
  /** 1.0.15 หมวดไฟล์ของรายงานประจำวัน: รูปถ่าย และไฟล์ PDF ของรายงาน */
  var DAILY_PHOTO_CATEGORY = 'รูปถ่ายความคืบหน้า';
  var DAILY_DOC_CATEGORY = 'รายงานประจำวัน/สัปดาห์';
  /** ผู้สร้างไฟล์ PDF ของรายงานประจำวันลบ/แทนไฟล์ของตนได้ (แม้ไม่มีสิทธิ์จัดการคลังเอกสาร) */
  function ownsDailyDoc(p, user, f) {
    return !!(p && user && f && f.updateId && !f.subId && f.category === DAILY_DOC_CATEGORY
      && norm(f.uploadedByEmail) === norm(user.email) && canWriteDaily(p, user, 'contractor'));
  }
  /** รายงานของผู้ควบคุมงานเท่านั้น (รายงานทางอีเมล/สรุปประจำสัปดาห์) */
  function supDaily(list) { return (Array.isArray(list) ? list : []).filter(function (d) { return dailyKind(d) === ''; }); }
  /** รายการในคลังแบบฟอร์ม/ระเบียบ (ผู้ดูแลระบบจัดการ) */
  // 1.0.29 ผู้เห็นเอกสารในคลัง: ทุกคน · เฉพาะเจ้าหน้าที่ กฟผ. · เฉพาะคนในแผนก (ห้องเอกสารแผนก — ระเบียบทุกฉบับอยู่ระดับนี้เสมอ)
  var LIB_AUDIENCE = { all: 'ทุกคนในระบบ (รวมผู้รับจ้าง)', internal: 'เฉพาะเจ้าหน้าที่ กฟผ. (ไม่แสดงต่อผู้รับจ้าง)', dept: 'เฉพาะคนในแผนก (ห้องเอกสารแผนก)' };
  function libAudience(it) {
    if (!it) return 'all';
    if (it.audience === 'dept' || it.kind === 'regulation') return 'dept';
    return it.audience === 'internal' ? 'internal' : 'all';
  }
  /** จัดการรายการในคลังได้: ผู้ดูแลระบบทุกรายการ · คนในแผนก/ผู้บริหาร เพิ่มเอกสารในห้องเอกสารแผนก และแก้/ลบรายการที่ตนเพิ่ม */
  function canManageLibrary(item, user) {
    if (!user || !user.email) return false;
    if (user.isAdmin) return true;
    if (!deptAccess(user)) return false;
    if (!item) return true;
    return libAudience(item) === 'dept' && !!item.createdByEmail && norm(item.createdByEmail) === norm(user.email);
  }
  function cleanLibrary(input, actor, nowIso, existing) {
    if (!actor || !(actor.isAdmin || deptAccess(actor))) throw fail('เฉพาะผู้ดูแลระบบและคนในแผนกเท่านั้นที่เพิ่มเอกสารในคลังได้', 'forbidden');
    if (!canManageLibrary(existing || null, actor)) throw fail('แก้ไข/ลบได้เฉพาะเอกสารที่คุณเพิ่มในห้องเอกสารแผนก (ผู้ดูแลระบบแก้ได้ทุกรายการ)', 'forbidden');
    var deptOnly = !actor.isAdmin;
    input = input || {};
    var title = cut(input.title, 200);
    if (!title) throw fail('กรุณาระบุชื่อเอกสาร', 'invalid');
    var url = cut(input.url, 1000);
    if (url && !/^https?:\/\/\S+$/i.test(url)) throw fail('ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://', 'invalid');
    var file = input.file && typeof input.file === 'object' ? {
      name: cut(input.file.name, 200), mime: cut(input.file.mime, 100), size: +input.file.size || 0,
      driveId: cut(input.file.driveId, 200), spDrive: cut(input.file.spDrive, 200), url: /^https?:\/\//i.test(input.file.url || '') ? cut(input.file.url, 1000) : '',
      localBlob: !!input.file.localBlob, id: cut(input.file.id, 80), private: !!input.file.private,
    } : null;
    if (!url && !(file && (file.driveId || file.url || file.localBlob))) throw fail('กรุณาแนบไฟล์หรือใส่ลิงก์', 'invalid');
    var uses = (Array.isArray(input.uses) ? input.uses : []).filter(function (u) { return ownKey(LIB_USE, u); });
    return {
      id: existing ? existing.id : input.id, title: title, kind: ownKey(LIB_KINDS, input.kind) ? input.kind : 'form',
      workType: cut(input.workType, 120), category: cut(input.category, 120), uses: uses.length ? uses : ['all'],
      version: cut(input.version, 40), effective: /^\d{4}-\d{2}-\d{2}$/.test(String(input.effective || '')) ? input.effective : '',
      note: cut(input.note, 1000), url: url, file: file, active: input.active !== false, order: +input.order || 0,
      // คนในแผนกเพิ่มได้เฉพาะห้องเอกสารแผนก · ระเบียบอยู่ในห้องเอกสารแผนกเสมอ (คนนอกแผนกไม่เห็น)
      audience: deptOnly || input.kind === 'regulation' ? 'dept' : ownKey(LIB_AUDIENCE, input.audience) ? input.audience : 'all',
      updatedBy: actor.name || norm(actor.email), updatedAt: nowIso, createdAt: existing ? existing.createdAt : nowIso,
      createdByEmail: existing ? (existing.createdByEmail || '') : norm(actor.email),
    };
  }
  /** รายการในคลังที่เกี่ยวกับงานนี้ — use: sub | daily | weekly | ... ; category = หมวดเรื่อง (ถ้ามี) */
  function libraryFor(items, use, category, workType) {
    return (items || []).filter(function (it) {
      if (it.active === false) return false;
      var u = it.uses || ['all'];
      if (u.indexOf(use) < 0 && u.indexOf('all') < 0) return false;
      if (it.category && category && it.category !== category) return false;
      if (it.category && !category && use === 'sub') return false;
      if (it.workType && workType && it.workType !== workType) return false;
      return true;
    });
  }

  // --- อีเมลรายงาน ---
  function pctTxt(r) { return r == null || isNaN(r) ? '–' : (r * 100).toFixed(1) + '%'; }
  function statusOf(prog, settings) {
    if (!prog || prog.actual == null || prog.plan == null) return { label: 'ไม่มีข้อมูล', color: '#737D90' };
    if (prog.status === 'nodata' && !(prog.daysLeft != null && prog.daysLeft < 0)) return { label: 'รอบันทึกครั้งแรก', color: '#B86E00' };
    var diff = (prog.actual - prog.plan) * 100;
    var watch = settings && settings.watchThreshold != null && settings.watchThreshold !== '' ? +settings.watchThreshold : 2;
    var behind = settings && settings.behindThreshold != null && settings.behindThreshold !== '' ? +settings.behindThreshold : 5;
    if (prog.daysLeft != null && prog.daysLeft < 0 && prog.actual < 0.999) return { label: 'ล่าช้ากว่าแผน', color: '#C23B2E' };
    if (diff >= watch) return { label: 'เร็วกว่าแผน', color: '#1D7A50' };
    if (diff > -watch) return { label: 'ตามแผน', color: '#1D7A50' };
    if (diff > -behind) return { label: 'เฝ้าระวัง', color: '#B86E00' };
    return { label: 'ล่าช้ากว่าแผน', color: '#C23B2E' };
  }
  function box(title, inner) { return '<p style="margin:14px 0 4px"><b>' + esc(title) + '</b></p>' + inner; }
  function ul(items) { return items.length ? '<ul style="margin:0;padding-left:20px">' + items.map(function (x) { return '<li style="margin:2px 0">' + x + '</li>'; }).join('') + '</ul>' : '<p style="margin:0;color:#737D90">— ไม่มี —</p>'; }
  function table(head, rows) {
    return '<table style="border-collapse:collapse;width:100%;font-size:13px">' +
      (head.join('') ? '<tr>' + head.map(function (h) { return '<th style="text-align:left;border-bottom:2px solid #DADED7;padding:4px 6px;color:#46516A">' + esc(h) + '</th>'; }).join('') + '</tr>' : '') +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="border-bottom:1px solid #EEE;padding:4px 6px;vertical-align:top">' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
  }
  function pendingLines(p, subs, settings, nowIso) {
    return subs.filter(function (x) { return x.status === 'pending'; }).map(function (x) {
      var st = subSla(x, p, settings, nowIso);
      var who = currentApprovers(x, p).map(function (e) { return memberName(p, e); }).join(', ');
      var color = st.tone === 'late' ? '#C23B2E' : st.tone === 'warn' ? '#B86E00' : '#172238';
      return '<span style="color:' + color + '">' + esc(subNo(x) + ' ' + x.title) + '</span> — ' + esc((x.steps[x.currentStep || 0] || {}).label || '') + ' · ค้าง ' + Math.floor(st.age) + ' วัน' + (who ? ' · ' + esc(who) : '');
    });
  }
  function dailyHtml(d) {
    if (!d) return '';
    var w = [d.weather && WEATHER[d.weather.am] ? 'เช้า: ' + WEATHER[d.weather.am] : '', d.weather && WEATHER[d.weather.pm] ? 'บ่าย: ' + WEATHER[d.weather.pm] : '', d.weather && WEATHER[d.weather.night] ? 'กลางคืน: ' + WEATHER[d.weather.night] : '', d.weather && d.weather.pm25 !== '' && d.weather.pm25 != null ? 'PM2.5 ' + d.weather.pm25 + ' µg/m³' : '', d.weather && d.weather.rain !== '' && d.weather.rain != null ? 'ฝน ' + d.weather.rain + ' มม.' : ''].filter(Boolean).join(' · ');
    var rows = [['สภาพอากาศ', esc(w || '–')], ['คนงาน', esc(manpowerTotal(d) + ' คน') + (d.manpower.length ? ' <span style="color:#737D90">(' + esc(d.manpower.map(function (r) { return (String(r.trade).trim() === 'กรรมกร' ? 'ผู้ปฏิบัติงาน' : r.trade) + ' ' + r.count; }).join(', ')) + ')</span>' : '')]];
    if (d.equipment.length) rows.push(['เครื่องจักร', esc(d.equipment.map(function (r) { return r.name + ' ' + r.count; }).join(', '))]);
    if (d.stoppage.stopped) rows.push(['หยุดงาน', '<b style="color:#C23B2E">' + esc((d.stoppage.hours ? d.stoppage.hours + ' ชม. ' : '') + (d.stoppage.reason || '')) + '</b>']);
    if (d.location) rows.push(['สถานที่', esc(d.location)]);
    if (d.rep) rows.push(['ผู้แทนผู้รับจ้าง', esc(d.rep)]);
    var html = table(['', ''], rows.map(function (r) { return ['<span style="color:#737D90">' + r[0] + '</span>', r[1]]; }));
    if (d.work) html += box('งานที่ดำเนินการ', '<div style="white-space:pre-wrap">' + esc(String(d.work).replace(/\t/g, ' — ')) + '</div>');
    if (d.problems) html += box('ปัญหาและอุปสรรค', '<div style="white-space:pre-wrap">' + esc(d.problems) + '</div>');
    if (d.solutions) html += box('การแก้ไข', '<div style="white-space:pre-wrap">' + esc(d.solutions) + '</div>');
    if ((d.request || []).length) html += box('งานที่ขอทำวันถัดไป', ul(d.request.map(function (r) { return esc(r.work + (r.qty ? ' ' + r.qty + (r.unit ? ' ' + r.unit : '') : '') + (r.men !== '' && r.men != null ? ' · ช่าง/คนงาน ' + r.men + ' คน' : '')); })));
    if (d.materials) html += box('วัสดุเข้าหน่วยงาน', '<div style="white-space:pre-wrap">' + esc(String(d.materials).replace(/\t/g, ' — ')) + '</div>');
    if (d.safety) html += box('ความปลอดภัย/อุบัติเหตุ', '<div style="white-space:pre-wrap">' + esc(d.safety) + '</div>');
    if (d.instructions) html += box('ข้อสั่งการ/ข้อแนะนำต่อผู้รับจ้าง', '<div style="white-space:pre-wrap">' + esc(d.instructions) + '</div>');
    if ((d.files || []).length) html += '<p style="color:#737D90">รูปถ่าย/ไฟล์แนบ ' + d.files.length + ' ไฟล์ — เปิดดูในระบบ</p>';
    return html;
  }
  function linkFor(appUrl, p, tail) { return pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + (tail || '')); }
  /** 1.0.26 ผลงานเทียบแผน (แถบเปรียบเทียบที่แสดงได้ทุกโปรแกรมอีเมล) — g = { actual, plan, prevActual } สัดส่วน 0–1 */
  function progressHtml(g, label) {
    if (!g || g.actual == null) return '';
    var a = Math.round(g.actual * 10000) / 100, pl = g.plan == null ? null : Math.round(g.plan * 10000) / 100;
    var diff = pl == null ? null : Math.round((a - pl) * 100) / 100;
    var inc = g.prevActual == null ? null : Math.round((g.actual - g.prevActual) * 10000) / 100;
    var bar = function (v, color) { var w = Math.max(0, Math.min(100, v || 0)); return '<table role="presentation" style="border-collapse:collapse;width:100%;height:10px;background:#EEF0F4;border-radius:5px"><tr><td style="width:' + w + '%;background:' + color + ';height:10px;border-radius:5px;font-size:0;line-height:0">&nbsp;</td><td style="font-size:0;line-height:0">&nbsp;</td></tr></table>'; };
    var row = function (k, v, color, b) { return '<tr><td style="padding:3px 8px 3px 0;color:#46516A;white-space:nowrap;width:90px">' + k + '</td><td style="padding:3px 8px 3px 0;width:100%">' + bar(v, color) + '</td><td style="padding:3px 0;text-align:right;white-space:nowrap">' + (b ? '<b>' + v.toFixed(2) + '%</b>' : v.toFixed(2) + '%') + '</td></tr>'; };
    var tone = diff == null ? '#46516A' : diff < -0.005 ? '#C23B2E' : '#1D7A50';
    return box(label || 'ผลงานเทียบแผน', '<table role="presentation" style="border-collapse:collapse;width:100%;font-size:13px">' + (pl == null ? '' : row('แผนงานสะสม', pl, '#7A8496')) + row('ผลงานสะสม', a, '#1D4F91', true) + '</table>' +
      '<p style="margin:4px 0 0;font-size:13px">' + (diff == null ? '' : '<b style="color:' + tone + '">' + (diff < -0.005 ? 'ช้ากว่าแผน ' + Math.abs(diff).toFixed(2) + '%' : diff > 0.005 ? 'เร็วกว่าแผน ' + diff.toFixed(2) + '%' : 'ตรงตามแผน') + '</b>') +
      (inc == null ? '' : ' · ' + (inc > 0.005 ? 'เพิ่มขึ้นวันนี้ <b>+' + inc.toFixed(2) + '%</b>' : 'วันนี้ยังไม่มีผลงานเพิ่ม (ตามบันทึกความคืบหน้า)')) + '</p>');
  }
  /** 1.0.26 รายงานประจำวันแบบกระชับตามส่วนที่เลือก (ค่าเริ่มต้น: การดำเนินงาน เวลาเข้า–ออก ผลงานเทียบแผน รูป และปัญหาเมื่อมี) */
  function dailyBrief(d, parts, c) {
    var has = function (k) { return parts.indexOf(k) >= 0; };
    var rows = [];
    if (has('time')) {
      var wh = String(d.workHours || '').trim();
      var men = manpowerTotal(d);
      rows.push(['เวลาเข้า–ออกงาน', esc(wh || 'ไม่ได้ระบุ') + (men && !has('manpower') ? ' <span style="color:#737D90">· ผู้ปฏิบัติงาน ' + men + ' คน</span>' : '')]);
    }
    if (has('weather')) {
      var w = [d.weather && WEATHER[d.weather.am] ? 'เช้า: ' + WEATHER[d.weather.am] : '', d.weather && WEATHER[d.weather.pm] ? 'บ่าย: ' + WEATHER[d.weather.pm] : '', d.weather && d.weather.pm25 !== '' && d.weather.pm25 != null ? 'PM2.5 ' + d.weather.pm25 : ''].filter(Boolean).join(' · ');
      rows.push(['สภาพอากาศ', esc(w || '–')]);
    }
    if (has('manpower')) {
      rows.push(['คนงาน', esc(manpowerTotal(d) + ' คน') + (d.manpower.length ? ' <span style="color:#737D90">(' + esc(d.manpower.map(function (r) { return (String(r.trade).trim() === 'กรรมกร' ? 'ผู้ปฏิบัติงาน' : r.trade) + ' ' + r.count; }).join(', ')) + ')</span>' : '')]);
      if (d.equipment.length) rows.push(['เครื่องจักร', esc(d.equipment.map(function (r) { return r.name + ' ' + r.count; }).join(', '))]);
    }
    if (has('issues') && ownKey(INCIDENT, d.incident)) rows.push(['เหตุด้านความปลอดภัย', '<b style="color:' + (INCIDENT_ALERT[d.incident] ? '#C23B2E' : '#8A5D00') + '">' + esc(INCIDENT[d.incident]) + '</b>']); // 1.0.45
    if (has('issues') && d.stoppage && d.stoppage.stopped) rows.push(['หยุดงาน', '<b style="color:#C23B2E">' + esc((d.stoppage.hours ? d.stoppage.hours + ' ชม. ' : '') + (d.stoppage.reason || '')) + '</b>']);
    if (has('weather') && d.location) rows.push(['สถานที่', esc(d.location)]);
    var html = rows.length ? table(['', ''], rows.map(function (r) { return ['<span style="color:#737D90">' + r[0] + '</span>', r[1]]; })) : '';
    if (has('work')) {
      var items = (d.rows || []).map(function (r) { return esc(r.w + (r.q ? ' ' + r.q + (r.u ? ' ' + r.u : '') : '')); });
      html += box('การดำเนินงาน', (items.length ? ul(items) : '') + (d.work ? '<div style="white-space:pre-wrap' + (items.length ? ';margin-top:4px' : '') + '">' + esc(String(d.work).replace(/\t/g, ' — ')) + '</div>' : '') + (!items.length && !d.work ? ul([]) : ''));
    }
    if (has('progress')) html += progressHtml(c.progress, 'ผลการดำเนินงานเทียบแผน');
    if (has('issues') && d.problems) html += box('ปัญหาและอุปสรรค', '<div style="white-space:pre-wrap">' + esc(d.problems) + '</div>');
    if (has('issues') && d.solutions) html += box('การแก้ไข', '<div style="white-space:pre-wrap">' + esc(d.solutions) + '</div>');
    if (has('issues') && d.safety) html += box('ความปลอดภัย/อุบัติเหตุ', '<div style="white-space:pre-wrap">' + esc(d.safety) + '</div>');
    if (has('materials') && d.materials) html += box('วัสดุเข้าหน่วยงาน', '<div style="white-space:pre-wrap">' + esc(String(d.materials).replace(/\t/g, ' — ')) + '</div>');
    if (has('instructions') && d.instructions) html += box('ข้อสั่งการ/ข้อแนะนำต่อผู้รับจ้าง', '<div style="white-space:pre-wrap">' + esc(d.instructions) + '</div>');
    if (has('request') && (d.request || []).length) html += box('งานที่ขอทำวันถัดไป', ul(d.request.map(function (r) { return esc(r.work + (r.qty ? ' ' + r.qty + (r.unit ? ' ' + r.unit : '') : '') + (r.men !== '' && r.men != null ? ' · ช่าง/คนงาน ' + r.men + ' คน' : '')); })));
    if (has('photos') && c.photos && c.photos.length) html += photosHtml(c.photos, c.photoMore || 0, 3);
    else if (has('photos') && (d.files || []).length) html += '<p style="color:#737D90;font-size:13px">รูปถ่าย/ไฟล์แนบ ' + d.files.length + ' ไฟล์ — เปิดดูในระบบ</p>';
    return html;
  }
  /** รายงานประจำวัน — c = { p, daily, subs, reqs, settings, today, nowIso, appUrl, progress, photos, photoMore, parts } */
  function dailyReportEmail(c) {
    var p = c.p, code = p.code ? '[' + p.code + '] ' : '';
    var parts = Array.isArray(c.parts) ? c.parts : mailRules(c.settings).daily.parts;
    var pend = pendingLines(p, c.subs || [], c.settings, c.nowIso);
    var overdue = (c.reqs || []).map(function (r) { return { r: r, st: reqStatus(r, p, c.subs || [], c.today) }; }).filter(function (x) { return x.st.overdueDays > 0; });
    var body = c.daily ? dailyBrief(c.daily, parts, c) : '<p style="background:#FCEFD8;padding:10px 14px;border-radius:6px;color:#8A5D00"><b>ยังไม่ได้บันทึกรายงานประจำวันของวันนี้</b> — ผู้ควบคุมงานบันทึกได้ที่แท็บ "รายงานประจำวัน" ของโครงการ</p>';
    if (parts.indexOf('pending') >= 0) {
      body += box('เรื่องที่รอพิจารณา (' + pend.length + ')', ul(pend));
      if (overdue.length) body += box('เอกสารที่ต้องส่งเลยกำหนด', ul(overdue.map(function (x) { return esc(x.r.title) + ' — เลยกำหนด ' + x.st.overdueDays + ' วัน'; })));
    }
    return {
      subject: code + 'รายงานประจำวัน ' + thaiDateTime(c.today, false) + ' — ' + p.name + (c.daily ? '' : ' (ยังไม่ได้บันทึก)'),
      html: layout('รายงานประจำวัน', '', [['โครงการ', esc((p.code ? p.code + ' ' : '') + p.name)], ['วันที่', esc(thaiDateTime(c.today, false))]].concat(c.daily ? [['ผู้บันทึก', esc(c.daily.createdBy || c.daily.createdByEmail || '')]] : []), body,
        c.daily ? linkFor(c.appUrl, p, '/daily/' + c.daily.date) : linkFor(c.appUrl, p, '/daily/' + c.today + '/edit'), c.daily ? 'เปิดรายงานประจำวัน' : 'บันทึกรายงานประจำวัน'),
    };
  }
  // ---------- 1.0.25 รูปภาพในอีเมล (inline · cid) ----------
  /** ส่วนที่เป็นรูปห่อด้วยเครื่องหมาย เพื่อให้ผู้ส่งเอาออก/แทนด้วยข้อความเมื่อสร้างรูปไม่ได้ */
  function inlineImg(cid, attrs, alt) { return '<!--pt:img:' + cid + '--><img src="cid:' + cid + '" alt="' + esc(alt || '') + '" ' + attrs + '><!--/pt:img:' + cid + '-->'; }
  function dropInline(html, cid, note) {
    var re = new RegExp('<!--pt:img:' + String(cid).replace(/[^\w-]/g, '') + '-->[\\s\\S]*?<!--/pt:img:' + String(cid).replace(/[^\w-]/g, '') + '-->');
    return String(html || '').replace(re, note ? '<span style="color:#737D90;font-size:12px">' + esc(note) + '</span>' : '');
  }
  /** แทน cid ด้วยที่อยู่รูป (ตัวอย่างอีเมล / กล่องอีเมลจำลอง) — map = { cid: 'data:image/...' } */
  function inlineToSrc(html, map) {
    return String(html || '').replace(/src="cid:([\w-]+)"/g, function (m0, cid) { return Object.prototype.hasOwnProperty.call(map || {}, cid) && map[cid] ? 'src="' + map[cid] + '"' : m0; });
  }
  function pctN(v) { return v == null || isNaN(v) ? '–' : (+v).toFixed(2) + '%'; }
  /** S-Curve (รูป cid:scurve) + ตารางแผนงานเทียบผลงานจริงรายเดือน + หมวดงาน ณ วันที่รายงาน */
  function curveHtml(cv) {
    var diff = function (a, b) { if (a == null || b == null) return '<span style="color:#737D90">–</span>'; var x = Math.round((a - b) * 100) / 100; return '<span style="color:' + (x < -0.005 ? '#C23B2E' : '#1D7A50') + '">' + (x > 0 ? '+' : '') + x.toFixed(2) + '%</span>'; };
    var td = 'style="border-bottom:1px solid #EEE;padding:3px 6px;text-align:right;white-space:nowrap"';
    var th = 'style="border-bottom:2px solid #DADED7;padding:3px 6px;color:#46516A;text-align:right;white-space:nowrap"';
    var mrows = (cv.months || []).map(function (m) {
      var mm = +String(m.ym).slice(5, 7), yy = String(+String(m.ym).slice(0, 4) + 543).slice(-2);
      var label = THAI_MONTHS[mm - 1] + ' ' + yy + (m.now ? ' <span style="font-size:11px">(ถึง ' + esc(thaiDateTime(m.end, false)) + ')</span>' : '');
      var bg = m.now ? ' style="background:#FFF6D6"' : '';
      return '<tr' + bg + '><td style="border-bottom:1px solid #EEE;padding:3px 6px;white-space:nowrap">' + (m.now ? '<b>' + label + '</b>' : label) + '</td><td ' + td + '>' + pctN(m.plan) + '</td><td ' + td + '>' + (m.actual == null ? '<span style="color:#737D90">–</span>' : '<b style="color:#1D4F91">' + pctN(m.actual) + '</b>') + '</td><td ' + td + '>' + diff(m.actual, m.plan) + '</td></tr>';
    }).join('');
    var grows = (cv.groups || []).slice(0, 15).map(function (g) {
      return '<tr><td style="border-bottom:1px solid #EEE;padding:3px 6px">' + esc(g.name) + '</td><td ' + td + '>' + pctN(g.w) + '</td><td ' + td + '>' + (g.plan == null ? '–' : pctN(g.plan)) + '</td><td ' + td + '><b>' + pctN(g.actual) + '</b></td><td ' + td + '>' + diff(g.actual, g.plan) + '</td></tr>';
    }).join('');
    var head = '<p style="margin:0 0 6px">ณ วันที่ <b>' + esc(thaiDateTime(cv.date, false)) + '</b> · แผนงานสะสม <b>' + pctN(cv.plan) + '</b> · ผลงานสะสม <b style="color:#1D4F91">' + pctN(cv.actual) + '</b> · ' + diff(cv.actual, cv.plan) +
      '<br><span style="font-size:12px;color:#737D90">เส้นแผน' + (cv.scheduled ? 'ตามตารางแผนงานของโครงการ' : 'แบบ S-Curve มาตรฐาน (ยังไม่ได้กำหนดตารางแผนงาน)') + '</span></p>';
    var img = inlineImg('scurve', 'width="600" style="display:block;width:100%;max-width:600px;height:auto;border:1px solid #E3E6EC;border-radius:4px"', 'S-Curve แผนงานเทียบผลงาน');
    return box('S-Curve แผนงานเทียบผลงานจริง', head + img) +
      box('แผนงานเทียบผลงานจริง (ร้อยละสะสม)', '<table style="border-collapse:collapse;width:100%;font-size:13px"><tr><th style="border-bottom:2px solid #DADED7;padding:3px 6px;color:#46516A;text-align:left">เดือน</th><th ' + th + '>แผนงานสะสม</th><th ' + th + '>ผลงานสะสม</th><th ' + th + '>ผลต่าง</th></tr>' + mrows + '</table>') +
      (grows ? box('ผลงานตามหมวดงาน ณ วันที่รายงาน', '<table style="border-collapse:collapse;width:100%;font-size:13px"><tr><th style="border-bottom:2px solid #DADED7;padding:3px 6px;color:#46516A;text-align:left">หมวดงาน</th><th ' + th + '>สัดส่วน</th><th ' + th + '>แผน</th><th ' + th + '>ผลงาน</th><th ' + th + '>ผลต่าง</th></tr>' + grows + '</table>') : '');
  }
  /** 1.0.28 ขนาดช่องของภาพแผ่นแผนงาน — ต้องตรงกับ PTSheet.sheetPng (ส่งค่าเดียวกันไปกับรูปในอีเมล) */
  function sheetGeom(sheet, width) {
    var n = Math.max(1, (sheet && sheet.cols || []).length), rows = Math.max(1, (sheet && sheet.rows || []).length);
    var colW = Math.max(3, Math.floor((width || 300) / n));
    var rowH = Math.max(22, Math.ceil(230 / rows));
    return { colW: colW, scaleW: 22, rowH: rowH, w: 22 + colW * n, h: rowH * rows };
  }
  /**
   * 1.0.28 S-Curve แบบแบบฟอร์มแผนงาน F-04-03-07 (ไม่มีช่องลงนาม) — แผ่นเดียว: หัวตาราง ปี/เดือน · รายการ/หมวดงาน · แถบแผน/ผลงาน
   * และเส้น S-Curve ทับตาราง (ภาพ cid:scurve) · แถว % รายเดือน/สะสม · แผน/จริงของแต่ละรายการ ณ วันที่รายงาน
   */
  function sheetHtml(cv) {
    var sh = cv && cv.sheet;
    if (!sh || !sh.cols || !sh.cols.length) return '';
    var g = sheetGeom(sh);
    var rows = sh.rows.length ? sh.rows : [{ name: 'ทั้งโครงการ', w: 100, plan: cv.plan, actual: cv.actual }];
    var per = sh.per || 1, n = sh.cols.length;
    var months = [];
    sh.cols.forEach(function (c, i) { var l = months[months.length - 1]; if (l && l.ym === c.ym) { l.n++; l.last = i; if (c.now) l.now = true; } else months.push({ ym: c.ym, n: 1, last: i, now: !!c.now }); });
    var years = [];
    months.forEach(function (m) { var y = +m.ym.slice(0, 4) + 543, l = years[years.length - 1]; if (l && l.y === y) l.n += m.n; else years.push({ y: y, n: m.n }); });
    var bd = 'border:1px solid #C9CFD9;';
    var th = 'style="' + bd + 'padding:1px;font-size:10px;font-weight:600;color:#2B3446;background:#F1F3F7;text-align:center;white-space:nowrap;overflow:hidden"';
    var td = function (extra) { return 'style="' + bd + 'padding:0 3px;font-size:10.5px;height:' + g.rowH + 'px;line-height:' + Math.min(g.rowH, 16) + 'px;white-space:nowrap;overflow:hidden;' + (extra || '') + '"'; };
    var f1 = function (v, w) { if (v == null) return ''; var x = +v; return w >= 30 ? x.toFixed(1).replace(/\.0$/, '') : String(Math.round(x)); };
    var head = '<tr><th rowspan="2" ' + th + '>ที่</th><th rowspan="2" ' + th + '>หมวดงาน</th><th rowspan="2" ' + th + '>ร้อยละ<br>ของงาน</th><th rowspan="2" ' + th + '>%</th>' +
      years.map(function (y) { return '<th colspan="' + y.n + '" ' + th + '>' + y.y + '</th>'; }).join('') + '<th colspan="2" ' + th + '>ณ ' + esc(thaiDateTime(sh.today, false)) + '</th></tr>' +
      '<tr>' + months.map(function (m) { return '<th colspan="' + m.n + '" ' + th.replace('background:#F1F3F7', 'background:' + (m.now ? '#FFF6D6' : '#F1F3F7')) + '>' + (m.n * g.colW >= 18 ? THAI_MONTHS[+m.ym.slice(5, 7) - 1].replace(/\./g, '') : '') + '</th>'; }).join('') +
      '<th ' + th + '>แผน</th><th ' + th + '>จริง</th></tr>';
    var img = '<td rowspan="' + rows.length + '" colspan="' + (n + 1) + '" style="' + bd + 'padding:0;line-height:0;vertical-align:top;width:' + g.w + 'px">' +
      inlineImg('scurve', 'width="' + g.w + '" height="' + g.h + '" style="display:block;width:' + g.w + 'px;height:' + g.h + 'px;border:0"', 'แผนงานเทียบผลงาน (S-Curve)') + '</td>';
    var body = rows.map(function (r, i) {
      var late = r.plan != null && r.actual < r.plan - 0.05;
      return '<tr><td ' + td('text-align:center') + '>' + (i + 1) + '</td><td ' + td('max-width:112px;text-overflow:ellipsis') + '>' + esc(cut(r.name, 30)) + '</td><td ' + td('text-align:right') + '>' + (+r.w || 0).toFixed(2) + '</td>' +
        (i === 0 ? img : '') +
        '<td ' + td('text-align:right') + '>' + (r.plan == null ? '–' : (+r.plan).toFixed(2)) + '</td><td ' + td('text-align:right;font-weight:700;color:' + (late ? '#C23B2E' : '#1D4F91')) + '>' + (+r.actual || 0).toFixed(2) + '</td></tr>';
    }).join('');
    var mval = function (arr) { return months.map(function (m, k) { var v = arr[m.last], pv = k ? arr[months[k - 1].last] : 0; return { cum: v, inc: v == null ? null : Math.round((v - (pv || 0)) * 100) / 100 }; }); };
    var pv = mval(sh.planCum), av = mval(sh.actCum);
    var foot = function (label, vals, key, color) {
      return '<tr><td colspan="4" style="' + bd + 'padding:1px 4px;font-size:10px;font-weight:600;text-align:right;white-space:nowrap;background:#F7F8FA">' + label + '</td>' +
        months.map(function (m, k) { var w = m.n * g.colW, v = vals[k][key]; return '<td colspan="' + m.n + '" style="' + bd + 'padding:1px 0;font-size:' + (w >= 30 ? 10 : 9) + 'px;text-align:center;white-space:nowrap;overflow:hidden;' + (m.now ? 'background:#FFF6D6;' : '') + (color ? 'color:' + color + ';font-weight:700' : '') + '">' + f1(v, w) + '</td>'; }).join('') +
        '<td colspan="2" style="' + bd + 'background:#F7F8FA"></td></tr>';
    };
    var colg = '<colgroup><col style="width:18px"><col style="width:112px"><col style="width:38px"><col style="width:' + g.scaleW + 'px">' +
      sh.cols.map(function () { return '<col style="width:' + g.colW + 'px">'; }).join('') + '<col style="width:40px"><col style="width:40px"></colgroup>';
    var diff = Math.round((cv.actual - cv.plan) * 100) / 100;
    var lead = '<p style="margin:0 0 6px">แผนงานสะสม <b>' + pctN(cv.plan) + '</b> · ผลงานสะสม <b style="color:#1D4F91">' + pctN(cv.actual) + '</b> · ' +
      '<b style="color:' + (diff < -0.005 ? '#C23B2E' : '#1D7A50') + '">' + (diff < -0.005 ? 'ช้ากว่าแผน ' + Math.abs(diff).toFixed(2) + '%' : diff > 0.005 ? 'เร็วกว่าแผน ' + diff.toFixed(2) + '%' : 'ตามแผน') + '</b></p>';
    var legend = '<p style="margin:5px 0 0;font-size:11px;color:#5B6577;line-height:1.5">' +
      '<span style="display:inline-block;width:14px;height:6px;background:#3D4A63;vertical-align:middle"></span> ช่วงเวลาตามแผน &nbsp;' +
      '<span style="display:inline-block;width:14px;height:6px;background:#2F6DB5;vertical-align:middle"></span> ผลงานที่ทำได้ &nbsp;' +
      '<span style="display:inline-block;width:14px;height:2px;background:#C0392B;vertical-align:middle"></span> แผนงานสะสม &nbsp;' +
      '<span style="display:inline-block;width:14px;height:3px;background:#1D4F91;vertical-align:middle"></span> ผลงานสะสม &nbsp;' +
      '<span style="display:inline-block;width:10px;height:8px;background:#FFF6D6;border:1px solid #F0D58C;vertical-align:middle"></span> ช่วงวันที่รายงาน · สเกล 0–100% ด้านซ้ายของแถบ' +
      (cv.scheduled ? '' : '<br>ยังไม่ได้กำหนดตารางแผนงานของรายการ — เส้นแผนใช้ S-Curve มาตรฐาน') + '</p>';
    return box('แผนงานเทียบผลงาน (S-Curve) ณ วันที่ ' + thaiDateTime(sh.today, false), lead +
      '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;table-layout:fixed;width:' + (18 + 112 + 38 + 80 + g.w) + 'px">' + colg + head + body +
      foot('แผนงาน % รายเดือน', pv, 'inc') + foot('แผนงาน % สะสม', pv, 'cum', '#C0392B') + foot('ผลงาน % รายเดือน', av, 'inc') + foot('ผลงาน % สะสม', av, 'cum', '#1D4F91') + '</table>' + legend);
  }
  /** 1.0.27 ตารางแผนงานเทียบผลงานแบบแถบตามหมวดงาน (รูปแบบเดียวกับ PT-F09) — ใช้สีพื้นช่องตาราง แสดงได้ทุกโปรแกรมอีเมล */
  function ganttHtml(g) {
    if (!g || !g.cols || !g.cols.length || !g.rows || !g.rows.length) return '';
    var cols = g.cols;
    var rows = g.rows.map(function (r) { return { name: r.name, w: r.w, plan: r.plan, actual: r.actual, pf: r.pf.slice(), af: r.af.slice() }; });
    // โครงการยาวเกิน 30 เดือน → รวมเป็นรายไตรมาส (ตารางไม่กว้างเกินหน้าอีเมล)
    var step = cols.length > 30 ? 3 : 1;
    if (step > 1) {
      var nc = [];
      for (var i = 0; i < cols.length; i += step) nc.push({ ym: cols[i].ym, now: cols.slice(i, i + step).some(function (c) { return c.now; }), n: Math.min(step, cols.length - i) });
      rows.forEach(function (r) {
        var avg = function (arr) { var o = []; for (var i = 0; i < arr.length; i += step) { var s = arr.slice(i, i + step); o.push(s.reduce(function (a, b) { return a + b; }, 0) / s.length); } return o; };
        r.pf = avg(r.pf); r.af = avg(r.af);
      });
      cols = nc;
    }
    var years = [];
    cols.forEach(function (c) { var y = +c.ym.slice(0, 4) + 543, l = years[years.length - 1]; if (l && l.y === y) l.n++; else years.push({ y: y, n: 1 }); });
    var th = 'style="padding:2px 1px;font-weight:600;color:#46516A;border-bottom:1px solid #DADED7;font-size:10px;text-align:center"';
    // ช่องเดือน: แถบแผน = ขอบบน (เทา) · แถบผลงาน = ขอบล่าง (น้ำเงิน) — แถวเดียวต่อหมวด สูงเท่ากันทุกโปรแกรมอีเมล
    var col = function (f, on, soft) { return f >= 0.5 ? on : f > 0.1 ? soft : '#FFFFFF'; };
    var cell = function (pf, af, now) { return '<td style="padding:0;height:14px;border-top:6px solid ' + col(pf, '#8E97AA', '#D3D8E2') + ';border-bottom:6px solid ' + col(af, '#1D4F91', '#9CB6DC') + (now ? ';background:#FFF6D6' : '') + '"></td>'; };
    var nowCol = function (c) { return c.now ? ' style="padding:2px 1px;font-weight:700;color:#7A5A00;border-bottom:1px solid #DADED7;font-size:10px;text-align:center;background:#FFF6D6"' : ' ' + th; };
    var head = '<tr><th rowspan="2" style="padding:2px 4px;text-align:left;color:#46516A;border-bottom:1px solid #DADED7;font-size:11px">หมวดงาน</th><th rowspan="2" ' + th + '>%งาน</th>' +
      years.map(function (y) { return '<th colspan="' + y.n + '" ' + th + '>' + y.y + '</th>'; }).join('') + '<th rowspan="2" ' + th + '>แผน</th><th rowspan="2" ' + th + '>จริง</th></tr>' +
      '<tr>' + cols.map(function (c) { var m = +c.ym.slice(5, 7); return '<th' + nowCol(c) + '>' + (step > 1 ? 'Q' + (Math.floor((m - 1) / 3) + 1) : THAI_MONTHS[m - 1].replace(/\./g, '')) + '</th>'; }).join('') + '</tr>';
    var td = 'padding:3px 2px;border-bottom:1px solid #EEE;font-size:11px';
    var body = rows.map(function (r) {
      var late = r.plan != null && r.actual < r.plan - 0.05;
      return '<tr><td style="' + td + ';padding-left:4px">' + esc(cut(r.name, 60)) + '</td><td style="' + td + ';text-align:right">' + (+r.w).toFixed(1) + '</td>' +
        r.pf.map(function (f, i) { return cell(f, r.af[i], cols[i].now); }).join('') +
        '<td style="' + td + ';text-align:right">' + (r.plan == null ? '–' : (+r.plan).toFixed(1)) + '</td><td style="' + td + ';text-align:right;font-weight:700;color:' + (late ? '#C23B2E' : '#1D4F91') + '">' + (+r.actual).toFixed(1) + '</td></tr>';
    }).join('');
    return box('ตารางแผนงานเทียบผลงาน (ตามหมวดงาน)', '<table cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0 2px;width:100%;table-layout:fixed">' +
      '<colgroup><col style="width:30%"><col style="width:7%">' + cols.map(function () { return '<col>'; }).join('') + '<col style="width:7%"><col style="width:7%"></colgroup>' + head + body + '</table>' +
      '<p style="margin:4px 0 0;font-size:11px;color:#737D90"><span style="display:inline-block;width:14px;height:6px;background:#8E97AA"></span> แผนงาน (แถบบน) &nbsp; <span style="display:inline-block;width:14px;height:6px;background:#1D4F91"></span> ผลงานจริง (แถบล่าง ยาวตาม % ที่ทำได้ของช่วงแผน) &nbsp; <span style="display:inline-block;width:14px;height:6px;background:#FFF6D6;border:1px solid #F0D58C"></span> เดือนที่รายงาน · แผน/จริง = % ของหมวด</p>');
  }
  /** รูปถ่ายประจำสัปดาห์ 2 รูปต่อแถว (cid:ph1, ph2, …) */
  function photosHtml(photos, more, cols) {
    cols = cols === 3 ? 3 : 2;
    var w = cols === 3 ? 192 : 292, pc = cols === 3 ? '33%' : '50%';
    var cells = photos.map(function (x) {
      return '<td style="width:' + pc + ';padding:4px;vertical-align:top">' + inlineImg(x.cid, 'width="' + w + '" style="display:block;width:100%;max-width:' + w + 'px;height:auto;border-radius:4px"', x.caption || 'รูปถ่าย') +
        '<div style="font-size:12px;color:#46516A;margin-top:2px">' + (cols === 3 ? '' : esc(thaiDateTime(x.date, false))) + (x.caption ? (cols === 3 ? '' : ' · ') + esc(x.caption) : '') + (cols === 3 ? '' : ' <span style="color:#737D90">(' + esc(x.src || '') + ')</span>') + '</div></td>';
    });
    var rows = '';
    for (var i = 0; i < cells.length; i += cols) {
      var r = cells.slice(i, i + cols);
      while (r.length < cols) r.push('<td style="width:' + pc + '"></td>');
      rows += '<tr>' + r.join('') + '</tr>';
    }
    return box((cols === 3 ? 'รูปถ่ายวันนี้' : 'รูปถ่ายประจำสัปดาห์') + ' (' + photos.length + (more ? ' จาก ' + (photos.length + more) : '') + ' รูป)', '<table style="border-collapse:collapse;width:100%">' + rows + '</table>' + (more ? '<p style="margin:4px 0 0;font-size:12px;color:#737D90">รูปอื่นอีก ' + more + ' รูป — เปิดดูในระบบ</p>' : ''));
  }
  /** เลือกรูปของสัปดาห์จากรายงานประจำวัน (ผู้ควบคุมงานก่อน แล้วผู้รับจ้าง) และบันทึกความคืบหน้า — กระจายตามวัน ใหม่ก่อน ไม่เกิน max รูป */
  function weeklyPhotos(daily, updates, files, from, to, max) {
    var byId = Object.create(null);
    (files || []).forEach(function (f) { if (f && f.id) byId[f.id] = f; });
    var isImg = function (f) { return !!f && /^image\//.test(String(f.mime || '')) && !!(f.driveId || f.localBlob || f.url); };
    var inW = function (d) { return d && d >= from && d <= to; };
    var all = [], seen = Object.create(null);
    var add = function (f, date, cap, src) { if (!isImg(f) || seen[f.id]) return; seen[f.id] = true; all.push({ f: f, date: date, caption: cut(cap, 120), src: src }); };
    var ds = (daily || []).filter(function (d) { return inW(d.date); });
    ds.filter(function (d) { return dailyKind(d) === ''; }).concat(ds.filter(function (d) { return dailyKind(d) === 'contractor'; })).forEach(function (d) {
      (d.files || []).forEach(function (fid) { add(byId[fid], d.date, (d.captions || {})[fid] || '', dailyKind(d) === 'contractor' ? 'ผู้รับจ้าง' : 'รายงานประจำวัน'); });
    });
    (updates || []).filter(function (u) { return inW(u.date); }).forEach(function (u) {
      (files || []).forEach(function (f) { if (f && f.updateId === u.id) add(f, u.date, f.note || '', 'บันทึกความคืบหน้า'); });
    });
    var dates = [];
    all.forEach(function (x) { if (dates.indexOf(x.date) < 0) dates.push(x.date); });
    dates.sort().reverse();
    var picked = [], round = 0;
    while (picked.length < max && picked.length < all.length && round < 50) {
      dates.forEach(function (d) {
        if (picked.length >= max) return;
        var ofDay = all.filter(function (x) { return x.date === d && picked.indexOf(x) < 0; });
        if (ofDay.length) picked.push(ofDay[0]);
      });
      round++;
    }
    picked.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return { list: picked, more: all.length - picked.length };
  }
  /** ข้อมูลไฟล์ที่ผู้ส่งต้องใช้ดึงรูป (ไม่ส่งข้อมูลอื่นของไฟล์) */
  function photoRef(f) { return { id: f.id, projectId: f.projectId, name: f.name, mime: f.mime, size: f.size, driveId: f.driveId || '', spDrive: f.spDrive || '', url: f.url || '', localBlob: !!f.localBlob }; }
  var WEEKLY_PHOTOS = 6;

  /** รายงานประจำสัปดาห์ — c = { p, progress:{actual, plan, prevActual}, daily:[], subs, reqs, meetings, updates:[], settings, from, to, nowIso, appUrl } */
  function weeklyReportEmail(c) {
    var p = c.p, code = p.code ? '[' + p.code + '] ' : '';
    var inWeek = function (iso) { var d = String(iso || '').slice(0, 10); return d >= c.from && d <= c.to; };
    var prog = c.progress || {};
    var st = statusOf(prog, c.settings);
    var days = (c.daily || []).filter(function (d) { return inWeek(d.date); });
    var stopped = days.filter(function (d) { return d.stoppage && d.stoppage.stopped; });
    var men = days.length ? Math.round(days.reduce(function (a, d) { return a + manpowerTotal(d); }, 0) / days.length) : 0;
    // 1.0.38 วันฝนตกและปริมาณฝนของสัปดาห์
    var RAINY_ = { rain: 1, heavy: 1, storm: 1 };
    var rainy = days.filter(function (d) { return d.weather && (RAINY_[d.weather.am] || RAINY_[d.weather.pm]); });
    var rainMm = Math.round(days.reduce(function (a, d) { return a + (d.weather && d.weather.rain !== '' && d.weather.rain != null && isFinite(+d.weather.rain) ? +d.weather.rain : 0); }, 0) * 10) / 10;
    var subs = c.subs || [];
    var got = subs.filter(function (x) { return (x.history || []).some(function (h) { return (h.action === 'submit' || h.action === 'resubmit') && inWeek(h.at); }); });
    var closed = subs.filter(function (x) { return x.status !== 'pending' && inWeek(x.closedAt); });
    var pend = pendingLines(p, subs, c.settings, c.nowIso);
    var reqs = (c.reqs || []).map(function (r) { return { r: r, st: reqStatus(r, p, subs, c.to) }; }).filter(function (x) { return x.st.overdueDays > 0 || (x.st.leftDays != null && x.st.leftDays <= 14 && (x.st.state === 'none' || x.st.state === 'rejected')); });
    // 1.0.25 ปัญหาและอุปสรรค: จากบันทึกความคืบหน้า + การหยุดงาน/ความปลอดภัยในรายงานประจำวันของสัปดาห์
    var issues = [];
    (c.updates || []).filter(function (u) { return inWeek(u.date) && u.issues; }).forEach(function (u) { issues.push({ d: u.date, h: esc(thaiDateTime(u.date, false)) + ' — ' + esc(u.issues).replace(/\n/g, '<br>') }); });
    stopped.forEach(function (d) { issues.push({ d: d.date, h: esc(thaiDateTime(d.date, false)) + ' — <b style="color:#C23B2E">หยุดงาน' + (d.stoppage.hours ? ' ' + esc(d.stoppage.hours) + ' ชม.' : '') + '</b> ' + esc(d.stoppage.reason || 'ไม่ระบุสาเหตุ') }); });
    // 1.0.46 รายการตรวจที่ทำแล้ว ("✓ ประชุมความปลอดภัยก่อนเริ่มงาน" ฯลฯ) ไม่ใช่ปัญหา — แสดงเฉพาะบรรทัดอื่น (เหตุ ข้อสังเกต)
    days.forEach(function (d) {
      var rest = String(d.safety || '').split(/\n+/).map(function (x) { return x.trim(); }).filter(function (x) { return x && x.charAt(0) !== '✓'; });
      if (rest.length) issues.push({ d: d.date, h: esc(thaiDateTime(d.date, false)) + ' — ความปลอดภัย: ' + rest.map(esc).join('<br>') });
    });
    issues.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
    var rows = [
      ['ผลงานสะสม', '<b>' + esc(pctTxt(prog.actual)) + '</b> — แผน ' + esc(pctTxt(prog.plan)) + ' <span style="color:' + st.color + '">(' + esc(st.label) + ')</span>'],
      ['เพิ่มขึ้นในสัปดาห์', esc(prog.prevActual != null && prog.actual != null ? '+' + ((prog.actual - prog.prevActual) * 100).toFixed(1) + '%' : '–')],
      ['รายงานประจำวัน', esc(days.length + ' วัน · คนงานเฉลี่ย ' + men + ' คน/วัน' + (rainy.length ? ' · ฝนตก ' + rainy.length + ' วัน' + (rainMm ? ' (' + rainMm + ' มม.)' : '') : '') + (stopped.length ? ' · หยุดงาน ' + stopped.length + ' วัน' : ''))],
      ['เรื่องขออนุมัติ', esc('รับเข้า ' + got.length + ' · ปิดแล้ว ' + closed.length + ' · ค้างพิจารณา ' + pend.length)],
    ];
    // 1.0.45 ความปลอดภัยของสัปดาห์ + ปลอดอุบัติเหตุ (นับจากรายงานประจำวันทั้งหมดที่ส่งมา)
    var dAll = c.dailyAll || c.daily || [];
    if (dAll.length) {
      var sd = safeDays(p, dAll, c.to);
      // 1.0.46 เหตุแต่ละครั้ง (วันหนึ่งอาจมีหลายเหตุ) พร้อมเวลา
      var inc = incidentLog(dAll, c.from, c.to).list;
      var incTxt = inc.length ? inc.map(function (e) { return thaiDateTime(e.date, false) + (e.time ? ' ' + e.time + ' น.' : '') + ' ' + INCIDENT[e.type]; }).join(' · ') : 'ไม่มีเหตุ';
      rows.push(['ความปลอดภัย', (inc.some(function (e) { return INCIDENT_ALERT[e.type]; }) ? '<b style="color:#C23B2E">' + esc(incTxt) + '</b>' : esc(incTxt)) + (sd ? esc(' · ปลอดอุบัติเหตุ ' + sd.days + ' วัน') : '')]);
    }
    // 1.0.38 รายการแก้ไขงาน
    var pl = c.punch || [];
    if (pl.length) {
      var ps = punchSummary(pl, c.to);
      var closedWk = pl.filter(function (r) { return r.status === 'closed' && (r.history || []).some(function (h) { return h.act === 'close' && inWeek(h.at); }); }).length;
      var newWk = pl.filter(function (r) { return inWeek(r.createdAt); }).length;
      rows.push(['รายการแก้ไขงาน', esc('รอแก้ไข ' + ps.open + ' · รอตรวจ ' + ps.fixed + (ps.overdue ? ' · เกินกำหนด ' + ps.overdue : '') + ' · สัปดาห์นี้เพิ่ม ' + newWk + ' ปิด ' + closedWk)]);
    }
    // 1.0.39 แบบตรวจงานของสัปดาห์ และทะเบียนแก้ไขสัญญา
    var qwk = (c.qc || []).filter(function (r) { return r.status === 'done' && inWeek(r.date || r.doneAt); });
    if (qwk.length) {
      var qs = qcSummary(qwk);
      rows.push(['แบบตรวจงาน', esc('สัปดาห์นี้ตรวจ ' + qwk.length + ' ครั้ง · ผ่าน ' + (qs.pass + qs.cond) + ' · ไม่ผ่าน ' + qs.fail) + (qs.fail ? ' — ' + esc(qwk.filter(function (r) { return r.result === 'fail'; }).slice(0, 3).map(function (r) { return r.title + (r.location ? ' (' + r.location + ')' : ''); }).join(', ')) : '')]);
    }
    if ((c.chg || []).length) {
      var cs = chgSummary(c.chg);
      if (cs.approvedAmt || cs.approvedDays || cs.pending || cs.fineDays) rows.push(['แก้ไขสัญญา', esc((cs.approvedAmt ? 'งานเพิ่ม-ลดที่อนุมัติ ' + (cs.approvedAmt > 0 ? '+' : '−') + Math.abs(cs.approvedAmt).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' บาท · ' : '') + 'ขยายเวลา +' + cs.approvedDays + ' วัน' + (cs.fineDays ? ' · งด/ลดค่าปรับ ' + cs.fineDays + ' วัน' : '') + (cs.pending ? ' · รอพิจารณา ' + cs.pending + ' รายการ' : ''))]);
    }
    var body = table(['', ''], rows.map(function (r) { return ['<span style="color:#737D90">' + r[0] + '</span>', r[1]]; }));
    // 1.0.28 S-Curve แผ่นเดียวแบบแบบฟอร์มแผนงาน (แทนกราฟ ตารางรายเดือน และตารางแถบที่แยกกัน)
    if (c.curve) body += c.curve.sheet ? sheetHtml(c.curve) : curveHtml(c.curve);
    body += box('ปัญหาและอุปสรรค', ul(issues.map(function (x) { return x.h; })));
    // 1.0.46 งานตามแผน 2 สัปดาห์ข้างหน้า (คณะกรรมการ/เจ้าของโครงการเห็นงานที่จะต้องตรวจ · ผู้ควบคุมงานเตรียมนัดตรวจ)
    if (c.ahead && c.ahead.length) {
      var AH = { late: 'เลยกำหนด', finish: 'ควรเสร็จ', ongoing: 'กำลังทำ', start: 'เริ่มตามแผน' };
      var ahL = c.ahead.slice(0, 12).map(function (x) {
        var d = function (iso) { return thaiDateTime(iso, false); };
        var when = x.state === 'late' ? 'ควรเสร็จ ' + d(x.end) + ' · ทำได้ ' + x.act + '%' : x.state === 'start' ? 'เริ่ม ' + d(x.start) + ' – ' + d(x.end) : d(x.start) + ' – ' + d(x.end) + ' · ทำได้ ' + x.act + '% (แผน ' + x.plan + '%)';
        var col = x.state === 'late' ? '#C23B2E' : x.state === 'finish' ? '#9A5B00' : '#42506A';
        return '<b style="color:' + col + '">' + esc(AH[x.state] || '') + '</b> ' + esc((x.no ? x.no + ' ' : '') + x.desc) + ' — <span style="color:#5A6372">' + esc(when) + '</span>' + (x.behind ? ' <b style="color:#C23B2E">ช้ากว่าแผน</b>' : '');
      });
      if (c.ahead.length > 12) ahL.push('<span style="color:#737D90">และอีก ' + (c.ahead.length - 12) + ' รายการ</span>');
      body += box('งานตามแผน 2 สัปดาห์ข้างหน้า', ul(ahL));
    }
    if (c.photos && c.photos.length) body += photosHtml(c.photos, c.photoMore || 0);
    body += box('เรื่องที่รอพิจารณา', ul(pend));
    if (reqs.length) body += box('เอกสารที่ต้องส่ง (เลยกำหนด/ภายใน 14 วัน)', ul(reqs.map(function (x) { return esc(x.r.title) + ' — ' + (x.st.overdueDays ? '<b style="color:#C23B2E">เลยกำหนด ' + x.st.overdueDays + ' วัน</b>' : 'ครบกำหนด ' + esc(thaiDateTime(x.st.due, false))); })));
    var next = (c.meetings || []).filter(function (m) { return m.status === 'scheduled' && m.startAt.slice(0, 10) > c.to; }).slice(0, 5);
    if (next.length) body += box('ประชุมที่กำลังจะถึง', ul(next.map(function (m) { return esc(m.title + ' — ' + meetingWhen(m)); })));
    // 1.0.27 ลิงก์ไปรายงานฉบับนี้ในระบบ (พิมพ์/บันทึก PDF ทั้งฉบับ) และตาราง PT-F09 ตามรายการ BOQ — เปิดในเบราว์เซอร์ (ต้องเข้าสู่ระบบ)
    if (!c.print && c.appUrl) {
      var wl = linkFor(c.appUrl, p, '/weekly/' + c.to), pl = p.startDate ? linkFor(c.appUrl, p, '/boq/plan?pva=' + c.to) : '';
      body += box('ฉบับพิมพ์ / PDF', '<p style="margin:0"><a href="' + esc(wl) + '" target="_blank" style="color:#1D4F91;font-weight:600">พิมพ์รายงานประจำสัปดาห์ฉบับนี้ทั้งฉบับ (บันทึกเป็น PDF ได้)</a>' +
        (pl ? '<br><a href="' + esc(pl) + '" target="_blank" style="color:#1D4F91">ตารางแผนงานเทียบผลงานแยกตามรายการ BOQ (แบบพิมพ์ PT-F09)</a>' : '') +
        '<br><span style="color:#737D90;font-size:12px">เปิดในเบราว์เซอร์ แล้วเข้าสู่ระบบ</span></p>');
    }
    return {
      subject: code + 'รายงานประจำสัปดาห์ ' + thaiDateTime(c.from, false) + '–' + thaiDateTime(c.to, false) + ' — ' + p.name + ' (' + pctTxt(prog.actual) + ')',
      html: layout('รายงานประจำสัปดาห์', 'สรุปการปฏิบัติงานของผู้รับจ้างและผลการควบคุมงาน สำหรับคณะกรรมการตรวจรับพัสดุและผู้เกี่ยวข้อง', [['โครงการ', esc(p.name)], ['ช่วงวันที่', esc(thaiDateTime(c.from, false) + ' – ' + thaiDateTime(c.to, false))], ['ผู้รับจ้าง', esc(p.contractor || '–')]], body, linkFor(c.appUrl, p), 'เปิดโครงการ'),
    };
  }
  /** รายงานความคืบหน้าประจำเดือน — c = { rows:[{ p, progress, pending, late, overdueReqs, closed, avgDays, daysLeft }], month:'YYYY-MM', settings, appUrl, title } */
  function monthlyReportEmail(c) {
    var rows = c.rows || [];
    var behind = rows.filter(function (r) { return statusOf(r.progress, c.settings).label === 'ล่าช้ากว่าแผน'; }).length;
    var head = ['โครงการ', 'ผลงาน', 'แผน', 'ต่าง', 'สถานะ', 'เรื่องค้าง', 'ปิดเรื่อง (เฉลี่ยวัน)'];
    var withInc = rows.some(function (r) { return r.inc; }); // 1.0.46 คอลัมน์ความปลอดภัย (มีรายงานประจำวัน)
    if (withInc) head.push('ความปลอดภัย');
    var tbl = table(head, rows.map(function (r) {
      var st = statusOf(r.progress, c.settings);
      var diff = r.progress && r.progress.actual != null && r.progress.plan != null ? ((r.progress.actual - r.progress.plan) * 100).toFixed(1) : '–';
      return [
        '<b>' + esc(r.p.code || '') + '</b> ' + esc(r.p.name) + (r.daysLeft != null ? '<br><span style="color:#737D90;font-size:12px">' + (r.daysLeft >= 0 ? 'เหลือ ' + r.daysLeft + ' วัน' : 'เกินสัญญา ' + (-r.daysLeft) + ' วัน') + '</span>' : ''),
        esc(pctTxt(r.progress && r.progress.actual)), esc(pctTxt(r.progress && r.progress.plan)),
        '<span style="color:' + st.color + '">' + esc(diff) + '</span>', '<span style="color:' + st.color + '">' + esc(st.label) + '</span>',
        esc(String(r.pending || 0)) + (r.late ? ' <span style="color:#C23B2E">(แดง ' + r.late + ')</span>' : '') + (r.overdueReqs ? '<br><span style="color:#C23B2E;font-size:12px">เอกสารเลยกำหนด ' + r.overdueReqs + '</span>' : ''),
        esc(String(r.closed || 0)) + (r.avgDays != null ? ' (' + r.avgDays.toFixed(1) + ')' : ''),
      ].concat(withInc ? [incCountsHtml(r.inc)] : []);
    }));
    var mm = String(c.month || '');
    var monthTxt = mm ? THAI_MONTHS[(+mm.slice(5, 7) || 1) - 1] + ' ' + String(+mm.slice(0, 4) + 543) : '';
    var link = pageLink(c.appUrl, '/summary');
    return {
      subject: (c.title || 'รายงานความคืบหน้าประจำเดือน') + ' ' + monthTxt + ' — ' + rows.length + ' โครงการ' + (behind ? ' (ล่าช้า ' + behind + ')' : ''),
      html: layout(c.title || 'รายงานความคืบหน้าประจำเดือน', 'ผลงาน ณ วันที่บันทึกความคืบหน้าล่าสุดของแต่ละโครงการ', [['เดือน', esc(monthTxt)], ['จำนวนโครงการ', esc(rows.length + ' โครงการ' + (behind ? ' · ล่าช้ากว่าแผน ' + behind : ''))]], tbl, link, 'เปิดสรุปผู้บริหาร'),
    };
  }
  /** ผู้รับรายงาน: daily = ระดับ "ทุกเรื่อง" · weekly/monthly = "ทุกเรื่อง" + "ผลการพิจารณา" + คณะกรรมการทุกคน (ระเบียบฯ ข้อ 176/178) */
  /** 1.0.26 ผู้รับรายงานของโครงการตามที่ตั้งไว้: บทบาทที่เลือก + ผู้ที่ตั้งรับ "ทุกเรื่อง" เอง − ผู้ที่ตั้ง "ไม่รับ" + รายชื่อระดับระบบ + อีเมลเพิ่มเติม (ไม่รวมผู้รับจ้าง) */
  function reportRecipients(p, kind, withDaily, settings) {
    var all = members(p);
    // ยังไม่ได้บันทึกรายงานประจำวัน = งานที่ต้องทำ จึงเตือนผู้ควบคุมงานและเจ้าของโครงการเสมอ
    if (kind === 'daily' && !withDaily) return uniq(all.filter(function (m) { return m.role === 'supervisor' || m.role === 'owner'; }).map(function (m) { return m.email; }));
    var r = mailRules(settings, p)[kind === 'weekly' ? 'weekly' : 'daily'];
    // การรับอีเมลที่ตั้งไว้เอง (ไม่ใช่ค่าเริ่มต้นของบทบาท): "ทุกเรื่อง" = รับด้วย · "ไม่รับ" = ไม่ส่ง
    var own = function (m) {
      if (m.role === 'owner') return p.ownerNotify || '';
      var x = (p.members || []).filter(function (y) { return y && norm(y.email) === m.email; })[0];
      return (x && x.notify) || '';
    };
    var contractors = all.filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; });
    var optOut = all.filter(function (m) { return own(m) === 'none'; }).map(function (m) { return m.email; });
    var out = all.filter(function (m) { return m.role !== 'contractor' && (r.to.indexOf(m.role) >= 0 || (m.role !== 'owner' && own(m) === 'all')); }).map(function (m) { return m.email; });
    r.to.forEach(function (k) { if (MAIL_TO[k] && MAIL_TO[k].sys) out = out.concat(emailList((settings || {})[MAIL_TO[k].sys], 50)); });
    out = out.concat(r.extra);
    return uniq(out.map(norm)).filter(function (e) { return e && contractors.indexOf(e) < 0 && optOut.indexOf(e) < 0; });
  }

  /** แท็บรายงานประจำวัน: ทุกคนในโครงการ (1.0.15 ผู้รับจ้างเห็นและบันทึก Daily Report & Request ของตน) */
  function canSeeDaily(p, user) { return canView(p, user); }
  /** รายงานของผู้ควบคุมงานเป็นบันทึกภายใน — ผู้รับจ้างเห็นเฉพาะรายงานของผู้รับจ้าง */
  function canSeeDailyRec(p, user, d) {
    if (!canView(p, user) || !d) return false;
    return dailyKind(d) === 'contractor' || roleOf(p, user && user.email) !== 'contractor';
  }
  /** เอกสาร "เฉพาะเจ้าหน้าที่" ไม่แสดงต่อผู้ที่เป็นผู้รับจ้างอย่างเดียว · 1.0.29 ระเบียบและห้องเอกสารแผนก: เฉพาะคนในแผนก ผู้บริหาร ผู้ดูแลระบบ */
  function canSeeLibrary(item, user, projects) {
    if (!item || !user) return false;
    if (user.isAdmin) return true;
    if (item.active === false) return false;
    var a = libAudience(item);
    if (a === 'dept') return deptAccess(user);
    if (a === 'all') return true;
    if (user.isExec || user.isDept) return true;
    return (projects || []).some(function (p) { return insider(p, user); });
  }
  /**
   * 1.0.29 แบบฟอร์มที่ผู้ควบคุมงานออก (บันทึกควบคุมงาน ผลตรวจวัสดุ รายงานประจำสัปดาห์ บันทึกการประชุม ใบสั่งการ หนังสือเร่งรัด ฯลฯ)
   * เปิดได้: คนในแผนก ผู้บริหาร ผู้ดูแลระบบ และเจ้าของโครงการ/ผู้ควบคุมงานของโครงการนั้น — คนนอกแผนก (รวมผู้รับจ้าง) เปิดไม่ได้
   */
  function canUseStaffForms(user, p) {
    if (!user || !user.email) return false;
    if (deptAccess(user)) return true;
    if (!p) return false;
    if (isOwner(p, user)) return true;
    return roleOf(p, user.email) === 'supervisor';
  }
  var DEPT_FILE_CATEGORY = 'ห้องแผนก';
  /**
   * 1.0.29 ไฟล์ที่ผู้ใช้เห็นได้ — refs = { daily: {id: รายงาน}, chat: {fileId: ห้อง} }
   * ไฟล์ห้องแผนก (ไม่มีโครงการ): คนในแผนก ผู้บริหาร ผู้ดูแลระบบ
   * ผู้รับจ้าง: ไม่เห็นเอกสารที่ผู้ควบคุมงานออก — PDF รายงานประจำวัน/สัปดาห์/ใบสั่งการที่บันทึกเข้าเอกสาร ไฟล์แนบรายงานของผู้ควบคุมงาน และไฟล์ในห้องสนทนาภายใน
   */
  function canSeeFileRec(f, p, user, refs) {
    if (!f || !user || !user.email) return false;
    if (!f.projectId) return f.category === DEPT_FILE_CATEGORY && deptAccess(user);
    if (!p || !canView(p, user)) return false;
    if (user.isAdmin || user.isDept || user.isExec || isOwner(p, user) || roleOf(p, user.email) !== 'contractor') return true;
    if (f.uploadedByEmail && norm(f.uploadedByEmail) === norm(user.email)) return true; // ไฟล์ที่ตนอัปโหลดเอง
    refs = refs || {};
    var d = f.updateId && refs.daily ? refs.daily[f.updateId] : null;
    if (d) return canSeeDailyRec(p, user, d);
    if (f.category === DAILY_DOC_CATEGORY) return false;
    if (f.category === 'ไฟล์จากห้องสนทนา') {
      var ch = refs.chat ? refs.chat[f.id] : '';
      return !!ch && ch !== 'internal' && ch !== 'dept';
    }
    return true;
  }
  function projectActive(p, today) {
    if (!p || ['done', 'cancelled', 'paused', 'planning'].indexOf(p.status) >= 0) return false;
    return !p.startDate || p.startDate <= today;
  }
  function dowOf(iso) { return new Date(String(iso).slice(0, 10) + 'T00:00:00Z').getUTCDay(); }
  var WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  // ---------- 1.0.26 ตั้งค่าอีเมลอัตโนมัติรายชนิด: ส่งหรือไม่ · วันไหน · กี่โมง · ถึงใคร · เนื้อหา ----------
  var MAIL_KINDS = ['reminders', 'daily', 'weekly', 'monthly'];
  /** ผู้รับที่เลือกได้ (ผู้รับจ้างไม่รับรายงานภายในเสมอ) — proj = บทบาทในโครงการ · sys = รายชื่อระดับระบบ */
  var MAIL_TO = {
    owner: { label: 'เจ้าของโครงการ', proj: true }, supervisor: { label: 'ผู้ควบคุมงาน', proj: true }, committee: { label: 'คณะกรรมการตรวจรับ', proj: true },
    head: { label: 'หัวหน้า/ผู้บริหารโครงการ', proj: true }, viewer: { label: 'ผู้ติดตาม', proj: true },
    dept: { label: 'คนในแผนก', sys: 'deptMembers' }, exec: { label: 'ผู้บริหาร', sys: 'executives' }, admins: { label: 'ผู้ดูแลระบบ', sys: 'admins' },
    contractor: { label: 'ผู้รับจ้าง', proj: true }, // 1.0.46 เฉพาะอีเมลแจ้งเหตุ (ผู้ควบคุมงานเป็นผู้แจ้ง — ผู้รับจ้างควรรู้ทันที)
  };
  var MAIL_TO_KINDS = { daily: ['owner', 'supervisor', 'committee', 'head', 'viewer', 'dept', 'exec', 'admins'], weekly: ['owner', 'supervisor', 'committee', 'head', 'viewer', 'dept', 'exec', 'admins'], monthly: ['owner', 'dept', 'exec', 'admins'], incident: ['owner', 'supervisor', 'contractor', 'committee', 'head', 'viewer', 'dept', 'exec', 'admins'] };
  /** เนื้อหารายงานประจำวันที่เลือกได้ */
  var DAILY_PARTS = {
    work: 'การดำเนินงาน', time: 'เวลาเข้า–ออกงาน', progress: 'ผลงานเทียบแผน', photos: 'รูปถ่าย', issues: 'ปัญหา/หยุดงาน/ความปลอดภัย (เมื่อมี)',
    manpower: 'แรงงานและเครื่องจักร', weather: 'สภาพอากาศ', materials: 'วัสดุเข้าหน่วยงาน', instructions: 'ข้อสั่งการถึงผู้รับจ้าง', request: 'งานที่ขอทำวันถัดไป', pending: 'เรื่องที่รอพิจารณา',
  };
  var DAILY_PARTS_DEFAULT = ['work', 'time', 'progress', 'photos', 'issues'];
  function hourOf(v, d) { var n = Math.round(+v); return v === '' || v == null || !isFinite(n) || n < 0 || n > 23 ? d : n; }
  function daysOf(v, d) {
    if (!Array.isArray(v)) return d.slice();
    var out = [];
    v.forEach(function (x) { var n = Math.round(+x); if (n >= 0 && n <= 6 && out.indexOf(n) < 0) out.push(n); });
    return out.sort();
  }
  function pickList(v, allowed, d) {
    if (!Array.isArray(v)) return d.slice();
    var out = [];
    v.forEach(function (x) { if (allowed.indexOf(x) >= 0 && out.indexOf(x) < 0) out.push(x); });
    return out;
  }
  function emailList(v, max) {
    var out = [];
    parseList(Array.isArray(v) ? v.join(',') : v).forEach(function (x) { x = norm(x); if (validEmail(x) && out.indexOf(x) < 0 && out.length < (max || 30)) out.push(x); });
    return out;
  }
  /** ค่าตั้งอีเมลอัตโนมัติที่ใช้จริง (มีค่าเริ่มต้นเสมอ) — ไม่เคยตั้งแบบใหม่ = แปลงจากค่าเดิม (ก่อน 1.0.26) ให้ส่งเหมือนเดิม */
  // ---------- 1.0.27 ทีมงานโครงการ (รูป ชื่อ ตำแหน่ง) และผู้ช่วยงานจากแผนก ----------
  var TEAM_FILE_CATEGORY = 'รูปทีมงาน';
  var TEAM_MAX = 60;
  /** บุคคลที่ไม่ได้เป็นสมาชิกของระบบ: ผู้ช่วยงาน (คนในแผนกที่มาช่วย) · บุคลากรอื่น (วิศวกร/โฟร์แมนผู้รับจ้าง ฯลฯ) */
  var TEAM_ROLES = { helper: 'ผู้ช่วยงาน (คนในแผนก)', staff: 'บุคลากรผู้รับจ้าง/อื่น ๆ' };
  /** ลำดับในแผนผัง (บนลงล่าง) */
  var TEAM_TIERS = [
    { key: 'lead', label: 'ผู้บริหารและเจ้าของโครงการ', roles: ['head', 'owner'] },
    { key: 'sup', label: 'ผู้ควบคุมงาน', roles: ['supervisor'] },
    { key: 'com', label: 'คณะกรรมการตรวจรับพัสดุ', roles: ['committee'] },
    { key: 'help', label: 'ผู้ช่วยงาน', roles: ['helper'] },
    { key: 'view', label: 'ผู้ติดตามงาน', roles: ['viewer'] },
    { key: 'con', label: 'ผู้รับจ้าง', roles: ['contractor', 'staff'] },
  ];
  function teamRaw(p) {
    var t = p && p.team;
    if (typeof t === 'string') { try { t = t ? JSON.parse(t) : []; } catch (e) { t = []; } }
    return Array.isArray(t) ? t.filter(isPlainObj) : [];
  }
  /** ทีมงานที่แสดง: สมาชิกของโครงการ (ข้อมูลเพิ่มจาก team ที่อีเมลตรงกัน) + บุคคลเพิ่มเติม */
  function teamOf(p) {
    var t = teamRaw(p);
    var byEmail = {};
    t.forEach(function (x) { if (x.email) byEmail[norm(x.email)] = x; });
    var out = members(p).map(function (m) {
      var x = byEmail[m.email] || {};
      return { id: x.id || '', email: m.email, name: x.name || m.name || m.email, role: m.role, acts: m.role === 'owner' ? ownerActsAs(p) : '', seat: m.seat,
        title: x.title || '', org: x.org || '', phone: x.phone || '', note: x.note || '', photo: x.photo || '', show: x.show !== false, member: true };
    });
    t.forEach(function (x) {
      if (x.email && out.some(function (o) { return o.email === norm(x.email); })) return;
      out.push({ id: x.id, email: x.email ? norm(x.email) : '', name: x.name || x.email || '', role: x.role === 'helper' ? 'helper' : 'staff', acts: '', seat: null,
        title: x.title || '', org: x.org || '', phone: x.phone || '', note: x.note || '', photo: x.photo || '', show: x.show !== false, member: false });
    });
    return out;
  }
  /** ผู้ควบคุมงานของโครงการ (รวมเจ้าของโครงการที่ทำหน้าที่ผู้ควบคุมงาน) — ใช้แสดงในรายงานผู้บริหาร */
  function supervisorsOf(p) {
    return teamOf(p).filter(function (x) { return x.role === 'supervisor' || (x.role === 'owner' && x.acts === 'supervisor'); });
  }
  /** สิทธิ์แก้ทีมงาน: full = เจ้าของโครงการ/ผู้ดูแลระบบ/ผู้จัดการสมาชิก · helpers = คนในแผนก/ผู้บริหาร (เพิ่ม/แก้ผู้ช่วยงาน) · self = สมาชิกแก้ข้อมูลของตัวเอง */
  function teamRights(p, user) {
    if (!p || !user || !canView(p, user)) return {};
    var r = {};
    if (user.isAdmin || isOwner(p, user) || can(p, user, 'manageMembers')) r.full = true;
    if (user.isDept || user.isExec) r.helpers = true;
    if (roleOf(p, user.email)) r.self = true;
    return r;
  }
  function canEditTeam(p, user) { var r = teamRights(p, user); return !!(r.full || r.helpers || r.self); }
  /** ตรวจรายการทีมงานที่ส่งมา — photos = { fileId: true } รูปของโครงการนี้ · newId() = สร้างรหัสใหม่ */
  function cleanTeam(list, photos, newId) {
    if (!Array.isArray(list)) throw fail('ข้อมูลทีมงานไม่ถูกต้อง', 'invalid');
    var out = [], seen = {};
    list.slice(0, TEAM_MAX).forEach(function (x) {
      if (!isPlainObj(x)) return;
      var id = safeId(x.id) ? x.id : (newId ? newId() : '');
      if (!id || seen[id]) return;
      var email = x.email ? norm(x.email) : '';
      if (email && !validEmail(email)) throw fail('"' + cut(email, 60) + '" ไม่ใช่อีเมลที่ถูกต้อง', 'invalid');
      var name = cut(x.name, 120);
      if (!name && !email) return;
      seen[id] = true;
      var ph = typeof x.photo === 'string' && photos && ownKey(photos, x.photo) ? x.photo : '';
      out.push({ id: id, email: email, name: name, role: x.role === 'helper' ? 'helper' : 'staff', title: cut(x.title, 120), org: cut(x.org, 120),
        phone: cut(String(x.phone || '').replace(/[^\d+\-\s()#ต่อ]/g, ''), 40), note: cut(x.note, 300), photo: ph, show: x.show !== false && x.show !== 'false' });
    });
    return out;
  }
  /** สิทธิ์ไม่ถึง full: แก้ได้เฉพาะผู้ช่วยงาน (helpers) และ/หรือข้อมูลของตัวเอง (self) — คืนข้อความผิดพลาด หรือ '' */
  function teamDiffAllowed(old, next, rights, user) {
    if (rights.full) return '';
    var me = norm(user && user.email);
    var key = function (x) { return JSON.stringify([x.email || '', x.name || '', x.role || '', x.title || '', x.org || '', x.phone || '', x.note || '', x.photo || '', x.show !== false]); };
    var mine = function (x) { return !!(x && me && norm(x.email) === me); };
    var o = {}, n = {};
    (old || []).forEach(function (x) { if (x && x.id) o[x.id] = x; });
    (next || []).forEach(function (x) { if (x && x.id) n[x.id] = x; });
    var ids = Object.keys(o).concat(Object.keys(n).filter(function (k) { return !o[k]; }));
    for (var i = 0; i < ids.length; i++) {
      var a = o[ids[i]], b = n[ids[i]];
      if (a && b && key(a) === key(b)) continue;
      var okHelper = rights.helpers && (!a || a.role === 'helper') && (!b || b.role === 'helper');
      var okSelf = rights.self && (mine(a) || (!a && mine(b))) && (!b || mine(b)) && (!b || !a || (b.role === a.role && (b.show !== false) === (a.show !== false)));
      if (!okHelper && !okSelf) return 'คุณแก้ได้เฉพาะ' + (rights.helpers ? 'ผู้ช่วยงาน' : '') + (rights.helpers && rights.self ? 'และ' : '') + (rights.self ? 'ข้อมูลของตัวเอง' : '') + ' — รายการอื่นให้เจ้าของโครงการแก้';
    }
    return '';
  }

  // ---------- 1.0.28 รูปและข้อมูลของบัญชีผู้ใช้ (ใช้ทุกโครงการ: แผนผังทีมงาน รายงานและสไลด์ผู้บริหาร) ----------
  /** รูปเก็บเป็น data URL สี่เหลี่ยมจัตุรัส (ย่อ/ครอปในเบราว์เซอร์) — ไม่เกินช่องของ Google Sheet */
  var PROFILE_PHOTO_MAX = 45000;
  var PROFILE_PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+={0,2}$/;
  function validProfilePhoto(v) { return typeof v === 'string' && v.length <= PROFILE_PHOTO_MAX && PROFILE_PHOTO_RE.test(v); }
  /** ตรวจข้อมูลโปรไฟล์ที่ส่งมา — photo: undefined/null = คงเดิม · '' = เอารูปออก · data URL = รูปใหม่ */
  /**
   * 1.0.44 สถานะไม่อยู่ (ลา/ไปราชการ/อบรม) — แนวคิด Out of office ของ Outlook/Gmail และสถานะของ Slack
   * { from, until, note, backup } · until = วันสุดท้ายที่ไม่อยู่ · ตั้งล่วงหน้าได้ไม่เกิน AWAY_MAX_DAYS วัน
   * null = ไม่ได้ตั้ง/ยกเลิก
   */
  var AWAY_MAX_DAYS = 90;
  function cleanAway(a, todayIso, selfEmail) {
    if (a == null || a === '' || a === false) return null;
    if (!isPlainObj(a)) throw fail('สถานะไม่อยู่ไม่ถูกต้อง', 'invalid');
    var until = String(a.until || '');
    if (!validIsoDate(until)) throw fail('ระบุวันสุดท้ายที่ไม่อยู่', 'invalid');
    var from = validIsoDate(String(a.from || '')) ? String(a.from) : '';
    if (from && from > until) throw fail('วันเริ่มต้องไม่หลังวันสุดท้ายที่ไม่อยู่', 'invalid');
    if (todayIso && until < todayIso) throw fail('วันสุดท้ายที่ไม่อยู่ต้องไม่ใช่วันที่ผ่านมาแล้ว', 'invalid');
    if (todayIso && until > addDaysIso(todayIso, AWAY_MAX_DAYS)) throw fail('ตั้งสถานะไม่อยู่ได้ไม่เกิน ' + AWAY_MAX_DAYS + ' วันข้างหน้า', 'invalid');
    var backup = norm(a.backup || '');
    if (backup && !validEmail(backup)) throw fail('อีเมลผู้ติดต่อแทนไม่ถูกต้อง', 'invalid');
    if (backup && selfEmail && backup === norm(selfEmail)) throw fail('ผู้ติดต่อแทนต้องเป็นคนอื่น', 'invalid');
    return { from: from, until: until, note: cut(a.note, 200), backup: backup };
  }
  /** สถานะไม่อยู่ที่มีผลวันนี้ (หรือ null) */
  function awayNow(away, todayIso) {
    if (!isPlainObj(away) || !validIsoDate(String(away.until || ''))) return null;
    if (todayIso && (away.until < todayIso || (away.from && away.from > todayIso))) return null;
    return away;
  }
  function cleanProfile(x) {
    if (!isPlainObj(x)) throw fail('ข้อมูลบัญชีไม่ถูกต้อง', 'invalid');
    var email = norm(x.email);
    if (!validEmail(email)) throw fail('อีเมลไม่ถูกต้อง', 'invalid');
    var out = { email: email, title: cut(x.title, 120), org: cut(x.org, 120), phone: cut(String(x.phone || '').replace(/[^\d+\-\s()#ต่อ]/g, ''), 40) };
    if (x.away !== undefined) out.away = cleanAway(x.away, '', email);
    if (x.photo === '' ) out.photo = '';
    else if (x.photo != null) {
      if (!validProfilePhoto(x.photo)) throw fail(typeof x.photo === 'string' && x.photo.length > PROFILE_PHOTO_MAX ? 'รูปใหญ่เกินไป — เลือกรูปใหม่ (ระบบย่อให้อัตโนมัติ)' : 'รูปต้องเป็นไฟล์ภาพ JPG/PNG/WebP', 'invalid');
      out.photo = x.photo;
    }
    return out;
  }
  /** แก้รูป/ข้อมูลของบัญชีได้: เจ้าของบัญชีเอง หรือผู้ดูแลระบบ (หลังบ้าน) */
  function canEditProfile(user, email) {
    if (!user || !user.email) return false;
    return !!user.isAdmin || norm(user.email) === norm(email);
  }
  /**
   * อีเมลที่ผู้ใช้เห็นรูป/ข้อมูลได้ — null = ทุกบัญชี (ผู้ดูแลระบบ คนในแผนก ผู้บริหาร)
   * ผู้อื่น: ตัวเอง + สมาชิกและทีมงานของโครงการที่ตนเห็น
   */
  function profileScope(user, projects) {
    if (!user || !user.email) return {};
    if (user.isAdmin || user.isDept || user.isExec) return null;
    var out = {};
    out[norm(user.email)] = true;
    (projects || []).forEach(function (p) {
      if (!canView(p, user)) return;
      members(p).forEach(function (m) { out[m.email] = true; });
      teamRaw(p).forEach(function (x) { if (x.email && validEmail(norm(x.email))) out[norm(x.email)] = true; });
    });
    return out;
  }
  function inProfileScope(scope, email) { return scope === null || ownKey(scope, norm(email)); }

  /** 1.0.27 ค่าตั้งอีเมลของโครงการ (เฉพาะรายงานประจำวัน/ประจำสัปดาห์) — { daily?, weekly? } ชนิดที่ไม่มี = ใช้ค่าเริ่มต้นของระบบ */
  var PROJECT_MAIL_KINDS = ['daily', 'weekly'];
  function projectMailRaw(p) {
    var raw = p && p.mailRules;
    if (typeof raw === 'string') { try { raw = raw ? JSON.parse(raw) : null; } catch (e) { raw = null; } }
    return isPlainObj(raw) ? raw : {};
  }
  function isCustomMail(p, kind) { return PROJECT_MAIL_KINDS.indexOf(kind) >= 0 && isPlainObj(projectMailRaw(p)[kind]); }
  /** ค่าตั้งที่ใช้จริง — p = โครงการ (ไม่ใส่ = ค่าเริ่มต้นของระบบ) */
  function mailRules(settings, p) {
    var base = mailRulesBase(settings);
    if (!p) return base;
    var pr = projectMailRaw(p);
    PROJECT_MAIL_KINDS.forEach(function (k) {
      if (!isPlainObj(pr[k])) return;
      var merged = {};
      Object.keys(base[k]).forEach(function (f) { merged[f] = Object.prototype.hasOwnProperty.call(pr[k], f) ? pr[k][f] : base[k][f]; });
      var one = {}; one[k] = merged;
      base[k] = mailRulesBase({ mailRules: one })[k];
    });
    return base;
  }
  /** ตรวจค่าตั้งอีเมลของโครงการที่ส่งมา → { daily?, weekly? } (ไม่มีชนิดใด = ใช้ค่าเริ่มต้นทั้งหมด → '') */
  function cleanProjectMailRules(input) {
    var src = input;
    if (src == null || src === '') return '';
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (e) { throw fail('ค่าตั้งอีเมลของโครงการไม่ถูกต้อง', 'invalid'); } }
    if (!isPlainObj(src)) throw fail('ค่าตั้งอีเมลของโครงการไม่ถูกต้อง', 'invalid');
    var out = {}, any = false;
    PROJECT_MAIL_KINDS.forEach(function (k) {
      var x = src[k];
      if (!isPlainObj(x)) return;
      var bad = parseList(Array.isArray(x.extra) ? x.extra.join(',') : x.extra).filter(function (e) { return !validEmail(norm(e)); })[0];
      if (bad) throw fail('"' + cut(bad, 60) + '" ไม่ใช่อีเมลที่ถูกต้อง', 'invalid');
      var one = {}; one[k] = x;
      var r = mailRulesBase({ mailRules: one })[k];
      if (r.on && !r.days.length) throw fail('เลือกวันส่งอย่างน้อย 1 วัน (หรือปิดอีเมลนั้น)', 'invalid');
      out[k] = r; any = true;
    });
    // 1.0.46 อีเมลเพิ่มเติมของโครงการนี้สำหรับแจ้งเหตุ (เช่น จป. ประจำไซต์) — รวมกับผู้รับที่ผู้ดูแลระบบตั้ง
    if (isPlainObj(src.incident)) {
      var ix = src.incident.extra;
      var badI = parseList(Array.isArray(ix) ? ix.join(',') : ix).filter(function (e) { return !validEmail(norm(e)); })[0];
      if (badI) throw fail('"' + cut(badI, 60) + '" ไม่ใช่อีเมลที่ถูกต้อง', 'invalid');
      var ie = emailList(ix);
      if (ie.length) { out.incident = { extra: ie }; any = true; }
    }
    return any ? out : '';
  }
  function mailRulesBase(settings) {
    settings = settings || {};
    var raw = settings.mailRules;
    if (typeof raw === 'string') { try { raw = raw ? JSON.parse(raw) : null; } catch (e) { raw = null; } }
    raw = isPlainObj(raw) ? raw : {};
    var g = function (k) { return isPlainObj(raw[k]) ? raw[k] : {}; };
    var on = function (o, legacy) { return o.on == null ? settings[legacy] !== false && settings[legacy] !== 'false' : o.on === true || o.on === 'true'; };
    var wd = Math.round(+settings.reportWeekday);
    var oldWd = settings.reportWeekday === '' || settings.reportWeekday == null || !(wd >= 0 && wd <= 6) ? 5 : wd;
    var all = [0, 1, 2, 3, 4, 5, 6];
    var r = g('reminders'), d = g('daily'), w = g('weekly'), m = g('monthly'), inc = g('incident');
    var photos = function (v, dv) { var n = Math.round(+v); return v === '' || v == null || !isFinite(n) ? dv : Math.max(0, Math.min(6, n)); };
    return {
      reminders: { on: on(r, 'autoReminders'), days: daysOf(r.days, all), hour: hourOf(r.hour, hourOf(settings.reminderHour, 8)) },
      daily: {
        on: on(d, 'reportDaily'), days: daysOf(d.days, all), hour: hourOf(d.hour, hourOf(settings.reportHour, 17)),
        to: pickList(d.to, MAIL_TO_KINDS.daily, ['owner', 'supervisor']), extra: emailList(d.extra),
        missing: d.missing == null ? true : d.missing === true || d.missing === 'true',
        parts: pickList(d.parts, Object.keys(DAILY_PARTS), DAILY_PARTS_DEFAULT), photos: photos(d.photos, 3),
      },
      weekly: {
        on: on(w, 'reportWeekly'), days: daysOf(w.days, [oldWd]), hour: hourOf(w.hour, hourOf(settings.reportHour, 17)),
        to: pickList(w.to, MAIL_TO_KINDS.weekly, ['owner', 'supervisor', 'committee', 'head']), extra: emailList(w.extra), photos: photos(w.photos, WEEKLY_PHOTOS),
      },
      monthly: {
        on: on(m, 'reportMonthly'), dom: Math.max(1, Math.min(28, Math.round(+m.dom) || 1)), hour: hourOf(m.hour, hourOf(settings.reminderHour, 8)),
        to: pickList(m.to, MAIL_TO_KINDS.monthly, ['owner', 'dept', 'exec', 'admins']), extra: emailList(m.extra != null ? m.extra : settings.reportMonthlyTo),
      },
      // 1.0.46 แจ้งเหตุด้านความปลอดภัย (ส่งทันทีที่แจ้ง — ไม่มีตารางเวลา) · ค่าเริ่มต้น เจ้าของโครงการ + ผู้ควบคุมงาน
      incident: { to: pickList(inc.to, MAIL_TO_KINDS.incident, ['owner', 'supervisor']), extra: emailList(inc.extra) },
    };
  }
  /** ตรวจค่าที่ผู้ดูแลส่งมา → ข้อความ JSON ที่เก็บใน Settings (ค่านอกขอบเขตถูกตัดทิ้ง) */
  function cleanMailRules(input) {
    var src = input;
    if (typeof src === 'string') { try { src = JSON.parse(src); } catch (e) { throw fail('ค่าตั้งอีเมลอัตโนมัติไม่ถูกต้อง', 'invalid'); } }
    if (!isPlainObj(src)) throw fail('ค่าตั้งอีเมลอัตโนมัติไม่ถูกต้อง', 'invalid');
    ['daily', 'weekly', 'monthly', 'incident'].forEach(function (k) {
      var x = isPlainObj(src[k]) ? src[k] : {};
      var bad = parseList(Array.isArray(x.extra) ? x.extra.join(',') : x.extra).filter(function (e) { return !validEmail(norm(e)); })[0];
      if (bad) throw fail('"' + cut(bad, 60) + '" ไม่ใช่อีเมลที่ถูกต้อง', 'invalid');
    });
    var r = mailRules({ mailRules: src });
    MAIL_KINDS.forEach(function (k) { if (r[k].on && k !== 'monthly' && !r[k].days.length) throw fail('เลือกวันส่งอย่างน้อย 1 วัน (หรือปิดอีเมลนั้น)', 'invalid'); });
    return JSON.stringify(r);
  }
  /** ค่าตั้งเวลาอีเมลอัตโนมัติ (มีค่าเริ่มต้นเสมอ) — คงชื่อเดิมไว้ให้หน้าเว็บ/Code.gs รุ่นก่อน */
  function jobSettings(settings) {
    var r = mailRules(settings);
    return {
      reminderHour: r.reminders.hour, reportHour: r.daily.hour, reportWeekday: r.weekly.days.length ? r.weekly.days[0] : 5,
      reminders: r.reminders.on, daily: r.daily.on, weekly: r.weekly.on, monthly: r.monthly.on, rules: r,
    };
  }
  /** งานที่ถึงเวลาส่ง — local = { date, hour } (เวลาประเทศไทย) ; log = { reminders, daily, weekly, monthly } วันที่/เดือนที่ส่งล่าสุด */
  /** 1.0.27 โครงการที่ถึงเวลาส่งรายงานประจำวัน/สัปดาห์ ตามค่าตั้งของแต่ละโครงการ (log.P[kind][pid] = วันที่ส่งแล้ว) */
  function dueProjects(kind, settings, projects, local, log) {
    log = log || {};
    var sent = (isPlainObj(log.P) && isPlainObj(log.P[kind])) ? log.P[kind] : {};
    var dow = dowOf(local.date);
    return (projects || []).filter(function (p) {
      if (!projectActive(p, local.date)) return false;
      var x = mailRules(settings, p)[kind];
      if (!x.on || x.days.indexOf(dow) < 0 || local.hour < x.hour) return false;
      if (sent[p.id] === local.date) return false;
      // บันทึกจากเวอร์ชันก่อน 1.0.27 (มีแต่วันที่ส่งรวม) — โครงการที่ใช้ค่าเริ่มต้นถือว่าส่งแล้วถ้ารอบรวมส่งไปแล้ววันนี้
      if (!isPlainObj(log.P) && !isCustomMail(p, kind) && log[kind] === local.date) return false;
      return true;
    }).map(function (p) { return p.id; });
  }
  function dueJobs(settings, local, log, projects) {
    var r = mailRules(settings);
    log = log || {};
    var out = [];
    var day = +String(local.date).slice(8, 10), dow = dowOf(local.date);
    ['reminders', 'daily', 'weekly'].forEach(function (k) {
      if (k !== 'reminders' && projects) { if (dueProjects(k, settings, projects, local, log).length) out.push(k); return; }
      var x = r[k];
      if (x.on && x.days.indexOf(dow) >= 0 && local.hour >= x.hour && log[k] !== local.date) out.push(k);
    });
    // รายงานประจำเดือน: วันที่ที่ตั้ง (เผื่อ 2 วันถ้าตัวตั้งเวลาพลาด) สรุปเดือนก่อน
    if (r.monthly.on && day >= r.monthly.dom && day <= r.monthly.dom + 2 && local.hour >= r.monthly.hour && log.monthly !== prevMonth(local.date)) out.push('monthly');
    return out;
  }
  /** คำอธิบายสั้น ๆ ของรอบส่ง เช่น "จันทร์–ศุกร์ 17:00 น." */
  function scheduleText(x, kind) {
    var hh = (x.hour < 10 ? '0' : '') + x.hour + ':00 น.';
    if (kind === 'monthly') return 'วันที่ ' + x.dom + ' ของเดือน ' + hh;
    var d = x.days || [];
    var key = d.join(',');
    var txt = key === '0,1,2,3,4,5,6' ? 'ทุกวัน' : key === '1,2,3,4,5' ? 'จันทร์–ศุกร์' : key === '1,2,3,4,5,6' ? 'จันทร์–เสาร์' : d.length ? 'ทุกวัน' + d.map(function (i) { return WEEKDAYS[i]; }).join(' ') : 'ยังไม่ได้เลือกวัน';
    return txt + ' ' + hh;
  }
  function prevMonth(iso) {
    var y = +String(iso).slice(0, 4), m = +String(iso).slice(5, 7) - 1;
    if (m < 1) { m = 12; y--; }
    return y + '-' + (m < 10 ? '0' : '') + m;
  }
  function monthEnd(month) {
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    var d = new Date(Date.UTC(y, m, 0));
    return d.toISOString().slice(0, 10);
  }
  var MSG = function (to, kind, event, pid, m) { var o = { to: to, kind: kind, event: event, projectId: pid || '', subject: m.subject, html: m.html }; if (m.attachments && m.attachments.length) o.attachments = m.attachments; return o; };

  /**
   * อีเมลเตือนงานค้างประจำวัน (ใช้ทั้ง Apps Script และหน้าเว็บ)
   * c = { projects, subs, reqs, meetings, settings, nowIso, today, appUrl }
   */
  function reminderPlan(c) {
    var out = [];
    var settings = c.settings || {};
    var tomorrow = addDaysIso(c.today, 1);
    (c.projects || []).forEach(function (p) {
      if (p.status === 'done' || p.status === 'cancelled') return;
      var subs = (c.subs || []).filter(function (s) { return s.projectId === p.id; });
      var sla = slaSettings(p, settings);
      // เรื่องค้างพิจารณา: เตือนเมื่อครบ warn วัน, late วัน, เลยกำหนดวันแรก และทุก 7 วันหลังจากนั้น
      var byApprover = {};
      subs.forEach(function (s) {
        if (s.status !== 'pending') return;
        var st = subSla(s, p, settings, c.nowIso);
        var age = Math.floor(st.age);
        var due = st.dueAt && st.overdue > 0 && st.overdue <= 1;
        var hit = age === sla.warn || age === sla.late || (age > sla.late && (age - sla.late) % 7 === 0) || due;
        if (!hit) return;
        currentApprovers(s, p).forEach(function (e) { (byApprover[e] = byApprover[e] || []).push(s); });
      });
      Object.keys(byApprover).forEach(function (e) {
        out.push(MSG([e], 'action', 'reminder', p.id, reminderEmail(p, byApprover[e], [], c.appUrl, settings, c.nowIso)));
      });
      // ผู้รับจ้าง: เอกสารที่ต้องส่ง (ก่อนครบกำหนด 7, 3, 1 วัน วันครบกำหนด เลยกำหนดวันแรก และทุก 7 วัน) + เรื่องที่ถูกตีกลับนาน 7 และ 14 วัน
      var due = [];
      (c.reqs || []).filter(function (r) { return r.projectId === p.id; }).forEach(function (r) {
        var st = reqStatus(r, p, subs, c.today);
        if (!st.due || (st.state !== 'none' && st.state !== 'rejected')) return;
        var hit = [7, 3, 1, 0].indexOf(st.leftDays) >= 0 || st.overdueDays === 1 || (st.overdueDays > 1 && st.overdueDays % 7 === 0);
        if (hit) due.push({ req: r, st: st });
      });
      var contractors = members(p).filter(function (m) { return m.role === 'contractor' && levelOf(m) !== 'none'; }).map(function (m) { return m.email; });
      var fixBy = {};
      subs.forEach(function (s) {
        if (s.status !== 'rejected' || !s.closedAt) return;
        var d = daysBetween(String(s.closedAt).slice(0, 10), c.today);
        if (d === 7 || d === 14) (fixBy[norm(s.submittedBy)] = fixBy[norm(s.submittedBy)] || []).push(s);
      });
      if (due.length && contractors.length) {
        var fixAll = contractors.reduce(function (a, e) { return a.concat(fixBy[e] || []); }, []);
        contractors.forEach(function (e) { delete fixBy[e]; });
        out.push(MSG(contractors, 'action', 'reminder', p.id, reminderEmail(p, [], due, c.appUrl, settings, c.nowIso, fixAll)));
      }
      Object.keys(fixBy).forEach(function (e) {
        out.push(MSG([e], 'action', 'reminder', p.id, reminderEmail(p, [], [], c.appUrl, settings, c.nowIso, fixBy[e])));
      });
    });
    // ประชุมพรุ่งนี้ และงานที่มอบหมายจากการประชุมที่เลยกำหนด
    var byOwner = {};
    (c.meetings || []).forEach(function (m) {
      var p = m.projectId ? (c.projects || []).filter(function (x) { return x.id === m.projectId; })[0] : null;
      if (m.projectId && !p) return;
      if (m.status === 'scheduled' && String(m.startAt).slice(0, 10) === tomorrow && (m.attendees || []).length) {
        out.push(MSG(m.attendees, 'action', 'meeting-remind', m.projectId, meetingEmail('remind', m, p, { name: '', email: '' }, c.appUrl)));
      }
      (m.actions || []).forEach(function (a) {
        if (a.done || !a.due || !a.owner || m.status === 'cancelled') return;
        var late = daysBetween(a.due, c.today);
        if (late === 1 || (late > 1 && late % 7 === 0)) (byOwner[a.owner] = byOwner[a.owner] || []).push({ m: m, a: a, p: p, late: late });
      });
    });
    // 1.0.44 นัดตรวจงานพรุ่งนี้ (คำขอที่ยังรอผู้ตรวจรับ) → ผู้ตรวจที่ได้รับคำขอ + ผู้ขอ — สรุปรวมฉบับเดียวต่อคน
    var qcBy = {};
    (c.inspections || []).forEach(function (r) {
      if (r.status !== 'request' || r.date !== tomorrow) return;
      var p = (c.projects || []).filter(function (x) { return x.id === r.projectId; })[0];
      if (!p || p.status === 'done' || p.status === 'cancelled') return;
      var to = qcRequestTo(p).concat([norm(r.requestedBy && r.requestedBy.byEmail)]);
      uniq(to).forEach(function (e) { if (validEmail(e)) (qcBy[e] = qcBy[e] || []).push({ r: r, p: p }); });
    });
    Object.keys(qcBy).forEach(function (e) {
      var items = qcBy[e].sort(function (a, b) { return String(a.r.time || '99').localeCompare(String(b.r.time || '99')); });
      out.push(MSG([e], 'action', 'qc-remind', items[0].p.id, {
        subject: 'พรุ่งนี้มีนัดตรวจงาน ' + items.length + ' รายการ — ' + thaiDateTime(tomorrow, false),
        html: layout('นัดตรวจงานพรุ่งนี้', 'คำขอตรวจงานต่อไปนี้นัดไว้วันที่ ' + esc(thaiDateTime(tomorrow, false)) + ' และยังรอผู้ตรวจรับคำขอ', [], ul(items.map(function (x) {
          return '<b>' + esc(x.r.time || 'ไม่ระบุเวลา') + '</b> QC-' + String(x.r.no).padStart(3, '0') + ' ' + esc(x.r.title) + ' <span style="color:#737D90">— ' + esc((x.p.code || x.p.name) + (x.r.location ? ' · ' + x.r.location : '') + (x.r.requestedBy && x.r.requestedBy.by ? ' · ขอโดย ' + x.r.requestedBy.by : '')) + '</span>';
        })), items.some(function (x) { return x.p.id !== items[0].p.id; }) ? pageLink(c.appUrl, '/calendar') : pageLink(c.appUrl, '/p/' + encodeURIComponent(items[0].p.id) + '/qc'), items.some(function (x) { return x.p.id !== items[0].p.id; }) ? 'เปิดปฏิทินงาน' : 'เปิดแท็บตรวจงาน'),
      }));
    });
    // 1.0.46 ผู้รับจ้างยังไม่ส่ง Daily Report ของเมื่อวาน — เฉพาะโครงการที่ส่งเป็นประจำ (≥ 3 วันใน 7 วันก่อนหน้า)
    // และวันเดียวกันของสัปดาห์ก่อนมีรายงาน (ไม่เตือนวันหยุดประจำของไซต์)
    if (c.daily && c.today) {
      var yday = addDaysIso(c.today, -1);
      var cBy = {};
      (c.projects || []).forEach(function (p) {
        if (p.status === 'done' || p.status === 'cancelled' || !projectActive(p, yday)) return;
        var mine = c.daily.filter(function (d) { return d.projectId === p.id && dailyKind(d) === 'contractor'; });
        if (!mine.length || mine.some(function (d) { return d.date === yday; })) return;
        var has = {}; mine.forEach(function (d) { has[d.date] = 1; });
        var recent = 0; for (var k = 2; k <= 8; k++) if (has[addDaysIso(c.today, -k)]) recent++;
        if (recent < 3 || !has[addDaysIso(yday, -7)]) return;
        members(p).filter(function (m) { return m.role === 'contractor'; }).forEach(function (m) { var e = norm(m.email); if (validEmail(e)) (cBy[e] = cBy[e] || []).push(p); });
      });
      Object.keys(cBy).forEach(function (e) {
        var ps = cBy[e];
        out.push(MSG([e], 'action', 'cdaily-missing', ps[0].id, {
          subject: 'ยังไม่ได้ส่ง Daily Report วันที่ ' + thaiDateTime(yday, false) + (ps.length > 1 ? ' (' + ps.length + ' โครงการ)' : ' — ' + (ps[0].code || ps[0].name)),
          html: layout('ยังไม่ได้ส่ง Daily Report เมื่อวาน', 'ระบบยังไม่พบ Daily Report ของผู้รับจ้างวันที่ ' + esc(thaiDateTime(yday, false)) + ' ในโครงการต่อไปนี้ (ถ้าวันนั้นหยุดงาน ไม่ต้องทำอะไร)', [], ul(ps.map(function (p) {
            return '<a href="' + esc(pageLink(c.appUrl, '/p/' + encodeURIComponent(p.id) + '/daily/c/' + yday + '/edit')) + '">' + esc((p.code ? p.code + ' ' : '') + p.name) + '</a>';
          })), pageLink(c.appUrl, '/p/' + encodeURIComponent(ps[0].id) + '/daily/c/' + yday + '/edit'), 'ส่ง Daily Report'),
        }));
      });
    }
    Object.keys(byOwner).forEach(function (e) {
      var items = byOwner[e];
      var link = pageLink(c.appUrl, '/inbox');
      out.push(MSG([e], 'action', 'action-overdue', items[0].m.projectId, {
        subject: 'เตือน: งานจากการประชุมเลยกำหนด ' + items.length + ' รายการ',
        html: layout('งานจากการประชุมที่เลยกำหนด', 'งานที่ได้รับมอบหมายต่อไปนี้ยังไม่ได้ทำเครื่องหมายว่าเสร็จ', [], ul(items.map(function (x) {
          return esc(x.a.text) + ' <span style="color:#737D90">— ' + esc((x.p ? (x.p.code || x.p.name) + ' · ' : '') + x.m.title) + '</span> <b style="color:#C23B2E">เลยกำหนด ' + x.late + ' วัน</b>';
        })), link, 'เปิดงานของฉัน'),
      }));
    });
    return out;
  }

  /** รายงานประจำวัน — c = { projects, daily, subs, reqs, settings, nowIso, today, appUrl } */
  /** 1.0.27 c.ids = เฉพาะโครงการเหล่านี้ (ถึงเวลาตามค่าตั้งของโครงการ) · c.testTo = ส่งทดสอบถึงอีเมลนี้คนเดียว (ไม่ตรวจผู้รับ/สถานะโครงการ) */
  function planProjects(c) { return (c.projects || []).filter(function (p) { return !c.ids || c.ids.indexOf(p.id) >= 0; }); }
  function testMsg(msg, c) {
    if (!c.testTo) return msg;
    msg.to = [norm(c.testTo)];
    msg.subject = '[ทดสอบ] ' + msg.subject;
    msg.test = true;
    msg.html = '<p style="margin:0 0 10px;padding:8px 12px;background:#FFF6D6;border:1px solid #F0D58C;border-radius:6px;font-size:13px;color:#7A5A00">อีเมลทดสอบรูปแบบ — ส่งถึงผู้ดูแลระบบเท่านั้น ผู้รับจริงตามการตั้งค่า: ' + esc((c.realTo && c.realTo[msg.projectId] || []).length) + ' คน</p>' + msg.html;
    return msg;
  }
  function dailyPlan(c) {
    var out = [];
    var sunday = dowOf(c.today) === 0;
    c.realTo = {};
    planProjects(c).forEach(function (p) {
      if (!c.testTo && !projectActive(p, c.today)) return;
      var rule = mailRules(c.settings, p).daily;
      var by = function (t) { return (c[t] || []).filter(function (x) { return x.projectId === p.id; }); };
      var d = supDaily(by('daily')).filter(function (x) { return x.date === c.today; })[0] || null;
      if (!c.testTo && !d && (sunday || !rule.missing)) return;
      var to = reportRecipients(p, 'daily', !!d, c.settings).filter(function (e) { return !d || e !== norm(d.createdByEmail); });
      c.realTo[p.id] = to;
      if (c.testTo) to = [norm(c.testTo)];
      if (!to.length) return;
      // 1.0.26 รูปถ่ายของวันนี้ (แนบแบบ inline) ตามจำนวนที่ตั้ง
      var ph = d && c.files && rule.photos > 0 && rule.parts.indexOf('photos') >= 0 ? weeklyPhotos(by('daily'), [], by('files'), c.today, c.today, rule.photos) : { list: [], more: 0 };
      var photos = ph.list.map(function (x, i) { return { cid: 'ph' + (i + 1), date: x.date, caption: x.caption, src: x.src, file: photoRef(x.f) }; });
      var m = dailyReportEmail({ p: p, daily: d, subs: by('subs'), reqs: by('reqs'), settings: c.settings, today: c.today, nowIso: c.nowIso, appUrl: c.appUrl, progress: (c.progress || {})[p.id], photos: photos, photoMore: ph.more, parts: rule.parts });
      var msg = testMsg(MSG(to, d ? 'report' : 'action', d ? 'report-daily' : 'daily-missing', p.id, m), c);
      if (photos.length) msg.inline = photos.map(function (x) { return { cid: x.cid, file: x.file }; });
      out.push(msg);
    });
    return out;
  }

  /** รายงานประจำสัปดาห์ — c เพิ่ม progress: { pid: { actual, plan, prevActual } }, updates, meetings */
  function weeklyPlan(c) {
    var out = [];
    var from = addDaysIso(c.today, -6);
    c.realTo = {};
    planProjects(c).forEach(function (p) {
      // c.force = ฉบับพิมพ์/ดูในระบบ (ไม่ตรวจผู้รับและสถานะโครงการ)
      if (!c.force && !c.testTo && !projectActive(p, c.today)) return;
      var to = reportRecipients(p, 'weekly', true, c.settings);
      c.realTo[p.id] = to;
      if (c.testTo) to = [norm(c.testTo)];
      if (!to.length && !c.force) return;
      var by = function (t) { return (c[t] || []).filter(function (x) { return x.projectId === p.id; }); };
      // 1.0.25 S-Curve ณ วันที่ส่ง + รูปถ่ายของสัปดาห์ (รูปแนบในอีเมลแบบ inline) · 1.0.26 จำนวนรูปตามที่ตั้ง
      var curve = c.curves && c.curves[p.id] ? c.curves[p.id] : null;
      var nPh = mailRules(c.settings, p).weekly.photos;
      var ph = c.files && nPh > 0 ? weeklyPhotos(by('daily'), by('updates'), by('files'), from, c.today, nPh) : { list: [], more: 0 };
      var photos = ph.list.map(function (x, i) { return { cid: 'ph' + (i + 1), date: x.date, caption: x.caption, src: x.src, file: photoRef(x.f) }; });
      var m = weeklyReportEmail({ p: p, punch: by('punch'), qc: by('qc'), chg: by('chg'), progress: (c.progress || {})[p.id], daily: supDaily(by('daily')), dailyAll: by('daily'), subs: by('subs'), reqs: by('reqs'), meetings: by('meetings'), updates: by('updates'), settings: c.settings, from: from, to: c.today, nowIso: c.nowIso, appUrl: c.appUrl, curve: curve, photos: photos, photoMore: ph.more, print: !!c.force, ahead: c.ahead && c.ahead[p.id] ? c.ahead[p.id] : null });
      var msg = testMsg(MSG(to, 'report', 'report-weekly', p.id, m), c);
      var inline = [];
      if (curve && curve.sheet) inline.push({ cid: 'scurve', sheet: curve.sheet, geom: sheetGeom(curve.sheet), title: (p.code ? p.code + ' ' : '') + p.name });
      else if (curve) inline.push({ cid: 'scurve', chart: curve, title: (p.code ? p.code + ' ' : '') + p.name });
      photos.forEach(function (x) { inline.push({ cid: x.cid, file: x.file }); });
      if (inline.length) msg.inline = inline;
      out.push(msg);
    });
    return out;
  }

  /** แถวสรุปของโครงการในรายงานประจำเดือน */
  function monthRow(p, progress, subs, reqs, settings, month, nowIso, daily) {
    var end = monthEnd(month);
    // 1.0.46 เหตุด้านความปลอดภัยของเดือน (เมื่อส่งรายงานประจำวันมาด้วย)
    var inc = null;
    if (Array.isArray(daily)) {
      var dP = daily.filter(function (d) { return d && d.projectId === p.id; });
      inc = dP.length ? incidentLog(dP, month + '-01', end).counts : null;
    }
    var mine = subs.filter(function (s) { return s.projectId === p.id; });
    var pending = mine.filter(function (s) { return s.status === 'pending'; });
    var closed = mine.filter(function (s) { return (s.status === 'approved' || s.status === 'rejected') && String(s.closedAt).slice(0, 7) === month; });
    var avg = closed.length ? closed.reduce(function (a, s) { return a + Math.max(0, (new Date(s.closedAt) - new Date(s.submittedAt)) / DAY); }, 0) / closed.length : null;
    return {
      p: p, progress: progress || null, pending: pending.length,
      late: pending.filter(function (s) { return subSla(s, p, settings, nowIso).tone === 'late'; }).length,
      overdueReqs: reqs.filter(function (r) { return r.projectId === p.id && reqStatus(r, p, mine, end).overdueDays > 0; }).length,
      closed: closed.length, avgDays: avg, daysLeft: p.endDate ? daysBetween(end, p.endDate) : null, inc: inc,
    };
  }
  /** 1.0.46 ข้อความความปลอดภัยของเดือน (ตารางรายงานประจำเดือน) */
  function incCountsHtml(c) {
    if (!c) return '<span style="color:#737D90">–</span>';
    var parts = [];
    if (c.lti) parts.push('<b style="color:#C23B2E">LTI ' + c.lti + '</b>');
    if (c.first) parts.push('<span style="color:#C23B2E">บาดเจ็บ ' + c.first + '</span>');
    if (c.prop) parts.push('<span style="color:#9A5B00">เสียหาย ' + c.prop + '</span>');
    if (c.near) parts.push('เกือบเกิด ' + c.near);
    return parts.length ? parts.join('<br>') : '<span style="color:#1F7A4D">ไม่มีเหตุ</span>';
  }
  /** รายงานประจำเดือน — c = { projects, subs, reqs, progress (ณ สิ้นเดือน), settings, month, nowIso, appUrl } */
  function monthlyPlan(c) {
    var s = c.settings || {};
    var end = monthEnd(c.month);
    var start = c.month + '-01';
    var projects = (c.projects || []).filter(function (p) {
      if (p.status === 'cancelled' || p.status === 'planning') return false;
      if (p.startDate && p.startDate > end) return false;
      return p.status !== 'done' || String(p.updatedAt || '').slice(0, 10) >= start;
    });
    if (!projects.length) return [];
    var rows = projects.map(function (p) { return monthRow(p, (c.progress || {})[p.id], c.subs || [], c.reqs || [], s, c.month, c.nowIso, c.daily); })
      .sort(function (a, b) { return String(a.p.code || a.p.name).localeCompare(String(b.p.code || b.p.name)); });
    var emails = function (v) { return parseList(v).filter(function (x) { return x.charAt(0) !== '@' && validEmail(x); }); };
    // 1.0.26 ผู้รับตามที่ตั้ง: ผู้ดูแลระบบ/ผู้บริหาร/คนในแผนก/อีเมลเพิ่มเติม = ทุกโครงการ · เจ้าของโครงการ = เฉพาะโครงการของตน
    var mr = mailRules(s).monthly;
    var dept = [];
    if (mr.to.indexOf('admins') >= 0) dept = dept.concat(emails(s.admins));
    if (mr.to.indexOf('exec') >= 0) dept = dept.concat(emails(s.executives));
    if (mr.to.indexOf('dept') >= 0) dept = dept.concat(emails(s.deptMembers));
    dept = uniq(dept.concat(mr.extra).map(norm));
    var out = [];
    if (dept.length) out.push(MSG(dept, 'report', 'report-monthly', '', monthlyReportEmail({ rows: rows, month: c.month, settings: s, appUrl: c.appUrl })));
    var byOwner = {};
    if (mr.to.indexOf('owner') >= 0) rows.forEach(function (r) {
      var o = norm(r.p.ownerEmail);
      if (!o || dept.indexOf(o) >= 0) return;
      (byOwner[o] = byOwner[o] || []).push(r);
    });
    Object.keys(byOwner).forEach(function (o) {
      out.push(MSG([o], 'report', 'report-monthly', byOwner[o].length === 1 ? byOwner[o][0].p.id : '', monthlyReportEmail({ rows: byOwner[o], month: c.month, settings: s, appUrl: c.appUrl, title: 'รายงานความคืบหน้าประจำเดือน (โครงการของคุณ)' })));
    });
    return out;
  }

  // =================================================================
  // 1.0.18 ค่า K — เงินชดเชยค่างานก่อสร้างตามสัญญาแบบปรับราคาได้ (ESCALATION FACTOR)
  // หลักเกณฑ์ (มติ ครม. 22 ส.ค. 2532 และที่แก้ไขเพิ่มเติม):
  //  · P = Po × K — ใช้ดัชนีราคาของกระทรวงพาณิชย์ (สำนักงานนโยบายและยุทธศาสตร์การค้า) ปีฐาน 2530
  //  · t = เดือนที่ส่งงานแต่ละงวด · o = เดือนที่เปิดซองประกวดราคา
  //  · ทศนิยม 3 ตำแหน่งทุกขั้นตอนโดยไม่ปัดเศษ — หารดัชนีให้เสร็จก่อนแล้วจึงคูณสัมประสิทธิ์
  //  · ปรับเฉพาะส่วนที่เปลี่ยนแปลงเกิน 4% (K > 1.040 จ่ายเพิ่ม · K < 0.960 เรียกคืน) · แยกตามประเภทงาน ทีละงวด
  //  · ส่งงานล่าช้าเพราะผู้รับจ้าง: ใช้ K ของเดือนที่ครบกำหนดตามสัญญาหรือเดือนที่ส่งงานจริง แล้วแต่ค่าใดน้อยกว่า
  //  · ผู้รับจ้างต้องยื่นขอภายใน 90 วันนับถัดจากวันส่งมอบงานงวดสุดท้าย
  // มาตรการชั่วคราว (มติ ครม. 19 พ.ค. 2569 · สำนักงบประมาณ ด่วนที่สุด ที่ นร 0719.1/ว 190 ลว. 28 พ.ค. 2569 · ว 233 ลว. 20 ส.ค. 2569):
  //  · งวดงานที่ส่งมอบ 28 ก.พ. – 30 ก.ย. 2569 หักในอัตรา ±2% แทน ±4%
  //  · สัญญาที่ลงนาม 28 ก.พ. – 30 ก.ย. 2569 ใช้ดัชนีเดือนที่หัวหน้าหน่วยงานของรัฐเห็นชอบราคากลาง แทนเดือนเปิดซอง
  //  · ยื่นขอรับความช่วยเหลือตาม ว 190 ภายใน 29 ธ.ค. 2569 (90 วันนับถัดจาก 30 ก.ย. 2569) — ไม่ได้ขยายกำหนด 90 วันตามสัญญา
  // มีหนังสือสั่งการฉบับใหม่: เพิ่มรายการใน K_MEASURES / K_BASE_RULES แล้วรัน node tools/sync-rules.mjs
  // =================================================================
  var K_INDEX = {
    I: 'ดัชนีราคาผู้บริโภคทั่วไป', C: 'ดัชนีราคาซีเมนต์', M: 'ดัชนีราคาวัสดุก่อสร้าง (ไม่รวมเหล็กและซีเมนต์)', S: 'ดัชนีราคาเหล็ก',
    G: 'ดัชนีราคาเหล็กแผ่นเรียบที่ผลิตในประเทศ', A: 'ดัชนีราคาแอสฟัลท์', E: 'ดัชนีราคาเครื่องจักรกลและบริภัณฑ์', F: 'ดัชนีราคาน้ำมันดีเซลหมุนเร็ว',
    AC: 'ดัชนีราคาท่อซีเมนต์ใยหิน', PVC: 'ดัชนีราคาท่อ PVC', GIP: 'ดัชนีราคาท่อเหล็กอาบสังกะสี', PE: 'ดัชนีราคาท่อ HDPE', W: 'ดัชนีราคาสายไฟฟ้า',
  };
  var K_KEYS = ['I', 'C', 'M', 'S', 'G', 'A', 'E', 'F', 'AC', 'PVC', 'GIP', 'PE', 'W'];
  var K_CATS = { 1: 'หมวดที่ 1 งานอาคาร', 2: 'หมวดที่ 2 งานดิน', 3: 'หมวดที่ 3 งานทาง', 4: 'หมวดที่ 4 งานชลประทาน', 5: 'หมวดที่ 5 งานระบบสาธารณูปโภค' };
  var K_ORG = { egat: 'ใช้เฉพาะงานของ กฟผ.', pea: 'ใช้เฉพาะงานของ กฟภ.' };
  // [เลขสูตร, ประเภทงาน, ค่าคงที่ ×1000, สัมประสิทธิ์ของดัชนี ×1000, หมายเหตุ, หน่วยงานที่ใช้]
  var K_FORMULA_DEFS = [
    ['1', 'งานอาคาร', 250, 'I150 C100 M400 S100', 'ตัวอาคาร รวมงานระบบในอาคาร (ไฟฟ้า ประปา สุขาภิบาล ปรับอากาศ) ตามที่สัญญากำหนด'],
    ['2.1', 'งานดิน', 300, 'I100 E400 F200', 'งานขุด ถม บดอัด ลูกรัง รองพื้นทาง (SUBBASE) วัสดุคัดเลือก พื้นทาง (UNTREATED BASE) ไหล่ทาง'],
    ['2.2', 'งานหินเรียง', 400, 'I200 M200 F200', ''],
    ['2.3', 'งานเจาะระเบิดหิน', 450, 'I150 M100 E200 F100', 'ไม่รวมงานอุโมงค์'],
    ['3.1', 'งานผิวทาง PRIME COAT, TACK COAT, SEAL COAT', 300, 'A400 E200 F100', ''],
    ['3.2', 'งานผิวทาง SURFACE TREATMENT, SLURRY SEAL', 300, 'M100 A300 E200 F100', ''],
    ['3.3', 'งานผิวทาง ASPHALTIC CONCRETE, PENETRATION MACADAM', 300, 'M100 A400 E100 F100', ''],
    ['3.4', 'งานผิวถนนคอนกรีตเสริมเหล็ก', 300, 'I100 C350 M100 S150', ''],
    ['3.5', 'งานท่อระบายน้ำคอนกรีตเสริมเหล็กและงานบ่อพัก', 350, 'I200 C150 M150 S150', ''],
    ['3.6', 'งานโครงสร้างคอนกรีตเสริมเหล็กและงานเขื่อนกันตลิ่ง', 300, 'I100 C150 M200 S250', 'สะพาน ท่อเหลี่ยม (BOX CULVERT) หอถังสูง ท่าเทียบเรือ เขื่อนกันตลิ่ง'],
    ['3.7', 'งานโครงสร้างเหล็ก', 250, 'I100 C50 M200 S400', 'สะพานลอยคนเดินข้าม โครงป้ายสัญญาณ เสาเหล็ก — ไม่รวมเสาโครงเหล็กสายส่งของ กฟผ.'],
    ['4.1', 'งานอาคารชลประทานไม่รวมบานเหล็ก', 400, 'I200 C100 M100 S200', ''],
    ['4.2', 'งานอาคารชลประทานรวมบานเหล็ก', 350, 'I200 C100 M100 S250', ''],
    ['4.3', 'งานบานระบาย TRASHRACK และ STEEL LINER', 350, 'I200 G450', ''],
    ['4.4', 'งานเหล็กเสริมคอนกรีตและ ANCHOR BAR', 250, 'I150 S600', 'เฉพาะงานที่แยกสัญญาจ้าง'],
    ['4.5', 'งานคอนกรีตไม่รวมเหล็กและคอนกรีตดาดคลอง', 400, 'I150 C250 M200', 'เฉพาะงานที่แยกสัญญาจ้าง'],
    ['4.6', 'งานเจาะ', 400, 'I200 M100 E200 F100', ''],
    ['4.7', 'งานอัดฉีดน้ำปูน', 0, 'C1000', 'ไม่มีสูตร — ปรับเฉพาะค่าซีเมนต์ตามดัชนีราคาซีเมนต์ (ค่างานที่ใส่ = ค่าซีเมนต์ที่ใช้ในงวด)'],
    ['5.1.1', 'งานวางท่อ AC และ PVC — ผู้ว่าจ้างจัดหาท่อ/อุปกรณ์ให้', 500, 'I250 M250', ''],
    ['5.1.2', 'งานวางท่อ AC — ผู้รับจ้างจัดหาท่อ AC/อุปกรณ์', 400, 'I100 M100 AC400', ''],
    ['5.1.3', 'งานวางท่อ PVC — ผู้รับจ้างจัดหาท่อ PVC/อุปกรณ์', 400, 'I100 M100 PVC400', ''],
    ['5.2.1', 'งานวางท่อเหล็กเหนียวและท่อ HDPE — ผู้ว่าจ้างจัดหาท่อ/อุปกรณ์ให้', 400, 'I100 M150 E200 F150', ''],
    ['5.2.2', 'งานวางท่อเหล็กเหนียว — ผู้รับจ้างจัดหาท่อ/อุปกรณ์ (รวม TRANSMISSION CONDUIT)', 400, 'I100 M100 E100 GIP300', ''],
    ['5.2.3', 'งานวางท่อ HDPE — ผู้รับจ้างจัดหาท่อ/อุปกรณ์', 500, 'I100 M100 PE300', ''],
    ['5.3', 'งานปรับปรุงระบบอุโมงค์ส่งน้ำและงาน SECONDARY LINING', 400, 'I100 E150 GIP350', ''],
    ['5.4', 'งานวางท่อ PVC หุ้มด้วยคอนกรีต', 300, 'I100 C200 M50 S50 PVC300', ''],
    ['5.5', 'งานวางท่อ PVC กลบทราย', 250, 'I50 M50 PVC650', ''],
    ['5.6', 'งานวางท่อเหล็กอาบสังกะสี', 250, 'I250 GIP500', ''],
    ['5.7.1', 'สายส่งแรงสูงและสถานีไฟฟ้าย่อย: ติดตั้งเสาโครงเหล็กสายส่งและอุปกรณ์ รวมทั้งอุปกรณ์ไฟฟ้าสถานีไฟฟ้าย่อย', 600, 'I250 F150', '', 'egat'],
    ['5.7.2', 'สายส่งแรงสูงและสถานีไฟฟ้าย่อย: ฐานรากเสาไฟฟ้า (TOWER FOUNDATION) และ BOUNDARY POST', 350, 'I200 C200 S100 F150', '', 'egat'],
    ['5.7.3', 'สายส่งแรงสูงและสถานีไฟฟ้าย่อย: ฐานรากอุปกรณ์ไฟฟ้าสถานีไฟฟ้าย่อย', 500, 'I200 C150 S150', '', 'egat'],
    ['5.8.1', 'งานเสาเข็มคอนกรีตอัดแรง (หล่อและตอก)', 350, 'I150 C200 S300', '', 'egat'],
    ['5.8.2', 'งานเสาเข็มแบบ CAST IN PLACE', 300, 'I100 C250 S350', '', 'egat'],
    ['5.9.1', 'สายส่งแรงสูง 69–115 kV — ผู้ว่าจ้างจัดหาวัสดุ/อุปกรณ์ให้', 800, 'I50 M100 F50', '', 'pea'],
    ['5.9.2', 'สายส่งแรงสูง 69–115 kV — ผู้รับจ้างจัดหาวัสดุ/อุปกรณ์', 450, 'I50 M200 F50 W250', '', 'pea'],
  ];
  var K_FORMULAS = [];
  var K_BY_ID = Object.create(null);
  K_FORMULA_DEFS.forEach(function (x) {
    var t = String(x[3]).split(' ').map(function (s) { var m = /^([A-Z]+)(\d+)$/.exec(s); return [m[1], +m[2]]; });
    var f = { id: x[0], cat: +x[0].charAt(0), name: x[1], c: x[2], t: t, note: x[4] || '', org: x[5] || '' };
    K_FORMULAS.push(f);
    K_BY_ID[f.id] = f;
  });
  var K_NONE = 'none';
  /** เกณฑ์หักตามช่วงวันที่ส่งมอบงวดงาน (เรียงจากฉบับใหม่ไปเก่า) */
  var K_MEASURES = [
    { id: 'w190', pct: 2, from: '2026-02-28', to: '2026-09-30', claimBy: '2026-12-29',
      label: 'ว 190 หัก ±2% (งวดที่ส่งมอบ 28 ก.พ. – 30 ก.ย. 2569)',
      ref: 'มติ ครม. 19 พ.ค. 2569 · สำนักงบประมาณ ด่วนที่สุด ที่ นร 0719.1/ว 190 ลงวันที่ 28 พ.ค. 2569',
      claimRef: 'สำนักงบประมาณ ด่วนที่สุด ที่ นร 0719.1/ว 233 ลงวันที่ 20 ส.ค. 2569 (90 วันนับถัดจาก 30 ก.ย. 2569) — ถ้ายื่นตามเกณฑ์ ±4% ไปแล้ว ขอเฉพาะส่วนต่าง' },
  ];
  /** เดือนฐานของดัชนี (o) ตามช่วงวันที่ลงนามสัญญา */
  var K_BASE_RULES = [
    { id: 'w190', from: '2026-02-28', to: '2026-09-30',
      label: 'ว 190 ใช้ดัชนีเดือนที่หัวหน้าหน่วยงานของรัฐเห็นชอบราคากลาง (สัญญาลงนาม 28 ก.พ. – 30 ก.ย. 2569)',
      ref: 'มติ ครม. 19 พ.ค. 2569 · สำนักงบประมาณ ด่วนที่สุด ที่ นร 0719.1/ว 190 ลงวันที่ 28 พ.ค. 2569' },
  ];
  var K_BASIS = 'มติ ครม. 22 ส.ค. 2532 (หนังสือสำนักงบประมาณ ที่ นร 0203/ว 109 ลว. 24 ส.ค. 2532) และที่แก้ไขเพิ่มเติม';
  var K_CLAIM_DAYS = 90;
  var K_INST_MAX = 60;
  var K_MONTH_RE = /^(19[89]\d|2[01]\d\d)-(0[1-9]|1[0-2])$/;

  /** 0.250 → "0.25" (สัมประสิทธิ์ในสูตรทางการเป็นทศนิยม 2 ตำแหน่ง) */
  function kCoefText(m) { return (m / 1000).toFixed(2); }
  /** ค่า ×1000 → ทศนิยม 3 ตำแหน่ง "1.045" */
  function k3(m) { return m == null || !isFinite(m) ? '' : (m < 0 ? '-' : '') + (Math.floor(Math.abs(m) / 1000)) + '.' + ('00' + (Math.abs(m) % 1000)).slice(-3); }
  function kFormulaText(f) {
    if (typeof f === 'string') f = K_BY_ID[f];
    if (!f) return '';
    var terms = f.t.map(function (x) { return (x[1] === 1000 ? '' : kCoefText(x[1]) + ' ') + x[0] + 't/' + x[0] + 'o'; });
    return 'K = ' + (f.c ? kCoefText(f.c) + ' + ' : '') + terms.join(' + ');
  }
  /** ดัชนีเป็นจำนวนเต็ม (×10,000) เพื่อหารแบบไม่มีความคลาดเคลื่อนของทศนิยม */
  function kInt(v) { var n = typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/[,\s]/g, '')); return isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 10000) : 0; }
  /** Xt/Xo ทศนิยม 3 ตำแหน่ง ไม่ปัดเศษ (คืนค่า ×1000) */
  function kRatio(xt, xo) {
    var a = kInt(xt), b = kInt(xo);
    if (!a || !b) return null;
    return Math.floor(a * 1000 / b);
  }
  /** คำนวณ K ของสูตร f จากดัชนีเดือน t และเดือนฐาน o → { k (×1000 หรือ null), terms, missing } */
  function kCalc(f, t, o) {
    if (typeof f === 'string') f = K_BY_ID[f];
    if (!f) return { k: null, terms: [], missing: [] };
    var sum = f.c, terms = [], miss = [];
    for (var i = 0; i < f.t.length; i++) {
      var key = f.t[i][0], coef = f.t[i][1];
      var xt = t && t[key], xo = o && o[key];
      var r = kRatio(xt, xo);
      if (r == null) { miss.push(key); terms.push({ key: key, coef: coef, xt: xt == null ? '' : xt, xo: xo == null ? '' : xo, r: null, v: null }); continue; }
      var v = Math.floor(coef * r / 1000);
      sum += v;
      terms.push({ key: key, coef: coef, xt: +xt, xo: +xo, r: r, v: v });
    }
    return { k: miss.length ? null : sum, terms: terms, missing: miss };
  }
  /** เงินบาท × ค่า ×1000 → บาท ปัด 2 ตำแหน่ง */
  function kMoney(amount, milli) {
    var satang = Math.round((Number(amount) || 0) * 100);
    return Math.round(satang * milli / 1000) / 100;
  }
  /** เงินเพิ่ม/เรียกคืน: k = ค่า K ×1000 · pct = เกณฑ์หัก (4 หรือ 2) */
  function kComp(k, pct, amount) {
    if (k == null) return { dir: '', diff: 0, value: 0 };
    var hi = 1000 + pct * 10, lo = 1000 - pct * 10;
    if (k > hi) return { dir: 'pay', diff: k - hi, value: kMoney(amount, k - hi) };
    if (k < lo) return { dir: 'back', diff: lo - k, value: kMoney(amount, lo - k) };
    return { dir: 'none', diff: 0, value: 0 };
  }
  /** เกณฑ์หักของงวดที่ส่งมอบวันที่ date — mode: '' อัตโนมัติ | '4' | '2' (กำหนดเอง) */
  function kThreshold(date, mode) {
    if (mode === '4' || mode === '2') return { pct: +mode, id: 'manual', label: 'กำหนดเอง ±' + mode + '%', ref: '' };
    for (var i = 0; i < K_MEASURES.length; i++) {
      var m = K_MEASURES[i];
      if (date && date >= m.from && date <= m.to) return { pct: m.pct, id: m.id, label: m.label, ref: m.ref, claimBy: m.claimBy, claimRef: m.claimRef };
    }
    return { pct: 4, id: 'base', label: 'หัก ±4%', ref: K_BASIS };
  }
  /** เดือนฐานของดัชนี (o) — d = ข้อมูลค่า K ของโครงการ (ผ่าน cleanK แล้ว) */
  function kBase(d) {
    d = d || {};
    var mode = d.baseMode || 'auto';
    var rule = null;
    for (var i = 0; i < K_BASE_RULES.length; i++) {
      var r = K_BASE_RULES[i];
      if (d.signDate && d.signDate >= r.from && d.signDate <= r.to) { rule = r; break; }
    }
    var usePrice = mode === 'price' || (mode === 'auto' && !!rule && !!d.priceDate);
    var date = usePrice ? d.priceDate : d.bidDate;
    var warn = '';
    if (mode === 'auto' && rule && !d.priceDate) warn = 'สัญญาลงนามในช่วงมาตรการ ว 190 — ใส่ "วันที่เห็นชอบราคากลาง" เพื่อใช้ดัชนีเดือนนั้นเป็นฐาน';
    else if (!date) warn = usePrice ? 'ยังไม่ได้ใส่วันที่เห็นชอบราคากลาง' : 'ยังไม่ได้ใส่วันเปิดซองประกวดราคา';
    return { month: date ? String(date).slice(0, 7) : '', date: date || '', by: usePrice ? 'price' : 'bid', rule: rule, label: usePrice ? (rule && mode === 'auto' ? rule.label : 'เดือนที่เห็นชอบราคากลาง (กำหนดเอง)') : 'เดือนที่เปิดซองประกวดราคา', warn: warn };
  }
  /** วันสุดท้ายที่ผู้รับจ้างยื่นขอได้: 90 วันนับถัดจากวันส่งมอบงานงวดสุดท้าย */
  function kClaimBy(lastDelivery) { return validIsoDate(lastDelivery) ? addDaysIso(lastDelivery, K_CLAIM_DAYS) : ''; }
  function kMonthTh(m) { var x = K_MONTH_RE.exec(String(m || '')); return x ? THAI_MONTHS[+x[2] - 1] + ' ' + (+x[1] + 543) : ''; }

  // ---------- 1.0.37 รายการแก้ไขงาน (Punch list แบบ Fieldwire/Procore) ----------
  // ผู้ควบคุมงาน/กรรมการ/เจ้าของโครงการ: เพิ่ม แก้ ตรวจผ่าน เปิดใหม่ ลบ · ผู้รับจ้าง: แจ้งว่าแก้แล้ว (พร้อมรูปหลังแก้) · สมาชิกอื่นดูได้
  var PUNCH_STATUS = { open: 'รอแก้ไข', fixed: 'แก้แล้ว รอตรวจ', closed: 'ตรวจผ่านแล้ว' };
  var PUNCH_PRIORITY = { high: 'เร่งด่วน', normal: 'ปกติ', low: 'ไม่เร่งด่วน' };
  var PUNCH_CATS = ['งานโครงสร้าง', 'งานสถาปัตยกรรม', 'งานระบบไฟฟ้า', 'งานประปา/สุขาภิบาล', 'งานระบบปรับอากาศ', 'งานถนน/ภายนอกอาคาร', 'ความปลอดภัย', 'อื่น ๆ'];
  var PUNCH_FILE_CATEGORY = 'รูปรายการแก้ไขงาน';
  var PUNCH_ACTS = { create: 'เพิ่มรายการ', edit: 'แก้ไขรายการ', fix: 'แจ้งว่าแก้ไขแล้ว', close: 'ตรวจผ่าน/ปิดรายการ', reopen: 'ตรวจไม่ผ่าน — ให้แก้ใหม่', comment: 'ความเห็น' };
  function canPunchInspect(p, user) {
    if (!p || !user || !user.email || closedLocked(p, user)) return false;
    if (isOwner(p, user)) return true;
    var r = roleOf(p, user.email);
    return r === 'supervisor' || r === 'committee';
  }
  function canPunchFix(p, user) {
    if (canPunchInspect(p, user)) return true;
    return !!(p && user && user.email && !closedLocked(p, user) && roleOf(p, user.email) === 'contractor');
  }
  var PUNCH_FILE_RE = /^[\w-]{4,60}$/;
  /** 1.0.39 หมุดบนแบบแปลน: { f: รหัสไฟล์แบบแปลน, x, y } — x/y เป็นสัดส่วน 0–1 ของภาพ (ทศนิยม 4 ตำแหน่ง) */
  var PLAN_FILE_CATEGORY = 'แบบแปลนปักหมุด';
  function cleanPin(v) {
    if (!isPlainObj(v) || typeof v.f !== 'string' || !PUNCH_FILE_RE.test(v.f)) return null;
    var c = function (n) { n = Number(n); return isFinite(n) ? Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000 : NaN; };
    var x = c(v.x), y = c(v.y);
    return isNaN(x) || isNaN(y) ? null : { f: v.f, x: x, y: y };
  }
  /** ตรวจและสร้างรายการใหม่ของรายการแก้ไขงาน — x = { id?, act, title, location, cat, priority, due, assignee, note, photo, fixPhoto, fixNote, msg, updatedAt } */
  function cleanPunch(x, p, me, now, old, all) {
    if (!isPlainObj(x)) throw fail('ข้อมูลรายการแก้ไขงานไม่ถูกต้อง', 'invalid');
    if (!canPunchFix(p, me)) throw fail('คุณไม่มีสิทธิ์ในรายการแก้ไขงานของโครงการนี้', 'forbidden');
    var insp = canPunchInspect(p, me);
    var act = old ? String(x.act || 'edit') : 'create';
    if (!PUNCH_ACTS[act] || (act === 'create') !== !old) throw fail('คำสั่งไม่ถูกต้อง', 'invalid');
    if (act !== 'fix' && act !== 'comment' && !insp) throw fail('เพิ่ม แก้ไข หรือตรวจรายการได้เฉพาะผู้ควบคุมงาน คณะกรรมการตรวจรับ และเจ้าของโครงการ', 'forbidden');
    if (old && x.updatedAt != null && x.updatedAt !== '' && String(x.updatedAt) !== String(old.updatedAt)) throw fail('รายการนี้ถูกแก้ไขจากที่อื่นไปก่อนแล้ว — ปิดหน้าต่างแล้วเปิดใหม่เพื่อดูข้อมูลล่าสุด', 'conflict');
    var who = cut(me.name, 120) || norm(me.email);
    var out;
    if (old) out = JSON.parse(JSON.stringify(old));
    else {
      var no = 0;
      (all || []).forEach(function (r) { if (r && r.projectId === p.id && +r.no > no) no = +r.no; });
      out = { id: String(x.id || ''), projectId: p.id, no: no + 1, status: 'open', photo: '', fixPhoto: '', fixNote: '', history: [], createdBy: who, createdByEmail: norm(me.email), createdAt: now };
    }
    var fid = function (v) { return typeof v === 'string' && PUNCH_FILE_RE.test(v) ? v : ''; };
    if (act === 'create' || act === 'edit') {
      var title = cut(x.title, 200);
      if (!title) throw fail('ใส่สิ่งที่ต้องแก้ไข', 'invalid');
      out.title = title;
      out.location = cut(x.location, 200);
      out.cat = PUNCH_CATS.indexOf(x.cat) >= 0 ? x.cat : 'อื่น ๆ';
      out.priority = PUNCH_PRIORITY[x.priority] ? x.priority : 'normal';
      out.due = x.due && validIsoDate(x.due) ? String(x.due) : '';
      out.assignee = cut(x.assignee, 120);
      out.note = cut(x.note, 2000);
      if (x.photo !== undefined) out.photo = fid(x.photo);
      if (x.pin !== undefined) out.pin = cleanPin(x.pin);
    } else if (act === 'fix') {
      if (out.status !== 'open') throw fail('รายการนี้แจ้งแก้แล้วหรือปิดแล้ว', 'invalid');
      out.fixNote = cut(x.fixNote, 1000);
      if (x.fixPhoto !== undefined) out.fixPhoto = fid(x.fixPhoto);
      if (!out.fixNote && !out.fixPhoto) throw fail('ใส่รายละเอียดการแก้ไขหรือรูปหลังแก้ อย่างน้อย 1 อย่าง', 'invalid');
      out.status = 'fixed';
    } else if (act === 'close') {
      if (out.status === 'closed') throw fail('รายการนี้ปิดแล้ว', 'invalid');
      out.status = 'closed';
    } else if (act === 'comment') {
      // 1.0.38 ความเห็น/สอบถามในรายการ (ทั้งสองฝ่าย) — ไม่เปลี่ยนสถานะ
      if (!cut(x.msg, 500)) throw fail('พิมพ์ความเห็น', 'invalid');
    } else if (act === 'reopen') {
      if (out.status === 'open') throw fail('รายการนี้ยังรอแก้ไขอยู่แล้ว', 'invalid');
      if (!cut(x.msg, 500)) throw fail('ใส่เหตุผลที่ให้แก้ใหม่', 'invalid');
      out.status = 'open';
    }
    var hist = (Array.isArray(out.history) ? out.history : []).filter(isPlainObj).slice(-29);
    hist.push({ at: now, by: who, byEmail: norm(me.email), act: act, note: cut(x.msg, 500) });
    out.history = hist;
    out.updatedAt = now;
    return out;
  }
  /** 1.0.38 อีเมลของรายการแก้ไขงาน: create → ผู้รับจ้าง · fix → ผู้จดรายการ (หรือผู้ควบคุมงาน/เจ้าของ) · reopen → ผู้รับจ้าง */
  function punchMail(act, p, r, actor, appUrl) {
    if (!p || !r || !actor) return [];
    var me = norm(actor.email);
    var ms = members(p);
    var to;
    if (act === 'comment') {
      // ความเห็นจากผู้ตรวจ → ผู้รับจ้าง · จากผู้รับจ้าง → ผู้จดรายการ (หรือผู้ควบคุมงาน/เจ้าของ)
      if (canPunchInspect(p, actor)) act = 'create-c';
      else act = 'fix-c';
    }
    if (act === 'create' || act === 'reopen' || act === 'create-c') to = ms.filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; });
    else if (act === 'fix' || act === 'fix-c') {
      var creator = norm(r.createdByEmail);
      to = creator && canPunchInspect(p, { email: creator }) ? [creator] : ms.filter(function (m) { return m.role === 'owner' || m.role === 'supervisor'; }).map(function (m) { return m.email; });
    } else return [];
    to = to.filter(function (e, i, a) { return e && e !== me && validEmail(e) && a.indexOf(e) === i; });
    if (!to.length) return [];
    var isC = act === 'create-c' || act === 'fix-c';
    var head = isC ? 'ความเห็นใหม่ในรายการแก้ไขงาน' : act === 'create' ? 'รายการแก้ไขงานใหม่' : act === 'fix' ? 'ผู้รับจ้างแจ้งแก้ไขแล้ว — รอตรวจ' : 'ตรวจไม่ผ่าน — ให้แก้ใหม่';
    var who = '<b>' + esc(actor.name || actor.email) + '</b>';
    var lead = isC ? who + ' แสดงความเห็นในรายการนี้' : act === 'create' ? who + ' จดรายการที่ต้องแก้ไข — กรุณาแก้ไขแล้วกด "แจ้งว่าแก้ไขแล้ว" พร้อมรูปหลังแก้ในระบบ'
      : act === 'fix' ? who + ' แจ้งว่าแก้ไขรายการนี้แล้ว — กรุณาตรวจและกด "ตรวจผ่าน" หรือ "ให้แก้ใหม่" ในระบบ'
        : who + ' ตรวจแล้วยังไม่ผ่าน — กรุณาแก้ไขอีกครั้ง';
    var rows = [['โครงการ', esc(p.name)], ['รายการ', esc('#' + r.no + ' ' + r.title)]];
    if (r.location) rows.push(['ตำแหน่ง', esc(r.location)]);
    if (r.cat) rows.push(['หมวดงาน', esc(r.cat)]);
    if (r.priority === 'high') rows.push(['ความเร่งด่วน', '<b style="color:#B3261E">เร่งด่วน</b>']);
    if (r.due) rows.push(['กำหนดแก้เสร็จ', esc(thaiDateTime(r.due))]);
    var last = (r.history || [])[(r.history || []).length - 1] || {};
    var text = isC ? last.note : act === 'fix' ? r.fixNote : act === 'reopen' ? last.note : r.note;
    var body = text ? '<div style="background:' + (act === 'reopen' ? '#FBE6E3' : '#F0F2EE') + ';padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(text) + '</div>' : '';
    var code = p.code ? '[' + p.code + '] ' : '';
    var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/punch/' + encodeURIComponent(r.id));
    return [{ to: to, kind: isC ? 'info' : 'action', event: 'punch-' + (isC ? 'comment' : act), subject: code + head + ' — #' + r.no + ' ' + r.title, html: layout(head, lead, rows, body, link, act === 'fix' ? 'เปิดเพื่อตรวจ' : 'เปิดรายการ') }];
  }
  /**
   * 1.0.38 อีเมลสรุปรายการแก้ไขงานประจำวัน (ส่งวันละครั้งหลัง 08.00 น.)
   * ผู้รับจ้าง: รายการที่เลยกำหนดแก้เสร็จ · ผู้ตรวจ: รายการที่แจ้งแก้แล้วรอตรวจเกิน 2 วัน
   */
  function punchDigestPlan(projects, punch, today, appUrl) {
    var out = [];
    (projects || []).forEach(function (p) {
      if (!p || p.deletedAt || p.status === 'closed') return;
      var list = (punch || []).filter(function (r) { return r && r.projectId === p.id; });
      if (!list.length) return;
      var late = list.filter(function (r) { return r.status === 'open' && r.due && r.due < today; });
      var wait = list.filter(function (r) { return r.status === 'fixed' && r.updatedAt && String(r.updatedAt).slice(0, 10) <= addDaysIso(today, -2); });
      var ms = members(p);
      var code = p.code ? '[' + p.code + '] ' : '';
      var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/punch');
      var li = function (r) { return '<li><b>#' + esc(r.no) + ' ' + esc(r.title) + '</b>' + (r.location ? ' — ' + esc(r.location) : '') + (r.due ? ' <span style="color:#B3261E">(กำหนด ' + esc(thaiDateTime(r.due)) + ')</span>' : '') + '</li>'; };
      if (late.length) {
        var to = ms.filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; }).filter(validEmail);
        if (to.length) out.push({ to: to, kind: 'action', event: 'punch-digest', subject: code + 'รายการแก้ไขงานเลยกำหนด ' + late.length + ' รายการ — ' + p.name,
          html: layout('รายการแก้ไขงานเลยกำหนด', 'มีรายการที่เลยกำหนดแก้เสร็จ <b>' + late.length + ' รายการ</b> — กรุณาแก้ไขแล้วกด "แจ้งว่าแก้ไขแล้ว" พร้อมรูปหลังแก้ในระบบ', [['โครงการ', esc(p.name)]], '<ul style="padding-left:18px;margin:8px 0">' + late.slice(0, 30).map(li).join('') + '</ul>' + (late.length > 30 ? '<p>และอีก ' + (late.length - 30) + ' รายการ</p>' : ''), link, 'เปิดรายการแก้ไขงาน') });
      }
      if (wait.length) {
        var insp = ms.filter(function (m) { return m.role === 'owner' || m.role === 'supervisor'; }).map(function (m) { return m.email; }).filter(validEmail);
        if (insp.length) out.push({ to: insp, kind: 'action', event: 'punch-digest', subject: code + 'รายการแก้ไขงานรอตรวจ ' + wait.length + ' รายการ — ' + p.name,
          html: layout('รายการแก้ไขงานรอตรวจ', 'ผู้รับจ้างแจ้งแก้ไขแล้วและรอตรวจเกิน 2 วัน <b>' + wait.length + ' รายการ</b> — กรุณาตรวจและกด "ตรวจผ่าน" หรือ "ให้แก้ใหม่"', [['โครงการ', esc(p.name)]], '<ul style="padding-left:18px;margin:8px 0">' + wait.slice(0, 30).map(li).join('') + '</ul>', link, 'เปิดเพื่อตรวจ') });
      }
    });
    return out;
  }
  /** 1.0.39 เตือนผู้รับจ้าง: แบบตรวจงานที่สรุปผลแล้วเกิน 2 วันแต่ยังไม่กดรับทราบ (ส่งพร้อมสรุปรายการแก้ไขงานประจำวัน) */
  function qcDigestPlan(projects, qc, today, appUrl) {
    var out = [];
    (projects || []).forEach(function (p) {
      if (!p || p.deletedAt || p.status === 'closed') return;
      var wait = (qc || []).filter(function (r) { return r && r.projectId === p.id && r.status === 'done' && !r.ack && r.doneAt && String(r.doneAt).slice(0, 10) <= addDaysIso(today, -2); });
      if (!wait.length) return;
      var to = members(p).filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; }).filter(validEmail);
      if (!to.length) return;
      var code = p.code ? '[' + p.code + '] ' : '';
      var li = function (r) { return '<li><b>QC-' + ('00' + r.no).slice(-3) + ' ' + esc(r.title) + '</b>' + (r.location ? ' — ' + esc(r.location) : '') + ' · <span style="color:' + (r.result === 'fail' ? '#B3261E' : '#1F7A4D') + '">' + esc(QC_RESULT[r.result] || '') + '</span></li>'; };
      out.push({ to: to, kind: 'action', event: 'qc-digest', subject: code + 'แบบตรวจงานรอรับทราบ ' + wait.length + ' รายการ — ' + p.name,
        html: layout('แบบตรวจงานรอรับทราบ', 'ผู้ควบคุมงานสรุปผลการตรวจแล้ว <b>' + wait.length + ' รายการ</b> — กรุณาเปิดดูผลและกด "รับทราบผลการตรวจ" ในระบบ', [['โครงการ', esc(p.name)]], '<ul style="padding-left:18px;margin:8px 0">' + wait.slice(0, 30).map(li).join('') + '</ul>', pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/qc'), 'เปิดแบบตรวจงาน') });
    });
    return out;
  }
  /** 1.0.38 รายการนี้รอฉันทำอะไร: 'fix' (ผู้รับจ้าง — ยังไม่แก้) · 'verify' (ผู้ตรวจ — แจ้งแก้แล้ว รอตรวจ) · '' */
  function punchNeedsMe(r, p, me) {
    if (!r || !p || !me) return '';
    if (r.status === 'fixed' && canPunchInspect(p, me)) return 'verify';
    if (r.status === 'open' && !canPunchInspect(p, me) && canPunchFix(p, me)) return 'fix';
    return '';
  }
  /** สรุปรายการแก้ไขงาน: จำนวนแต่ละสถานะ + เกินกำหนด (ยังไม่ปิดและเลยวันกำหนด) */
  /** 1.0.39 ตัวชี้วัดคุณภาพของรายการแก้ไขงาน (แนวคิดจาก Procore/Fieldwire analytics):
   *  fixDays = วันเฉลี่ยตั้งแต่จดจนผู้รับจ้างแจ้งแก้ครั้งแรก · closeDays = วันเฉลี่ยจนปิด · firstPass = % ที่ปิดโดยไม่ถูกตีกลับ */
  function punchStats(list) {
    var fix = [], close = [], closed = 0, clean = 0;
    var dd = function (a, b) { var x = Date.parse(a), y = Date.parse(b); return isFinite(x) && isFinite(y) && y >= x ? (y - x) / 864e5 : null; };
    (list || []).forEach(function (r) {
      if (!r) return;
      var h = Array.isArray(r.history) ? r.history : [];
      var f = null, c = null, re = false;
      h.forEach(function (e) { if (!e) return; if (e.act === 'fix' && !f) f = e.at; if (e.act === 'close') c = e.at; if (e.act === 'reopen') re = true; });
      var df = f ? dd(r.createdAt, f) : null; if (df != null) fix.push(df);
      if (r.status === 'closed') { closed++; if (!re) clean++; var dc = c ? dd(r.createdAt, c) : null; if (dc != null) close.push(dc); }
    });
    var avg = function (a) { return a.length ? Math.round(a.reduce(function (x, y) { return x + y; }, 0) / a.length * 10) / 10 : null; };
    return { fixDays: avg(fix), closeDays: avg(close), firstPass: closed ? Math.round(clean / closed * 100) : null, closed: closed };
  }
  function punchSummary(list, today) {
    var o = { total: 0, open: 0, fixed: 0, closed: 0, overdue: 0, high: 0 };
    (list || []).forEach(function (r) {
      if (!r) return;
      o.total++;
      o[PUNCH_STATUS[r.status] ? r.status : 'open']++;
      if (r.status !== 'closed') {
        if (r.due && today && r.due < today) o.overdue++;
        if (r.priority === 'high') o.high++;
      }
    });
    return o;
  }

  // ---------- 1.0.39 แบบตรวจงาน (QC checklist แบบ Fieldwire) ----------
  // ผู้ควบคุมงาน/กรรมการ/เจ้าของโครงการ: ตรวจและสรุปผล · ผู้รับจ้าง: ดูและ "รับทราบ" · ข้อที่ไม่ผ่าน → รายการแก้ไขงาน
  var QC_ITEM = { ok: 'ผ่าน', fail: 'ไม่ผ่าน', na: 'ไม่เกี่ยวข้อง' };
  var QC_STATUS = { request: 'คำขอตรวจ', draft: 'กำลังตรวจ', done: 'สรุปผลแล้ว', declined: 'ไม่รับตรวจ' };
  var QC_RESULT = { pass: 'ผ่าน', cond: 'ผ่านแบบมีเงื่อนไข', fail: 'ไม่ผ่าน' };
  var QC_FILE_CATEGORY = 'รูปแบบตรวจงาน';
  var QC_TEMPLATES = [
    { key: 'pour', name: 'ตรวจก่อนเทคอนกรีต', items: ['แบบหล่อมั่นคง แนว ระดับ และขนาดถูกต้องตามแบบ', 'ทำความสะอาดแบบหล่อ ไม่มีเศษไม้ ขยะ หรือน้ำขัง', 'เหล็กเสริม ขนาด จำนวน ระยะห่าง ถูกต้องตามแบบ', 'ระยะหุ้มคอนกรีต (ลูกปูนหนุน) ครบตามแบบ', 'ระยะทาบและการต่อเหล็กถูกต้อง', 'งานระบบที่ฝัง (ท่อร้อยสาย สลีฟ) ติดตั้งครบ', 'ผลค่ายุบตัว (Slump) อยู่ในเกณฑ์', 'เก็บตัวอย่างแท่งคอนกรีตทดสอบกำลังอัด', 'เครื่องจี้ (Vibrator) และแรงงานพร้อม', 'เตรียมวัสดุบ่มคอนกรีตและป้องกันฝน'] },
    { key: 'rebar', name: 'ตรวจเหล็กเสริม', items: ['ชั้นคุณภาพและขนาดเหล็กตรงตามแบบ (มีใบรับรอง)', 'ผิวเหล็กไม่เป็นสนิมขุมหรือคราบน้ำมัน', 'จำนวนและระยะห่างเหล็กถูกต้อง', 'ระยะทาบ/ตำแหน่งต่อเหล็กถูกต้อง', 'ของอ (Hook) และการดัดถูกต้อง', 'มัดลวดแน่นหนา โครงเหล็กไม่เคลื่อน', 'ลูกปูนหนุนครบ ระยะหุ้มถูกต้อง', 'เหล็กเสริมพิเศษรอบช่องเปิด'] },
    { key: 'formwork', name: 'ตรวจแบบหล่อและค้ำยัน', items: ['ขนาด แนว และดิ่งของแบบหล่อถูกต้อง', 'ระดับท้องแบบถูกต้อง', 'ค้ำยันมั่นคง ระยะตามที่กำหนด', 'รอยต่อแบบแน่น ไม่รั่วซึม', 'ทาน้ำยากันติด', 'ทางเดินและราวกันตกสำหรับคนงาน'] },
    { key: 'masonry', name: 'ตรวจงานก่อ-ฉาบ', items: ['แนวและดิ่งผนังก่อถูกต้อง', 'เสาเอ็น/ทับหลังตามระยะที่กำหนด', 'ยึดผนังกับโครงสร้างด้วยเหล็กหนวดกุ้ง', 'ปูนก่อเต็มรอยต่อ', 'ติดตั้งเอ็นมุม/ตะแกรงกันร้าวก่อนฉาบ', 'ผิวฉาบเรียบ ได้ดิ่ง ไม่แตกร้าว', 'บ่มน้ำผนังฉาบ'] },
    { key: 'electric', name: 'ตรวจงานระบบไฟฟ้า', items: ['ขนาดสายและท่อร้อยสายตามแบบ', 'ตู้ควบคุมและเบรกเกอร์ติดตั้งถูกต้อง มีป้ายวงจร', 'ต่อลงดินและวัดค่าความต้านทานดิน', 'ติดตั้งเครื่องตัดไฟรั่ว (RCD) ตามแบบ', 'ทดสอบความเป็นฉนวน (Megger)', 'ทดสอบเปิด-ปิดดวงโคมและเต้ารับ'] },
    { key: 'plumbing', name: 'ตรวจงานประปา/สุขาภิบาล', items: ['ขนาดและชนิดท่อตามแบบ', 'ความลาดเอียงท่อระบายน้ำถูกต้อง', 'ทดสอบแรงดันท่อน้ำดี (ไม่รั่วซึม)', 'ทดสอบการไหลท่อระบายน้ำ', 'ยึดท่อด้วยแคลมป์ตามระยะ', 'ติดตั้งสุขภัณฑ์แน่นหนา ใช้งานได้'] },
    { key: 'roof', name: 'ตรวจงานหลังคา', items: ['โครงหลังคา ขนาดและระยะแปถูกต้อง', 'รอยเชื่อมสมบูรณ์ ทาสีกันสนิม', 'ติดตั้งแผ่นหลังคา/ครอบตามคำแนะนำผู้ผลิต', 'รางน้ำและท่อลงไม่รั่ว', 'ฉนวนกันความร้อนครบตามแบบ', 'ทดสอบฉีดน้ำ ไม่รั่วซึม'] },
    { key: 'paint', name: 'ตรวจงานทาสี', items: ['ผิวพื้นผนังแห้ง สะอาด ซ่อมรอยแตกแล้ว', 'ทาสีรองพื้นครบ', 'สีและยี่ห้อตรงตามที่อนุมัติ', 'ทาสีทับหน้าครบจำนวนเที่ยว', 'ผิวสีเรียบ สม่ำเสมอ ไม่มีคราบ'] },
    { key: 'safety', name: 'ตรวจความปลอดภัยหน้างานประจำสัปดาห์', items: ['ผู้ปฏิบัติงานสวม PPE ครบ', 'นั่งร้านมีป้ายตรวจสอบและราวกันตก', 'ช่องเปิดและขอบพื้นมีราว/ฝาปิด', 'ไฟฟ้าชั่วคราวมีเบรกเกอร์กันดูด สายไม่ชำรุด', 'ถังดับเพลิงพร้อมใช้งาน', 'ป้ายเตือนและแผงกั้นพื้นที่อันตราย', 'จัดเก็บวัสดุเป็นระเบียบ ทางเดินโล่ง'] },
    { key: 'handover', name: 'ตรวจรับงานก่อนส่งมอบ', items: ['งานแล้วเสร็จครบตามแบบและรายการ', 'ทดสอบระบบไฟฟ้า ประปา ปรับอากาศ ใช้งานได้', 'ไม่มีรอยร้าว รั่วซึม หรือความเสียหาย', 'ทำความสะอาดพื้นที่และขนย้ายวัสดุออก', 'ส่งแบบก่อสร้างจริง (As-built) และคู่มือ', 'ส่งใบรับประกันอุปกรณ์'] },
  ];
  function qcTemplate(key) { for (var i = 0; i < QC_TEMPLATES.length; i++) if (QC_TEMPLATES[i].key === key) return QC_TEMPLATES[i]; return null; }
  function qcCount(items) {
    var o = { total: 0, ok: 0, fail: 0, na: 0, todo: 0 };
    (items || []).forEach(function (it) { o.total++; if (QC_ITEM[it && it.r]) o[it.r]++; else o.todo++; });
    return o;
  }
  /** ตรวจและสร้างรายการแบบตรวจงาน — act: create | edit | finish | ack | reopen | link */
  function cleanInspection(x, p, me, now, old, all) {
    if (!isPlainObj(x)) throw fail('ข้อมูลแบบตรวจงานไม่ถูกต้อง', 'invalid');
    if (!canView(p, me)) throw fail('คุณไม่มีสิทธิ์ในโครงการนี้', 'forbidden');
    var insp = canPunchInspect(p, me);
    var fixer = !insp && canPunchFix(p, me);
    // 1.0.40 ผู้รับจ้างสร้างได้เฉพาะ "คำขอตรวจงาน" (request) — ผู้ตรวจรับคำขอ (start) เลื่อนนัด (reschedule) หรือไม่รับตรวจ (decline)
    var act = old ? String(x.act || 'edit') : (fixer ? 'request' : 'create');
    if (['create', 'request', 'edit', 'finish', 'ack', 'reopen', 'link', 'start', 'decline', 'reschedule'].indexOf(act) < 0 || ((act === 'create' || act === 'request') !== !old)) throw fail('คำสั่งไม่ถูกต้อง', 'invalid');
    var ownReq = old && old.status === 'request' && norm(old.createdByEmail) === norm(me.email);
    if (act === 'ack') { if (!fixer) throw fail('การรับทราบผลการตรวจทำได้เฉพาะผู้รับจ้าง', 'forbidden'); }
    else if (act === 'request') { if (!fixer) throw fail('คำขอตรวจงานส่งได้เฉพาะผู้รับจ้าง', 'forbidden'); }
    else if (act === 'edit' && old && old.status === 'request') { if (!insp && !ownReq) throw fail('แก้คำขอตรวจงานได้เฉพาะผู้ขอและผู้ตรวจ', 'forbidden'); }
    else if (!insp) throw fail('ตรวจงานได้เฉพาะผู้ควบคุมงาน คณะกรรมการตรวจรับ และเจ้าของโครงการ', 'forbidden');
    if ((act === 'start' || act === 'decline' || act === 'reschedule') && (!old || old.status !== 'request')) throw fail('รายการนี้ไม่ใช่คำขอตรวจงานที่รอดำเนินการ', 'invalid');
    if (old && x.updatedAt != null && x.updatedAt !== '' && String(x.updatedAt) !== String(old.updatedAt)) throw fail('แบบตรวจงานนี้ถูกแก้ไขจากที่อื่นไปก่อนแล้ว — ปิดแล้วเปิดใหม่เพื่อดูข้อมูลล่าสุด', 'conflict');
    var who = cut(me.name, 120) || norm(me.email);
    var out;
    if (old) out = JSON.parse(JSON.stringify(old));
    else {
      var no = 0;
      (all || []).forEach(function (r) { if (r && r.projectId === p.id && +r.no > no) no = +r.no; });
      out = { id: String(x.id || ''), projectId: p.id, no: no + 1, status: act === 'request' ? 'request' : 'draft', result: '', photos: [], punchIds: [], ack: null, history: [], createdBy: who, createdByEmail: norm(me.email), createdAt: now };
    }
    var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
    var cleanItems = function (arr) {
      if (!Array.isArray(arr)) return out.items || [];
      return arr.slice(0, 80).filter(isPlainObj).map(function (it) { return { t: cut(it.t, 200), r: QC_ITEM[it.r] ? it.r : '', note: cut(it.note, 300) }; }).filter(function (it) { return it.t; });
    };
    if (act === 'request' || (act === 'edit' && old && old.status === 'request')) {
      var rt = cut(x.title, 200);
      if (!rt) throw fail('ใส่เรื่องที่ขอให้ตรวจ', 'invalid');
      if (!x.date || !validIsoDate(x.date)) throw fail('เลือกวันที่ขอให้ตรวจ', 'invalid');
      out.title = rt; out.template = cut(x.template, 40); out.location = cut(x.location, 200);
      out.date = String(x.date); out.time = TIME_RE.test(String(x.time || '')) ? String(x.time) : '';
      out.reqNote = cut(x.reqNote != null ? x.reqNote : x.note, 1000);
      out.items = cleanItems(Array.isArray(x.items) ? x.items : []);
      if (!old) out.requestedBy = { by: who, byEmail: norm(me.email), at: now };
      // 1.0.42 ขอตรวจซ้ำ: อ้างการตรวจเดิมที่ "ไม่ผ่าน" ในโครงการเดียวกันเท่านั้น
      if (!old && x.reOf) {
        var src = (Array.isArray(all) ? all : []).filter(function (r) { return r && r.id === x.reOf && r.projectId === p.id; })[0];
        if (!src || src.status !== 'done' || src.result !== 'fail') throw fail('ขอตรวจซ้ำได้เฉพาะการตรวจที่ไม่ผ่าน', 'invalid');
        out.reOf = src.id;
      }
    } else if (act === 'start') {
      out.items = cleanItems(Array.isArray(x.items) && x.items.length ? x.items : out.items);
      if (!out.items.length) throw fail('เลือกรายการตรวจอย่างน้อย 1 ข้อ', 'invalid');
      if (x.title) out.title = cut(x.title, 200);
      if (x.location != null) out.location = cut(x.location, 200);
      if (x.date && validIsoDate(x.date)) out.date = String(x.date);
      if (x.contractorRep != null) out.contractorRep = cut(x.contractorRep, 120);
      if (x.template != null) out.template = cut(x.template, 40);
      out.status = 'draft'; out.inspector = who; out.startedAt = now;
      out.createdByEmail = norm(me.email); out.createdBy = who; // ผู้ตรวจเป็นเจ้าของร่าง (ผู้ขอยังอยู่ใน requestedBy)
    } else if (act === 'decline') {
      if (!cut(x.msg, 300)) throw fail('ใส่เหตุผลที่ยังไม่รับตรวจ', 'invalid');
      out.status = 'declined'; out.declineNote = cut(x.msg, 300);
    } else if (act === 'reschedule') {
      if (!x.date || !validIsoDate(x.date)) throw fail('เลือกวันนัดตรวจใหม่', 'invalid');
      out.date = String(x.date); out.time = TIME_RE.test(String(x.time || '')) ? String(x.time) : '';
    } else if (act === 'create' || act === 'edit') {
      if (old && old.status !== 'draft') throw fail('แบบตรวจงานนี้สรุปผลแล้ว — กด "แก้ผลการตรวจ" ก่อน', 'invalid');
      var title = cut(x.title, 200);
      if (!title) throw fail('ใส่ชื่อการตรวจ', 'invalid');
      out.title = title;
      out.template = cut(x.template, 40);
      out.location = cut(x.location, 200);
      out.date = x.date && validIsoDate(x.date) ? String(x.date) : String(now).slice(0, 10);
      out.items = cleanItems(x.items);
      if (!out.items.length) throw fail('แบบตรวจงานต้องมีรายการตรวจอย่างน้อย 1 ข้อ', 'invalid');
      out.note = cut(x.note, 2000);
      out.inspector = cut(x.inspector, 120) || who;
      out.contractorRep = cut(x.contractorRep, 120);
      if (Array.isArray(x.photos)) out.photos = x.photos.filter(function (v) { return typeof v === 'string' && PUNCH_FILE_RE.test(v); }).slice(0, 12);
    } else if (act === 'finish') {
      if (out.status !== 'draft') throw fail('แบบตรวจงานนี้สรุปผลแล้ว', 'invalid');
      if (x.items) out.items = cleanItems(x.items);
      if (x.note != null) out.note = cut(x.note, 2000);
      if (x.contractorRep != null) out.contractorRep = cut(x.contractorRep, 120);
      if (Array.isArray(x.photos)) out.photos = x.photos.filter(function (v) { return typeof v === 'string' && PUNCH_FILE_RE.test(v); }).slice(0, 12);
      var c = qcCount(out.items);
      if (c.todo) throw fail('ยังไม่ได้ตรวจ ' + c.todo + ' ข้อ — เลือก ผ่าน / ไม่ผ่าน / ไม่เกี่ยวข้อง ให้ครบทุกข้อ', 'invalid');
      out.result = c.fail ? 'fail' : x.result === 'cond' ? 'cond' : 'pass';
      // 1.0.40 ลายมือชื่อผู้ตรวจ/ผู้แทนผู้รับจ้าง (รหัสไฟล์ภาพ)
      if (isPlainObj(x.signs)) { var sid = function (v) { return typeof v === 'string' && PUNCH_FILE_RE.test(v) ? v : ''; }; out.signs = { insp: sid(x.signs.insp), rep: sid(x.signs.rep), repName: cut(x.signs.repName, 120) }; }
      out.status = 'done';
      out.doneAt = now;
    } else if (act === 'ack') {
      if (out.status !== 'done') throw fail('ยังไม่ได้สรุปผลการตรวจ', 'invalid');
      out.ack = { by: who, byEmail: norm(me.email), at: now, note: cut(x.msg, 300), sign: typeof x.sign === 'string' && PUNCH_FILE_RE.test(x.sign) ? x.sign : '' };
    } else if (act === 'reopen') {
      if (out.status !== 'done') throw fail('แบบตรวจงานนี้ยังไม่ได้สรุปผล', 'invalid');
      out.status = 'draft'; out.result = ''; out.ack = null; out.signs = null;
    } else if (act === 'link') {
      var ids = Array.isArray(x.punchIds) ? x.punchIds : [];
      out.punchIds = (out.punchIds || []).concat(ids.filter(function (v) { return typeof v === 'string' && PUNCH_FILE_RE.test(v); })).filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 80);
    }
    var hist = (Array.isArray(out.history) ? out.history : []).filter(isPlainObj).slice(-29);
    hist.push({ at: now, by: who, act: act, note: cut(x.msg, 300) });
    out.history = hist;
    out.updatedAt = now;
    return out;
  }
  /** 1.0.39 อีเมลแบบตรวจงาน: สรุปผลแล้ว → ผู้รับจ้าง (ให้รับทราบ · ไม่ผ่าน = ต้องดำเนินการ) · ผู้รับจ้างรับทราบ → ผู้ตรวจ */
  function qcMail(act, p, r, actor, appUrl) {
    if (!p || !r || !actor) return [];
    if (act === 'request' || act === 'start' || act === 'decline' || act === 'reschedule') return qcReqMail(act, p, r, actor, appUrl);
    if (act !== 'finish' && act !== 'ack') return [];
    var me = norm(actor.email);
    var to = act === 'finish' ? members(p).filter(function (m) { return m.role === 'contractor'; }).map(function (m) { return m.email; }) : [norm(r.createdByEmail)];
    to = to.filter(function (e, i, a) { return e && e !== me && validEmail(e) && a.indexOf(e) === i; });
    if (!to.length) return [];
    var no = 'QC-' + ('00' + r.no).slice(-3);
    var c = qcCount(r.items);
    var res = QC_RESULT[r.result] || '';
    var head = act === 'finish' ? 'ผลการตรวจงาน: ' + res : 'ผู้รับจ้างรับทราบผลการตรวจแล้ว';
    var who = '<b>' + esc(actor.name || actor.email) + '</b>';
    var lead = act === 'finish' ? who + ' ตรวจงานแล้ว — ' + (r.result === 'fail' ? 'มีข้อที่ไม่ผ่าน กรุณาแก้ไขตามรายการแก้ไขงานที่แจ้ง แล้วกด "รับทราบผลการตรวจ" ในระบบ' : 'กรุณากด "รับทราบผลการตรวจ" ในระบบ') : who + ' รับทราบผลการตรวจ ' + esc(no) + ' แล้ว';
    var rows = [['โครงการ', esc(p.name)], ['การตรวจ', esc(no + ' ' + r.title)]];
    if (r.location) rows.push(['ตำแหน่ง', esc(r.location)]);
    if (r.date) rows.push(['วันที่ตรวจ', esc(thaiDateTime(r.date))]);
    rows.push(['ผล', '<b style="color:' + (r.result === 'fail' ? '#B3261E' : '#1F7A4D') + '">' + esc(res) + '</b> — ผ่าน ' + c.ok + ' · ไม่ผ่าน ' + c.fail + ' · ไม่เกี่ยวข้อง ' + c.na]);
    var fails = (r.items || []).filter(function (it) { return it && it.r === 'fail'; }).slice(0, 10);
    var body = act === 'finish' && fails.length ? '<div style="background:#FBE6E3;padding:10px 14px;border-radius:6px"><b>ข้อที่ไม่ผ่าน</b><ul style="margin:6px 0 0 18px;padding:0">' + fails.map(function (it) { return '<li>' + esc(it.t) + (it.note ? ' — ' + esc(it.note) : '') + '</li>'; }).join('') + '</ul></div>' : (act === 'ack' && r.ack && r.ack.note ? '<div style="background:#F0F2EE;padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(r.ack.note) + '</div>' : '');
    var code = p.code ? '[' + p.code + '] ' : '';
    var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/qc/' + encodeURIComponent(r.id));
    return [{ to: to, kind: act === 'finish' ? 'action' : 'info', event: 'qc-' + act, subject: code + head + ' — ' + no + ' ' + r.title, html: layout(head, lead, rows, body, link, act === 'finish' ? 'เปิดผลการตรวจ' : 'เปิดแบบตรวจงาน') }];
  }
  /** 1.0.40 อีเมลคำขอตรวจงาน: ขอ → ผู้ตรวจทุกคน (ต้องดำเนินการ) · รับคำขอ/เลื่อนนัด/ไม่รับตรวจ → ผู้ขอ */
  function qcReqMail(act, p, r, actor, appUrl) {
    var me = norm(actor.email);
    var to = act === 'request' ? qcRequestTo(p) : [norm(r.requestedBy && r.requestedBy.byEmail)];
    to = to.filter(function (e, i, a) { return e && e !== me && validEmail(e) && a.indexOf(e) === i; });
    if (!to.length) return [];
    var no = 'QC-' + ('00' + r.no).slice(-3);
    var when = (r.date ? thaiDateTime(r.date) : '') + (r.time ? ' เวลา ' + r.time + ' น.' : '');
    var head = { request: 'ขอให้ตรวจงาน', start: 'ผู้ตรวจรับคำขอตรวจงานแล้ว', decline: 'ยังไม่รับตรวจงานตามคำขอ', reschedule: 'เลื่อนนัดตรวจงาน' }[act];
    var who = '<b>' + esc(actor.name || actor.email) + '</b>';
    var lead = { request: who + ' ขอให้ตรวจงานตามรายละเอียดด้านล่าง — เปิดในระบบเพื่อ <b>รับคำขอแล้วเริ่มตรวจ</b> เลื่อนนัด หรือแจ้งเหตุผลที่ยังไม่รับตรวจ', start: who + ' รับคำขอและเริ่มตรวจงานแล้ว', decline: who + ' ยังไม่รับตรวจตามคำขอ', reschedule: who + ' เลื่อนนัดตรวจงานเป็น <b>' + esc(when) + '</b>' }[act];
    var rows = [['โครงการ', esc(p.name)], ['เรื่อง', esc(no + ' ' + r.title)]];
    if (r.location) rows.push(['ตำแหน่ง', esc(r.location)]);
    if (when) rows.push([act === 'reschedule' ? 'นัดใหม่' : 'วันที่ขอให้ตรวจ', esc(when)]);
    var note = act === 'decline' ? r.declineNote : act === 'request' ? r.reqNote : '';
    var body = note ? '<div style="background:' + (act === 'decline' ? '#FBE6E3' : '#F0F2EE') + ';padding:10px 14px;border-radius:6px;white-space:pre-wrap">' + esc(note) + '</div>' : '';
    var code = p.code ? '[' + p.code + '] ' : '';
    var link = pageLink(appUrl, '/p/' + encodeURIComponent(p.id) + '/qc/' + encodeURIComponent(r.id));
    return [{ to: to, kind: act === 'request' || act === 'decline' ? 'action' : 'info', event: 'qc-' + act, subject: code + head + ' — ' + no + ' ' + r.title + (when && act !== 'start' ? ' (' + when + ')' : ''), html: layout(head, lead, rows, body, link, act === 'request' ? 'เปิดคำขอตรวจงาน' : 'เปิดในระบบ') }];
  }
  /** 1.0.40 ตัวชี้วัดคุณภาพของโครงการหนึ่ง (รายการแก้ไขงาน + แบบตรวจงาน + แก้ไขสัญญา) — ใช้ในสรุปผู้บริหาร */
  function qualityRow(p, punch, qc, chg, today) {
    var ps = punchSummary(punch || [], today), pk = punchStats(punch || []), q = qcSummary(qc || []), c = chgSummary(chg || []);
    var qd = q.pass + q.cond + q.fail;
    return { id: p.id, contractor: String(p.contractor || '').trim(), open: ps.open + ps.fixed, overdue: ps.overdue, closed: ps.closed, total: ps.total,
      fixDays: pk.fixDays, firstPass: pk.firstPass, qcDone: qd, qcPass: q.pass + q.cond, qcFail: q.fail, unack: q.unack,
      chgAmt: c.approvedAmt, chgDays: c.approvedDays, pending: c.pending };
  }
  /** รวมตามผู้รับจ้าง (คะแนนเฉลี่ยถ่วงตามจำนวน) — เรียงจากเกินกำหนดมากไปน้อย */
  function contractorScores(rows) {
    var by = {};
    (rows || []).forEach(function (r) {
      var k = r.contractor || 'ไม่ระบุผู้รับจ้าง';
      var o = by[k] || (by[k] = { name: k, projects: 0, open: 0, overdue: 0, closed: 0, total: 0, fixSum: 0, fixN: 0, fpSum: 0, fpN: 0, qcDone: 0, qcPass: 0, qcFail: 0, unack: 0, chgAmt: 0, chgDays: 0 });
      o.projects++; o.open += r.open; o.overdue += r.overdue; o.closed += r.closed; o.total += r.total;
      if (r.fixDays != null) { o.fixSum += r.fixDays * Math.max(1, r.total); o.fixN += Math.max(1, r.total); }
      if (r.firstPass != null) { o.fpSum += r.firstPass * Math.max(1, r.closed); o.fpN += Math.max(1, r.closed); }
      o.qcDone += r.qcDone; o.qcPass += r.qcPass; o.qcFail += r.qcFail; o.unack += r.unack; o.chgAmt += r.chgAmt; o.chgDays += r.chgDays;
    });
    return Object.keys(by).map(function (k) {
      var o = by[k];
      return { name: o.name, projects: o.projects, open: o.open, overdue: o.overdue, closed: o.closed, total: o.total,
        fixDays: o.fixN ? Math.round(o.fixSum / o.fixN * 10) / 10 : null, firstPass: o.fpN ? Math.round(o.fpSum / o.fpN) : null,
        qcRate: o.qcDone ? Math.round(o.qcPass / o.qcDone * 100) : null, qcDone: o.qcDone, qcFail: o.qcFail, unack: o.unack, chgAmt: Math.round(o.chgAmt * 100) / 100, chgDays: o.chgDays };
    }).sort(function (a, b) { return b.overdue - a.overdue || b.open - a.open || a.name.localeCompare(b.name); });
  }
  /** 1.0.40 วันที่ที่คนไทยพิมพ์/วางจาก Excel → 'YYYY-MM-DD' หรือ '' : 2026-12-25 · 25/12/2569 · 25/12/69 · 25-12-2026 · 25 ธ.ค. 69 */
  function parseThaiDate(v) {
    var t = String(v == null ? '' : v).trim();
    if (!t) return '';
    var y, m, d, x;
    if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) { y = +x[1]; m = +x[2]; d = +x[3]; }
    else if ((x = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/.exec(t))) { d = +x[1]; m = +x[2]; y = +x[3]; }
    else if ((x = /^(\d{1,2})\s*([ก-๙.]+)\s*(\d{2,4})$/.exec(t))) { d = +x[1]; m = THAI_MONTHS.indexOf(x[2].replace(/\s/g, '')) + 1; if (!m) m = THAI_MONTHS.map(function (z) { return z.replace(/\./g, ''); }).indexOf(x[2].replace(/[.\s]/g, '')) + 1; y = +x[3]; }
    else return '';
    if (y < 100) y += y >= 40 ? 2500 : 2000; // 69 → 2569 (พ.ศ.) · 26 → 2026
    if (y > 2400) y -= 543;
    var iso = y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
    return m >= 1 && m <= 12 && validIsoDate(iso) ? iso : '';
  }
  /** 1.0.40 วางรายการแก้ไขงานหลายรายการจาก Excel/LINE: แต่ละบรรทัด = สิ่งที่ต้องแก้ [แท็บ] ตำแหน่ง [แท็บ] กำหนดเสร็จ [แท็บ] ผู้รับผิดชอบ */
  function parsePunchPaste(text) {
    var rows = String(text || '').split(/\r?\n/).map(function (l) { return l.replace(/\s+$/, ''); }).filter(function (l) { return l.trim(); });
    var head = rows[0] && /สิ่งที่ต้องแก้|รายการ|ปัญหา|title/i.test(rows[0].split('\t')[0]) && rows[0].indexOf('\t') >= 0;
    return rows.slice(head ? 1 : 0, 201).map(function (l) {
      var c = l.split('\t').map(function (x) { return x.trim(); });
      var title = cut(c[0].replace(/^[\s\d.)\-•]+(?=\S)/, ''), 200);
      var due = parseThaiDate(c[2]);
      return { title: title, location: cut(c[1], 200), due: due, dueRaw: c[2] || '', assignee: cut(c[3], 120), bad: !title ? 'ไม่มีสิ่งที่ต้องแก้' : c[2] && !due ? 'อ่านวันที่ไม่ออก' : '' };
    }).filter(function (r) { return r.title || r.location; });
  }
  /** 1.0.40 แม่แบบรายการตรวจของโครงการ (ทีมสร้างเอง) — [{ key, name, items[] }] สูงสุด 30 แม่แบบ × 80 ข้อ */
  function cleanQcTpl(list) {
    var seen = {};
    return (Array.isArray(list) ? list : []).filter(isPlainObj).slice(0, 30).map(function (t, i) {
      var key = typeof t.key === 'string' && /^t[\w-]{1,30}$/.test(t.key) && !seen[t.key] ? t.key : 't' + (Date.now() % 1e8).toString(36) + i;
      seen[key] = 1;
      var items = (Array.isArray(t.items) ? t.items : []).map(function (x) { return cut(typeof x === 'string' ? x : x && x.t, 200); }).filter(Boolean).slice(0, 80);
      return { key: key, name: cut(t.name, 80), items: items };
    }).filter(function (t) { return t.name && t.items.length; });
  }
  /** 1.0.40 แบบตรวจงานนี้รอฉันทำอะไร: 'ack' (ผู้รับจ้างรับทราบ) · 'finish' (ร่างของฉันยังไม่สรุป) · 'inspect' (คำขอตรวจงานรอผู้ตรวจ) */
  /** 1.0.41 คำขอตรวจงานส่งถึงใคร: ผู้ควบคุมงานของโครงการ (ถ้าไม่มี → ผู้ตรวจทุกคน: เจ้าของโครงการ/คณะกรรมการ)
   *  เดิมส่งถึงผู้ตรวจทุกคน — คณะกรรมการ/เจ้าของได้อีเมลและเห็นในงานของฉันทุกคำขอ ทั้งที่ผู้ควบคุมงานเป็นคนตรวจ (ผู้ตรวจคนอื่นยังรับคำขอได้ที่แท็บตรวจงาน) */
  function qcRequestTo(p) {
    var all = members(p).filter(function (m) { return canPunchInspect(p, { email: m.email }); });
    var sup = all.filter(function (m) { return m.role === 'supervisor' || (m.role === 'owner' && ownerActsAs(p) === 'supervisor'); });
    return (sup.length ? sup : all).map(function (m) { return norm(m.email); });
  }
  function qcNeedsMe(r, p, me) {
    if (!r || !p || !me || !me.email) return '';
    var insp = canPunchInspect(p, me);
    if (r.status === 'done' && !r.ack && !insp && canPunchFix(p, me)) return 'ack';
    if (r.status === 'draft' && insp && norm(r.createdByEmail) === norm(me.email)) return 'finish';
    if (r.status === 'request' && insp && qcRequestTo(p).indexOf(norm(me.email)) >= 0) return 'inspect';
    return '';
  }
  /** 1.0.40 รายการแก้ไขสัญญาที่อนุมัติแล้วแต่ยังไม่ปรับเข้าสัญญา (ผู้มีสิทธิ์แก้สัญญา) */
  function chgNeedsMe(r, p, me) {
    return r && p && r.status === 'approved' && !r.applied && r.kind !== 'fine' && canEditContract(p, me) ? 'apply' : '';
  }
  function qcSummary(list) {
    var o = { total: 0, draft: 0, pass: 0, cond: 0, fail: 0, unack: 0 };
    o.request = 0;
    (list || []).forEach(function (r) { if (!r) return; if (r.status === 'request') { o.request++; return; } if (r.status === 'declined') return; o.total++; if (r.status === 'draft') o.draft++; else { o[QC_RESULT[r.result] ? r.result : 'pass']++; if (!r.ack) o.unack++; } });
    return o;
  }

  // ---------- 1.0.39 ทะเบียนแก้ไขสัญญา: งานเพิ่ม-ลด · ขยายเวลา · งด/ลดค่าปรับ (แนวคิดจาก Procore Change Orders) ----------
  var CHG_KINDS = { vo: 'งานเพิ่ม-ลด', time: 'ขยายเวลา', fine: 'งด/ลดค่าปรับ' };
  var CHG_STATUS = { pending: 'รอพิจารณา', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ' };
  function canEditContract(p, user) { return !!(p && user && user.email && !closedLocked(p, user) && (isOwner(p, user) || can(p, user, 'editProject'))); }
  /** x = { id?, act: create|edit|applied, kind, title, amount, days, status, reason, ref, date, subId, applied?, updatedAt } */
  function cleanChange(x, p, me, now, old, all) {
    if (!isPlainObj(x)) throw fail('ข้อมูลไม่ถูกต้อง', 'invalid');
    if (!canEditContract(p, me)) throw fail('บันทึกทะเบียนแก้ไขสัญญาได้เฉพาะเจ้าของโครงการและผู้มีสิทธิ์แก้ไขข้อมูลโครงการ', 'forbidden');
    var act = old ? String(x.act || 'edit') : 'create';
    if (['create', 'edit', 'applied'].indexOf(act) < 0 || (act === 'create') !== !old) throw fail('คำสั่งไม่ถูกต้อง', 'invalid');
    if (old && x.updatedAt != null && x.updatedAt !== '' && String(x.updatedAt) !== String(old.updatedAt)) throw fail('รายการนี้ถูกแก้ไขจากที่อื่นไปก่อนแล้ว — ปิดหน้าต่างแล้วเปิดใหม่', 'conflict');
    var who = cut(me.name, 120) || norm(me.email);
    var out;
    if (old) out = JSON.parse(JSON.stringify(old));
    else {
      var no = 0;
      (all || []).forEach(function (r) { if (r && r.projectId === p.id && +r.no > no) no = +r.no; });
      out = { id: String(x.id || ''), projectId: p.id, no: no + 1, applied: null, history: [], createdBy: who, createdByEmail: norm(me.email), createdAt: now };
    }
    var num = function (v, lo, hi, dp) { var n = Number(v); if (!isFinite(n)) return 0; n = Math.min(hi, Math.max(lo, n)); var f = Math.pow(10, dp); return Math.round(n * f) / f; };
    var note = '';
    if (act === 'create' || act === 'edit') {
      var title = cut(x.title, 200);
      if (!title) throw fail('ใส่เรื่อง/รายการที่แก้ไข', 'invalid');
      var kind = CHG_KINDS[x.kind] ? x.kind : 'vo';
      var amount = kind === 'vo' ? num(x.amount, -1e12, 1e12, 2) : 0;
      var days = Math.round(num(x.days, kind === 'vo' ? 0 : 0, 3650, 0));
      var status = CHG_STATUS[x.status] ? x.status : 'pending';
      if (kind === 'vo' && !amount && !days) throw fail('ใส่มูลค่างานเพิ่ม (+) หรือลด (−) หรือจำนวนวันที่ขยาย', 'invalid');
      if (kind !== 'vo' && !days) throw fail('ใส่จำนวนวัน', 'invalid');
      if (old && old.applied && (kind !== old.kind || amount !== +old.amount || days !== +old.days || status !== old.status)) throw fail('ปรับสัญญาตามรายการนี้ไปแล้ว — แก้ได้เฉพาะเรื่อง เหตุผล และเลขที่หนังสือ (ถ้าตัวเลขผิด ให้แก้ข้อมูลโครงการ แล้วบันทึกรายการใหม่)', 'invalid');
      if (old && old.status !== status) note = CHG_STATUS[status];
      out.kind = kind; out.title = title; out.amount = amount; out.days = days; out.status = status;
      out.reason = cut(x.reason, 2000); out.ref = cut(x.ref, 200);
      out.date = x.date && validIsoDate(x.date) ? String(x.date) : '';
      out.subId = typeof x.subId === 'string' && PUNCH_FILE_RE.test(x.subId) ? x.subId : '';
    } else {
      if (out.status !== 'approved') throw fail('ปรับสัญญาได้เฉพาะรายการที่อนุมัติแล้ว', 'invalid');
      if (out.applied) throw fail('ปรับสัญญาตามรายการนี้ไปแล้ว', 'invalid');
      var a = isPlainObj(x.applied) ? x.applied : {};
      var pair = function (v, isDate) {
        if (!Array.isArray(v) || v.length !== 2) return null;
        if (isDate) return validIsoDate(v[0]) && validIsoDate(v[1]) ? [String(v[0]), String(v[1])] : null;
        var n0 = Number(v[0]), n1 = Number(v[1]);
        return isFinite(n0) && isFinite(n1) ? [Math.round(n0 * 100) / 100, Math.round(n1 * 100) / 100] : null;
      };
      out.applied = { value: pair(a.value, false), end: pair(a.end, true), by: who, at: now };
      if (!out.applied.value && !out.applied.end) throw fail('ไม่มีค่าที่ปรับ', 'invalid');
      note = 'ปรับสัญญาแล้ว';
    }
    out.updatedAt = now;
    out.history = (out.history || []).concat([{ act: act, by: who, at: now, note: note }]).slice(-30);
    return out;
  }
  /** สรุปทะเบียน: อนุมัติแล้ว/รอพิจารณา และค่าที่ปรับเข้าสัญญาแล้ว */
  function chgSummary(list) {
    var o = { total: 0, pending: 0, pendingAmt: 0, approvedAmt: 0, approvedDays: 0, fineDays: 0, appliedAmt: 0, appliedDays: 0, rejected: 0, toApply: 0 };
    (list || []).forEach(function (r) {
      if (!r) return;
      o.total++;
      var amt = +r.amount || 0, d = +r.days || 0;
      if (r.status === 'pending') { o.pending++; o.pendingAmt += amt; }
      else if (r.status === 'rejected') o.rejected++;
      else if (r.status === 'approved') {
        if (r.kind === 'fine') o.fineDays += d; else { o.approvedAmt += amt; o.approvedDays += d; }
        if (r.kind !== 'fine' && !r.applied) o.toApply++;
      }
      if (r.applied) {
        if (r.applied.value) o.appliedAmt += r.applied.value[1] - r.applied.value[0];
        if (r.applied.end) o.appliedDays += Math.round((Date.parse(r.applied.end[1] + 'T00:00:00Z') - Date.parse(r.applied.end[0] + 'T00:00:00Z')) / 864e5);
      }
    });
    ['pendingAmt', 'approvedAmt', 'appliedAmt'].forEach(function (k) { o[k] = Math.round(o[k] * 100) / 100; });
    return o;
  }

  /** ใครใช้ระบบค่า K ได้: เจ้าของโครงการ ผู้ควบคุมงาน และคณะกรรมการตรวจรับของโครงการเท่านั้น (ข้อมูลภายใน — ผู้รับจ้าง ผู้ติดตาม หัวหน้า และผู้ดูแลระบบที่ไม่ได้เป็นสมาชิก ไม่เห็น) */
  function canK(p, user) {
    if (!p || !user || !user.email) return false;
    if (isOwner(p, user)) return true;
    var r = roleOf(p, user.email);
    return r === 'supervisor' || r === 'committee';
  }

  // ---------- ไกด์: เดาสูตรจากชื่อรายการ/หมวดใน BOQ ----------
  var K_NO_RE = /ครุภัณฑ์|เฟอร์นิเจอร์|furniture/i;
  var K_MAYBE_NO_RE = /ค่าธรรมเนียม|ประกันภัย|ค่าที่พัก|ค่าเดินทาง|เบี้ยเลี้ยง|ค่าใช้จ่ายพิเศษ|เงินสำรอง|provisional|ค่าออกแบบ|ค่าที่ปรึกษา|ค่าฝึกอบรม/i;
  var K_BUILD_RE = /อาคาร|สถาปัตย|ระบบไฟฟ้า|ไฟฟ้าแสงสว่าง|สุขาภิบาล|ประปา|ปรับอากาศ|หลังคา|ฝ้า|ผนัง|ห้องน้ำ|ตกแต่ง|ประตู|หน้าต่าง|ทาสี|building|architect/i;
  var K_HINTS = [
    [/prime\s*coat|tack\s*coat|seal\s*coat|ไพร(?:ม|์ม)|แทคโค้ท|ซีลโค้ท/i, '3.1'],
    [/surface\s*treatment|slurry\s*seal|เซอร์เฟซ|สเลอรี่|สเลอร์รี่/i, '3.2'],
    [/asphalt|แอสฟัล|ลาดยาง|penetration\s*macadam|ยางมะตอย/i, '3.3'],
    [/เสาเข็มเจาะ|เข็มเจาะ|cast[\s-]*in[\s-]*place|bored\s*pile/i, '5.8.2'],
    [/เสาเข็ม|\bpiles?\b|piling/i, '5.8.1'],
    [/tower\s*foundation|ฐานรากเสา(?:ไฟฟ้า|ส่ง|โครงเหล็ก)|boundary\s*post|หลักเขต/i, '5.7.2'],
    [/ฐานราก.*(?:อุปกรณ์|หม้อแปลง|สวิตช์|switchyard|transformer)|equipment\s*foundation/i, '5.7.3'],
    [/(?:ติดตั้ง|ประกอบ|erect).*(?:เสาโครงเหล็ก|โครงเหล็กสายส่ง|tower|อุปกรณ์ไฟฟ้าสถานี|สถานีไฟฟ้า)|ร้อยสาย|stringing/i, '5.7.1'],
    [/ระเบิดหิน|rock\s*blast/i, '2.3'],
    [/หินเรียง|หินทิ้ง|rip[\s-]*rap|stone\s*pitch/i, '2.2'],
    [/อัดฉีดน้ำปูน|cement\s*grout|grouting/i, '4.7'],
    [/ท่อ\s*hdpe|high\s*density|polyethylene/i, '5.2.3'],
    [/ท่อเหล็กอาบสังกะสี|galvani[sz]ed/i, '5.6'],
    [/ท่อ\s*(?:pvc|พีวีซี).*(?:หุ้ม|คอนกรีต|encase)/i, '5.4'],
    [/ท่อ\s*(?:pvc|พีวีซี)/i, '5.5'],
    [/ท่อระบายน้ำ|บ่อพัก|รางระบายน้ำ|รางวี|manhole|drain/i, '3.5'],
    [/สะพาน|box\s*culvert|ท่อเหลี่ยม|เขื่อนกันตลิ่ง|ป้องกันตลิ่ง|กำแพงกันดิน|retaining\s*wall|หอถัง|ท่าเทียบเรือ/i, '3.6'],
    [/ถนน|ผิวทาง|ลานจอด|ลานคอนกรีต|concrete\s*pavement|ทางเท้า/i, '3.4'],
    [/โครงสร้างเหล็ก|steel\s*structure|สะพานลอย|โครงป้าย/i, '3.7'],
    [/งานดิน|ขุดดิน|ถมดิน|ดินถม|ถมทราย|บดอัด|ลูกรัง|รองพื้นทาง|หินคลุก|sub[\s-]*base|base\s*course|ปรับระดับ|earth\s*work|excavat|embankment|selected\s*material|ไหล่ทาง/i, '2.1'],
    [/ค\.?\s?ส\.?\s?ล|คอนกรีตเสริมเหล็ก|reinforced\s*concrete|ฐานราก/i, '3.6'],
  ];
  /** งานภายนอกอาคารที่แยกสูตรได้แม้เป็นสัญญางานอาคาร */
  var K_SITE_IDS = ['3.1', '3.2', '3.3', '3.4', '3.5', '3.6'];
  /** สูตรที่แนะนำสำหรับรายการ BOQ: { id, why, sure } — ptype = ประเภทโครงการ */
  function kSuggest(desc, group, ptype) {
    desc = String(desc || ''); group = String(group || ''); ptype = String(ptype || '');
    if (K_NO_RE.test(desc) || K_NO_RE.test(group)) return { id: K_NONE, why: 'ครุภัณฑ์ ไม่เข้าเงื่อนไขค่า K', sure: true };
    if (K_MAYBE_NO_RE.test(desc)) return { id: K_NONE, why: 'ค่าใช้จ่ายที่ไม่ใช่ค่างานก่อสร้างโดยตรง — ตรวจกับเงื่อนไขในสัญญา', sure: false };
    if (/ไม่รวม\s*(?:factor\s*)?f\b/i.test(group)) return { id: K_NONE, why: 'ค่าใช้จ่ายที่ไม่รวม Factor F — ตรวจกับเงื่อนไขในสัญญาว่าคิดค่า K หรือไม่', sure: false };
    var site = /ถนน|ทาง|ระบายน้ำ|ภายนอก|site|รั้ว/i;
    // งานในหมวดของอาคาร (สถาปัตย์ งานระบบในอาคาร) ใช้สูตรงานอาคาร
    if (K_BUILD_RE.test(group) && !site.test(group)) return { id: '1', why: 'อยู่ในหมวดงานอาคาร', sure: true };
    // สัญญางานอาคาร: ทุกงานของตัวอาคาร (รวมงานดิน เสาเข็ม โครงสร้าง) ใช้สูตรงานอาคาร — แยกเฉพาะงานภายนอก (ถนน ระบายน้ำ ฯลฯ)
    if (K_BUILD_RE.test(ptype)) {
      for (var b = 0; b < K_HINTS.length; b++) {
        var id = K_HINTS[b][1];
        if (K_SITE_IDS.indexOf(id) >= 0 && (K_HINTS[b][0].test(desc) || K_HINTS[b][0].test(group))) return { id: id, why: 'งานภายนอกอาคาร', sure: true };
      }
      return { id: '1', why: 'สัญญางานอาคาร', sure: true };
    }
    for (var i = 0; i < K_HINTS.length; i++) if (K_HINTS[i][0].test(desc)) return { id: K_HINTS[i][1], why: 'จากชื่อรายการ', sure: true };
    for (var j = 0; j < K_HINTS.length; j++) if (K_HINTS[j][0].test(group)) return { id: K_HINTS[j][1], why: 'จากชื่อหมวด', sure: true };
    if (/ถนน|ทาง/.test(ptype)) return { id: '3.4', why: 'ตามประเภทโครงการ', sure: false };
    if (/ท่อ|ประปา/.test(ptype)) return { id: '5.5', why: 'ตามประเภทโครงการ', sure: false };
    return { id: '1', why: K_BUILD_RE.test(ptype) || K_BUILD_RE.test(desc) ? 'งานอาคาร' : 'ค่าเริ่มต้น — ตรวจกับสูตรที่ระบุในสัญญา', sure: K_BUILD_RE.test(ptype) || K_BUILD_RE.test(desc) };
  }

  // ---------- ตรวจข้อมูลค่า K (ใช้ร่วมกันทั้งหน้าเว็บและ Apps Script) ----------
  function kNum(v) {
    if (v === '' || v == null || typeof v === 'object' || typeof v === 'boolean') return '';
    var n = Number(String(v).replace(/[,\s฿]/g, ''));
    return isFinite(n) && n >= 0 && n < 1e13 ? Math.round(n * 100) / 100 : '';
  }
  function kFid(id) { return id === K_NONE || ownKey(K_BY_ID, id) ? id : ''; }
  function kDate(v) { return validIsoDate(v) ? v : ''; }
  /**
   * ข้อมูลค่า K ของโครงการ:
   * { on, bidDate, priceDate, signDate, baseMode, vat, split, map: { รหัสรายการ BOQ | 'g:ชื่อหมวด': เลขสูตร | 'none' },
   *   inst: [{ desc, due, date, amount, th, parts: { เลขสูตร: บาท } | null, note }], note }
   */
  function cleanK(d) {
    if (!isPlainObj(d)) d = {};
    var out = {
      on: d.on !== false,
      bidDate: kDate(d.bidDate), priceDate: kDate(d.priceDate), signDate: kDate(d.signDate),
      baseMode: d.baseMode === 'bid' || d.baseMode === 'price' ? d.baseMode : 'auto',
      vat: d.vat !== false,
      split: d.split === 'progress' || d.split === 'boq' ? d.split : 'auto',
      map: {}, inst: [], note: cut(typeof d.note === 'string' ? d.note : '', 2000),
    };
    var keys = isPlainObj(d.map) ? Object.keys(d.map) : [];
    var n = 0;
    for (var i = 0; i < keys.length && n < 3000; i++) {
      var k = keys[i];
      var v = typeof d.map[k] === 'string' ? kFid(d.map[k]) : '';
      if (!v) continue;
      var key = k.slice(0, 2) === 'g:' ? 'g:' + cut(k.slice(2), 200) : (safeId(k, 1) ? k : '');
      if (!key || !safeKey(key) || Object.prototype.hasOwnProperty.call(out.map, key)) continue;
      out.map[key] = v;
      n++;
    }
    var inst = Array.isArray(d.inst) ? d.inst : [];
    for (var j = 0; j < inst.length && out.inst.length < K_INST_MAX; j++) {
      var x = inst[j];
      if (!isPlainObj(x)) continue;
      var parts = null;
      if (isPlainObj(x.parts)) {
        parts = {};
        var pk = Object.keys(x.parts).slice(0, 40);
        for (var q = 0; q < pk.length; q++) {
          var fid = kFid(pk[q]), a = kNum(x.parts[pk[q]]);
          if (fid && a !== '') parts[fid] = a;
        }
        if (!Object.keys(parts).length) parts = null;
      }
      out.inst.push({ desc: cut(typeof x.desc === 'string' ? x.desc : '', 300), due: kDate(x.due), date: kDate(x.date), amount: kNum(x.amount),
        th: x.th === '2' || x.th === '4' ? x.th : '', parts: parts, note: cut(typeof x.note === 'string' ? x.note : '', 300) });
    }
    if (JSON.stringify(out).length > 45000) throw fail('ข้อมูลค่า K ของโครงการนี้มากเกินไป — ลดการกำหนดสูตรรายรายการ (ใช้การกำหนดทั้งหมวดแทน)', 'invalid');
    return out;
  }
  /** ดัชนีราคาของเดือน: { I: 123.4, ... } เฉพาะดัชนีที่รู้จัก ค่าเป็นบวก */
  function cleanKIndexRow(o) {
    var out = {};
    if (!isPlainObj(o)) return out;
    K_KEYS.forEach(function (k) {
      var v = o[k];
      if (v === '' || v == null || typeof v === 'object' || typeof v === 'boolean') return;
      var x = Number(String(v).replace(/[,\s]/g, ''));
      if (isFinite(x) && x > 0 && x < 100000) out[k] = Math.round(x * 10000) / 10000;
    });
    return out;
  }
  /** ตารางดัชนีที่ส่งมาบันทึก: { 'YYYY-MM': { ... } } — เดือนต้องไม่เกิน maxMonth · ไม่เกิน 240 เดือนต่อครั้ง */
  function cleanKIndex(rows, maxMonth) {
    var out = {};
    if (!isPlainObj(rows)) return out;
    var ks = Object.keys(rows);
    for (var i = 0, n = 0; i < ks.length && n < 240; i++) {
      var m = ks[i];
      if (!K_MONTH_RE.test(m) || (maxMonth && m > maxMonth)) continue;
      out[m] = cleanKIndexRow(rows[m]);
      n++;
    }
    return out;
  }

  // ---------- 1.0.19 ดึงดัชนีค่า K จาก Open API ของ สนค. (index-api.tpso.go.th) ----------
  // GET {URL}/MasterData → ประเภท/หมวดดัชนี/ปีฐาน · POST {URL} { yearBase, year (พ.ศ.), month, type, commodities: [] } → ค่าดัชนีรายเดือน
  var K_TPSO_URL = 'https://index-api.tpso.go.th/OpenApi/K/Month';
  // ชื่อหมวดของ สนค. → ตัวย่อในสูตร (เรียงจากชื่อเฉพาะไปกว้าง: "วัสดุก่อสร้าง (ไม่รวมเหล็กและซีเมนต์)" ต้องมาก่อนซีเมนต์/เหล็ก)
  var K_TPSO_RULES = [
    ['G', /แผ่นเรียบ/], ['AC', /ใยหิน/], ['PVC', /p\.?\s*v\.?\s*c|พี\s*วี\s*ซี/i], ['GIP', /อาบสังกะสี|g\.?\s*i\.?\s*p\b|galvani/i],
    ['PE', /hdpe|h\.d\.p\.e|โพลี\s*เอทิลีน|พอลิเอทิลีน|พีอี/i], ['W', /สายไฟ/], ['A', /แอสฟัล|ยางมะตอย|asphalt/i], ['E', /เครื่องจักร|บริภัณฑ์/],
    ['F', /ดีเซล|diesel/i], ['I', /ผู้บริโภค|cpi/i], ['M', /วัสดุก่อสร้าง/], ['C', /ซีเมนต์|cement/i], ['S', /เหล็ก|steel/i],
  ];
  function kNorm(s) { return String(s == null ? '' : s).replace(/[\s()（）]/g, ''); }
  /** รหัส/ชื่อหมวดของ สนค. → ตัวย่อดัชนี (I C M S …) หรือ '' */
  function kTpsoKey(code, name) {
    var c = String(code == null ? '' : code).trim().toUpperCase();
    if (K_KEYS.indexOf(c) >= 0) return c;
    var n = String(name == null ? '' : name);
    for (var i = 0; i < K_TPSO_RULES.length; i++) if (K_TPSO_RULES[i][1].test(n)) return K_TPSO_RULES[i][0];
    return '';
  }
  function kList(json) {
    if (Array.isArray(json)) return json;
    if (json && typeof json === 'object') {
      var ks = ['data', 'result', 'results', 'items', 'value', 'values'];
      for (var i = 0; i < ks.length; i++) if (Array.isArray(json[ks[i]])) return json[ks[i]];
    }
    return [];
  }
  /** MasterData → [{ type, yearBase, end: 'YYYY-MM' (ค.ศ.), names: [{ code, name, key }] }] (เฉพาะประเภทที่มีดัชนีค่า K ที่รู้จัก) */
  function kTpsoPlan(master) {
    var out = [];
    kList(master).forEach(function (t) {
      if (!isPlainObj(t)) return;
      var names = [], ends = {};
      (Array.isArray(t.commodities) ? t.commodities : []).forEach(function (c) {
        if (!isPlainObj(c)) return;
        var key = kTpsoKey(c.code, c.name);
        if (!key) return;
        var nm = cut(String(c.name == null ? '' : c.name), 200);
        var score = (kNorm(nm) === kNorm(K_INDEX[key]) ? 0 : 1000) + (+c.level || 9) * 10 + Math.min(9, Math.floor(nm.length / 10));
        var have = -1;
        for (var q = 0; q < names.length; q++) if (names[q].key === key) have = q;
        if (have >= 0 && names[have].score <= score) return;
        var row = { code: c.code == null ? '' : String(c.code), name: nm, key: key, score: score };
        if (have >= 0) names[have] = row; else names.push(row);
        (Array.isArray(c.dataAvailablePeriods) ? c.dataAvailablePeriods : []).forEach(function (d) {
          if (!isPlainObj(d) || (d.periodType && !/month/i.test(String(d.periodType))) || !(+d.yearBase)) return;
          var end = (+d.endYear || 0) * 100 + (+d.endPeriod || 0);
          ends[+d.yearBase] = Math.max(ends[+d.yearBase] || 0, end);
        });
      });
      if (!names.length) return;
      names = names.map(function (x) { return { code: x.code, name: x.name, key: x.key }; }).sort(function (a, b) { return K_KEYS.indexOf(a.key) - K_KEYS.indexOf(b.key); });
      var ybs = Object.keys(ends).map(Number);
      // ค่า K ใช้ดัชนีปีฐาน 2530 — ถ้า API มีหลายปีฐานเลือก 2530 ก่อน
      var yb = ybs.indexOf(2530) >= 0 ? 2530 : (ybs.length ? Math.max.apply(null, ybs) : 2530);
      var e = ends[yb] || 0, ey = Math.floor(e / 100), em = e % 100;
      out.push({ type: t.type == null ? '' : t.type, yearBase: yb, end: ey && em ? (ey > 2400 ? ey - 543 : ey) + '-' + (em < 10 ? '0' : '') + em : '', names: names });
    });
    return out;
  }
  /** ผลรายเดือนจาก API → { 'YYYY-MM': { I: 123.4, … } } — หมวดซ้ำตัวย่อเดียวกันเลือกชื่อตรงทางการ/ระดับบนสุด */
  function kTpsoRows(json, fallbackMonth) {
    var out = {}, pick = {};
    kList(json).forEach(function (r) {
      if (!isPlainObj(r)) return;
      var nm = r.commodityNameTH != null ? r.commodityNameTH : (r.commodityName != null ? r.commodityName : r.name);
      var key = kTpsoKey(r.commodityCode != null ? r.commodityCode : r.code, nm);
      if (!key) return;
      var v = r.index != null ? r.index : (r.indexValue != null ? r.indexValue : r.value);
      var x = typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/,/g, ''));
      if (!isFinite(x) || x <= 0 || x >= 100000) return;
      var y = +(r.year || r.curYear || 0), m = +(r.month || r.curMonth || 0);
      var mo = y && m >= 1 && m <= 12 ? (y > 2400 ? y - 543 : y) + '-' + (m < 10 ? '0' : '') + m : fallbackMonth;
      if (!K_MONTH_RE.test(String(mo || ''))) return;
      var score = (kNorm(nm) === kNorm(K_INDEX[key]) ? 0 : 1000) + (+r.level || 9) * 10 + Math.min(9, Math.floor(String(nm || '').length / 10));
      var id = mo + '|' + key;
      if (pick[id] != null && pick[id] <= score) return;
      pick[id] = score;
      (out[mo] = out[mo] || {})[key] = Math.round(x * 10000) / 10000;
    });
    return out;
  }

  root.PTRules = {
    approvalOn: approvalOn, ACCESS_ROLES: ACCESS_ROLES, accessBy: accessBy, ACCESS_STATUS: ACCESS_STATUS, cleanAccessRequest: cleanAccessRequest, canDecideAccess: canDecideAccess,
    projectByCode: projectByCode, joinableProjects: joinableProjects, accessRequestEmail: accessRequestEmail, accessResultEmail: accessResultEmail, pageLink: pageLink,
    ROLES: ROLES, MEMBER_ROLES: MEMBER_ROLES, OWNER_ACTS: OWNER_ACTS, PERMS: PERMS, PERM_KEYS: PERM_KEYS,
    MAX_SEAT: MAX_SEAT, MAX_TITLE: MAX_TITLE, MAX_DETAIL: MAX_DETAIL, MAX_COMMENT: MAX_COMMENT, STEP_MODES: STEP_MODES, VOTE_STATUS: VOTE_STATUS, seatLabel: seatLabel, seatOf: seatOf, committeeSeats: committeeSeats, stepMode: stepMode,
    voters: voters, voteChair: voteChair, tally: tally, ballotOf: ballotOf, optionLabel: optionLabel,
    canVote: canVote, canOpenVote: canOpenVote, canCloseVote: canCloseVote, cleanVote: cleanVote, currentStep: currentStep,
    DEFAULT_ROLE_PERMS: DEFAULT_ROLE_PERMS, NOTIFY: NOTIFY, DEFAULT_NOTIFY: DEFAULT_NOTIFY,
    DEFAULT_WORKFLOWS: DEFAULT_WORKFLOWS, REQUIRED_TEMPLATE: REQUIRED_TEMPLATE, DUE_TYPES: DUE_TYPES,
    SUB_STATUS: SUB_STATUS, ACTIONS: ACTIONS,
    norm: norm, validEmail: validEmail, looksMistyped: looksMistyped, thaiKeysToEn: thaiKeysToEn,
    INSTALL_MAX: INSTALL_MAX, cleanInstallments: cleanInstallments, SIGN_KEYS: SIGN_KEYS, SIGN_SIZES: SIGN_SIZES, cleanSign: cleanSign, signSizeFor: signSizeFor, listHas: listHas, parseList: parseList, subNo: subNo,
    members: members, roleOf: roleOf, memberName: memberName, permsOf: permsOf, isOwner: isOwner, isCreator: isCreator, closedLocked: closedLocked, closedSince: closedSince, inactiveLocked: inactiveLocked, watermarkFor: watermarkFor, INACTIVE_OPTIONS: INACTIVE_OPTIONS, CLOSED_GRACE_OPTIONS: CLOSED_GRACE_OPTIONS, OUTSIDE_ROLES: OUTSIDE_ROLES,
    canView: canView, can: can, canCreateProject: canCreateProject,
    workflows: workflows, workflowFor: workflowFor, stepLabel: stepLabel, approversFor: approversFor, ownerActsAs: ownerActsAs,
    currentApprovers: currentApprovers, canDecide: canDecide, canComment: canComment, canResubmit: canResubmit, canCancel: canCancel,
    createSubmission: createSubmission, act: act, nextNo: nextNo,
    slaSettings: slaSettings, subSla: subSla,
    reqDueText: reqDueText, reqDueDate: reqDueDate, reqStatus: reqStatus,
    recipients: recipients, subEmail: subEmail, mailPlan: mailPlan, progressEmail: progressEmail, inviteEmail: inviteEmail, reminderEmail: reminderEmail,
    thaiDateTime: thaiDateTime, esc: esc, addDaysIso: addDaysIso, daysBetween: daysBetween,
    validIsoDate: validIsoDate, cleanMembers: cleanMembers, checkProject: checkProject,
    PUNCH_STATUS: PUNCH_STATUS, PUNCH_PRIORITY: PUNCH_PRIORITY, PUNCH_CATS: PUNCH_CATS, PUNCH_FILE_CATEGORY: PUNCH_FILE_CATEGORY, PUNCH_ACTS: PUNCH_ACTS,
    canPunchInspect: canPunchInspect, canPunchFix: canPunchFix, cleanPunch: cleanPunch, punchSummary: punchSummary, punchNeedsMe: punchNeedsMe, punchMail: punchMail, mentionsIn: mentionsIn, punchDigestPlan: punchDigestPlan, qcDigestPlan: qcDigestPlan,
    PLAN_FILE_CATEGORY: PLAN_FILE_CATEGORY, cleanPin: cleanPin,
    punchStats: punchStats, CHG_KINDS: CHG_KINDS, CHG_STATUS: CHG_STATUS, canEditContract: canEditContract, cleanChange: cleanChange, chgSummary: chgSummary,
    QC_ITEM: QC_ITEM, QC_STATUS: QC_STATUS, QC_RESULT: QC_RESULT, QC_FILE_CATEGORY: QC_FILE_CATEGORY, QC_TEMPLATES: QC_TEMPLATES, qcTemplate: qcTemplate, qcCount: qcCount, cleanInspection: cleanInspection, qcSummary: qcSummary, qcMail: qcMail, qcNeedsMe: qcNeedsMe, dailyText: dailyText, INCIDENT: INCIDENT, INCIDENT_ALERT: INCIDENT_ALERT, worseIncident: worseIncident, safeDays: safeDays, incidentLog: incidentLog, incidentRecipients: incidentRecipients, incidentMail: incidentMail, cleanAway: cleanAway, awayNow: awayNow, AWAY_MAX_DAYS: AWAY_MAX_DAYS, qcRequestTo: qcRequestTo, nudgeInfo: nudgeInfo, NUDGE_GAP_MS: NUDGE_GAP_MS, canAckDailyReq: canAckDailyReq, dailyReqSig: dailyReqSig, dailyReqState: dailyReqState, DAILY_REQ_STATE: DAILY_REQ_STATE, dailyReqAck: dailyReqAck, dailyReqNeedsMe: dailyReqNeedsMe, dailyReqMail: dailyReqMail, chgNeedsMe: chgNeedsMe, cleanQcTpl: cleanQcTpl, parseThaiDate: parseThaiDate, parsePunchPaste: parsePunchPaste, qualityRow: qualityRow, contractorScores: contractorScores,
    contractEnd: contractEnd, contractDuration: contractDuration, projectDays: projectDays, isTrue: isTrue,
    TRASH_DAYS: TRASH_DAYS, trashPurgeAt: trashPurgeAt, trashExpired: trashExpired, checkSettings: checkSettings,
    safeKey: safeKey, safeId: safeId, isPlainObj: isPlainObj, cleanEntries: cleanEntries, checkUpdate: checkUpdate,
    isDept: isDept, CHANNELS: CHANNELS, AUDIENCES: AUDIENCES, MEETING_STATUS: MEETING_STATUS, MAX_MSG: MAX_MSG,
    canReadChannel: canReadChannel, canPostChannel: canPostChannel, canSeeMeeting: canSeeMeeting, canCreateMeeting: canCreateMeeting,
    canEditMeeting: canEditMeeting, canToggleAction: canToggleAction, newMessage: newMessage, canDeleteMessage: canDeleteMessage,
    cleanMeeting: cleanMeeting, toggleAction: toggleAction, meetingWhen: meetingWhen, meetingEmail: meetingEmail, validLocalDT: validLocalDT,
    MEETING_MODES: MEETING_MODES, meetingMode: meetingMode, teamsLink: teamsLink, isTeamsLink: isTeamsLink, meetingIcs: meetingIcs,
    WEATHER: WEATHER, SUB_ATTACH: SUB_ATTACH, WORK_TYPES: WORK_TYPES, cleanSubForm: cleanSubForm, LIB_KINDS: LIB_KINDS, LIB_USE: LIB_USE, cleanDaily: cleanDaily, manpowerTotal: manpowerTotal, DAILY_KINDS: DAILY_KINDS, dailyKind: dailyKind, canWriteDaily: canWriteDaily, cleanWorkRows: cleanWorkRows, attendanceDates: attendanceDates, supDaily: supDaily, DAILY_PHOTO_CATEGORY: DAILY_PHOTO_CATEGORY, DAILY_DOC_CATEGORY: DAILY_DOC_CATEGORY, ownsDailyDoc: ownsDailyDoc, cleanLibrary: cleanLibrary, libraryFor: libraryFor,
    statusOf: statusOf, dailyReportEmail: dailyReportEmail, weeklyReportEmail: weeklyReportEmail, weeklyPhotos: weeklyPhotos, dropInline: dropInline, inlineToSrc: inlineToSrc, WEEKLY_PHOTOS: WEEKLY_PHOTOS, monthlyReportEmail: monthlyReportEmail, reportRecipients: reportRecipients,
    canSeeDaily: canSeeDaily, canSeeDailyRec: canSeeDailyRec, canSeeLibrary: canSeeLibrary, projectActive: projectActive, WEEKDAYS: WEEKDAYS, jobSettings: jobSettings, dueJobs: dueJobs,
    sheetGeom: sheetGeom, sheetHtml: sheetHtml,
    LIB_AUDIENCE: LIB_AUDIENCE, libAudience: libAudience, canManageLibrary: canManageLibrary, canUseStaffForms: canUseStaffForms, DEPT_FILE_CATEGORY: DEPT_FILE_CATEGORY, canSeeFileRec: canSeeFileRec,
    PROFILE_PHOTO_MAX: PROFILE_PHOTO_MAX, validProfilePhoto: validProfilePhoto, cleanProfile: cleanProfile, canEditProfile: canEditProfile, profileScope: profileScope, inProfileScope: inProfileScope,
    TEAM_FILE_CATEGORY: TEAM_FILE_CATEGORY, TEAM_ROLES: TEAM_ROLES, TEAM_TIERS: TEAM_TIERS, TEAM_MAX: TEAM_MAX, teamOf: teamOf, supervisorsOf: supervisorsOf, teamRights: teamRights,
    canEditTeam: canEditTeam, cleanTeam: cleanTeam, teamDiffAllowed: teamDiffAllowed, teamRaw: teamRaw,
    dueProjects: dueProjects, isCustomMail: isCustomMail, cleanProjectMailRules: cleanProjectMailRules, PROJECT_MAIL_KINDS: PROJECT_MAIL_KINDS, ganttHtml: ganttHtml,
    mailRules: mailRules, cleanMailRules: cleanMailRules, MAIL_KINDS: MAIL_KINDS, MAIL_TO: MAIL_TO, MAIL_TO_KINDS: MAIL_TO_KINDS, DAILY_PARTS: DAILY_PARTS, scheduleText: scheduleText, progressHtml: progressHtml,
    prevMonth: prevMonth, monthEnd: monthEnd, reminderPlan: reminderPlan, dailyPlan: dailyPlan, weeklyPlan: weeklyPlan, monthRow: monthRow, monthlyPlan: monthlyPlan,
    K_INDEX: K_INDEX, K_KEYS: K_KEYS, K_CATS: K_CATS, K_ORG: K_ORG, K_FORMULAS: K_FORMULAS, K_BY_ID: K_BY_ID, K_NONE: K_NONE, K_MEASURES: K_MEASURES, K_BASE_RULES: K_BASE_RULES,
    K_BASIS: K_BASIS, K_CLAIM_DAYS: K_CLAIM_DAYS, K_INST_MAX: K_INST_MAX, K_MONTH_RE: K_MONTH_RE,
    k3: k3, kFormulaText: kFormulaText, kRatio: kRatio, kCalc: kCalc, kMoney: kMoney, kComp: kComp, kThreshold: kThreshold, kBase: kBase, kClaimBy: kClaimBy, kMonthTh: kMonthTh,
    canK: canK, kSuggest: kSuggest, cleanK: cleanK, cleanKIndex: cleanKIndex, cleanKIndexRow: cleanKIndexRow,
    K_TPSO_URL: K_TPSO_URL, kTpsoKey: kTpsoKey, kTpsoPlan: kTpsoPlan, kTpsoRows: kTpsoRows,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
