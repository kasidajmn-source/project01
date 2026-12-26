// 1.0.34 ค้นหาทั้งระบบ (Ctrl+K / ⌘K หรือปุ่มค้นหา) — โครงการ เรื่องขออนุมัติ เอกสาร รายการ BOQ รายงานประจำวัน การประชุม แบบฟอร์ม และหน้าต่าง ๆ
// ค้นจากข้อมูลที่ผู้ใช้เห็นได้อยู่แล้วในเครื่อง (ตามสิทธิ์) ไม่ส่งคำค้นออกนอกเครื่อง
import { store } from './store.js';
import { starredIds, isStarred, toggleStar } from './stars.js';
import { conf, saveConf, privateStore } from './config.js';
import { applyTheme } from './theme.js';
import { esc, icon, fmt } from './ui.js';

const R = globalThis.PTRules;
const MAX_PER_GROUP = 6;
let open = null;
let renderHelpRef = null;
// 1.0.35 โหลดคู่มือเมื่อเปิดหน้าต่างค้นหาครั้งแรก (ไม่โหลดตั้งแต่เปิดเว็บ)
const loadHelp = () => (renderHelpRef ? Promise.resolve() : import('./views/help.js').then((m) => { renderHelpRef = m.renderHelp; }));

/** คำค้น → คำย่อย (ไม่สนตัวพิมพ์เล็กใหญ่ · ช่องว่างหลายช่อง) */
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const terms = (q) => norm(q).split(' ').filter(Boolean);

/** ไฮไลต์คำที่ตรง (escape ก่อนเสมอ) */
function mark(text, ts) {
  const src = String(text || '');
  if (!ts.length) return esc(src);
  const low = src.toLowerCase();
  const hits = [];
  for (const t of ts) {
    let i = low.indexOf(t);
    while (i >= 0 && hits.length < 40) { hits.push([i, i + t.length]); i = low.indexOf(t, i + t.length); }
  }
  if (!hits.length) return esc(src);
  hits.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const h of hits) { const l = merged[merged.length - 1]; if (l && h[0] <= l[1]) l[1] = Math.max(l[1], h[1]); else merged.push([...h]); }
  let out = '', pos = 0;
  for (const [a, b] of merged) { out += esc(src.slice(pos, a)) + `<mark>${esc(src.slice(a, b))}</mark>`; pos = b; }
  return out + esc(src.slice(pos));
}

/** ตัดข้อความยาวให้เห็นช่วงที่มีคำค้น */
function snippet(text, ts, n = 90) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const i = ts.length ? Math.max(0, s.toLowerCase().indexOf(ts[0])) : 0;
  const a = Math.max(0, i - 30);
  return `${a ? '…' : ''}${s.slice(a, a + n)}${a + n < s.length ? '…' : ''}`;
}

const pages = () => [
  ['หน้าหลัก', '#/', 'home', 'ภาพรวมโครงการ dashboard'],
  ['งานของฉัน', '#/inbox', 'inbox', 'เรื่องรอพิจารณา inbox'],
  ['โครงการทั้งหมด', '#/projects', 'grid', 'projects'],
  ['สนทนา', '#/chat', 'message', 'แชท chat ห้องแผนก'],
  ['การประชุม', '#/meetings', 'calendar', 'นัดประชุม meeting'],
  ['ปฏิทินงาน', '#/calendar', 'calendar', 'ปฏิทิน calendar กำหนดส่ง ครบกำหนด วันสำคัญ งวดงาน สิ้นสุดสัญญา'],
  ['สรุปผู้บริหาร', '#/summary', 'chart', 'รายงานผู้บริหาร summary'],
  ['แบบฟอร์มและระเบียบ', '#/library', 'clipboard', 'แบบฟอร์ม ระเบียบ forms'],
  ['ตั้งค่า', '#/settings', 'sliders', 'settings บัญชี ธีม การเชื่อมต่อ'],
  ['คู่มือการใช้งาน', '#/help', 'book', 'help วิธีใช้'],
  ...(store.me.isAdmin && store.mode === 'gas' ? [['ตรวจความปลอดภัยและสถานะระบบ', '#/security', 'shield', 'security audit บันทึก ผู้ใช้ สถานะระบบ health โควตาอีเมล สำรองข้อมูล ตัวตั้งเวลา']] : []),
  ...(store.me.canCreate ? [['สร้างโครงการใหม่', '#/projects', 'plus', 'new project เพิ่มโครงการ', 'newProject']] : []),
];

