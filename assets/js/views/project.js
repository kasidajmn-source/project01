// หน้าโครงการ: ส่วนหัว + แท็บ
import { renderProjectChat } from './chat.js';
import { store } from '../store.js';
import { METHODS } from '../calc.js';
import { esc, fmt, icon, gauge, chip, emptyState, moneyHTML, daysText, toast, shareText } from '../ui.js';
import { deltaHTML, roleChip } from './common.js';
import { isStarred, toggleStar } from '../stars.js';
import { renderOverview, projectText } from './tab-overview.js';
import { renderBoq } from './tab-boq.js';
import { renderUpdates } from './tab-updates.js';
import { renderDaily } from './tab-daily.js';
import { renderSubs } from './tab-subs.js';
import { renderDocs } from './tab-docs.js';
import { renderPhotos } from './tab-photos.js';
import { renderMembers } from './tab-members.js';
import { renderProjectSettings } from './tab-settings.js';
import { renderK } from './tab-k.js';
import { renderWeekly } from './weekly.js';

const R = globalThis.PTRules;

const TABS = [
  ['overview', 'ภาพรวม', 'chart'],
  ['boq', 'BOQ และแผนงาน', 'list'],
  ['updates', 'บันทึกความคืบหน้า', 'clipboard'],
  ['daily', 'รายงานประจำวัน', 'calendar'],
  ['photos', 'รูปถ่าย', 'image'],
  ['punch', 'รายการแก้ไขงาน', 'flag'],
  ['qc', 'ตรวจงาน', 'check'],
  ['subs', 'เรื่องขออนุมัติ', 'send'],
  ['changes', 'แก้ไขสัญญา', 'edit'],
  ['docs', 'เอกสาร', 'folder'],
  ['chat', 'สนทนาและประชุม', 'message'],
  ['k', 'ค่า K', 'calc'],
  ['members', 'สมาชิกและสิทธิ์', 'users'],
  ['settings', 'ตั้งค่าโครงการ', 'sliders'],
];
const RENDER = {
  overview: renderOverview, boq: renderBoq, updates: renderUpdates, daily: renderDaily, subs: renderSubs,
  // 1.0.37 รายการแก้ไขงาน: โหลดเมื่อเปิดแท็บ
  punch: (el, ctx, sub) => import('./tab-punch.js').then((m) => m.renderPunch(el, ctx, sub)),
  // 1.0.39 แบบตรวจงาน (QC)
  qc: (el, ctx, sub) => import('./tab-qc.js').then((m) => m.renderQc(el, ctx, sub)),
  // 1.0.39 ทะเบียนแก้ไขสัญญา (งานเพิ่ม-ลด ขยายเวลา)
  changes: (el, ctx, sub) => import('./tab-changes.js').then((m) => m.renderChanges(el, ctx, sub)),
  docs: renderDocs, photos: renderPhotos, members: renderMembers, settings: renderProjectSettings, chat: renderProjectChat, k: renderK,
  weekly: renderWeekly, // 1.0.27 รายงานประจำสัปดาห์ฉบับพิมพ์ (ไม่มีแท็บ — เปิดจากแท็บรายงานประจำวัน/ลิงก์ในอีเมล)
};

