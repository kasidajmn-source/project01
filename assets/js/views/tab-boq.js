// แท็บ BOQ: ดู / แก้ไข / นำเข้า / ส่งออก
import { store } from '../store.js';
import { amount, unitPrice, boqTotal, num, PRICE_BASIS, METHODS, isAutoItem, itemRatioFn, attendDays, todayISO, dayOf, dayToIso, EXTRA_GROUP as EXTRA, boqMult, contractAmount, boqContractTotal } from '../calc.js';
import { esc, fmt, icon, emptyState, toast, confirmBox, promptBox, setBusy, guard, uid, menu, openModal } from '../ui.js';
import { openBoqImport } from './boq-import.js';
import { renderPlan } from './tab-plan.js';
import { exportWorkbook, parseDelimited } from '../excel.js';

let closeImportTip = null;

const st = { pid: null, editing: false, draft: [] };

// ---------- 1.0.19 เทียบยอด BOQ กับมูลค่าสัญญา + ค่าใช้จ่ายที่ไม่รวม Factor F ----------
// 1.0.20 ราคาใน BOQ อาจยังไม่คูณ Factor F และ/หรือยังไม่รวม VAT → เทียบสัญญาด้วย "ยอดเทียบเท่าราคาสัญญา" (calc.js: boqMult/contractAmount)
/** หมวดของรายการที่เติมจากส่วนต่าง (ค่าเครื่องจักร ค่าเดินทาง ค่าที่พัก ฯลฯ ที่ไม่คิด Factor F) */
export const EXTRA_GROUP = EXTRA;
const EXTRA_SUGGEST = ['ค่าเครื่องจักร', 'ค่าเดินทาง', 'ค่าที่พัก', 'ค่าเบี้ยเลี้ยง', 'ค่าดำเนินการและค่าใช้จ่ายทั่วไป', 'ค่าประกันภัย', 'ค่าขนส่ง'];
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const f4 = (v) => (+v).toLocaleString('th-TH', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const pctTxt = (v) => (+v).toLocaleString('th-TH', { maximumFractionDigits: 2 });
/** ราคาใน BOQ เป็นแบบไหน (ข้อความสั้น) */
export function basisText(p) {
  const m = boqMult(p);
  // 1.0.31 บอกว่าระบบทำอะไรกับราคา (ไม่ใช้คำว่า "รวม/ไม่รวม" ลอย ๆ)
  return `${m.f !== 1 ? `ระบบคูณ Factor F ${f4(m.f)} ให้ (ราคาในตารางยังไม่คูณ)` : 'ไม่คูณ Factor F เพิ่ม (ราคาในตารางคูณแล้ว/ไม่มี F)'} · ${m.vatOn ? `ระบบบวก VAT ${pctTxt(m.rate)}% ให้ (ราคาในตารางยังไม่รวม VAT)` : 'ไม่บวก VAT เพิ่ม (ราคาในตารางรวม VAT แล้ว)'}`;
}
/** 1.0.31 ตัวอย่างการคิดราคา 1 รายการ (ใช้ในหน้าต่างตั้งค่าและแท็บตั้งค่าโครงการ) */
export function basisExample(fOn, f, vatOn, rate) {
  const ff = fOn && f > 0 ? f : 1, vv = vatOn ? 1 + (rate || 0) / 100 : 1;
  const a = 1000, b = a * ff, c = b * vv;
  return `ตัวอย่าง: ราคาในตาราง <b class="num">${fmt.money(a)}</b>${ff !== 1 ? ` × F ${f4(ff)} = <b class="num">${fmt.money(b)}</b>` : ' (ไม่คูณ F)'}${vv !== 1 ? ` + VAT ${pctTxt(rate)}% = <b class="num">${fmt.money(c)}</b>` : ' (ไม่บวก VAT)'} → ระบบใช้ <b class="num">${fmt.money(c)}</b> บาท เทียบกับมูลค่าสัญญา`;
}
/** สถานะยอด (เทียบเท่าราคาสัญญา): ok = ตรง (ต่างไม่เกิน 1 บาท หรือ 0.01% จากการปัดเศษ) · under = BOQ น้อยกว่าสัญญา · over = BOQ เกินสัญญา · nocv = ไม่มีมูลค่าสัญญา */
export function boqCheck(p, items) {
  const cv = num(p.contractValue);
  const m = boqMult(p);
  const raw = r2(boqTotal(items, 'total'));
  const total = r2(boqContractTotal(p, items, 'total'));
  const scaled = m.f !== 1 || m.vatOn;
  if (!cv) return { state: 'nocv', cv: 0, raw, total, diff: 0, m, scaled };
  const diff = r2(cv - total);
  const tol = Math.max(1, cv * 0.0001);
  return { state: Math.abs(diff) <= tol ? 'ok' : diff > 0 ? 'under' : 'over', cv, raw, total, diff, m, scaled };
}
/** คำแนะนำจากอัตราส่วน สัญญา ÷ BOQ (เมื่อยังไม่ได้ตั้งว่า BOQ ยังไม่รวม F/VAT) */
function ratioHint(c) {
  if (c.scaled || !c.total || !c.cv) return null;
  const r = c.cv / c.total;
  if (Math.abs(r - 1.07) <= 0.0007) return { vat: true, r, text: `มูลค่าสัญญา ÷ ยอด BOQ = ${f4(r)} — ราคาใน BOQ น่าจะ<b>ยังไม่รวมภาษีมูลค่าเพิ่ม 7%</b>` };
  if (r > 1.03 && r < 1.8) return { vat: false, r, text: `มูลค่าสัญญา ÷ ยอด BOQ ≈ ${f4(r)} — ถ้าราคาใน BOQ เป็นราคาต้นทุน (ปร.4) ที่<b>ยังไม่คูณ Factor F</b> และ/หรือ<b>ยังไม่รวม VAT</b> ให้ตั้งค่าราคาใน BOQ ระบบจะเทียบให้ถูกโดยไม่แก้ราคาในตาราง` };
  return null;
}
function reconHtml(p, items, earned, { edit = false, canEdit = false, canBasis = false } = {}) {
  const c = boqCheck(p, items);
  const base = c.cv || c.total;
  const fig = (label, v, cls = '', sub = '') => `<div class="br-fig ${cls}"><span>${label}</span><b class="num">${fmt.money(v)}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const h = ratioHint(c);
  const basisBtn = canBasis ? `<button type="button" class="btn btn-sm${h ? ' btn-primary' : ''}" data-act="basis"${h && h.vat ? ' data-vat="1"' : ''}>${icon('calc')}ตั้งค่าราคาใน BOQ</button>` : '';
  const after = c.scaled ? ' (หลังคูณ Factor F/บวก VAT)' : '';
  const tolNote = c.state === 'ok' && Math.abs(c.diff) > 1 ? ` — ต่าง ${fmt.money(Math.abs(c.diff))} บาท จากการปัดเศษ` : '';
  const msg = c.state === 'ok' ? `<p class="br-msg is-ok">${icon('check')}ยอด BOQ${after} ตรงกับมูลค่าสัญญา${tolNote}</p>`
    : c.state === 'nocv' ? `<p class="br-msg">${icon('alert')}ยังไม่ได้ใส่มูลค่าสัญญาในตั้งค่าโครงการ — ใส่แล้วระบบจะเทียบยอดให้</p>`
      : `${h ? `<p class="br-msg br-f">${icon('info')}<span>${h.text} ${basisBtn}</span></p>` : ''}
        ${c.state === 'under' ? `<p class="br-msg is-warn">${icon('alert')}<span>ยอด BOQ${after} น้อยกว่ามูลค่าสัญญา <b class="num">${fmt.money(c.diff)}</b> บาท — ถ้าเป็นค่าใช้จ่ายที่ไม่รวม Factor F (ค่าเครื่องจักร ค่าเดินทาง ค่าที่พัก ฯลฯ) ใส่เป็นรายการพร้อมจำนวนเงินและช่วงเวลาที่แบ่งจ่าย เพื่อให้แผนงานและผลงานครบทั้งสัญญา${canEdit ? ` <button type="button" class="btn btn-sm" data-act="extras">${icon('plus')}เติมส่วนต่าง</button>` : ''}</span></p>`
          : `<p class="br-msg is-bad">${icon('alert')}<span>ยอด BOQ${after} เกินมูลค่าสัญญา <b class="num">${fmt.money(-c.diff)}</b> บาท — ตรวจราคาต่อหน่วย ปริมาณ การตั้งค่า Factor F/VAT หรือภาษีมูลค่าเพิ่มที่ใส่ซ้ำในตาราง${canEdit ? ` <button type="button" class="btn btn-sm" data-act="extras">${icon('edit')}ดูค่าใช้จ่ายที่ไม่รวม F</button>` : ''}</span></p>`}`;
  const steps = c.scaled ? `ตาราง ${fmt.money(c.raw)}${c.m.f !== 1 ? ` × F ${f4(c.m.f)}` : ''}${c.m.vatOn ? ` + VAT ${pctTxt(c.m.rate)}%` : ''}` : '';
  return `<div class="boq-recon br-${c.state}" id="boq-recon">
    <p class="br-basis">${icon('info')}<span>ราคาใน BOQ: <b>${esc(basisText(p))}</b></span>${h ? '' : basisBtn}</p>
    <div class="br-figs">
      ${fig('มูลค่าสัญญา', c.cv, '', num(p.contractValue) ? 'รวม VAT ตามสัญญา' : '')}
      ${c.scaled ? fig('ยอด BOQ เทียบเท่าราคาสัญญา', c.total, '', steps) : fig('ยอด BOQ', c.total, '', c.cv ? `${((c.total / c.cv) * 100).toFixed(2)}% ของสัญญา` : '')}
      ${fig(c.diff >= 0 ? 'ยังไม่อยู่ใน BOQ' : 'BOQ เกินสัญญา', Math.abs(c.diff), c.state === 'ok' || c.state === 'nocv' ? '' : c.state === 'under' ? 'is-warn' : 'is-bad')}
      ${edit ? '' : `${fig('ผลงานที่ทำแล้ว', earned, '', base ? `${((earned / base) * 100).toFixed(2)}%` : '')}${fig('มูลค่างานคงเหลือ', Math.max(0, base - earned), 'is-main', c.cv ? 'เทียบมูลค่าสัญญา' : 'เทียบยอด BOQ')}`}
    </div>
    ${msg}
  </div>`;
}

/** ตั้งค่าราคาใน BOQ: ยังไม่คูณ Factor F / ยังไม่รวม VAT — ไม่แก้ราคาในตาราง ระบบคูณให้ตอนเทียบสัญญา คิดผลงาน แผนงาน ค่า K */
function openBasis(p, items, { vatHint = false } = {}) {
  return new Promise((resolve) => {
    const m0 = boqMult(p);
    const st2 = { fOn: m0.f !== 1, f: m0.f !== 1 ? m0.f : '', vatOn: m0.vatOn || vatHint, rate: m0.rate };
    const cv = num(p.contractValue);
    const baseRaw = items.filter((i) => i.group !== EXTRA).reduce((a, i) => a + amount(i, 'total'), 0);
    const exRaw = items.filter((i) => i.group === EXTRA).reduce((a, i) => a + amount(i, 'total'), 0);
    let done = false;
    const md = openModal({
      title: 'ราคาใน BOQ เทียบกับมูลค่าสัญญา',
      size: 'md',
      body: `<div class="bb">
        <p class="hint">ตอบ 2 ข้อด้านล่างตามราคาที่เห็นในตาราง BOQ — ระบบคูณ/บวกให้เองตอนเทียบสัญญา คิดผลงาน แผนงาน และค่า K <b>โดยไม่แก้ราคาในตาราง</b></p>
        <fieldset class="bb-set"><legend>1. ราคาในตาราง BOQ คูณ Factor F แล้วหรือยัง?</legend>
          <div class="opt-cards bb-cards">
            <label class="opt"><input type="radio" name="bb-f" value="0"${st2.fOn ? '' : ' checked'}><span><b>คูณแล้ว หรือสัญญานี้ไม่มี Factor F</b><small>ราคาในตารางเป็นราคาตามสัญญา — ระบบใช้ตามนั้น ไม่คูณเพิ่ม</small></span></label>
            <label class="opt"><input type="radio" name="bb-f" value="1"${st2.fOn ? ' checked' : ''}><span><b>ยังไม่คูณ (ราคาทุนจาก ปร.4)</b><small>ราคาในตารางเป็นค่าวัสดุ + ค่าแรง — ให้ระบบคูณ Factor F ให้</small></span></label>
          </div>
          <div class="bb-row" id="bb-frow"><label class="field field-inline"><span>Factor F</span><input id="bb-fv" inputmode="decimal" value="${esc(st2.f === '' ? '' : String(st2.f))}" placeholder="เช่น 1.2206"></label>
            <button type="button" class="btn btn-sm btn-ghost" data-bb="calcf">คิด F จากมูลค่าสัญญา</button></div>
          <small class="hint">รายการในหมวด "${esc(EXTRA)}" ไม่คูณ Factor F</small>
        </fieldset>
        <fieldset class="bb-set"><legend>2. ราคาในตาราง BOQ บวกภาษีมูลค่าเพิ่ม (VAT) แล้วหรือยัง?</legend>
          <div class="opt-cards bb-cards">
            <label class="opt"><input type="radio" name="bb-v" value="0"${st2.vatOn ? '' : ' checked'}><span><b>บวกแล้ว</b><small>ราคาในตารางรวม VAT แล้ว หรือ Factor F ที่ใช้รวม VAT ไว้แล้ว — ระบบไม่บวกเพิ่ม</small></span></label>
            <label class="opt"><input type="radio" name="bb-v" value="1"${st2.vatOn ? ' checked' : ''}><span><b>ยังไม่บวก</b><small>ให้ระบบบวก VAT ให้ตามอัตราด้านล่าง</small></span></label>
          </div>
          <div class="bb-row" id="bb-vrow"><label class="field field-inline"><span>อัตรา VAT (%)</span><input id="bb-rate" inputmode="decimal" value="${esc(String(st2.rate))}" style="width:80px"></label></div>
        </fieldset>
        <p class="bb-eg" id="bb-eg" role="status"></p>
        <div class="bb-calc" id="bb-calc" role="status"></div>
      </div>`,
      footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-bb="ok">บันทึก</button>',
      onClose: () => { if (!done) resolve(null); },
    });
    const q = (s) => md.el.querySelector(s);
    const read = () => {
      st2.fOn = q('input[name="bb-f"]:checked').value === '1';
      st2.vatOn = q('input[name="bb-v"]:checked').value === '1';
      st2.f = q('#bb-fv').value.trim() === '' ? '' : num(q('#bb-fv').value);
      st2.rate = q('#bb-rate').value.trim() === '' ? 7 : num(q('#bb-rate').value);
    };
    const calc = () => {
      read();
      q('#bb-fv').disabled = !st2.fOn; q('[data-bb="calcf"]').disabled = !st2.fOn || !cv || !baseRaw;
      q('#bb-rate').disabled = !st2.vatOn;
      q('#bb-frow').hidden = !st2.fOn; q('#bb-vrow').hidden = !st2.vatOn;
      q('#bb-eg').innerHTML = basisExample(st2.fOn, st2.f, st2.vatOn, st2.rate);
      const f = st2.fOn && st2.f > 0 ? st2.f : 1;
      const v = st2.vatOn ? 1 + st2.rate / 100 : 1;
      const pre = baseRaw * f + exRaw;
      const eq = r2(pre * v);
      const diff = r2(cv - eq);
      const okd = cv && Math.abs(diff) <= Math.max(1, cv * 0.0001);
      q('#bb-calc').innerHTML = `<table class="bb-tab"><tbody>
        <tr><td>ยอดตามตาราง BOQ</td><td class="r num">${fmt.money(baseRaw + exRaw)}</td></tr>
        ${f !== 1 ? `<tr><td>× Factor F ${f4(f)}${exRaw ? ' (ไม่รวมหมวดที่ไม่คิด F)' : ''}</td><td class="r num">${fmt.money(pre)}</td></tr>` : ''}
        ${v !== 1 ? `<tr><td>+ ภาษีมูลค่าเพิ่ม ${pctTxt(st2.rate)}%</td><td class="r num">${fmt.money(r2(pre * (v - 1)))}</td></tr>` : ''}
        <tr class="bb-sum"><td>ยอด BOQ เทียบเท่าราคาสัญญา</td><td class="r num">${fmt.money(eq)}</td></tr>
        <tr><td>มูลค่าสัญญา</td><td class="r num">${cv ? fmt.money(cv) : '–'}</td></tr>
        <tr class="${okd ? 'is-ok' : 'is-warn'}"><td>${!cv ? 'ยังไม่มีมูลค่าสัญญา' : okd ? `${icon('check')}ตรงกัน` : diff > 0 ? 'ยังไม่อยู่ใน BOQ' : 'BOQ เกินสัญญา'}</td><td class="r num">${cv && !okd ? fmt.money(Math.abs(diff)) : ''}</td></tr>
      </tbody></table>`;
    };
    md.el.addEventListener('input', calc);
    md.el.addEventListener('change', calc);
    md.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-bb]');
      if (!b) return;
      if (b.dataset.bb === 'calcf') {
        read();
        const v = st2.vatOn ? 1 + st2.rate / 100 : 1;
        const f = (cv / v - exRaw) / baseRaw;
        if (!(f > 0.5 && f < 3)) { toast('คิด Factor F จากมูลค่าสัญญาไม่ได้ (ได้ค่านอกช่วง 0.5–3) — ตรวจการตั้งค่า VAT หรือยอดในตาราง', 'warn', 6000); return; }
        q('#bb-fv').value = (Math.round(f * 1e4) / 1e4).toFixed(4);
        calc();
        return;
      }
      if (b.dataset.bb === 'ok') {
        read();
        if (st2.fOn && !(st2.f > 0.5 && st2.f < 3)) { toast('ใส่ Factor F ระหว่าง 0.5–3', 'bad'); q('#bb-fv').focus(); return; }
        if (st2.vatOn && !(st2.rate >= 0 && st2.rate <= 30)) { toast('อัตรา VAT ควรอยู่ระหว่าง 0–30%', 'bad'); q('#bb-rate').focus(); return; }
        done = true;
        md.close();
        resolve({ boqF: st2.fOn ? Math.round(st2.f * 1e4) / 1e4 : '', boqVat: st2.vatOn, vatRate: st2.vatOn ? st2.rate : (p.vatRate ?? '') });
      }
    });
    calc();
  });
}
/** บันทึกการตั้งค่าราคาใน BOQ เข้าโครงการ */
async function saveBasis(ctx, items, opt) {
  const v = await openBasis(store.project(ctx.p.id) || ctx.p, items, opt);
  if (!v) return false;
  try {
    await store.saveProject({ ...(store.project(ctx.p.id) || ctx.p), ...v });
    toast('บันทึกการตั้งค่าราคาใน BOQ แล้ว — ยอดเทียบสัญญา ผลงาน แผนงาน และค่า K ใช้ค่านี้');
    ctx.rerender ? ctx.rerender() : null;
    return true;
  } catch (ex) { toast(ex.message, 'bad', 7000); return false; }
}

/** หน้าต่างเติมส่วนต่าง: รายการไม่รวม F + จำนวนเงิน + ช่วงเวลาที่แบ่งจ่าย → เป็นรายการ BOQ หมวด EXTRA_GROUP (มีแผนเวลา) */
function openExtras(p, draft, onApply) {
  const others = draft.filter((d) => d.group !== EXTRA_GROUP);
  const mm = boqMult(p);
  const baseRaw = others.reduce((a, i) => a + amount(i, 'total'), 0);
  const baseTotal = r2(baseRaw * mm.f * mm.vat);
  const cv = num(p.contractValue);
  // ส่วนต่างในหน่วยเดียวกับตาราง BOQ (ก่อน VAT ถ้าตาราง BOQ ยังไม่รวม VAT) — รายการหมวดนี้ไม่คูณ Factor F
  const need = r2(cv / mm.vat - baseRaw * mm.f);
  const unit = mm.vatOn ? ` (ก่อน VAT ${pctTxt(mm.rate)}%)` : '';
  const today = todayISO();
  let rows = draft.filter((d) => d.group === EXTRA_GROUP).map((d) => ({
    id: d.id, desc: d.desc, amount: r2(amount(d, 'total')), from: d.ps ? dayToIso(p, num(d.ps)) : p.startDate || today, to: d.pe ? dayToIso(p, num(d.pe)) : p.endDate || today, auto: d.auto === 'off' ? 'off' : 'attend',
  }));
  if (!rows.length) rows = [{ id: '', desc: '', amount: need > 0 ? need : '', from: p.startDate || today, to: p.endDate || today, auto: 'attend' }];
  const sum = () => r2(rows.reduce((a, r) => a + (num(r.amount) || 0), 0));
  const m = openModal({
    title: 'ค่าใช้จ่ายที่ไม่รวม Factor F (เติมส่วนต่างให้ครบมูลค่าสัญญา)',
    size: 'lg',
    body: `<div class="bx">
      <div class="br-figs bx-figs"><div class="br-fig"><span>มูลค่าสัญญา</span><b class="num">${fmt.money(cv)}</b></div><div class="br-fig"><span>ยอด BOQ (ไม่รวมหมวดนี้)${mm.f !== 1 || mm.vatOn ? ' เทียบเท่าสัญญา' : ''}</span><b class="num">${fmt.money(baseTotal)}</b></div><div class="br-fig is-warn"><span>ส่วนต่างที่ต้องเติม${unit}</span><b class="num">${fmt.money(need)}</b></div></div>
      ${mm.f !== 1 || mm.vatOn ? `<p class="hint">ราคาใน BOQ: ${esc(basisText(p))} — ใส่จำนวนเงินแบบเดียวกับตาราง${mm.vatOn ? ' (ก่อน VAT ระบบบวก VAT ให้)' : ''} · รายการหมวดนี้ไม่คูณ Factor F</p>` : ''}
      <p class="hint">ใส่แต่ละรายการตามสัญญา พร้อมช่วงเวลาที่จะแบ่งจ่าย — ระบบกระจายมูลค่าเท่า ๆ กันในช่วงนั้นสำหรับแผนงาน (S-Curve) และคิดผลงานตามการเข้างานหรือปริมาณที่บันทึก</p>
      <div class="table-wrap"><table class="pp bx-tab"><thead><tr><th>รายการ</th><th class="r">จำนวนเงิน (บาท)${unit}</th><th>แบ่งจ่ายตั้งแต่</th><th>ถึง</th><th>คิดผลงาน</th><th></th></tr></thead><tbody id="bx-body"></tbody></table></div>
      <datalist id="bx-sug">${EXTRA_SUGGEST.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="row-actions"><button type="button" class="btn btn-sm" data-act="bx-add">${icon('plus')}เพิ่มรายการ</button></div>
      <p class="bx-sum" id="bx-sum" role="status"></p>
    </div>`,
    footer: '<button class="btn" data-close>ยกเลิก</button><button class="btn btn-primary" data-act="bx-ok">ใส่ลงใน BOQ</button>',
  });
  const body = m.el.querySelector('#bx-body');
  const draw = () => {
    body.innerHTML = rows.map((r, i) => `<tr>
      <td><input data-bx="desc" data-i="${i}" value="${esc(r.desc)}" list="bx-sug" placeholder="เช่น ค่าเครื่องจักร" aria-label="ชื่อรายการ"></td>
      <td><input data-bx="amount" data-i="${i}" value="${esc(r.amount === '' ? '' : fmt.money(r.amount))}" inputmode="decimal" class="r" aria-label="จำนวนเงิน"></td>
      <td><input type="date" data-bx="from" data-i="${i}" value="${esc(r.from)}" aria-label="แบ่งจ่ายตั้งแต่"></td>
      <td><input type="date" data-bx="to" data-i="${i}" value="${esc(r.to)}" aria-label="แบ่งจ่ายถึง"></td>
      <td><select data-bx="auto" data-i="${i}" aria-label="วิธีคิดผลงาน"><option value="attend"${r.auto !== 'off' ? ' selected' : ''}>ตามการเข้างาน/เวลา</option><option value="off"${r.auto === 'off' ? ' selected' : ''}>ตามปริมาณที่บันทึก</option></select></td>
      <td class="row-tools"><button type="button" class="btn btn-sm btn-ghost" data-bx-fill="${i}" title="ใส่ส่วนต่างที่เหลือทั้งหมดให้รายการนี้">ใส่ส่วนที่เหลือ</button><button type="button" class="icon-btn danger" data-bx-del="${i}" aria-label="ลบรายการ">${icon('trash')}</button></td></tr>`).join('');
    sumLine();
  };
  const sumLine = () => {
    const left = r2(need - sum());
    m.el.querySelector('#bx-sum').innerHTML = `รวมที่ใส่ <b class="num">${fmt.money(sum())}</b> บาท${unit} · ${Math.abs(left * mm.vat) <= Math.max(1, cv * 0.0001) ? `<span class="is-ok">${icon('check')}ครบมูลค่าสัญญาแล้ว</span>` : left > 0 ? `<span class="is-warn">ยังขาดอีก <b class="num">${fmt.money(left)}</b> บาท</span>` : `<span class="is-bad">เกินมูลค่าสัญญา <b class="num">${fmt.money(-left)}</b> บาท</span>`}`;
  };
  draw();
  body.addEventListener('change', (e) => {
    const t = e.target; const i = +t.dataset.i; if (!t.dataset.bx || !rows[i]) return;
    if (t.dataset.bx === 'amount') { const v = num(t.value); rows[i].amount = t.value.trim() === '' ? '' : r2(v); t.value = rows[i].amount === '' ? '' : fmt.money(rows[i].amount); sumLine(); return; }
    rows[i][t.dataset.bx] = t.value;
  });
  body.addEventListener('input', (e) => { const t = e.target; if (t.dataset.bx === 'desc' && rows[+t.dataset.i]) rows[+t.dataset.i].desc = t.value; });
  m.el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.act === 'bx-add') { const left = r2(need - sum()); rows.push({ id: '', desc: '', amount: left > 0 ? left : '', from: p.startDate || today, to: p.endDate || today, auto: 'attend' }); draw(); body.querySelector(`[data-i="${rows.length - 1}"][data-bx="desc"]`)?.focus(); return; }
    if (b.dataset.bxFill != null) { const i = +b.dataset.bxFill; const left = r2(need - (sum() - (num(rows[i].amount) || 0))); rows[i].amount = left > 0 ? left : 0; draw(); return; }
    if (b.dataset.bxDel != null) { rows.splice(+b.dataset.bxDel, 1); draw(); return; }
    if (b.dataset.act === 'bx-ok') {
      const ok = rows.filter((r) => String(r.desc || '').trim() || num(r.amount) > 0);
      const bad = ok.findIndex((r) => !String(r.desc || '').trim() || !(num(r.amount) > 0));
      if (bad >= 0) { toast(`แถวที่ ${bad + 1}: ใส่ชื่อรายการและจำนวนเงินมากกว่า 0`, 'bad'); return; }
      const badDate = ok.findIndex((r) => !r.from || !r.to || r.to < r.from);
      if (badDate >= 0) { toast(`แถวที่ ${badDate + 1}: ช่วงเวลาไม่ถูกต้อง`, 'bad'); return; }
      const items = ok.map((r, i) => ({
        id: r.id || '', group: EXTRA_GROUP, no: `F${i + 1}`, desc: String(r.desc).trim(), unit: 'งาน', qty: 1, mat: r2(num(r.amount)), labor: 0, weight: '',
        auto: r.auto === 'off' ? 'off' : 'attend',
        ps: p.startDate ? Math.max(1, dayOf(p, r.from)) : '', pe: p.startDate ? Math.max(1, dayOf(p, r.to)) : '',
      }));
      m.close();
      onApply(items);
    }
  });
}

export function renderBoq(host, ctx, sub = '') {
  const { p } = ctx;
  const pid = encodeURIComponent(p.id);
  const plan = sub === 'plan';
  host.innerHTML = `<nav class="subtabs" aria-label="มุมมอง BOQ">
    <a href="#/p/${pid}/boq" class="${plan ? '' : 'is-on'}">${icon('list')}รายการ BOQ</a>
    <a href="#/p/${pid}/boq/plan" class="${plan ? 'is-on' : ''}">${icon('gantt')}แผนงานเทียบผลงาน</a>
  </nav><div class="subtab-body"></div>`;
  const el = host.querySelector('.subtab-body');
  if (plan) { renderPlan(el, ctx); return; }
  if (st.pid !== p.id) { st.pid = p.id; st.editing = false; st.draft = []; }
  if (st.editing && store.can(p, 'editBoq')) renderEdit(el, ctx); else renderView(el, ctx);
}

function startEdit(el, ctx, items) {
  st.editing = true;
  st.draft = (items || store.boqOf(ctx.p.id)).map((x) => ({ ...x }));
  if (!st.draft.length) st.draft.push(blankRow(''));
  guard.dirty = true;
  renderEdit(el, ctx);
}
function stopEdit() { st.editing = false; st.draft = []; guard.dirty = false; }
window.addEventListener('pt:discard', () => { st.editing = false; st.draft = []; });
const blankRow = (group) => ({ id: '', group, no: '', desc: '', unit: '', qty: '', mat: '', labor: '', weight: '', auto: '' });
/** โครงการนี้คิดผลงานจาก BOQ (รายการค่าที่พัก/ค่าเดินทางคิดตามการเข้างานได้) */
const usesBoq = (p) => !['manual', 'time'].includes(p.progressMethod);

// ---------- โหมดดู ----------
function renderView(el, ctx) {
  const { p, a } = ctx;
  const items = store.boqOf(p.id);
  const basis = p.priceBasis || 'total';
  const showW = p.progressMethod === 'boq_weight';
  const noBoq = ['manual', 'time'].includes(p.progressMethod);
  const canEdit = store.can(p, 'editBoq');

  if (!items.length) {
    el.innerHTML = `<section class="panel">${emptyState({
      ic: 'list',
      title: 'ยังไม่มีรายการ BOQ',
      text: noBoq
        ? `โครงการนี้คิดความคืบหน้าแบบ "${esc(METHODS[p.progressMethod].label)}" จึงไม่จำเป็นต้องมี BOQ แต่ใส่ไว้เพื่ออ้างอิงได้`
        : 'ใส่รายการตามใบแจ้งปริมาณงาน (ปร.4) เพื่อให้ระบบคำนวณเปอร์เซ็นต์ความคืบหน้าจากมูลค่างาน',
      actions: canEdit ? `<button class="btn btn-primary" data-act="import">${icon('upload')}นำเข้าจาก Excel / CSV / PDF</button>
                <button class="btn" data-act="paste">${icon('paste')}วางจาก Excel</button>
                <button class="btn" data-act="edit">${icon('edit')}พิมพ์รายการเอง</button>` : '',
    })}</section>`;
    bindView(el, ctx);
    return;
  }

  const groups = [];
  for (const it of items) {
    const g = it.group || 'ไม่ระบุหมวด';
    let G = groups.find((x) => x.name === g);
    if (!G) { G = { name: g, items: [] }; groups.push(G); }
    G.items.push(it);
  }
  const total = boqTotal(items, basis);
  const cols = showW ? 11 : 10;
  const att = store.attendanceOf(p.id);
  const rf = itemRatioFn(p, items, a.cum, att, todayISO());
  const earned = items.reduce((s, i) => s + contractAmount(p, i, 'total') * rf(i), 0);
  const autos = usesBoq(p) ? items.filter(isAutoItem) : [];

  el.innerHTML = `
  <div class="toolbar">
    <div class="tb-info"><b>${items.length}</b> รายการ <span class="sep"></span> ยอดรวม <b class="num">${fmt.money(total)}</b> บาท <small>(${esc(PRICE_BASIS[basis])})</small></div>
    <div class="tb-actions">
      ${canEdit ? `${menu({ title: 'นำเข้า / ส่งออก', items: [
        { act: 'import', icon: 'upload', label: 'นำเข้าจาก Excel / CSV' },
        { act: 'paste', icon: 'paste', label: 'วางจาก Excel' },
        { sep: true },
        { act: 'export', icon: 'download', label: 'ส่งออก Excel' },
      ] })}
      <button class="btn btn-primary" data-act="edit">${icon('edit')}แก้ไข BOQ</button>` : `<button class="btn" data-act="export">${icon('download')}ส่งออก Excel</button>`}
    </div>
  </div>
  ${reconHtml(p, items, earned, { canEdit, canBasis: store.can(p, 'editProject') })}
  <section class="panel panel-flush">
    <div class="table-wrap">
      <table class="boq">
        <thead><tr>
          <th class="c-no">ลำดับ</th><th>รายการ</th><th>หน่วย</th><th class="r">ปริมาณ</th>
          <th class="r">ค่าวัสดุ/หน่วย</th><th class="r">ค่าแรง/หน่วย</th><th class="r">จำนวนเงิน</th>
          ${showW ? '<th class="r">น้ำหนัก %</th>' : ''}
          <th class="r">ทำได้สะสม</th><th class="r">คงเหลือ</th><th class="w-bar">ความคืบหน้า</th>
        </tr></thead>
        ${groups.map((G) => {
          const gAmt = G.items.reduce((s, i) => s + amount(i, basis), 0);
          const gEarn = G.items.reduce((s, i) => s + amount(i, basis) * rf(i), 0);
          return `<tbody>
            <tr class="grp"><td colspan="${cols - 4}"><b>${esc(G.name)}</b></td><td class="r num">${fmt.money(gAmt)}</td>${showW ? '<td></td>' : ''}<td colspan="2"></td><td class="num"><b>${gAmt ? fmt.pct(gEarn / gAmt) : '–'}</b></td></tr>
            ${G.items.map((it) => {
              const auto = usesBoq(p) && isAutoItem(it);
              const r = rf(it);
              const done = auto ? Math.max(a.cum[it.id] || 0, r * num(it.qty)) : (a.cum[it.id] || 0);
              const over = done > num(it.qty) + 1e-9;
              const fin = r >= 0.999; // 1.0.21 งานครบ 100% ยังแสดง แต่มาร์คว่าเสร็จแล้ว
              return `<tr class="${[auto ? 'is-auto' : '', fin ? 'is-fin' : ''].filter(Boolean).join(' ')}">
                <td class="c-no">${esc(it.no)}</td>
                <td class="c-desc">${esc(it.desc)}${fin ? ` <span class="tag tag-done" title="ผลงานสะสมครบ 100% ของปริมาณใน BOQ">${icon('check')}เสร็จแล้ว</span>` : ''}${auto ? ' <span class="tag tag-auto" title="ผลงาน = ½ สัดส่วนวันที่มีคนเข้างาน + ½ ความคืบหน้าของงานอื่น">ตามการเข้างาน</span>' : ''}</td>
                <td>${esc(it.unit)}</td>
                <td class="r num">${fmt.num(it.qty)}</td>
                <td class="r num">${fmt.money(it.mat)}</td>
                <td class="r num">${fmt.money(it.labor)}</td>
                <td class="r num">${fmt.money(amount(it, basis))}</td>
                ${showW ? `<td class="r num">${it.weight === '' ? '–' : fmt.num(it.weight, 3)}</td>` : ''}
                <td class="r num ${over ? 'is-bad' : ''}">${fmt.num(done)}</td>
                <td class="r num">${fmt.num(Math.max(0, num(it.qty) - done))}</td>
                <td><div class="mini ${r >= 0.999 ? 'is-done' : ''}"><span style="width:${Math.min(100, r * 100).toFixed(1)}%"></span></div><span class="num">${fmt.pct(r)}</span></td>
              </tr>`;
            }).join('')}
          </tbody>`;
        }).join('')}
        <tfoot><tr><td colspan="${cols - 4}">รวมทั้งสิ้น</td><td class="r num">${fmt.money(total)}</td>${showW ? '<td></td>' : ''}<td colspan="2"></td><td class="num"><b>${fmt.pct(a.actual)}</b></td></tr></tfoot>
      </table>
    </div>
  </section>
  ${noBoq ? `<p class="hint">โครงการนี้คิดความคืบหน้าแบบ "${esc(METHODS[p.progressMethod].label)}" ตัวเลขในตารางเป็นข้อมูลอ้างอิง</p>` : ''}
  ${autos.length ? `<p class="hint" id="boq-auto-hint">รายการที่มีป้าย <b>ตามการเข้างาน</b> (${autos.length} รายการ เช่น ค่าที่พัก ค่าเดินทาง) คิดผลงานเท่า ๆ กันจาก 2 ส่วน: ครึ่งหนึ่งจาก${att
    ? `วันที่มีผู้ปฏิบัติงานเข้างานตามรายงานประจำวัน (<b>${attendDays(att, todayISO())}</b> วัน) ÷ จำนวนวันตามสัญญา (หรือปริมาณ ถ้าหน่วยเป็นวัน/สัปดาห์/เดือน)`
    : 'เวลาที่ผ่านไปของสัญญา (ยังไม่มีรายงานประจำวัน — เมื่อเริ่มบันทึกจะใช้วันที่มีคนเข้างานแทน)'} และอีกครึ่งจากความคืบหน้าของงานอื่น — งานอื่นเสร็จครบ = 100% · ถ้าบันทึกปริมาณเองมากกว่าจะใช้ค่าที่บันทึก · เปลี่ยนได้ที่ "แก้ไข BOQ" ช่อง "นับผลงาน"</p>` : ''}`;
  bindView(el, ctx);
}

function bindView(el, ctx) {
  el.querySelector('[data-act="edit"]')?.addEventListener('click', () => startEdit(el, ctx));
  el.querySelector('#boq-recon [data-act="basis"]')?.addEventListener('click', (e) => saveBasis(ctx, store.boqOf(ctx.p.id), { vatHint: !!e.currentTarget.dataset.vat }));
  el.querySelector('#boq-recon [data-act="extras"]')?.addEventListener('click', () => {
    const draft = store.boqOf(ctx.p.id).map((x) => ({ ...x }));
    openExtras(ctx.p, draft, (extras) => { startEdit(el, ctx, mergeExtras(draft, extras)); toast('ใส่ค่าใช้จ่ายที่ไม่รวม F แล้ว — ตรวจทานแล้วกด "บันทึก BOQ"', 'info', 5000); });
  });
  el.querySelector('[data-act="import"]')?.addEventListener('click', () => openBoqImport({ mode: 'file', onDone: (items, how) => importDone(el, ctx, items, how) }));
  el.querySelector('[data-act="paste"]')?.addEventListener('click', () => openBoqImport({ mode: 'paste', onDone: (items, how) => importDone(el, ctx, items, how) }));
  el.querySelector('[data-act="export"]')?.addEventListener('click', () => exportBoq(ctx));
}

/** แทนรายการหมวด EXTRA_GROUP เดิมด้วยชุดใหม่ (ต่อท้าย BOQ) */
function mergeExtras(draft, extras) {
  return [...draft.filter((d) => d.group !== EXTRA_GROUP), ...extras];
}

function importDone(el, ctx, items, how) {
  const base = how === 'append' ? store.boqOf(ctx.p.id) : [];
  startEdit(el, ctx, [...base, ...items]);
  closeImportTip?.();
  closeImportTip = toast(`นำเข้า ${items.length} รายการ — ตรวจทานแล้วกด "บันทึก BOQ"`, 'info', 5000);
}

async function exportBoq({ p, a }) {
  const items = store.boqOf(p.id);
  const basis = p.priceBasis || 'total';
  const rf = itemRatioFn(p, items, a.cum, store.attendanceOf(p.id), todayISO());
  const rows = [
    [`BOQ และความคืบหน้า: ${p.name}`], [`ข้อมูล ณ ${fmt.dateLong(new Date().toISOString().slice(0, 10))}`], [],
    ['หมวดงาน', 'ลำดับ', 'รายการ', 'หน่วย', 'ปริมาณ', 'ค่าวัสดุ/หน่วย', 'ค่าแรง/หน่วย', 'รวมต่อหน่วย', 'จำนวนเงิน', 'น้ำหนัก %', 'ทำได้สะสม', 'ความคืบหน้า %', 'แผน: เริ่มวันที่', 'แผน: ถึงวันที่', 'นับผลงาน'],
    ...items.map((i) => [i.group, i.no, i.desc, i.unit, num(i.qty), num(i.mat), num(i.labor), unitPrice(i, basis), amount(i, basis),
      i.weight === '' ? '' : num(i.weight), a.cum[i.id] || 0, +(rf(i) * 100).toFixed(2),
      num(i.ps) > 0 ? num(i.ps) : '', num(i.pe) > 0 ? num(i.pe) : '', usesBoq(p) && isAutoItem(i) ? 'ตามการเข้างาน' : '']),
    [], ['', '', 'รวมทั้งสิ้น', '', '', '', '', '', boqTotal(items, basis), '', '', +(a.actual * 100).toFixed(2)],
  ];
  // 1.0.20 ราคาใน BOQ ยังไม่คูณ Factor F / ยังไม่รวม VAT → แถวเทียบเท่าราคาสัญญา
  const mm = boqMult(p);
  if (mm.f !== 1 || mm.vatOn) {
    const pre = items.reduce((t, i) => t + amount(i, basis) * (i.group === EXTRA_GROUP ? 1 : mm.f), 0);
    if (mm.f !== 1) rows.push(['', '', `คูณ Factor F ${mm.f}${items.some((i) => i.group === EXTRA_GROUP) ? ` (ยกเว้น${EXTRA_GROUP})` : ''}`, '', '', '', '', '', r2(pre)]);
    if (mm.vatOn) rows.push(['', '', `ภาษีมูลค่าเพิ่ม ${mm.rate}%`, '', '', '', '', '', r2(pre * (mm.vat - 1))]);
    rows.push(['', '', 'รวมเทียบเท่าราคาสัญญา', '', '', '', '', '', r2(boqContractTotal(p, items, basis))], ['', '', 'มูลค่าสัญญา', '', '', '', '', '', num(p.contractValue) || '']);
  }
  const safe = String(p.code || '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'project';
  const how = await exportWorkbook(`BOQ_${safe}_${new Date().toISOString().slice(0, 10)}`, [
    { name: 'BOQ', rows, cols: [24, 7, 48, 8, 10, 12, 12, 12, 14, 9, 12, 12, 11, 11, 14] },
  ]);
  toast(how === 'xlsx' ? 'ส่งออกไฟล์ Excel แล้ว' : 'ส่งออกเป็น CSV แล้ว (โหลดตัวสร้าง Excel ไม่ได้)');
}

// ---------- โหมดแก้ไข ----------
function fieldsFor(p) {
  const f = ['group', 'no', 'desc', 'unit', 'qty', 'mat', 'labor'];
  if (p.progressMethod === 'boq_weight') f.push('weight');
  return f;
}

function renderEdit(el, ctx) {
  const { p } = ctx;
  const showW = p.progressMethod === 'boq_weight';
  const groups = [...new Set(st.draft.map((d) => d.group).filter(Boolean))];
  el.innerHTML = `
  <div class="toolbar sticky-bar">
    <div class="tb-info">กำลังแก้ไข <b>${st.draft.length}</b> รายการ <span class="sep"></span> ยอดรวม <b class="num" id="be-total"></b> บาท <span class="sep"></span> <span id="be-left"></span></div>
    <div class="tb-actions">
      <button class="btn" data-act="cancel">ยกเลิก</button>
      <button class="btn btn-primary" data-act="save">${icon('check')}บันทึก BOQ</button>
    </div>
  </div>
  <p class="hint">คัดลอกหลายแถวจาก Excel แล้ววางลงช่องใดก็ได้ ระบบจะเติมข้อมูลต่อจากช่องนั้นให้ <span class="sep"></span> กด Enter เพื่อไปแถวถัดไป</p>
  <section class="panel panel-flush">
    <div class="table-wrap">
      <table class="boq boq-edit">
        <thead><tr>
          <th>หมวดงาน</th><th class="c-no">ลำดับ</th><th>รายการ</th><th>หน่วย</th><th class="r">ปริมาณ</th>
          <th class="r">ค่าวัสดุ/หน่วย</th><th class="r">ค่าแรง/หน่วย</th><th class="r">จำนวนเงิน</th>
          ${showW ? '<th class="r">น้ำหนัก %</th>' : ''}${usesBoq(p) ? '<th title="ค่าที่พัก ค่าเดินทาง ฯลฯ คิดผลงานตามการเข้างานได้">นับผลงาน</th>' : ''}<th></th>
        </tr></thead>
        <tbody id="be-body"></tbody>
      </table>
    </div>
    <datalist id="dl-groups">${groups.map((g) => `<option value="${esc(g)}">`).join('')}</datalist>
  </section>
  <div class="row-actions">
    <button class="btn" data-act="add">${icon('plus')}เพิ่มรายการ</button>
    <button class="btn" data-act="addgroup">${icon('plus')}เพิ่มหมวดงาน</button>
    ${showW ? `<button class="btn" data-act="autow">คำนวณน้ำหนักจากมูลค่า</button>` : ''}
    <button class="btn" data-act="extras">${icon('plus')}ค่าใช้จ่ายที่ไม่รวม Factor F / เติมส่วนต่าง</button>
    ${store.can(p, 'editProject') ? `<button class="btn btn-ghost" data-act="basis" title="${esc(basisText(p))}">${icon('calc')}ราคาใน BOQ (Factor F / VAT)</button>` : ''}
    <button class="btn btn-ghost" data-act="import">${icon('upload')}นำเข้าเพิ่มจากไฟล์</button>
  </div>`;
  drawRows(el, ctx);

  el.querySelector('[data-act="cancel"]').addEventListener('click', async () => {
    if (await confirmBox({ title: 'ยกเลิกการแก้ไข', message: 'การแก้ไข BOQ ที่ยังไม่บันทึกจะหายไป', ok: 'ยกเลิกการแก้ไข', danger: true })) {
      stopEdit(); renderView(el, ctx);
    }
  });
  el.querySelector('[data-act="save"]').addEventListener('click', (e) => save(el, ctx, e.currentTarget));
  el.querySelector('[data-act="add"]').addEventListener('click', () => {
    st.draft.push(blankRow(st.draft[st.draft.length - 1]?.group || ''));
    drawRows(el, ctx);
    focusCell(el, st.draft.length - 1, 'desc');
  });
  el.querySelector('[data-act="addgroup"]').addEventListener('click', async () => {
    const name = await promptBox({ title: 'เพิ่มหมวดงาน', label: 'ชื่อหมวดงาน', placeholder: 'เช่น งานโครงสร้าง' });
    if (!name) return;
    st.draft.push(blankRow(name));
    renderEdit(el, ctx);
    focusCell(el, st.draft.length - 1, 'desc');
  });
  el.querySelector('[data-act="autow"]')?.addEventListener('click', () => {
    const basis = p.priceBasis || 'total';
    const tot = st.draft.reduce((s, i) => s + amount(i, basis), 0);
    if (!tot) { toast('ใส่ปริมาณและราคาก่อนจึงจะคำนวณน้ำหนักได้', 'bad'); return; }
    st.draft.forEach((i) => { i.weight = +((amount(i, basis) / tot) * 100).toFixed(4); });
    drawRows(el, ctx);
  });
  el.querySelector('[data-act="basis"]')?.addEventListener('click', () => saveBasis(ctx, st.draft));
  el.querySelector('[data-act="extras"]').addEventListener('click', () => openExtras(p, st.draft, (extras) => {
    st.draft = mergeExtras(st.draft, extras);
    renderEdit(el, ctx);
    toast('ใส่ค่าใช้จ่ายที่ไม่รวม F แล้ว — ตรวจทานแล้วกด "บันทึก BOQ"', 'info', 5000);
  }));
  el.querySelector('[data-act="import"]').addEventListener('click', () => openBoqImport({
    mode: 'file',
    onDone: (items) => { st.draft.push(...items); renderEdit(el, ctx); toast(`เพิ่ม ${items.length} รายการ`, 'info'); },
  }));
}

function drawRows(el, ctx) {
  const { p } = ctx;
  const basis = p.priceBasis || 'total';
  const showW = p.progressMethod === 'boq_weight';
  const body = el.querySelector('#be-body');
  const cell = (i, f, cls = '', attrs = '') => `<td><input class="${cls}" data-i="${i}" data-f="${f}" value="${esc(st.draft[i][f] ?? '')}" ${attrs}></td>`;
  const autoLabel = (it) => (isAutoItem({ desc: it.desc }) ? 'ตามชื่อ: เข้างาน' : 'ตามชื่อ: ปริมาณ');
  const autoCell = (i) => {
    const v = st.draft[i].auto === 'attend' || st.draft[i].auto === 'off' ? st.draft[i].auto : '';
    return `<td><select class="in-auto" data-i="${i}" data-f="auto" aria-label="วิธีนับผลงานของรายการ">
      <option value=""${v === '' ? ' selected' : ''}>${autoLabel(st.draft[i])}</option>
      <option value="attend"${v === 'attend' ? ' selected' : ''}>ตามการเข้างาน</option>
      <option value="off"${v === 'off' ? ' selected' : ''}>ตามปริมาณ</option></select></td>`;
  };
  body.innerHTML = st.draft.map((it, i) => `<tr>
    ${cell(i, 'group', 'in-group', 'list="dl-groups" placeholder="หมวด"')}
    ${cell(i, 'no', 'in-no')}
    ${cell(i, 'desc', 'in-desc', 'placeholder="รายการงาน"')}
    ${cell(i, 'unit', 'in-unit')}
    ${cell(i, 'qty', 'in-num', 'inputmode="decimal"')}
    ${cell(i, 'mat', 'in-num', 'inputmode="decimal"')}
    ${cell(i, 'labor', 'in-num', 'inputmode="decimal"')}
    <td class="r num" data-amt="${i}">${fmt.money(amount(it, basis))}</td>
    ${showW ? cell(i, 'weight', 'in-num in-w', 'inputmode="decimal"') : ''}
    ${usesBoq(p) ? autoCell(i) : ''}
    <td class="row-tools">
      <button class="icon-btn" data-mv="${i}" data-dir="-1" title="เลื่อนขึ้น" aria-label="เลื่อนขึ้น">${icon('arrowUp')}</button>
      <button class="icon-btn" data-mv="${i}" data-dir="1" title="เลื่อนลง" aria-label="เลื่อนลง">${icon('arrowDown')}</button>
      <button class="icon-btn danger" data-del="${i}" title="ลบรายการ" aria-label="ลบรายการ">${icon('trash')}</button>
    </td>
  </tr>`).join('');
  updateTotal(el, p);

  body.oninput = (e) => {
    const t = e.target;
    if (!t.dataset.f) return;
    const i = +t.dataset.i;
    st.draft[i][t.dataset.f] = t.value;
    if (t.dataset.f === 'desc') {
      const o = body.querySelector(`select[data-i="${i}"][data-f="auto"] option[value=""]`);
      if (o) o.textContent = autoLabel(st.draft[i]);
    }
    if (['qty', 'mat', 'labor'].includes(t.dataset.f)) {
      body.querySelector(`[data-amt="${i}"]`).textContent = fmt.money(amount(st.draft[i], basis));
      updateTotal(el, p);
    }
  };
  body.onclick = (e) => {
    const del = e.target.closest('[data-del]');
    const mv = e.target.closest('[data-mv]');
    if (del) { st.draft.splice(+del.dataset.del, 1); if (!st.draft.length) st.draft.push(blankRow('')); drawRows(el, ctx); }
    if (mv) {
      const i = +mv.dataset.mv, j = i + +mv.dataset.dir;
      if (j < 0 || j >= st.draft.length) return;
      [st.draft[i], st.draft[j]] = [st.draft[j], st.draft[i]];
      drawRows(el, ctx);
      body.querySelector(`[data-mv="${j}"][data-dir="${mv.dataset.dir}"]`)?.focus();
    }
  };
  body.onchange = (e) => {
    const t = e.target;
    if (t.dataset.f === 'auto') { st.draft[+t.dataset.i].auto = t.value; guard.dirty = true; }
  };
  body.onkeydown = (e) => {
    if (e.key !== 'Enter' || !e.target.dataset.f || e.target.tagName === 'SELECT') return;
    e.preventDefault();
    const i = +e.target.dataset.i, f = e.target.dataset.f;
    if (i === st.draft.length - 1) { st.draft.push(blankRow(st.draft[i].group)); drawRows(el, ctx); }
    focusCell(el, i + 1, f);
  };
  body.onpaste = (e) => {
    const t = e.target;
    if (!t.dataset.f) return;
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const rows = parseDelimited(text);
    const fields = fieldsFor(p);
    const startF = fields.indexOf(t.dataset.f);
    let i = +t.dataset.i;
    for (const r of rows) {
      if (!st.draft[i]) st.draft.push(blankRow(st.draft[i - 1]?.group || ''));
      r.forEach((v, k) => {
        const f = fields[startF + k];
        if (!f) return;
        st.draft[i][f] = ['qty', 'mat', 'labor', 'weight'].includes(f) ? (String(v).trim() === '' ? '' : num(v)) : String(v).trim();
      });
      i++;
    }
    drawRows(el, ctx);
    toast(`วางข้อมูล ${rows.length} แถว`, 'info');
  };
}

function focusCell(el, i, f) {
  const inp = el.querySelector(`#be-body [data-i="${i}"][data-f="${f}"]`);
  inp?.focus();
  inp?.select?.();
}

function updateTotal(el, p) {
  const t = el.querySelector('#be-total');
  if (t) t.textContent = fmt.money(st.draft.reduce((s, i) => s + amount(i, p.priceBasis || 'total'), 0));
  const l = el.querySelector('#be-left');
  if (l) {
    const c = boqCheck(p, st.draft);
    l.className = `be-left br-${c.state}`;
    const eqTxt = c.scaled ? `เทียบเท่าสัญญา <b class="num">${fmt.money(c.total)}</b> · ` : '';
    l.innerHTML = c.state === 'nocv' ? `${eqTxt}ยังไม่มีมูลค่าสัญญา` : c.state === 'ok' ? `${eqTxt}${icon('check')}ตรงกับมูลค่าสัญญา` : c.state === 'under' ? `${eqTxt}คงเหลือจากมูลค่าสัญญา <b class="num">${fmt.money(c.diff)}</b>` : `${eqTxt}เกินมูลค่าสัญญา <b class="num">${fmt.money(-c.diff)}</b>`;
  }
}

async function save(el, ctx, btn) {
  const { p } = ctx;
  const items = st.draft
    .filter((d) => String(d.desc || '').trim() || num(d.qty) > 0)
    .map((d) => ({ ...d, id: d.id || uid('B'), desc: String(d.desc || '').trim() }));
  const bad = items.findIndex((d) => !d.desc);
  if (bad >= 0) { toast(`แถวที่ ${bad + 1} ยังไม่มีชื่อรายการ`, 'bad'); return; }
  const a = store.analysis(p.id);
  const keep = new Set(items.map((i) => i.id));
  const lost = store.boqOf(p.id).filter((i) => !keep.has(i.id) && (a.cum[i.id] || 0) > 0);
  if (lost.length && !(await confirmBox({
    title: 'ลบรายการที่มีผลงานแล้ว',
    message: `มี ${lost.length} รายการที่ถูกลบออกแต่มีผลงานบันทึกไว้แล้ว (${lost.slice(0, 3).map((x) => esc(x.desc)).join(', ')}${lost.length > 3 ? ' …' : ''}) ผลงานของรายการเหล่านี้จะไม่ถูกนับรวม`,
    ok: 'บันทึกต่อ', danger: true,
  }))) return;
  setBusy(btn, true, 'กำลังบันทึก…');
  try {
    await store.saveBoq(p.id, items, (n, t) => { btn.innerHTML = `<span class="spin"></span>กำลังบันทึก ${n}/${t}…`; });
    stopEdit();
    closeImportTip?.(); closeImportTip = null; // ข้อความ "ตรวจทานแล้วกดบันทึก" หมดความหมายแล้ว
    toast(`บันทึก BOQ ${items.length} รายการแล้ว`);
    ctx.rerender();
  } catch (e) {
    toast(e.message, 'bad', 6000);
    setBusy(btn, false);
  }
}
