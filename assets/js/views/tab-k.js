// 1.0.18 แท็บค่า K — เงินชดเชยค่างานก่อสร้างตามสัญญาแบบปรับราคาได้
// เฉพาะเจ้าของโครงการ ผู้ควบคุมงาน และคณะกรรมการตรวจรับ (Google: เซิร์ฟเวอร์ตรวจสิทธิ์ทุกครั้ง ข้อมูลไม่อยู่ใน getAll)
// ขั้นตอน: 1 ข้อมูลสัญญา → 2 สูตรตามหมวด BOQ (ระบบแนะนำให้) → 3 ดัชนีราคา (ใช้ร่วมทุกโครงการ) → 4 งวดงาน → พิมพ์รายงาน
import { store } from '../store.js';
import { esc, icon, fmt, toast, confirmBox, setBusy, guard, emptyState, openModal } from '../ui.js';
import { kModel, kDefaults, kInstallments, vatSplit } from '../kcalc.js';
import { openForm } from '../forms.js';

const R = globalThis.PTRules;
const TPSO_URL = 'https://www.tpso.go.th/';
const K_SHORT = { I: 'ผู้บริโภค', C: 'ซีเมนต์', M: 'วัสดุก่อสร้าง', S: 'เหล็ก', G: 'เหล็กแผ่น', A: 'แอสฟัลท์', E: 'เครื่องจักร', F: 'ดีเซล', AC: 'ท่อใยหิน', PVC: 'ท่อ PVC', GIP: 'ท่อ GI', PE: 'ท่อ HDPE', W: 'สายไฟฟ้า' };

/** สถานะที่กำลังแก้ (แยกตามโครงการ) — ไม่เก็บลงเครื่อง */
let st = null;

const money = (v) => fmt.money(v);
const signed = (v) => (v > 0 ? `+${money(v)}` : v < 0 ? `(${money(-v)})` : '0.00');
const monthTh = (m) => R.kMonthTh(m) || m || '–';
const dateTh = (iso) => (iso ? fmt.date(iso) : '–');
const clone = (o) => JSON.parse(JSON.stringify(o));
const fLabel = (id) => (id === R.K_NONE ? 'ไม่คิดค่า K' : R.K_BY_ID[id] ? `${id} ${R.K_BY_ID[id].name}` : id);

function formulaOptions(sel, { auto = '', inherit = '' } = {}) {
  const groups = Object.entries(R.K_CATS).map(([c, label]) => `<optgroup label="${esc(label)}">${R.K_FORMULAS.filter((f) => String(f.cat) === c)
    .map((f) => `<option value="${f.id}"${sel === f.id ? ' selected' : ''}>${esc(`${f.id} ${f.name}`)}${f.org ? ` (${esc(R.K_ORG[f.org])})` : ''}</option>`).join('')}</optgroup>`).join('');
  const first = inherit ? `<option value=""${!sel ? ' selected' : ''}>${esc(inherit)}</option>` : auto ? `<option value=""${!sel ? ' selected' : ''}>แนะนำ: ${esc(fLabel(auto))}</option>` : '';
  return `${first}${groups}<option value="${R.K_NONE}"${sel === R.K_NONE ? ' selected' : ''}>ไม่คิดค่า K (ครุภัณฑ์/งานที่ไม่เข้าเงื่อนไข)</option>`;
}

/** แถบตำแหน่งค่า K เทียบช่วงที่ไม่ปรับราคา (±เกณฑ์) */
function band(k, pct) {
  if (k == null) return '';
  const lo = 900, hi = 1100;
  const x = Math.max(0, Math.min(100, ((k - lo) / (hi - lo)) * 100));
  const a = ((1000 - pct * 10 - lo) / (hi - lo)) * 100, b = ((1000 + pct * 10 - lo) / (hi - lo)) * 100;
  const tone = k > 1000 + pct * 10 ? 'up' : k < 1000 - pct * 10 ? 'down' : 'in';
  return `<span class="kband kb-${tone}" aria-hidden="true"><span class="kb-zone" style="left:${a}%;width:${b - a}%"></span><span class="kb-one"></span><span class="kb-tick" style="left:${x}%"></span></span>`;
}

function indexMap() {
  const out = {};
  Object.entries(st.index || {}).forEach(([m, r]) => { out[m] = { ...(r?.values || {}) }; });
  Object.entries(st.idxEdits).forEach(([m, row]) => {
    out[m] = { ...(out[m] || {}) };
    Object.entries(row).forEach(([k, v]) => {
      const n = Number(String(v).replace(/[,\s]/g, ''));
      if (v === '' || !Number.isFinite(n) || n <= 0) delete out[m][k]; else out[m][k] = n;
    });
  });
  return out;
}

function model(ctx) {
  const { p } = ctx;
  return kModel({
    p, items: store.boqOf(p.id), updates: store.updatesOf(p.id), att: store.attendanceOf(p.id),
    d: st.d, index: indexMap(), today: store.thaiNow().date,
  });
}