/** 1.0.37 คำสั่ง (แบบเมนูคำสั่งของ Linear) — ทำได้ทันทีจากหน้าต่างค้นหา · ตามหน้าที่เปิดอยู่ขึ้นก่อน */
function commands() {
  const out = [];
  const enc = encodeURIComponent;
  const m = /^#\/p\/([^/?]+)/.exec(location.hash || '');
  const p = m && !store.legacy ? store.project(decodeURIComponent(m[1])) : null;
  const today = store.thaiNow().date;
  if (p && store.canView(p)) {
    const code = p.code || p.name;
    if (store.canWriteDaily(p, '')) out.push(['บันทึกรายงานประจำวันของวันนี้', `${code} · ${fmt.date(today)}`, 'clipboard', `#/p/${enc(p.id)}/daily/${today}/edit`]);
    if (store.can(p, 'recordProgress')) out.push(['บันทึกความคืบหน้า', code, 'chart', `#/p/${enc(p.id)}/updates/new`]);
    if (store.can(p, 'submit')) out.push(['ส่งเรื่องขออนุมัติ / แจ้งปัญหา', code, 'send', `#/p/${enc(p.id)}/subs/new`]);
    // 1.0.46 แจ้งเหตุด่วน (บันทึกลงรายงานประจำวันวันนี้ + อีเมลทันที) — อยู่ก่อนแบบส่งเรื่องให้พิจารณา
    // (แบบเดิม — ส่งเป็นเรื่องแจ้งปัญหาให้พิจารณา — ใช้เมื่อแจ้งเหตุด่วนไม่ได้ เช่น ไม่มีสิทธิ์บันทึกรายงานประจำวัน)
    const quickInc = !store.legacy && p.status !== 'done' && p.status !== 'cancelled' && (store.canWriteDaily(p, '') || store.canWriteDaily(p, 'contractor'));
    if (quickInc) out.push(['แจ้งเหตุด้านความปลอดภัย (ด่วน)', `${code} · บันทึกลงรายงานวันนี้ อีเมลทันที · incident อุบัติเหตุ บาดเจ็บ`, 'alert', '', `inc:${p.id}`]);
    else if (store.can(p, 'submit')) out.push(['แจ้งเหตุ/อุบัติเหตุ (ด่วน)', `${code} · แจ้งผู้ควบคุมงานทันทีพร้อมแบบรายงานเหตุ`, 'alert', `#/p/${enc(p.id)}/subs/new?tpl=incident`]);
    // 1.0.38 QR โค้ดของโครงการ
    out.push(['QR โค้ดของโครงการนี้', `${code} · ติดหน้างานให้ทีมสแกน`, 'grid', '', `qr:${p.id}`]);
    // 1.0.37 รายการแก้ไขงาน
    if (store.punchSupported() && store.canPunchInspect(p.id)) out.push(['เพิ่มรายการแก้ไขงาน (Punch list)', code, 'flag', `#/p/${enc(p.id)}/punch/new`]);
    else if (store.punchSupported() && store.canPunchFix(p.id)) out.push(['รายการแก้ไขงานที่ต้องแก้', code, 'flag', `#/p/${enc(p.id)}/punch`]);
    // 1.0.39 แบบตรวจงาน · ทะเบียนแก้ไขสัญญา
    if (store.qcSupported() && store.canPunchInspect(p.id)) out.push(['เริ่มตรวจงาน (แบบตรวจงาน QC)', `${code} · เลือกแม่แบบรายการตรวจ`, 'check', `#/p/${enc(p.id)}/qc/new`]);
    if (store.chgSupported() && store.canEditContract(p.id)) out.push(['บันทึกงานเพิ่ม-ลด / ขยายเวลา', `${code} · ทะเบียนแก้ไขสัญญา`, 'edit', `#/p/${enc(p.id)}/changes/new`]);
    out.push([isStarred(p.id) ? 'เอาดาวออกจากโครงการนี้' : 'ติดดาวโครงการนี้', code, 'star', '', `star:${p.id}`]);
  }
  out.push(['คัดลอกลิงก์ของหน้านี้', 'ส่งให้สมาชิกทาง LINE / Teams', 'copy', '', 'copylink']);
  const dark = document.documentElement.dataset.theme === 'dark';
  out.push([dark ? 'เปลี่ยนเป็นโหมดสว่าง' : 'เปลี่ยนเป็นโหมดมืด', 'ธีม', dark ? 'sun' : 'moon', '', 'theme']);
  if (store.cloud) out.push(['ดึงข้อมูลล่าสุด', store.backendLabel || '', 'refresh', '', 'refresh']);
  out.push(['คีย์ลัดทั้งหมด', 'กด ? ได้ทุกหน้า', 'help', '', 'keys']);
  return out.map(([title, sub, ic, go, cmd]) => ({ g: 'cmd', ic, title, sub, hay: norm(`${title} ${sub} คำสั่ง command`), go: go || '', cmd: cmd || '' }));
}