export function renderProject(el, id, tab = 'overview', sub = '') {
  const p = store.project(decodeURIComponent(id));
  if (!p) {
    // 1.0.11: เปิดลิงก์จากอีเมลบนเครื่องที่ยังใช้โหมดทดลอง → บอกว่ายังไม่ได้เชื่อมต่อ (ไม่ใช่ "ถูกลบ")
    el.innerHTML = `<section class="panel">${!store.cloud
      ? emptyState({ ic: 'cloud', title: 'เครื่องนี้ยังไม่ได้เชื่อมต่อระบบของทีม', text: 'ลิงก์นี้เป็นโครงการในระบบของทีม แต่เครื่องนี้ยังใช้โหมดทดลอง — เปิด <b>ลิงก์เชิญทีม</b> ที่ได้จากเจ้าของโครงการหรือผู้ดูแลระบบ หรือลิงก์ในอีเมลแจ้งเตือนฉบับล่าสุด แล้วเข้าสู่ระบบด้วยอีเมลของคุณ', actions: '<a class="btn btn-primary" href="#/settings">ตั้งค่าการเชื่อมต่อ</a><a class="btn" href="#/projects">กลับไปหน้ารายการโครงการ</a>' })
      : emptyState({ ic: 'alert', title: 'ไม่พบโครงการนี้', text: store.serverRules ? `โครงการอาจถูกลบไปแล้ว หรือคุณยังไม่ได้เป็นสมาชิกของโครงการนี้ — ตรวจว่าเข้าสู่ระบบด้วยอีเมลที่ได้รับเชิญ (ตอนนี้: ${esc(store.me.email || '–')})` : 'โครงการอาจถูกลบไปแล้ว', actions: '<a class="btn" href="#/projects">กลับไปหน้ารายการโครงการ</a>' })}</section>`;
    return;
  }
  if (!store.canView(p)) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'lock', title: 'คุณไม่มีสิทธิ์เข้าถึงโครงการนี้', text: `ให้เจ้าของโครงการ${p.ownerName ? ` (${esc(p.ownerName)})` : ''} เพิ่มอีเมล ${esc(store.me.email || '(ยังไม่ได้ระบุอีเมล)')} เป็นสมาชิก`, actions: '<a class="btn" href="#/projects">กลับไปหน้ารายการโครงการ</a>' })}</section>`;
    return;
  }
  const tabs = TABS.filter(([k]) => (k !== 'settings' || store.can(p, 'editProject') || store.can(p, 'deleteProject'))
    && (k !== 'daily' || (!store.legacy && store.canSeeDaily(p)))
    // 1.0.18 ค่า K: เฉพาะเจ้าของโครงการ ผู้ควบคุมงาน และคณะกรรมการตรวจรับ
    && (k !== 'k' || store.canK(p))
    // 1.0.37 รายการแก้ไขงาน: Google (Code.gs 1.0.37 ขึ้นไป) และโหมดทดลอง
    && (k !== 'punch' || store.punchSupported())
    && (k !== 'qc' || store.qcSupported())
    && (k !== 'changes' || store.chgSupported()));
  if (!tabs.some((t) => t[0] === tab) && !(tab === 'weekly' && !store.legacy)) tab = 'overview';
  const a = store.analysis(p.id);
  const ps = store.pendingSummary(p.id);
  const counts = {
    boq: store.boqOf(p.id).length,
    updates: store.updatesOf(p.id).length,
    docs: store.docsOf(p.id).length,
    subs: ps.pending,
    members: store.mode === 'gas' && store.accessQueue(p.id).length ? '!' : R.members(p).length,
    chat: store.unreadOf(`project:${p.id}`) + (R.canReadChannel('internal', p, store.me) ? store.unreadOf(`internal:${p.id}`) : 0),
    // ยังไม่ได้บันทึกรายงานของวันนี้ (แจ้งเฉพาะผู้บันทึกได้ ในโครงการที่กำลังดำเนินการ)
    daily: R.projectActive(p, store.thaiNow().date) && ((store.can(p, 'recordProgress') && !store.isContractorOf(p) && !store.dailyAt(p.id, store.thaiNow().date))
      || (store.isContractorOf(p) && store.canWriteDaily(p, 'contractor') && !store.dailyAt(p.id, store.thaiNow().date, 'contractor'))) ? '!' : 0,
  };
  const tone = { subs: ps.late ? 'is-bad' : ps.warn ? 'is-warn' : '', chat: 'is-warn', daily: 'is-warn', members: store.mode === 'gas' && store.accessQueue(p.id).length ? 'is-warn' : '' };
  const pid = encodeURIComponent(p.id);
  const period = p.startDate || p.endDate
    ? `${fmt.date(p.startDate)} – ${fmt.date(p.endDate)}${a.totalDays ? ` <small>(${fmt.num(a.totalDays, 0)} วัน)</small>` : ''}`
    : '–';
  const role = store.roleOf(p);
  const roleBadge = role
    ? roleChip(role, role === 'owner' && R.ownerActsAs(p) !== 'none' ? `ทำหน้าที่${R.OWNER_ACTS[R.ownerActsAs(p)]}` : '')
    : store.me.isAdmin ? '<span class="role role-admin">ผู้ดูแลระบบ</span>' : store.me.isExec ? '<span class="role role-head">ผู้บริหาร</span>' : '';
  // ปุ่มหลักตามบทบาท — ไม่แสดงซ้ำในแท็บที่มีปุ่มเดียวกันอยู่แล้ว
  const mainBtn = store.can(p, 'recordProgress')
    ? (tab === 'updates' ? '' : `<a class="btn btn-primary btn-block" href="#/p/${pid}/updates/new">${icon('plus')}บันทึกความคืบหน้า</a>`)
    : store.can(p, 'submit') && !store.legacy
      ? (tab === 'subs' ? '' : `<a class="btn btn-primary btn-block" href="#/p/${pid}/subs/new">${icon('send')}ส่งเรื่องขออนุมัติ / แจ้งปัญหา</a>`)
      : '';

  el.innerHTML = `
  <nav class="crumbs" aria-label="ตำแหน่ง"><a href="#/projects">โครงการทั้งหมด</a>${icon('chevR')}<span>${esc(p.code || p.name)}</span></nav>
  <header class="proj-head${tab === 'overview' ? '' : ' is-compact'}">
    <div class="ph-main">
      <div class="ph-tags">${p.type ? `<span class="tag">${esc(p.type)}</span>` : ''}${chip(a.status)}${(p.tags || []).map((t) => `<span class="tag tag-ghost">${esc(t)}</span>`).join('')}
        ${roleBadge ? `<a class="ph-role" href="#/p/${pid}/members" title="ดูสิทธิ์ของคุณ">คุณคือ ${roleBadge}</a>` : ''}${p.code ? `<span class="ph-code">${esc(p.code)}</span>` : ''}</div>
      <h1>${esc(p.name)}<button type="button" class="ph-star" data-act="star" aria-pressed="${isStarred(p.id)}" aria-label="ติดดาวโครงการนี้" title="ติดดาว — แสดงที่หน้าหลักและบนสุดของรายการโครงการ">${icon('star')}</button><button type="button" class="ph-star ph-share" data-act="share-sum" aria-label="ส่งสรุปโครงการ" title="ส่งสรุปสถานะโครงการเป็นข้อความ (กลุ่ม LINE/Teams)">${icon('share')}</button></h1>
      <dl class="facts">
        <div><dt>ผู้รับจ้าง</dt><dd>${esc(p.contractor || '–')}</dd></div>
        <div><dt>เลขที่สัญญา</dt><dd>${esc(p.contractNo || '–')}</dd></div>
        <div><dt>ระยะเวลาสัญญา</dt><dd>${period}</dd></div>
        <div><dt>มูลค่าสัญญา</dt><dd class="num">${a.value ? moneyHTML(a.value) : '–'}</dd></div>
        <div><dt>ผู้ควบคุมงาน</dt><dd>${esc(p.manager || '–')}</dd></div>
        ${ps.pending ? `<div><dt>เรื่องรอพิจารณา</dt><dd><a class="link" href="#/p/${pid}/subs">${ps.pending} เรื่อง</a>${ps.late ? ` <span class="age age-late">ค้างนาน ${ps.late}</span>` : ps.warn ? ` <span class="age age-warn">ค้าง ${ps.warn}</span>` : ''}</dd></div>` : ''}
      </dl>
    </div>
    <div class="ph-prog">
      <div class="ph-nums">
        <div><span class="lbl">ผลงานสะสม</span><b class="big-num num">${fmt.pctNum(a.actual)}<i>%</i></b></div>
        <div class="ph-plan"><span class="lbl">แผน</span><b class="num">${fmt.pct(a.plan)}</b>${deltaHTML(a.diff)}</div>
      </div>
      ${gauge(a.actual, a.plan, { size: 'md' })}
      <div class="ph-foot">
        <span>${esc(daysText(p, a))}${a.week && a.started && p.status === 'active' ? ` <span class="sep"></span>สัปดาห์ที่ ${a.week}` : ''}</span>
        <span class="muted" title="วิธีคำนวณความคืบหน้า">${esc(METHODS[p.progressMethod || 'boq_value'].label)}</span>
      </div>
      ${mainBtn}
    </div>
  </header>
  <nav class="tabs" role="tablist" aria-label="ส่วนของโครงการ">
    ${tabs.map(([k, label, ic]) => `<a role="tab" href="#/p/${pid}/${k}" class="${tab === k || (tab === 'weekly' && k === 'daily') ? 'is-on' : ''}" aria-selected="${tab === k}">${icon(ic)}<span>${label}</span>${counts[k] ? `<em class="${tone[k] || ''}">${counts[k]}</em>` : ''}</a>`).join('')}
  </nav>
  <div id="tab" class="tab-body"></div>`;

  // 1.0.35 ติดดาวโครงการ
  el.querySelector('[data-act="share-sum"]')?.addEventListener('click', () => shareText({ title: `สรุปโครงการ ${p.code || p.name}`, text: projectText(p, store.analysis(p.id)) })); // 1.0.45
  el.querySelector('[data-act="star"]')?.addEventListener('click', (e) => {
    const on = toggleStar(p.id);
    e.currentTarget.setAttribute('aria-pressed', String(on));
    toast(on ? 'ติดดาวแล้ว — แสดงที่หน้าหลักและบนสุดของรายการโครงการ' : 'เอาดาวออกแล้ว', 'info', 2600);
  });
  // 1.0.32 แถบแท็บเลื่อนได้: เลื่อนแท็บที่เปิดอยู่มาให้เห็น · ขอบจางบอกว่ายังมีแท็บด้านซ้าย/ขวา
  scrollTabs(el.querySelector('.tabs'));
  const body = el.querySelector('#tab');
  const ctx = { p, a, el, rerender: () => renderProject(el, id, tab, sub) };
  RENDER[tab](body, ctx, sub);
}

/** 1.0.32 แถบแท็บที่กว้างเกินจอ: แท็บที่เปิดอยู่เลื่อนมาให้เห็นเสมอ และขอบจางด้านที่ยังมีแท็บซ่อนอยู่ */
function scrollTabs(nav) {
  if (!nav) return;
  const edge = () => {
    const max = nav.scrollWidth - nav.clientWidth;
    nav.classList.toggle('more-l', nav.scrollLeft > 4);
    nav.classList.toggle('more-r', max - nav.scrollLeft > 4);
  };
  const on = nav.querySelector('.is-on');
  if (on && nav.scrollWidth > nav.clientWidth) {
    const left = on.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - (nav.clientWidth - on.offsetWidth) / 2);
  }
  edge();
  nav.addEventListener('scroll', edge, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(edge).observe(nav);
}
