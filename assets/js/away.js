// 1.0.44 สถานะไม่อยู่ (ลา/ไปราชการ/อบรม) — แนวคิด Out of office ของ Outlook/Gmail และสถานะของ Slack
// ผู้ที่ส่งเรื่องเห็นว่าผู้พิจารณาไม่อยู่ถึงวันไหน และควรติดต่อใครแทน (ไม่เปลี่ยนสิทธิ์อนุมัติ)
import { store } from './store.js';
import { esc, fmt, icon, openModal, toast, setBusy, fieldError, confirmBox } from './ui.js';

const R = globalThis.PTRules;

const nameOf = (e) => store.personName?.(e) || store.nameOf?.(e) || e;

/** ข้อความสั้น "ไม่อยู่ถึง 3 ม.ค. 70" */
export function awayText(a) {
  return a ? `ไม่อยู่ถึง ${fmt.date(a.until)}` : '';
}

/** ป้ายเล็กข้างชื่อ (ว่าง = อยู่) */
export function awayChip(email) {
  const a = store.awayOf(email);
  return a ? ` <span class="away-chip" title="${esc([awayText(a), a.note].filter(Boolean).join(' — '))}">${icon('clock')}${esc(awayText(a))}</span>` : '';
}

/** กล่องแจ้ง "ผู้พิจารณาไม่อยู่" สำหรับรายชื่ออีเมล (ว่าง = ทุกคนอยู่) */
export function awayNoticeHTML(emails, { lead = 'ผู้พิจารณา' } = {}) {
  const rows = [...new Set((emails || []).map(R.norm))].map((e) => [e, store.awayOf(e)]).filter(([, a]) => a);
  if (!rows.length) return '';
  return `<div class="notice notice-warn away-note" role="note">${icon('clock')}<div>${rows.map(([e, a]) => {
    const bk = a.backup ? store.profileOf(a.backup) : null;
    const backup = a.backup ? ` · ติดต่อแทน: <a class="link" href="mailto:${esc(a.backup)}">${esc(nameOf(a.backup))}</a>${bk?.phone ? ` โทร <a class="link" href="tel:${esc(bk.phone.replace(/[^\d+]/g, ''))}">${esc(bk.phone)}</a>` : ''}` : '';
    return `<p><b>${esc(lead)} ${esc(nameOf(e))}</b> ${esc(awayText(a))}${backup}${a.note ? `<br><small>${esc(a.note)}</small>` : ''}</p>`;
  }).join('')}</div></div>`;
}

/** กล่องในตั้งค่า › บัญชีของฉัน */
export function myAwayBlock() {
  if (!store.me?.email || store.legacy || !store.profilesOn) return '';
  if (!store.awayOn) return `<p class="hint" id="away-mine">${icon('clock')}ตั้งสถานะไม่อยู่ (ลา/ไปราชการ) ได้หลังผู้ดูแลระบบอัปเดต Code.gs เป็น 1.0.44</p>`;
  const a = store.profileOf(store.me.email)?.away;
  const live = a && a.until >= store.thaiNow().date ? a : null;
  return `<div class="away-mine" id="away-mine">${icon('clock')}<div><b>สถานะไม่อยู่</b><small>${live
    ? `${live.from && live.from > store.thaiNow().date ? `ตั้งไว้ ${esc(fmt.date(live.from))} – ${esc(fmt.date(live.until))}` : esc(awayText(live))}${live.backup ? ` · ติดต่อแทน: ${esc(nameOf(live.backup))}` : ''}`
    : 'ตั้งเมื่อลา ไปราชการ หรืออบรม — สมาชิกโครงการเห็นวันกลับและผู้ติดต่อแทน'}</small></div>
    <button type="button" class="btn btn-sm" data-act="away-edit">${live ? 'แก้ไข' : 'ตั้งสถานะไม่อยู่'}</button>
    ${live ? '<button type="button" class="btn btn-sm btn-ghost" data-act="away-off">ยกเลิก</button>' : ''}</div>`;
}
export function bindMyAway(el, rerender) {
  const box = el.querySelector('#away-mine');
  if (!box) return;
  box.querySelector('[data-act="away-edit"]')?.addEventListener('click', () => openAwayEditor(rerender));
  box.querySelector('[data-act="away-off"]')?.addEventListener('click', async (e) => {
    if (!(await confirmBox({ title: 'ยกเลิกสถานะไม่อยู่', message: 'ผู้อื่นจะไม่เห็นข้อความไม่อยู่ของคุณอีก', ok: 'ยกเลิกสถานะ' }))) return;
    setBusy(e.currentTarget, true, 'กำลังบันทึก…');
    try { await store.setAway(null); toast('ยกเลิกสถานะไม่อยู่แล้ว'); window.dispatchEvent(new CustomEvent('pt:profile', { detail: { email: store.me.email } })); rerender?.(); } catch (ex) { toast(ex.message, 'bad', 6000); setBusy(e.currentTarget, false); }
  });
}

