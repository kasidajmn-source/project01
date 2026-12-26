// หน้าตั้งค่าระบบ: ที่เก็บข้อมูล (โหมดทดลอง / Google Drive / SharePoint), ผู้ใช้, หน่วยงาน, ประเภทโครงการ,
// หมวดเอกสาร, เกณฑ์สถานะ, สำรองข้อมูล
import { store, conf, saveConf, testConnection, backendFor } from '../store.js';
import { purgePrivate } from '../config.js';
import { openReportDialog, REPORT_KINDS, lastSentText, mailBlocker } from './reports.js';
import { mailCardsHTML, readMailCards, bindMailCards, checkMailCards, openProjectMail } from './mailcards.js';
import { msAuth, redirectUri } from '../backends/ms-auth.js';
import { spScopes, SP_LISTS } from '../backends/sharepoint.js';
import { odScopes } from '../backends/onedrive.js';
import { esc, icon, toast, confirmBox, promptBox, setBusy, fmt, download, openModal, menu, safeUrl } from '../ui.js';
import { pageHead, loadDemoData } from './common.js';
import { APP_VERSION } from '../defaults.js';
import { openLogin } from './login.js';
import { accessQueueHTML, bindAccessQueue } from './access.js';
import { myRolesBlock, bindMyRoles } from './myaccess.js';
import { myProfileBlock, bindMyProfile, accountsSectionHTML, bindAccounts } from './profile.js';
import { myAwayBlock, bindMyAway } from '../away.js';
import { FRAME_SANDBOX, emailDoc } from '../printhtml.js';
import { applyMotion } from '../motion.js';
import { mascot, mascotOn, setMascotOn, mascotName, hasCustomPack } from '../mascot.js';
import { guideHidden, setGuideHidden, resetGuide } from '../guide.js';
import { applyTheme } from '../theme.js';
// 1.0.37 พูดแทนพิมพ์: ตรวจโดยไม่ต้องโหลดโมดูล
const dictSupported = () => !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
const dictEnabled = () => { try { return localStorage.getItem('pt.dict.off') !== '1'; } catch { return true; } };
// 1.0.41 กลับไปงานของฉันหลังทำงานเสร็จ (ค่าเดียวกับ autoadvance.js — ไม่ต้องโหลดโมดูลเพื่ออ่าน)
const advOn = () => { try { return localStorage.getItem('pt.autoadv') !== '0'; } catch { return true; } };
import { stampMode, setStampOn } from '../photostamp.js'; // 1.0.45 · 1.0.46 GPS

const R = globalThis.PTRules;

/** รายชื่ออีเมล (คั่นด้วยจุลภาค/บรรทัดใหม่) → ข้อความสำหรับช่องกรอก */
const listText = (v) => R.parseList(v).join(', ');

export { applyTheme }; // 1.0.35 ย้ายไป theme.js (คงชื่อเดิมไว้ให้โมดูลอื่น)

function listEditor(id, items) {
  return `<div class="tags-edit" id="${id}">
    ${items.map((t, i) => `<span class="tag tag-edit">${esc(t)}<button type="button" data-rm="${i}" aria-label="ลบ ${esc(t)}">${icon('x')}</button></span>`).join('')}
    <input placeholder="พิมพ์แล้วกด Enter เพื่อเพิ่ม" aria-label="เพิ่มรายการ">
  </div>`;
}
function bindListEditor(root, arr, onChange) {
  const draw = () => {
    root.outerHTML = listEditor(root.id, arr);
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    arr.splice(+b.dataset.rm, 1);
    const id = root.id; draw(); bindListEditor(document.getElementById(id), arr, onChange); onChange();
  });
  root.querySelector('input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (!v || arr.includes(v)) { e.target.value = ''; return; }
    arr.push(v);
    const id = root.id; draw();
    const nr = document.getElementById(id); bindListEditor(nr, arr, onChange); nr.querySelector('input').focus(); onChange();
  });
}