/** สร้างดัชนีจากข้อมูลที่เห็นได้ (สร้างใหม่ทุกครั้งที่เปิด — ข้อมูลอาจเปลี่ยน) */
function buildIndex() {
  const ps = store.visibleProjects();
  const pname = Object.fromEntries(ps.map((p) => [p.id, p.code || p.name]));
  const enc = encodeURIComponent;
  const out = [];
  out.push(...commands());
  for (const [t, h, ic, extra, act] of pages()) out.push({ g: 'page', ic, title: t, sub: '', hay: norm(`${t} ${extra}`), go: h, act });
  const stars = new Set(starredIds()); // 1.0.35 โครงการที่ติดดาวขึ้นก่อน
  for (const p of ps) {
    out.push({ g: 'project', ic: stars.has(p.id) ? 'star' : 'grid', title: p.name, sub: [p.code, p.contractor, p.status === 'closed' ? 'ปิดแล้ว' : ''].filter(Boolean).join(' · '),
      hay: norm(`${p.name} ${p.code} ${p.contractor} ${p.contractNo} ${p.location} ${p.type} ${(p.tags || []).join(' ')}`), go: `#/p/${enc(p.id)}`, boost: (p.status === 'closed' ? 0 : 1) + (stars.has(p.id) ? 1.5 : 0) });
    for (const s of store.subsOf(p.id)) {
      out.push({ g: 'sub', ic: 'send', title: `${R.subNo(s)} ${s.title}`, sub: `${pname[p.id]} · ${s.category || ''} · ${s.status === 'pending' ? 'รอพิจารณา' : s.status === 'approved' ? 'อนุมัติแล้ว' : s.status === 'rejected' ? 'ตีกลับ' : 'ยกเลิก'}`,
        more: s.detail || '', hay: norm(`${R.subNo(s)} ${s.no} ${s.title} ${s.category} ${s.detail || ''} ${s.submittedByName || ''} ${pname[p.id]}`), go: `#/p/${enc(p.id)}/subs/${enc(s.id)}`, at: s.submittedAt, boost: s.status === 'pending' ? 1 : 0 });
    }
    for (const f of store.docsOf(p.id)) {
      out.push({ g: 'file', ic: /^image\//.test(f.mime || '') ? 'image' : 'file', title: f.name, sub: `${pname[p.id]} · ${f.category || 'อื่นๆ'}${f.uploadedAt ? ` · ${fmt.date(String(f.uploadedAt).slice(0, 10))}` : ''}`,
        more: f.note || '', hay: norm(`${f.name} ${f.note || ''} ${f.category || ''} ${pname[p.id]}`), go: `#/p/${enc(p.id)}/docs/${enc(f.category || 'อื่นๆ')}`, file: f, at: f.uploadedAt });
    }
    for (const b of store.boqOf(p.id)) {
      if (!b.desc) continue;
      out.push({ g: 'boq', ic: 'list', title: `${b.no ? `${b.no} ` : ''}${b.desc}`, sub: `${pname[p.id]}${b.group ? ` · ${b.group}` : ''}${b.qty ? ` · ${fmt.num(b.qty)} ${b.unit || ''}` : ''}`,
        hay: norm(`${b.no} ${b.desc} ${b.group || ''} ${b.unit || ''} ${pname[p.id]}`), go: `#/p/${enc(p.id)}/boq` });
    }
    for (const d of store.dailyOf(p.id, '*')) {
      // 1.0.43 งานที่ทำเป็นข้อความ (เดิมคิดว่าเป็นรายการ — ค้นงานในรายงานไม่เจอ) + แถวงานตาม BOQ + คำขอทำงานวันถัดไป
      const txt = [d.location, typeof d.work === 'string' ? d.work : '', (d.rows || []).map((w) => w && (w.w || w.desc || '')).join(' '), (d.request || []).map((r) => r && r.work).join(' '), d.problems, d.solutions, d.note, d.instructions, d.safety, R.INCIDENT?.[d.incident] || ''].filter((x) => typeof x === 'string' && x.trim()).join(' · ');
      const con = R.dailyKind(d) === 'contractor';
      out.push({ g: 'daily', ic: 'calendar', title: `${con ? 'Daily Report ผู้รับจ้าง' : 'รายงานประจำวัน'} ${fmt.date(d.date)}`, sub: `${pname[p.id]}${txt ? ` · ${txt}` : ''}`, rawSub: txt,
        hay: norm(`${d.date} ${fmt.date(d.date)} ${txt} ${pname[p.id]}`), go: `#/p/${enc(p.id)}/daily/${con ? 'c/' : ''}${enc(d.date)}`, at: d.date });
    }
  }
  // 1.0.38 รายการแก้ไขงาน (ที่โหลดไว้แล้ว: แท็บที่เคยเปิด + งานของฉัน)
  const seenP = new Set();
  const pushPunch = (r) => {
    if (!r || seenP.has(r.id) || !pname[r.projectId]) return;
    seenP.add(r.id);
    out.push({ g: 'punch', ic: 'pin', title: `#${r.no} ${r.title}`, sub: [pname[r.projectId], r.location, R.PUNCH_STATUS[r.status]].filter(Boolean).join(' · '),
      more: r.note || '', hay: norm(`#${r.no} ${r.title} ${r.location || ''} ${r.cat || ''} ${r.assignee || ''} ${r.note || ''} ${pname[r.projectId]}`), go: `#/p/${enc(r.projectId)}/punch/${enc(r.id)}`, at: r.updatedAt, boost: r.status === 'closed' ? 0 : 0.5 });
  };
  for (const list of store.punchCache.values()) list.forEach(pushPunch);
  if (store._pmine?.who === store.me?.email) store._pmine.items.forEach(pushPunch);
  // 1.0.39 แบบตรวจงาน และทะเบียนแก้ไขสัญญา (ที่โหลดไว้แล้ว)
  for (const list of store.qcCache.values()) for (const r of list) {
    if (!pname[r.projectId]) continue;
    out.push({ g: 'qc', ic: 'check', title: `QC-${String(r.no).padStart(3, '0')} ${r.title}`, sub: [pname[r.projectId], r.location, r.status === 'done' ? R.QC_RESULT[r.result] : (R.QC_STATUS[r.status] || '')].filter(Boolean).join(' · '),
      more: r.note || '', hay: norm(`QC-${String(r.no).padStart(3, '0')} qc ${r.title} ${r.location || ''} ${(r.items || []).map((i) => i.t).join(' ')} ${pname[r.projectId]}`), go: `#/p/${enc(r.projectId)}/qc/${enc(r.id)}`, at: r.updatedAt });
  }
  for (const list of store.chgCache.values()) for (const r of list) {
    if (!pname[r.projectId]) continue;
    out.push({ g: 'chg', ic: 'edit', title: `แก้ไขที่ ${r.no} ${r.title}`, sub: [pname[r.projectId], R.CHG_KINDS[r.kind], R.CHG_STATUS[r.status]].filter(Boolean).join(' · '),
      more: r.reason || '', hay: norm(`แก้ไขสัญญา ${r.title} ${r.ref || ''} ${r.reason || ''} ${R.CHG_KINDS[r.kind] || ''} ${pname[r.projectId]}`), go: `#/p/${enc(r.projectId)}/changes/${enc(r.id)}`, at: r.updatedAt });
  }
  for (const m of store.meetingsVisible()) {
    out.push({ g: 'meeting', ic: 'calendar', title: m.title, sub: `${m.startAt ? fmt.date(String(m.startAt).slice(0, 10)) : ''}${m.projectId && pname[m.projectId] ? ` · ${pname[m.projectId]}` : ' · แผนก'}${m.place ? ` · ${m.place}` : ''}`,
      more: m.agenda || '', hay: norm(`${m.title} ${m.place || ''} ${m.agenda || ''} ${pname[m.projectId] || ''}`), go: `#/meetings/${enc(m.id)}`, at: m.startAt });
  }
  // 1.0.35 หัวข้อในคู่มือ (สร้างหน้าคู่มือในหน่วยความจำ แล้วเก็บหัวข้อ/รายการ)
  try {
    const box = document.createElement('div');
    renderHelpRef?.(box);
    const seen = new Set();
    for (const li of box.querySelectorAll('li, details > summary h2, .panel-head h2, h3')) {
      const text = li.textContent.replace(/\s+/g, ' ').trim();
      if (!text || text.length < 6 || seen.has(text)) continue;
      seen.add(text);
      const b = li.tagName === 'LI' ? li.querySelector('b')?.textContent.trim() : '';
      const title = b || (text.length > 70 ? `${text.slice(0, 70)}…` : text);
      out.push({ g: 'help', ic: 'book', title, sub: b ? text.slice(b.length).replace(/^[\s—:–-]+/, '') : '', more: text, hay: norm(text), go: '#/help', helpText: text.slice(0, 40) });
    }
  } catch { /* คู่มือแสดงไม่ได้ — ข้าม */ }
  for (const it of store.libraryItems()) {
    out.push({ g: 'library', ic: 'clipboard', title: it.title, sub: [R.LIB_KINDS[it.kind] || '', it.version ? `ฉบับ ${it.version}` : ''].filter(Boolean).join(' · '),
      hay: norm(`${it.title} ${it.category || ''} ${it.workType || ''} ${it.note || ''}`), go: '#/library' });
  }
  return out;
}

