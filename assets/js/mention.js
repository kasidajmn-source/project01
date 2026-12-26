// 1.0.38 @กล่าวถึงสมาชิกในความเห็น (แนวคิดจาก Slack/GitHub) — พิมพ์ @ แล้วเลือกชื่อ · ผู้ถูกกล่าวถึงได้รับอีเมลและแจ้งเตือนที่กระดิ่ง
import { esc } from './ui.js';

const TITLE = /^(นาย|นางสาว|นาง|น\.ส\.|ดร\.|ว่าที่ ?ร\.ต\.)\s*/;
const firstName = (n) => String(n || '').trim().replace(TITLE, '').split(/\s+/)[0] || '';

/** คำที่ใส่หลัง @ ให้ระบบหลังบ้านจับได้: ชื่อต้น (ถ้าไม่ซ้ำกับคนอื่น) มิฉะนั้นชื่อหน้า @ ของอีเมล */
export function mentionKey(m, all) {
  const f = firstName(m.name);
  if (f.length >= 2 && all.filter((x) => firstName(x.name) === f).length === 1) return f;
  return String(m.email || '').split('@')[0];
}

let seq = 0;
/** ผูกกับ textarea: list = [{ email, name, roleLabel }] */
export function attachMentions(ta, list) {
  if (!ta || ta.dataset.mention || !list?.length) return;
  ta.dataset.mention = '1';
  const id = `mnt${++seq}`;
  const box = document.createElement('ul');
  box.className = 'mnt-pop';
  box.id = id;
  box.setAttribute('role', 'listbox');
  box.hidden = true;
  ta.setAttribute('aria-autocomplete', 'list');
  ta.setAttribute('aria-controls', id);
  (ta.closest('.dict-wrap') || ta).insertAdjacentElement('afterend', box);
  let items = [], idx = 0, start = -1;
  const close = () => { box.hidden = true; items = []; start = -1; ta.removeAttribute('aria-activedescendant'); ta.setAttribute('aria-expanded', 'false'); };
  const paint = () => {
    box.innerHTML = items.map((m, i) => `<li role="option" id="${id}-${i}" aria-selected="${i === idx}" data-i="${i}"><b>${esc(m.name || m.email)}</b><small>${esc([m.roleLabel, m.email].filter(Boolean).join(' · '))}</small></li>`).join('');
    ta.setAttribute('aria-activedescendant', `${id}-${idx}`);
  };
  const pick = (m) => {
    const v = ta.value;
    const caret = ta.selectionStart;
    const ins = `@${mentionKey(m, list)} `;
    ta.value = v.slice(0, start) + ins + v.slice(caret);
    const pos = start + ins.length;
    ta.setSelectionRange(pos, pos);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    close();
    ta.focus();
  };
  ta.addEventListener('input', () => {
    const before = ta.value.slice(0, ta.selectionStart);
    const mm = /(^|\s)@([^\s@]{0,30})$/.exec(before);
    if (!mm) { close(); return; }
    start = before.length - mm[2].length - 1;
    const q = mm[2].toLowerCase();
    items = list.filter((m) => !q || `${m.name} ${m.email} ${m.roleLabel || ''}`.toLowerCase().includes(q)).slice(0, 6);
    if (!items.length) { close(); return; }
    idx = 0; paint();
    box.hidden = false;
    ta.setAttribute('aria-expanded', 'true');
  });
  ta.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); idx = (idx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; paint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(items[idx]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  box.addEventListener('mousedown', (e) => { const li = e.target.closest('[data-i]'); if (li) { e.preventDefault(); pick(items[+li.dataset.i]); } });
  ta.addEventListener('blur', () => setTimeout(close, 150));
}