export function renderSettings(el) {
  const S = store.settings;
  const types = [...S.projectTypes];
  const cats = [...S.docCategories];
  const hasLocal = store.cloud ? store.localCount() : 0;
  const mode = store.cloud ? conf.mode : 'local';
  const sp = conf.sp;
  // ถามบัญชีของตัวเชื่อมที่ใช้อยู่เป็นลำดับสุดท้าย (ตัวลงชื่อเข้าใช้ Microsoft จะตั้งค่าตามแอปนั้น)
  const od = conf.od;
  const spAcc = mode !== 'onedrive' ? backendFor('sharepoint').account() : null;
  const odAcc = mode === 'onedrive' ? backendFor('onedrive').account() : null;
  const me = store.me;
  // 1.0.15 ข้อมูลการเชื่อมต่อคลาวด์ (ที่อยู่ระบบหลังบ้าน รหัสเข้าใช้งาน ไซต์/โฟลเดอร์) และผู้ใช้และสิทธิ์ของระบบ — เฉพาะผู้ดูแลระบบ
  // (โหมดทดลอง = เครื่องของตัวเอง เห็นทั้งหมดเพื่อติดตั้ง)
  const adminView = !store.cloud || store.legacy || !!me.isAdmin;
  const V = (v) => (adminView ? v : '');
  const pill = store.cloud
    ? `<span class="conn-pill ${store.online ? 'is-on' : 'is-off'}">${icon('cloud')}${store.online ? `เชื่อมต่อ ${esc(store.backendLabel)}` : `${esc(store.backendLabel)} — เชื่อมต่อไม่ได้`}</span>`
    : `<span class="conn-pill">${icon('device')}โหมดทดลอง (เก็บในเบราว์เซอร์)</span>`;

  el.innerHTML = `
  ${pageHead('ตั้งค่า', `เวอร์ชัน ${APP_VERSION} · <a class="link" href="#/help">${icon('book')}คู่มือการเข้าใช้งานและสิทธิ์</a> · <button type="button" class="link-btn" data-act="diag">${icon('copy')}คัดลอกข้อมูลสำหรับแจ้งปัญหา</button>`)}
  <div class="settings">

    <section class="panel">
      <header class="panel-head"><h2>ที่เก็บข้อมูล</h2>${pill}</header>
      ${connStatus()}
      ${adminView ? '' : `<p class="hint" id="cfg-locked">${icon('lock')}รายละเอียดการเชื่อมต่อ (ที่อยู่ระบบหลังบ้าน รหัสเข้าใช้งาน โฟลเดอร์) ดูและเปลี่ยนได้เฉพาะผู้ดูแลระบบ${store.needLogin || store.lastError || !store.online || !me.email ? ' — ถ้าคุณเป็นผู้ดูแลระบบ เข้าสู่ระบบก่อน หรือ <button type="button" class="link-btn" data-act="cfg-show">ตั้งค่าการเชื่อมต่อใหม่</button> (ต้องใส่ที่อยู่และรหัสเข้าใช้งานใหม่)' : ''}</p>`}
      <div id="cfg-admin"${adminView ? '' : ' hidden'}>
      <div class="opt-cards opt-4">
        <label class="opt"><input type="radio" name="mode" value="local" ${mode === 'local' ? 'checked' : ''}>
          <span><b>โหมดทดลอง</b><small>เก็บในเบราว์เซอร์เครื่องนี้ เหมาะสำหรับทดลองใช้ ข้อมูลไม่แชร์กับคนอื่น</small></span></label>
        <label class="opt"><input type="radio" name="mode" value="gas" ${mode === 'gas' ? 'checked' : ''}>
          <span><b>Google Drive</b><small>ข้อมูลใน Google Sheet ไฟล์ใน Google Drive ผู้ใช้เข้าระบบด้วยอีเมล + รหัสยืนยันทางอีเมล (ผู้รับจ้างภายนอกใช้ได้)</small></span></label>
        <label class="opt"><input type="radio" name="mode" value="sharepoint" ${mode === 'sharepoint' ? 'checked' : ''}>
          <span><b>SharePoint (Microsoft 365)</b><small>ข้อมูลใน SharePoint List ไฟล์ในคลังเอกสารของไซต์ ทุกคนลงชื่อเข้าใช้ด้วยบัญชีองค์กร</small></span></label>
        <label class="opt"><input type="radio" name="mode" value="onedrive" ${mode === 'onedrive' ? 'checked' : ''}>
          <span><b>OneDrive</b><small>ข้อมูลและไฟล์อยู่ในโฟลเดอร์ OneDrive ของผู้ดูแล แชร์ให้ทีม ลงชื่อเข้าใช้ด้วยบัญชี Microsoft</small></span></label>
      </div>

      <div id="cfg-gas" ${mode === 'gas' ? '' : 'hidden'}>
        <div class="form-grid">
          <label class="field span-2"><span>URL ของ Web app (Google Apps Script)</span>
            <input id="c-url" value="${esc(V(conf.url))}" placeholder="https://script.google.com/macros/s/…/exec" spellcheck="false"></label>
          <label class="field"><span>รหัสเข้าใช้งาน (Access key)</span>
            <input id="c-key" value="${esc(V(conf.key))}" placeholder="ได้จากการรัน setup ใน Apps Script" spellcheck="false" autocomplete="off"></label>
          <div class="field field-actions"><span>&nbsp;</span>
            <div><button type="button" class="btn" data-act="test">ทดสอบการเชื่อมต่อ</button>
            <button type="button" class="btn btn-primary" data-act="connect">${icon('cloud')}บันทึกและเชื่อมต่อ</button></div></div>
        </div>
        <div id="c-result"></div>
        <details class="help">
          <summary>วิธีติดตั้งฝั่ง Google Drive (ทำครั้งเดียวโดยผู้ดูแล)</summary>
          <ol>
            <li>สร้าง Google Sheet ใหม่ใน Drive ของบัญชีที่จะเก็บข้อมูล แล้วเปิดเมนู <b>ส่วนขยาย → Apps Script</b></li>
            <li>คัดลอกโค้ดจากไฟล์ <code>backend/Code.gs</code> ไปวางแทนโค้ดเดิม ใส่ ID โฟลเดอร์ Drive ที่ต้องการในบรรทัด <code>ROOT_FOLDER_ID</code> (เว้นว่างได้ ระบบสร้างให้)</li>
            <li>เลือกฟังก์ชัน <code>setup</code> แล้วกด <b>เรียกใช้</b> อนุญาตสิทธิ์ แล้วดูรหัสเข้าใช้งานในบันทึกการดำเนินการ</li>
            <li>กด <b>ทำให้ใช้งานได้ → การทำให้ใช้งานได้รายการใหม่ → เว็บแอป</b> ตั้ง "ดำเนินการในฐานะ" เป็น <b>ฉัน</b> และ "ผู้ที่มีสิทธิ์เข้าถึง" เป็น <b>ทุกคน</b></li>
            <li>คัดลอก URL ที่ลงท้ายด้วย <code>/exec</code> มาวางด้านบนพร้อมรหัสเข้าใช้งาน</li>
          </ol>
          <p>รายละเอียดเต็มอยู่ในไฟล์ <code>README.md</code> ของโปรเจกต์</p>
        </details>
      </div>

      <div id="cfg-sp" ${mode === 'sharepoint' ? '' : 'hidden'}>
        <div class="form-grid">
          <label class="field"><span>Tenant (โดเมนองค์กร หรือ Tenant ID)</span>
            <input id="sp-tenant" value="${esc(V(sp.tenant))}" placeholder="เช่น องค์กร.onmicrosoft.com หรือ องค์กร.co.th" spellcheck="false"></label>
          <label class="field"><span>Application (client) ID</span>
            <input id="sp-client" value="${esc(V(sp.clientId))}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" spellcheck="false" autocomplete="off"></label>
          <label class="field span-2"><span>URL ของไซต์ SharePoint</span>
            <input id="sp-site" value="${esc(V(sp.site))}" placeholder="https://องค์กร.sharepoint.com/sites/ชื่อไซต์" spellcheck="false"></label>
          <label class="field"><span>โฟลเดอร์เก็บไฟล์ในคลังเอกสารของไซต์</span>
            <input id="sp-folder" value="${esc(V(sp.folder))}" placeholder="ProjectTracker" spellcheck="false">
            <small class="hint">พิมพ์ชื่อโฟลเดอร์ (สร้างให้อัตโนมัติ) หรือวางลิงก์โฟลเดอร์ที่มีอยู่แล้ว</small></label>
          <label class="field"><span>ระดับสิทธิ์ที่ขอ</span>
            <select id="sp-scope">
              <option value="all" ${sp.scopeMode !== 'selected' ? 'selected' : ''}>Sites.ReadWrite.All (ทั่วไป)</option>
              <option value="selected" ${sp.scopeMode === 'selected' ? 'selected' : ''}>Sites.Selected (เฉพาะไซต์ที่ผู้ดูแลอนุญาต)</option>
            </select>
            <small class="hint">เลือกตามที่ผู้ดูแลระบบอนุมัติไว้</small></label>
          <div class="field span-2"><span>Redirect URI สำหรับลงทะเบียนแอป (แบบ Single-page application)</span>
            <div class="copy-row"><input readonly value="${esc(redirectUri())}" id="sp-redirect"><button type="button" class="btn" data-copy="#sp-redirect">${icon('copy')}คัดลอก</button></div></div>
        </div>
        ${spAcc ? `<p class="acc-line">${icon('user')}<span>ลงชื่อเข้าใช้แล้ว: <b>${esc(spAcc.name || spAcc.username)}</b> ${spAcc.username ? `<small>${esc(spAcc.username)}</small>` : ''}</span><button type="button" class="btn btn-ghost btn-sm" data-act="sp-signout">ออกจากระบบ Microsoft</button></p>` : ''}
        <div class="row-actions">
          <button type="button" class="btn" data-act="sp-check">${icon('user')}ลงชื่อเข้าใช้และตรวจสอบ</button>
          <button type="button" class="btn" data-act="sp-setup" hidden>${icon('database')}สร้างรายการข้อมูลในไซต์</button>
          <button type="button" class="btn btn-primary" data-act="sp-connect">${icon('cloud')}บันทึกและเชื่อมต่อ</button>
        </div>
        <div id="sp-result"></div>
        <details class="help">
          <summary>สิ่งที่ต้องขอจากฝ่าย IT / ผู้ดูแล Microsoft 365 (ทำครั้งเดียว)</summary>
          <ol>
            <li>ลงทะเบียนแอปที่ <b>Microsoft Entra admin center → App registrations → New registration</b> เลือก "Accounts in this organizational directory only"</li>
            <li>ที่ <b>Authentication → Add a platform → Single-page application</b> ใส่ Redirect URI ตามช่องด้านบน</li>
            <li>ที่ <b>API permissions → Microsoft Graph → Delegated</b> เพิ่ม <code>Sites.ReadWrite.All</code> และ <code>Sites.Manage.All</code> (ใช้ตอนสร้างรายการข้อมูลครั้งแรก) แล้วกด <b>Grant admin consent</b>
              — หรือใช้ <code>Sites.Selected</code> แล้วให้สิทธิ์แอปเฉพาะไซต์นี้ระดับ <code>manage</code></li>
            <li>ส่ง <b>Application (client) ID</b> และ <b>Tenant</b> ให้ผู้ใช้ และเพิ่มทีมเป็นสมาชิกของไซต์ SharePoint (สิทธิ์แก้ไข)</li>
            <li>ผู้ตั้งค่าคนแรกกด <b>ลงชื่อเข้าใช้และตรวจสอบ</b> แล้ว <b>สร้างรายการข้อมูลในไซต์</b> ระบบจะสร้างรายการ ${Object.values(SP_LISTS).map((n) => `<code>${n}</code>`).join(' ')}</li>
          </ol>
          <p>รายละเอียดเต็มอยู่ในไฟล์ <code>README.md</code> หัวข้อ SharePoint</p>
        </details>
      </div>

      <div id="cfg-od" ${mode === 'onedrive' ? '' : 'hidden'}>
        <div class="form-grid">
          <label class="field"><span>Tenant</span>
            <input id="od-tenant" value="${esc(V(od.tenant))}" placeholder="organizations" spellcheck="false" list="od-tenants">
            <datalist id="od-tenants"><option value="organizations">บัญชีองค์กร (Microsoft 365)</option><option value="consumers">บัญชีส่วนตัว (outlook.com / hotmail)</option><option value="common">ได้ทั้งสองแบบ</option></datalist>
            <small class="hint">บัญชีองค์กร: ใส่โดเมนองค์กร เช่น egat.co.th หรือ organizations</small></label>
          <label class="field"><span>Application (client) ID</span>
            <input id="od-client" value="${esc(V(od.clientId))}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" spellcheck="false" autocomplete="off"></label>
          <label class="field span-2"><span>โฟลเดอร์หลักใน OneDrive</span>
            <input id="od-folder" value="${esc(V(od.folder))}" placeholder="ProjectTracker" spellcheck="false">
            <small class="hint"><b>ผู้ดูแล</b>: พิมพ์ชื่อโฟลเดอร์ใน OneDrive ของตนเอง (สร้างให้อัตโนมัติ) · <b>สมาชิก</b>: ใช้ "ลิงก์เชิญทีม" จากผู้ดูแล หรือวางลิงก์ของโฟลเดอร์ที่ถูกแชร์มา</small></label>
          <div class="field span-2"><span>Redirect URI สำหรับลงทะเบียนแอป (แบบ Single-page application)</span>
            <div class="copy-row"><input readonly value="${esc(redirectUri())}" id="od-redirect"><button type="button" class="btn" data-copy="#od-redirect">${icon('copy')}คัดลอก</button></div></div>
        </div>
        ${odAcc ? `<p class="acc-line">${icon('user')}<span>ลงชื่อเข้าใช้แล้ว: <b>${esc(odAcc.name || odAcc.username)}</b> ${odAcc.username ? `<small>${esc(odAcc.username)}</small>` : ''}</span><button type="button" class="btn btn-ghost btn-sm" data-act="od-signout">ออกจากระบบ Microsoft</button></p>` : ''}
        <div class="row-actions">
          <button type="button" class="btn" data-act="od-check">${icon('user')}ลงชื่อเข้าใช้และตรวจสอบ</button>
          <button type="button" class="btn" data-act="od-setup" hidden>${icon('folder')}สร้างโฟลเดอร์ข้อมูล</button>
          <button type="button" class="btn btn-primary" data-act="od-connect">${icon('cloud')}บันทึกและเชื่อมต่อ</button>
        </div>
        <div id="od-result"></div>
        <details class="help">
          <summary>วิธีตั้งค่า OneDrive (ทำครั้งเดียวโดยผู้ดูแล)</summary>
          <ol>
            <li>ลงทะเบียนแอปที่ <b>Microsoft Entra admin center → App registrations → New registration</b> (บัญชีส่วนตัว: เลือกประเภทบัญชีที่รวม personal Microsoft accounts)</li>
            <li>ที่ <b>Authentication → Add a platform → Single-page application</b> ใส่ Redirect URI ตามช่องด้านบน</li>
            <li>ที่ <b>API permissions → Microsoft Graph → Delegated</b> เพิ่ม <code>Files.ReadWrite</code> (ผู้ดูแล) และ <code>Files.ReadWrite.All</code> (สมาชิกที่เปิดโฟลเดอร์ที่ถูกแชร์มา) ถ้าจะส่งอีเมลเพิ่ม <code>Mail.Send</code>
              — องค์กรส่วนใหญ่ต้องให้ผู้ดูแล Microsoft 365 กด <b>Grant admin consent</b> สำหรับ <code>Files.ReadWrite.All</code></li>
            <li>ผู้ดูแลใส่ Client ID และชื่อโฟลเดอร์ กด <b>ลงชื่อเข้าใช้และตรวจสอบ</b> → <b>สร้างโฟลเดอร์ข้อมูล</b> → <b>บันทึกและเชื่อมต่อ</b></li>
            <li>เพิ่มสมาชิกในโครงการ แล้วกด <b>ให้สิทธิ์เข้าถึงโฟลเดอร์</b> (ระบบแชร์โฟลเดอร์ให้: แก้ไขได้สำหรับผู้ที่ต้องบันทึก / ดูได้อย่างเดียวสำหรับหัวหน้าและผู้ติดตาม) จากนั้นส่ง <b>ลิงก์เชิญทีม</b></li>
          </ol>
        </details>
      </div>

      </div>
      ${store.cloud ? `
        <div class="cloud-info">
          ${adminView && safeUrl(store.meta.siteUrl) ? `<a class="btn" href="${esc(safeUrl(store.meta.siteUrl))}" target="_blank" rel="noopener noreferrer">${icon('external')}เปิดไซต์ SharePoint</a>` : ''}
          ${adminView && safeUrl(store.meta.rootFolderUrl) ? `<a class="btn" href="${esc(safeUrl(store.meta.rootFolderUrl))}" target="_blank" rel="noopener noreferrer">${icon('folder')}เปิดโฟลเดอร์หลักใน ${esc(store.fileHost)}</a>` : ''}
          <button type="button" class="btn" data-act="refresh">${icon('refresh')}ดึงข้อมูลล่าสุด</button>
          ${adminView ? `<button type="button" class="btn" data-act="invite">${icon('share')}ลิงก์เชิญทีม</button>` : ''}
          ${store.mode === 'onedrive' && me.isAdmin ? `<button type="button" class="btn" data-act="od-share">${icon('users')}ให้สิทธิ์เข้าถึงโฟลเดอร์</button>` : ''}
          <span class="muted">${store.lastSync ? `ซิงก์ล่าสุด ${store.lastSync.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} น.` : ''}${adminView && store.meta.version ? ` · ระบบหลังบ้านเวอร์ชัน ${esc(store.meta.version)}` : ''}</span>
        </div>
        ${store.lastError && store.mode === 'gas' ? `<div class="notice notice-warn" id="conn-error">${icon('alert')}<div><b>${store.lastError.code === 'auth_required' || store.lastError.code === 'setup_required' ? 'ระบบหลังบ้านยังติดตั้งไม่เสร็จ' : 'ดึงข้อมูลจากระบบหลังบ้านไม่สำเร็จ'}</b><span>${esc(store.lastError.message)}</span></div></div>` : ''}
        ${store.legacy && adminView ? `<div class="notice notice-warn">${icon('alert')}<div><b>Code.gs เป็นรุ่นแรก (1.0.0)</b><span>วางโค้ด Code.gs เวอร์ชัน ${esc(APP_VERSION)} แทนของเดิม รันฟังก์ชัน setup (อนุญาตสิทธิ์) แล้ว Deploy เวอร์ชันใหม่ เพื่อใช้การเข้าสู่ระบบ สมาชิก สิทธิ์ เรื่องขออนุมัติ และอีเมลแจ้งเตือน</span></div></div>` : ''}
        ${store.mode === 'sharepoint' && (store.meta.upgrade || []).length ? `<div class="notice notice-warn">${icon('database')}<div><b>ต้องอัปเดตโครงสร้างข้อมูลในไซต์</b><span>สร้างรายการ ${(store.meta.upgrade || []).map((t) => esc(SP_LISTS[t])).join(', ')} สำหรับเรื่องขออนุมัติ (ต้องมีสิทธิ์จัดการไซต์)</span></div><button type="button" class="btn" data-act="sp-upgrade">อัปเดตโครงสร้างข้อมูลในไซต์</button></div>` : ''}
        ${hasLocal && me.isAdmin ? `<div class="notice">${icon('database')}<div><b>มีข้อมูลในโหมดทดลอง ${hasLocal} โครงการ</b><span>ย้ายขึ้น ${esc(store.backendLabel)} เพื่อแชร์กับทีม (รวมไฟล์ที่อัปโหลดไว้)</span></div><button type="button" class="btn" data-act="migrate">ย้ายข้อมูล</button></div>` : ''}` : ''}
    </section>

    ${accountSection(me)}

    ${systemSection(me, S)}
    ${accountsSectionHTML()}

    ${jobsSection(me, S)}
    ${trashSection()}

    ${!store.cloud ? outboxSection() : ''}

    <section class="panel">
      <header class="panel-head"><h2>ค่ากลางของหน่วยงาน</h2><span class="muted">${store.cloud ? 'ใช้ร่วมกันทั้งทีม' : 'เก็บในเครื่องนี้'}${me.isAdmin ? '' : ' · แก้ไขได้เฉพาะผู้ดูแลระบบ'}</span></header>
      <div class="form-grid">
        <label class="field span-2"><span>ชื่อหน่วยงาน/แผนก (แสดงบนหน้าสรุปและสไลด์)</span><input id="org" value="${esc(S.orgName)}" placeholder="เช่น แผนกโยธา กองบำรุงรักษา"></label>
      </div>
      <div class="field"><span>ประเภทโครงการ</span>${listEditor('types', types)}</div>
      <div class="field"><span>หมวดเอกสารเริ่มต้นของโครงการใหม่</span>${listEditor('cats', cats)}</div>
      <div class="form-grid form-grid-3">
        <label class="field"><span>เฝ้าระวังเมื่อตามหลังแผนเกิน (%)</span><input id="th-watch" type="number" step="0.5" min="0" value="${esc(S.watchThreshold)}"></label>
        <label class="field"><span>ล่าช้าเมื่อตามหลังแผนเกิน (%)</span><input id="th-behind" type="number" step="0.5" min="0" value="${esc(S.behindThreshold)}"></label>
        <label class="field"><span>เตือนเมื่อไม่ได้บันทึกเกิน (วัน)</span><input id="th-stale" type="number" min="1" value="${esc(S.staleDays)}"></label>
      </div>
      ${me.isAdmin ? `<div class="save-row"><button type="button" class="btn btn-primary" data-act="save-org">${icon('check')}บันทึกค่ากลาง</button></div>` : ''}
    </section>

    <section class="panel">
      <header class="panel-head"><h2>สำรองและกู้คืนข้อมูล</h2></header>
      <p class="muted">ไฟล์สำรอง (.json) เก็บข้อมูลโครงการ BOQ บันทึกความคืบหน้า และรายชื่อไฟล์ ${store.cloud ? `ตัวไฟล์เอกสารยังอยู่ใน ${esc(store.fileHost)}` : 'ไม่รวมตัวไฟล์ที่อัปโหลดในโหมดทดลอง'}</p>
      <div class="row-actions">
        <button type="button" class="btn" data-act="backup">${icon('download')}ดาวน์โหลดไฟล์สำรอง</button>
        ${me.isAdmin ? '<input type="file" accept=".json,application/json" hidden id="restore">' : ''}
        ${menu({ items: [
          me.isAdmin && { act: 'restore', icon: 'upload', label: 'นำเข้าไฟล์สำรอง', sub: 'แทนที่ข้อมูลด้วยไฟล์ .json ที่ดาวน์โหลดไว้' },
          !store.cloud && { act: 'demo', icon: 'grid', label: 'เพิ่มข้อมูลตัวอย่าง', sub: 'โครงการตัวอย่าง 4 โครงการ สำหรับทดลองใช้' },
          !store.cloud && { sep: true },
          !store.cloud && { act: 'clear', icon: 'trash', label: 'ล้างข้อมูลในเครื่องนี้', danger: true },
        ] })}
      </div>
    </section>
  </div>`;

  const notice = (box, tone, html) => { box.innerHTML = `<p class="notice notice-${tone}">${icon(tone === 'ok' ? 'check' : 'alert')}<span>${html}</span></p>`; };
  const afterConnect = async (label) => {
    try {
      try { await store.init(); } catch (ex) {
        if (ex.code !== 'login') throw ex;
        store.forget();
        await openLogin();
        await store.init();
      }
      toast(`เชื่อมต่อ ${label} แล้ว`);
    } catch (ex) { toast(ex.message, 'bad', 7000); }
    window.dispatchEvent(new Event('pt:conn'));
    renderSettings(el);
  };
  el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const inp = el.querySelector(b.dataset.copy);
    try { await navigator.clipboard.writeText(inp.value); } catch { inp.select(); document.execCommand('copy'); }
    toast('คัดลอกแล้ว');
  }));

  // ---------- เลือกที่เก็บข้อมูล ----------
  const boxes = { gas: el.querySelector('#cfg-gas'), sharepoint: el.querySelector('#cfg-sp'), onedrive: el.querySelector('#cfg-od') };
  el.querySelectorAll('[name="mode"]').forEach((r) => r.addEventListener('change', async () => {
    for (const [k, b] of Object.entries(boxes)) b.hidden = r.value !== k;
    if (r.value !== 'local') return;
    if (store.cloud && await confirmBox({ title: 'กลับไปใช้โหมดทดลอง', message: `หยุดเชื่อมต่อ ${esc(store.backendLabel)} บนเครื่องนี้ และกลับไปใช้ข้อมูลในเบราว์เซอร์? ข้อมูลออนไลน์ไม่ถูกลบ`, ok: 'เปลี่ยนเป็นโหมดทดลอง' })) {
      conf.mode = 'local'; saveConf();
      await store.init();
      window.dispatchEvent(new Event('pt:conn'));
      renderSettings(el);
    } else if (store.cloud) {
      el.querySelector(`[name="mode"][value="${conf.mode}"]`).checked = true;
      boxes[conf.mode].hidden = false;
    }
  }));

  // ---------- Google ----------
  const result = el.querySelector('#c-result');
  const readCfg = () => ({ url: el.querySelector('#c-url').value.trim(), key: el.querySelector('#c-key').value.trim() });
  const check = async (btn) => {
    const { url, key } = readCfg();
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) {
      notice(result, 'bad', 'URL ต้องเป็นลิงก์ Web app ของ Google Apps Script (ขึ้นต้นด้วย https://script.google.com/macros/s/ และลงท้ายด้วย /exec)');
      return null;
    }
    setBusy(btn, true, 'กำลังทดสอบ…');
    try {
      const info = await testConnection(url, key);
      // 1.0.15 เซิร์ฟเวอร์ตอบได้แต่ยังติดตั้งไม่ครบ (ยังไม่ได้รัน setup / ยังไม่อนุญาตสิทธิ์) — บอกขั้นตอนก่อนเชื่อมต่อ
      if (info?.setup && info.setup.ok === false) {
        notice(result, 'bad', `ติดต่อ Code.gs เวอร์ชัน ${esc(info.version || '')} ได้ แต่ฐานข้อมูลยังไม่พร้อม: ${esc(info.setup.error || 'ยังไม่ได้รันฟังก์ชัน setup')}`);
        return null;
      }
      notice(result, 'ok', `เชื่อมต่อสำเร็จ — เซิร์ฟเวอร์เวอร์ชัน ${esc(info.version || '')}`);
      return info;
    } catch (e) {
      notice(result, 'bad', esc(e.message));
      return null;
    } finally { setBusy(btn, false); }
  };
  el.querySelector('[data-act="test"]').addEventListener('click', (e) => check(e.currentTarget));
  el.querySelector('[data-act="connect"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await check(btn))) return;
    const cfg = readCfg();
    if (cfg.url !== conf.url) conf.token = '';
    Object.assign(conf, { mode: 'gas', ...cfg });
    saveConf();
    setBusy(btn, true, 'กำลังโหลดข้อมูล…');
    await afterConnect('Google Drive');
  });

  // ---------- SharePoint ----------
  const spResult = el.querySelector('#sp-result');
  const setupBtn = el.querySelector('[data-act="sp-setup"]');
  let spReady = false;
  const readSp = () => ({
    tenant: el.querySelector('#sp-tenant').value.trim(),
    clientId: el.querySelector('#sp-client').value.trim(),
    site: el.querySelector('#sp-site').value.trim(),
    folder: el.querySelector('#sp-folder').value.trim() || 'ProjectTracker',
    scopeMode: el.querySelector('#sp-scope').value,
  });
  const validSp = (c) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.clientId)) return 'Application (client) ID ต้องเป็นรหัสรูปแบบ xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx จากหน้า App registration';
    if (!/^https:\/\/[^/]+\.sharepoint\.[a-z.]+(\/|$)/i.test(c.site)) return 'URL ของไซต์ต้องขึ้นต้นด้วย https://ชื่อองค์กร.sharepoint.com/';
    if (!c.tenant) return 'กรุณาระบุ Tenant (โดเมนองค์กร เช่น องค์กร.onmicrosoft.com หรือ Tenant ID)';
    return '';
  };
  const applySp = (c) => {
    Object.assign(conf.sp, c);
    saveConf();
    backendFor('sharepoint').account(); // ตั้งค่าตัวลงชื่อเข้าใช้ตามค่าใหม่
  };
  const showProbe = (info) => {
    const acc = info.account;
    const who = acc ? `${esc(acc.name || acc.username)}${acc.username ? ` (${esc(acc.username)})` : ''}` : '';
    if (info.missing.length) {
      spReady = false;
      setupBtn.hidden = false;
      notice(spResult, 'warn', `พบไซต์ <b>${esc(info.site.name)}</b>${who ? ` — ลงชื่อเข้าใช้เป็น ${who}` : ''}<br>ยังไม่มีรายการข้อมูล ${info.missing.length} รายการ กด <b>สร้างรายการข้อมูลในไซต์</b> (ทำครั้งแรกครั้งเดียว ต้องมีสิทธิ์จัดการไซต์)`);
    } else {
      spReady = true;
      setupBtn.hidden = true;
      notice(spResult, 'ok', `พร้อมใช้งาน — ไซต์ <b>${esc(info.site.name)}</b>${who ? ` ลงชื่อเข้าใช้เป็น ${who}` : ''}`);
    }
  };
  el.querySelector('[data-act="sp-check"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const c = readSp();
    const err = validSp(c);
    if (err) { notice(spResult, 'bad', esc(err)); return; }
    applySp(c);
    // เปิดหน้าต่างลงชื่อเข้าใช้ทันทีในจังหวะคลิก (ถ้ามี await ก่อนหน้า เบราว์เซอร์จะบล็อก pop-up)
    const login = msAuth.signedIn() && msAuth.hasScopes(spScopes()) ? null : msAuth.loginPopup(spScopes(), { prompt: 'select_account' });
    setBusy(btn, true, login ? 'รอการลงชื่อเข้าใช้…' : 'กำลังตรวจสอบ…');
    try {
      if (login) await login;
      btn.innerHTML = '<span class="spin"></span>กำลังตรวจสอบไซต์…';
      showProbe(await backendFor('sharepoint').probe());
    } catch (ex) {
      spReady = false;
      notice(spResult, 'bad', esc(ex.message));
    } finally { setBusy(btn, false); }
  });
  setupBtn.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสร้าง…');
    try {
      const r = await backendFor('sharepoint').setup((msg) => { btn.innerHTML = `<span class="spin"></span>${esc(msg)}`; });
      // ผู้ที่ตั้งค่าไซต์ครั้งแรกเป็นผู้ดูแลระบบ (ไม่ปล่อยให้ทุกคนเป็นผู้ดูแล)
      const acc = msAuth.account();
      if (r.created.includes('settings') && acc?.username) await backendFor('sharepoint').saveSettings({ admins: String(acc.username).toLowerCase() });
      showProbe({ site: r.site, missing: [], account: acc });
      toast(`สร้างรายการข้อมูล ${r.created.length} รายการในไซต์แล้ว`);
    } catch (ex) {
      notice(spResult, 'bad', esc(ex.message));
    } finally { setBusy(btn, false); }
  });
  el.querySelector('[data-act="sp-connect"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const c = readSp();
    const err = validSp(c);
    if (err) { notice(spResult, 'bad', esc(err)); return; }
    applySp(c);
    const login = msAuth.signedIn() && msAuth.hasScopes(spScopes()) ? null : msAuth.loginPopup(spScopes(), { prompt: 'select_account' });
    setBusy(btn, true, login ? 'รอการลงชื่อเข้าใช้…' : 'กำลังตรวจสอบ…');
    try {
      if (login) await login;
      if (!spReady) {
        const info = await backendFor('sharepoint').probe();
        showProbe(info);
        if (info.missing.length) { setBusy(btn, false); return; }
      }
      conf.mode = 'sharepoint';
      saveConf();
      btn.innerHTML = '<span class="spin"></span>กำลังโหลดข้อมูล…';
      await afterConnect('SharePoint');
    } catch (ex) {
      notice(spResult, 'bad', esc(ex.message));
      setBusy(btn, false);
    }
  });
  el.querySelector('[data-act="sp-signout"]')?.addEventListener('click', () => {
    backendFor('sharepoint').signOut();
    toast('ออกจากระบบ Microsoft บนเครื่องนี้แล้ว');
    renderSettings(el);
  });

  // ---------- OneDrive ----------
  const odResult = el.querySelector('#od-result');
  const odSetupBtn = el.querySelector('[data-act="od-setup"]');
  let odReady = false;
  const readOd = () => {
    const folder = el.querySelector('#od-folder').value.trim();
    const keepRef = !!od.itemId && (!folder || folder === od.folder); // เชื่อมจากลิงก์เชิญ (ระบุโฟลเดอร์ด้วยรหัส)
    return {
      tenant: el.querySelector('#od-tenant').value.trim() || 'organizations',
      clientId: el.querySelector('#od-client').value.trim(),
      folder: keepRef ? od.folder : (folder || 'ProjectTracker'),
      driveId: keepRef ? od.driveId : '', itemId: keepRef ? od.itemId : '',
    };
  };
  const validOd = (c) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.clientId)) return 'Application (client) ID ต้องเป็นรหัสรูปแบบ xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx จากหน้า App registration';
    if (/^https?:\/\//i.test(c.folder) && !/sharepoint\.com|onedrive\.live\.com|1drv\.ms/i.test(c.folder)) return 'ลิงก์โฟลเดอร์ต้องเป็นลิงก์ OneDrive (…sharepoint.com/… หรือ onedrive.live.com / 1drv.ms)';
    if (!/^https?:/i.test(c.folder) && /[\\:*?"<>|]/.test(c.folder)) return 'ชื่อโฟลเดอร์มีอักขระที่ OneDrive ไม่รองรับ';
    return '';
  };
  const applyOd = (c) => { Object.assign(conf.od, c); saveConf(); backendFor('onedrive').account(); };
  const showOdProbe = (info) => {
    const acc = info.account;
    const who = acc ? ` — ลงชื่อเข้าใช้เป็น ${esc(acc.name || acc.username)}${acc.username ? ` (${esc(acc.username)})` : ''}` : '';
    if (!info.ready) {
      odReady = false;
      odSetupBtn.hidden = !info.owner;
      notice(odResult, info.owner ? 'warn' : 'bad', info.owner
        ? `พบโฟลเดอร์ <b>${esc(info.root.name)}</b>${who}<br>ยังไม่มีโฟลเดอร์ข้อมูล กด <b>สร้างโฟลเดอร์ข้อมูล</b> (ครั้งแรกครั้งเดียว — คุณจะเป็นผู้ดูแลระบบ)`
        : `โฟลเดอร์ <b>${esc(info.root.name)}</b> ยังไม่ได้ตั้งค่าโดยผู้ดูแล — ให้เจ้าของโฟลเดอร์เชื่อมต่อและสร้างโฟลเดอร์ข้อมูลก่อน`);
    } else {
      odReady = true;
      odSetupBtn.hidden = true;
      notice(odResult, 'ok', `พร้อมใช้งาน — โฟลเดอร์ <b>${esc(info.root.name)}</b>${info.owner ? ' (OneDrive ของคุณ — คุณเป็นผู้ดูแลระบบ)' : ''}${who}`);
    }
  };
  const odLogin = () => (msAuth.signedIn() && msAuth.hasScopes(odScopes()) ? null : msAuth.loginPopup(odScopes(), { prompt: 'select_account' }));
  el.querySelector('[data-act="od-check"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const c = readOd();
    const err = validOd(c);
    if (err) { notice(odResult, 'bad', esc(err)); return; }
    applyOd(c);
    const login = odLogin();
    setBusy(btn, true, login ? 'รอการลงชื่อเข้าใช้…' : 'กำลังตรวจสอบ…');
    try {
      if (login) await login;
      btn.innerHTML = '<span class="spin"></span>กำลังตรวจสอบโฟลเดอร์…';
      showOdProbe(await backendFor('onedrive').probe());
    } catch (ex) {
      odReady = false;
      notice(odResult, 'bad', esc(ex.message));
    } finally { setBusy(btn, false); }
  });
  odSetupBtn.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสร้าง…');
    try {
      await backendFor('onedrive').setup((msg) => { btn.innerHTML = `<span class="spin"></span>${esc(msg)}`; });
      showOdProbe(await backendFor('onedrive').probe());
      toast('สร้างโฟลเดอร์ข้อมูลใน OneDrive แล้ว');
    } catch (ex) { notice(odResult, 'bad', esc(ex.message)); } finally { setBusy(btn, false); }
  });
  el.querySelector('[data-act="od-connect"]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const c = readOd();
    const err = validOd(c);
    if (err) { notice(odResult, 'bad', esc(err)); return; }
    applyOd(c);
    const login = odLogin();
    setBusy(btn, true, login ? 'รอการลงชื่อเข้าใช้…' : 'กำลังตรวจสอบ…');
    try {
      if (login) await login;
      if (!odReady) {
        const info = await backendFor('onedrive').probe();
        showOdProbe(info);
        if (!info.ready) { setBusy(btn, false); return; }
      }
      conf.mode = 'onedrive';
      saveConf();
      btn.innerHTML = '<span class="spin"></span>กำลังโหลดข้อมูล…';
      await afterConnect('OneDrive');
    } catch (ex) {
      notice(odResult, 'bad', esc(ex.message));
      setBusy(btn, false);
    }
  });
  el.querySelector('[data-act="od-signout"]')?.addEventListener('click', () => {
    backendFor('onedrive').signOut();
    toast('ออกจากระบบ Microsoft บนเครื่องนี้แล้ว');
    renderSettings(el);
  });
  el.querySelector('[data-act="od-share"]')?.addEventListener('click', () => openOdShare());

  // ---------- ขณะเชื่อมต่อ ----------
  el.querySelector('[data-act="cfg-show"]')?.addEventListener('click', () => {
    el.querySelector('#cfg-admin').hidden = false;
    el.querySelector('#cfg-locked')?.remove();
    el.querySelector('#c-url')?.focus();
  });
  el.querySelector('[data-act="refresh"]')?.addEventListener('click', async (e) => {
    setBusy(e.currentTarget, true, 'กำลังดึงข้อมูล…');
    try { await store.refresh(); toast('อัปเดตข้อมูลล่าสุดแล้ว'); } catch (ex) { toast(ex.message, 'bad'); }
    window.dispatchEvent(new Event('pt:conn'));
    renderSettings(el);
  });
  el.querySelector('[data-act="invite"]')?.addEventListener('click', () => {
    const base = `${location.origin}${location.pathname}#/connect?`;
    const isSp = conf.mode === 'sharepoint' || conf.mode === 'onedrive';
    const link = base + store.connectQuery();
    const m = openModal({
      title: 'ลิงก์เชิญทีม',
      body: `<p>ส่งลิงก์นี้ให้เพื่อนร่วมทีม เปิดแล้วเชื่อมต่อฐานข้อมูลเดียวกันทันทีโดยไม่ต้องกรอกค่าเอง</p>
        <div class="copy-row"><input readonly value="${esc(link)}" id="inv"><button class="btn btn-primary" data-copy>${icon('copy')}คัดลอก</button></div>
        <p class="hint">${icon('alert')}${isSp
          ? (conf.mode === 'onedrive'
            ? 'ลิงก์นี้ไม่มีรหัสลับ ผู้ที่เปิดต้องลงชื่อเข้าใช้ด้วยบัญชี Microsoft ที่ได้รับแชร์โฟลเดอร์แล้ว (กด "ให้สิทธิ์เข้าถึงโฟลเดอร์" ก่อนส่งลิงก์)'
            : 'ลิงก์นี้ไม่มีรหัสลับ ผู้ที่เปิดต้องลงชื่อเข้าใช้ด้วยบัญชีองค์กรและเป็นสมาชิกของไซต์ SharePoint จึงจะเห็นข้อมูล')
          : 'ลิงก์นี้มีรหัสเข้าใช้งานอยู่ด้วย ส่งเฉพาะคนในทีม หากรหัสหลุด ให้รันฟังก์ชัน resetAccessKey ใน Apps Script แล้วส่งลิงก์ใหม่'}</p>`,
    });
    m.el.querySelector('[data-copy]').addEventListener('click', async () => {
      const inp = m.el.querySelector('#inv');
      try { await navigator.clipboard.writeText(inp.value); } catch { inp.select(); document.execCommand('copy'); }
      toast('คัดลอกลิงก์แล้ว');
    });
  });
  el.querySelector('[data-act="migrate"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!(await confirmBox({ title: `ย้ายข้อมูลขึ้น ${store.backendLabel}`, message: `ส่งข้อมูล ${hasLocal} โครงการจากโหมดทดลองขึ้น ${esc(store.backendLabel)}? ระบบจะสร้างโฟลเดอร์ให้แต่ละโครงการ`, ok: 'ย้ายข้อมูล' }))) return;
    setBusy(btn, true, 'กำลังย้าย…');
    try {
      await store.migrateLocalToCloud((msg) => { btn.innerHTML = `<span class="spin"></span>${esc(msg)}`; });
      localStorage.removeItem('pt.data.v1');
      toast(`ย้ายข้อมูลขึ้น ${store.backendLabel} แล้ว`);
      renderSettings(el);
    } catch (ex) { toast(ex.message, 'bad', 8000); setBusy(btn, false); }
  });

  // ---------- ผู้ใช้ ----------
  bindAccount(el);
  bindMyProfile(el, () => renderSettings(el));
  bindMyAway(el, () => renderSettings(el));
  bindMyRoles(el, () => renderSettings(el));
  bindSystem(el);
  bindAccounts(el);
  bindJobs(el);
  bindTrash(el);
  bindOutbox(el);
  el.querySelector('[data-act="sp-upgrade"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสร้าง…');
    try {
      await backendFor('sharepoint').setup((msg) => { btn.innerHTML = `<span class="spin"></span>${esc(msg)}`; });
      await store.refresh();
      toast('อัปเดตโครงสร้างข้อมูลในไซต์แล้ว');
      renderSettings(el);
    } catch (ex) { toast(ex.message, 'bad', 8000); setBusy(btn, false); }
  });

  // ---------- ค่ากลาง ----------
  bindListEditor(el.querySelector('#types'), types, () => {});
  bindListEditor(el.querySelector('#cats'), cats, () => {});
  el.querySelector('[data-act="save-org"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const watch = +el.querySelector('#th-watch').value, behind = +el.querySelector('#th-behind').value;
    if (behind < watch) { toast('เกณฑ์ "ล่าช้า" ต้องมากกว่าหรือเท่ากับเกณฑ์ "เฝ้าระวัง"', 'bad'); return; }
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveSettings({
        orgName: el.querySelector('#org').value.trim(), projectTypes: types, docCategories: cats,
        watchThreshold: watch, behindThreshold: behind, staleDays: +el.querySelector('#th-stale').value || 14,
      });
      toast('บันทึกค่ากลางแล้ว');
      window.dispatchEvent(new Event('pt:conn'));
    } catch (ex) { toast(ex.message, 'bad'); }
    setBusy(btn, false);
  });

  // ---------- สำรองข้อมูล ----------
  el.querySelector('[data-act="restore"]')?.addEventListener('click', () => el.querySelector('#restore')?.click());
  el.querySelector('[data-act="backup"]').addEventListener('click', () => {
    download(`project-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(store.exportBackup(), null, 1), 'application/json');
  });
  el.querySelector('#restore')?.addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const n = (json.data || json).projects?.length || 0;
      if (!(await confirmBox({ title: 'นำเข้าไฟล์สำรอง', message: `นำเข้า ${n} โครงการ${store.cloud ? `ขึ้น ${esc(store.backendLabel)}` : ''}? โครงการที่มีรหัสภายในซ้ำจะถูกเขียนทับ`, ok: 'นำเข้า' }))) return;
      await store.importBackup(json);
      toast(`นำเข้า ${n} โครงการแล้ว`);
    } catch (ex) { toast(ex.message || 'อ่านไฟล์ไม่ได้', 'bad'); }
  });
  el.querySelector('[data-act="demo"]')?.addEventListener('click', () => {
    loadDemoData();
    toast('เพิ่มข้อมูลตัวอย่าง 4 โครงการแล้ว');
    location.hash = '#/';
  });
  el.querySelector('[data-act="clear"]')?.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ล้างข้อมูลในเครื่องนี้', message: 'ลบโครงการทั้งหมดที่เก็บในเบราว์เซอร์นี้? ย้อนกลับไม่ได้ ควรดาวน์โหลดไฟล์สำรองก่อน', ok: 'ล้างข้อมูล', danger: true }))) return;
    store.clearLocal();
    toast('ล้างข้อมูลแล้ว');
    location.hash = '#/';
  });
  // 1.0.33 มาจากหน้าตรวจความปลอดภัย "เปลี่ยนนโยบาย" → เลื่อนไปส่วนความปลอดภัย
  try {
    const jump = sessionStorage.getItem('pt-jump');
    if (jump) { sessionStorage.removeItem('pt-jump'); setTimeout(() => el.querySelector(`#${CSS.escape(jump)}`)?.scrollIntoView({ block: 'start' }), 60); }
  } catch { /* ignore */ }
  void fmt;
}

// =============================================================
// บัญชีผู้ใช้ (1.0.1)
// =============================================================
function accountSection(me) {
  const mode = store.mode;
  const flags = [me.isAdmin ? 'ผู้ดูแลระบบ' : '', me.isExec ? 'ผู้บริหาร (ดูทุกโครงการ · สร้างโครงการได้)' : '', me.canCreate ? 'สร้างโครงการได้' : 'สร้างโครงการไม่ได้'].filter(Boolean);
  const known = [];
  if (mode === 'local') {
    for (const p of store.data.projects) {
      for (const m of R.members(p)) if (!known.some((k) => k.email === m.email)) known.push({ email: m.email, name: m.name, role: m.role, p: p.code || p.name });
    }
  }
  const emailField = mode === 'gas'
    ? `<div class="field"><span>อีเมลที่เข้าสู่ระบบ</span><div class="acc-line">${icon('mail')}<span><b>${esc(me.email || '–')}</b>${store.legacy ? '<small>(ระบบหลังบ้านเวอร์ชันเก่า ยังไม่ต้องเข้าสู่ระบบ)</small>' : ''}</span>${conf.token ? `<button type="button" class="btn btn-ghost btn-sm" data-act="logout">${icon('logout')}ออกจากระบบ</button>${store.serverOutdated('1.0.8') ? '' : menu({ btnCls: 'btn-sm btn-ghost', title: 'ตัวเลือกการเข้าสู่ระบบ', items: [...(store.serverOutdated('1.0.34') ? [] : [{ act: 'my-logins', icon: 'clock', label: 'ประวัติการเข้าสู่ระบบของฉัน', sub: 'ดูว่าเข้าสู่ระบบเมื่อไร กี่เครื่อง และมีการใส่รหัสผิดหรือไม่' }]), { act: 'logout-all', icon: 'shield', label: 'ออกจากระบบทุกเครื่อง', sub: 'เช่น ลืมออกจากระบบบนเครื่องสาธารณะ หรือมือถือหาย' }] })}` : ''}</div>
      ${conf.token ? `<label class="check acc-shared"><input type="checkbox" id="acc-shared" ${conf.shared ? 'checked' : ''}><span>เครื่องนี้ใช้ร่วมกับผู้อื่น<small>ออกจากระบบเองเมื่อปิดเบราว์เซอร์ หรือไม่ได้ใช้งาน 30 นาที</small></span></label>` : ''}</div>`
    : mode === 'sharepoint' || mode === 'onedrive'
      ? `<div class="field"><span>บัญชี Microsoft</span><div class="acc-line">${icon('user')}<span><b>${esc(me.email || 'ยังไม่ได้ลงชื่อเข้าใช้')}</b></span>${me.email && !me.isAdmin ? '<button type="button" class="btn btn-ghost btn-sm" data-act="ms-signout">ออกจากระบบ Microsoft</button>' : ''}</div></div>`
      : `<label class="field"><span>อีเมลของคุณ <small class="muted">(ใช้ระบุบทบาทในโครงการ)</small></span><input id="me-email" type="email" value="${esc(conf.email)}" placeholder="name@egat.co.th"></label>`;
  return `<section class="panel">
    <header class="panel-head"><h2>บัญชีของฉัน</h2><span class="muted">${flags.map(esc).join('<span class="sep"></span>')}</span></header>
    <div class="form-grid">
      <label class="field"><span>ชื่อที่แสดง (ในบันทึก เรื่องขออนุมัติ และอีเมล)</span><input id="me-name" value="${esc(mode === 'gas' && !store.legacy ? me.name : conf.user)}" placeholder="เช่น นายช่างสมชาย"></label>
      ${emailField}
      <label class="field"><span>ธีม</span>
        <select id="me-theme">
          <option value="auto" ${conf.theme === 'auto' ? 'selected' : ''}>ตามระบบ</option>
          <option value="light" ${conf.theme === 'light' ? 'selected' : ''}>สว่าง</option>
          <option value="dark" ${conf.theme === 'dark' ? 'selected' : ''}>มืด</option>
        </select></label>
      <label class="field"><span>ขนาดตัวอักษร</span>
        <select id="me-text">
          <option value="md" ${!['lg', 'xl'].includes(conf.textSize) ? 'selected' : ''}>ปกติ</option>
          <option value="lg" ${conf.textSize === 'lg' ? 'selected' : ''}>ใหญ่ (110%)</option>
          <option value="xl" ${conf.textSize === 'xl' ? 'selected' : ''}>ใหญ่มาก (122%) — อ่านง่ายบนมือถือ</option>
        </select></label>
      <label class="field"><span>ความคมชัด</span>
        <select id="me-contrast">
          <option value="" ${!conf.contrast ? 'selected' : ''}>ตามเครื่อง (อัตโนมัติ)</option>
          <option value="high" ${conf.contrast === 'high' ? 'selected' : ''}>สูง — ตัวอักษรเข้ม เส้นขอบชัด ลิงก์ขีดเส้นใต้</option>
          <option value="normal" ${conf.contrast === 'normal' ? 'selected' : ''}>ปกติ</option>
        </select></label>
      <label class="field"><span>ความหนาแน่นของตารางและรายการ</span>
        <select id="me-density">
          <option value="" ${conf.density !== 'compact' ? 'selected' : ''}>สบายตา (ค่าเริ่มต้น)</option>
          <option value="compact" ${conf.density === 'compact' ? 'selected' : ''}>กระชับ — เห็นรายการได้มากขึ้นในหนึ่งหน้าจอ</option>
        </select></label>
      ${dictSupported() ? `<label class="field"><span>พูดแทนพิมพ์ (ปุ่มไมโครโฟนในช่องข้อความยาว)</span>
        <select id="me-dict"><option value="on" ${dictEnabled() ? 'selected' : ''}>แสดงปุ่มไมโครโฟน</option><option value="off" ${dictEnabled() ? '' : 'selected'}>ซ่อน</option></select></label>` : ''}
      <label class="field"><span>ทำงานจาก "งานของฉัน" เสร็จแล้ว</span>
        <select id="me-adv"><option value="on" ${advOn() ? 'selected' : ''}>กลับไปงานของฉันให้เอง (ทำงานถัดไปได้ทันที)</option><option value="off" ${advOn() ? '' : 'selected'}>อยู่ที่หน้านั้นต่อ</option></select></label>
      <label class="field"><span>รูปหน้างาน (รายงานประจำวัน ตรวจงาน รายการแก้ไข)</span>
        <select id="me-stamp"><option value="on" ${stampMode() === 'on' ? 'selected' : ''}>ประทับวันเวลาที่ถ่าย + ชื่อโครงการบนรูป</option><option value="gps" ${stampMode() === 'gps' ? 'selected' : ''}>ประทับ + พิกัด GPS ที่ถ่าย (ถ้ามีในรูป)</option><option value="off" ${stampMode() === 'off' ? 'selected' : ''}>ไม่ประทับ (ยังย่อรูปให้ส่งเร็ว)</option></select></label>
      <label class="field"><span>ภาพเคลื่อนไหว</span>
        <select id="me-motion">
          <option value="auto" ${(conf.motion || 'auto') === 'auto' ? 'selected' : ''}>ตามการตั้งค่าเครื่อง</option>
          <option value="full" ${conf.motion === 'full' ? 'selected' : ''}>เปิด</option>
          <option value="off" ${conf.motion === 'off' ? 'selected' : ''}>ปิด (หน้านิ่ง ประหยัดแบตเตอรี่)</option>
        </select></label>
      <div class="field"><span>มาสคอต${hasCustomPack() ? ` (${esc(mascotName())})` : ' (น้องดิ่ง)'}</span>
        <div class="msc-pick">${mascot({ pose: 'wave', size: 'xs', force: true })}
          <select id="me-mascot" aria-label="มาสคอต">
            <option value="on" ${mascotOn() ? 'selected' : ''}>แสดง — ทักทาย สอนการใช้งาน และแจ้งผล</option>
            <option value="off" ${mascotOn() ? '' : 'selected'}>ซ่อน (ใช้ไอคอนแทน)</option>
          </select></div></div>
      <div class="field"><span>ไกด์สอนการใช้งาน</span>
        <div class="row-actions">
          <select id="me-guide" aria-label="ปุ่มไกด์">
            <option value="show" ${guideHidden() ? '' : 'selected'}>แสดงปุ่มไกด์มุมขวาล่าง</option>
            <option value="hide" ${guideHidden() ? 'selected' : ''}>ซ่อนปุ่มไกด์ (เปิดบทเรียนจากหน้าคู่มือ)</option>
          </select>
          <button type="button" class="link-btn" data-act="guide-reset" title="ล้างสถานะ “เรียนแล้ว” ของบทเรียนทั้งหมดบนเครื่องนี้">${icon('refresh')}เริ่มบทเรียนใหม่</button>
        </div></div>
    </div>
    ${myProfileBlock()}
    ${myAwayBlock()}
    ${myRolesBlock()}
    ${mode === 'local' ? `
    <div class="actas-box">
      <h3 class="sub-h">${icon('users')}ทดลองใช้งานในนามผู้อื่น <small>เฉพาะโหมดทดลอง — ดูว่าผู้รับจ้าง กรรมการ หรือหัวหน้า เห็นและทำอะไรได้</small></h3>
      <div class="row-actions">
        <select id="me-actas" aria-label="ทดลองในนาม">
          <option value="">ตัวฉันเอง${conf.email ? ` (${esc(conf.email)})` : ''}</option>
          ${known.filter((k) => k.email !== R.norm(conf.email)).map((k) => `<option value="${esc(k.email)}" ${R.norm(conf.actAs) === k.email ? 'selected' : ''}>${esc(k.name || k.email)} — ${esc(R.ROLES[k.role]?.label || k.role)} (${esc(k.p)})</option>`).join('')}
        </select>
        <button type="button" class="btn" data-act="actas">${icon('user')}สลับผู้ใช้</button>
      </div>
      ${!known.length ? '<p class="hint">เพิ่มสมาชิกในโครงการก่อน (แท็บสมาชิกและสิทธิ์) หรือโหลดข้อมูลตัวอย่าง แล้วจึงสลับผู้ใช้ได้</p>' : ''}
    </div>` : ''}
  </section>`;
}

function bindAccount(el) {
  const mode = store.mode;
  el.querySelector('#me-name').addEventListener('change', async (e) => {
    const v = e.target.value.trim();
    if (!v) return;
    conf.user = v; saveConf();
    if (store.serverRules) {
      try { store.meta.me = await store.backend.updateMe(v); } catch (ex) { toast(ex.message, 'bad'); return; }
    }
    window.dispatchEvent(new Event('pt:conn'));
    toast('บันทึกชื่อแล้ว');
  });
  el.querySelector('#me-email')?.addEventListener('change', (e) => {
    const v = e.target.value.trim().toLowerCase();
    if (v && !R.validEmail(v)) { toast('อีเมลไม่ถูกต้อง', 'bad'); return; }
    conf.email = v; saveConf();
    window.dispatchEvent(new Event('pt:conn'));
    toast('บันทึกอีเมลแล้ว');
  });
  el.querySelector('#me-theme').addEventListener('change', (e) => { conf.theme = e.target.value; saveConf(); applyTheme(); });
  el.querySelector('#me-contrast')?.addEventListener('change', (e) => { conf.contrast = e.target.value; saveConf(); applyTheme(); toast(document.documentElement.dataset.contrast ? 'ใช้ความคมชัดสูง' : 'ใช้ความคมชัดปกติ', 'info'); });
  el.querySelector('#me-density')?.addEventListener('change', (e) => { conf.density = e.target.value; saveConf(); applyTheme(); toast(e.target.value === 'compact' ? 'ใช้มุมมองกระชับ' : 'ใช้มุมมองสบายตา', 'info'); });
  el.querySelector('#me-text')?.addEventListener('change', (e) => { conf.textSize = e.target.value; saveConf(); applyTheme(); toast(e.target.value === 'md' ? 'ใช้ตัวอักษรขนาดปกติ' : 'ขยายตัวอักษรแล้ว'); });
  el.querySelector('#me-adv')?.addEventListener('change', (e) => { try { e.target.value === 'on' ? localStorage.removeItem('pt.autoadv') : localStorage.setItem('pt.autoadv', '0'); } catch { /* ไม่มีที่เก็บ */ } toast('บันทึกแล้ว'); });
  el.querySelector('#me-dict')?.addEventListener('change', async (e) => { const on = e.target.value === 'on'; const m = await import('../dictate.js'); m.setEnabled(on); if (on) m.init(); });
  el.querySelector('#me-guide').addEventListener('change', (e) => { setGuideHidden(e.target.value === 'hide'); toast(e.target.value === 'hide' ? 'ซ่อนปุ่มไกด์แล้ว — เปิดบทเรียนได้จากหน้าคู่มือ' : 'แสดงปุ่มไกด์แล้ว', 'info'); });
  el.querySelector('[data-act="guide-reset"]').addEventListener('click', () => { resetGuide(); setGuideHidden(false); el.querySelector('#me-guide').value = 'show'; toast('ล้างสถานะบทเรียนแล้ว — เปิดบทเรียนได้จากปุ่มไกด์', 'info'); });
  el.querySelector('#me-mascot').addEventListener('change', (e) => { setMascotOn(e.target.value === 'on'); toast(e.target.value === 'on' ? `แสดง ${mascotName()} แล้ว` : 'ซ่อนมาสคอตแล้ว', 'info'); });
  el.querySelector('#me-stamp')?.addEventListener('change', (e) => { const v = e.target.value; setStampOn(v); toast(v === 'gps' ? 'รูปหน้างานจะมีวันเวลา ชื่อโครงการ และพิกัด GPS (ถ้ากล้องบันทึกไว้)' : v === 'on' ? 'รูปหน้างานจะมีวันเวลาที่ถ่ายและชื่อโครงการ' : 'ไม่ประทับวันเวลาบนรูปแล้ว'); });
  el.querySelector('#me-motion').addEventListener('change', (e) => { conf.motion = e.target.value; saveConf(); applyMotion(); toast(conf.motion === 'off' ? 'ปิดภาพเคลื่อนไหวแล้ว' : 'ตั้งค่าภาพเคลื่อนไหวแล้ว', 'info'); });
  el.querySelector('[data-act="actas"]')?.addEventListener('click', () => {
    conf.actAs = el.querySelector('#me-actas').value;
    saveConf();
    window.dispatchEvent(new Event('pt:conn'));
    toast(conf.actAs ? `ทดลองในนาม ${store.me.name || conf.actAs}` : 'กลับเป็นตัวเองแล้ว', 'info');
    location.hash = '#/';
  });
  el.querySelector('[data-act="my-logins"]')?.addEventListener('click', () => openMyLogins());
  // 1.0.35 ข้อมูลสำหรับแจ้งปัญหา (ไม่มีรหัสเข้าสู่ระบบ/ข้อมูลโครงการ)
  el.querySelector('[data-act="diag"]')?.addEventListener('click', async () => {
    let errs = [];
    try { errs = JSON.parse(sessionStorage.getItem('pt.errlog') || '[]'); } catch { errs = []; }
    const text = [
      `ระบบติดตามโครงการ เวอร์ชัน ${APP_VERSION}${store.mode === 'gas' && store.meta.version ? ` · Code.gs ${store.meta.version}` : ''}`,
      `ที่เก็บข้อมูล: ${store.backendLabel || store.mode} · ${store.online === false ? 'ออฟไลน์' : 'ออนไลน์'} · โครงการที่เห็น ${store.visibleProjects().length}`,
      `เบราว์เซอร์: ${navigator.userAgent}`,
      `หน้าจอ: ${window.innerWidth}×${window.innerHeight} · ภาษา ${navigator.language} · เวลา ${new Date().toString()}`,
      `ข้อผิดพลาดล่าสุด (${errs.length}):`,
      ...errs.slice(-10).map((x) => `- ${x.at} ${x.route} ${x.msg}${x.src ? ` (${x.src})` : ''}`),
    ].join('\n');
    try { await navigator.clipboard.writeText(text); toast('คัดลอกแล้ว — วางในอีเมลหรือแชตถึงผู้ดูแลระบบได้เลย', 'ok', 5000); }
    catch { openModal({ title: 'ข้อมูลสำหรับแจ้งปัญหา', body: `<textarea class="diag-box" rows="12" readonly>${esc(text)}</textarea><p class="hint">เลือกทั้งหมดแล้วคัดลอก</p>` }); }
  });
  // 1.0.34 เครื่องนี้ใช้ร่วมกับผู้อื่น (เปลี่ยนได้โดยไม่ต้องเข้าสู่ระบบใหม่ — มีผลกับรหัสที่เก็บในเครื่องและการออกจากระบบอัตโนมัติ)
  el.querySelector('#acc-shared')?.addEventListener('change', (e) => {
    conf.shared = e.target.checked;
    saveConf();
    store.persist(); // ย้ายข้อมูลที่ดึงมาไปเก็บตามโหมดใหม่
    if (conf.shared) {
      // 1.0.35 เครื่องที่ใช้ร่วมกับผู้อื่น: ไม่เหลือข้อมูลส่วนตัวในเครื่อง (ข้อมูลที่ดึงมา ร่างที่พิมพ์ค้าง ร่างแบบฟอร์ม ลายเซ็นที่จำไว้ คำค้นล่าสุด)
      try {
        localStorage.removeItem(`pt.cache.${conf.mode}.v1`);
        purgePrivate('local');
      } catch { /* ignore */ }
    }
    toast(conf.shared ? 'เครื่องนี้: ออกจากระบบเองเมื่อปิดเบราว์เซอร์ หรือไม่ได้ใช้งาน 30 นาที · ล้างร่างและลายเซ็นที่จำไว้ในเครื่องแล้ว' : 'เครื่องนี้: จำการเข้าสู่ระบบไว้ตามอายุปกติ', 'info', 5000);
  });
  el.querySelector('[data-act="logout-all"]')?.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ออกจากระบบทุกเครื่อง', message: 'ออกจากระบบบัญชีนี้บนทุกเครื่อง (รวมเครื่องนี้)? ทุกเครื่องต้องยืนยันอีเมลใหม่', ok: 'ออกจากระบบทุกเครื่อง', danger: true }))) return;
    try {
      const r = await store.backend.logoutAll();
      toast(`ออกจากระบบแล้ว ${r.removed || 0} เครื่อง`, 'ok', 5000);
    } catch (e) { toast(e.message, 'bad', 6000); }
    store.forget();
    window.dispatchEvent(new Event('pt:relogin'));
  });
  // 1.0.15 ผู้ใช้ที่ไม่ใช่ผู้ดูแลไม่เห็นส่วนการเชื่อมต่อ — ปุ่มออกจากระบบ Microsoft อยู่ที่บัญชีของฉัน
  el.querySelector('[data-act="ms-signout"]')?.addEventListener('click', () => el.querySelector('[data-act="sp-signout"], [data-act="od-signout"]')?.click());
  el.querySelector('[data-act="logout"]')?.addEventListener('click', async () => {
    if (!(await confirmBox({ title: 'ออกจากระบบ', message: 'ออกจากระบบบนเครื่องนี้? ต้องยืนยันอีเมลอีกครั้งเมื่อกลับมาใช้งาน', ok: 'ออกจากระบบ' }))) return;
    await store.backend.logout();
    store.forget();
    window.dispatchEvent(new Event('pt:relogin'));
  });
  void mode;
}