const GROUPS = { cmd: 'คำสั่ง', page: 'หน้า', project: 'โครงการ', sub: 'เรื่องขออนุมัติ', punch: 'รายการแก้ไขงาน', qc: 'แบบตรวจงาน', chg: 'แก้ไขสัญญา', file: 'เอกสาร', daily: 'รายงานประจำวัน', boq: 'รายการ BOQ', meeting: 'การประชุม', library: 'แบบฟอร์มและระเบียบ', help: 'คู่มือการใช้งาน' };
const ORDER = ['cmd', 'page', 'project', 'sub', 'punch', 'qc', 'chg', 'file', 'daily', 'boq', 'meeting', 'library', 'help'];

function search(index, q) {
  const ts = terms(q);
  if (!ts.length) return { ts, groups: [] };
  const hits = index.filter((x) => ts.every((t) => x.hay.includes(t)));
  const score = (x) => {
    const tl = norm(x.title);
    return (tl.startsWith(ts[0]) ? 4 : tl.includes(ts[0]) ? 2 : 0) + (x.boost || 0);
  };
  const groups = ORDER.map((g) => {
    const list = hits.filter((x) => x.g === g).sort((a, b) => score(b) - score(a) || String(b.at || '').localeCompare(String(a.at || '')));
    return { g, label: GROUPS[g], total: list.length, list: list.slice(0, g === 'page' ? 4 : MAX_PER_GROUP) };
  }).filter((x) => x.list.length);
  return { ts, groups };
}

