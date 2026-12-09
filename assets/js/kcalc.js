// 1.0.18 ค่า K: แบ่งค่างานแต่ละงวดตามประเภทงาน (จาก BOQ) แล้วคำนวณเงินเพิ่ม/เรียกคืนตามหลักเกณฑ์ใน rules.js
// การคำนวณ K เงินชดเชย เกณฑ์ ±4%/±2% และเดือนฐาน อยู่ใน rules.js (ใช้ร่วมกับ Apps Script และทดสอบได้ด้วย Node)
import { contractAmount, cumulative, sortUpdates, itemRatioFn, num } from './calc.js';

const R = globalThis.PTRules;
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const monthOf = (iso) => (iso ? String(iso).slice(0, 7) : '');

/** ข้อมูลค่า K เริ่มต้นของโครงการ (ยังไม่เคยบันทึก) — วันลงนามสัญญาจากข้อมูลโครงการ */
export function kDefaults(p) {
  const d = R.cleanK({});
  if (p?.contractDate && R.validIsoDate(p.contractDate)) d.signDate = p.contractDate;
  return d;
}

/** สูตรของรายการ BOQ: กำหนดรายรายการ > กำหนดทั้งหมวด > ระบบแนะนำ */
export function formulaOf(it, d, p) {
  const own = d.map[it.id];
  if (own) return { id: own, src: 'item' };
  const g = d.map[`g:${it.group || ''}`];
  if (g) return { id: g, src: 'group' };
  const s = R.kSuggest(it.desc, it.group, p?.type);
  return { id: s.id, src: 'auto', why: s.why, sure: s.sure };
}

/** หมวดใน BOQ พร้อมสูตร: [{ key, name, amount, share, set, suggest, items: [{ it, f, amount }] }] */
export function kGroups(p, items, d) {
  const map = new Map();
  let total = 0;
  for (const it of items) {
    const key = `g:${it.group || ''}`;
    if (!map.has(key)) map.set(key, { key, name: it.group || 'ไม่ระบุหมวด', amount: 0, items: [] });
    const g = map.get(key);
    const a = contractAmount(p, it, 'total');
    g.amount += a;
    total += a;
    g.items.push({ it, f: formulaOf(it, d, p), amount: a });
  }
  return [...map.values()].map((g) => {
    // สูตรที่ระบบแนะนำของหมวด = สูตรที่มีมูลค่ามากที่สุดในหมวด (ตามคำแนะนำรายรายการ)
    const by = new Map();
    g.items.forEach((x) => { const s = R.kSuggest(x.it.desc, x.it.group, p?.type).id; by.set(s, (by.get(s) || 0) + (x.amount || 1)); });
    const suggest = [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '1';
    return { ...g, share: total > 0 ? g.amount / total : 0, set: d.map[g.key] || '', suggest, mixed: new Set(g.items.map((x) => x.f.id)).size > 1 };
  });
}

/** มูลค่า BOQ แยกตามสูตร: { สูตร: บาท } */
export function boqByFormula(p, items, d) {
  const out = {};
  for (const it of items) {
    const f = formulaOf(it, d, p).id;
    out[f] = (out[f] || 0) + contractAmount(p, it, 'total');
  }
  return out;
}

/** มูลค่างานที่ทำได้ในช่วง (from, to] แยกตามสูตร — จากบันทึกความคืบหน้า (คิดรายการค่าที่พัก/เดินทางแบบเดียวกับแท็บภาพรวม) */
function doneByFormula(p, items, updates, att, from, to, d) {
  if (!items.length || p.progressMethod === 'manual' || p.progressMethod === 'time') return null;
  const ups = sortUpdates(updates);
  const at = (iso) => {
    const cum = cumulative(iso ? ups.filter((u) => u.date <= iso) : []);
    return itemRatioFn(p, items, cum, att, iso || p.startDate || to);
  };
  const r1 = at(to);
  const r0 = from ? at(from) : () => 0;
  const out = {};
  let sum = 0;
  for (const it of items) {
    const v = contractAmount(p, it, 'total') * Math.max(0, r1(it) - r0(it));
    if (v <= 0) continue;
    const f = formulaOf(it, d, p).id;
    out[f] = (out[f] || 0) + v;
    sum += v;
  }
  return sum > 0 ? out : null;
}

/** แบ่งเงิน total ตามสัดส่วน weights ให้ผลรวมตรงทุกสตางค์ */
function splitMoney(total, weights) {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0);
  const sum = keys.reduce((a, k) => a + weights[k], 0);
  if (!keys.length || sum <= 0) return {};
  const cents = Math.round(total * 100);
  const out = {};
  let used = 0;
  keys.forEach((k) => { out[k] = Math.floor((cents * weights[k]) / sum); used += out[k]; });
  // เศษสตางค์ไปที่ส่วนที่ใหญ่ที่สุด
  const big = keys.sort((a, b) => weights[b] - weights[a])[0];
  out[big] += cents - used;
  keys.forEach((k) => { out[k] /= 100; });
  return out;
}

