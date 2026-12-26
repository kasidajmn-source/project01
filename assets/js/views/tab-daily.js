// แท็บรายงานประจำวัน (1.0.5): ผู้ควบคุมงานบันทึกสภาพการปฏิบัติงานรายวัน (ระเบียบกระทรวงการคลังฯ ข้อ 178)
// และส่งรายงานประจำวัน/ประจำสัปดาห์ทางอีเมล พิมพ์แบบฟอร์ม กฟผ. FM-002 (บันทึกการควบคุมงานประจำวัน) FM-001 (ผลการตรวจวัสดุ) และ PT-F03/F05/F06
// 1.0.15: ผู้รับจ้างบันทึก Daily Report & Request (PT-F07) เอง · งานที่ทำกรอกตามหมวด/รายการ BOQ · บันทึกแล้วได้ไฟล์ PDF ในแท็บเอกสาร
import { store } from '../store.js';
import { privateStore } from '../config.js';
import { esc, fmt, icon, emptyState, toast, confirmBox, setBusy, guard, menu, openModal, fieldError, shareText } from '../ui.js';
import { attachQuickReplies, rememberReply } from '../quickreply.js';
import { advance } from '../autoadvance.js';
import { mailNote, personName } from './common.js';
import { openForm } from '../forms.js';
import { signatureFromFile } from '../sigfile.js';
import { libraryBox, bindLibraryBox } from './library.js';
import { openReportDialog } from './reports.js';
import { preview } from './tab-docs.js';
import { suggestions, learned, splitLine, joinLine, tradeLabel } from '../vocab.js';
import { saveDailyPdf, savedSignature, rememberSignature, openDailyForm, dailyFormCtx, mountFormPreview, dailyDocStale } from '../daily-pdf.js';
import '../annotate.js';
import { dayOf, hasPlan } from '../calc.js';
import { openIncident, canReportIncident, openIncidentPrint } from './incident.js'; // 1.0.46
import { pending as outboxPending, queueDaily, drop as outboxDrop, flush as outboxFlush, flushing as outboxBusy } from '../outbox.js';
import { isDeviceOffline, isOfflineError } from '../net.js';

/** ชื่อผู้บันทึกโดยตัดวงเล็บท้ายชื่อ เช่น "นายช่างวิไล (ผู้ควบคุมงาน)" → "นายช่างวิไล" (ไม่ใช้ regex เพื่อไม่ให้ช้ากับข้อความยาวผิดปกติ) */
function shortName(n) {
  const s = String(n || '').slice(0, 300);
  const i = s.lastIndexOf('(');
  return i > 0 && s.endsWith(')') ? s.slice(0, i).trimEnd() : s;
}

const R = globalThis.PTRules;
// รูปของฟอร์มที่กำลังกรอก (คงไว้เมื่อวาดฟอร์มใหม่ เช่น ดึงข้อมูลจากรายงานผู้รับจ้าง)
const ed = { key: '', items: null };
window.addEventListener('pt:discard', () => { ed.key = ''; });
const PDF_PREF = 'pt.dy.pdf';
// 1.0.22 ร่างรายงานที่ยังไม่บันทึก (เก็บในเครื่องนี้ — กันข้อมูลหายเมื่อสลับแอปไปถ่ายรูปหรือเน็ตหลุด) · รูปไม่เก็บในร่าง
const DRAFT_PREF = 'pt.dy.draft.';
const draftKey = (pid, kind, id) => `${DRAFT_PREF}${pid}|${kind || 'sup'}|${id || 'new'}`;
// 1.0.35 เครื่องที่ใช้ร่วมกับผู้อื่น: ร่างเก็บเฉพาะในแท็บนี้ (privateStore)
const readDraft = (k) => { try { const x = JSON.parse(privateStore()?.getItem(k) || 'null'); return x && x.data && x.at ? x : null; } catch { return null; } };
const writeDraft = (k, data) => { try { privateStore()?.setItem(k, JSON.stringify({ at: new Date().toISOString(), data })); } catch { /* เต็ม/ปิด — ไม่เป็นไร */ } };
const dropDraft = (k) => { try { privateStore()?.removeItem(k); } catch { /* ignore */ } };
const pdfPref = () => { try { return localStorage.getItem(PDF_PREF) !== '0'; } catch { return true; } };
const setPdfPref = (on) => { try { localStorage.setItem(PDF_PREF, on ? '1' : '0'); } catch { /* ignore */ } };

/** 1.0.37 ถามพิกัดหน้างาน: ตำแหน่งปัจจุบันของเครื่อง หรือพิกัด/ลิงก์ Google Maps · จำไว้กับโครงการได้ (ผู้แก้ข้อมูลโครงการ) */
function askGeo(p, W) {
  return new Promise((resolve) => {
    let done = false;
    const canSave = store.can(p, 'editProject');
    const m = openModal({
      title: 'พิกัดหน้างาน', size: 'sm',
      onClose: () => { if (!done) resolve(null); },
      body: `<p class="hint">ใช้ดึงสภาพอากาศของหน้างาน — ระบบส่งเฉพาะพิกัดและวันที่ไปที่ Open-Meteo (บริการข้อมูลอากาศฟรี)</p>
        <button type="button" class="btn btn-block" data-act="here">${icon('pin')}ใช้ตำแหน่งปัจจุบันของเครื่อง (อยู่หน้างาน)</button>
        <label class="field" style="margin-top:12px"><span>หรือพิกัด / ลิงก์ Google Maps</span><input name="geo" placeholder="เช่น 13.8072, 100.5579 หรือวางลิงก์ maps.google.com" autocomplete="off"></label>
        ${canSave ? '<label class="check"><input type="checkbox" name="keep" checked>จำพิกัดนี้ไว้กับโครงการ (ครั้งหน้ากดปุ่มเดียว)</label>' : ''}
        <div class="save-row"><button type="button" class="btn btn-primary" data-act="ok">${icon('check')}ใช้พิกัดนี้</button></div>`,
    });
    const inp = m.el.querySelector('[name="geo"]');
    const finish = async (geo) => {
      done = true;
      if (canSave && m.el.querySelector('[name="keep"]')?.checked) {
        try { await store.saveProject({ ...store.project(p.id), geo: `${geo.lat},${geo.lon}` }, { invite: false }); } catch (e) { toast(`จำพิกัดไม่สำเร็จ: ${e.message}`, 'bad'); }
      }
      m.close();
      resolve(geo);
    };
    m.el.querySelector('[data-act="here"]').addEventListener('click', async (e) => {
      setBusy(e.currentTarget, true, 'กำลังหาตำแหน่ง…');
      try { const g = await W.hereGeo(); inp.value = `${g.lat}, ${g.lon}`; await finish(g); } catch (err) { toast(err.message, 'bad', 6000); setBusy(e.currentTarget, false); }
    });
    m.el.querySelector('[data-act="ok"]').addEventListener('click', () => {
      const g = W.parseGeo(inp.value);
      if (!g) { toast('ไม่พบพิกัดในข้อความ — ใส่เป็น "ละติจูด, ลองจิจูด" เช่น 13.8072, 100.5579', 'bad', 6000); inp.focus(); return; }
      finish(g);
    });
  });
}

// 1.0.37 รายการตรวจความปลอดภัยประจำวัน (แนวคิดจาก Raken safety checklist) — กดแล้วเติมในช่องความปลอดภัย
const SAFETY_CHECKS = ['ประชุมความปลอดภัยก่อนเริ่มงาน (Toolbox Talk)', 'สวมอุปกรณ์ป้องกันส่วนบุคคล (PPE) ครบ', 'นั่งร้าน/งานที่สูงมีราวกันตกและเข็มขัดนิรภัย', 'งานขุดมีป้องกันดินพังและป้ายเตือน', 'ระบบไฟฟ้าชั่วคราวมีเบรกเกอร์กันดูด', 'พื้นที่ทำงานสะอาด เป็นระเบียบ', 'ไม่มีอุบัติเหตุ'];

/** ชนิดรายงาน: '' = ผู้ควบคุมงาน (FM-002) · contractor = ผู้รับจ้าง (PT-F07) */
const KIND = {
  '': { title: 'รายงานผู้ควบคุมงาน', short: 'รายงานประจำวัน', form: 'daily', code: 'FM-002', path: '', ic: 'clipboard' },
  contractor: { title: 'Daily Report & Request ผู้รับจ้าง', short: 'Daily Report & Request', form: 'cdaily', code: 'PT-F07', path: '/c', ic: 'users' },
};
const baseOf = (p, kind) => `#/p/${encodeURIComponent(p.id)}/daily${KIND[kind].path}`;

const today = () => store.thaiNow().date;
const weatherText = (d) => [R.WEATHER[d.weather?.am] && `เช้า${R.WEATHER[d.weather.am]}`, R.WEATHER[d.weather?.pm] && `บ่าย${R.WEATHER[d.weather.pm]}`, R.WEATHER[d.weather?.night] && `กลางคืน${R.WEATHER[d.weather.night]}`, d.weather?.pm25 !== '' && d.weather?.pm25 != null && `PM2.5 ${d.weather.pm25}`, d.weather?.rain !== '' && d.weather?.rain != null && `ฝน ${d.weather.rain} มม.`].filter(Boolean).join(' · ') || '–';
const linesOf = (t) => String(t || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const qtyText = (q, u) => (q ? `${q}${u ? ` ${u}` : ''}` : '');
const boqLabel = (it) => (it ? `${it.no ? `${it.no} ` : ''}${it.desc}` : '');

export function renderDaily(el, ctx, sub = '') {
  const { p } = ctx;
  if (!store.canSeeDaily(p)) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'lock', title: 'ไม่มีสิทธิ์ดูรายงานประจำวันของโครงการนี้', text: 'ให้เจ้าของโครงการเพิ่มคุณเป็นสมาชิกก่อน' })}</section>`;
    return;
  }
  if (store.serverOutdated('1.0.5')) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'alert', title: 'ต้องอัปเดตระบบหลังบ้านก่อน', text: `รายงานประจำวันต้องใช้ Code.gs เวอร์ชัน 1.0.5 ขึ้นไป (ตอนนี้ ${esc(store.meta.version || 'เวอร์ชันเก่า')}) — ให้ผู้ดูแลวางโค้ดใหม่ รัน setup แล้ว Deploy เวอร์ชันใหม่` })}</section>`;
    return;
  }
  let parts = String(sub || '').split('?')[0].split('/').filter(Boolean);
  let kind = '';
  if (parts[0] === 'c') { kind = 'contractor'; parts = parts.slice(1); }
  // ผู้รับจ้างเห็นเฉพาะรายงานของผู้รับจ้าง
  if (kind === '' && store.isContractorOf(p)) {
    location.replace(`${baseOf(p, 'contractor')}${parts.length ? `/${parts.join('/')}` : ''}`);
    return;
  }
  const [a, b] = parts;
  const canW = store.canWriteDaily(p, kind);
  if (a === 'new') { location.replace(`${baseOf(p, kind)}/${today()}/edit`); return; }
  // 1.0.37 สถิติรายเดือน (#/p/<id>/daily[/c]/stats[/YYYY-MM])
  if (a === 'stats') { import('./daily-stats.js').then((m) => { if (el.isConnected) m.renderDailyStats(el, ctx, kind, b, { kindTabs, baseOf, weatherText, K: KIND[kind] }); }); return; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(a || '')) {
    const d = store.dailyAt(p.id, a, kind);
    if (b === 'edit' || !d) {
      if (!canW) {
        if (!d) { el.innerHTML = `${kindTabs(p, kind)}<section class="panel">${emptyState({ ic: 'calendar', title: `ไม่มี${KIND[kind].short}ของวันที่ ${fmt.dateLong(a)}`, actions: `<a class="btn" href="${baseOf(p, kind)}">กลับ</a>` })}</section>`; return; }
      } else { renderEditor(el, ctx, a, d, kind); return; }
    }
    renderView(el, ctx, d, kind);
    return;
  }
  renderList(el, ctx, kind);
}

/** แท็บย่อย: รายงานผู้ควบคุมงาน | Daily Report & Request ผู้รับจ้าง (ผู้รับจ้างไม่เห็นแท็บย่อย) */
function kindTabs(p, kind) {
  if (store.isContractorOf(p)) return '';
  const t = today();
  const n = store.dailyOf(p.id, 'contractor').filter((d) => d.date >= R.addDaysIso(t, -6)).length;
  return `<nav class="subtabs dy-kinds" aria-label="ชนิดรายงานประจำวัน">
    <a href="${baseOf(p, '')}" class="${kind === '' ? 'is-on' : ''}"${kind === '' ? ' aria-current="page"' : ''}>${icon(KIND[''].ic)}${KIND[''].title}</a>
    <a href="${baseOf(p, 'contractor')}" class="${kind ? 'is-on' : ''}"${kind ? ' aria-current="page"' : ''}>${icon(KIND.contractor.ic)}${KIND.contractor.title}${n ? `<em title="7 วันล่าสุด">${n}</em>` : ''}</a>
  </nav>`;
}