/** หน้าที่เปิดล่าสุด (ไว้แสดงตอนยังไม่พิมพ์) */
const RECENT_KEY = 'pt-search-recent';
export function recent() { try { return JSON.parse(privateStore()?.getItem(RECENT_KEY) || '[]').slice(0, 6); } catch { return []; } }
const TAB_LABEL = { overview: 'ภาพรวม', boq: 'BOQ และแผนงาน', updates: 'บันทึกความคืบหน้า', daily: 'รายงานประจำวัน', subs: 'เรื่องขออนุมัติ', docs: 'เอกสาร', chat: 'สนทนาและประชุม', members: 'สมาชิกและสิทธิ์', settings: 'ตั้งค่าโครงการ', k: 'ค่า K', team: 'ทีมงาน' };
const TAB_IC = { overview: 'grid', boq: 'list', updates: 'chart', daily: 'calendar', subs: 'send', docs: 'folder', chat: 'message', members: 'users', settings: 'sliders', k: 'chart', team: 'users' };
/** 1.0.34 จำหน้าในโครงการที่เปิด (แสดงเป็น "เปิดล่าสุด" ในหน้าหลักและการค้นหา) */
export function rememberVisit(hash) {
  const m = /^#\/p\/([^/?]+)(?:\/([^/?]+))?(?:\/([^/?]+))?/.exec(hash || '');
  if (!m) return;
  const p = store.project(decodeURIComponent(m[1]));
  if (!p || !store.canView(p)) return;
  const tab = m[2] || 'overview';
  if (/new|edit/.test(m[3] || '') || /\/edit/.test(hash)) return;
  let title = `${p.code || p.name} · ${TAB_LABEL[tab] || tab}`;
  if (tab === 'subs' && m[3]) { const sb = store.sub(decodeURIComponent(m[3])); if (sb) title = `${p.code || p.name} · ${R.subNo(sb)} ${sb.title}`; }
  if (tab === 'daily' && /^\d{4}-\d{2}-\d{2}$/.test(m[3] || '')) title = `${p.code || p.name} · รายงานประจำวัน ${fmt.date(m[3])}`;
  remember({ title, sub: p.name, go: hash.split('?')[0], ic: TAB_IC[tab] || 'grid' });
}
function remember(x) {
  try {
    const list = recent().filter((r) => r.go !== x.go);
    if (x.act || x.helpText) return;
    list.unshift({ title: x.title, sub: x.sub || '', go: x.go, ic: x.ic });
    privateStore()?.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
  } catch { /* ignore */ }
}