/** 1.0.15 สถานะการเชื่อมต่อของเครื่องนี้ (บอกชัดว่าแชร์กับทีมหรือไม่) */
function connStatus() {
  if (!store.cloud) {
    const n = store.data.projects.length;
    return `<p class="notice notice-warn conn-status" id="conn-status">${icon('device')}<span><b>เครื่องนี้ใช้โหมดทดลอง — ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น คนอื่นไม่เห็น</b>${n ? ` (มี ${n} โครงการ)` : ''}<br>
      ทำงานร่วมกับทีม: ผู้ดูแลติดตั้งระบบหลังบ้าน (Google Drive/SharePoint/OneDrive) แล้วส่ง <b>"ลิงก์เชิญทีม"</b> ให้ทุกคนเปิด — การเปิดลิงก์เว็บธรรมดาจะได้โหมดทดลองของแต่ละเครื่องแยกกัน</span></p>`;
  }
  if (store.lastError) return ''; // แสดงในกล่องข้อผิดพลาดด้านล่างแล้ว
  if (store.needLogin) return `<p class="notice notice-warn conn-status" id="conn-status">${icon('lock')}<span><b>เชื่อมต่อ ${esc(store.backendLabel)} แล้ว แต่ยังไม่ได้เข้าสู่ระบบ</b> — เข้าสู่ระบบด้วยอีเมลของคุณเพื่อเห็นโครงการของทีม</span></p>`;
  if (!store.online) return `<p class="notice notice-warn conn-status" id="conn-status">${icon('cloud')}<span><b>เชื่อมต่อ ${esc(store.backendLabel)} ไม่ได้ตอนนี้</b> — แสดงข้อมูลที่บันทึกไว้ล่าสุด กด "ดึงข้อมูลล่าสุด" เพื่อลองใหม่</span></p>`;
  return `<p class="notice notice-ok conn-status" id="conn-status">${icon('check')}<span><b>เชื่อมต่อข้อมูลของทีมแล้ว (${esc(store.backendLabel)})</b>${store.me?.email ? ` — เข้าสู่ระบบเป็น ${esc(store.me.email)}${store.me.isAdmin ? ' (ผู้ดูแลระบบ)' : ''}` : ''} ${store.me?.isAdmin ? ' · ส่ง "ลิงก์เชิญทีม" ให้สมาชิกเพื่อเชื่อมเครื่องของเขา' : ''}</span></p>`;
}