/** งวดงานของการคิดค่า K — ใช้ที่บันทึกไว้ ถ้ายังไม่มีใช้ตารางงวดงานของโครงการ (ราคาต่องวด = มูลค่าสัญญา × ร้อยละการเบิก) */
export function kInstallments(p, d) {
  if (d.inst.length) return { list: d.inst, fromProject: false };
  const cv = Number(p?.contractValue) || 0;
  const list = (p?.installments || []).map((x) => {
    const pay = x.payPct !== '' && x.payPct != null ? +x.payPct : (x.workPct !== '' && x.workPct != null ? +x.workPct : 0);
    return { desc: x.desc || '', due: x.due || '', date: '', amount: cv && pay ? round2((cv * pay) / 100) : '', th: '', parts: null, note: '' };
  });
  return { list, fromProject: true };
}

/** ดัชนีล่าสุดที่มีครบทุกตัวที่ต้องใช้ ไม่เกินเดือน m */
function latestMonth(index, keys, maxMonth) {
  const ms = Object.keys(index).filter((m) => (!maxMonth || m <= maxMonth) && keys.every((k) => index[m]?.[k])).sort();
  return ms[ms.length - 1] || '';
}

/**
 * ผลการคำนวณค่า K ทั้งโครงการ
 * index = { 'YYYY-MM': { I, C, ... } } (ค่าดัชนีอย่างเดียว)
 */