export function openSearch(initial = '') {
  if (open) { open.input.focus(); open.input.select(); return; }
  let index = buildIndex();
  if (store.punchSupported() && !store._pmine) store.punchMine().catch(() => {}); // 1.0.38 ให้ครั้งถัดไปค้นรายการแก้ไขงานของฉันได้
  const needHelp = !renderHelpRef;
  const root = document.getElementById('overlay-root') || document.body;
  const wrap = document.createElement('div');
  wrap.className = 'srch-wrap';
  wrap.innerHTML = `<div class="srch" role="dialog" aria-modal="true" aria-label="ค้นหาทั้งระบบ">
    <div class="srch-bar">${icon('search')}<input type="search" class="srch-in" placeholder="ค้นหาโครงการ เรื่อง เอกสาร BOQ รายงาน ประชุม…" aria-label="ค้นหาทั้งระบบ" aria-controls="srch-list" aria-autocomplete="list" autocomplete="off" spellcheck="false" value="${esc(initial)}">
      <kbd class="srch-esc">Esc</kbd></div>
    <div class="srch-list" id="srch-list" role="listbox" aria-label="ผลการค้นหา"></div>
    <footer class="srch-foot"><span><kbd>↑</kbd><kbd>↓</kbd> เลือก</span><span><kbd>Enter</kbd> เปิด</span><span>ค้นจากข้อมูลที่คุณเห็นได้ในเครื่องนี้</span></footer>
  </div>`;
  root.appendChild(wrap);
  document.body.classList.add('has-modal');
  const input = wrap.querySelector('.srch-in');
  const list = wrap.querySelector('.srch-list');
  const prevFocus = document.activeElement;
  let items = [];
  let sel = 0;

  // 1.0.43 เปลี่ยนหน้าด้วยวิธีอื่น (ปุ่มย้อนกลับ/ลิงก์) ขณะเปิดค้นหา → ปิดหน้าต่างค้นหา (เดิมค้างบังหน้าใหม่)
  const onNav = () => close();
  const close = () => {
    window.removeEventListener('hashchange', onNav);
    wrap.remove();
    if (!document.querySelector('.modal-wrap')) document.body.classList.remove('has-modal');
    open = null;
    prevFocus?.focus?.();
  };
  window.addEventListener('hashchange', onNav);
  const go = async (x) => {
    if (!x) return;
    if (x.g !== 'cmd') remember(x); // คำสั่งขึ้นกับหน้าที่เปิด — ไม่เก็บเป็น "เปิดล่าสุด"
    close();
    if (x.cmd) { await runCommand(x.cmd); if (!x.go) return; }
    if (x.go && location.hash !== x.go) location.hash = x.go;
    if (x.act === 'newProject') { const { openProjectForm } = await import('./views/project-form.js'); setTimeout(() => openProjectForm(), 120); return; }
    if (x.helpText) {
      // เลื่อนไปหัวข้อนั้นในหน้าคู่มือ (เปิดส่วนที่พับไว้) และไฮไลต์สักครู่
      setTimeout(() => {
        const hit = [...document.querySelectorAll('#view li, #view h2, #view h3')].find((n) => n.textContent.replace(/\s+/g, ' ').trim().startsWith(x.helpText));
        if (!hit) return;
        const det = hit.closest('details'); if (det) det.open = true;
        hit.scrollIntoView({ block: 'center' });
        hit.classList.add('help-hit'); setTimeout(() => hit.classList.remove('help-hit'), 2400);
      }, 200);
      return;
    }
    if (x.file) {
      // เปิดตัวอย่างไฟล์หลังหน้าเอกสารแสดงแล้ว
      const { preview } = await import('./views/tab-docs.js');
      setTimeout(() => preview(x.file), 120);
    }
  };
  const paint = () => {
    const q = input.value;
    const ts = terms(q);
    let html = '';
    items = [];
    if (!ts.length) {
      const cmds = index.filter((x) => x.g === 'cmd').slice(0, 9);
      if (cmds.length) {
        html += `<div class="srch-g" role="presentation">คำสั่ง</div>`;
        for (const c of cmds) { items.push(c); html += row(c, items.length - 1, []); }
      }
      const rec = recent();
      if (rec.length) {
        html += `<div class="srch-g" role="presentation">เปิดล่าสุด</div>`;
        for (const r of rec) { items.push(r); html += row(r, items.length - 1, []); }
      }
      html += `<p class="srch-hint">${icon('search')}พิมพ์บางส่วนของชื่อ รหัสโครงการ เลขที่เรื่อง (เช่น #005) ชื่อไฟล์ รายการ BOQ หรือวันที่ — พิมพ์หลายคำเพื่อให้แคบลง</p>`;
    } else {
      const res = search(index, q);
      if (!res.groups.length) html = `<p class="srch-empty">ไม่พบ "${esc(q.trim())}" — ลองคำที่สั้นลง หรือสะกดแบบอื่น</p>`;
      for (const g of res.groups) {
        html += `<div class="srch-g" role="presentation">${esc(g.label)}${g.total > g.list.length ? ` <small>แสดง ${g.list.length} จาก ${g.total}</small>` : ''}</div>`;
        for (const x of g.list) { items.push(x); html += row(x, items.length - 1, res.ts); }
      }
    }
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.innerHTML = html;
    highlight();
  };
  const row = (x, i, ts) => {
    // คำที่ตรงอยู่ในรายละเอียด (ไม่อยู่ในชื่อ) → แสดงข้อความช่วงนั้นด้วย
    const seen = norm(`${x.title} ${x.sub || ''}`);
    const extra = x.more && ts.some((t) => !seen.includes(t) && norm(x.more).includes(t)) ? `<small class="srch-more">${mark(snippet(x.more, ts.filter((t) => norm(x.more).includes(t))), ts)}</small>` : '';
    return `<a class="srch-it" role="option" id="srch-${i}" data-i="${i}" href="${esc(x.go)}" aria-selected="false">${icon(x.ic || 'search')}<span><b>${mark(x.title, ts)}</b>${x.sub ? `<small>${mark(snippet(x.sub, ts), ts)}</small>` : ''}${extra}</span></a>`;
  };
  const highlight = () => {
    list.querySelectorAll('.srch-it').forEach((a) => { const on = +a.dataset.i === sel; a.classList.toggle('is-sel', on); a.setAttribute('aria-selected', on); });
    const cur = list.querySelector(`#srch-${sel}`);
    input.setAttribute('aria-activedescendant', cur ? cur.id : '');
    cur?.scrollIntoView({ block: 'nearest' });
  };
  let t = 0;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { sel = 0; paint(); }, 60); });
  // คู่มือมาทีหลัง → ใส่หัวข้อคู่มือในผลค้นหา (คงคำที่พิมพ์และตำแหน่งที่เลือกไว้)
  if (needHelp) loadHelp().then(() => { if (open && wrap.isConnected) { index = buildIndex(); paint(); } }).catch(() => {});
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); highlight(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); highlight(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') e.preventDefault(); // โฟกัสอยู่ในหน้าต่างค้นหา
  });
  list.addEventListener('click', (e) => {
    const a = e.target.closest('.srch-it');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    go(items[+a.dataset.i]);
  });
  list.addEventListener('mousemove', (e) => { const a = e.target.closest('.srch-it'); if (a && +a.dataset.i !== sel) { sel = +a.dataset.i; highlight(); } });
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  open = { input, close };
  paint();
  input.focus(); input.select();
  requestAnimationFrame(() => wrap.classList.add('in'));
}

export function closeSearch() { open?.close(); }