// =============================================================
// ผู้ใช้และสิทธิ์ของระบบ (ผู้ดูแลระบบ)
// =============================================================
function systemSection(me, S) {
  if (store.legacy) return '';
  if (store.cloud && !me.isAdmin) return ''; // 1.0.15 รายชื่อผู้ดูแล/ผู้บริหาร/ผู้สร้างโครงการ — เฉพาะผู้ดูแลระบบ
  const dis = me.isAdmin ? '' : 'disabled';
  const mode = store.mode;
  const noAdmins = mode === 'sharepoint' && !R.parseList(S.admins).length;
  const gasAdmin = mode === 'gas' && me.isAdmin;
  const approval = mode === 'gas' && R.approvalOn(S);
  const regOk = mode === 'gas' && !store.serverOutdated('1.0.15');
  const openLogin = gasAdmin && !R.parseList(S.projectCreators).length && !approval;
  return `<section class="panel" id="sys-users">
    ${gasAdmin && store.serverOutdated('1.0.8') ? `<p class="notice notice-warn">${icon('shield')}<span><b>มีการปรับปรุงความปลอดภัยของ Code.gs (1.0.8)</b> — ระงับอีเมลที่ใส่รหัสผิดหลายครั้งและแจ้งผู้ดูแล · ลิงก์ในอีเมลใช้เฉพาะลิงก์ที่ผู้ดูแลตั้ง · ออกจากระบบทุกเครื่อง · ซ่อนรายชื่ออีเมลภายในจากผู้รับจ้าง — วาง Code.gs ใหม่ แล้ว "จัดการการทำให้ใช้งานได้ › แก้ไข › เวอร์ชันใหม่"</span></p>`
    : gasAdmin && store.serverOutdated('1.0.9') ? `<p class="notice notice-warn">${icon('shield')}<span><b>มี Code.gs เวอร์ชัน 1.0.9</b> — เซิร์ฟเวอร์ตรวจข้อมูลเข้มขึ้น (รหัสข้อมูล วันที่และปริมาณงานในบันทึกความคืบหน้า ไฟล์นำเข้า) กันข้อมูลผิดรูปแบบทำให้ระบบใช้งานไม่ได้ — วาง Code.gs ใหม่ แล้ว "จัดการการทำให้ใช้งานได้ › แก้ไข › เวอร์ชันใหม่"</span></p>` : ''}
    <header class="panel-head"><h2>ผู้ใช้และสิทธิ์ของระบบ</h2>${gasAdmin && !store.serverOutdated('1.0.8') ? menu({ btnCls: 'btn-sm btn-ghost', title: 'เครื่องมือความปลอดภัย', items: [{ act: 'revoke', icon: 'shield', label: 'บังคับออกจากระบบ / ปลดล็อกอีเมล', sub: 'ออกจากระบบทุกเครื่องของอีเมลนั้น และปลดการระงับจากการใส่รหัสผิด' }] }) : ''}<span class="muted">${me.isAdmin ? 'ผู้ดูแลระบบแก้ไขได้' : 'ดูได้อย่างเดียว — แก้ไขได้เฉพาะผู้ดูแลระบบ'}</span></header>
    ${noAdmins ? `<div class="notice notice-warn">${icon('alert')}<div><b>ยังไม่ได้กำหนดผู้ดูแลระบบ</b><span>ตอนนี้ทุกคนที่เข้าไซต์ได้มีสิทธิ์ผู้ดูแลระบบ ใส่อีเมลของคุณในช่องผู้ดูแลระบบเพื่อจำกัดสิทธิ์</span></div></div>` : ''}
    <div class="form-grid">
      <label class="field"><span>ผู้ดูแลระบบ <small class="muted">ดูและแก้ได้ทุกโครงการ เปลี่ยนค่ากลางได้</small></span>
        <textarea id="sy-admins" rows="2" ${dis} placeholder="อีเมล คั่นด้วยจุลภาค">${esc(listText(S.admins))}</textarea>
        ${mode === 'gas' ? '<small class="hint">บัญชีที่ติดตั้ง Apps Script เป็นผู้ดูแลระบบเสมอ</small>' : ''}
        ${mode === 'onedrive' ? '<small class="hint">เจ้าของ OneDrive ที่เก็บโฟลเดอร์หลักเป็นผู้ดูแลระบบเสมอ</small>' : ''}</label>
      <label class="field"><span>ผู้บริหาร <small class="muted">ดูได้ทุกโครงการ (อ่านอย่างเดียว) และสร้างโครงการของตนเองได้</small></span>
        <textarea id="sy-execs" rows="2" ${dis} placeholder="อีเมล คั่นด้วยจุลภาค">${esc(listText(S.executives))}</textarea></label>
      <div class="field span-2"><span>คนในแผนก <small class="muted">สร้างโครงการได้ (ทำหน้าที่ผู้ควบคุมงาน) · ดูข้อมูลทุกโครงการ — โครงการที่ไม่ได้เป็นสมาชิกดูได้อย่างเดียว · คุยในห้องแผนก · นัดประชุมแผนก — ใส่เป็นอีเมลรายคน</small></span>
        <textarea id="sy-dept" rows="3" ${dis} placeholder="อีเมลของคนในแผนก คั่นด้วยจุลภาค">${esc(listText(S.deptMembers))}</textarea>
        ${me.isAdmin ? `<div class="row-actions"><button type="button" class="btn btn-sm btn-ghost" data-act="dept-fill">${icon('users')}เพิ่มเจ้าของโครงการทุกโครงการ</button></div>` : ''}
        <small class="hint">${icon('shield')}<b>ผู้ควบคุมงานนอกแผนก</b> ไม่ต้องใส่ที่นี่ — ให้ขอเข้าร่วมเฉพาะโครงการ (ลงทะเบียน › "ผู้ควบคุมงาน (นอกแผนก)") หรือเจ้าของโครงการเพิ่มเป็นสมาชิกตำแหน่งผู้ควบคุมงาน จะเห็นและทำงานได้เฉพาะโครงการนั้น สร้างโครงการใหม่ไม่ได้</small></div>
      <label class="field span-2"><span>ผู้สร้างโครงการเพิ่มเติม <small class="muted">ไม่บังคับ — คนในแผนกและผู้ดูแลระบบสร้างโครงการได้อยู่แล้ว ใส่เฉพาะกรณีพิเศษ (อีเมลรายคน) · ผู้ที่อยู่ในช่องนี้เห็นเฉพาะโครงการของตนเอง</small></span>
        <input id="sy-creators" ${dis} value="${esc(listText(S.projectCreators))}" placeholder="เว้นว่างได้">
        ${creatorsReview(S)}
        ${openLogin ? `<span class="notice notice-warn sy-open">${icon('alert')}<span><b>ยังเปิดกว้าง:</b> ทุกคนที่มีลิงก์เชิญเข้าสู่ระบบและสร้างโครงการได้ (รวมผู้รับจ้างภายนอก) — แนะนำให้ติ๊ก "ผู้ใช้ใหม่ต้องลงทะเบียนและได้รับอนุมัติก่อน" ด้านล่าง แล้วใส่รายชื่อคนในแผนก</span></span>` : ''}
        ${mode === 'gas' ? '<small class="hint">ผู้ที่เข้าสู่ระบบได้: ผู้ดูแลระบบ ผู้บริหาร คนในแผนก ผู้สร้างโครงการเพิ่มเติม และสมาชิกของโครงการใดโครงการหนึ่ง</small>' : ''}</label>
    </div>
    ${regOk ? `<h3 class="sub-h" id="sys-access">การลงทะเบียนขอสิทธิ์${me.isAdmin && store.accessQueue('admin').length ? ` <span class="tag tag-bad">รออนุมัติ ${store.accessQueue('admin').length}</span>` : ''}</h3>
    <label class="check check-block"><input type="checkbox" id="sy-approval" ${approval ? 'checked' : ''} ${dis}>
      <span>ผู้ใช้ใหม่ต้องลงทะเบียนและได้รับอนุมัติก่อน<small>ผู้ที่ยังไม่มีสิทธิ์ยืนยันอีเมลด้วยรหัส แล้วกรอกแบบขอสิทธิ์ — คนในแผนกและผู้บริหาร: ผู้ดูแลระบบอนุมัติ · ผู้ควบคุมงานนอกแผนก ผู้รับจ้าง คณะกรรมการ และตำแหน่งอื่นในโครงการ: ผู้ควบคุมงานที่สร้างโครงการอนุมัติ (ในอีเมลหรือหน้าสมาชิกของโครงการ) · ผู้ที่อยู่ในรายชื่อคนในแผนกไม่ต้องขอ</small></span></label>
    ${me.isAdmin ? accessQueueHTML(store.accessQueue('admin'), store.accessDone('admin')) || '<p class="muted small">ยังไม่มีคำขอเป็นคนในแผนก/ผู้บริหาร</p>' : ''}` : ''}
    ${mode === 'gas' ? securityPolicyHTML(S, dis) : ''}
    <h3 class="sub-h">ระยะเวลาพิจารณาเรื่องขออนุมัติ (ค่าเริ่มต้นของทุกโครงการ)</h3>
    <div class="form-grid form-grid-3">
      <label class="field"><span><i class="dot dot-warn"></i>สีเหลืองเมื่อค้างเกิน (วัน)</span><input id="sy-warn" type="number" min="1" value="${esc(S.slaWarnDays)}" ${dis}></label>
      <label class="field"><span><i class="dot dot-late"></i>สีแดงเมื่อค้างเกิน (วัน)</span><input id="sy-late" type="number" min="1" value="${esc(S.slaLateDays)}" ${dis}></label>
      <label class="field"><span>ลิงก์ของเว็บที่ใส่ในอีเมล</span><input id="sy-url" value="${esc(S.appUrl)}" placeholder="${esc(location.href.split('#')[0])}" ${dis}></label>
    </div>
    ${mode === 'sharepoint' || mode === 'onedrive' ? `
    <label class="check check-block"><input type="checkbox" id="sy-spmail" ${S.spMail ? 'checked' : ''} ${dis}>
      <span>ส่งอีเมลแจ้งเตือนผ่าน Microsoft 365<small>ส่งจากบัญชีของผู้ที่ทำรายการ (ต้องเพิ่มสิทธิ์ Mail.Send แบบ Delegated ในแอปที่ลงทะเบียน) — ถ้าปิดไว้ ระบบแจ้งเตือนในหน้า "งานของฉัน" อย่างเดียว</small></span></label>` : ''}
    ${mode === 'gas' && store.meta.mailQuota != null ? `<p class="hint">${icon('mail')}โควตาส่งอีเมลของ Google คงเหลือวันนี้ ${esc(store.meta.mailQuota)} ผู้รับ ${store.meta.sendEmail === false ? '· ปิดการส่งอีเมลไว้ใน Code.gs (SEND_EMAIL)' : ''}</p>` : ''}
    ${mode === 'local' ? `<p class="hint">${icon('mail')}โหมดทดลองไม่ได้ส่งอีเมลจริง — ดูอีเมลที่ระบบสร้างได้ที่ "กล่องอีเมลจำลอง" ด้านล่าง</p>` : ''}
    ${me.isAdmin ? `<div class="save-row"><button type="button" class="btn btn-primary" data-act="save-sys">${icon('check')}บันทึกผู้ใช้และสิทธิ์</button></div>` : ''}
  </section>`;
}