export function kModel({ p, items = [], updates = [], att = null, d, index = {}, today }) {
  const base = R.kBase(d);
  const groups = kGroups(p, items, d);
  const byF = boqByFormula(p, items, d);
  // ไม่มี BOQ: ใช้สูตรหลักของสัญญา (map['g:*'])
  const noBoqF = d.map['g:*'] || '1';
  const boqTotal = Object.values(byF).reduce((a, v) => a + v, 0);
  const shares = boqTotal > 0 ? byF : { [noBoqF]: 1 };
  const formulas = Object.keys(shares).sort((a, b) => shares[b] - shares[a]).map((id) => ({ id, f: R.K_BY_ID[id] || null, amount: boqTotal > 0 ? shares[id] : 0, share: boqTotal > 0 ? shares[id] / boqTotal : 1 }));
  const used = formulas.filter((x) => x.f);
  const keys = R.K_KEYS.filter((k) => used.some((x) => x.f.t.some((t) => t[0] === k)));
  const oIdx = base.month ? index[base.month] || null : null;
  const { list, fromProject } = kInstallments(p, d);
  const months = new Map(); // เดือนที่ต้องใช้ดัชนี → บทบาท
  const need = (m, role) => { if (!m) return; if (!months.has(m)) months.set(m, []); months.get(m).push(role); };
  need(base.month, 'เดือนฐาน (o)');
  const latest = latestMonth(index, keys, monthOf(today));
  let prevDate = '';
  const inst = list.map((x, i) => {
    const no = i + 1;
    const delivered = !!x.date;
    const po = x.amount === '' || x.amount == null ? null : num(x.amount);
    const late = delivered && x.due && x.date > x.due;
    // ประมาณการงวดที่ยังไม่ส่ง: ใช้ดัชนีล่าสุดที่มี (ไม่เกินเดือนที่กำหนดส่ง)
    let tMonth = delivered ? monthOf(x.date) : '';
    let estimate = false;
    if (!delivered) {
      const want = monthOf(x.due);
      tMonth = want && index[want] && keys.every((k) => index[want][k]) ? want : latestMonth(index, keys, want || monthOf(today)) || latest;
      estimate = true;
    }
    if (delivered) need(tMonth, `ส่งงวดที่ ${no}`);
    if (late) need(monthOf(x.due), `กำหนดงวดที่ ${no} (ส่งล่าช้า)`);
    const th = R.kThreshold(delivered ? x.date : x.due, x.th);
    // แบ่งค่างานตามสูตร
    let split = 'boq';
    let weights = shares;
    if (x.parts) { split = 'manual'; weights = x.parts; } else if (d.split !== 'boq' && boqTotal > 0) {
      const done = doneByFormula(p, items, updates, att, prevDate, x.date || x.due || '', d);
      if (done) { split = 'progress'; weights = done; } else if (d.split === 'progress') split = 'boq-fallback';
    }
    const amounts = x.parts ? { ...x.parts } : (po != null ? splitMoney(po, weights) : {});
    const partSum = round2(Object.values(amounts).reduce((a, v) => a + v, 0));
    prevDate = x.date || x.due || prevDate;
    const parts = Object.keys(amounts).sort((a, b) => amounts[b] - amounts[a]).map((fid) => {
      const f = R.K_BY_ID[fid] || null;
      const amt = amounts[fid];
      if (!f) return { id: fid, f: null, amount: amt, excluded: true };
      const tIdx = tMonth ? index[tMonth] || null : null;
      const kt = R.kCalc(f, tIdx, oIdx);
      const kd = late ? R.kCalc(f, index[monthOf(x.due)] || null, oIdx) : null;
      let k = kt.k;
      let kFrom = 't';
      if (late) {
        if (kt.k == null || kd.k == null) k = null;
        else if (kd.k < kt.k) { k = kd.k; kFrom = 'due'; }
      }
      const comp = R.kComp(k, th.pct, amt);
      const comp4 = th.pct !== 4 ? R.kComp(k, 4, amt) : null;
      return { id: fid, f, amount: amt, kt, kd, k, kFrom, comp, comp4 };
    });
    const missing = [];
    if (!oIdx || keys.some((k) => !oIdx[k])) missing.push(base.month || 'เดือนฐาน');
    parts.forEach((pt) => {
      if (!pt.f) return;
      if (pt.kt.missing.length && tMonth && !missing.includes(tMonth)) missing.push(tMonth);
      if (pt.kd && pt.kd.missing.length && !missing.includes(monthOf(x.due))) missing.push(monthOf(x.due));
    });
    let status = 'ok';
    if (po == null && !x.parts) status = 'noamount';
    else if (!base.month) status = 'nobase';
    else if (!tMonth || missing.length) status = estimate ? 'plan' : 'missing';
    else if (estimate) status = 'estimate';
    const sum = (dir, key = 'comp') => round2(parts.reduce((a, pt) => a + (pt[key]?.dir === dir ? pt[key].value : 0), 0));
    const pay = sum('pay'), back = sum('back');
    const pay4 = th.pct !== 4 ? sum('pay', 'comp4') : pay, back4 = th.pct !== 4 ? sum('back', 'comp4') : back;
    return {
      no, desc: x.desc, due: x.due, date: x.date, po, late, tMonth, estimate, th, split, parts, partSum, missing, status, note: x.note,
      eligible: round2(parts.filter((pt) => pt.f).reduce((a, pt) => a + pt.amount, 0)),
      pay, back, net: round2(pay - back), pay4, back4, extra: th.pct !== 4 ? round2((pay - back) - (pay4 - back4)) : 0,
      manualMismatch: !!x.parts && po != null && Math.abs(partSum - po) > 0.009,
    };
  });
  const done = inst.filter((x) => x.status === 'ok');
  const est = inst.filter((x) => x.status === 'estimate');
  const tot = (arr, k) => round2(arr.reduce((a, x) => a + x[k], 0));
  const delivered = inst.filter((x) => x.date);
  const lastDate = delivered.length === inst.length && inst.length ? delivered.map((x) => x.date).sort().pop() : '';
  const deadlines = [];
  const measures = new Map();
  inst.forEach((x) => { if (x.date && x.th.claimBy) measures.set(x.th.id, x.th); });
  measures.forEach((th) => deadlines.push({ id: th.id, date: th.claimBy, label: `ยื่นขอตามมาตรการ ${th.id === 'w190' ? 'ว 190' : th.id} ภายใน`, ref: th.claimRef }));
  if (lastDate) deadlines.push({ id: 'final', date: R.kClaimBy(lastDate), label: 'ผู้รับจ้างยื่นขอค่า K ภายใน (90 วันนับถัดจากวันส่งมอบงานงวดสุดท้าย)', ref: R.K_BASIS });
  deadlines.forEach((x) => { x.days = today ? R.daysBetween(today, x.date) : null; });
  const sortedMonths = [...months.keys()].sort();
  return {
    base, oIdx, groups, formulas, keys, inst, fromProject, latest,
    months: sortedMonths.map((m) => ({ m, roles: months.get(m), have: index[m] || null, missing: keys.filter((k) => !(index[m] && index[m][k])) })),
    totals: {
      pay: tot(done, 'pay'), back: tot(done, 'back'), net: tot(done, 'net'), extra: tot(done, 'extra'),
      estPay: tot(est, 'pay'), estBack: tot(est, 'back'), estNet: tot(est, 'net'),
      count: inst.length, ok: done.length, waiting: inst.filter((x) => x.status === 'missing').length,
    },
    deadlines,
    boqTotal,
  };
}

/** แยกภาษีมูลค่าเพิ่ม 7% จากยอดที่รวม VAT */
export function vatSplit(v) {
  const ex = round2(v / 1.07);
  return { ex, vat: round2(v - ex) };
}
