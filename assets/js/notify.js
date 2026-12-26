// 1.0.37 การแจ้งเตือน (แบบกล่องแจ้งเตือนของ Linear/GitHub) — เรื่องที่เกี่ยวกับฉันใน 30 วัน · ยังไม่อ่าน = ใหม่กว่าครั้งล่าสุดที่เปิดดู
import { store } from './store.js';
import { conf } from './config.js';
import { fmt } from './ui.js';

const R = globalThis.PTRules;
const DAYS = 30;
const key = () => `pt.notif.seen:${String(store.me?.email || conf.email || '').trim().toLowerCase()}`;

export function lastSeen() { try { return localStorage.getItem(key()) || ''; } catch { return ''; } }
export function markSeen(at = new Date().toISOString()) { try { localStorage.setItem(key(), at); } catch { /* ไม่จำ */ } }

/** รายการแจ้งเตือน ใหม่สุดก่อน: { at, ic, tone, title, sub, href, who } */
export function notifications() {
  if (store.legacy || !store.me?.email) return [];
  const me = R.norm(store.me.email);
  const since = new Date(Date.now() - DAYS * 864e5).toISOString();
  const out = [];
  const enc = encodeURIComponent;
  for (const p of store.visibleProjects()) {
    const code = p.code || p.name;
    for (const sub of store.subsOf(p.id)) {
      const hist = sub.history || [];
      const mineSub = R.norm(sub.submittedBy) === me;
      const approver = R.currentApprovers(sub, p).includes(me);
      const touched = mineSub || hist.some((h) => R.norm(h.by) === me);
      const href = `#/p/${enc(p.id)}/subs/${enc(sub.id)}`;
      const no = R.subNo(sub);
      hist.forEach((h, i) => {
        if (!h || !h.at || h.at < since || R.norm(h.by) === me) return;
        const who = h.byName || h.by || '';
        const last = i === hist.length - 1;
        if ((h.action === 'submit' || h.action === 'resubmit') && approver && last && sub.status === 'pending') {
          out.push({ at: h.at, ic: 'shield', tone: 'warn', title: `${h.action === 'resubmit' ? 'ส่งเรื่องใหม่' : 'ส่งเรื่อง'}ให้คุณพิจารณา ${no}`, sub: `${code} · ${sub.title}`, href, who });
        } else if ((h.action === 'approve' || h.action === 'reject') && mineSub) {
          const done = last && sub.status !== 'pending';
          out.push({ at: h.at, ic: h.action === 'approve' ? 'check' : 'xcircle', tone: h.action === 'approve' ? 'ok' : 'bad',
            title: `${h.action === 'approve' ? (done ? 'อนุมัติแล้ว' : 'ผ่านขั้นพิจารณา') : 'ตีกลับ/ไม่ผ่าน'} — เรื่องของคุณ ${no}`, sub: `${code} · ${sub.title}${h.comment ? ` · "${String(h.comment).slice(0, 80)}"` : ''}`, href, who });
        } else if (h.action === 'comment' && (h.mentions || []).map(R.norm).includes(me)) {
          // 1.0.38 @กล่าวถึง
          out.push({ at: h.at, ic: 'user', tone: 'warn', title: `${who} กล่าวถึงคุณใน ${no}`, sub: `${code} · ${String(h.comment || '').slice(0, 100)}`, href, who });
        } else if (h.action === 'comment' && (touched || approver)) {
          out.push({ at: h.at, ic: 'message', tone: '', title: `ความเห็นใหม่ใน ${no}`, sub: `${code} · ${String(h.comment || '').slice(0, 100)}`, href, who });
        } else if ((h.action === 'approve' || h.action === 'reject') && approver && last && sub.status === 'pending') {
          out.push({ at: h.at, ic: 'shield', tone: 'warn', title: `ถึงขั้นของคุณแล้ว ${no}`, sub: `${code} · ${sub.title}`, href, who });
        } else if (h.action === 'nudge' && approver && sub.status === 'pending' && (h.step || 0) === (sub.currentStep || 0)) {
          // 1.0.43 ผู้ส่งเรื่องเตือนให้พิจารณา
          out.push({ at: h.at, ic: 'bell', tone: 'warn', title: `${who} เตือน: ${no} รอคุณพิจารณา`, sub: `${code} · ${sub.title}`, href, who });
        }
      });
    }
  }
  // 1.0.45 เหตุด้านความปลอดภัย (บาดเจ็บ/ทรัพย์สินเสียหาย) ในโครงการที่ฉันเป็นเจ้าของหรือพิจารณา
  for (const d of store.data.daily) {
    if (!R.INCIDENT_ALERT?.[d.incident] || String(d.updatedAt || d.createdAt || '') < since || R.norm(d.createdByEmail) === me) continue;
    const p = store.project(d.projectId);
    if (!p || !(R.isOwner(p, store.me) || store.can(p, 'approve'))) continue;
    // 1.0.46 เหตุล่าสุดของวันนั้น (วันหนึ่งอาจแจ้งหลายครั้ง)
    const last = R.incidentLog ? R.incidentLog([d]).list.pop() : null;
    const lastTxt = last && last.text ? ` · ล่าสุด${last.time ? ` ${last.time} น.` : ''} ${last.text.slice(0, 80)}` : '';
    out.push({ at: d.updatedAt || d.createdAt, ic: 'alert', tone: 'bad', title: `เหตุด้านความปลอดภัย: ${R.INCIDENT[d.incident]}`, sub: `${p.code || p.name} · รายงานวันที่ ${fmt.date(d.date)} · ${d.createdBy || d.createdByEmail}${lastTxt}`, href: `#/p/${enc(p.id)}/daily/${d.kind === 'contractor' ? 'c/' : ''}${d.date}`, who: d.createdBy || '' });
  }
  // 1.0.44 ผู้พิจารณาเรื่องที่ฉันส่ง (ที่ยังรออยู่) ตั้งสถานะไม่อยู่
  const today = store.thaiNow().date;
  const seenAw = new Set();
  for (const p of store.visibleProjects()) {
    for (const sub of store.subsOf(p.id)) {
      if (sub.status !== 'pending' || R.norm(sub.submittedBy) !== me) continue;
      for (const e of R.currentApprovers(sub, p)) {
        const a = store.profileOf(e)?.away;
        if (!a || !a.at || a.at < since || !a.until || a.until < today || seenAw.has(`${e}|${sub.id}`)) continue;
        seenAw.add(`${e}|${sub.id}`);
        const bk = a.backup ? store.personName(a.backup) || a.backup : '';
        out.push({ at: a.at, ic: 'clock', tone: 'warn', title: `${store.personName(e) || e} ไม่อยู่ถึง ${fmt.date(a.until)} — ${R.subNo(sub)} ยังรอพิจารณา`, sub: `${p.code || p.name} · ${bk ? `ติดต่อแทน: ${bk}` : sub.title}`, href: `#/p/${enc(p.id)}/subs/${enc(sub.id)}`, who: store.personName(e) || e });
      }
    }
  }
  // 1.0.43 ผลคำขอทำงานวันถัดไปของรายงานที่ฉันเขียน
  for (const d of store.data.daily || []) {
    const a = d.reqAck;
    if (!a || !a.at || a.at < since || d.kind !== 'contractor' || R.norm(d.createdByEmail) !== me || R.norm(a.byEmail) === me) continue;
    const st = R.dailyReqState(d);
    if (st === 'wait' || !st) continue;
    const p = store.project(d.projectId);
    if (!p) continue;
    out.push({ at: a.at, ic: st === 'ok' ? 'check' : 'alert', tone: st === 'ok' ? 'ok' : 'bad', title: `${R.DAILY_REQ_STATE[st]} — คำขอทำงานต่อจาก Daily Report ${fmt.date(d.date)}`, sub: `${p.code || p.name}${a.note ? ` · ${a.note.slice(0, 100)}` : ''}`, href: `#/p/${enc(p.id)}/daily/c/${enc(d.date)}`, who: a.by });
  }
  for (const m of store.meetingsVisible()) {
    const p = m.projectId ? store.project(m.projectId) : null;
    const where = p ? p.code || p.name : 'ประชุมแผนก';
    const att = (m.attendees || []).map(R.norm).includes(me);
    if (att && m.createdAt && m.createdAt >= since && R.norm(m.createdBy) !== me) {
      out.push({ at: m.createdAt, ic: 'calendar', tone: m.status === 'cancelled' ? 'bad' : '', title: `${m.status === 'cancelled' ? 'ยกเลิกประชุม' : 'เชิญประชุม'}: ${m.title}`, sub: `${where} · ${R.meetingWhen(m)}`, href: `#/meetings/${enc(m.id)}`, who: m.createdByName || m.createdBy || '' });
    }
    for (const a of m.actions || []) {
      if (a.done || R.norm(a.owner) !== me) continue;
      const at = m.updatedAt || m.createdAt || '';
      if (at >= since) out.push({ at, ic: 'check', tone: 'warn', title: `งานที่มอบหมายให้คุณ: ${a.text}`, sub: `จากการประชุม ${m.title}${a.due ? ` · กำหนด ${a.due}` : ''}`, href: `#/meetings/${enc(m.id)}`, who: m.createdByName || '' });
    }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 80);
}