function bindSystem(el) {
  bindAccessQueue(el, () => window.dispatchEvent(new Event('pt:rerender')));
  el.querySelector('[data-act="dept-fill"]')?.addEventListener('click', () => {
    const box = el.querySelector('#sy-dept');
    const set = new Set(R.parseList(box.value));
    // 1.0.24 เฉพาะเจ้าของโครงการ (ผู้ควบคุมงานที่เป็นสมาชิกโครงการอาจเป็นคนนอกแผนก — เพิ่มเองถ้าใช่)
    for (const p of store.data.projects) for (const m of R.members(p)) if (m.role === 'owner') set.add(m.email);
    box.value = [...set].join(', ');
    toast(`รายชื่อคนในแผนก ${set.size} คน — ตรวจว่าไม่มีคนนอกแผนก แล้วกด "บันทึกผู้ใช้และสิทธิ์"`, 'info', 7000);
  });
  // 1.0.24 ทบทวนผู้สร้างโครงการที่ไม่ได้อยู่ในแผนก: ย้ายเข้าแผนก หรือเอาออก (แก้ในช่อง แล้วกดบันทึก)
  el.querySelector('#sy-creators-review')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cr]');
    if (!b) return;
    const v = b.dataset.v;
    const cr = el.querySelector('#sy-creators');
    const dept = el.querySelector('#sy-dept');
    const without = (list, x) => R.parseList(list).filter((y) => y.toLowerCase() !== x.toLowerCase());
    if (b.dataset.cr === 'to-dept' || b.dataset.cr === 'drop') cr.value = without(cr.value, v).join(', ');
    if (b.dataset.cr === 'to-dept') dept.value = [...new Set([...R.parseList(dept.value), v])].join(', ');
    b.closest('li')?.remove();
    toast(b.dataset.cr === 'to-dept' ? `ย้าย ${v} ไปคนในแผนกแล้ว` : `เอา ${v} ออกจากผู้สร้างโครงการแล้ว`, 'info');
    toast('กด "บันทึกผู้ใช้และสิทธิ์" เพื่อใช้งาน', 'info', 5000);
  });
  el.querySelector('[data-act="revoke"]')?.addEventListener('click', async () => {
    const email = await promptBox({ title: 'บังคับออกจากระบบ / ปลดล็อกอีเมล', label: 'อีเมลของผู้ใช้', placeholder: 'name@example.com' });
    if (!email) return;
    if (!R.validEmail(email)) { toast('อีเมลไม่ถูกต้อง', 'bad'); return; }
    try {
      const r = await store.backend.revokeSessions(email.trim());
      toast(`ออกจากระบบ ${r.removed || 0} เครื่อง และปลดล็อกการเข้าสู่ระบบของ ${email.trim()} แล้ว`, 'ok', 6000);
    } catch (ex) { toast(ex.message, 'bad', 6000); }
  });
  el.querySelector('[data-act="save-sys"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const lists = {};
    for (const [id, key] of [['sy-admins', 'admins'], ['sy-execs', 'executives'], ['sy-creators', 'projectCreators'], ['sy-dept', 'deptMembers']]) {
      const items = R.parseList(el.querySelector(`#${id}`).value);
      if (key === 'deptMembers' && items.some((x) => x.startsWith('@'))) { toast('สมาชิกแผนกต้องเป็นอีเมลรายคน (ไม่รับโดเมน เพื่อไม่ให้คนนอกแผนกเห็นข้อมูล)', 'bad', 6000); return; }
      const bad = items.find((x) => !(x.startsWith('@') ? /^@[^\s@]+\.[^\s@]+$/.test(x) : R.validEmail(x)));
      if (bad) { toast(`"${bad}" ไม่ใช่อีเมลหรือโดเมนที่ถูกต้อง`, 'bad'); return; }
      lists[key] = items.join(', ');
    }
    const me = store.me;
    if (store.mode !== 'gas' && !(store.mode === 'onedrive' && store.backend.isDriveOwner()) && lists.admins && !R.listHas(lists.admins, me.email)) {
      if (!(await confirmBox({ title: 'ไม่มีอีเมลของคุณในผู้ดูแลระบบ', message: `เมื่อบันทึกแล้ว ${esc(me.email || 'คุณ')} จะไม่ใช่ผู้ดูแลระบบอีกต่อไป ต้องการบันทึกต่อหรือไม่`, ok: 'บันทึกต่อ', danger: true }))) return;
    }
    const warn = Math.max(1, Math.round(+el.querySelector('#sy-warn').value || 7));
    const late = Math.max(1, Math.round(+el.querySelector('#sy-late').value || 14));
    if (late < warn) { toast('จำนวนวันของสีแดงต้องไม่น้อยกว่าสีเหลือง', 'bad'); return; }
    const url = el.querySelector('#sy-url').value.trim();
    if (url && !/^https?:\/\//.test(url)) { toast('ลิงก์ของเว็บต้องขึ้นต้นด้วย https://', 'bad'); return; }
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveSettings({
        ...lists, slaWarnDays: warn, slaLateDays: late, appUrl: url,
        ...(el.querySelector('#sy-approval') ? { accessApproval: el.querySelector('#sy-approval').checked ? '1' : '0' } : {}),
        ...(el.querySelector('#sy-spmail') ? { spMail: el.querySelector('#sy-spmail').checked } : {}),
        ...(el.querySelector('#sy-inactive') ? { inactiveDays: +el.querySelector('#sy-inactive').value || 0, closedGraceDays: +el.querySelector('#sy-closed').value || 0, previewWatermark: el.querySelector('#sy-wm').value } : {}),
      });
      if (store.serverRules) await store.refresh();
      toast('บันทึกผู้ใช้และสิทธิ์แล้ว');
      window.dispatchEvent(new Event('pt:conn'));
    } catch (ex) { toast(ex.message, 'bad', 6000); }
    setBusy(btn, false);
  });
}