// ---------- รายการ ----------
function renderList(el, ctx, kind) {
  const { p } = ctx;
  const K = KIND[kind];
  const base = baseOf(p, kind);
  const list = store.dailyOf(p.id, kind);
  const canW = store.canWriteDaily(p, kind);
  const t = today();
  const days = [];
  for (let i = 13; i >= 0; i--) days.push(R.addDaysIso(t, -i));
  const inRange = (iso) => (!p.startDate || iso >= p.startDate) && (!p.endDate || iso <= R.addDaysIso(p.endDate, 60));
  const last30 = list.filter((d) => d.date > R.addDaysIso(t, -30)).length;
  const canSend = kind === '' && store.canSendReport('daily', p.id);
  const seeC = kind === '' && !store.isContractorOf(p);
  const outdated = kind === 'contractor' && store.mode === 'gas' && store.serverOutdated('1.0.15');
  const forms = kind === '' ? [
    ['daily', 'บันทึกการควบคุมงานประจำวัน (เปล่า)', dailyFormCtx(p, 'daily', { day: t, mode: 'header' })],
    ['cdaily', 'Daily Report & Request ของผู้รับจ้าง', () => dailyFormCtx(p, 'cdaily', { day: t, rec: store.dailyAt(p.id, t, 'contractor') || store.dailyAt(p.id, t) })],
    ['material', 'ผลการตรวจวัสดุก่อสร้าง (เปล่า)', { p, date: t }],
    ['weekly', 'รายงานประจำสัปดาห์', () => ({ p, to: t })],
    ['instruction', 'ใบสั่งการ', { p }],
    ['pay', 'ใบส่งงวดงาน (F-04-03-09)', { p }],
  ] : [];
  const todayRec = store.dailyAt(p.id, t, kind);
  const reqText = (d) => (d.request || []).map((r) => r.work).filter(Boolean).join(' · ');
  el.innerHTML = `${kindTabs(p, kind)}
  <div class="toolbar">
    <div class="tb-info"><b>${list.length}</b> วัน <span class="sep"></span> 30 วันล่าสุดบันทึก ${last30} วัน</div>
    <div class="tb-actions">
      ${canSend ? menu({ label: 'ส่งอีเมล', icon: 'mail', items: [
        { icon: 'calendar', label: 'รายงานประจำวัน (วันนี้)', attrs: 'data-mail="daily"' },
        { icon: 'list', label: 'รายงานประจำสัปดาห์', sub: 'S-Curve · แผนเทียบผลงาน · ปัญหาอุปสรรค · รูปถ่าย — ถึงคณะกรรมการตรวจรับ เจ้าของ และผู้ควบคุมงาน', attrs: 'data-mail="weekly"' },
      ] }) : ''}
      ${list.length ? `<a class="btn" href="${base}/stats" title="คนงานรายวัน วันฝนตก/หยุดงาน ความครบถ้วน · ส่งออก Excel">${icon('chart')}สถิติรายเดือน</a>` : ''}
      ${kind === 'contractor' ? `<button class="btn" data-blank>${icon('print')}แบบฟอร์มเปล่า PT-F07</button>` : ''}
      ${kind === '' && store.canSeeWeekly(p.id) ? `<a class="btn" href="#/p/${encodeURIComponent(p.id)}/weekly/${t}" title="ดูทั้งฉบับแล้วพิมพ์/บันทึก PDF">${icon('print')}รายงานประจำสัปดาห์ (PDF)</a>` : ''}
      ${canW && !outdated && canReportIncident(p) ? `<button type="button" class="btn btn-alarm dy-inc-btn" data-act="incident" title="เกิดเหตุแล้วแจ้งทันที — บันทึกลงรายงานวันนี้และแจ้งเจ้าของโครงการ">${icon('alert')}แจ้งเหตุ</button>` : ''}
      ${canW && !outdated ? `<a class="btn btn-primary" id="dy-today" href="${base}/${t}${todayRec ? '' : '/edit'}">${icon(todayRec ? 'eye' : 'plus')}${todayRec ? `${K.short}วันนี้` : `บันทึก${K.short}วันนี้`}</a>` : ''}
    </div>
  </div>
  ${pendingBox(p, kind)}
  ${outdated ? `<p class="notice notice-warn">${icon('alert')}<span>Daily Report ของผู้รับจ้างต้องใช้ Code.gs 1.0.15 ขึ้นไป (ตอนนี้ ${esc(store.meta.version || 'เวอร์ชันเก่า')}) — ให้ผู้ดูแลวางโค้ดใหม่ รัน setup แล้ว Deploy เวอร์ชันใหม่</span></p>` : ''}
  <div class="dy-strip" role="list" aria-label="14 วันล่าสุด">${days.map((iso) => {
    const d = store.dailyAt(p.id, iso, kind);
    const c = seeC ? store.dailyAt(p.id, iso, 'contractor') : null;
    const tone = d ? (R.INCIDENT_ALERT?.[d.incident] ? 'bad' : d.stoppage?.stopped || d.incident ? 'warn' : 'ok') : (inRange(iso) ? 'miss' : 'none');
    const dow = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'][new Date(`${iso}T00:00:00Z`).getUTCDay()];
    const href = d || canW ? `${base}/${iso}${d ? '' : '/edit'}` : '';
    return `<${href ? `a href="${href}"` : 'span'} role="listitem" class="dy-day dy-${tone} ${iso === t ? 'is-today' : ''}${c ? ' has-c' : ''}" title="${esc(fmt.dateLong(iso))}${d ? ` — ${esc(weatherText(d))}, คนงาน ${R.manpowerTotal(d)} คน${d.stoppage?.stopped ? ', หยุดงาน' : ''}${d.incident && R.INCIDENT[d.incident] ? `, ${R.INCIDENT[d.incident]}` : ''}` : ' — ยังไม่ได้บันทึก'}${c ? ' · ผู้รับจ้างส่ง Daily Report แล้ว' : ''}">
      <small>${dow}</small><b>${+iso.slice(8)}</b>${icon(d ? (d.stoppage?.stopped || d.incident ? 'alert' : 'check') : 'x')}</${href ? 'a' : 'span'}>`;
  }).join('')}</div>
  <div class="dy-layout">
    <section class="panel panel-flush">
      ${list.length ? `<div class="table-wrap"><table class="hist dy-table">
        <thead><tr><th>วันที่</th><th>สภาพอากาศ</th><th class="r">คนงาน</th><th>งานที่ดำเนินการ</th>${kind === 'contractor' ? '<th>ขอทำวันถัดไป</th>' : '<th>หยุดงาน</th>'}${seeC ? '<th>ผู้รับจ้าง</th>' : ''}<th></th></tr></thead>
        <tbody>${list.slice(0, 120).map((d) => {
          const c = seeC ? store.dailyAt(p.id, d.date, 'contractor') : null;
          return `<tr>
          <td class="nowrap"><a class="link" href="${base}/${d.date}"><b>${fmt.date(d.date)}</b></a><small class="dy-by" title="${esc(d.createdBy || '')}">${esc(shortName(d.createdBy))}</small></td>
          <td class="nowrap" data-l="อากาศ">${esc(weatherText(d))}</td>
          <td class="r num" data-l="คนงาน">${R.manpowerTotal(d)}</td>
          <td class="c-note">${d.incident && R.INCIDENT[d.incident] ? `<span class="dy-inc-tag ${R.INCIDENT_ALERT[d.incident] ? 'is-bad' : 'is-warn'}">${icon('alert')}${esc(R.INCIDENT[d.incident])}</span> ` : ''}${esc(String(d.work || '').replace(/\t/g, ' ').slice(0, 140))}${(d.files || []).length ? ` <span class="muted small">${icon('image')}${d.files.length}</span>` : ''}${store.dailyDocs(d).length ? ` <span class="muted small" title="มีไฟล์ PDF ในแท็บเอกสาร">${icon('file')}PDF</span>` : ''}</td>
          ${kind === 'contractor'
            ? `<td class="c-note" data-l="ขอทำ">${esc(reqText(d).slice(0, 120)) || '<span class="muted">–</span>'}</td>`
            : `<td class="dy-stopc" data-l="หยุดงาน">${d.stoppage?.stopped ? `<span class="t-issue">${icon('alert')}${esc(`${d.stoppage.hours ? `${d.stoppage.hours} ชม. ` : ''}${d.stoppage.reason || ''}`)}</span>` : '<span class="muted">–</span>'}</td>`}
          ${seeC ? `<td data-l="ผู้รับจ้าง">${c ? `<a class="link small" href="${baseOf(p, 'contractor')}/${d.date}">${icon('check')}ส่งแล้ว</a>` : '<span class="muted">–</span>'}</td>` : ''}
          <td class="row-tools"><button class="icon-btn" data-print="${esc(d.id)}" title="พิมพ์ ${esc(K.code)}" aria-label="พิมพ์">${icon('print')}</button>
            ${canW ? `<a class="icon-btn" href="${base}/${d.date}/edit" title="แก้ไข" aria-label="แก้ไข">${icon('edit')}</a>` : ''}</td>
        </tr>`;
        }).join('')}</tbody></table></div>`
    : emptyState({ ic: 'calendar', title: `ยังไม่มี${K.short}`,
      text: kind === 'contractor'
        ? (canW ? 'บันทึกงานที่ทำได้วันนี้ (ตามรายการ BOQ) ผู้ปฏิบัติงาน เครื่องจักร และงานที่ขอทำวันถัดไป ผู้ควบคุมงานเห็นทันทีและพิมพ์เป็นแบบ PT-F07 ได้' : 'ผู้รับจ้างจะบันทึก Daily Report & Request ที่นี่')
        : (canW ? 'บันทึกสภาพอากาศ คนงาน เครื่องจักร งานที่ทำ และการหยุดงานทุกวัน ระบบจะสรุปเป็นรายงานประจำสัปดาห์ให้คณะกรรมการตรวจรับพัสดุ และส่งทางอีเมลได้' : 'ผู้ควบคุมงานจะบันทึกรายงานประจำวันที่นี่'),
      actions: canW && !outdated ? `<a class="btn btn-primary" href="${base}/${t}/edit">${icon('plus')}บันทึก${K.short}วันนี้</a>` : '' })}
    </section>
    <aside class="dy-side">${kind === '' ? libraryBox({ use: 'daily', workType: p.type, forms, title: 'แบบฟอร์มสำหรับงานควบคุม' }) : ''}
      <p class="hint">${kind === 'contractor'
        ? 'Daily Report & Request (PT-F07) ผู้รับจ้างเป็นผู้บันทึก — งานที่ทำได้ ปริมาณตามรายการ BOQ ผู้ปฏิบัติงาน เครื่องจักร และงานที่ขอทำวันถัดไป ผู้ควบคุมงานเห็นรายงานนี้และดึงข้อมูลไปใช้ในรายงานประจำวันของตนได้ (ผู้รับจ้างไม่เห็นรายงานของผู้ควบคุมงาน)'
        : `${store.serverRules ? 'ระบบส่งรายงานประจำวันทางอีเมลอัตโนมัติตามเวลาที่ผู้ดูแลตั้ง (ค่าเริ่มต้น 17:00 น.) และส่งรายงานประจำสัปดาห์ทุกวันศุกร์' : 'กด "ส่งรายงาน" เพื่อส่งอีเมลจากบัญชีของคุณ'} — ผู้รับ: ผู้ที่รับอีเมลระดับ "ทุกเรื่อง" (รายวัน) และคณะกรรมการ/หัวหน้า (รายสัปดาห์) ไม่รวมผู้รับจ้าง`}</p>
    </aside>
  </div>`;
  if (kind === '') bindLibraryBox(el, forms);
  bindPendingBox(el);
  el.querySelector('[data-blank]')?.addEventListener('click', () => openDailyForm(p, 'cdaily', { day: t, mode: 'header' }));
  el.querySelector('[data-act="incident"]')?.addEventListener('click', () => openIncident(p, { onDone: (saved) => { const to = saved ? `${baseOf(p, saved.kind || '')}/${saved.date}` : base; if (location.hash === to) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = to; } }));
  el.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => {
    const d = list.find((x) => x.id === b.dataset.print);
    openDailyForm(p, K.form, { rec: d });
  }));
  el.querySelectorAll('[data-mail]').forEach((b) => b.addEventListener('click', () => openReportDialog(b.dataset.mail, { projectId: p.id, date: t })));
}

// ---------- 1.0.23 รายงานที่รอส่ง (บันทึกตอนไม่มีสัญญาณ) ----------
function pendingBox(p, kind) {
  const list = outboxPending({ projectId: p.id, kind });
  if (!list.length) return '';
  const busy = outboxBusy();
  return `<section class="panel dy-pending" id="dy-pending" aria-live="polite">
    <header class="panel-head"><h2>${icon('clock')}รอส่ง ${list.length} รายงาน</h2><span class="muted small">${isDeviceOffline() ? 'ยังไม่มีสัญญาณ — ระบบจะส่งให้เองเมื่อกลับมาออนไลน์' : busy ? 'กำลังส่ง…' : 'ส่งได้แล้ว'}</span></header>
    <ul class="dy-plist">${list.map((r) => `<li>
      <span><b>${esc(fmt.dateLong(r.input.date))}</b>${r.opts?.alert && R.INCIDENT[r.opts.alert] ? ` <span class="dy-inc-tag is-bad">${icon('alert')}แจ้งเหตุ: ${esc(R.INCIDENT[r.opts.alert])}</span>` : r.input.incident && R.INCIDENT[r.input.incident] ? ` <span class="dy-inc-tag ${R.INCIDENT_ALERT[r.input.incident] ? 'is-bad' : 'is-warn'}">${icon('alert')}${esc(R.INCIDENT[r.input.incident])}</span>` : ''} <small class="muted">บันทึกในเครื่องนี้ ${esc(fmt.dateTime(r.at))} · งาน ${(r.input.rows || []).length} รายการ · รูป ${r.files.length} รูป${r.opts?.alert && R.INCIDENT_ALERT[r.opts.alert] ? ' · ส่งแล้วอีเมลแจ้งเหตุตามไป' : ''}</small>
        ${r.error ? `<small class="dy-perr">${icon('alert')}ส่งไม่สำเร็จ: ${esc(r.error)}</small>` : ''}</span>
      <span class="row-actions"><button type="button" class="btn btn-sm btn-primary" data-ob-send="${esc(r.id)}" ${isDeviceOffline() || busy ? 'disabled' : ''}>${icon('refresh')}ส่งตอนนี้</button>
        <button type="button" class="btn btn-sm btn-ghost" data-ob-drop="${esc(r.id)}">${icon('trash')}ทิ้ง</button></span></li>`).join('')}</ul>
    <p class="hint">รายงานเหล่านี้อยู่ในเบราว์เซอร์ของเครื่องนี้เท่านั้น — อย่าล้างข้อมูลเบราว์เซอร์หรือออกจากระบบก่อนส่งเสร็จ</p>
  </section>`;
}
function bindPendingBox(el) {
  const box = el.querySelector('#dy-pending');
  if (!box) return;
  box.addEventListener('click', async (e) => {
    const send = e.target.closest('[data-ob-send]');
    const dropB = e.target.closest('[data-ob-drop]');
    if (send) {
      setBusy(send, true, 'กำลังส่ง…');
      const r = await outboxFlush({ only: send.dataset.obSend });
      if (r.sent) toast('ส่งรายงานที่รอส่งแล้ว');
      else if (r.offline) toast('ยังไม่มีสัญญาณ — ระบบจะส่งให้เองเมื่อกลับมาออนไลน์', 'info');
      else toast(outboxPending().find((x) => x.id === send.dataset.obSend)?.error || 'ส่งไม่สำเร็จ', 'bad', 8000);
      window.dispatchEvent(new Event('pt:rerender'));
    } else if (dropB) {
      if (!(await confirmBox({ title: 'ทิ้งรายงานที่รอส่ง', message: 'รายงานนี้ยังไม่ได้ส่งเข้าระบบ ทิ้งแล้วกู้คืนไม่ได้ (รวมรูปที่แนบไว้)', ok: 'ทิ้ง', danger: true }))) return;
      await outboxDrop(dropB.dataset.obDrop);
      toast('ทิ้งรายงานที่รอส่งแล้ว');
      window.dispatchEvent(new Event('pt:rerender'));
    }
  });
}
// ส่งรายงานที่รอส่งสำเร็จ → สร้างไฟล์ PDF ต่อ (ถ้าเลือกไว้ตอนบันทึก)
window.addEventListener('pt:outbox-sent', (e) => {
  const { rec, saved } = e.detail || {};
  if (!rec?.opts?.pdf || !saved?.id) return;
  const p = store.project(saved.projectId);
  const d = store.data.daily.find((x) => x.id === saved.id) || saved;
  if (p) makePdf(p, d, { sign: rec.opts.sign || '' });
});

/** 1.0.16 มุมมองรายงาน: แบบฟอร์ม (เหมือนหน้าต่างแบบฟอร์มและไฟล์ PDF) หรือข้อมูลรายงาน — จำในเครื่อง */
const VMODE_KEY = 'pt.dy.view';
function viewMode() {
  try { const v = localStorage.getItem(VMODE_KEY); if (v === 'form' || v === 'data') return v; } catch { /* ใช้ค่าเริ่มต้น */ }
  return window.matchMedia?.('(min-width: 900px)').matches ? 'form' : 'data';
}
let stopPreview = null;