export function unreadCount() {
  const seen = lastSeen();
  if (!seen) return 0; // ผู้ใช้ใหม่ (ยังไม่เคยเปิด) — ไม่ขึ้นตัวเลขค้างจากอดีตทั้งหมด
  return notifications().filter((x) => x.at > seen).length;
}

// ---------- 1.0.37 แจ้งเตือนบนเครื่อง (Notification API) — เมื่อเปิดระบบค้างไว้แต่อยู่แท็บ/แอปอื่น ----------
const dkey = () => `pt.notif.desk:${String(store.me?.email || conf.email || '').trim().toLowerCase()}`;
export const deskSupported = () => typeof Notification !== 'undefined';
export function deskOn() {
  try { return deskSupported() && Notification.permission === 'granted' && !!localStorage.getItem(dkey()); } catch { return false; }
}
/** เปิด/ปิด → คืนค่าสถานะใหม่ (ขออนุญาตจากเบราว์เซอร์เมื่อเปิดครั้งแรก) */
export async function setDesk(on) {
  if (!on) { try { localStorage.removeItem(dkey()); } catch { /* ไม่จำ */ } return false; }
  if (!deskSupported()) throw new Error('เบราว์เซอร์นี้แจ้งเตือนบนเครื่องไม่ได้ (iPhone: เพิ่มระบบไว้ที่หน้าจอโฮมก่อน)');
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('ไม่ได้อนุญาตการแจ้งเตือน — กดรูปแม่กุญแจข้างที่อยู่เว็บ แล้วอนุญาต "การแจ้งเตือน"');
  try { localStorage.setItem(dkey(), new Date().toISOString()); } catch { /* ไม่จำ */ }
  return true;
}
/** เรียกหลังดึงข้อมูลใหม่: รายการใหม่ที่ยังไม่เคยแจ้ง → แจ้งเตือนบนเครื่อง (เฉพาะตอนไม่ได้ดูหน้าระบบอยู่) */
export async function deskNotify() {
  if (!deskOn()) return 0;
  let since = '';
  try { since = localStorage.getItem(dkey()) || ''; } catch { return 0; }
  const seen = lastSeen();
  const mark = since > seen ? since : seen;
  const fresh = notifications().filter((x) => x.at > mark);
  if (!fresh.length) return 0;
  try { localStorage.setItem(dkey(), fresh[0].at > new Date().toISOString() ? fresh[0].at : new Date().toISOString()); } catch { /* ไม่จำ */ }
  if (document.visibilityState === 'visible' && document.hasFocus()) return 0; // กำลังดูอยู่ — เห็นตัวเลขที่กระดิ่งแล้ว
  const items = fresh.length > 3 ? [{ title: `มีเรื่องใหม่ ${fresh.length} รายการ`, sub: fresh.slice(0, 3).map((x) => x.title).join(' · '), href: '#/inbox', at: fresh[0].at }] : fresh;
  const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
  for (const x of items) {
    const opt = { body: x.sub || '', tag: `pt:${x.href}`, data: { href: x.href }, icon: 'assets/icons/icon-192.png', badge: 'assets/icons/icon-192.png' };
    try {
      if (reg?.showNotification) await reg.showNotification(x.title, opt);
      else { const n = new Notification(x.title, opt); n.onclick = () => { window.focus(); location.hash = x.href; n.close(); }; }
    } catch { /* เบราว์เซอร์ปฏิเสธ — ข้าม */ }
  }
  return items.length;
}