// =============================================================
// อีเมลอัตโนมัติ: เตือนงานค้าง รายงานประจำวัน/สัปดาห์/เดือน (1.0.5)
// =============================================================
function jobsSection(me, S) {
  if (store.legacy || !me.isAdmin) return '';
  const hours = (v) => Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === v ? 'selected' : ''}>${String(h).padStart(2, '0')}:00 น.</option>`).join('');
  const jobs = store.meta.jobs;
  const block = mailBlocker();
  const status = store.serverOutdated('1.0.5')
    ? `<p class="notice notice-warn">${icon('alert')}<span><b>Code.gs ยังเป็นเวอร์ชัน ${esc(store.meta.version || 'เก่า')}</b> — วาง Code.gs 1.0.5 รันฟังก์ชัน setup แล้ว Deploy เวอร์ชันใหม่ จึงจะส่งรายงานและบันทึกรายงานประจำวันได้ (เตือนงานค้างเดิมยังทำงานอยู่)</span></p>`
    : store.serverRules
    ? (jobs?.hourly
      ? `<p class="notice notice-ok">${icon('check')}<span>ตัวตั้งเวลาของ Google ทำงานอยู่ (ตรวจทุกชั่วโมง แล้วส่งตามเวลาที่ตั้งด้านล่าง)${jobs.quota != null ? ` · โควตาอีเมลคงเหลือวันนี้ ${esc(jobs.quota)} ผู้รับ` : ''}</span><button type="button" class="btn btn-sm" data-act="jobs-install">${icon('refresh')}ติดตั้งใหม่</button></p>`
      : `<p class="notice notice-warn">${icon('alert')}<span><b>ยังไม่ได้ติดตั้งตัวตั้งเวลาส่งอีเมลอัตโนมัติ</b>${jobs?.legacy ? ' (มีตัวตั้งเวลาเตือนงานค้างของเวอร์ชันเก่า)' : ''} — กดติดตั้ง หรือรันฟังก์ชัน installTriggers ใน Apps Script</span><button type="button" class="btn btn-sm btn-primary" data-act="jobs-install">${icon('clock')}ติดตั้งตัวตั้งเวลา</button></p>`)
    : store.mode === 'local'
      ? `<p class="notice">${icon('mail')}<span>โหมดทดลอง: เมื่อถึงเวลา หน้าหลักจะแสดงปุ่มให้ส่ง และอีเมลจะเก็บใน "กล่องอีเมลจำลอง"</span></p>`
      : `<p class="notice ${block ? 'notice-warn' : ''}">${icon(block ? 'alert' : 'mail')}<span>${block ? esc(block) : `Microsoft 365 ไม่มีเซิร์ฟเวอร์ของระบบที่ส่งอีเมลเองตามเวลา — เมื่อถึงเวลา หน้าหลักของผู้ดูแลระบบจะแสดงปุ่ม "ส่ง" (ส่งจากบัญชีของผู้ดูแล) หรือเปิด "ส่งอัตโนมัติเมื่อผู้ดูแลระบบเปิดแอป" ด้านล่าง`}</span></p>`;
  // 1.0.26 ตั้งค่าแยกรายชนิด · 1.0.27 ตั้งค่าแยกรายโครงการ + ส่งทดสอบถึงตัวเอง
  const r = R.mailRules(S);
  return `<section class="panel" id="s-jobs">
    <header class="panel-head"><h2>${icon('mail')}อีเมลอัตโนมัติ — ส่งอะไร ถึงใคร วันไหน กี่โมง</h2><span class="muted">เวลาประเทศไทย</span></header>
    ${status}
    <p class="mj-scope-h"><b>ค่าเริ่มต้นของทุกโครงการ</b> <span class="muted small">— โครงการที่ตั้งค่าเองด้านล่างใช้ค่าของโครงการแทน (รายงานประจำวัน/สัปดาห์)</span></p>
    ${mailCardsHTML(r)}
    ${incidentMailHTML(r)}
    ${store.direct ? `<label class="check check-block"><input type="checkbox" id="jb-auto" ${S.clientAutoSend ? 'checked' : ''}><span>ส่งอัตโนมัติเมื่อผู้ดูแลระบบเปิดแอปหลังถึงเวลา<small>ส่งจากบัญชีของผู้ดูแลคนแรกที่เปิดแอป ถ้าวันนั้นไม่มีผู้ดูแลเปิดแอป อีเมลรอบนั้นจะไม่ถูกส่ง</small></span></label>` : ''}
    <p class="hint">${icon('shield')}ทุกคนปรับการรับอีเมลของตนเองได้โดยให้เจ้าของโครงการเปลี่ยน "การรับอีเมล" ในแท็บสมาชิกและสิทธิ์ (ทุกเรื่อง / ผลการพิจารณา / เฉพาะเรื่องของตน / ไม่รับ)</p>
    <div class="save-row"><button type="button" class="btn btn-primary" data-act="save-jobs">${icon('check')}บันทึกการตั้งเวลา</button></div>
    ${projectMailBlock(S)}
    ${backupBlock(jobs)}
  </section>`;
}

/** 1.0.46 ผู้รับอีเมลแจ้งเหตุด้านความปลอดภัย (ส่งทันทีที่มีผู้บาดเจ็บ/ทรัพย์สินเสียหาย — ไม่มีตารางเวลา) */
function incidentMailHTML(r) {
  const x = r.incident || { to: ['owner', 'supervisor'], extra: [] };
  const old = store.mode === 'gas' && store.serverOutdated('1.0.46');
  return `<article class="mj-card mj-inc" id="mj-inc">
    <header class="mj-head"><b>${icon('alert')}แจ้งเหตุด้านความปลอดภัย</b><span class="mj-when">ส่งทันทีเมื่อแจ้งเหตุบาดเจ็บ/ทรัพย์สินเสียหาย</span></header>
    <div class="mj-body">
      ${old ? `<p class="notice notice-warn">${icon('alert')}<span>ใช้ผู้รับที่ตั้งตรงนี้ได้หลังอัปเดต Code.gs เป็น 1.0.46 (ตอนนี้ส่งถึงผู้ควบคุมงาน)</span></p>` : ''}
      <div class="mj-row"><span class="mj-k">ส่งถึง</span><div class="mj-to" role="group" aria-label="ผู้รับอีเมลแจ้งเหตุ">${R.MAIL_TO_KINDS.incident.map((t) => `<label class="mj-chip mj-chip-w"><input type="checkbox" data-mi-to value="${t}" ${x.to.includes(t) ? 'checked' : ''}><span>${esc(R.MAIL_TO[t].label)}</span></label>`).join('')}</div></div>
      <label class="field mj-extra"><span>อีเมลเพิ่มเติม <small class="muted">เช่น เจ้าหน้าที่ความปลอดภัย (จป.) หัวหน้ากอง · คั่นด้วยจุลภาค</small></span><input data-mi-extra value="${esc(x.extra.join(', '))}" placeholder="safety@egat.co.th"></label>
      <p class="hint mj-who">ไม่ส่งสำเนาถึงผู้แจ้งเอง · "ผู้รับจ้าง" = ผู้รับจ้างทุกคนในโครงการ (เลือกเมื่อต้องการให้รู้ทันทีเมื่อผู้ควบคุมงานแจ้ง) · ส่งทุกครั้งที่กด "แจ้งเหตุ" · เกือบเกิดอุบัติเหตุบันทึกอย่างเดียว</p>
    </div></article>`;
}
const readIncMail = (sec) => ({ to: [...sec.querySelectorAll('[data-mi-to]:checked')].map((i) => i.value), extra: R.parseList(sec.querySelector('[data-mi-extra]')?.value || '') });

/** 1.0.24 ผู้สร้างโครงการที่ไม่ได้อยู่ในรายชื่อคนในแผนก (รวมโดเมนทั้งโดเมน) — ให้ผู้ดูแลทบทวน */
function creatorsReview(S) {
  const dept = R.parseList(S.deptMembers).map((x) => x.toLowerCase());
  const extra = R.parseList(S.projectCreators).filter((x) => !dept.includes(x.toLowerCase()));
  if (!extra.length || !store.me?.isAdmin) return '';
  return `<div class="notice notice-warn sy-review"><span>${icon('alert')}</span><div><b>ทบทวนผู้สร้างโครงการ ${extra.length} รายการ</b> — สร้างโครงการได้ทั้งที่ไม่อยู่ในรายชื่อคนในแผนก${extra.some((x) => x.startsWith('@')) ? ' · <b>โดเมนทั้งโดเมน</b> (เช่น @egat.co.th) ทำให้ทุกคนในหน่วยงาน รวมผู้ควบคุมงานนอกแผนก สร้างโครงการได้' : ''}
    <ul class="sy-crlist" id="sy-creators-review">${extra.map((x) => `<li><code>${esc(x)}</code>
      ${x.startsWith('@') ? '' : `<button type="button" class="btn btn-sm" data-cr="to-dept" data-v="${esc(x)}">${icon('users')}ย้ายไปคนในแผนก</button>`}
      <button type="button" class="btn btn-sm btn-ghost" data-cr="drop" data-v="${esc(x)}">${icon('x')}เอาออก</button></li>`).join('')}</ul></div></div>`;
}

/** 1.0.22 สำรองข้อมูลอัตโนมัติ (Google Sheet) — แสดงเฉพาะระบบหลังบ้าน Google */
function backupBlock(jobs) {
  if (store.mode !== 'gas') return '';
  if (store.serverOutdated('1.0.22')) return `<div class="bk-box"><h3>${icon('shield')}สำรองข้อมูลอัตโนมัติ</h3><p class="notice notice-warn">${icon('alert')}<span>ใช้ได้หลังวาง Code.gs 1.0.22 และ Deploy เวอร์ชันใหม่ — ระบบจะคัดลอกไฟล์ Google Sheet ฐานข้อมูลเก็บไว้ทุกคืน</span></p></div>`;
  const b = jobs?.backup || {};
  const keep = jobs?.backupKeep || 30;
  const hr = String(jobs?.backupHour ?? 2).padStart(2, '0');
  const last = b.at ? `${b.error ? 'ไม่สำเร็จ' : 'ล่าสุด'} ${esc(fmt.dateTime(b.at))}${b.error ? ` — ${esc(b.error)}` : ` · เก็บไว้ ${esc(b.count || 1)} ชุด`}` : 'ยังไม่เคยสำรอง (ครั้งแรกจะทำในคืนนี้ หรือกด "สำรองตอนนี้")';
  return `<div class="bk-box"><h3>${icon('shield')}สำรองข้อมูลอัตโนมัติ</h3>
    <p class="muted small">ทุกคืนหลัง ${hr}:00 น. ระบบคัดลอกไฟล์ Google Sheet ฐานข้อมูลไว้ในโฟลเดอร์ "สำรองข้อมูลอัตโนมัติ" ใต้โฟลเดอร์หลักของระบบ เก็บล่าสุด ${esc(keep)} ชุด (ชุดเก่ากว่านั้นไปอยู่ถังขยะของ Drive อีก 30 วัน) · รูปและไฟล์เอกสารอยู่ใน Google Drive อยู่แล้ว</p>
    <p class="${b.error ? 'notice notice-warn' : 'notice'}">${icon(b.error ? 'alert' : 'check')}<span>${last}</span>
      ${b.folderUrl && safeUrl(b.folderUrl) ? `<a class="btn btn-sm" href="${esc(safeUrl(b.folderUrl))}" target="_blank" rel="noopener noreferrer">${icon('folder')}เปิดโฟลเดอร์สำรอง</a>` : ''}
      <button type="button" class="btn btn-sm" data-act="backup-now">${icon('refresh')}สำรองตอนนี้</button></p>
  </div>`;
}

/** 1.0.27 ตั้งค่าอีเมลแยกรายโครงการ (รายงานประจำวัน/สัปดาห์) — ตารางโครงการที่ใช้ค่าเริ่มต้น/กำหนดเอง */
function projectMailBlock(S) {
  if (store.mode === 'gas' && store.serverOutdated('1.0.27')) return `<div class="mj-proj"><h3>${icon('folder')}ตั้งค่าแยกรายโครงการ</h3><p class="notice notice-warn">${icon('alert')}<span>ใช้ได้หลังอัปเดต Code.gs เป็น 1.0.27</span></p></div>`;
  const list = store.visibleProjects().filter((p) => !['done', 'cancelled'].includes(p.status));
  if (!list.length) return '';
  const g = R.mailRules(S);
  const sum = (p, k) => {
    const x = R.mailRules(S, p)[k];
    const t = x.on ? R.scheduleText(x, k) : 'ไม่ส่ง';
    return R.isCustomMail(p, k) ? `<b>${esc(t)}</b><small class="muted"> · ${x.to.length + x.extra.length} กลุ่ม/อีเมล</small>` : `<span class="muted">ค่าเริ่มต้น (${esc(g[k].on ? R.scheduleText(g[k], k) : 'ไม่ส่ง')})</span>`;
  };
  return `<div class="mj-proj" id="mj-proj"><h3>${icon('folder')}ตั้งค่าแยกรายโครงการ <small class="muted">${list.length} โครงการ</small></h3>
    <p class="muted small">แต่ละโครงการเลือกได้ว่าจะส่งรายงานประจำวัน/ประจำสัปดาห์ วันไหน กี่โมง ถึงใคร — ไม่ได้ตั้งไว้ = ใช้ค่าเริ่มต้นด้านบน · เจ้าของโครงการตั้งเองได้ที่ ตั้งค่าโครงการ</p>
    <div class="table-wrap"><table class="mj-ptable"><thead><tr><th>โครงการ</th><th>รายงานประจำวัน</th><th>รายงานประจำสัปดาห์</th><th></th></tr></thead>
    <tbody>${list.map((p) => `<tr><td><b>${esc(p.code ? `${p.code} ` : '')}</b>${esc(p.name)}</td><td>${sum(p, 'daily')}</td><td>${sum(p, 'weekly')}</td>
      <td class="r"><button type="button" class="btn btn-sm" data-mj-proj="${esc(p.id)}">${icon('edit')}ตั้งค่า</button></td></tr>`).join('')}</tbody></table></div></div>`;
}

function bindJobs(el) {
  const sec = el.querySelector('#s-jobs');
  if (!sec) return;
  sec.querySelector('[data-act="jobs-install"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังติดตั้ง…');
    try {
      store.meta.jobs = await store.backend.jobs('install');
      toast('ติดตั้งตัวตั้งเวลาส่งอีเมลอัตโนมัติแล้ว');
      renderSettings(el);
    } catch (ex) { toast(`${ex.message} — เปิด Apps Script แล้วรันฟังก์ชัน installTriggers แทน`, 'bad', 8000); setBusy(btn, false); }
  });
  sec.querySelector('[data-act="backup-now"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังสำรอง…');
    try {
      store.meta.jobs = await store.backend.jobs('backup');
      toast(`สำรองข้อมูลแล้ว — ${store.meta.jobs.backup?.name || 'ไฟล์ใหม่ในโฟลเดอร์สำรอง'}`);
      renderSettings(el);
    } catch (ex) { toast(`สำรองข้อมูลไม่สำเร็จ: ${ex.message}`, 'bad', 8000); setBusy(btn, false); }
  });
  sec.querySelectorAll('[data-mj-proj]').forEach((b) => b.addEventListener('click', () => openProjectMail(b.dataset.mjProj, () => renderSettings(el))));
  const cardsRoot = sec.querySelector('.mj-list').parentElement;
  const readAll = () => ({ ...readMailCards(cardsRoot), incident: readIncMail(sec) });
  let start = JSON.stringify(readAll());
  const save = async (btn) => {
    const raw = readAll();
    if (!(await checkMailCards(cardsRoot, raw))) return false;
    const badInc = raw.incident.extra.find((x) => !R.validEmail(x));
    if (badInc) { toast(`"${badInc}" ไม่ใช่อีเมลที่ถูกต้อง`, 'bad'); sec.querySelector('[data-mi-extra]')?.focus(); return false; }
    if (!raw.incident.to.length && !raw.incident.extra.length) { toast('เลือกผู้รับอีเมลแจ้งเหตุอย่างน้อย 1 กลุ่ม — เหตุบาดเจ็บต้องมีคนรู้ทันที', 'bad', 6000); return false; }
    const rules = R.mailRules({ mailRules: raw });
    if (btn) setBusy(btn, true, 'กำลังบันทึก…');
    try {
      await store.saveSettings({
        mailRules: JSON.stringify(rules),
        // ค่าเดิม (ให้ Code.gs รุ่นก่อน 1.0.26 ยังส่งตามเวลาใกล้เคียง)
        autoReminders: rules.reminders.on, reportDaily: rules.daily.on, reportWeekly: rules.weekly.on, reportMonthly: rules.monthly.on,
        reminderHour: rules.reminders.hour, reportHour: rules.daily.hour, reportWeekday: rules.weekly.days[0] ?? 5,
        reportMonthlyTo: rules.monthly.extra.join(', '),
        ...(sec.querySelector('#jb-auto') ? { clientAutoSend: sec.querySelector('#jb-auto').checked } : {}),
      });
      if (store.serverRules) await store.refresh();
      start = JSON.stringify(readAll());
      toast('บันทึกการตั้งค่าอีเมลอัตโนมัติแล้ว');
      return true;
    } catch (ex) { toast(ex.message, 'bad', 6000); return false; } finally { if (btn) setBusy(btn, false); }
  };
  bindMailCards(cardsRoot, { kinds: R.MAIL_KINDS, isDirty: () => JSON.stringify(readAll()) !== start, save: () => save(null) });
  sec.querySelector('[data-act="save-jobs"]').addEventListener('click', (e) => save(e.currentTarget));
}

// =============================================================
// กล่องอีเมลจำลอง (โหมดทดลอง)
// =============================================================
// ---------- 1.0.20 โครงการที่ถูกลบ (ถังขยะ · ผู้ดูแลระบบ) ----------
function trashLeft(purgeAt) {
  const ms = Date.parse(purgeAt) - Date.now();
  if (!isFinite(ms)) return '';
  if (ms <= 0) return 'กำลังลบถาวร';
  const h = Math.floor(ms / 36e5);
  return h >= 24 ? `อีก ${Math.floor(h / 24)} วัน ${h % 24} ชม.` : h >= 1 ? `อีก ${h} ชม.` : `อีก ${Math.max(1, Math.round(ms / 6e4))} นาที`;
}
function trashSection() {
  if (!store.canTrash || store.legacy) return '';
  const list = store.trash;
  const old = store.mode === 'gas' && store.serverOutdated('1.0.20');
  return `<section class="panel" id="s-trash">
    <header class="panel-head"><h2>${icon('trash')}โครงการที่ถูกลบ</h2><span class="muted">กู้คืนได้ภายใน ${R.TRASH_DAYS} วัน · เห็นเฉพาะผู้ดูแลระบบ</span></header>
    ${old ? `<p class="notice notice-warn">${icon('alert')}<span>Code.gs ยังเป็นเวอร์ชัน ${esc(store.meta.version || 'เก่า')} — การลบโครงการยังเป็นการลบถาวรทันที อัปเดต Code.gs เป็น 1.0.20 เพื่อใช้ถังขยะ</span></p>` : ''}
    ${list.length ? `<ul class="trash-list">${list.map((t) => `<li class="trash-item" data-tid="${esc(t.id)}">
      <div class="ti-main"><b>${esc(t.name || '(ไม่มีชื่อ)')}</b>${t.code ? ` <span class="muted">${esc(t.code)}</span>` : ''}
        <small>ลบโดย ${esc(t.deletedBy || '-')} · ${esc(fmt.dateTime(t.deletedAt))}${t.ownerEmail ? ` · เจ้าของ ${esc(t.ownerName || t.ownerEmail)}` : ''}</small>
        <small class="ti-left">ลบถาวรอัตโนมัติ ${esc(fmt.dateTime(t.purgeAt))} (${esc(trashLeft(t.purgeAt))})</small></div>
      <div class="ti-acts"><button type="button" class="btn btn-sm btn-primary" data-trash="restore">${icon('refresh')}กู้คืน</button><button type="button" class="btn btn-sm btn-ghost danger" data-trash="purge">${icon('trash')}ลบถาวรเดี๋ยวนี้</button></div>
    </li>`).join('')}</ul>` : '<p class="muted">ไม่มีโครงการที่ถูกลบ — เมื่อเจ้าของโครงการหรือผู้ดูแลระบบลบโครงการ สมาชิกจะไม่เห็นทันที และโครงการจะมาอยู่ที่นี่ให้กู้คืนได้ภายใน 3 วัน</p>'}
  </section>`;
}
function bindTrash(el) {
  el.querySelector('#s-trash')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-trash]');
    if (!b) return;
    const id = b.closest('[data-tid]').dataset.tid;
    const t = store.trash.find((x) => x.id === id);
    if (!t) return;
    if (b.dataset.trash === 'restore') {
      setBusy(b, true, 'กำลังกู้คืน…');
      try { await store.restoreProject(id); toast(`กู้คืน "${t.name}" แล้ว — สมาชิกเห็นโครงการตามเดิม`); window.dispatchEvent(new Event('pt:data')); renderSettings(el); }
      catch (ex) { toast(ex.message, 'bad', 7000); setBusy(b, false); }
      return;
    }
    if (!(await confirmBox({ title: 'ลบถาวร', message: `ลบ "${esc(t.name)}" และข้อมูลทั้งหมดของโครงการถาวร? กู้คืนไม่ได้อีก${store.cloud ? ` (ไฟล์ใน ${esc(store.fileHost)} ยังอยู่ในโฟลเดอร์เดิม)` : ''}`, ok: 'ลบถาวร', danger: true }))) return;
    setBusy(b, true, 'กำลังลบ…');
    try { await store.purgeProject(id); toast(`ลบ "${t.name}" ถาวรแล้ว`); renderSettings(el); }
    catch (ex) { toast(ex.message, 'bad', 7000); setBusy(b, false); }
  });
}

function outboxSection() {
  const list = store.outbox;
  return `<section class="panel">
    <header class="panel-head"><h2>กล่องอีเมลจำลอง</h2><span class="count">${list.length}</span></header>
    <p class="hint">${icon('mail')}อีเมลที่ระบบจะส่งเมื่อใช้งานจริงกับ Google Drive หรือ SharePoint (โหมดทดลองไม่ได้ส่งจริง) ใช้ตรวจว่าใครได้รับแจ้งเรื่องอะไร</p>
    ${list.length ? `<ul class="outbox">${list.slice(0, 30).map((m) => `<li>
      <button type="button" data-mail="${esc(m.id)}"><span class="ob-kind ob-${esc(m.kind)}">${m.kind === 'action' ? 'ต้องดำเนินการ' : m.kind === 'invite' ? 'แต่งตั้ง' : m.kind === 'report' ? 'รายงาน' : 'เพื่อทราบ'}</span>
        <span class="ob-main"><b>${esc(m.subject)}</b><small>ถึง ${esc(m.to.join(', '))}</small></span>
        <span class="ob-at">${esc(R.thaiDateTime(m.at))}</span></button></li>`).join('')}</ul>
      <div class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-act="clear-outbox">${icon('trash')}ล้างกล่องอีเมล</button></div>`
    : '<p class="muted">ยังไม่มีอีเมล — ลองส่งเรื่องขออนุมัติหรือเพิ่มสมาชิกในโครงการ</p>'}
  </section>`;
}

function bindOutbox(el) {
  el.querySelectorAll('[data-mail]').forEach((b) => b.addEventListener('click', () => {
    const m = store.outbox.find((x) => x.id === b.dataset.mail);
    if (!m) return;
    const md = openModal({
      title: m.subject,
      size: 'lg',
      body: `<dl class="mail-head"><div><dt>จาก</dt><dd>${esc(m.fromName || '')} &lt;${esc(m.from || '')}&gt;</dd></div><div><dt>ถึง</dt><dd>${esc(m.to.join(', '))}</dd></div><div><dt>เวลา</dt><dd>${esc(R.thaiDateTime(m.at))}</dd></div></dl>
        <iframe class="mail-frame" sandbox="${FRAME_SANDBOX}" title="เนื้อหาอีเมล"></iframe>`,
    });
    md.el.querySelector('iframe').srcdoc = emailDoc(m.html, m.subject);
  }));
  el.querySelector('[data-act="clear-outbox"]')?.addEventListener('click', () => { store.clearOutbox(); renderSettings(el); });
}

// =============================================================
// OneDrive: แชร์โฟลเดอร์หลักให้สมาชิก (ผู้ดูแลระบบ)
// =============================================================
function openOdShare() {
  const list = store.oneDriveAccessList();
  const row = (x) => `<tr><td>${esc(x.email)}</td><td>${esc(x.why.join(', '))}</td><td>${x.write ? '<b>แก้ไขได้</b>' : 'ดูได้อย่างเดียว'}</td></tr>`;
  const m = openModal({
    title: 'ให้สิทธิ์เข้าถึงโฟลเดอร์ OneDrive',
    size: 'lg',
    body: `<p>ระบบจะแชร์โฟลเดอร์หลัก <b>${esc(store.meta.folderName || '')}</b> ให้รายชื่อด้านล่าง (คำนวณจากสมาชิกทุกโครงการ ผู้ดูแลระบบ และผู้บริหาร)</p>
      ${list.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>อีเมล</th><th>บทบาท</th><th>สิทธิ์ในโฟลเดอร์</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>` : '<p class="muted">ยังไม่มีสมาชิกในโครงการใด</p>'}
      <label class="check check-block"><input type="checkbox" id="os-notify"><span>ส่งอีเมลแจ้งการแชร์ของ Microsoft ด้วย<small>ปกติไม่จำเป็น — ส่ง "ลิงก์เชิญทีม" ของระบบแทน</small></span></label>
      <p class="hint">${icon('shield')}ผู้ที่ "แก้ไขได้" สามารถแก้ไฟล์ในโฟลเดอร์ผ่าน OneDrive ได้โดยตรงด้วย จึงให้เฉพาะผู้ที่ต้องบันทึกข้อมูล — การถอนสิทธิ์ทำใน OneDrive (จัดการการเข้าถึง) เมื่อถอดสมาชิกออกจากโครงการ</p>`,
    footer: `<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-go ${list.length ? '' : 'disabled'}>${icon('users')}แชร์โฟลเดอร์</button>`,
  });
  m.el.querySelector('[data-go]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังแชร์…');
    try {
      const r = await store.shareOneDrive(list, { notify: m.el.querySelector('#os-notify').checked });
      toast(`แชร์แล้ว: แก้ไขได้ ${r.write.length} คน ดูได้อย่างเดียว ${r.read.length} คน`);
      m.close();
    } catch (ex) { toast(ex.message, 'bad', 8000); setBusy(btn, false); }
  });
}