/** คนที่เลือกเป็นผู้ติดต่อแทนได้: สมาชิกทุกโครงการที่ฉันเห็น */
function people() {
  const me = R.norm(store.me.email);
  const by = new Map();
  for (const p of store.data.projects) {
    if (!store.canView(p)) continue;
    for (const m of R.members(p)) {
      const e = R.norm(m.email);
      if (!e || e === me || by.has(e)) continue;
      by.set(e, { email: e, name: m.name || R.memberName(p, e) || nameOf(e) });
    }
  }
  return [...by.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'));
}

export function openAwayEditor(onDone) {
  if (!store.awayOn) { toast('ตั้งสถานะไม่อยู่ได้หลังอัปเดต Code.gs เป็น 1.0.44', 'bad'); return; }
  const today = store.thaiNow().date;
  const cur = store.profileOf(store.me.email)?.away;
  const a = cur && cur.until >= today ? cur : { from: today, until: R.addDaysIso(today, 1), note: '', backup: '' };
  const list = people();
  const m = openModal({
    title: 'ตั้งสถานะไม่อยู่', size: 'sm',
    body: `<div class="away-form">
      <div class="aw-dates">
        <label class="field"><span>ตั้งแต่วันที่</span><input type="date" id="aw-from" value="${esc(a.from || today)}" min="${today}" max="${R.addDaysIso(today, R.AWAY_MAX_DAYS)}"></label>
        <label class="field"><span>ถึงวันที่ <small class="muted">(วันสุดท้าย)</small></span><input type="date" id="aw-until" value="${esc(a.until)}" min="${today}" max="${R.addDaysIso(today, R.AWAY_MAX_DAYS)}" required></label>
      </div>
      <label class="field"><span>ผู้ติดต่อแทน (ไม่บังคับ)</span><input type="email" id="aw-backup" list="aw-people" value="${esc(a.backup || '')}" placeholder="พิมพ์ชื่อหรืออีเมล" autocomplete="off">
        <datalist id="aw-people">${list.map((x) => `<option value="${esc(x.email)}">${esc(x.name)}</option>`).join('')}</datalist></label>
      <label class="field"><span>ข้อความ (ไม่บังคับ)</span><input id="aw-note" maxlength="200" value="${esc(a.note || '')}" placeholder="เช่น ลาพักผ่อน · ไปราชการที่เขื่อนภูมิพล"></label>
      <p class="hint">${icon('info')}สมาชิกในโครงการของคุณ (รวมผู้รับจ้าง) เห็นวันกลับ ผู้ติดต่อแทน และข้อความนี้ — สิทธิ์อนุมัติยังเป็นของคุณ (ถ้าต้องให้คนอื่นพิจารณาแทน ให้เจ้าของโครงการเปลี่ยนผู้พิจารณาในขั้นตอนอนุมัติ) · หมดอายุเองหลังวันสุดท้าย</p>
    </div>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-act="aw-save">บันทึกสถานะ</button>',
  });
  const $ = (s) => m.el.querySelector(s);
  $('[data-act="aw-save"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    let backup = $('#aw-backup').value.trim();
    // พิมพ์ชื่อแทนอีเมล → จับคู่จากรายชื่อ
    if (backup && !R.validEmail(R.norm(backup))) {
      const hit = list.filter((x) => String(x.name).includes(backup));
      if (hit.length === 1) backup = hit[0].email; else { fieldError($('#aw-backup'), hit.length ? 'มีหลายคนที่ชื่อตรงกัน — เลือกจากรายการ' : 'ใส่อีเมลของผู้ติดต่อแทน'); return; }
    }
    const away = { from: $('#aw-from').value, until: $('#aw-until').value, note: $('#aw-note').value, backup };
    try { R.cleanAway(away, today, store.me.email); } catch (ex) { fieldError(/ผู้ติดต่อ/.test(ex.message) ? $('#aw-backup') : $('#aw-until'), ex.message); return; }
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.setAway(away);
      toast(`ตั้งสถานะไม่อยู่ถึง ${fmt.date(away.until)} แล้ว`);
      m.close();
      window.dispatchEvent(new CustomEvent('pt:profile', { detail: { email: store.me.email } }));
      onDone?.();
    } catch (ex) { toast(ex.message, 'bad', 6000); setBusy(btn, false); }
  });
}