/** 1.0.34 คีย์ลัดทั้งหมด (กด ? ที่หน้าใดก็ได้) */
/** 1.0.37 ทำคำสั่งจากหน้าต่างค้นหา */
async function runCommand(cmd) {
  const { toast, copyPageLink } = await import('./ui.js');
  if (cmd.startsWith('star:')) {
    const id = cmd.slice(5);
    const on = toggleStar(id);
    document.querySelector('.ph-star')?.setAttribute('aria-pressed', String(on));
    toast(on ? 'ติดดาวแล้ว' : 'เอาดาวออกแล้ว', 'info', 2400);
  } else if (cmd.startsWith('inc:')) {
    const p = store.project(cmd.slice(4));
    if (p) { const m = await import('./views/incident.js'); setTimeout(() => m.openIncident(p, { onDone: (saved) => { const c = (saved ? saved.kind : (store.canWriteDaily(p, '') ? '' : 'contractor')) === 'contractor' ? '/c' : ''; location.hash = `#/p/${encodeURIComponent(p.id)}/daily${c}${saved ? `/${saved.date}` : ''}`; } }), 150); }
  } else if (cmd.startsWith('qr:')) {
    const p = store.project(cmd.slice(3));
    if (p) (await import('./qr.js')).openProjectQr(p).catch((e) => toast(e.message, 'bad'));
  } else if (cmd === 'copylink') {
    await copyPageLink(location.hash || '#/', 'หน้านี้');
  } else if (cmd === 'theme') {
    conf.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    saveConf(); applyTheme();
    toast(conf.theme === 'dark' ? 'โหมดมืด' : 'โหมดสว่าง', 'info', 1800);
  } else if (cmd === 'refresh') {
    toast('กำลังดึงข้อมูลล่าสุด…', 'info', 1800);
    try { await store.refresh(); window.dispatchEvent(new Event('pt:refreshed')); toast('ดึงข้อมูลล่าสุดแล้ว'); } catch (e) { toast(e.message, 'bad', 6000); }
  } else if (cmd === 'keys') {
    showKeys();
  }
}

async function showKeys() {
  const { openModal } = await import('./ui.js');
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const K = (...k) => k.map((x) => `<kbd>${esc(x)}</kbd>`).join(' + ');
  const rows = [
    [K(mac ? '⌘' : 'Ctrl', 'K'), 'ค้นหาทั้งระบบ (โครงการ เรื่อง เอกสาร BOQ รายงาน ประชุม)'],
    [K('/'), 'ค้นหาทั้งระบบ (เมื่อไม่ได้พิมพ์อยู่ในช่องกรอก)'],
    [`${K('↑')} ${K('↓')} ${K('Enter')}`, 'เลือกและเปิดผลการค้นหา'],
    [K('Esc'), 'ปิดหน้าต่าง/การค้นหา'],
    [K('Tab'), 'ไปยังปุ่มหรือช่องถัดไป · ครั้งแรกในหน้า: "ข้ามไปยังเนื้อหา"'],
    [K('Enter'), 'ส่งข้อความในห้องสนทนา'],
    [K('Shift', 'Enter'), 'ขึ้นบรรทัดใหม่ในห้องสนทนา'],
    [K(mac ? '⌘' : 'Ctrl', 'Z'), 'ย้อนเส้นที่วาดล่าสุด (มาร์คบนรูป/ลายเซ็น)'],
    [`${K('G')} แล้ว ${K('H')}`, 'ไปหน้าหลัก · G แล้ว I = งานของฉัน · P = โครงการ · C = สนทนา · M = ประชุม · D = ปฏิทินงาน · L = แบบฟอร์มและระเบียบ · S = ตั้งค่า'],
    [K('C'), 'สร้างรายการใหม่ของหน้านี้ — รายงานประจำวันของวันนี้ · รายการแก้ไขงาน · เรื่องขออนุมัติ · บันทึกความคืบหน้า · โครงการ/ประชุม'],
    [`${K('J')} ${K('K')}`, 'เลื่อนไปรายการถัดไป/ก่อนหน้า (โครงการ เรื่องขออนุมัติ รายการแก้ไขงาน ไฟล์ รูป) แล้วกด Enter เพื่อเปิด'],
    [K(mac ? '⌘' : 'Ctrl', 'Z'), 'เลิกทำหลังลบไฟล์/รายการแก้ไขงาน (ภายใน 6 วินาที)'],
    [K('?'), 'แสดงรายการนี้'],
  ];
  openModal({ title: 'คีย์ลัด', size: 'sm', body: `<table class="keys-tbl"><tbody>${rows.map(([k, d]) => `<tr><th scope="row">${k}</th><td>${d}</td></tr>`).join('')}</tbody></table>` });
}

