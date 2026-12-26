// 1.0.36 ยืนยันตัวตนอีกครั้งก่อนทำรายการสำคัญ (เปลี่ยนผู้ดูแลระบบ ลบโครงการถาวร โอนความเป็นเจ้าของ นำเข้าข้อมูลทับทั้งระบบ)
// เซิร์ฟเวอร์ส่งรหัส 6 หลักไปที่อีเมลของบัญชี → ใส่รหัสแล้วระบบทำรายการเดิมต่อให้เอง · ยืนยันแล้วใช้ได้ 10 นาทีบนเครื่องนี้
import { esc, icon, openModal, setBusy, toast } from './ui.js';
import { conf } from './config.js';

let pending = null;

/** เปิดหน้าต่างยืนยัน → resolve(true) เมื่อยืนยันสำเร็จ · resolve(false) เมื่อยกเลิก */
export function stepUp({ what = '', request, verify }) {
  if (pending) return pending;
  pending = new Promise((resolve) => {
    let done = false;
    let timer = 0;
    let cooldown = 0;
    const m = openModal({
      title: 'ยืนยันตัวตนอีกครั้ง',
      size: 'sm',
      onClose: () => { clearInterval(timer); pending = null; if (!done) resolve(false); },
      body: `<div class="stepup">
        <div class="login-head">${icon('shield')}<div><b>รายการสำคัญ — ต้องยืนยันว่าเป็นคุณ</b><span>${esc(String(what || '').replace(/^รายการนี้ต้องยืนยันตัวตนอีกครั้ง — /, ''))}</span></div></div>
        <p class="su-sent" aria-live="polite"><span class="spin"></span>กำลังส่งรหัสไปที่ <b>${esc(conf.email || 'อีเมลของคุณ')}</b>…</p>
        <form id="su-f" novalidate>
          <label class="field"><span>รหัสยืนยัน 6 หลักจากอีเมล</span><input class="otp" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" required></label>
          <button class="btn btn-primary btn-block" type="submit">${icon('check')}ยืนยันและทำรายการต่อ</button>
          <div class="login-links"><button type="button" class="btn btn-ghost btn-sm" data-close>ยกเลิก</button><button type="button" class="btn btn-ghost btn-sm" data-act="resend" disabled>ส่งรหัสอีกครั้ง</button></div>
        </form>
        <p class="hint">${icon('lock')}ยืนยันแล้วทำรายการสำคัญบนเครื่องนี้ได้อีก 10 นาทีโดยไม่ต้องใส่รหัสซ้ำ</p>
      </div>`,
    });
    const f = m.el.querySelector('#su-f');
    const code = f.elements.code;
    const sent = m.el.querySelector('.su-sent');
    const resend = m.el.querySelector('[data-act="resend"]');
    const tick = () => {
      cooldown--;
      resend.disabled = cooldown > 0;
      resend.textContent = cooldown > 0 ? `ส่งรหัสอีกครั้ง (${cooldown})` : 'ส่งรหัสอีกครั้ง';
      if (cooldown <= 0) clearInterval(timer);
    };
    const send = async () => {
      resend.disabled = true;
      sent.innerHTML = `<span class="spin"></span>กำลังส่งรหัสไปที่ <b>${esc(conf.email || 'อีเมลของคุณ')}</b>…`;
      try {
        const r = await request();
        sent.innerHTML = `${icon('mail')}<span>ส่งรหัสไปที่ <b>${esc(r?.email || conf.email || '')}</b> แล้ว · ใช้ได้ภายใน 10 นาที (ดูในจดหมายขยะด้วย)</span>`;
        cooldown = 60; clearInterval(timer); timer = setInterval(tick, 1000); tick();
        code.focus();
      } catch (e) {
        sent.innerHTML = `${icon('alert')}<span>${esc(e.message)}</span>`;
        resend.disabled = false;
      }
    };
    resend.addEventListener('click', send);
    code.addEventListener('input', () => {
      code.value = code.value.replace(/\D/g, '').slice(0, 6);
      if (code.value.length === 6) f.requestSubmit();
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (code.value.length !== 6) { toast('กรอกรหัส 6 หลัก', 'bad'); code.focus(); return; }
      const btn = f.querySelector('[type="submit"]');
      setBusy(btn, true, 'กำลังตรวจรหัส…');
      try {
        await verify(code.value);
        done = true;
        clearInterval(timer);
        m.close();
        pending = null;
        toast('ยืนยันตัวตนแล้ว — กำลังทำรายการต่อ', 'ok', 3000);
        resolve(true);
      } catch (ex) {
        setBusy(btn, false);
        toast(ex.message, 'bad', 6000);
        code.value = '';
        code.focus();
        if (ex.code === 'otp_expired') resend.disabled = false;
      }
    });
    send();
  });
  return pending;
}