// ---------- ดูรายงาน ----------
function renderView(el, ctx, d, kind) {
  const { p } = ctx;
  const K = KIND[kind];
  const base = baseOf(p, kind);
  const canW = store.canWriteDaily(p, kind);
  const files = (d.files || []).map((id) => store.data.files.find((f) => f.id === id)).filter(Boolean);
  const docs = store.dailyDocs(d);
  const stale = dailyDocStale(d, docs);
  const vm = viewMode();
  const row = (k, v) => (v ? `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '');
  const same = store.dailyOf(p.id, kind);
  const prevD = same.find((x) => x.date < d.date);
  const nextD = [...same].reverse().find((x) => x.date > d.date);
  const boq = store.boqOf(p.id);
  const byId = (id) => boq.find((b) => b.id === id);
  const rows = Array.isArray(d.rows) && d.rows.length ? d.rows : null;
  const work = rows ? [] : linesOf(d.work).map(splitLine);
  const mats = linesOf(d.materials).map(splitLine);
  const linked = kind === '' ? store.dailyUpdate(d) : null;
  const boqRows = !rows && linked ? Object.entries(linked.entries || {}).map(([id, q]) => [byId(id), q]).filter(([it]) => it) : [];
  const other = kind === '' ? (store.isContractorOf(p) ? null : store.dailyAt(p.id, d.date, 'contractor')) : (store.isContractorOf(p) ? null : store.dailyAt(p.id, d.date, ''));
  const table = (head, trs) => `<div class="table-wrap"><table class="hist dy-tbl"><thead><tr>${head.map((h, i) => `<th${i && i === head.length - 1 ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${trs.join('')}</tbody></table></div>`;
  const items = [
    { act: 'print', icon: 'print', label: kind === '' ? 'บันทึกการควบคุมงานประจำวัน FM-002' : 'Daily Report and Daily Request PT-F07' },
    kind === '' && { act: 'cdaily', icon: 'print', label: 'Daily Report and Daily Request PT-F07' },
    kind === '' && d.materials && { act: 'mat', icon: 'print', label: 'ผลการตรวจวัสดุ FM-001' },
    kind === '' && d.instructions && { act: 'instr', icon: 'print', label: 'ใบสั่งการ PT-F06' },
    kind === '' && d.instructions && store.punchSupported() && store.canPunchInspect(p.id) && { act: 'to-punch', icon: 'flag', label: 'สร้างรายการแก้ไขงานจากข้อสั่งการ' },
    kind === '' && globalThis.PTRules.canUseStaffForms(store.me, p) && { act: 'accel', icon: 'print', label: 'หนังสือแจ้งเร่งรัดงาน PT-F10' },
    kind === '' && store.canSendReport('daily', p.id) && { act: 'mail', icon: 'mail', label: 'ส่งรายงานนี้ทางอีเมล' },
    canW && d.date === today() && canReportIncident(p) && { act: 'incident', icon: 'alert', label: 'แจ้งเหตุด้านความปลอดภัย' },
    (d.incident || /^\[\d\d:\d\d น\.\]/m.test(d.safety || '')) && { act: 'inc-print', icon: 'print', label: 'พิมพ์รายงานเหตุการณ์ความปลอดภัย' },
    canW && { sep: true },
    canW && { act: 'pdf', icon: 'file', label: 'สร้างไฟล์ PDF เก็บในแท็บเอกสาร' },
    canW && { act: 'sign', icon: 'edit', label: 'เปิดแบบฟอร์มเพื่อลงชื่อ แล้วบันทึกเข้าเอกสาร' },
    canW && { sep: true },
    canW && { act: 'del', icon: 'trash', label: 'ลบรายงานนี้', danger: true },
  ];
  el.innerHTML = `${kindTabs(p, kind)}
  <div class="toolbar">
    <div class="tb-info"><a class="link" href="${base}">${icon('chevL')}${esc(K.title)}</a></div>
    <div class="tb-actions">
      ${prevD ? `<a class="btn btn-sm" href="${base}/${prevD.date}" title="วันก่อนหน้า">${icon('chevL')}${fmt.date(prevD.date)}</a>` : ''}
      ${nextD ? `<a class="btn btn-sm" href="${base}/${nextD.date}" title="วันถัดไป">${fmt.date(nextD.date)}${icon('chevR')}</a>` : ''}
      ${menu({ items })}
      <button type="button" class="btn btn-sm" data-act="share-text" title="สรุปเป็นข้อความ ส่งในกลุ่ม LINE/Teams">${icon('share')}ส่งสรุป</button>
      ${canW ? `<a class="btn btn-primary" href="${base}/${d.date}/edit">${icon('edit')}แก้ไข</a>` : ''}
    </div>
  </div>
  <section class="panel dy-view">
    <header class="dy-vh"><h2>${esc(kind === 'contractor' ? 'Daily Report & Request ' : 'รายงานประจำวัน')}ที่ ${esc(fmt.dateLong(d.date))}</h2>
      <span class="muted small">บันทึกโดย ${esc(d.createdBy || d.createdByEmail)} · ${esc(fmt.dateTime(d.updatedAt || d.createdAt))}</span></header>
    ${other ? `<p class="notice dy-other">${icon(KIND[R.dailyKind(other)].ic)}<span>${kind === '' ? 'ผู้รับจ้างส่ง Daily Report & Request ของวันนี้แล้ว' : 'มีรายงานของผู้ควบคุมงานวันนี้แล้ว'} — <a class="link" href="${baseOf(p, R.dailyKind(other))}/${other.date}">เปิดดู</a></span></p>`
      : (kind === 'contractor' && store.canWriteDaily(p, '') && !store.isContractorOf(p) ? `<p class="notice dy-other">${icon('clipboard')}<span>ยังไม่มีรายงานของผู้ควบคุมงานวันนี้ — <a class="link" href="${baseOf(p, '')}/${d.date}/edit?from=c">บันทึกโดยดึงข้อมูลจากรายงานนี้</a></span></p>` : '')}
    ${(d.request || []).length && store.dailyReqOn ? reqBlock(p, d) : ''}
    <div class="seg seg-sm dy-vmode" role="group" aria-label="มุมมองรายงาน">
      <button type="button" data-vmode="form" aria-pressed="${vm === 'form'}">${icon('file')}แบบฟอร์ม ${esc(K.code)}</button>
      <button type="button" data-vmode="data" aria-pressed="${vm === 'data'}">${icon('list')}ข้อมูลรายงาน</button>
    </div>
    <div class="dy-pv" id="dy-pv"${vm === 'form' ? '' : ' hidden'}><button type="button" class="btn btn-sm dy-pv-open" data-act="pv-open">${icon('edit')}เปิดแบบฟอร์มเต็มหน้า</button></div>
    <div class="dy-data" id="dy-data"${vm === 'data' ? '' : ' hidden'}>
    <dl class="facts dy-facts">
      ${row('สภาพอากาศ', esc(weatherText(d)))}
      ${row('เวลาทำงาน', esc(d.workHours))}
      ${row('สถานที่', esc(d.location || ''))}
      ${row('ผู้แทนผู้รับจ้าง', esc(d.rep || ''))}
      ${row('ผู้ปฏิบัติงาน', `<b>${R.manpowerTotal(d)} คน</b>${d.manpower.length ? ` <small class="muted">(${esc(d.manpower.map((r) => `${tradeLabel(r.trade)} ${r.count}`).join(', '))})</small>` : ''}`)}
      ${row('เครื่องจักร', esc(d.equipment.map((r) => `${r.name} ${r.count}`).join(', ')))}
      ${linked && linked.manualPct !== '' && linked.manualPct != null ? row('ความคืบหน้ารวม', `<b>${fmt.num(+linked.manualPct)}%</b> <small class="muted">บันทึกพร้อมรายงานนี้</small>`) : ''}
      ${d.stoppage?.stopped ? row('หยุดงาน', `<b class="is-bad">${esc(`${d.stoppage.hours ? `${d.stoppage.hours} ชั่วโมง ` : ''}${d.stoppage.reason || ''}`)}</b>`) : ''}
    </dl>
    ${rows ? `<h3 class="dy-h">งานที่ดำเนินการ${kind === '' && linked ? ' <small class="muted">ปริมาณตามรายการ BOQ บันทึกเป็นความคืบหน้าของวันนี้แล้ว</small>' : ''}</h3>${table(['รายการ BOQ', 'รายละเอียดของงาน', 'ปริมาณ'], rows.map((r) => {
      const it = r.boq ? byId(r.boq) : null;
      return `<tr><td>${it ? `<small class="muted">${esc(it.group || '')}</small><br>${esc(boqLabel(it))}` : '<span class="muted">–</span>'}</td><td>${esc(r.w || (it ? it.desc : ''))}</td><td class="r num">${esc(qtyText(r.q, r.u || it?.unit || ''))}</td></tr>`;
    }))}` : ''}
    ${work.length ? `<h3 class="dy-h">งานที่ดำเนินการ</h3>${table(['รายละเอียดของงาน', 'ปริมาณงาน'], work.map(([w, q, u]) => `<tr><td>${esc(w)}</td><td class="r num">${esc(qtyText(q, u))}</td></tr>`))}` : ''}
    ${boqRows.length ? `<h3 class="dy-h">ปริมาณงานตาม BOQ <small class="muted">บันทึกเป็นความคืบหน้าของวันนี้แล้ว</small></h3>${table(['รายการ BOQ', 'ปริมาณ'], boqRows.map(([it, q]) => `<tr><td>${esc(boqLabel(it))}</td><td class="r num">${esc(`${(+q).toLocaleString('th-TH', { maximumFractionDigits: 2 })} ${it.unit || ''}`)}</td></tr>`))}` : ''}
    ${(d.request || []).length ? `<h3 class="dy-h">งานที่ขอทำวันถัดไป (Daily Request)</h3>${reqBlock(p, d, false, true)}` : ''}
    ${mats.length ? `<h3 class="dy-h">วัสดุเข้าหน่วยงาน</h3>${table(['ชนิด', 'ปริมาณ'], mats.map(([w, q, u]) => `<tr><td>${esc(w)}</td><td class="r num">${esc(qtyText(q, u))}</td></tr>`))}` : ''}
    ${d.incident && globalThis.PTRules.INCIDENT[d.incident] ? `<p class="notice ${globalThis.PTRules.INCIDENT_ALERT[d.incident] ? 'notice-bad' : 'notice-warn'} dy-incident">${icon('alert')}<span>เหตุด้านความปลอดภัย: <b>${esc(globalThis.PTRules.INCIDENT[d.incident])}</b></span></p>` : ''}
    ${[['ปัญหาและอุปสรรค', d.problems], ['การแก้ไข', d.solutions], ['ความปลอดภัย/อุบัติเหตุ', d.safety], ['ข้อสั่งการ/ข้อแนะนำต่อผู้รับจ้าง', d.instructions]]
    .filter(([, v]) => v).map(([k, v]) => `<h3 class="dy-h">${esc(k)}</h3><div class="dy-text">${esc(v)}</div>${v === d.instructions && kind === '' && store.punchSupported() && store.canPunchInspect(p.id) ? `<p class="dy-topunch"><button type="button" class="btn btn-sm" data-act="to-punch">${icon('flag')}สร้างเป็นรายการแก้ไขงาน</button> <small class="muted">ติดตามจนผู้รับจ้างแก้เสร็จ</small></p>` : ''}`).join('')}
    ${files.length ? `<h3 class="dy-h">ภาพประกอบ (${files.length})</h3><div class="dy-figs">${files.map((f, i) => `<figure><button class="fthumb" data-f="${esc(f.id)}" title="${esc(f.name)}"><img alt="" data-thumb="${esc(f.id)}"></button><figcaption><b>รูปที่ ${i + 1}</b> ${esc(d.captions?.[f.id] || '')}</figcaption></figure>`).join('')}</div>` : ''}
    </div>
    <h3 class="dy-h">ไฟล์รายงาน (PDF) <small class="muted">เก็บในแท็บเอกสาร หมวด ${esc(R.DAILY_DOC_CATEGORY)}</small></h3>
    <div class="dy-docs" id="dy-docs">${docs.length ? docs.map((f) => `<button type="button" class="btn btn-sm" data-doc="${esc(f.id)}" title="${esc(f.note || '')}">${icon('file')}${esc(f.name)}<small class="muted">${esc(fmt.dateTime(f.uploadedAt))}</small></button>`).join('')
      : `<span class="muted small">ยังไม่มีไฟล์${canW ? ' — กดเมนู "สร้างไฟล์ PDF เก็บในแท็บเอกสาร" หรือ "เปิดแบบฟอร์มเพื่อลงชื่อ"' : ''}</span>`}</div>
    ${stale ? `<p class="notice notice-warn dy-stale">${icon('alert')}<span>ไฟล์ PDF สร้างก่อนแก้ไขรายงานครั้งล่าสุด — ข้อมูลในไฟล์อาจไม่ตรงกับรายงาน${canW ? ' <button type="button" class="btn btn-sm" data-act="pdf2">สร้างไฟล์ใหม่</button>' : ''}</span></p>` : ''}
  </section>`;
  // มุมมองแบบฟอร์ม/ข้อมูล
  stopPreview?.(); stopPreview = null;
  const pv = el.querySelector('#dy-pv');
  const showMode = (m) => {
    el.querySelectorAll('[data-vmode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vmode === m)));
    pv.hidden = m !== 'form';
    el.querySelector('#dy-data').hidden = m !== 'data';
    if (m === 'form' && !stopPreview) stopPreview = mountFormPreview(pv, p, d);
  };
  el.querySelectorAll('[data-vmode]').forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem(VMODE_KEY, b.dataset.vmode); } catch { /* ไม่จำ */ }
    showMode(b.dataset.vmode);
  }));
  showMode(vm);
  el.querySelector('[data-act="pv-open"]').addEventListener('click', () => openDailyForm(p, K.form, { rec: d }));
  el.querySelector('[data-act="print"]').addEventListener('click', () => openDailyForm(p, K.form, { rec: d }));
  el.querySelector('[data-act="instr"]')?.addEventListener('click', () => openForm('instruction', { p, daily: d }));
  // 1.0.38 ข้อสั่งการ → รายการแก้ไขงาน (บรรทัดแรกเป็นชื่อรายการ ทั้งหมดเป็นรายละเอียด)
  el.querySelectorAll('[data-act="to-punch"]').forEach((tp) => tp.addEventListener('click', () => {
    const lines = String(d.instructions || '').split('\n').map((x) => x.replace(/^[\s\d.)\-•✓]+/, '').trim()).filter(Boolean);
    try { sessionStorage.setItem('pt.punch.prefill', JSON.stringify({ title: (lines[0] || '').slice(0, 200), note: `ข้อสั่งการในรายงานประจำวันที่ ${fmt.date(d.date)}:\n${d.instructions}`.slice(0, 2000) })); } catch { /* ไม่มีที่เก็บ */ }
    location.hash = `#/p/${encodeURIComponent(p.id)}/punch/new`;
  }));
  el.querySelector('[data-act="accel"]')?.addEventListener('click', () => openForm('accel', { p, date: d.date }));
  el.querySelector('[data-act="cdaily"]')?.addEventListener('click', () => {
    // มี Daily Report ของผู้รับจ้าง = ฉบับของโครงการ · ยังไม่มี = สำเนาจากรายงานนี้ (ใช้ภายนอก)
    const c = store.dailyAt(p.id, d.date, 'contractor');
    openDailyForm(p, 'cdaily', c ? { rec: c } : { rec: d, mode: 'copy' });
  });
  wireReqAck(el, ctx, d);
  el.querySelector('[data-act="mat"]')?.addEventListener('click', () => openForm('material', { p, date: d.date }));
  el.querySelector('[data-act="incident"]')?.addEventListener('click', () => openIncident(p, { onDone: () => { if (el.isConnected) window.dispatchEvent(new HashChangeEvent('hashchange')); } }));
  el.querySelector('[data-act="inc-print"]')?.addEventListener('click', () => openIncidentPrint(p, d));
  el.querySelector('[data-act="mail"]')?.addEventListener('click', () => openReportDialog('daily', { projectId: p.id, date: d.date }));
  el.querySelector('[data-act="sign"]')?.addEventListener('click', () => openDailyForm(p, K.form, { rec: d }));
  el.querySelector('[data-act="pdf"]')?.addEventListener('click', () => makePdf(p, d, { sign: savedSignature() }));
  // 1.0.45 สรุปเป็นข้อความสำหรับกลุ่ม LINE/Teams
  el.querySelector('[data-act="share-text"]')?.addEventListener('click', () => {
    const R = globalThis.PTRules;
    const ack = store.dailyReqOn ? R.dailyReqState(d) : '';
    const text = globalThis.PTRules.dailyText(d, p, {
      dateText: fmt.dateLong(d.date),
      boqName: (id) => { const it = byId(id); return it ? it.desc : ''; },
      url: `${location.origin}${location.pathname}${base}/${d.date}`,
      ackText: ack ? R.DAILY_REQ_STATE[ack] || '' : '',
    });
    shareText({ title: `${kind === 'contractor' ? 'Daily Report' : 'รายงานประจำวัน'} ${fmt.date(d.date)}`, text });
  });
  el.querySelector('[data-act="pdf2"]')?.addEventListener('click', () => makePdf(p, d, { sign: savedSignature() }));
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => preview(files.find((f) => f.id === b.dataset.f))));
  el.querySelectorAll('[data-doc]').forEach((b) => b.addEventListener('click', () => preview(docs.find((f) => f.id === b.dataset.doc))));
  loadThumbs(el, files);
  el.querySelector('[data-act="del"]')?.addEventListener('click', async () => {
    if (!(await confirmBox({ title: `ลบ${K.short}`, message: `ลบรายงานวันที่ ${esc(fmt.dateLong(d.date))}?${linked ? ' ปริมาณงานตาม BOQ ที่บันทึกพร้อมรายงานนี้จะถูกลบด้วย' : ''} (รูปถ่ายและไฟล์ PDF ยังอยู่ในแท็บเอกสาร)`, ok: 'ลบ', danger: true }))) return;
    try { await store.deleteDaily(d.id); toast('ลบรายงานแล้ว'); location.hash = base; } catch (ex) { toast(ex.message, 'bad'); }
  });
}