export async function renderK(el, ctx) {
  const { p } = ctx;
  if (!store.canK(p)) {
    el.innerHTML = `<section class="panel">${emptyState({ ic: 'lock', title: 'ค่า K เป็นข้อมูลภายใน', text: 'ใช้ได้เฉพาะเจ้าของโครงการ ผู้ควบคุมงาน และคณะกรรมการตรวจรับของโครงการนี้' })}</section>`;
    return;
  }
  if (store.mode === 'gas' && store.serverOutdated('1.0.18')) {
    el.innerHTML = `<section class="panel"><p class="notice notice-warn">${icon('alert')}<span>ระบบหลังบ้าน (Code.gs) ยังเป็นเวอร์ชัน ${esc(store.meta.version || 'เก่า')} — ให้ผู้ดูแลวาง Code.gs 1.0.18 รัน setup แล้ว Deploy เวอร์ชันใหม่ ก่อนใช้ระบบค่า K</span></p></section>`;
    return;
  }
  const who = store.me.email || '';
  const keep = st && st.pid === p.id && st.who === who && (st.dirty || Object.keys(st.idxEdits).length);
  if (!keep) {
    if (!store.kCache.has(p.id)) el.innerHTML = '<section class="panel k-loading"><span class="spin"></span> กำลังโหลดข้อมูลค่า K…</section>';
    try {
      const r = await store.kLoad(p.id);
      const ui = st && st.pid === p.id && st.who === who ? { open: st.open, items: st.items, extraMonths: st.extraMonths, autoFetched: st.autoFetched, fetch: st.fetch?.busy ? null : st.fetch } : null;
      st = fresh(p, r);
      if (ui) Object.assign(st, ui);
    } catch (e) {
      el.innerHTML = `<section class="panel">${emptyState({ ic: 'alert', title: 'โหลดข้อมูลค่า K ไม่สำเร็จ', text: esc(e.message || String(e)), actions: '<button class="btn" data-act="retry">ลองอีกครั้ง</button>' })}</section>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', () => { st = null; renderK(el, ctx); });
      return;
    }
  }
  if (!el.isConnected) return;
  draw(el, ctx);
  // 1.0.19 ระบบหลังบ้าน Google: ขาดดัชนีเดือนใด ดึงจาก สนค. ให้เองหนึ่งครั้งต่อการเปิดแท็บ
  if (store.mode === 'gas' && !store.serverOutdated('1.0.19') && !st.autoFetched && fetchMonths(model(ctx)).length) {
    st.autoFetched = true;
    fetchIdx(el, ctx, { auto: true });
  }
}

/** เดือนที่ควรดึงดัชนี: เดือนที่ต้องใช้แต่ยังขาด + 2 เดือนล่าสุด (ใช้ประมาณการงวดที่ยังไม่ส่ง) */
function fetchMonths(m) {
  const idx = indexMap();
  const keys = m.keys;
  const need = m.months.filter((x) => x.missing.length).map((x) => x.m);
  st.extraMonths.forEach((x) => { if (keys.some((k) => !(idx[x] && idx[x][k]))) need.push(x); });
  if (keys.length && m.inst.some((x) => !x.date)) {
    const now = store.thaiNow().date.slice(0, 7);
    const p1 = R.prevMonth(now), p2 = R.prevMonth(p1);
    if (!Object.keys(idx).some((mo) => mo >= p2 && keys.every((k) => idx[mo][k]))) need.push(p1, p2);
  }
  return [...new Set(need)].sort();
}

async function fetchIdx(el, ctx, { auto = false, months = null } = {}) {
  const m = model(ctx);
  const list = months || fetchMonths(m);
  if (!list.length) { st.fetch = { tone: 'ok', msg: 'ดัชนีของเดือนที่ต้องใช้ครบแล้ว' }; if (el.isConnected) redraw(el, ctx); return; }
  st.fetch = { busy: true, msg: `กำลังดึงดัชนี ${list.length} เดือนจาก สนค. กระทรวงพาณิชย์…` };
  if (el.isConnected) redraw(el, ctx);
  try {
    const r = await store.kIndexFetch(list);
    if (r.index) st.index = r.index;
    const got = Object.keys(r.filled || {});
    const wait = (r.missing || []).filter((x) => !(st.index[x]?.values && Object.keys(st.index[x].values).length));
    st.fetch = {
      tone: got.length ? 'ok' : wait.length ? 'warn' : 'ok',
      msg: `${got.length ? `ดึงดัชนีจาก สนค. แล้ว ${got.length} เดือน (${got.map(monthTh).join(', ')})` : 'ไม่มีค่าใหม่ให้เติม'}${wait.length ? ` · สนค. ยังไม่มีข้อมูล ${wait.map(monthTh).join(', ')} (ประกาศหลังสิ้นเดือน)` : ''}`,
    };
  } catch (e) {
    st.fetch = { tone: 'bad', msg: e.message || String(e), auth: e.code === 'auth' };
    if (!auto) toast(`ดึงดัชนีไม่สำเร็จ: ${e.message}`, 'bad', 7000);
  }
  if (el.isConnected && st) redraw(el, ctx);
}

/** สิ่งที่ยังขาด ทำให้คำนวณไม่ได้/ไม่ครบ */
function blockers(m, d) {
  const out = [];
  if (!m.base.month) out.push({ jump: 'k-s1', text: 'ใส่วันเปิดซองประกวดราคา (ขั้นที่ 1)' });
  if (!m.inst.length) out.push({ jump: 'k-s4', text: 'ยังไม่มีงวดงาน — กำหนดที่ตั้งค่าโครงการ หรือกด "เพิ่มงวด" (ขั้นที่ 4)' });
  const noAmt = m.inst.filter((x) => x.status === 'noamount');
  if (noAmt.length) out.push({ jump: 'k-s4', text: `ใส่ค่างานของงวดที่ ${noAmt.map((x) => x.no).join(', ')}` });
  if (m.inst.length && !m.inst.some((x) => x.date)) out.push({ jump: 'k-s4', text: 'ใส่วันที่ส่งมอบจริงของงวดที่ส่งแล้ว — งวดที่ยังไม่ส่งจะเป็นประมาณการ' });
  const miss = m.months.filter((x) => x.missing.length);
  if (miss.length) out.push({ jump: 'k-s3', fetch: true, text: `ขาดดัชนี ${miss.length} เดือน: ${miss.map((x) => monthTh(x.m)).join(', ')}` });
  if (m.base.warn && m.base.month) out.push({ jump: 'k-s1', text: m.base.warn });
  return out;
}

function fresh(p, r) {
  const d = r.rec ? clone(r.rec.data) : kDefaults(p);
  return { pid: p.id, who: store.me.email || '', rec: r.rec, index: r.index || {}, d, rev: r.rec ? r.rec.rev : 0, dirty: false, idxEdits: {}, open: new Set(), items: new Set(), extraMonths: [] };
}

function dirty(on = true) {
  st.dirty = on;
  guard.dirty = on || Object.keys(st.idxEdits).length > 0;
}

/** วาดใหม่ทั้งแท็บ แล้วคืนโฟกัสให้ช่องเดิม */
function redraw(el, ctx) {
  const a = document.activeElement;
  const kf = a && el.contains(a) ? a.getAttribute('data-kf') : null;
  draw(el, ctx);
  if (kf) {
    const n = el.querySelector(`[data-kf="${CSS.escape(kf)}"]`);
    if (n) { n.focus({ preventScroll: true }); }
  }
}

function draw(el, ctx) {
  const { p } = ctx;
  const d = st.d;
  const m = model(ctx);
  const items = store.boqOf(p.id);
  const idx = indexMap();
  const pendingIdx = Object.keys(st.idxEdits).length;
  const where = store.kWhere === 'server'
    ? `${icon('lock')}ข้อมูลภายใน — เห็นเฉพาะเจ้าของโครงการ ผู้ควบคุมงาน และคณะกรรมการตรวจรับ (ระบบหลังบ้านตรวจสิทธิ์ทุกครั้ง)`
    : `${icon('device')}เก็บในเบราว์เซอร์เครื่องนี้เท่านั้น${store.direct ? ' — ไม่ส่งขึ้น SharePoint/OneDrive เพราะผู้มีสิทธิ์อ่านไซต์จะเห็นได้' : ''}`;
  if (!d.on) {
    el.innerHTML = `<section class="panel k-off">
      <header class="panel-head"><h2>${icon('calc')}ค่า K</h2></header>
      <label class="check check-block"><input type="checkbox" data-k="on" data-kf="on"><span>สัญญานี้เป็นแบบปรับราคาได้ (มีเงื่อนไขค่า K)<small>ปัจจุบันตั้งไว้ว่าไม่ใช่สัญญาแบบปรับราคาได้ จึงไม่มีการคิดเงินเพิ่ม/เรียกคืน</small></span></label>
    </section>${saveBar(m, pendingIdx)}`;
    bind(el, ctx, m);
    return;
  }
  const steps = stepState(m, d, items);
  el.innerHTML = `
  ${hero(m, d, steps, where)}
  ${secContract(m, d, p)}
  ${secFormulas(m, d, items, p)}
  ${secIndex(m, idx)}
  ${secInst(m, d, p)}
  ${saveBar(m, pendingIdx)}`;
  bind(el, ctx, m);
}

function stepState(m, d, items) {
  const s1 = !!m.base.month && !m.base.warn;
  const s2 = items.length ? m.groups.every((g) => g.set || g.items.every((x) => x.f.src !== 'auto' || x.f.sure)) : !!d.map['g:*'];
  const missM = m.months.filter((x) => x.missing.length).length;
  const s3 = m.months.length > 0 && !missM;
  const s4 = m.inst.length > 0 && m.inst.every((x) => x.po != null || x.parts);
  return [
    { n: 1, label: 'ข้อมูลสัญญา', ok: s1, note: s1 ? `ดัชนีฐาน ${monthTh(m.base.month)}` : (m.base.warn || 'ใส่วันเปิดซอง') },
    { n: 2, label: 'สูตรตาม BOQ', ok: s2, note: s2 ? `${m.formulas.filter((x) => x.f).length} สูตร` : 'ตรวจสูตรที่ระบบแนะนำ' },
    { n: 3, label: 'ดัชนีราคา', ok: s3, note: s3 ? 'ครบ' : missM ? `ขาด ${missM} เดือน` : 'ยังไม่มีเดือนที่ต้องใช้' },
    { n: 4, label: 'งวดงาน', ok: s4 && m.inst.some((x) => x.date), note: m.inst.length ? `ส่งมอบแล้ว ${m.inst.filter((x) => x.date).length}/${m.inst.length} งวด` : 'ยังไม่มีงวดงาน' },
  ];
}

function hero(m, d, steps, where) {
  const t = m.totals;
  const vat = d.vat;
  const sub = (v) => (vat && v ? `<small>ไม่รวม VAT ${money(vatSplit(v).ex)}</small>` : '');
  const dl = m.deadlines.map((x) => {
    const late = x.days != null && x.days < 0;
    const near = x.days != null && x.days >= 0 && x.days <= 30;
    return `<p class="notice ${late ? 'notice-bad' : near ? 'notice-warn' : ''} k-dl">${icon(late ? 'alert' : 'clock')}<span><b>${esc(x.label)} ${esc(fmt.dateLong(x.date))}</b>${x.days == null ? '' : late ? ` — เลยกำหนดมาแล้ว ${-x.days} วัน` : ` — อีก ${x.days} วัน`}<br><small>${esc(x.ref)}</small></span></p>`;
  }).join('');
  return `<section class="panel k-hero">
    <div class="k-hero-main">
      <header class="k-title"><h2>${icon('calc')}ค่า K</h2><span class="muted">เงินชดเชยค่างานก่อสร้างตามสัญญาแบบปรับราคาได้ (P = Po × K)</span></header>
      <div class="k-figs">
        <div class="k-fig k-up"><span class="lbl">ผู้รับจ้างขอเงินเพิ่มได้</span><b class="num">${money(t.pay)}</b>${sub(t.pay)}</div>
        <div class="k-fig k-down"><span class="lbl">เรียกเงินคืนจากผู้รับจ้าง</span><b class="num">${money(t.back)}</b>${sub(t.back)}</div>
        <div class="k-fig"><span class="lbl">สุทธิ (งวดที่ส่งมอบและคำนวณครบ ${t.ok}/${t.count} งวด)</span><b class="num ${t.net > 0 ? 'is-up' : t.net < 0 ? 'is-down' : ''}">${signed(t.net)}</b><small>บาท${vat ? ' รวมภาษีมูลค่าเพิ่ม' : ''}</small></div>
      </div>
      ${t.estPay || t.estBack ? `<p class="k-estline">${icon('chart')}<span>ประมาณการงวดที่ยังไม่ส่งมอบ <b class="num">≈ ${signed(t.estNet)}</b> บาท <small>— คิดด้วยดัชนีล่าสุดที่มี (${esc(monthTh(m.latest))}) ใช้วางแผนเท่านั้น ไม่รวมในยอดข้างบน</small></span></p>` : ''}
      ${(() => { const bl = blockers(m, d); return bl.length ? `<div class="notice notice-warn k-block">${icon('alert')}<div><b>${t.ok ? 'ยังคำนวณไม่ครบทุกงวด' : 'ยังคำนวณไม่ได้'} — ทำต่ออีก ${bl.length} อย่าง</b><ul>${bl.map((x) => `<li><a href="#${x.jump}" data-jump="${x.jump}">${esc(x.text)}</a>${x.fetch ? ` <button type="button" class="btn btn-sm" data-act="fetch"${st.fetch?.busy ? ' disabled' : ''}>${icon('download')}ดึงจาก สนค.</button>` : ''}</li>`).join('')}</ul></div></div>` : ''; })()}
      ${t.extra ? `<p class="hint">${icon('flag')}ในยอดนี้เป็นส่วนเพิ่มจากมาตรการ ว 190 (±2% แทน ±4%) <b class="num">${signed(t.extra)}</b> บาท — ถ้าผู้รับจ้างยื่นตามเกณฑ์ ±4% ไปแล้ว ให้ขอเฉพาะส่วนต่างนี้</p>` : ''}
      ${dl}
      <p class="hint k-where">${where}</p>
    </div>
    <aside class="k-hero-side">
      <ol class="k-steps">${steps.map((s) => `<li class="${s.ok ? 'is-done' : ''}"><a href="#k-s${s.n}" data-jump="k-s${s.n}"><span class="k-sn">${s.ok ? icon('check') : s.n}</span><span><b>${esc(s.label)}</b><small>${esc(s.note)}</small></span></a></li>`).join('')}</ol>
      <div class="k-acts">
        <button type="button" class="btn btn-primary btn-block" data-act="report">${icon('print')}พิมพ์รายงานการคำนวณ (PDF)</button>
        <button type="button" class="btn btn-block" data-act="ref">${icon('book')}สูตร ดัชนี และหลักเกณฑ์ทั้งหมด</button>
      </div>
    </aside>
  </section>`;
}

function secContract(m, d, p) {
  const b = m.base;
  return `<section class="panel k-sec" id="k-s1">
    <header class="panel-head"><h2><span class="k-n">1</span>ข้อมูลสัญญา</h2>
      <label class="check"><input type="checkbox" data-k="on" data-kf="on" checked>สัญญาแบบปรับราคาได้</label></header>
    <div class="form-grid form-grid-3 k-grid">
      <label class="field"><span>วันเปิดซองประกวดราคา</span><input type="date" data-k="bidDate" data-kf="bidDate" value="${esc(d.bidDate)}"></label>
      <label class="field"><span>วันที่หัวหน้าหน่วยงานเห็นชอบราคากลาง</span><input type="date" data-k="priceDate" data-kf="priceDate" value="${esc(d.priceDate)}"><small class="hint">ใช้แทนเดือนเปิดซองตาม ว 190 (สัญญาลงนาม 28 ก.พ. – 30 ก.ย. 2569)</small></label>
      <label class="field"><span>วันที่ลงนามสัญญา</span><input type="date" data-k="signDate" data-kf="signDate" value="${esc(d.signDate)}">${!d.signDate && p.contractDate ? '' : ''}</label>
    </div>
    <div class="form-grid k-grid">
      <label class="field"><span>เดือนฐานของดัชนี (o)</span>
        <select data-k="baseMode" data-kf="baseMode">
          <option value="auto"${d.baseMode === 'auto' ? ' selected' : ''}>อัตโนมัติตามหลักเกณฑ์</option>
          <option value="bid"${d.baseMode === 'bid' ? ' selected' : ''}>เดือนที่เปิดซองประกวดราคา</option>
          <option value="price"${d.baseMode === 'price' ? ' selected' : ''}>เดือนที่เห็นชอบราคากลาง</option>
        </select>
        <small class="hint k-base">${b.month ? `ใช้ดัชนีเดือน <b>${esc(monthTh(b.month))}</b> — ${esc(b.label)}` : ''}${b.warn ? `<span class="is-bad">${icon('alert')}${esc(b.warn)}</span>` : ''}</small></label>
      <label class="field"><span>แบ่งค่างานแต่ละงวดตามประเภทงานด้วย</span>
        <select data-k="split" data-kf="split">
          <option value="auto"${d.split === 'auto' ? ' selected' : ''}>อัตโนมัติ — ผลงานที่บันทึกในช่วงงวด (ถ้าไม่มี ใช้สัดส่วนใน BOQ)</option>
          <option value="progress"${d.split === 'progress' ? ' selected' : ''}>ผลงานที่บันทึกในช่วงงวดเท่านั้น</option>
          <option value="boq"${d.split === 'boq' ? ' selected' : ''}>สัดส่วนมูลค่าใน BOQ ทั้งสัญญา</option>
        </select><small class="hint">แก้เป็นตัวเลขเองได้ในรายละเอียดของแต่ละงวด</small></label>
      <label class="check check-block"><input type="checkbox" data-k="vat" data-kf="vat"${d.vat ? ' checked' : ''}><span>ค่างานงวดรวมภาษีมูลค่าเพิ่มแล้ว<small>เงินชดเชยที่คำนวณจึงรวม VAT ด้วย (รายงานแยกยอดไม่รวม VAT ให้)</small></span></label>
      <label class="field"><span>หมายเหตุ (แสดงในรายงาน)</span><textarea data-k="note" data-kf="note" rows="2" maxlength="2000" placeholder="เช่น เลขที่หนังสือขอรับเงินชดเชย ผลการพิจารณา">${esc(d.note)}</textarea></label>
    </div>
  </section>`;
}

function secFormulas(m, d, items, p) {
  const used = m.formulas;
  const chips = used.map((x) => `<li class="k-fchip${x.f ? '' : ' is-none'}"><b>${esc(x.f ? x.id : '—')}</b><span>${esc(x.f ? x.f.name : 'ไม่คิดค่า K')}</span><em class="num">${(x.share * 100).toFixed(1)}%</em>${x.f ? `<code>${esc(R.kFormulaText(x.f))}</code>` : ''}</li>`).join('');
  if (!items.length) {
    return `<section class="panel k-sec" id="k-s2">
      <header class="panel-head"><h2><span class="k-n">2</span>ประเภทงานและสูตร</h2></header>
      <p class="hint">โครงการนี้ยังไม่มี BOQ — เลือกสูตรของงานทั้งสัญญา (ถ้ามีหลายประเภทงาน เพิ่ม BOQ เพื่อแยกให้อัตโนมัติ หรือแบ่งค่างานเองในแต่ละงวด)</p>
      <label class="field k-one"><span>สูตรของงานทั้งสัญญา</span><select data-kg="g:*" data-kf="g:*">${formulaOptions(d.map['g:*'] || '1')}</select></label>
      <ul class="k-fchips">${chips}</ul>
    </section>`;
  }
  const rows = m.groups.map((g) => {
    const openItems = st.items.has(g.key) || g.items.some((x) => x.f.src === 'item');
    const head = `<tr class="k-grow">
      <td><b>${esc(g.name)}</b>${g.mixed ? ' <span class="tag tag-ghost">หลายสูตร</span>' : ''}<small class="muted"> · ${g.items.length} รายการ</small></td>
      <td class="r num">${money(g.amount)}</td><td class="r num">${(g.share * 100).toFixed(1)}%</td>
      <td><select data-kg="${esc(g.key)}" data-kf="${esc(`g|${g.key}`)}" aria-label="สูตรของหมวด ${esc(g.name)}">${formulaOptions(g.set, { auto: g.suggest })}</select></td>
      <td><button type="button" class="btn btn-sm btn-ghost" data-items="${esc(g.key)}" aria-expanded="${openItems}">${openItems ? 'ซ่อนรายการ' : 'รายรายการ'}</button></td></tr>`;
    const sub = openItems ? g.items.map((x) => `<tr class="k-irow">
      <td><span class="muted">${esc(x.it.no || '')}</span> ${esc(x.it.desc || '')}${x.f.src === 'auto' && x.f.id !== (g.set || g.suggest) ? ` <small class="muted">(${esc(x.f.why || 'แนะนำ')})</small>` : ''}</td>
      <td class="r num">${money(x.amount)}</td><td></td>
      <td><select data-ki="${esc(x.it.id)}" data-kf="${esc(`i|${x.it.id}`)}" aria-label="สูตรของรายการ ${esc(x.it.desc || x.it.no || '')}">${formulaOptions(d.map[x.it.id] || '', { inherit: g.set ? `ตามหมวด (${fLabel(g.set)})` : `แนะนำ: ${fLabel(R.kSuggest(x.it.desc, x.it.group, p.type).id)}` })}</select></td><td></td></tr>`).join('') : '';
    return head + sub;
  }).join('');
  return `<section class="panel k-sec" id="k-s2">
    <header class="panel-head"><h2><span class="k-n">2</span>ประเภทงานและสูตร (จาก BOQ)</h2><span class="muted small">ระบบแนะนำสูตรจากชื่อหมวด/รายการ — ตรวจให้ตรงกับสูตรที่ระบุในสัญญา</span></header>
    <div class="table-wrap"><table class="pp k-ftab"><thead><tr><th>หมวดงานใน BOQ</th><th class="r">มูลค่า (บาท)</th><th class="r">สัดส่วน</th><th>สูตรที่ใช้</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <ul class="k-fchips">${chips}</ul>
  </section>`;
}

function secIndex(m, idx) {
  const keys = m.keys;
  const months = [...m.months];
  st.extraMonths.forEach((x) => { if (!months.some((y) => y.m === x)) months.push({ m: x, roles: ['เพิ่มเอง'], have: idx[x] || null, missing: keys.filter((k) => !(idx[x] && idx[x][k])) }); });
  months.sort((a, b) => a.m.localeCompare(b.m));
  const meta = (mo) => { const r = st.index[mo]; return r?.updatedBy ? `${r.updatedBy} · ${fmt.dateTime(r.updatedAt)}` : ''; };
  const body = !keys.length ? '<p class="hint">เลือกสูตรในขั้นที่ 2 ก่อน ระบบจะแสดงเฉพาะดัชนีที่ต้องใช้</p>'
    : !months.length ? '<p class="hint">ใส่วันเปิดซอง (ขั้นที่ 1) และวันที่ส่งมอบงวดงาน (ขั้นที่ 4) ระบบจะแสดงเดือนที่ต้องใช้ดัชนีให้</p>'
      : `<div class="table-wrap"><table class="pp k-itab"><thead><tr><th>เดือน</th><th>ใช้เป็น</th>${keys.map((k) => `<th class="r" title="${esc(R.K_INDEX[k])}">${esc(k)}<small>${esc(K_SHORT[k] || '')}</small></th>`).join('')}</tr></thead>
        <tbody>${months.map((row) => `<tr><th scope="row" class="k-mo">${esc(monthTh(row.m))}<small class="muted">${esc(meta(row.m))}</small></th><td class="k-roles">${row.roles.map((r) => `<span class="tag">${esc(r)}</span>`).join(' ')}</td>
          ${keys.map((k) => { const ed = st.idxEdits[row.m]?.[k]; const v = ed != null ? ed : (idx[row.m]?.[k] ?? ''); const miss = v === '' || v == null; return `<td class="r${miss ? ' is-miss' : ''}${ed != null ? ' is-edit' : ''}"><input data-im="${esc(row.m)}" data-ik="${k}" data-kf="${esc(`x|${row.m}|${k}`)}" value="${esc(v)}" inputmode="decimal" autocomplete="off" aria-label="${esc(`${R.K_INDEX[k]} ${monthTh(row.m)}`)}"></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
  return `<section class="panel k-sec" id="k-s3">
    <header class="panel-head"><h2><span class="k-n">3</span>ดัชนีราคา (กระทรวงพาณิชย์)</h2>
      <div class="row-actions k-addm"><input type="month" data-act="month" aria-label="เดือนที่ต้องการเพิ่ม"><button type="button" class="btn btn-sm" data-act="addmonth">${icon('plus')}เพิ่มเดือน</button></div></header>
    <div class="k-fetch">
      <button type="button" class="btn ${m.months.some((x) => x.missing.length) ? 'btn-primary' : ''}" data-act="fetch"${st.fetch?.busy || !keys.length ? ' disabled' : ''}>${st.fetch?.busy ? '<span class="spin"></span>' : icon('download')}ดึงดัชนีจาก สนค. อัตโนมัติ</button>
      ${st.fetch ? `<span class="k-fmsg ${st.fetch.tone ? `is-${st.fetch.tone}` : ''}" role="status">${esc(st.fetch.msg)}</span>` : ''}
      ${store.mode === 'gas' ? '<button type="button" class="link-btn small" data-act="probe">ตรวจการเชื่อมต่อ สนค.</button>' : ''}
    </div>
    ${st.fetch?.auth ? `<p class="notice notice-warn">${icon('lock')}<span>ผู้ดูแลระบบทำครั้งเดียว: เปิด Apps Script → เลือกฟังก์ชัน <b>testKIndex</b> → กด <b>เรียกใช้</b> → อนุญาตสิทธิ์ "เชื่อมต่อกับบริการภายนอก" แล้วกลับมากดดึงอีกครั้ง</span></p>` : ''}
    <p class="hint">ระบบดึงจาก Open API ของ<a class="link" href="${TPSO_URL}" target="_blank" rel="noopener noreferrer">สำนักงานนโยบายและยุทธศาสตร์การค้า (สนค.) กระทรวงพาณิชย์ ${icon('external')}</a> (ดัชนีปีฐาน 2530) เติมเฉพาะช่องที่ว่าง — แก้เองหรือวางจาก Excel ได้ · ดัชนีใช้ร่วมกันทุกโครงการ</p>
    ${body}
  </section>`;
}

function kCell(x) {
  const ps = x.parts.filter((pt) => pt.f);
  if (!ps.length) return '<span class="muted">–</span>';
  return ps.map((pt) => (pt.k == null ? `<span class="muted small">${ps.length > 1 ? `${esc(pt.id)}: ` : ''}รอดัชนี</span>`
    : `<span class="k-kv">${ps.length > 1 ? `<small>${esc(pt.id)}</small>` : ''}<b class="num">${R.k3(pt.k)}</b>${band(pt.k, x.th.pct)}</span>`)).join('');
}

function resCell(x) {
  if (x.status === 'noamount') return '<span class="muted small">ใส่ค่างาน</span>';
  if (x.status === 'nobase') return '<span class="muted small">ใส่วันเปิดซอง</span>';
  if (x.status === 'missing') return `<span class="is-warn-t small">รอดัชนี ${esc(x.missing.map(monthTh).join(', '))}</span>`;
  if (x.status === 'plan') return '<span class="muted small">ยังไม่ส่งมอบ</span>';
  const est = x.status === 'estimate';
  const v = x.net;
  const txt = v ? signed(v) : 'ไม่ถึงเกณฑ์';
  return `<span class="k-res ${v > 0 ? 'is-up' : v < 0 ? 'is-down' : 'muted'}${est ? ' is-est' : ''}">${est ? '≈ ' : ''}${txt}</span>${est ? '<small class="muted">ประมาณการ</small>' : ''}`;
}

/** ขั้นตอนคำนวณ K ของเดือนหนึ่ง (หารดัชนีก่อน แล้วคูณสัมประสิทธิ์ ทศนิยม 3 ตำแหน่งไม่ปัดเศษ) */
function steps(f, kc, mo, title) {
  if (!kc) return '';
  const body = kc.k == null
    ? `<p class="is-warn-t small">${icon('alert')}ยังไม่มีดัชนี ${esc(kc.missing.join(', '))} ของเดือน ${esc(monthTh(mo))} หรือเดือนฐาน</p>`
    : `<ol class="k-steps-calc">${kc.terms.map((t) => `<li><span>${esc(t.key)}t/${esc(t.key)}o = ${esc(t.xt)} / ${esc(t.xo)}</span><span>= ${R.k3(t.r)}</span><span>× ${(t.coef / 1000).toFixed(2)}</span><span>= ${R.k3(t.v)}</span></li>`).join('')}
      ${f.c ? `<li class="k-c"><span>ค่าคงที่</span><span></span><span></span><span>${R.k3(f.c)}</span></li>` : ''}<li class="k-sum"><span>รวม K</span><span></span><span></span><span>${R.k3(kc.k)}</span></li></ol>`;
  return `<div class="k-calc"><h4>${esc(title)} <small>${esc(monthTh(mo))}</small></h4>${body}</div>`;
}

function instDetail(x, i) {
  const cards = x.parts.map((pt) => {
    if (!pt.f) return `<div class="k-part is-none"><div class="k-ph"><b>ไม่คิดค่า K</b><span class="num">${money(pt.amount)}</span><span class="muted small">ครุภัณฑ์/งานที่ไม่เข้าเงื่อนไขค่า K</span></div></div>`;
    const res = pt.comp.dir === 'pay' ? `<b class="is-up num">+${money(pt.comp.value)}</b><small class="muted">(${R.k3(pt.k)} − ${R.k3(1000 + x.th.pct * 10)}) × ${money(pt.amount)}</small>`
      : pt.comp.dir === 'back' ? `<b class="is-down num">(${money(pt.comp.value)})</b><small class="muted">(${R.k3(1000 - x.th.pct * 10)} − ${R.k3(pt.k)}) × ${money(pt.amount)}</small>`
        : pt.comp.dir === 'none' ? `<b class="muted">ไม่ปรับราคา</b><small class="muted">K อยู่ในช่วง ${R.k3(1000 - x.th.pct * 10)}–${R.k3(1000 + x.th.pct * 10)}</small>` : '<b class="muted">–</b>';
    return `<div class="k-part">
      <div class="k-ph"><span class="k-fid">${esc(pt.id)}</span><span><b>${esc(pt.f.name)}</b><code>${esc(R.kFormulaText(pt.f))}</code></span>
        <span class="k-pv"><small class="muted">ค่างานส่วนนี้</small><b class="num">${money(pt.amount)}</b></span>
        <span class="k-pv"><small class="muted">K ที่ใช้</small><b class="num">${pt.k == null ? '–' : R.k3(pt.k)}</b>${pt.kd && pt.k != null ? `<small class="muted">${pt.kFrom === 'due' ? 'K เดือนครบกำหนด (น้อยกว่า)' : 'K เดือนที่ส่ง (น้อยกว่า)'}</small>` : ''}</span>
        <span class="k-pv k-pres">${res}</span></div>
      <div class="k-calcs">${steps(pt.f, pt.kt, x.tMonth, x.estimate ? 'ประมาณการด้วยดัชนีล่าสุด' : 'เดือนที่ส่งงาน (t)')}${pt.kd ? steps(pt.f, pt.kd, x.due?.slice(0, 7), 'เดือนที่ครบกำหนดตามสัญญา (ส่งล่าช้า)') : ''}</div>
    </div>`;
  }).join('');
  const manual = !!st.d.inst[i]?.parts;
  const fids = [...new Set([...m2ids(), ...Object.keys(st.d.inst[i]?.parts || {})])];
  const how = { progress: 'แบ่งค่างานตามผลงานที่บันทึกในช่วงงวด', manual: 'แบ่งค่างานเอง', 'boq-fallback': 'ไม่มีผลงานที่บันทึกในช่วงงวด — ใช้สัดส่วน BOQ', boq: 'แบ่งค่างานตามสัดส่วนมูลค่าใน BOQ' }[x.split] || '';
  return `<div class="k-detail">
    <div class="k-dctl">
      <label class="field field-inline"><span>เกณฑ์หัก</span><select data-x="th" data-i="${i}" data-kf="${esc(`th|${i}`)}">
        <option value=""${!st.d.inst[i]?.th ? ' selected' : ''}>อัตโนมัติ — ${esc(x.th.id === 'manual' ? 'ตามวันที่ส่งมอบ' : x.th.label)}</option>
        <option value="4"${st.d.inst[i]?.th === '4' ? ' selected' : ''}>±4% (หลักเกณฑ์ปกติ)</option>
        <option value="2"${st.d.inst[i]?.th === '2' ? ' selected' : ''}>±2% (ว 190)</option></select></label>
      <label class="check"><input type="checkbox" data-act="manual" data-i="${i}" data-kf="${esc(`man|${i}`)}"${manual ? ' checked' : ''}>แบ่งค่างานตามสูตรเอง</label>
      <span class="muted small">${esc(how)}</span>
      <button type="button" class="btn btn-sm btn-ghost btn-danger" data-act="delinst" data-i="${i}">${icon('trash')}ลบงวดนี้</button>
    </div>
    ${manual ? `<div class="k-parts">${fids.map((fid) => `<label class="field"><span>${esc(fLabel(fid))}</span><input data-xp="${esc(fid)}" data-i="${i}" data-kf="${esc(`p|${i}|${fid}`)}" inputmode="decimal" value="${esc(st.d.inst[i]?.parts?.[fid] ?? '')}"></label>`).join('')}
      ${x.manualMismatch ? `<p class="hint is-bad">${icon('alert')}ผลรวม ${money(x.partSum)} ไม่เท่ากับค่างานงวด ${money(x.po)}</p>` : ''}</div>` : ''}
    ${cards || '<p class="muted">ใส่ค่างานของงวดก่อน</p>'}
    <label class="field k-inote"><span>หมายเหตุของงวด</span><input data-x="note" data-i="${i}" data-kf="${esc(`note|${i}`)}" maxlength="300" value="${esc(st.d.inst[i]?.note || '')}"></label>
  </div>`;
}
let lastModel = null;
const m2ids = () => (lastModel ? lastModel.formulas.map((x) => x.id) : []);

function secInst(m, d, p) {
  lastModel = m;
  const can = store.can(p, 'editProject');
  if (!m.inst.length) {
    return `<section class="panel k-sec" id="k-s4"><header class="panel-head"><h2><span class="k-n">4</span>งวดงานและผลการคำนวณ</h2></header>
      ${emptyState({ ic: 'list', title: 'ยังไม่มีงวดงาน', text: 'กำหนดงวดงานที่ตั้งค่าโครงการ (ใช้ร่วมกับใบส่งงวดงาน) หรือเพิ่มงวดสำหรับคิดค่า K ที่นี่', actions: `${can ? `<a class="btn" href="#/p/${encodeURIComponent(p.id)}/settings">ไปตั้งค่างวดงาน</a>` : ''}<button type="button" class="btn btn-primary" data-act="addinst">${icon('plus')}เพิ่มงวด</button>` })}</section>`;
  }
  const rows = m.inst.map((x, i) => {
    const open = st.open.has(i);
    return `<tr class="k-row${x.late ? ' is-late' : ''}">
      <td class="c num">${x.no}</td>
      <td><input data-x="desc" data-i="${i}" data-kf="${esc(`desc|${i}`)}" value="${esc(x.desc || '')}" maxlength="300" placeholder="รายละเอียดงวด" aria-label="รายละเอียดงวดที่ ${x.no}"></td>
      <td><input type="date" data-x="due" data-i="${i}" data-kf="${esc(`due|${i}`)}" value="${esc(x.due || '')}" aria-label="กำหนดส่งงวดที่ ${x.no}"></td>
      <td><input type="date" data-x="date" data-i="${i}" data-kf="${esc(`date|${i}`)}" value="${esc(x.date || '')}" aria-label="วันที่ส่งมอบงวดที่ ${x.no}">${x.late ? `<small class="is-bad">ล่าช้า ${R.daysBetween(x.due, x.date)} วัน</small>` : ''}</td>
      <td class="r"><input data-x="amount" data-i="${i}" data-kf="${esc(`amount|${i}`)}" value="${esc(x.po == null ? '' : money(x.po))}" inputmode="decimal" aria-label="ค่างานงวดที่ ${x.no} (บาท)">${x.eligible && x.po != null && x.eligible < x.po - 0.009 ? `<small class="muted">คิด K ${money(x.eligible)}</small>` : ''}</td>
      <td class="small">${x.date || x.due ? `±${x.th.pct}%${x.th.id === 'w190' ? ' <span class="tag k-w190">ว 190</span>' : ''}` : '–'}</td>
      <td class="k-kcol">${kCell(x)}</td>
      <td class="r">${resCell(x)}</td>
      <td><button type="button" class="icon-btn" data-open="${i}" aria-expanded="${open}" aria-label="รายละเอียดงวดที่ ${x.no}">${icon(open ? 'chevD' : 'chevR')}</button></td></tr>
      ${open ? `<tr class="k-drow"><td colspan="9">${instDetail(x, i)}</td></tr>` : ''}`;
  }).join('');
  const t = m.totals;
  return `<section class="panel k-sec" id="k-s4">
    <header class="panel-head"><h2><span class="k-n">4</span>งวดงานและผลการคำนวณ</h2>
      <span class="muted small">ใส่วันที่ส่งมอบจริง ระบบเลือกเกณฑ์ ±4%/±2% และใช้ K ที่น้อยกว่าเมื่อส่งล่าช้าให้อัตโนมัติ</span></header>
    ${m.fromProject ? `<p class="notice">${icon('list')}<span>ใช้ตารางงวดงานจากตั้งค่าโครงการ (ราคาต่องวด = มูลค่าสัญญา × ร้อยละการเบิก) — แก้ค่างานให้ตรงกับที่ส่งมอบจริงได้ แล้วกดบันทึก</span></p>` : ''}
    <div class="table-wrap"><table class="pp k-tab"><thead><tr><th>งวด</th><th>รายละเอียด</th><th>กำหนดส่ง</th><th>ส่งมอบจริง</th><th class="r">ค่างาน Po (บาท)</th><th>เกณฑ์</th><th>ค่า K</th><th class="r">เงินเพิ่ม/(คืน)</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td></td><td colspan="6" class="r">รวมงวดที่ส่งมอบและคำนวณครบ</td><td class="r num"><b class="${t.net > 0 ? 'is-up' : t.net < 0 ? 'is-down' : ''}">${signed(t.net)}</b></td><td></td></tr></tfoot></table></div>
    <div class="row-actions"><button type="button" class="btn btn-sm" data-act="addinst"${m.inst.length >= R.K_INST_MAX ? ' disabled' : ''}>${icon('plus')}เพิ่มงวด</button>
      ${!m.fromProject && (p.installments || []).length ? `<button type="button" class="btn btn-sm btn-ghost" data-act="syncinst">${icon('refresh')}ดึงงวดงานจากตั้งค่าโครงการอีกครั้ง</button>` : ''}</div>
  </section>`;
}

function saveBar(m, pendingIdx) {
  const r = st.rec;
  const log = (r?.log || []).slice().reverse();
  return `<div class="save-bar k-save">
    <span class="muted small">${st.dirty || pendingIdx ? `<b class="is-bad">ยังไม่บันทึก</b>${pendingIdx ? ` · แก้ดัชนี ${pendingIdx} เดือน` : ''}` : r ? `บันทึกล่าสุด ${esc(fmt.dateTime(r.updatedAt))} โดย ${esc(r.updatedBy || '–')}` : 'ยังไม่เคยบันทึก'}
      ${log.length ? ` · <button type="button" class="link-btn" data-act="log">ประวัติการแก้ไข (${log.length})</button>` : ''}</span>
    <span class="k-sbtns"><button type="button" class="btn btn-ghost" data-act="reload" title="ดึงข้อมูลที่ผู้อื่นบันทึกล่าสุด">${icon('refresh')}โหลดข้อมูลล่าสุด</button>
    <button type="button" class="btn btn-primary" data-act="save"${st.dirty || pendingIdx ? '' : ' disabled'}>${icon('check')}บันทึก</button></span>
  </div>`;
}

// ---------- เหตุการณ์ ----------
function ensureInst(p) {
  if (!st.d.inst.length) st.d.inst = clone(kInstallments(p, st.d).list);
}

function bind(el, ctx, m) {
  const { p } = ctx;
  const re = () => redraw(el, ctx);
  el.onchange = (e) => {
    const t = e.target;
    if (t.dataset.k) {
      const k = t.dataset.k;
      st.d[k] = t.type === 'checkbox' ? t.checked : t.value;
      dirty(); re(); return;
    }
    if (t.dataset.kg) {
      if (t.value) st.d.map[t.dataset.kg] = t.value; else delete st.d.map[t.dataset.kg];
      dirty(); re(); return;
    }
    if (t.dataset.ki) {
      if (t.value) st.d.map[t.dataset.ki] = t.value; else delete st.d.map[t.dataset.ki];
      dirty(); re(); return;
    }
    if (t.dataset.im) {
      const mo = t.dataset.im, k = t.dataset.ik;
      const saved = st.index[mo]?.values?.[k];
      const v = t.value.trim().replace(/,/g, '');
      if (v !== '' && !(Number(v) > 0)) { toast('ดัชนีต้องเป็นตัวเลขมากกว่า 0', 'bad'); t.value = ''; }
      st.idxEdits[mo] = st.idxEdits[mo] || {};
      if (String(saved ?? '') === (Number(v) > 0 ? String(Number(v)) : '')) delete st.idxEdits[mo][k]; else st.idxEdits[mo][k] = Number(v) > 0 ? v : '';
      if (!Object.keys(st.idxEdits[mo]).length) delete st.idxEdits[mo];
      dirty(st.dirty); re(); return;
    }
    if (t.dataset.x) {
      ensureInst(p);
      const i = +t.dataset.i;
      const x = st.d.inst[i];
      if (!x) return;
      const f = t.dataset.x;
      if (f === 'amount') { const n = R.cleanK({ inst: [{ amount: t.value }] }).inst[0]?.amount; x.amount = n ?? ''; if (t.value.trim() && n === '') toast('ค่างานต้องเป็นตัวเลข', 'bad'); } else x[f] = t.value;
      dirty(); re(); return;
    }
    if (t.dataset.xp) {
      ensureInst(p);
      const x = st.d.inst[+t.dataset.i];
      if (!x) return;
      x.parts = x.parts || {};
      const n = R.cleanK({ inst: [{ amount: t.value }] }).inst[0]?.amount;
      if (n === '' || n == null) delete x.parts[t.dataset.xp]; else x.parts[t.dataset.xp] = n;
      dirty(); re(); return;
    }
    if (t.dataset.act === 'manual') {
      ensureInst(p);
      const i = +t.dataset.i;
      const x = st.d.inst[i];
      const cur = m.inst[i];
      if (t.checked) { x.parts = {}; (cur?.parts || []).forEach((pt) => { x.parts[pt.id] = pt.amount; }); } else x.parts = null;
      dirty(); re();
    }
  };
  // วางตัวเลขจาก Excel หลายช่องพร้อมกัน
  el.onpaste = (e) => {
    const t = e.target;
    if (!t.dataset?.im) return;
    const text = e.clipboardData?.getData('text') || '';
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const inputs = [...el.querySelectorAll('input[data-im]')];
    const months = [...new Set(inputs.map((x) => x.dataset.im))];
    const keys = [...new Set(inputs.map((x) => x.dataset.ik))];
    const r0 = months.indexOf(t.dataset.im), c0 = keys.indexOf(t.dataset.ik);
    text.trim().split(/\r?\n/).forEach((line, ri) => {
      const mo = months[r0 + ri];
      if (!mo) return;
      line.split('\t').forEach((cell, ci) => {
        const k = keys[c0 + ci];
        const v = cell.trim().replace(/,/g, '');
        if (!k || !(Number(v) > 0)) return;
        st.idxEdits[mo] = st.idxEdits[mo] || {};
        st.idxEdits[mo][k] = v;
      });
    });
    dirty(st.dirty); re();
    toast('วางค่าดัชนีแล้ว — ตรวจแล้วกดบันทึก');
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button, a[data-jump]');
    if (!b) return;
    if (b.dataset.jump) { e.preventDefault(); el.querySelector(`#${b.dataset.jump}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); return; }
    if (b.dataset.open != null) { const i = +b.dataset.open; if (st.open.has(i)) st.open.delete(i); else st.open.add(i); re(); return; }
    if (b.dataset.items != null) { const k = b.dataset.items; if (st.items.has(k)) st.items.delete(k); else st.items.add(k); re(); return; }
    const act = b.dataset.act;
    if (act === 'addinst') {
      ensureInst(p);
      if (st.d.inst.length >= R.K_INST_MAX) return;
      st.d.inst.push({ desc: '', due: '', date: '', amount: '', th: '', parts: null, note: '' });
      dirty(); re(); return;
    }
    if (act === 'delinst') {
      const i = +b.dataset.i;
      if (!(await confirmBox({ title: `ลบงวดที่ ${i + 1} ออกจากการคิดค่า K`, message: 'ไม่กระทบตารางงวดงานในตั้งค่าโครงการ', ok: 'ลบงวด', danger: true }))) return;
      ensureInst(p);
      st.d.inst.splice(i, 1);
      st.open = new Set([...st.open].filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
      dirty(); re(); return;
    }
    if (act === 'syncinst') {
      if (!(await confirmBox({ title: 'ดึงงวดงานจากตั้งค่าโครงการ', message: 'รายละเอียด กำหนดส่ง และค่างานจะเป็นตามตั้งค่าโครงการ — วันที่ส่งมอบจริงและเกณฑ์ที่เลือกไว้ยังอยู่', ok: 'ดึงงวดงาน' }))) return;
      const fromP = kInstallments(p, { ...st.d, inst: [] }).list;
      st.d.inst = fromP.map((x, i) => ({ ...x, date: st.d.inst[i]?.date || '', th: st.d.inst[i]?.th || '', note: st.d.inst[i]?.note || '' }));
      dirty(); re(); return;
    }
    if (act === 'addmonth') {
      const inp = el.querySelector('[data-act="month"]');
      const v = inp?.value || '';
      if (!R.K_MONTH_RE.test(v)) { toast('เลือกเดือนก่อน', 'bad'); return; }
      if (!st.extraMonths.includes(v)) st.extraMonths.push(v);
      re(); return;
    }
    if (act === 'save') { await save(el, ctx, b); return; }
    if (act === 'fetch') { await fetchIdx(el, ctx); return; }
    if (act === 'probe') { await probe(b); return; }
    if (act === 'reload') {
      if ((st.dirty || Object.keys(st.idxEdits).length) && !(await confirmBox({ title: 'ทิ้งการแก้ไขที่ยังไม่บันทึก?', message: 'ดึงข้อมูลล่าสุดจากระบบ ข้อมูลที่ยังไม่บันทึกจะหายไป', ok: 'โหลดข้อมูลล่าสุด', danger: true }))) return;
      setBusy(b, true, 'กำลังโหลด…');
      try { const r = await store.kLoad(p.id, { fresh: true }); st = fresh(p, r); dirty(false); draw(el, ctx); } catch (ex) { toast(ex.message, 'bad', 6000); setBusy(b, false); }
      return;
    }
    if (act === 'report') { openReport(ctx); return; }
    if (act === 'ref') { openReference(); return; }
    if (act === 'log') { openLog(); }
  };
}

async function save(el, ctx, btn) {
  const { p } = ctx;
  setBusy(btn, true, 'กำลังบันทึก…');
  try {
    const rows = {};
    Object.entries(st.idxEdits).forEach(([mo, edits]) => {
      const row = { ...(st.index[mo]?.values || {}) };
      Object.entries(edits).forEach(([k, v]) => { if (v === '') delete row[k]; else row[k] = v; });
      rows[mo] = row;
    });
    if (Object.keys(rows).length) {
      st.index = await store.kIndexSave(rows);
      st.idxEdits = {};
    }
    if (st.dirty) {
      const rec = await store.kSave(p.id, st.d, st.rev, 'บันทึกข้อมูลค่า K');
      st.rec = rec; st.rev = rec.rev; st.d = clone(rec.data);
    }
    dirty(false);
    toast('บันทึกข้อมูลค่า K แล้ว');
  } catch (ex) {
    toast(ex.code === 'conflict' ? `${ex.message}` : `บันทึกไม่สำเร็จ: ${ex.message}`, 'bad', 8000);
  } finally {
    setBusy(btn, false);
    if (el.isConnected) redraw(el, ctx);
  }
}

function openReport(ctx) {
  const { p } = ctx;
  const m = model(ctx);
  if (st.dirty || Object.keys(st.idxEdits).length) toast('รายงานใช้ข้อมูลบนหน้าจอ (ยังไม่ได้บันทึก) — อย่าลืมกดบันทึก', 'warn', 6000);
  openForm('kreport', { p, k: m, kd: st.d, krec: st.rec, today: store.thaiNow().date });
}

async function probe(btn) {
  setBusy(btn, true, 'กำลังตรวจ…');
  try {
    const r = await store.kTpsoProbe();
    const rows = (r.plan || []).flatMap((t) => t.names.map((x) => `<tr><td><b>${esc(x.key)}</b></td><td>${esc(x.name)}</td><td class="muted small">${esc(x.code)}</td><td class="r num">${r.values?.[x.key] ?? '–'}</td></tr>`)).join('');
    openModal({
      title: 'การเชื่อมต่อ API ของ สนค.',
      body: `<p>${icon('check')}เชื่อมต่อได้ · ปีฐาน ${esc((r.plan || []).map((t) => t.yearBase).join(', '))} · มีข้อมูลถึง ${esc(monthTh((r.plan || [])[0]?.end))}</p>
        <div class="table-wrap"><table class="pp"><thead><tr><th>ตัวย่อ</th><th>ชื่อหมวดของ สนค.</th><th>รหัส</th><th class="r">${esc(monthTh(r.month))}</th></tr></thead><tbody>${rows || '<tr><td colspan="4">ไม่พบหมวดที่รู้จัก</td></tr>'}</tbody></table></div>
        ${(r.errors || []).length ? `<p class="hint is-bad">${esc(r.errors.join(' · '))}</p>` : ''}`,
      footer: '<button class="btn" data-close>ปิด</button>',
    });
  } catch (e) { toast(e.message, 'bad', 8000); } finally { setBusy(btn, false); }
}

function openReference() {
  const rows = Object.entries(R.K_CATS).map(([c, label]) => `<tr class="k-cat"><th colspan="3">${esc(label)}</th></tr>${R.K_FORMULAS.filter((f) => String(f.cat) === c).map((f) => `<tr><td class="num"><b>${esc(f.id)}</b></td><td>${esc(f.name)}${f.note ? `<br><small class="muted">${esc(f.note)}</small>` : ''}${f.org ? ` <span class="tag">${esc(R.K_ORG[f.org])}</span>` : ''}</td><td><code>${esc(R.kFormulaText(f))}</code></td></tr>`).join('')}`).join('');
  openModal({
    title: 'สูตรค่า K ดัชนีราคา และหลักเกณฑ์',
    size: 'xl',
    body: `<div class="k-ref">
      <h3>หลักเกณฑ์ที่ระบบใช้</h3>
      <ul>
        <li>P = Po × K — Po = ค่างานงวดตามสัญญา (เฉพาะงานที่เข้าเงื่อนไข) · t = เดือนที่ส่งงานงวดนั้น · o = เดือนที่เปิดซองประกวดราคา</li>
        <li>คำนวณทศนิยม 3 ตำแหน่งทุกขั้นตอนโดยไม่ปัดเศษ หารดัชนีให้เสร็จก่อนแล้วจึงคูณสัมประสิทธิ์ · แยกตามประเภทงานและทีละงวด</li>
        <li>ปรับเฉพาะส่วนที่เปลี่ยนแปลงเกินเกณฑ์: K &gt; 1.040 ผู้รับจ้างได้เพิ่ม (K − 1.040) × Po · K &lt; 0.960 เรียกคืน (0.960 − K) × Po</li>
        <li>ส่งงานล่าช้าเพราะผู้รับจ้าง: ใช้ K เดือนที่ครบกำหนดตามสัญญาหรือเดือนที่ส่งจริง แล้วแต่ค่าใดน้อยกว่า (ถ้าได้ขยายเวลา ให้แก้กำหนดส่งเป็นวันที่ขยายแล้ว)</li>
        <li>ผู้รับจ้างต้องยื่นขอภายใน 90 วันนับถัดจากวันส่งมอบงานงวดสุดท้าย</li>
        <li>ที่มา: ${esc(R.K_BASIS)}</li>
      </ul>
      <h3>มาตรการชั่วคราวที่มีผลอยู่</h3>
      <ul>${R.K_MEASURES.map((x) => `<li><b>${esc(x.label)}</b><br><small>${esc(x.ref)}<br>${esc(x.claimRef)}</small></li>`).join('')}${R.K_BASE_RULES.map((x) => `<li><b>${esc(x.label)}</b><br><small>${esc(x.ref)}</small></li>`).join('')}</ul>
      <h3>สูตรทั้ง 35 ประเภทงาน</h3>
      <div class="table-wrap"><table class="pp k-reftab"><thead><tr><th>เลข</th><th>ประเภทงาน</th><th>สูตร</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3>ดัชนีราคา (กระทรวงพาณิชย์ ปีฐาน 2530)</h3>
      <dl class="k-idx">${R.K_KEYS.map((k) => `<div><dt>${esc(k)}</dt><dd>${esc(R.K_INDEX[k])}</dd></div>`).join('')}</dl>
      <p class="hint">ผลการคำนวณในระบบใช้ประกอบการตรวจสอบและรายงาน — การเบิกจ่ายจริงให้เป็นไปตามเงื่อนไขในสัญญาและหนังสือสั่งการฉบับล่าสุดของหน่วยงาน</p>
    </div>`,
    footer: '<button class="btn" data-close>ปิด</button>',
  });
}

function openLog() {
  const log = (st.rec?.log || []).slice().reverse();
  openModal({
    title: 'ประวัติการแก้ไขข้อมูลค่า K',
    body: `<ul class="k-log">${log.map((x) => `<li><b>${esc(x.by || '–')}</b> ${esc(x.what || '')}<small class="muted">${esc(fmt.dateTime(x.at))}</small></li>`).join('')}</ul>`,
    footer: '<button class="btn" data-close>ปิด</button>',
  });
}

/** ล้างสถานะเมื่อออกจากระบบ/เปลี่ยนผู้ใช้ */
export function resetK() { st = null; }
// ออกจากหน้าโดยไม่บันทึก (ยืนยันทิ้งการแก้ไข) → กลับมาใหม่ใช้ข้อมูลที่บันทึกไว้
window.addEventListener('pt:discard', () => { if (st) { st.dirty = false; st.idxEdits = {}; st.pid = ''; } });
