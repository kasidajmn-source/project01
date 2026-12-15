// นำเข้า BOQ จาก Excel / CSV / วางจาก Excel พร้อมจับคู่คอลัมน์อัตโนมัติ (รองรับรูปแบบ ปร.4)
import { openModal, esc, icon, toast, fmt, uid } from '../ui.js';
import { readTableFile, parseDelimited } from '../excel.js';
import { FIELDS, colName, detectHeader, labels, autoMap, convert, bestSheet } from '../boq-parse.js';
import { num } from '../calc.js';

/** 1.0.26 ยอดรวมที่พิมพ์ไว้ในไฟล์ (แถว "รวม…" ตัวเลขมากที่สุด) — ใช้ตรวจว่าอ่านตัวเลขครบ */
function fileTotal(rows) {
  let best = 0;
  for (const r of rows) {
    if (!r.some((c) => /^\s*(รวม|ยอดรวม|total)/i.test(String(c ?? '')))) continue;
    for (const c of r) { const v = num(c); if (v > best && /\d/.test(String(c))) best = v; }
  }
  return best;
}

export function openBoqImport({ mode = 'file', onDone }) {
  let sheets = null, sheetIdx = 0, cfg = null, pdfInfo = null, abort = null;
  const m = openModal({ title: 'นำเข้ารายการ BOQ', size: 'xl', body: '<div id="bi"></div>' });
  const root = m.el.querySelector('#bi');

  const stepSource = () => {
    root.innerHTML = `
      <div class="seg" role="tablist">
        <button class="${mode === 'file' ? 'is-on' : ''}" data-mode="file">${icon('upload')}ไฟล์ Excel / CSV / PDF</button>
        <button class="${mode === 'paste' ? 'is-on' : ''}" data-mode="paste">${icon('paste')}วางจาก Excel</button>
      </div>
      ${mode === 'file' ? `
        <label class="drop" id="bi-drop">
          ${icon('upload')}
          <b>ลากไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์</b>
          <span>รองรับ .xlsx .xls .csv และ <b>.pdf</b> — แบบฟอร์ม ปร.4 ที่มีหัวตาราง 2 แถวก็ได้</span>
          <input type="file" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt,.pdf,application/pdf" hidden>
        </label>
        <div class="bi-prog" id="bi-prog" hidden><div class="bi-prog-bar"><i style="width:0%"></i></div><span class="bi-prog-t" role="status" aria-live="polite"></span><button type="button" class="btn btn-sm" data-act="cancel">ยกเลิก</button></div>
        <p class="hint">${icon('help')}PDF: ไฟล์ที่บันทึกจาก Excel/Word อ่านได้แม่นยำ · ไฟล์สแกนใช้ OCR อ่านในเครื่องนี้ (หน้าละประมาณ 10–20 วินาที) ตัวเลขส่วนใหญ่ถูกต้องแต่คำไทยอาจผิดบ้าง — ตรวจในตัวอย่างและแก้ได้หลังนำเข้า</p>
        <p class="hint">ยังไม่มีไฟล์? ดาวน์โหลด <a class="link" href="templates/BOQ_template.csv" download>แม่แบบ BOQ (CSV)</a> ไปกรอกแล้วนำเข้า</p>`
      : `
        <label class="field"><span>คัดลอกตาราง BOQ จาก Excel (รวมแถวหัวตาราง) แล้ววางที่นี่</span>
          <textarea rows="10" id="bi-paste" placeholder="ลำดับ&#9;รายการ&#9;จำนวน&#9;หน่วย&#9;ค่าวัสดุ&#9;ค่าแรง"></textarea></label>
        <div class="modal-inline-actions"><button class="btn btn-primary" data-act="parse">อ่านข้อมูล</button></div>`}`;
    root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; stepSource(); }));
    if (mode === 'file') {
      const drop = root.querySelector('#bi-drop'), input = drop.querySelector('input');
      const prog = root.querySelector('#bi-prog');
      const take = async (file) => {
        if (!file) return;
        drop.classList.add('is-busy');
        pdfInfo = null;
        try {
          if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
            // 1.0.26 PDF: อ่านข้อความ/OCR ในเครื่อง พร้อมแถบความคืบหน้าและปุ่มยกเลิก
            const { readPdfTable } = await import('../pdf-import.js');
            abort = new AbortController();
            prog.hidden = false; drop.hidden = true;
            prog.querySelector('[data-act="cancel"]').onclick = () => abort?.abort();
            const res = await readPdfTable(file, { signal: abort.signal, onProgress: (t, f) => { prog.querySelector('.bi-prog-t').textContent = t; prog.querySelector('i').style.width = `${Math.round(f * 100)}%`; } });
            if (res.rows.length < 2) throw new Error('ไม่พบตารางในไฟล์ PDF นี้');
            pdfInfo = { ...res, name: file.name, total: fileTotal(res.rows) };
            sheets = [{ name: `${file.name} (${res.pages} หน้า${res.ocrPages.length ? ` · OCR ${res.ocrPages.length} หน้า` : ''})`, rows: res.rows }];
            sheetIdx = 0;
          } else { sheets = (await readTableFile(file)).sheets; sheetIdx = bestSheet(sheets); }
          prepare(); stepMap();
        } catch (e) {
          if (e.name === 'AbortError') toast('ยกเลิกการอ่าน PDF แล้ว'); else toast(e.message, 'bad', 8000);
          drop.classList.remove('is-busy'); drop.hidden = false; if (prog) prog.hidden = true;
        } finally { abort = null; }
      };
      input.addEventListener('change', () => take(input.files[0]));
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); take(e.dataTransfer.files[0]); });
    } else {
      root.querySelector('[data-act="parse"]').addEventListener('click', () => {
        const rows = parseDelimited(root.querySelector('#bi-paste').value);
        if (rows.length < 2) { toast('ยังไม่มีข้อมูลที่วาง หรือมีน้อยกว่า 2 แถว', 'bad'); return; }
        sheets = [{ name: 'ข้อมูลที่วาง', rows }]; sheetIdx = 0; prepare(); stepMap();
      });
    }
  };

  const prepare = () => {
    const rows = sheets[sheetIdx].rows;
    const { headerRow, twoRow } = detectHeader(rows);
    cfg = { headerRow, twoRow, groupRows: true, skipTotals: true, how: 'replace', map: autoMap(rows, headerRow, twoRow) };
  };

  const stepMap = () => {
    const rows = sheets[sheetIdx].rows;
    const labs = labels(rows, cfg.headerRow, cfg.twoRow);
    const items = convert(rows, cfg).map((x) => ({ id: uid('B'), ...x }));
    const total = items.reduce((s, i) => s + i.qty * (i.mat + i.labor), 0);
    const opt = (f) => `<option value="-1">— ไม่ใช้ —</option>${labs.map((l, i) => `<option value="${i}" ${cfg.map[f] === i ? 'selected' : ''}>${colName(i)}${l ? `: ${esc(l.slice(0, 40))}` : ''}</option>`).join('')}`;
    root.innerHTML = `
      <div class="bi-cfg">
        ${sheets.length > 1 ? `<label class="field"><span>ชีต</span><select data-c="sheet">${sheets.map((s, i) => `<option value="${i}" ${i === sheetIdx ? 'selected' : ''}>${esc(s.name)} (${s.rows.length} แถว)</option>`).join('')}</select></label>` : ''}
        <label class="field"><span>แถวหัวตาราง</span><input type="number" min="1" data-c="headerRow" value="${cfg.headerRow + 1}"></label>
        <label class="check"><input type="checkbox" data-c="twoRow" ${cfg.twoRow ? 'checked' : ''}>หัวตาราง 2 แถว (เช่น ปร.4)</label>
        <label class="check"><input type="checkbox" data-c="groupRows" ${cfg.groupRows ? 'checked' : ''}>แถวที่ไม่มีปริมาณและราคา = ชื่อหมวดงาน</label>
        <label class="check"><input type="checkbox" data-c="skipTotals" ${cfg.skipTotals ? 'checked' : ''}>ข้ามแถว "รวม"</label>
      </div>
      <h3 class="sub-h">จับคู่คอลัมน์</h3>
      <div class="bi-map">${FIELDS.map(([f, label]) => `<label class="field"><span>${label}</span><select data-map="${f}">${opt(f)}</select></label>`).join('')}</div>
      ${cfg.map.price != null && cfg.map.price !== -1 && (cfg.map.mat == null || cfg.map.mat === -1) ? '<p class="hint">ไม่มีคอลัมน์ค่าวัสดุ — ราคารวมต่อหน่วยจะถูกใส่ในช่องค่าวัสดุ และค่าแรงเป็น 0</p>' : ''}
      ${pdfInfo ? pdfNote(pdfInfo, total) : ''}
      <h3 class="sub-h">ตัวอย่างผลการนำเข้า <small>${items.length} รายการ <span class="sep"></span> ยอดรวม ${fmt.money(total)} บาท</small></h3>
      <div class="table-wrap bi-prev">
        <table class="boq"><thead><tr><th>หมวดงาน</th><th>ลำดับ</th><th>รายการ</th><th>หน่วย</th><th class="r">ปริมาณ</th><th class="r">ค่าวัสดุ</th><th class="r">ค่าแรง</th></tr></thead>
        <tbody>${items.slice(0, pdfInfo ? 300 : 14).map((i) => `<tr><td>${esc(i.group)}</td><td>${esc(i.no)}</td><td class="c-desc">${esc(i.desc)}</td><td>${esc(i.unit)}</td><td class="r num">${fmt.num(i.qty)}</td><td class="r num">${fmt.money(i.mat)}</td><td class="r num">${fmt.money(i.labor)}</td></tr>`).join('')}
        ${items.length > (pdfInfo ? 300 : 14) ? `<tr><td colspan="7" class="muted">… และอีก ${items.length - (pdfInfo ? 300 : 14)} รายการ</td></tr>` : ''}
        ${!items.length ? '<tr><td colspan="7" class="muted">ไม่พบรายการ — ตรวจสอบแถวหัวตารางและการจับคู่คอลัมน์ "รายการ" กับ "ปริมาณ"</td></tr>' : ''}</tbody></table>
      </div>
      <div class="bi-foot">
        <div class="seg seg-sm">
          <label><input type="radio" name="how" value="replace" ${cfg.how === 'replace' ? 'checked' : ''}>แทนที่ BOQ เดิม</label>
          <label><input type="radio" name="how" value="append" ${cfg.how === 'append' ? 'checked' : ''}>ต่อท้าย BOQ เดิม</label>
        </div>
        <div class="bi-btns"><button class="btn" data-act="back">${icon('chevL')}เลือกไฟล์ใหม่</button>
        <button class="btn btn-primary" data-act="ok" ${items.length ? '' : 'disabled'}>นำเข้า ${items.length} รายการ</button></div>
      </div>`;

    root.querySelector('[data-c="sheet"]')?.addEventListener('change', (e) => { sheetIdx = +e.target.value; prepare(); stepMap(); });
    root.querySelector('[data-c="headerRow"]').addEventListener('change', (e) => {
      cfg.headerRow = Math.max(0, (+e.target.value || 1) - 1);
      cfg.map = autoMap(rows, cfg.headerRow, cfg.twoRow);
      stepMap();
    });
    for (const k of ['twoRow', 'groupRows', 'skipTotals']) {
      root.querySelector(`[data-c="${k}"]`).addEventListener('change', (e) => {
        cfg[k] = e.target.checked;
        if (k === 'twoRow') cfg.map = autoMap(rows, cfg.headerRow, cfg.twoRow);
        stepMap();
      });
    }
    root.querySelectorAll('[data-map]').forEach((s) => s.addEventListener('change', () => { cfg.map[s.dataset.map] = +s.value; stepMap(); }));
    root.querySelectorAll('[name="how"]').forEach((r) => r.addEventListener('change', () => { cfg.how = r.value; }));
    root.querySelector('[data-act="back"]').addEventListener('click', stepSource);
    root.querySelector('[data-act="ok"]').addEventListener('click', () => { m.close(); onDone(items, cfg.how); });
  };

  // ผลอ่าน PDF: บอกว่าใช้ OCR หน้าไหน · ตรวจยอดรวมกับยอดที่พิมพ์ในไฟล์ · เตือนให้ตรวจคำไทย
  const pdfNote = (x, total) => {
    const diff = x.total ? Math.abs(total - x.total) / x.total : null;
    const ok = diff != null && diff < 0.005;
    return `<div class="notice ${diff == null ? '' : ok ? 'notice-ok' : 'notice-warn'} bi-pdf">${icon(ok ? 'check' : 'alert')}<div>
      <b>อ่านจาก PDF ${x.pages} หน้า</b>${x.ocrPages.length ? ` — ใช้ OCR ${x.ocrPages.length === x.pages ? 'ทุกหน้า' : `หน้า ${x.ocrPages.join(', ')}`}` : ' (อ่านข้อความในไฟล์)'}${x.truncated ? ` · ไฟล์มี ${x.truncated} หน้า อ่านเฉพาะ 30 หน้าแรก` : ''}
      ${diff != null ? `<br>ยอดรวมที่อ่านได้ ${fmt.money(total)} บาท · ยอดรวมในไฟล์ ${fmt.money(x.total)} บาท — ${ok ? '<b>ตรงกัน</b>' : `<b>ต่างกัน ${fmt.money(Math.abs(total - x.total))} บาท</b> ตรวจตัวเลขในตารางด้านล่าง หรือแก้หลังนำเข้า`}` : ''}
      <br><small>${x.ocrPages.length ? 'OCR อ่านตัวเลขได้ดี แต่คำไทยอาจผิดหรือขาดวรรณยุกต์ ' : ''}${x.bad ? `มีอักขระที่ถอดไม่ได้ ${x.bad} จุด (มักเป็นวรรณยุกต์) ` : ''}— ตรวจทานรายการแล้วแก้ไขได้ที่ตาราง BOQ หลังนำเข้า</small></div></div>`;
  };
  stepSource();
}