/** 1.0.33 นโยบายความปลอดภัย (Google) + ลิงก์ไปหน้าตรวจความปลอดภัย */
function securityPolicyHTML(S, dis) {
  const opt = (list, cur, fmtL) => list.map((n) => `<option value="${n}"${+cur === n ? ' selected' : ''}>${fmtL(n)}</option>`).join('');
  return `<h3 class="sub-h" id="sys-security">ความปลอดภัย</h3>
    <div class="form-grid">
      <label class="field"><span>ระงับบัญชีที่ไม่ได้ใช้งานนาน <small class="muted">เข้าสู่ระบบไม่ได้จนกว่าผู้ดูแลระบบเปิดใช้อีกครั้ง · ไม่ใช้กับผู้ดูแลระบบและผู้ใช้ใหม่</small></span>
        <select id="sy-inactive" ${dis}>${opt(R.INACTIVE_OPTIONS, S.inactiveDays || 0, (n) => (n ? `ไม่ได้ใช้งานเกิน ${n} วัน${n === 90 ? ' (แนะนำ)' : ''}` : 'ไม่ระงับ (ค่าเริ่มต้น)'))}</select></label>
      <label class="field"><span>ผู้รับจ้างดูโครงการที่ปิดแล้วได้อีก <small class="muted">ครบกำหนดแล้ว ผู้รับจ้างและทีมผู้รับจ้างเปิดโครงการ/ไฟล์ไม่ได้ · คนฝั่ง กฟผ. ไม่ถูกจำกัด</small></span>
        <select id="sy-closed" ${dis}>${opt(R.CLOSED_GRACE_OPTIONS, S.closedGraceDays || 0, (n) => (n ? `${n} วันหลังปิดโครงการ${n === 30 ? ' (แนะนำ)' : ''}` : 'ไม่จำกัด (ค่าเริ่มต้น)'))}</select></label>
      <label class="field"><span>ลายน้ำบนตัวอย่างไฟล์ <small class="muted">แสดงอีเมลผู้เปิดและเวลาทับบนเอกสาร/รูปที่เปิดดูในระบบ — ลดการแคปหน้าจอส่งต่อ</small></span>
        <select id="sy-wm" ${dis}>${[['', 'ไม่แสดง (ค่าเริ่มต้น)'], ['outside', 'เฉพาะผู้รับจ้างที่เปิดดู'], ['all', 'ทุกคนที่เปิดดู']].map(([v, l]) => `<option value="${v}"${String(S.previewWatermark || '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>
    <p class="hint">${icon('shield')}การเข้าสู่ระบบ: คนในองค์กรครั้งละ 30 วัน · ผู้รับจ้างและอีเมลนอกองค์กรครั้งละ 7 วัน · เพิ่ม/เอาผู้ดูแลระบบออก ระบบแจ้งผู้ดูแลทุกคนทางอีเมล · ${store.me.isAdmin ? `<a class="link" href="#/security">${icon('shield')}เปิดหน้าตรวจความปลอดภัย</a> — ดูบัญชีที่ไม่ได้ใช้ ผู้รับจ้างในโครงการที่ปิด การแชร์ไฟล์ และบันทึกการเข้าสู่ระบบ/เปิดไฟล์` : ''}</p>`;
}

/** 1.0.34 ประวัติการเข้าสู่ระบบของตัวเอง — เห็นจำนวนเครื่องที่เข้าอยู่ และการใส่รหัสผิด (ถ้าไม่ใช่คุณ → ออกจากระบบทุกเครื่อง) */
async function openMyLogins() {
  const m = openModal({ title: 'ประวัติการเข้าสู่ระบบของฉัน', size: 'md', body: '<div class="loading"><span class="spin"></span>กำลังดึงข้อมูล…</div>' });
  let r;
  try { r = await store.backend.myLogins(); } catch (e) { m.el.querySelector('.modal-body').innerHTML = `<p class="notice notice-bad">${icon('alert')}<span>${esc(e.message)}</span></p>`; return; }
  const when = (iso) => (iso ? `${fmt.date(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}` : '–');
  const bad = r.recent.filter((x) => /fail|locked|blocked|rate/.test(x.action)).length;
  m.el.querySelector('.modal-body').innerHTML = `
    <div class="ml-sum">
      <div><span>เข้าสู่ระบบอยู่</span><b class="num">${r.sessions} เครื่อง</b></div>
      <div><span>หมดอายุอย่างช้า</span><b>${esc(r.exp ? fmt.date(r.exp.slice(0, 10)) : '–')}</b></div>
      <div><span>ครั้งละ</span><b>${esc(r.days)} วัน</b></div>
    </div>
    ${bad ? `<p class="notice notice-warn">${icon('alert')}<span>มีการใส่รหัสผิดหรือถูกระงับ ${bad} ครั้งในรายการด้านล่าง — ถ้าไม่ใช่คุณ ให้กด "ออกจากระบบทุกเครื่อง" และแจ้งผู้ดูแลระบบ</span></p>` : ''}
    ${r.recent.length ? `<ol class="ml-list">${r.recent.map((x) => `<li class="${/fail|locked|blocked|rate/.test(x.action) ? 'is-bad' : ''}"><time>${esc(when(x.at))}</time><b>${esc(x.label)}</b><small class="muted">${x.by ? `โดย ${esc(x.by)} · ` : ''}${esc(x.detail)}</small></li>`).join('')}</ol>`
    : '<p class="muted">ยังไม่มีบันทึก — ระบบเริ่มบันทึกตั้งแต่อัปเดตเป็นเวอร์ชัน 1.0.33</p>'}
    <p class="hint">${icon('shield')}จำนวนเครื่องนับรวมเครื่องนี้ · ถ้ามากกว่าที่คุณใช้จริง ให้กด "ออกจากระบบเครื่องอื่น" (เครื่องนี้ยังใช้ต่อได้)</p>
    ${r.sessions > 1 && !store.serverOutdated('1.0.35') ? `<p class="ml-acts"><button type="button" class="btn btn-sm" data-act="logout-others">${icon('logout')}ออกจากระบบเครื่องอื่น (${r.sessions - 1} เครื่อง)</button></p>` : ''}`;
  m.el.querySelector('[data-act="logout-others"]')?.addEventListener('click', async (e) => {
    if (!(await confirmBox({ title: 'ออกจากระบบเครื่องอื่น', message: `ออกจากระบบบัญชีนี้บนเครื่องอื่นทั้งหมด ${r.sessions - 1} เครื่อง? เครื่องนี้ยังใช้ต่อได้ · เครื่องอื่นต้องยืนยันอีเมลใหม่`, ok: 'ออกจากระบบเครื่องอื่น', danger: true }))) return;
    const btn = e.currentTarget;
    setBusy(btn, true, 'กำลังออกจากระบบ…');
    try {
      const x = await store.backend.logoutOthers();
      toast(`ออกจากระบบเครื่องอื่นแล้ว ${x.removed || 0} เครื่อง`);
      m.close(); openMyLogins();
    } catch (err) { toast(err.message, 'bad', 6000); setBusy(btn, false); }
  });
}
