// คัดลอกโค้ดที่ใช้ร่วมกันไปไว้ท้าย backend/Code.gs
//  - กฎกลาง assets/js/rules.js        → ระหว่างบรรทัด RULES BEGIN / RULES END
//  - การคำนวณ assets/js/calc.js (1.0.5) → ระหว่างบรรทัด CALC BEGIN / CALC END (ห่อเป็น PTCalc ให้ Apps Script คำนวณผลงาน/แผนเหมือนหน้าเว็บ)
// ใช้หลังแก้ rules.js หรือ calc.js:   node tools/sync-rules.mjs
// ตรวจว่าตรงกันหรือไม่:             node tools/sync-rules.mjs --check
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const gsPath = join(root, 'backend/Code.gs');
const rules = readFileSync(join(root, 'assets/js/rules.js'), 'utf8').trimEnd();

/** ES module → IIFE ที่ไม่ประกาศชื่อซ้ำกับฟังก์ชันใน Code.gs (calc.js → PTCalc · 1.0.28 sheetimg.js → PTSheet) */
function moduleBlock(file, name) {
  const src = readFileSync(join(root, file), 'utf8').trimEnd();
  if (/^\s*import\s/m.test(src)) throw new Error(`${file} ต้องไม่ import ไฟล์อื่น`);
  const names = [...src.matchAll(/^export (?:function|const) (\w+)/gm)].map((m) => m[1]);
  const body = src.replace(/^export /gm, '');
  return `var ${name} = (function () {\n${body}\n\nreturn { ${names.map((n) => `${n}: ${n}`).join(', ')} };\n})();`;
}
const calcBlock = () => moduleBlock('assets/js/calc.js', 'PTCalc');
const sheetBlock = () => moduleBlock('assets/js/sheetimg.js', 'PTSheet');

function section(gs, tag, content, check) {
  const begin = gs.search(new RegExp(`^// =+ ${tag} BEGIN.*$`, 'm'));
  const endMatch = new RegExp(`^// =+ ${tag} END =+$`, 'm').exec(gs);
  if (begin < 0 || !endMatch) { console.error(`ไม่พบบรรทัด ${tag} BEGIN / ${tag} END ใน Code.gs`); process.exit(1); }
  const beginLineEnd = gs.indexOf('\n', begin) + 1;
  const current = gs.slice(beginLineEnd, endMatch.index).trimEnd();
  if (check) return { gs, same: current === content };
  return { gs: `${gs.slice(0, beginLineEnd)}${content}\n${gs.slice(endMatch.index)}`, same: current === content };
}

/** 1.0.23 รายการไฟล์ของแอปที่ service worker เก็บไว้ใช้ตอนออฟไลน์ (sw.js) + เลขเวอร์ชัน */
function swBlock() {
  const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const files = ['index.html', 'manifest.webmanifest', ...walk('assets').filter((f) => /\.(js|css|svg|webp|png|json)$/.test(f) && !f.startsWith('assets/vendor/'))].sort((a, b) => a.localeCompare(b));
  const ver = /APP_VERSION\s*=\s*'([\d.]+)'/.exec(readFileSync(join(root, 'assets/js/defaults.js'), 'utf8'))[1];
  return `const VERSION = '${ver}';\nconst FILES = [\n${files.map((f) => `  '${f}',`).join('\n')}\n];`;
}
function swSection(check) {
  const p = join(root, 'sw.js');
  const src = readFileSync(p, 'utf8');
  const m = /\/\/ SW BEGIN\n([\s\S]*?)\n\/\/ SW END/.exec(src);
  if (!m) { console.error('ไม่พบบรรทัด SW BEGIN / SW END ใน sw.js'); process.exit(1); }
  const want = swBlock();
  if (!check && m[1] !== want) writeFileSync(p, src.replace(m[0], `// SW BEGIN\n${want}\n// SW END`));
  return m[1] === want;
}

/** 1.0.35 ไฟล์ที่หน้าแรกต้องใช้ (import แบบคงที่จาก app.js) → <link rel="modulepreload"> ใน index.html
 *  เบราว์เซอร์ดึงพร้อมกันตั้งแต่ต้น ไม่ต้องรอเปิดทีละชั้น (ลึก ~10 ชั้น) — เปิดครั้งแรกบนมือถือเร็วขึ้น */
function bootModules() {
  const base = join(root, 'assets/js');
  const deps = (f) => {
    const src = readFileSync(f, 'utf8');
    return [...src.matchAll(/^\s*import\s+(?:[^'"]*?from\s+)?['"](\.[^'"]+)['"]/gm)].map((m) => join(dirname(f), m[1]));
  };
  const seen = new Set();
  const walk = (f) => { if (seen.has(f)) return; seen.add(f); deps(f).forEach(walk); };
  walk(join(base, 'app.js'));
  seen.delete(join(base, 'app.js'));
  return [...seen].map((f) => relative(root, f).split('\\').join('/')).sort((x, y) => x.localeCompare(y));
}
function preloadSection(check) {
  const p = join(root, 'index.html');
  const src = readFileSync(p, 'utf8');
  const m = /( *)<!-- PRELOAD BEGIN[^>]*-->\n([\s\S]*?)\n *<!-- PRELOAD END -->/.exec(src);
  if (!m) { console.error('ไม่พบ <!-- PRELOAD BEGIN --> / <!-- PRELOAD END --> ใน index.html'); process.exit(1); }
  const ind = m[1];
  const want = bootModules().map((f) => `${ind}<link rel="modulepreload" href="${f}">`).join('\n');
  if (!check && m[2] !== want) writeFileSync(p, src.replace(m[0], `${ind}<!-- PRELOAD BEGIN (สร้างโดย tools/sync-rules.mjs) -->\n${want}\n${ind}<!-- PRELOAD END -->`));
  return m[2] === want;
}

const check = process.argv.includes('--check');
const swSame = swSection(check);
const preSame = preloadSection(check);
let gs = readFileSync(gsPath, 'utf8');
const a = section(gs, 'RULES', rules, check);
gs = a.gs;
const b = section(gs, 'CALC', calcBlock(), check);
gs = b.gs;
const c = section(gs, 'SHEETIMG', sheetBlock(), check);
gs = c.gs;
if (check) {
  if (!swSame) { console.error('รายการไฟล์/เวอร์ชันใน sw.js ไม่ตรงกับไฟล์ของแอป — รัน node tools/sync-rules.mjs'); process.exit(1); }
  if (!preSame) { console.error('รายการ modulepreload ใน index.html ไม่ตรงกับไฟล์ที่หน้าแรกใช้ — รัน node tools/sync-rules.mjs'); process.exit(1); }
  if (!c.same) { console.error('Code.gs ยังไม่ตรงกับ sheetimg.js — รัน node tools/sync-rules.mjs'); process.exit(1); }
  if (a.same && b.same) { console.log('Code.gs มีกฎและการคำนวณตรงกับ rules.js / calc.js · sw.js มีรายการไฟล์ครบ'); process.exit(0); }
  console.error(`Code.gs ยังไม่ตรงกับ ${[!a.same && 'rules.js', !b.same && 'calc.js'].filter(Boolean).join(' และ ')} — รัน node tools/sync-rules.mjs`);
  process.exit(1);
}
writeFileSync(gsPath, gs);
console.log('คัดลอก rules.js และ calc.js ไปที่ Code.gs แล้ว · อัปเดตรายการไฟล์ใน sw.js แล้ว');