/** 1.0.42 คำขอทำงานวันถัดไป: ตาราง + ผลอนุญาต · ผู้ควบคุมงาน/เจ้าของโครงการติ๊กอนุญาตทีละรายการแล้วกดอนุญาต (ผู้รับจ้างได้อีเมล) */
function reqBlock(p, d, editing = false, plain = false) {
  const st = R.dailyReqState(d);
  const a = st !== 'wait' ? d.reqAck : null;
  const on = store.dailyReqOn;
  const canAck = on && R.canAckDailyReq(p, store.me);
  const form = !plain && canAck && (st === 'wait' || editing);
  const head = [...(form ? ['อนุญาต'] : []), 'รายละเอียดของงาน', 'ปริมาณ', 'ช่าง/คนงาน'];
  const mark = (i) => (a && !form ? (a.rows[i] ? `<span class="dq-ok" title="อนุญาต">${icon('check')}</span>` : `<span class="dq-no" title="ไม่อนุญาต">${icon('x')}</span>`) : '');
  const trs = d.request.map((r, i) => `<tr${a && !form && !a.rows[i] ? ' class="dq-row-no"' : ''}>${form ? `<td><label class="check"><input type="checkbox" data-dq="${i}" ${!a || a.rows[i] ? 'checked' : ''} aria-label="อนุญาต ${esc(r.work)}"></label></td>` : ''}<td>${mark(i)}${esc(r.work)}</td><td class="r num">${esc(qtyText(r.qty, r.unit))}</td><td class="r num">${esc(r.men ?? '')}</td></tr>`).join('');
  const tbl = `<div class="table-wrap"><table class="hist dy-tbl"><thead><tr>${head.map((h, i) => `<th${i && i === head.length - 1 ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${trs}</tbody></table></div>`;
  if (!on || plain) return tbl;
  const status = `<div class="dq-status"><span class="chip dq-st dq-${st}">${esc(R.DAILY_REQ_STATE[st])}</span>${a ? `<span class="muted">โดย ${esc(a.by)} · ${esc(fmt.dateTime(a.at))}</span>` : ''}${canAck && a && !editing ? `<button type="button" class="btn btn-sm btn-ghost" data-dq-edit>${icon('edit')}แก้ผล</button>` : ''}${!canAck && st === 'wait' ? '<span class="muted">รอผู้ควบคุมงานพิจารณา — ผู้รับจ้างได้ผลทางอีเมล</span>' : ''}</div>`;
  const stale = st === 'wait' && d.reqAck ? `<p class="muted dq-stale">${icon('info')}ผู้รับจ้างแก้คำขอหลังพิจารณาแล้ว — ต้องพิจารณาใหม่</p>` : '';
  const note = a && a.note && !form ? `<p class="dq-note">${esc(a.note)}</p>` : '';
  const ackForm = form ? `<div class="dq-form">
      <label class="field"><span>หมายเหตุถึงผู้รับจ้าง <small class="muted">(ต้องใส่ถ้าไม่อนุญาตบางรายการ)</small></span><textarea rows="2" maxlength="500" data-dq-note placeholder="เช่น ให้ประสานผู้ควบคุมงานก่อนเริ่มเท">${esc(a?.note || '')}</textarea></label>
      <div class="dq-acts"><button type="button" class="btn btn-primary" data-dq-go>${icon('check')}<span>อนุญาตทั้งหมด</span></button>${editing ? '<button type="button" class="btn" data-dq-cancel>ยกเลิก</button>' : ''}</div>
    </div>` : '';
  // อยู่เหนือปุ่มสลับมุมมอง (เห็นทั้งมุมมองแบบฟอร์มและข้อมูล) — ตารางเต็มอยู่ในมุมมองข้อมูลรายงาน
  return `<div class="dq" data-dq-box><h3 class="dy-h">คำขอทำงานวันถัดไป (Daily Request)</h3>${status}${stale}${note}${form ? tbl : ''}${ackForm}</div>`;
}
function wireReqAck(el, ctx, d) {
  const box = el.querySelector('[data-dq-box]');
  if (!box) return;
  const redraw = (editing) => { box.outerHTML = reqBlock(ctx.p, d, editing); wireReqAck(el, ctx, d); };
  box.querySelector('[data-dq-edit]')?.addEventListener('click', () => { redraw(true); el.querySelector('[data-dq-box] input[data-dq]')?.focus(); });
  box.querySelector('[data-dq-cancel]')?.addEventListener('click', () => redraw(false));
  const go = box.querySelector('[data-dq-go]');
  if (!go) return;
  const ta = box.querySelector('[data-dq-note]');
  attachQuickReplies(ta, ['dreq', 'dreqno']);
  const list = () => [...box.querySelectorAll('input[data-dq]')];
  const label = () => {
    const n = list().filter((x) => x.checked).length, all = list().length;
    go.querySelector('span').textContent = n === all ? 'อนุญาตทั้งหมด' : n ? `อนุญาต ${n} จาก ${all} รายการ` : 'ไม่อนุญาต';
    go.classList.toggle('btn-danger', !n);
  };
  box.addEventListener('change', (e) => { if (e.target.matches('input[data-dq]')) label(); });
  label();
  go.addEventListener('click', async () => {
    const rows = list().map((x) => x.checked);
    const note = ta.value.trim();
    if (rows.some((x) => !x) && !note) { fieldError(ta, 'ใส่เหตุผลที่ไม่อนุญาตให้ผู้รับจ้าง'); return; }
    setBusy(go, true, 'กำลังบันทึก…');
    try {
      const saved = await store.dailyReqAck(d.id, { rows, note });
      rememberReply(rows.every(Boolean) ? 'dreq' : 'dreqno', note);
      toast(`${R.DAILY_REQ_STATE[R.dailyReqState(saved)]}${mailNote(saved._mail, store.mode)}`, saved._mail?.error ? 'bad' : 'ok', 5000);
      Object.assign(d, saved);
      if (!advance()) renderView(el, ctx, d, 'contractor');
    } catch (ex) { toast(ex.message || 'บันทึกไม่สำเร็จ', 'bad', 6000); setBusy(go, false); }
  });
}

/** สร้างไฟล์ PDF ของรายงานแล้วเก็บในแท็บเอกสาร (แจ้งความคืบหน้าด้วยข้อความ) */
let pdfBusy = false;
async function makePdf(p, d, { sign = '' } = {}) {
  if (pdfBusy) { toast('กำลังสร้างไฟล์ PDF อยู่ — รอสักครู่', 'info'); return null; }
  pdfBusy = true;
  const close = toast('กำลังสร้างไฟล์ PDF ของรายงาน…', 'info', 120000);
  try {
    const rec = await saveDailyPdf(p, d, { sign });
    close?.();
    toast(`เก็บไฟล์ "${rec.name}" ในแท็บเอกสารแล้ว`, 'ok', 6000);
    // หน้ารายงานนี้ยังเปิดอยู่ → แสดงไฟล์ที่เพิ่งสร้าง
    if (!guard.dirty && document.querySelector('#dy-docs') && location.hash.includes(`/${d.date}`)) window.dispatchEvent(new Event('pt:rerender'));
    return rec;
  } catch (e) {
    close?.();
    toast(`สร้างไฟล์ PDF ไม่สำเร็จ: ${e.message}`, 'bad', 9000);
    return null;
  } finally {
    pdfBusy = false;
  }
}

/** รูปย่อจากระบบ — ดูไม่ได้ (เช่น ยังไม่ได้ลงชื่อเข้า Google ด้วยอีเมลที่ได้รับแชร์) แสดงไอคอนแทนภาพแตก */
function loadThumbs(el, files) {
  el.querySelectorAll('[data-thumb]').forEach(async (img) => {
    const f = files.find((x) => x.id === img.dataset.thumb);
    // 1.0.21 รูปย่อของ Drive ไม่ขึ้น (กันคุกกี้/คนละบัญชี) → ดึงรูปผ่านระบบแทน · ยังไม่ได้ → ป้ายชื่อไฟล์
    const giveUp = () => {
      const ph = document.createElement('span');
      ph.className = 'fthumb-ph';
      ph.innerHTML = `${icon('image')}<small>${esc(f?.name || 'รูปถ่าย')}</small>`;
      img.replaceWith(ph);
    };
    img.addEventListener('error', async () => {
      if (img.dataset.fb || !f) { giveUp(); return; }
      img.dataset.fb = '1';
      const u = await store.photoSrc(f, { max: 480, thumb: true }).catch(() => '');
      if (u && u.startsWith('data:')) { img.addEventListener('error', giveUp, { once: true }); img.src = u; } else giveUp();
    }, { once: true });
    try { const u = await store.thumbUrl(f); if (u) img.src = u; } catch { /* ignore */ }
  });
}

// ---------- ฟอร์มบันทึก (1.0.14: ช่องตรงกับแบบฟอร์ม FM-002 / PT-F07 — กรอกครั้งเดียว แบบฟอร์มดึงไปเอง) ----------
/** แถวกรอกหลายช่อง: cols = [{ k, ph, w, type, list, label }] */
function rowsBox(id, cols, rows, addLabel) {
  const tpl = `minmax(0, 1fr) ${cols.slice(1).map((c) => c.w || '90px').join(' ')} 32px`;
  return `<div class="dy-rows dy-rows-${cols.length}" id="${id}" style="--dy-cols:${tpl}">${rows.map((r, i) => rowHTML(cols, r, i)).join('')}</div>
    <button type="button" class="btn btn-sm btn-ghost" data-addrow="${id}">${icon('plus')}${esc(addLabel || 'เพิ่มแถว')}</button>`;
}
function rowHTML(cols, r, i) {
  return `<div class="dy-row" data-row="${i}">${cols.map((c) => c.type === 'select'
    ? `<select data-k="${c.k}" aria-label="${esc(c.label || c.ph)}">${c.options(r[c.k])}</select>`
    : `<input data-k="${c.k}" value="${esc(r[c.k] ?? '')}"${c.type ? ` type="${c.type}" min="0" step="any" inputmode="decimal"` : ''}${c.list ? ` list="${c.list}"` : ''} placeholder="${esc(c.ph)}" aria-label="${esc(c.label || c.ph)}" maxlength="${c.max || 300}">`).join('')}
    <button type="button" class="icon-btn" data-rmrow aria-label="ลบแถว">${icon('x')}</button></div>`;
}
const readRowsOf = (box) => [...box.querySelectorAll('.dy-row')].map((r) => {
  const o = {};
  r.querySelectorAll('[data-k]').forEach((x) => { o[x.dataset.k] = x.value; });
  return o;
});

/** แถวงานที่ดำเนินการ (1.0.15): หมวด BOQ → รายการ BOQ → รายละเอียด (พิมพ์เองได้ ไม่ต้องตรงกับชื่อรายการ) → ปริมาณ → หน่วย */
/** 1.0.16 % สะสมของรายการ BOQ ⇄ ปริมาณของวันนี้ — before = ปริมาณสะสมก่อนรายงานนี้ */
const numOf = (v) => { const x = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) ? x : null; };
const trimNum = (x) => String(Math.round(x * 10000) / 10000);
export function pctFromQty(it, before, q) {
  const qty = +it?.qty || 0;
  const n = numOf(q);
  if (!(qty > 0) || n == null) return '';
  return String(Math.round(((before + n) / qty) * 10000) / 100);
}
export function qtyFromPct(it, before, pct) {
  const qty = +it?.qty || 0;
  const n = numOf(pct);
  if (!(qty > 0) || n == null) return { q: '', low: false };
  const q = (Math.min(Math.max(n, 0), 1000) / 100) * qty - before;
  return { q: q > 0 ? trimNum(q) : '0', low: q < -1e-9 };
}

function workRows(boq, { remain = null, before = null } = {}) {
  const NONE = 'ไม่ระบุหมวด';
  const groups = [...new Set(boq.map((b) => b.group || NONE))];
  const itemOf = (id) => (id ? boq.find((b) => b.id === id) : null);
  // 1.0.21 งานที่ผลงานสะสม (ก่อนรายงานนี้) ครบ 100% แล้ว: ยังเลือกได้ แต่มาร์คว่าเสร็จแล้ว
  const finOf = (b) => !!(before && +b.qty > 0 && before(b) >= +b.qty - 1e-9);
  const groupOf = (r) => { const it = itemOf(r.boq); return it ? (it.group || NONE) : (r.g || ''); };
  const opt = (b, sel) => { const fin = finOf(b); return `<option value="${esc(b.id)}"${b.id === sel ? ' selected' : ''}${fin ? ' class="is-fin"' : ''}>${esc(`${fin ? '✓ ' : ''}${boqLabel(b)}${b.unit ? ` (${b.unit})` : ''}${fin ? ' · เสร็จแล้ว' : ''}`)}</option>`; };
  // 1.0.22 เลือกรายการ BOQ จากช่องเดียว (จัดกลุ่มตามหมวด) — ไม่ต้องเลือกหมวดก่อน
  const options = (sel) => (groups.length > 1
    ? groups.map((g) => `<optgroup label="${esc(g)}">${boq.filter((b) => (b.group || NONE) === g).map((b) => opt(b, sel)).join('')}</optgroup>`).join('')
    : boq.map((b) => opt(b, sel)).join(''));
  const html = (r, i) => {
    const it = itemOf(r.boq);
    const left = it && remain ? remain(it) : null;
    const prior = it && before ? before(it) : 0;
    const pctOk = !!(it && before && +it.qty > 0);
    const pctTip = pctOk ? `ก่อนรายงานนี้ทำได้แล้ว ${fmt.num(prior)} ${it.unit || ''} (${fmt.num((prior / +it.qty) * 100)}%) — พิมพ์ % สะสมหลังวันนี้ ระบบคำนวณปริมาณของวันนี้ให้` : 'เลือกรายการ BOQ ก่อน จึงกรอกเป็น % ได้';
    const meta = pctOk ? `<small class="dy-wmeta${finOf(it) ? ' is-fin' : ''}">${finOf(it) ? '✓ รายการนี้ครบ 100% แล้ว · ' : ''}ก่อนวันนี้ทำได้ ${esc(fmt.num(prior))} จาก ${esc(fmt.num(+it.qty))} ${esc(it.unit || '')} (${esc(fmt.num((prior / +it.qty) * 100))}%)${left != null ? ` · เหลือ ${esc(fmt.num(left))}` : ''}</small>` : '';
    return `<div class="dy-row dy-wrow${boq.length ? '' : ' no-boq'}" data-row="${i}">
      ${boq.length ? `<select data-k="boq" aria-label="รายการ BOQ"><option value="">${it ? '— งานนอก BOQ —' : '— เลือกรายการ BOQ (หรือเว้นไว้ถ้านอก BOQ) —'}</option>${options(r.boq)}</select>` : ''}
      <input data-k="w" value="${esc(r.w ?? '')}" list="dl-work" maxlength="300" placeholder="${esc(it ? `รายละเอียด (เว้นว่างได้ = ${it.desc})` : 'งานที่ทำ เช่น เทคอนกรีตฐานราก F1–F4')}" aria-label="รายละเอียดของงาน">
      <input data-k="q" value="${esc(r.q ?? '')}" inputmode="decimal" maxlength="40" placeholder="${esc(left != null ? `เหลือ ${fmt.num(left)}` : 'ปริมาณ')}" aria-label="ปริมาณ"${left != null ? ` title="ปริมาณตาม BOQ ที่ยังเหลือ ${esc(fmt.num(left))} ${esc(it.unit || '')}"` : ''}>
      <input data-k="u" value="${esc(it ? (it.unit || r.u || '') : (r.u ?? ''))}" list="dl-unit" maxlength="40" placeholder="หน่วย" aria-label="หน่วย"${it ? ' readonly tabindex="-1" title="หน่วยตามรายการ BOQ"' : ''}>
      ${boq.length && before ? `<label class="dy-pct" title="${esc(pctTip)}"><input data-k="pct" value="${esc(pctOk ? pctFromQty(it, prior, r.q) : '')}" inputmode="decimal" maxlength="8" placeholder="สะสม" aria-label="ความคืบหน้าสะสมของรายการ (%) หลังวันนี้"${pctOk ? '' : ' disabled'}><span aria-hidden="true">%</span></label>` : ''}
      <button type="button" class="icon-btn" data-rmrow aria-label="ลบแถว">${icon('x')}</button>${meta}</div>`;
  };
  return { html, itemOf, groupOf, before, finOf };
}

function renderEditor(el, ctx, date, existing, kind, prefill = null) {
  const { p } = ctx;
  const K = KIND[kind];
  const base = baseOf(p, kind);
  const key = `${p.id}|${kind}|${date}|${existing?.id || 'new'}`;
  const filesById = (id) => store.data.files.find((f) => f.id === id);
  if (ed.key !== key || !ed.items) {
    ed.key = key;
    // รูปเดิม (เรียงตามรายงาน) + รูปใหม่ที่ยังไม่บันทึก — มีคำบรรยายใต้ภาพและย้ายลำดับได้
    ed.items = (existing?.files || []).filter(filesById).map((id) => ({ id, caption: existing.captions?.[id] || '' }));
  }
  const last = store.dailyOf(p.id, kind).find((x) => x.date < date);
  const src = prefill ? { ...(existing || {}), ...prefill } : existing;
  const d = src || { weather: {}, manpower: [], equipment: [], stoppage: {}, request: [], workHours: last?.workHours || '08:00–17:00' };
  d.weather = d.weather || {}; d.manpower = d.manpower || []; d.equipment = d.equipment || []; d.stoppage = d.stoppage || {};
  const W = Object.entries(R.WEATHER);
  const notifyTo = kind === '' ? R.reportRecipients(p, 'daily', true, store.settings).filter((e) => e !== R.norm(store.me.email)) : [];
  const voc = learned(p.id);
  const sug = (k) => suggestions(p.id, k, voc);
  const boq = store.boqOf(p.id);
  const linked = kind === '' ? store.dailyUpdate(existing) : null;
  const outdated = store.mode === 'gas' && store.serverOutdated('1.0.15');
  const contractorRec = kind === '' && !store.isContractorOf(p) ? store.dailyAt(p.id, date, 'contractor') : null;
  // ปริมาณที่ยังเหลือของรายการ BOQ (ไม่นับปริมาณของรายงานนี้)
  const cum = store.analysis(p.id)?.cum || {};
  const mine = linked?.entries || {};
  const remain = (it) => Math.max(0, (+it.qty || 0) - ((cum[it.id] || 0) - (+mine[it.id] || 0)));
  // 1.0.16 ปริมาณสะสมของรายการ ณ วันที่ของรายงาน (ไม่นับปริมาณของรายงานนี้) — ใช้แปลง % สะสม ⇄ ปริมาณของวันนี้
  const linkId = existing ? store.dailyUpdateId(existing.id) : '';
  const upsAll = store.updatesOf(p.id).filter((u) => u.id !== linkId);
  let curDate = date; // วันที่ในฟอร์ม (เปลี่ยนได้ระหว่างกรอก)
  const before = (it) => upsAll.filter((u) => u.date <= curDate).reduce((a, u) => a + (+(u.entries || {})[it.id] || 0), 0);
  const WR = workRows(boq, { remain: kind === '' ? remain : null, before });
  // 1.0.16 โครงการที่คิดความคืบหน้าแบบกรอก % เอง (หรือยังไม่มี BOQ): ใส่ % รวมในรายงานประจำวันได้เลย
  const canProg = kind === '' && store.can(p, 'recordProgress') && !store.isContractorOf(p);
  const manualMode = canProg && p.progressMethod !== 'time' && (p.progressMethod === 'manual' || !boq.length);
  const prevManual = (() => {
    const ups = upsAll.filter((u) => u.date <= date && u.manualPct !== '' && u.manualPct != null && Number.isFinite(+u.manualPct))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return ups.length ? +ups[ups.length - 1].manualPct : null;
  })();
  const myManual = linked && linked.manualPct !== '' && linked.manualPct != null ? linked.manualPct : '';
  const blank = (o) => [o];
  // งานที่ทำ: แถวที่บันทึกแบบ 1.0.15 หรือแปลงจากข้อความเดิม + ปริมาณ BOQ ที่บันทึกพร้อมรายงาน (1.0.14)
  let work;
  if (Array.isArray(d.rows) && d.rows.length) work = d.rows.map((r) => ({ boq: r.boq || '', w: r.w || '', q: r.q ?? '', u: r.u || '' }));
  else {
    work = linesOf(d.work).map(splitLine).map(([w, q, u]) => ({ boq: '', w, q, u }));
    if (!prefill) Object.entries(linked?.entries || {}).forEach(([id, q]) => { const it = boq.find((b) => b.id === id); if (it) work.push({ boq: id, w: '', q: String(q), u: it.unit || '' }); });
  }
  const st = {
    manpower: d.manpower.length ? d.manpower.map((r) => ({ trade: tradeLabel(r.trade), count: r.count })) : blank({ trade: '', count: '' }),
    equipment: d.equipment.length ? d.equipment.map((r) => ({ ...r })) : blank({ name: '', count: '' }),
    work: work.length ? work : blank({ boq: '', w: '', q: '', u: '' }),
    mats: linesOf(d.materials).map(splitLine).map(([w, q, u]) => ({ w, q, u })),
    req: (d.request || []).map((r) => ({ w: r.work, q: r.qty, u: r.unit, m: r.men })),
  };
  if (!st.mats.length) st.mats = blank({ w: '', q: '', u: '' });
  if (!st.req.length) st.req = blank({ w: '', q: '', u: '', m: '' });
  const showReq = kind === 'contractor' || (d.request || []).length > 0;
  const COLS = {
    'dy-mp': [{ k: 'trade', ph: 'ตำแหน่ง/ประเภทช่าง', list: 'dl-trade', label: 'ตำแหน่ง' }, { k: 'count', ph: 'จำนวน', type: 'number', w: '90px', label: 'จำนวนคน' }],
    'dy-eq': [{ k: 'name', ph: 'เครื่องจักร/เครื่องมือ', list: 'dl-equip', label: 'เครื่องจักร' }, { k: 'count', ph: 'จำนวน', type: 'number', w: '90px', label: 'จำนวนเครื่อง' }],
    'dy-req': [{ k: 'w', ph: 'งานที่จะทำ', list: 'dl-req', label: 'งานที่ขอทำ' }, { k: 'q', ph: 'ปริมาณ', w: '80px', label: 'ปริมาณ' }, { k: 'u', ph: 'หน่วย', list: 'dl-unit', w: '88px', label: 'หน่วย' }, { k: 'm', ph: 'ช่าง/คน', type: 'number', w: '80px', label: 'ช่างและคนงาน' }],
    'dy-mat': [{ k: 'w', ph: 'ชนิดวัสดุ', list: 'dl-mat', label: 'ชนิดวัสดุ' }, { k: 'q', ph: 'ปริมาณ', w: '80px', label: 'ปริมาณ' }, { k: 'u', ph: 'หน่วย', list: 'dl-unit', w: '88px', label: 'หน่วย' }],
  };
  const STATE = { 'dy-mp': 'manpower', 'dy-eq': 'equipment', 'dy-work': 'work', 'dy-req': 'req', 'dy-mat': 'mats' };
  const dl = (id, list) => `<datalist id="${id}">${list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
  let sig = savedSignature();
  // 1.0.31 ลายมือชื่อ: วาด หรือเลือกไฟล์รูป/PDF (สแกนลายเซ็น) — ระบบตัดพื้นขาวออกให้
  const sigHTML = () => (sig
    ? `<label class="check"><input type="checkbox" id="dy-sign" checked>ลงลายมือชื่อของฉันในไฟล์ <img class="dy-sigimg" src="${esc(sig)}" alt="ลายมือชื่อที่จำไว้"></label><button type="button" class="btn btn-sm btn-ghost" data-act="sig-new">${icon('edit')}วาดใหม่</button><button type="button" class="btn btn-sm btn-ghost" data-act="sig-file">${icon('upload')}ใช้ไฟล์รูป/PDF</button>`
    : `<button type="button" class="btn btn-sm" data-act="sig-new">${icon('edit')}วาดลายมือชื่อ</button><button type="button" class="btn btn-sm" data-act="sig-file">${icon('upload')}เลือกไฟล์ลายเซ็น (รูป หรือ PDF)</button>`);
  const repDefault = p.contractorRep || (R.members(p).find((m) => m.role === 'contractor')?.name || '');
  const repList = [...new Set([p.contractorRep, ...R.members(p).filter((m) => m.role === 'contractor').map((m) => m.name || R.memberName(p, m.email))].filter(Boolean))];
  // 1.0.22 ร่างที่ยังไม่บันทึก (ไม่ใช่กรณีเพิ่งดึงข้อมูล/กู้คืน)
  const dKey = draftKey(p.id, kind, existing?.id);
  const draft = !prefill ? readDraft(dKey) : null;
  const draftOk = draft && (!existing || String(draft.at) > String(existing.updatedAt || existing.createdAt || ''));
  // ส่วน "บันทึกเพิ่มเติม" เปิดเองเมื่อมีข้อมูล
  const hasMore = !!(d.weather?.night || (d.weather?.pm25 !== '' && d.weather?.pm25 != null) || (d.weather?.rain !== '' && d.weather?.rain != null) || linesOf(d.materials).length || d.stoppage?.stopped || d.safety || d.instructions || d.incident);
  const wxSeg = (name) => `<div class="seg seg-sm dy-wx" role="radiogroup" aria-label="${name === 'am' ? 'อากาศช่วงเช้า' : 'อากาศช่วงบ่าย'}">${W.map(([k, l]) => `<label><input type="radio" name="${name}" value="${k}" ${d.weather?.[name] === k ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>`;
  el.innerHTML = `${kindTabs(p, kind)}
  <form class="panel upd dy-form" id="dyf" novalidate data-kind="${kind || 'sup'}">
    <header class="upd-head">
      <div><h2>${existing ? `แก้ไข${esc(K.short)}` : `บันทึก${esc(K.short)}`}</h2><p class="muted">${kind === 'contractor'
        ? 'กรอกครั้งเดียว ใช้ในแบบ PT-F07 และผู้ควบคุมงานดึงไปใช้ต่อได้'
        : 'กรอกครั้งเดียว ใช้ในแบบ FM-002 รายงานประจำสัปดาห์ และความคืบหน้าตาม BOQ'} · ช่องที่ไม่มีข้อมูลเว้นว่างได้</p></div>
      <label class="field field-inline"><span>วันที่</span><input type="date" name="date" value="${esc(date)}" max="${esc(R.addDaysIso(today(), 1))}" required></label>
    </header>
    ${outdated ? `<p class="notice notice-warn">${icon('alert')}<span>Code.gs ยังเป็นเวอร์ชัน ${esc(store.meta.version || 'เก่า')} — งานที่ทำตามรายการ BOQ${kind === 'contractor' ? ' และ Daily Report ของผู้รับจ้าง' : ''} จะบันทึกได้หลังผู้ดูแลวาง Code.gs 1.0.15</span></p>` : ''}
    ${draftOk ? `<p class="notice dy-draft" id="dy-draft">${icon('refresh')}<span>มีข้อมูลที่กรอกค้างไว้ยังไม่ได้บันทึก (${esc(fmt.dateTime(draft.at))}) — รูปที่เลือกไว้ต้องเลือกใหม่</span><button type="button" class="btn btn-sm btn-primary" data-act="draft-use">${icon('refresh')}กรอกต่อจากที่ค้างไว้</button><button type="button" class="btn btn-sm btn-ghost" data-act="draft-drop">ทิ้ง</button></p>` : ''}
    ${outboxPending({ projectId: p.id, kind }).some((r) => r.input.date === date && (r.input.id || '') === (existing?.id || '')) ? `<p class="notice notice-warn">${icon('clock')}<span>มีรายงานของวันนี้ที่บันทึกตอนไม่มีสัญญาณและยังรอส่งอยู่ในเครื่องนี้ — ดูที่หน้ารายการ${esc(K.short)} (ส่งหรือทิ้งก่อน เพื่อไม่ให้ซ้ำกัน)</span></p>` : ''}
    ${contractorRec ? `<p class="notice dy-other">${icon('users')}<span>ผู้รับจ้างส่ง Daily Report ของวันนี้แล้ว (${R.manpowerTotal(contractorRec)} คน)</span><button type="button" class="btn btn-sm" data-act="from-c">${icon('copy')}ดึงข้อมูลจากรายงานผู้รับจ้าง</button></p>` : ''}

    <section class="dy-sec" aria-labelledby="dy-s1"><h3 class="dy-sh" id="dy-s1"><span class="dy-n">1</span>สภาพอากาศและเวลาทำงาน<button type="button" class="btn btn-sm btn-ghost dy-wxauto" data-act="wx-auto" title="ดึงสภาพอากาศของวันที่ในรายงานจากพิกัดหน้างาน (Open-Meteo)">${icon('cloud')}ดึงสภาพอากาศอัตโนมัติ</button></h3>
      <div class="form-grid">
        <div class="field"><span>ช่วงเช้า</span>${wxSeg('am')}</div>
        <div class="field"><span>ช่วงบ่าย <small class="muted">เลือกช่วงเช้าแล้ว ระบบใส่ให้เหมือนกัน เปลี่ยนได้</small></span>${wxSeg('pm')}</div>
        <label class="field"><span>เวลาทำงาน</span><input name="workHours" value="${esc(d.workHours || '')}" maxlength="40" placeholder="เช่น 08:00–17:00, OT ถึง 20:00"></label>
        <label class="field"><span>สถานที่ / จุดที่ทำงานวันนี้ <small class="muted">ค่าตั้งต้นจากข้อมูลโครงการ</small></span><input name="location" value="${esc(d.location ?? p.location ?? '')}" maxlength="200" placeholder="เช่น อาคาร A ชั้น 2, กม. 1+200"></label>
        <label class="field"><span>ผู้แทนผู้รับจ้าง</span><input name="rep" value="${esc(d.rep ?? repDefault)}" maxlength="120" list="dl-rep" placeholder="ชื่อผู้แทน/วิศวกรของผู้รับจ้างที่หน้างาน"></label>
      </div>
    </section>

    <section class="dy-sec" aria-labelledby="dy-s2"><h3 class="dy-sh" id="dy-s2"><span class="dy-n">2</span>${kind === 'contractor' ? 'งานที่ทำได้วันนี้' : 'งานที่ดำเนินการวันนี้'}</h3>
      <p class="dy-help muted">${boq.length
        ? `เลือกรายการ BOQ แล้วใส่<b>ปริมาณของวันนี้</b> หรือ <b>% สะสม</b> (ระบบคำนวณให้) · งานนอก BOQ ไม่ต้องเลือกรายการ พิมพ์รายละเอียดได้เลย${kind === '' ? (canProg ? ' · ความคืบหน้าของโครงการอัปเดตให้อัตโนมัติ' : '') : ' · ผู้ควบคุมงานเป็นผู้ยืนยันเป็นความคืบหน้า'}`
        : 'พิมพ์งานทีละรายการ ใส่ปริมาณและหน่วยถ้ามี · กด Enter เพื่อไปช่องถัดไป/เพิ่มแถว'}</p>
      <div class="dy-chips" id="dy-plan" hidden></div>
      ${(() => { // 1.0.43 งานที่ขอไว้ในรายงานก่อนหน้า (Daily Request) → งานที่ทำวันนี้ ในคลิกเดียว
        if (kind !== 'contractor' || !last || !(last.request || []).length || (existing && (existing.rows || []).length)) return '';
        const st0 = R.dailyReqState(last);
        const list = st0 === 'no' ? [] : last.request.filter((r, i) => st0 === 'wait' || last.reqAck.rows[i]);
        if (!list.length) return '';
        return `<div class="dy-chips dy-fromreq"><button type="button" class="chip-btn" data-act="from-req">${icon('check')}เพิ่มงานที่${st0 === 'wait' ? 'ขอไว้' : 'ได้รับอนุญาต'}เมื่อ ${esc(fmt.date(last.date))} (${list.length} รายการ)</button></div>`;
      })()}
      <div class="dy-rows dy-wrows" id="dy-work">${st.work.map((r, i) => WR.html(r, i)).join('')}</div>
      <button type="button" class="btn btn-sm btn-ghost" data-addrow="dy-work">${icon('plus')}เพิ่มรายการ</button>
      ${manualMode ? `<label class="field dy-mpct"><span>ความคืบหน้ารวมของโครงการ ณ วันนี้ (%) <small class="muted">ไม่แสดงในแบบฟอร์ม${prevManual != null ? ` · ครั้งก่อน ${fmt.num(prevManual)}%` : ''}</small></span>
        <input type="number" name="manualPct" min="0" max="100" step="0.01" inputmode="decimal" value="${esc(prefill && prefill.manualPct !== undefined ? prefill.manualPct : myManual)}" placeholder="${prevManual != null ? `เช่น ${fmt.num(prevManual)}` : 'เช่น 35'}"></label>` : ''}
    </section>

    <section class="dy-sec" aria-labelledby="dy-s2p"><h3 class="dy-sh" id="dy-s2p"><span class="dy-n">3</span>ปัญหาและการแก้ไข <small class="muted">ไม่มีให้เว้นว่าง · ใช้ในแบบ ${esc(K.code)} และรายงานประจำสัปดาห์</small></h3>
      <div class="form-grid">
        <label class="field"><span>ปัญหาและอุปสรรค</span><textarea name="problems" rows="3" maxlength="2000" placeholder="เช่น ฝนตกช่วงบ่าย เทคอนกรีตไม่ได้ · วัสดุมาส่งล่าช้า">${esc(d.problems || '')}</textarea></label>
        <label class="field"><span>การแก้ไข</span><textarea name="solutions" rows="3" maxlength="2000" placeholder="เช่น เลื่อนเทคอนกรีตเป็นพรุ่งนี้เช้า · ให้ผู้รับจ้างเร่งติดตามผู้ขาย">${esc(d.solutions || '')}</textarea></label>
      </div>
    </section>

    <section class="dy-sec" aria-labelledby="dy-s3"><h3 class="dy-sh" id="dy-s3"><span class="dy-n">4</span>คนงานและเครื่องจักร <b id="dy-men" class="num dy-men"></b>
      ${last && !existing && !prefill ? `<button type="button" class="btn btn-sm dy-copybtn" data-act="copy" title="คัดลอกคนงาน เครื่องจักร และเวลาทำงานจากรายงานวันที่ ${esc(fmt.date(last.date))}">${icon('copy')}ใช้ชุดเดิมจาก ${esc(fmt.date(last.date))}</button>` : ''}</h3>
      <div class="form-grid">
        <div class="field"><span>ผู้ปฏิบัติงาน/คนงาน</span>${rowsBox('dy-mp', COLS['dy-mp'], st.manpower)}</div>
        <div class="field"><span>เครื่องจักร/เครื่องมือ</span>${rowsBox('dy-eq', COLS['dy-eq'], st.equipment)}</div>
      </div>
    </section>

    <section class="dy-sec" aria-labelledby="dy-s4"><h3 class="dy-sh" id="dy-s4"><span class="dy-n">5</span>ภาพถ่ายหน้างาน <small class="muted" id="dy-phn"></small></h3>
      <label class="drop drop-sm dy-drop" id="dy-drop">${icon('image')}<b>ถ่ายรูปหรือเลือกรูป</b><small class="muted">เลือกได้หลายรูป · ลากมาวางได้ · ใส่คำบรรยายใต้ภาพ เช่น "ดำเนินการผูกเหล็ก"</small><input type="file" accept="image/*" multiple hidden id="dy-photos"></label>
      <ol class="dy-photos" id="dy-list"></ol>
    </section>

    ${showReq ? `<section class="dy-sec" aria-labelledby="dy-s5"><h3 class="dy-sh" id="dy-s5"><span class="dy-n">6</span>งานที่ขอทำวันถัดไป <small class="muted">Daily Request ในแบบ PT-F07${kind === 'contractor' ? ' — ผู้ควบคุมงานเห็นและพิจารณาได้' : ''}</small></h3>${rowsBox('dy-req', COLS['dy-req'], st.req, 'เพิ่มงาน')}<div class="dy-chips" id="dy-rplan" hidden></div></section>` : ''}

    <details class="dy-more" id="dy-more"${hasMore ? ' open' : ''}>
      <summary><span class="dy-sh">${icon('plus')}บันทึกเพิ่มเติม <small class="muted">วัสดุเข้าหน่วยงาน · การหยุดงาน · ความปลอดภัย${kind === '' ? ' · ข้อสั่งการ' : ''} · อากาศกลางคืน/PM2.5</small></span></summary>
      <div class="form-grid">
        <div class="field"><span>วัสดุที่นำเข้าหน่วยงาน</span>${rowsBox('dy-mat', COLS['dy-mat'], st.mats, 'เพิ่มวัสดุ')}</div>
        <div class="field"><span>การหยุดงาน</span>
          <label class="check"><input type="checkbox" name="stopped" ${d.stoppage?.stopped ? 'checked' : ''}>มีการหยุดงาน/งานล่าช้า</label>
          <div class="dy-stop" ${d.stoppage?.stopped ? '' : 'hidden'}><input name="hours" type="number" min="0" max="24" step="0.5" value="${esc(d.stoppage?.hours || '')}" placeholder="ชั่วโมง" aria-label="จำนวนชั่วโมง"><input name="reason" value="${esc(d.stoppage?.reason || '')}" maxlength="500" placeholder="สาเหตุ เช่น ฝนตกหนัก รอวัสดุ" aria-label="สาเหตุ"></div></div>
        <label class="field"><span>เหตุด้านความปลอดภัยวันนี้ <small class="muted">ใช้นับ "ปลอดอุบัติเหตุ N วัน" · บาดเจ็บ/เสียหาย แจ้งเจ้าของโครงการทันที</small></span>
          ${store.mode === 'gas' && store.serverOutdated?.('1.0.45') ? '<small class="muted">บันทึกเหตุได้หลังผู้ดูแลระบบอัปเดต Code.gs เป็น 1.0.45 — ระหว่างนี้เขียนในช่องความปลอดภัยด้านล่าง</small>' : `<select name="incident"><option value="">ไม่มีเหตุการณ์</option>${Object.entries(globalThis.PTRules.INCIDENT).map(([k, l]) => `<option value="${k}" ${d.incident === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`}</label>
        <label class="field"><span>ความปลอดภัย/อุบัติเหตุ <small class="muted">กดรายการตรวจด้านล่างเพื่อเติมข้อความ</small></span><textarea name="safety" rows="2" maxlength="2000" placeholder="ถ้าไม่มีให้เว้นว่าง">${esc(d.safety || '')}</textarea></label>
        <div class="dy-safe" role="group" aria-label="รายการตรวจความปลอดภัย">${SAFETY_CHECKS.map((t) => `<button type="button" class="chip-btn" data-safe="${esc(t)}">${icon('check')}${esc(t)}</button>`).join('')}${store.can(p, 'submit') ? `<a class="btn btn-sm btn-ghost dy-inc" href="#/p/${encodeURIComponent(p.id)}/subs/new?tpl=incident" target="_blank" rel="noopener">${icon('alert')}แจ้งเหตุ/อุบัติเหตุด่วน</a>` : ''}</div>
        ${kind === '' ? `<label class="field"><span>ข้อสั่งการ/ข้อแนะนำต่อผู้รับจ้าง <small class="muted">ช่อง "การแก้ไข" ใน FM-002</small></span><textarea name="instructions" rows="2" maxlength="2000" placeholder="พิมพ์เป็นใบสั่งการ (PT-F06) ได้">${esc(d.instructions || '')}</textarea></label>` : ''}
        <div class="field dy-night"><span>อากาศกลางคืน (18.00–06.00 น.) และฝุ่น</span><div class="dy-inl">
          <select name="night" aria-label="อากาศกลางคืน"><option value="">— ไม่ระบุ —</option>${W.map(([k, l]) => `<option value="${k}" ${d.weather?.night === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <input name="pm25" type="number" min="0" max="1000" step="1" inputmode="numeric" value="${esc(d.weather?.pm25 ?? '')}" placeholder="PM2.5" aria-label="PM2.5 ไมโครกรัมต่อลูกบาศก์เมตร"><small class="muted">µg/m³</small>
          <input name="rain" type="number" min="0" max="1000" step="0.1" inputmode="decimal" value="${esc(d.weather?.rain ?? '')}" placeholder="ฝน" aria-label="ปริมาณฝนรวมของวัน มิลลิเมตร" title="ปริมาณฝนรวมของวัน (ปุ่มดึงสภาพอากาศเติมให้)"><small class="muted">มม.</small></div></div>
        ${showReq ? '' : `<p class="field hint dy-reqhint">${icon('users')}งานที่ขอทำวันถัดไป (Daily Request) ผู้รับจ้างกรอกเองในแท็บ "${esc(KIND.contractor.title)}"</p>`}
      </div>
    </details>
    ${dl('dl-rep', repList)}${dl('dl-trade', sug('trade'))}${dl('dl-equip', sug('equip'))}${dl('dl-work', sug('work'))}${dl('dl-req', sug('req').concat(sug('work')))}${dl('dl-mat', sug('mat'))}${dl('dl-unit', sug('unit'))}${dl('dl-cap', sug('cap'))}
    <div class="dy-pdf" id="dy-pdfbox">
      <label class="check"><input type="checkbox" id="dy-pdf" ${pdfPref() ? 'checked' : ''}>${icon('file')}เก็บเป็นไฟล์ PDF (แบบ ${esc(K.code)}) ในแท็บเอกสาร หมวด "${esc(R.DAILY_DOC_CATEGORY)}"</label>
      <div class="dy-signrow"><span class="dy-signlab">ลายมือชื่อ${kind === 'contractor' ? 'ผู้รายงาน' : 'ผู้ควบคุมงาน'}ในไฟล์ PDF</span><span class="dy-sig" id="dy-sig">${sigHTML()}</span></div>
      <input type="file" id="dy-sigfile" accept="image/*,application/pdf,.pdf" hidden>
    </div>
    <footer class="upd-foot">
      <span class="dy-sum muted" id="dy-sum" aria-live="polite"></span>
      ${notifyTo.length ? `<label class="check upd-notify" title="${esc(notifyTo.map((e) => personName(p, e)).join(', '))}"><input type="checkbox" id="dy-notify">${icon('mail')}ส่งอีเมลทันที ${notifyTo.length} คน</label>` : ''}
      <a class="btn" href="${base}${existing ? `/${existing.date}` : ''}" data-act="cancel">ยกเลิก</a>
      <button class="btn btn-primary" type="submit" data-act="save">${icon('check')}บันทึก</button>
    </footer>
  </form>`;
  const form = el.querySelector('#dyf');
  // 1.0.37 รายการตรวจความปลอดภัย → เติมบรรทัดในช่องความปลอดภัย (กดซ้ำ = เอาออก)
  el.querySelectorAll('[data-safe]').forEach((b) => {
    const ta = form.elements.safety;
    const line = `✓ ${b.dataset.safe}`;
    const on = () => ta.value.split('\n').includes(line);
    const paint = () => { b.classList.toggle('is-on', on()); b.setAttribute('aria-pressed', String(on())); };
    paint();
    b.addEventListener('click', () => {
      const lines = ta.value.split('\n').filter((x) => x.trim());
      ta.value = (on() ? lines.filter((x) => x !== line) : [...lines, line]).join('\n');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      paint();
    });
    ta.addEventListener('input', paint);
  });
  // 1.0.37 สภาพอากาศอัตโนมัติ (Open-Meteo) จากพิกัดหน้างาน
  el.querySelector('[data-act="wx-auto"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const W = await import('../weather.js');
    let geo = W.parseGeo(store.project(p.id)?.geo || '');
    if (!geo) geo = await askGeo(store.project(p.id) || p, W);
    if (!geo) return;
    setBusy(btn, true, 'กำลังดึงสภาพอากาศ…');
    try {
      const date = form.querySelector('[name="date"]').value;
      const w = await W.dayWeather(geo, date);
      for (const k of ['am', 'pm']) { const r = form.querySelector(`[name="${k}"][value="${w[k]}"]`); if (r) { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } }
      const pmR = form.querySelector(`[name="pm"][value="${w.pm}"]`); if (pmR) pmR.checked = true;
      if (form.elements.night) form.elements.night.value = w.night;
      if (form.elements.pm25 && w.pm25 !== '') form.elements.pm25.value = w.pm25;
      if (form.elements.rain) form.elements.rain.value = w.rainMm;
      const more = form.querySelector('#dy-more'); if (more) more.open = true;
      form.dispatchEvent(new Event('input', { bubbles: true }));
      toast(`ดึงสภาพอากาศวันที่ ${fmt.date(date)} แล้ว${w.rainMm ? ` · ฝนรวม ${w.rainMm} มม.` : ' · ไม่มีฝน'}${w.pm25 !== '' ? ` · PM2.5 ≈ ${w.pm25}` : ''} — ตรวจและแก้ได้`, 'ok', 6000);
    } catch (err) { toast(err.message || 'ดึงสภาพอากาศไม่สำเร็จ — ตรวจอินเทอร์เน็ต', 'bad', 6000); }
    setBusy(btn, false);
  });
  const box = (id) => el.querySelector(`#${id}`);
  const read = (id) => { if (box(id)) st[STATE[id]] = readRowsOf(box(id)); };
  const draw = (id) => {
    const b = box(id);
    if (!b) return;
    b.innerHTML = id === 'dy-work' ? st.work.map((r, i) => WR.html(r, i)).join('') : st[STATE[id]].map((r, i) => rowHTML(COLS[id], r, i)).join('');
    if (id === 'dy-work') drawPlan();
  };
  // 1.0.22 งานตามแผนช่วงนี้ (แผนงานรายรายการ BOQ) — แตะเพื่อเพิ่มแถว
  const planBox = box('dy-plan');
  const drawPlan = () => {
    const n = dayOf(p, curDate);
    const used = new Set([...box('dy-work').querySelectorAll('[data-k="boq"]')].map((x) => x.value).filter(Boolean));
    const list = n == null ? [] : boq.filter((b) => hasPlan(b) && n >= +b.ps && n <= Math.max(+b.pe, +b.ps) && !WR.finOf(b) && !used.has(b.id));
    planBox.hidden = !list.length;
    planBox.innerHTML = list.length ? `<span class="muted">งานตามแผนช่วงนี้ แตะเพื่อเพิ่ม:</span>${list.slice(0, 12).map((b) => `<button type="button" class="chip-btn dy-pchip" data-addboq="${esc(b.id)}" title="${esc(boqLabel(b))}">${icon('plus')}${esc(boqLabel(b))}</button>`).join('')}${list.length > 12 ? `<small class="muted">และอีก ${list.length - 12} รายการ (เลือกจากช่องรายการ BOQ)</small>` : ''}` : '';
  };
  planBox.addEventListener('click', (e) => {
    const b = e.target.closest('[data-addboq]');
    if (!b) return;
    const it = WR.itemOf(b.dataset.addboq);
    if (!it) return;
    read('dy-work');
    const lastRow = st.work[st.work.length - 1];
    const row = { boq: it.id, w: '', q: '', u: it.unit || '' };
    let i = st.work.length;
    if (lastRow && !lastRow.boq && !String(lastRow.w || '').trim() && !String(lastRow.q || '').trim()) { i = st.work.length - 1; st.work[i] = row; } else st.work.push(row);
    draw('dy-work'); summary();
    guard.dirty = true;
    box('dy-work').querySelector(`.dy-row[data-row="${i}"] [data-k="q"]`)?.focus();
  });
  drawPlan();
  // 1.0.46 งานตามแผนของวันถัดไป (Daily Request) — แตะเพื่อเพิ่มเป็นงานที่ขอทำ
  const rplan = box('dy-rplan');
  const drawReqPlan = () => {
    if (!rplan) return;
    const n = dayOf(p, curDate);
    const used = new Set([...box('dy-req').querySelectorAll('[data-k="w"]')].map((x) => x.value.trim()).filter(Boolean));
    const list = n == null ? [] : boq.filter((b) => hasPlan(b) && n + 1 >= +b.ps && n + 1 <= Math.max(+b.pe, +b.ps) && !WR.finOf(b) && !used.has(String(b.desc || '').trim()));
    rplan.hidden = !list.length;
    rplan.innerHTML = list.length ? `<span class="muted">งานตามแผนวันถัดไป แตะเพื่อเพิ่ม:</span>${list.slice(0, 10).map((b) => `<button type="button" class="chip-btn dy-pchip" data-addreq="${esc(b.id)}" title="${esc(`${b.group || ''} · ${b.desc || ''}`)}">${icon('plus')}<span>${esc(b.desc || '')}</span></button>`).join('')}` : '';
  };
  rplan?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-addreq]');
    if (!b) return;
    const it = WR.itemOf(b.dataset.addreq);
    if (!it) return;
    read('dy-req');
    const row = { w: String(it.desc || '').slice(0, 300), q: '', u: it.unit || '', m: '' };
    const lastRow = st.req[st.req.length - 1];
    let i = st.req.length;
    if (lastRow && !String(lastRow.w || '').trim() && !String(lastRow.q || '').trim()) { i = st.req.length - 1; st.req[i] = row; } else st.req.push(row);
    draw('dy-req'); drawReqPlan();
    guard.dirty = true;
    box('dy-req').querySelector(`.dy-row[data-row="${i}"] [data-k="q"]`)?.focus();
  });
  box('dy-req')?.addEventListener('input', () => { clearTimeout(rplan?._t); if (rplan) rplan._t = setTimeout(drawReqPlan, 400); });
  drawReqPlan();
  el.querySelector('[data-act="from-req"]')?.addEventListener('click', (e) => {
    const st0 = R.dailyReqState(last);
    const list = last.request.filter((r, i) => st0 === 'wait' || (last.reqAck && last.reqAck.rows[i]));
    read('dy-work');
    const has = new Set(st.work.map((r) => String(r.w || '').trim()).filter(Boolean));
    st.work = st.work.filter((r) => r.boq || String(r.w || '').trim() || String(r.q || '').trim());
    for (const r of list) if (!has.has(String(r.work).trim())) st.work.push({ boq: '', w: r.work, q: r.qty || '', u: r.unit || '' });
    if (!st.work.length) st.work.push({});
    draw('dy-work'); summary();
    guard.dirty = true;
    e.currentTarget.closest('.dy-fromreq').remove();
    toast(`เพิ่มงาน ${list.length} รายการจากคำขอเมื่อ ${fmt.date(last.date)} — ใส่ปริมาณที่ทำได้จริง`, 'info', 4000);
  });
  // สรุปท้ายฟอร์ม: งาน · คน · รูป (เห็นก่อนกดบันทึก)
  const summary = () => {
    const works = [...box('dy-work').querySelectorAll('.dy-row')].filter((r) => r.querySelector('[data-k="boq"]')?.value || r.querySelector('[data-k="w"]').value.trim()).length;
    const men = [...box('dy-mp').querySelectorAll('[data-k="count"]')].reduce((a, x) => a + Math.max(0, Math.round(+x.value || 0)), 0);
    const ph = ed.items?.length || 0;
    el.querySelector('#dy-sum').textContent = [`งาน ${works} รายการ`, `คนงาน ${men} คน`, `รูป ${ph} รูป`].join(' · ');
    el.querySelector('#dy-phn').textContent = ph ? `${ph} รูป` : '';
  };
  const total = () => {
    read('dy-mp');
    const n = st.manpower.reduce((a, r) => a + Math.max(0, Math.round(+r.count || 0)), 0);
    el.querySelector('#dy-men').textContent = n ? `รวม ${n} คน` : '';
    summary();
  };
  total();
  el.querySelector('#dy-mp').addEventListener('input', total);
  // หมวด/รายการ BOQ: เลือกหมวด = กรองรายการ · เลือกรายการ = ตั้งหมวดและหน่วยตาม BOQ
  box('dy-work').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-k]');
    if (!sel) return;
    read('dy-work');
    const i = +sel.closest('.dy-row').dataset.row;
    const r = st.work[i];
    const it = WR.itemOf(r.boq);
    if (it) r.u = it.unit || '';
    const rowEl = sel.closest('.dy-row');
    const tmp = document.createElement('div');
    tmp.innerHTML = WR.html(r, i);
    rowEl.replaceWith(tmp.firstElementChild);
    // เลือกรายการแล้ว ไปที่ช่องปริมาณ (รายละเอียดเว้นว่างได้)
    box('dy-work').querySelector(`.dy-row[data-row="${i}"] [data-k="${it ? 'q' : 'w'}"]`)?.focus();
    drawPlan(); drawReqPlan(); summary();
    guard.dirty = true;
  });
  // 1.0.16 % สะสม ⇄ ปริมาณของวันนี้
  box('dy-work').addEventListener('input', (e) => {
    const t = e.target;
    const row = t.closest('.dy-row');
    const pctEl = row?.querySelector('[data-k="pct"]');
    if (!pctEl || pctEl.disabled) return;
    const it = WR.itemOf(row.querySelector('[data-k="boq"]')?.value);
    if (!it) return;
    const prior = WR.before(it);
    if (t.dataset.k === 'pct') {
      // เกิน 100% ได้เฉพาะโครงการที่ยอมให้ปริมาณเกิน BOQ
      const over = !p.allowOver && numOf(t.value) > 100;
      const { q, low } = qtyFromPct(it, prior, over ? '100' : t.value);
      row.querySelector('[data-k="q"]').value = t.value.trim() === '' ? '' : q;
      t.classList.toggle('is-bad', low || over);
      t.closest('.dy-pct').title = low ? `ต่ำกว่าผลงานสะสมก่อนหน้า (${fmt.num((prior / +it.qty) * 100)}%) — ปริมาณของวันนี้เป็น 0`
        : over ? 'เกิน 100% — ใช้ปริมาณที่เหลือทั้งหมดของรายการ (ตั้ง "ยอมให้ปริมาณเกิน BOQ" ได้ที่ตั้งค่าโครงการ)' : `ก่อนรายงานนี้ทำได้แล้ว ${fmt.num(prior)} ${it.unit || ''} (${fmt.num((prior / +it.qty) * 100)}%)`;
    } else if (t.dataset.k === 'q') {
      pctEl.value = pctFromQty(it, prior, t.value);
      pctEl.classList.remove('is-bad');
    }
  });
  // เปลี่ยนวันที่ของรายงาน → ผลงานสะสมก่อนหน้าเปลี่ยน คำนวณ % ใหม่
  form.elements.date.addEventListener('change', () => { curDate = form.elements.date.value || date; read('dy-work'); draw('dy-work'); drawReqPlan(); });
  // 1.0.22 อากาศบ่าย = เช้า โดยอัตโนมัติ (จนกว่าจะเลือกช่วงบ่ายเอง)
  let pmAuto = !form.querySelector('[name="pm"]:checked');
  form.querySelectorAll('[name="am"]').forEach((r) => r.addEventListener('change', () => {
    if (!pmAuto) return;
    const t = form.querySelector(`[name="pm"][value="${r.value}"]`);
    if (t) t.checked = true;
  }));
  form.querySelectorAll('[name="pm"]').forEach((r) => r.addEventListener('change', () => { pmAuto = false; }));
  form.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rmrow]');
    if (rm) {
      const b = rm.closest('.dy-rows');
      read(b.id);
      st[STATE[b.id]].splice(+rm.closest('.dy-row').dataset.row, 1);
      if (!st[STATE[b.id]].length) st[STATE[b.id]].push({});
      draw(b.id);
      if (b.id === 'dy-mp') total(); else summary();
      if (b.id === 'dy-req') drawReqPlan();
      guard.dirty = true;
      return;
    }
    const add = e.target.closest('[data-addrow]');
    if (add) {
      const id = add.dataset.addrow;
      read(id);
      // แถวงานใหม่ใช้หมวด BOQ เดียวกับแถวก่อนหน้า (กรอกงานในหมวดเดียวกันต่อได้เร็ว)
      st[STATE[id]].push({});
      draw(id);
      box(id).querySelector('.dy-row:last-of-type [data-k]')?.focus();
    }
  });
  // Enter ในแถวสุดท้าย = เพิ่มแถวใหม่ (กรอกต่อเนื่องได้เร็ว)
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const inp = e.target.closest('.dy-row input');
    if (!inp) return;
    e.preventDefault();
    const rowEl = inp.closest('.dy-row');
    const nextIn = [...rowEl.querySelectorAll('input[data-k]:not([readonly]):not([data-k="pct"])')].find((x) => inp.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (nextIn) { nextIn.focus(); return; }
    const b = rowEl.closest('.dy-rows');
    if (rowEl.nextElementSibling) { rowEl.nextElementSibling.querySelector('input[data-k]')?.focus(); return; }
    read(b.id);
    st[STATE[b.id]].push({});
    draw(b.id);
    b.querySelector('.dy-row:last-of-type input[data-k]')?.focus();
  });
  el.querySelector('[data-act="copy"]')?.addEventListener('click', () => {
    st.manpower = last.manpower.length ? last.manpower.map((r) => ({ trade: tradeLabel(r.trade), count: r.count })) : [{}];
    st.equipment = last.equipment.length ? last.equipment.map((r) => ({ ...r })) : [{}];
    draw('dy-mp'); draw('dy-eq'); total();
    if (!form.elements.workHours.value) form.elements.workHours.value = last.workHours || '';
    guard.dirty = true;
  });
  // ดึงข้อมูลจาก Daily Report ของผู้รับจ้างวันเดียวกัน (อากาศ เวลา คนงาน เครื่องจักร งานที่ทำ วัสดุ)
  const fromC = () => {
    const c = contractorRec;
    if (!c) return;
    readCaps();
    renderEditor(el, ctx, date, existing, kind, {
      weather: { ...(c.weather || {}) }, workHours: c.workHours || '', manpower: (c.manpower || []).map((r) => ({ ...r })), equipment: (c.equipment || []).map((r) => ({ ...r })),
      rows: Array.isArray(c.rows) && c.rows.length ? c.rows.map((r) => ({ ...r })) : linesOf(c.work).map(splitLine).map(([w, q, u]) => ({ w, q, u, boq: '' })),
      materials: c.materials || '', work: c.work || '',
      // 1.0.31 สถานที่ ผู้แทน ปัญหา/การแก้ไข ที่ผู้รับจ้างกรอก
      ...(c.location ? { location: c.location } : {}), ...(c.rep ? { rep: c.rep } : {}), problems: c.problems || '', solutions: c.solutions || '',
    });
    guard.dirty = true;
    toast('ดึงข้อมูลจากรายงานผู้รับจ้างแล้ว — ตรวจทานปริมาณงานก่อนบันทึก', 'info', 5000);
  };
  el.querySelector('[data-act="from-c"]')?.addEventListener('click', fromC);
  form.addEventListener('input', (e) => { guard.dirty = true; if (e.target.closest('#dy-work')) summary(); saveDraftSoon(); });
  form.addEventListener('change', () => saveDraftSoon());
  // ---------- 1.0.22 ร่างอัตโนมัติ ----------
  const snapshot = () => {
    Object.keys(STATE).forEach(read);
    const f = form.elements;
    return {
      date: f.date.value, workHours: f.workHours.value,
      weather: { am: form.querySelector('[name="am"]:checked')?.value || '', pm: form.querySelector('[name="pm"]:checked')?.value || '', night: f.night.value, pm25: f.pm25.value, rain: f.rain?.value ?? '' },
      manpower: st.manpower, equipment: st.equipment,
      rows: st.work.map((r) => ({ boq: r.boq || '', w: r.w || '', q: r.q ?? '', u: r.u || '' })),
      materials: st.mats.map((r) => joinLine(r.w, r.q, r.u)).filter(Boolean).join('\n'),
      request: st.req.filter((r) => String(r.w || '').trim()).map((r) => ({ work: r.w, qty: r.q, unit: r.u, men: r.m })),
      stoppage: { stopped: f.stopped.checked, hours: f.hours.value, reason: f.reason.value },
      safety: f.safety.value, instructions: f.instructions?.value || '', incident: f.incident?.value || '',
      location: f.location.value, rep: f.rep.value, problems: f.problems.value, solutions: f.solutions.value,
      ...(f.manualPct ? { manualPct: f.manualPct.value } : {}),
    };
  };
  let draftT = 0;
  const saveDraftSoon = () => {
    clearTimeout(draftT);
    draftT = setTimeout(() => { if (guard.dirty && el.isConnected && form.isConnected) writeDraft(dKey, snapshot()); }, 700);
  };
  el.querySelector('[data-act="draft-use"]')?.addEventListener('click', () => {
    const x = draft.data;
    readCaps();
    renderEditor(el, ctx, x.date || date, existing, kind, x);
    guard.dirty = true;
    toast('กรอกต่อจากที่ค้างไว้แล้ว — ตรวจทานแล้วกดบันทึก', 'info', 4000);
  });
  el.querySelector('[data-act="draft-drop"]')?.addEventListener('click', () => { dropDraft(dKey); el.querySelector('#dy-draft')?.remove(); });
  form.elements.stopped.addEventListener('change', (e) => { el.querySelector('.dy-stop').hidden = !e.target.checked; });
  form.elements.date.addEventListener('change', () => {
    const v = form.elements.date.value;
    const other = v && store.dailyAt(p.id, v, kind);
    if (other && other.id !== existing?.id) toast(`มีรายงานของวันที่ ${fmt.dateLong(v)} แล้ว — เปิดรายงานเดิมเพื่อแก้ไข`, 'bad', 5000);
  });
  // ลายมือชื่อในไฟล์ PDF: วาด หรือเลือกรูป แล้วจำไว้ในเครื่องนี้ได้
  el.querySelector('#dy-pdf').addEventListener('change', (e) => setPdfPref(e.target.checked));
  const useSig = (url) => {
    if (!url) return;
    sig = url;
    const kept = rememberSignature(url);
    el.querySelector('#dy-sig').innerHTML = sigHTML();
    toast(kept ? 'จำลายมือชื่อไว้ในเครื่องนี้แล้ว (ลบได้ในหน้าต่างแบบฟอร์ม › ลืมลายเซ็น)' : 'ใช้ลายมือชื่อนี้กับไฟล์ครั้งนี้', 'ok');
  };
  el.querySelector('#dy-sig').addEventListener('click', async (e) => {
    if (e.target.closest('[data-act="sig-file"]')) { el.querySelector('#dy-sigfile').click(); return; }
    if (!e.target.closest('[data-act="sig-new"]') || !window.PTAnnotate) return;
    useSig(await window.PTAnnotate.signature());
  });
  el.querySelector('#dy-sigfile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { useSig(await signatureFromFile(f)); } catch (ex) { toast(ex.message || 'เปิดไฟล์ลายเซ็นไม่ได้', 'bad', 6000); }
  });

  // ---------- ภาพประกอบ: ลำดับ คำบรรยาย มาร์ค ----------
  const list = el.querySelector('#dy-list');
  function readCaps() { list.querySelectorAll('[data-cap]').forEach((x) => { if (ed.items[+x.dataset.cap]) ed.items[+x.dataset.cap].caption = x.value; }); }
  const urls = new Map();
  const srcOf = (it) => {
    if (!it.file) return '';
    if (!urls.has(it.file)) urls.set(it.file, URL.createObjectURL(it.file));
    return urls.get(it.file);
  };
  const drawPhotos = () => {
    list.innerHTML = ed.items.map((it, i) => `<li class="dy-ph">
      <div class="dy-ph-img">${it.file ? `<img src="${srcOf(it)}" alt="">` : `<img alt="" data-thumb="${esc(it.id)}">`}</div>
      <div class="dy-ph-body"><b>รูปที่ ${i + 1}</b>${it.file ? ' <small class="muted">ใหม่</small>' : ''}
        <input data-cap="${i}" value="${esc(it.caption || '')}" list="dl-cap" maxlength="300" placeholder="คำบรรยายใต้ภาพ เช่น ดำเนินการผูกเหล็ก" aria-label="คำบรรยายรูปที่ ${i + 1}">
        <div class="dy-ph-tools">
          <button type="button" class="btn btn-sm btn-ghost" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="เลื่อนรูปที่ ${i + 1} ขึ้น">${icon('chevL')}ก่อน</button>
          <button type="button" class="btn btn-sm btn-ghost" data-mv="${i}" data-d="1" ${i < ed.items.length - 1 ? '' : 'disabled'} aria-label="เลื่อนรูปที่ ${i + 1} ลง">หลัง${icon('chevR')}</button>
          ${it.file ? `<button type="button" class="btn btn-sm" data-mark="${i}">${icon('edit')}มาร์ค</button>` : ''}
          <button type="button" class="btn btn-sm btn-ghost" data-rmp="${i}" aria-label="เอารูปที่ ${i + 1} ออก">${icon('x')}เอาออก</button>
        </div></div></li>`).join('');
    loadThumbs(list, ed.items.filter((x) => !x.file).map((x) => filesById(x.id)).filter(Boolean));
    summary();
  };
  list.addEventListener('input', () => { readCaps(); guard.dirty = true; });
  list.addEventListener('click', async (e) => {
    const mv = e.target.closest('[data-mv]');
    const rmp = e.target.closest('[data-rmp]');
    const mk = e.target.closest('[data-mark]');
    readCaps();
    if (mv) {
      const i = +mv.dataset.mv, j = i + +mv.dataset.d;
      if (j < 0 || j >= ed.items.length) return;
      [ed.items[i], ed.items[j]] = [ed.items[j], ed.items[i]];
      guard.dirty = true; drawPhotos();
      list.querySelector(`[data-mv="${j}"][data-d="${mv.dataset.d}"]`)?.focus();
    } else if (rmp) {
      ed.items.splice(+rmp.dataset.rmp, 1); guard.dirty = true; drawPhotos();
    } else if (mk) {
      const it = ed.items[+mk.dataset.mark];
      if (!it?.file || !window.PTAnnotate) return;
      try {
        const f2 = await window.PTAnnotate.annotateFile(it.file, { title: `มาร์ค/โน้ต รูปที่ ${+mk.dataset.mark + 1}` });
        if (f2 !== it.file) { it.file = f2; guard.dirty = true; drawPhotos(); }
      } catch (ex) { toast(ex.message || 'เปิดรูปนี้ไม่ได้', 'bad'); }
    }
  });
  const addPhotos = (fl) => {
    readCaps();
    const imgs = [...fl].filter((f) => f.type.startsWith('image/'));
    if (ed.items.length + imgs.length > 30) toast('แนบรูปได้ไม่เกิน 30 รูปต่อรายงาน', 'bad');
    imgs.slice(0, Math.max(0, 30 - ed.items.length)).forEach((f) => ed.items.push({ file: f, caption: '' }));
    guard.dirty = true; drawPhotos();
  };
  const drop = el.querySelector('#dy-drop');
  el.querySelector('#dy-photos').addEventListener('change', (e) => { addPhotos(e.target.files); e.target.value = ''; });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); addPhotos(e.dataTransfer.files); });
  drawPhotos();
  el.querySelector('[data-act="cancel"]').addEventListener('click', () => { clearTimeout(draftT); dropDraft(dKey); guard.dirty = false; ed.key = ''; ed.items = null; });
  // เปิดจาก "บันทึกโดยดึงข้อมูลจากรายงานนี้" ในรายงานผู้รับจ้าง
  if (!existing && !prefill && contractorRec && /[?&]from=c\b/.test(location.hash)) { fromC(); return; }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    Object.keys(STATE).forEach(read);
    readCaps();
    const f = form.elements;
    const newFiles = [];
    const tokens = ed.items.map((it) => { if (it.file) { newFiles.push(it.file); return `new:${newFiles.length - 1}`; } return it.id; });
    const captions = {};
    ed.items.forEach((it, i) => { if (String(it.caption || '').trim()) captions[tokens[i]] = it.caption.trim(); });
    const rows = st.work.map((r) => ({ w: String(r.w || '').trim(), q: String(r.q ?? '').trim(), u: String(r.u || '').trim(), boq: r.boq || '' })).filter((r) => r.w || r.boq);
    const badQ = rows.find((r) => r.boq && r.q && !Number.isFinite(parseFloat(r.q.replace(/,/g, ''))));
    if (badQ) { toast(`ปริมาณของรายการ "${boqLabel(WR.itemOf(badQ.boq))}" ต้องเป็นตัวเลข`, 'bad'); return; }
    const input = {
      ...(existing || {}), projectId: p.id, date: f.date.value, kind,
      weather: { am: form.querySelector('[name="am"]:checked')?.value || '', pm: form.querySelector('[name="pm"]:checked')?.value || '', night: f.night.value, pm25: f.pm25.value.trim(), rain: (f.rain?.value ?? '').trim() },
      workHours: f.workHours.value.trim(),
      manpower: st.manpower.filter((r) => String(r.trade || '').trim()).map((r) => ({ trade: tradeLabel(r.trade), count: r.count })),
      equipment: st.equipment.filter((r) => String(r.name || '').trim()).map((r) => ({ name: r.name.trim(), count: r.count })),
      rows,
      work: rows.map((r) => joinLine(r.w || boqLabel(WR.itemOf(r.boq)), r.q, r.u)).filter(Boolean).join('\n'),
      materials: st.mats.map((r) => joinLine(r.w, r.q, r.u)).filter(Boolean).join('\n'),
      request: showReq ? st.req.filter((r) => String(r.w || '').trim()).map((r) => ({ work: r.w.trim(), qty: String(r.q || '').trim(), unit: String(r.u || '').trim(), men: r.m })) : (existing?.request || []),
      stoppage: { stopped: f.stopped.checked, hours: f.hours.value, reason: f.reason.value.trim() },
      safety: f.safety.value.trim(), instructions: kind === '' ? (f.instructions?.value || '').trim() : '', incident: f.incident?.value || '',
      location: f.location.value.trim(), rep: f.rep.value.trim(), problems: f.problems.value.trim(), solutions: f.solutions.value.trim(),
      files: tokens, captions,
    };
    delete input.boq;
    if (!input.date) { toast('กรุณาระบุวันที่', 'bad'); return; }
    if (f.manualPct) {
      const mp = f.manualPct.value.trim();
      if (mp !== '' && !(Number.isFinite(+mp) && +mp >= 0 && +mp <= 100)) { toast('ความคืบหน้ารวมต้องเป็นตัวเลข 0–100', 'bad'); f.manualPct.focus(); return; }
      input.manualPct = mp === '' ? '' : +mp;
    }
    const wantPdf = !!el.querySelector('#dy-pdf')?.checked;
    const signIt = wantPdf && !!el.querySelector('#dy-sign')?.checked ? sig : '';
    const btn = el.querySelector('[data-act="save"]');
    const notifyIt = !!el.querySelector('#dy-notify')?.checked;
    // 1.0.23 ไม่มีสัญญาณ: ตรวจข้อมูลแล้วเก็บไว้ในเครื่อง ส่งให้เองเมื่อกลับมาออนไลน์
    const keepOffline = async () => {
      await store.saveDaily({ ...input }, newFiles, { dryRun: true });
      if (outboxPending({ projectId: p.id, kind }).some((r) => r.input.date === input.date && (r.input.id || '') === (input.id || ''))) {
        throw new Error('มีรายงานของวันนี้รอส่งอยู่แล้วในเครื่องนี้ — ส่งหรือทิ้งรายงานเดิมที่หน้ารายการก่อน');
      }
      await queueDaily(input, newFiles, { notify: notifyIt, pdf: wantPdf, sign: signIt });
      guard.dirty = false;
      clearTimeout(draftT); dropDraft(dKey);
      ed.key = ''; ed.items = null;
      urls.forEach((u) => URL.revokeObjectURL(u));
      toast('ยังไม่มีสัญญาณ — เก็บรายงานไว้ในเครื่องนี้แล้ว ระบบจะส่งให้เองเมื่อกลับมาออนไลน์', 'info', 7000);
      location.hash = base;
      setTimeout(() => window.scrollTo({ top: 0 }), 0); // ให้เห็นกล่อง "รอส่ง" ด้านบน
    };
    if (store.cloud && isDeviceOffline()) {
      try { await keepOffline(); } catch (ex) { toast(ex.message, 'bad', 7000); }
      return;
    }
    setBusy(btn, true, 'กำลังบันทึก…');
    try {
      const saved = await store.saveDaily(input, newFiles, {
        notify: notifyIt,
        onProgress: (label) => { btn.innerHTML = `<span class="spin"></span>${esc(label)}…`; },
      });
      guard.dirty = false;
      clearTimeout(draftT); dropDraft(dKey);
      ed.key = ''; ed.items = null;
      urls.forEach((u) => URL.revokeObjectURL(u));
      if (saved._boqError) toast(`บันทึกรายงานแล้ว แต่บันทึกปริมาณงาน BOQ ไม่สำเร็จ: ${saved._boqError}`, 'bad', 8000);
      else toast(`บันทึก${K.short}แล้ว${mailNote(saved._mail, store.mode)}`, saved._mail?.error ? 'bad' : 'ok', 5000);
      location.hash = `${base}/${saved.date}`;
      // ไฟล์ PDF สร้างต่อเบื้องหลัง (หน้าจอไปที่รายงานแล้ว)
      if (wantPdf) {
        const rec = store.data.daily.find((x) => x.id === saved.id) || saved;
        makePdf(p, rec, { sign: signIt });
      }
    } catch (ex) {
      setBusy(btn, false);
      if (store.cloud && isOfflineError(ex)) {
        try { await keepOffline(); return; } catch (ex2) { toast(ex2.message, 'bad', 7000); return; }
      }
      toast(ex.message, 'bad', 6000);
    }
  });
}