/** คีย์ลัด: Ctrl+K / ⌘K ทุกหน้า · "/" เมื่อไม่ได้พิมพ์อยู่ในช่องกรอก */
// 1.0.35 G แล้วตามด้วยตัวอักษร = ไปหน้าหลัก ๆ (ภายใน 1.2 วินาที · ไม่ทำงานขณะพิมพ์ในช่องกรอก)
const GO = { h: '#/', i: '#/inbox', p: '#/projects', c: '#/chat', m: '#/meetings', d: '#/calendar', l: '#/library', s: '#/settings' };
let gAt = 0;
/** 1.0.37 รายการที่ J/K เลื่อนไปได้ (โครงการ เรื่องขออนุมัติ บอร์ด รายการแก้ไขงาน ไฟล์ รูป) */
// 1.0.41 + งานของฉัน (รายการแก้ไข/ตรวจงาน/งานจากประชุม/รายงานวันนี้) · คำขอตรวจงาน · แก้ไขสัญญา — J/K ไล่ทีละงานแล้ว Enter เปิด (แบบ Gmail/Superhuman)
const LIST_ITEMS = '#view a.prow, #view .subrow > a, #view .sb-card, #view .pu-row, #view .flist [data-open], #view .ph-tile, #view .inbox-sec .req-due a, #view .today-daily a, #view .qc-reqs [data-req="start"], #view .chg-row';
/** 1.0.38 ปลายทางของปุ่ม C ตามหน้าที่เปิดอยู่ (ลิงก์ หรือปุ่มในหน้า) — null = ไม่มีอะไรให้สร้าง */
export function createTarget(hash = location.hash) {
  const m = /^#\/p\/([^/?]+)\/?([^/?]*)/.exec(hash);
  if (m) {
    const p = store.project(decodeURIComponent(m[1]));
    if (!p) return null;
    const id = encodeURIComponent(p.id);
    const tab = m[2] || 'overview';
    const today = store.thaiNow().date;
    if (tab === 'daily') { const kind = /\/daily\/c(\/|$)/.test(hash) ? 'contractor' : ''; if (store.canWriteDaily(p, kind)) return `#/p/${id}/daily${kind ? '/c' : ''}/${today}/edit`; return null; }
    if (tab === 'punch') return store.punchSupported() && store.canPunchInspect(p.id) ? `#/p/${id}/punch/new` : null;
    if (tab === 'qc') return store.qcSupported() && store.canPunchInspect(p.id) ? `#/p/${id}/qc/new` : null;
    if (tab === 'changes') return store.chgSupported() && store.canEditContract(p.id) ? `#/p/${id}/changes/new` : null;
    if (tab === 'subs') return store.can(p, 'submit') ? `#/p/${id}/subs/new` : null;
    if (tab === 'updates' || tab === 'overview') return store.can(p, 'recordProgress') ? `#/p/${id}/updates/new` : null;
    if (tab === 'docs') return document.querySelector('#view [data-act="upload"]') || null;
    if (tab === 'chat') return document.querySelector('#view [data-act="new"]:not([disabled])') || null;
    return null;
  }
  return document.querySelector('#view [data-act="new"]:not([disabled])') || null;
}
export function bindSearchKeys() {
  document.addEventListener('keydown', (e) => {
    const k = e.key?.toLowerCase();
    if (!open && !e.ctrlKey && !e.metaKey && !e.altKey && (k === 'g' || (gAt && GO[k]))) {
      const t = e.target;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (!typing && !document.querySelector('.modal-wrap, .intro, .srch-wrap')) {
        if (k === 'g' && !gAt) { gAt = Date.now(); setTimeout(() => { gAt = 0; }, 1200); return; }
        if (gAt && GO[k] && Date.now() - gAt < 1200) { e.preventDefault(); gAt = 0; if (location.hash !== GO[k]) location.hash = GO[k]; return; }
      }
      gAt = 0;
    }
    // 1.0.38 C = สร้างรายการใหม่ของหน้านี้ (แบบ Linear): รายงานวันนี้ · รายการแก้ไขงาน · เรื่องขออนุมัติ · ความคืบหน้า · โครงการ/ประชุม
    if (!open && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && k === 'c' && !gAt) {
      const t = e.target;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (!typing && !document.querySelector('.modal-wrap, .intro, .lb-wrap, .pta')) {
        const go = createTarget();
        if (go) { e.preventDefault(); if (typeof go === 'string') location.hash = go; else go.click(); return; }
      }
    }
    // 1.0.37 J/K = รายการถัดไป/ก่อนหน้าในหน้า (แบบ Gmail/Linear) · Enter เปิด · ไม่ทำงานขณะพิมพ์
    if (!open && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (k === 'j' || k === 'k') && !gAt) {
      const t = e.target;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (!typing && !document.querySelector('.modal-wrap, .intro, .lb-wrap')) {
        const items = [...document.querySelectorAll(LIST_ITEMS)].filter((x) => x.offsetParent !== null && !x.closest('[hidden]'));
        if (items.length) {
          e.preventDefault();
          const i = items.indexOf(document.activeElement);
          const next = items[i < 0 ? (k === 'j' ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + (k === 'j' ? 1 : -1)))];
          next.focus({ preventScroll: true });
          next.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
          return;
        }
      }
    }
    if (open && k === 'escape') { e.preventDefault(); open.close(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'k' && !e.altKey) {
      if (document.querySelector('.modal-wrap') && !open) return;
      e.preventDefault();
      if (open) open.close(); else openSearch();
      return;
    }
    // "?" = รายการคีย์ลัด
    if (e.key === '?' && !open && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('.modal-wrap, .intro')) return;
      e.preventDefault();
      showKeys();
      return;
    }
    if (k === '/' && !open && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector('.modal-wrap, .intro')) return;
      e.preventDefault();
      openSearch();
    }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-search]');
    if (!b) return;
    e.preventDefault();
    openSearch();
  });
}
