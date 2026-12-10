// ส่ง backend/Code.gs ขึ้น Google Apps Script แล้วอัปเดตเว็บแอปเดิม (URL เดิม) — ใช้ใน GitHub Actions (.github/workflows/apps-script.yml)
// ขั้นตอน: ดึงไฟล์ปัจจุบันของโปรเจกต์ (เก็บ appsscript.json และไฟล์อื่นของผู้ใช้ไว้) → แทนที่ไฟล์โค้ดของระบบด้วย Code.gs ล่าสุด
//          → push → Deploy ทับ deployment เดิม → เปิด URL ตรวจว่าเป็นเวอร์ชันใหม่แล้ว
// ต้องมีตัวแปร (GitHub Secrets): CLASPRC_JSON (เนื้อหาไฟล์ ~/.clasprc.json จาก clasp login), GAS_SCRIPT_ID, GAS_DEPLOYMENT_ID
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const CLASP = (env.CLASP_BIN || 'npx -y @google/clasp@3').split(' ');
/** สรุปผลบนหน้าผลการทำงานของ GitHub Actions (เห็นทันทีโดยไม่ต้องเปิดดูทีละขั้น) */
const summary = (md) => { if (env.GITHUB_STEP_SUMMARY) { try { appendFileSync(env.GITHUB_STEP_SUMMARY, `${md}\n`); } catch { /* ไม่มีสรุปก็ได้ */ } } };
const notice = (t) => { console.log(`::notice::${t}`); summary(`### ✅ ${t}`); };
const fail = (t, hint = '') => { console.log(`::error::${t}`); if (hint) console.log(hint); summary(`### ❌ ${t}\n\n${hint}`); process.exit(1); };

const rc = (env.CLASPRC_JSON || '').trim();
const scriptId = (env.GAS_SCRIPT_ID || '').trim();
const deploymentId = (env.GAS_DEPLOYMENT_ID || '').trim();
if (!rc || !scriptId || !deploymentId) {
  const miss = [!rc && 'CLASPRC_JSON', !scriptId && 'GAS_SCRIPT_ID', !deploymentId && 'GAS_DEPLOYMENT_ID'].filter(Boolean).join(', ');
  // กดสั่งเอง (Run workflow) = ตั้งใจจะส่ง → แจ้งเป็นสีแดงให้เห็นชัด · ส่งโค้ดขึ้นตามปกติ = ข้ามไปเฉย ๆ
  if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') fail(`ยังไม่ได้ส่ง Code.gs — ไม่พบ Secret: ${miss}`, 'ตรวจที่ Settings → Secrets and variables → Actions ว่าตั้งชื่อตรงทุกตัวอักษร (ตัวพิมพ์ใหญ่ ไม่มีเว้นวรรค) แล้วกด Re-run');
  console.log(`::warning title=ยังไม่ได้ตั้งค่าการส่ง Code.gs อัตโนมัติ::ไม่พบ Secret: ${miss} — รอบนี้ข้ามการส่ง (ยังวาง Code.gs เองได้ตามเดิม) ดูวิธีตั้งใน docs/SETUP-AUTOMATION.md`);
  summary(`### ⚠️ ยังไม่ได้ส่ง Code.gs (ไม่พบ Secret: ${miss})`);
  process.exit(0);
}
try { JSON.parse(rc); } catch { fail('CLASPRC_JSON ไม่ใช่ JSON', 'คัดลอกเนื้อหาไฟล์ ~/.clasprc.json ทั้งไฟล์ (ตั้งแต่ { ถึง }) ไปวางใน Secret ใหม่'); }
if (!/^[A-Za-z0-9_-]{20,}$/.test(scriptId)) fail('GAS_SCRIPT_ID ไม่ถูกต้อง', 'ใช้ Script ID จาก Apps Script → รูปเฟือง "การตั้งค่าโครงการ" (Project Settings) → ช่อง Script ID → คัดลอก');
if (!/^[A-Za-z0-9_-]{20,}$/.test(deploymentId)) fail('GAS_DEPLOYMENT_ID ไม่ถูกต้อง', 'ใช้ส่วนกลางของ URL Apps Script ในหน้าตั้งค่าของระบบ (ระหว่าง /s/ กับ /exec มักขึ้นต้นด้วย AKfy) หรือ Deployment ID จาก Apps Script → Deploy → Manage deployments');

const gsPath = join(root, 'backend/Code.gs');
const code = readFileSync(gsPath, 'utf8');
const version = /var VERSION = '([\d.]+)'/.exec(code)?.[1] || '?';
const isOurs = (txt) => /RULES BEGIN/.test(txt) && /var VERSION = '/.test(txt) && /function doPost\(/.test(txt);

// ข้อมูลเข้าบัญชีของ clasp อยู่นอกโฟลเดอร์งาน (ไม่ถูกส่งขึ้น Apps Script และไม่อยู่ใน repo)
writeFileSync(join(homedir(), '.clasprc.json'), rc, { mode: 0o600 });
const dir = join(root, '.gas-deploy');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, '.clasp.json'), JSON.stringify({ scriptId, rootDir: '.' }));

function clasp(args, what) {
  const r = spawnSync(CLASP[0], [...CLASP.slice(1), ...args], { cwd: dir, encoding: 'utf8', env: { ...env, CLASPRC_JSON: '', GAS_DEPLOYMENT_ID: '' } });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (out) console.log(out.split('\n').map((l) => `  ${l}`).join('\n'));
  // clasp บางรุ่นจบด้วยรหัส 0 แม้ทำไม่สำเร็จ — ดูข้อความด้วย
  if (r.status !== 0 || /^\s*(Error\b|Push failed|Could not|Unknown command)/mi.test(out)) {
    const hint = /not enabled the Apps Script API|Apps Script API has not been used/i.test(out) ? 'เปิด Apps Script API ที่ https://script.google.com/home/usersettings (ตั้งเป็น "เปิด") แล้วกด Re-run'
      : /invalid_grant|401|unauthenticated|login/i.test(out) ? 'สิทธิ์เข้าบัญชีหมดอายุ — รัน npx @google/clasp@3 login บนเครื่องอีกครั้ง แล้วอัปเดต Secret CLASPRC_JSON'
      : /404|not found|Requested entity was not found/i.test(out) ? 'ตรวจ GAS_SCRIPT_ID / GAS_DEPLOYMENT_ID ว่าเป็นของโปรเจกต์นี้ และบัญชีที่ login เป็นเจ้าของสคริปต์'
      : '';
    fail(`${what} ไม่สำเร็จ`, hint);
  }
  return out;
}

// 1) ดึงไฟล์ปัจจุบันของโปรเจกต์
console.log('1) ดึงไฟล์ปัจจุบันจาก Apps Script');
clasp(['pull'], 'ดึงไฟล์จาก Apps Script');
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk(dir).filter((f) => !basename(f).startsWith('.'));
const manifestPath = join(dir, 'appsscript.json');
if (!existsSync(manifestPath)) fail('ไม่พบ appsscript.json ในโปรเจกต์ที่ดึงมา', 'ตรวจ GAS_SCRIPT_ID ว่าเป็นโปรเจกต์ Apps Script ของระบบ');
let manifest;
try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { fail('appsscript.json อ่านไม่ได้'); }
if (!manifest.webapp) {
  fail('โปรเจกต์นี้ยังไม่เคย Deploy เป็นเว็บแอป', 'Deploy ครั้งแรกจากหน้า Apps Script ก่อน (Deploy → New deployment → Web app) แล้วใช้ Deployment ID นั้น — ระบบอัตโนมัติจะอัปเดตทับให้ทุกครั้งหลังจากนั้น');
}
console.log(`  เว็บแอป: ทำงานในนามของ ${manifest.webapp.executeAs || '-'} · ผู้มีสิทธิ์เข้าถึง ${manifest.webapp.access || '-'}`);

// 2) แทนที่ไฟล์โค้ดของระบบ (ไฟล์อื่นที่ผู้ใช้เพิ่มเองคงไว้)
const ours = files.filter((f) => /\.(js|gs)$/.test(f) && isOurs(readFileSync(f, 'utf8')));
const keep = files.filter((f) => !ours.includes(f) && f !== manifestPath);
const name = ours.length ? basename(ours[0], extname(ours[0])) : 'Code';
ours.forEach((f) => rmSync(f));
writeFileSync(join(dir, `${name}.gs`), code);
console.log(`2) แทนที่ไฟล์ "${name}" ด้วย Code.gs ${version}${ours.length > 1 ? ` (รวมไฟล์ซ้ำ ${ours.length} ไฟล์เป็นไฟล์เดียว)` : ''}${keep.length ? ` · คงไฟล์อื่นไว้ ${keep.map((f) => relative(dir, f)).join(', ')}` : ''}`);

// 3) ส่งขึ้น และ Deploy ทับ deployment เดิม
console.log('3) ส่งไฟล์ขึ้น Apps Script');
clasp(['push', '--force'], 'ส่งไฟล์ขึ้น Apps Script');
const desc = `v${version} · ${String(env.GITHUB_SHA || 'manual').slice(0, 7)} · GitHub Actions`;
console.log('4) Deploy เวอร์ชันใหม่ทับ deployment เดิม (URL เดิม)');
clasp(['deploy', '--deploymentId', deploymentId, '--description', desc], 'Deploy');

// 4) ตรวจว่า URL เดิมตอบเป็นเวอร์ชันใหม่แล้ว
if (env.GAS_SKIP_VERIFY === '1') { notice(`ส่ง Code.gs ${version} แล้ว (ข้ามการตรวจ URL)`); process.exit(0); }
const url = `https://script.google.com/macros/s/${deploymentId}/exec`;
let got = '';
for (let i = 0; i < 4 && got !== version; i++) {
  if (i) await new Promise((r) => setTimeout(r, 5000));
  try {
    const r = await fetch(url, { redirect: 'follow' });
    const j = JSON.parse(await r.text());
    got = j?.data?.version || '';
  } catch { got = ''; }
}
if (got === version) notice(`เว็บแอปเป็น Code.gs ${version} แล้ว — หน้าเว็บใช้งานต่อได้ทันที (URL เดิม)`);
else if (got) fail(`เว็บแอปยังตอบเป็นเวอร์ชัน ${got} (คาดว่า ${version})`, 'ตรวจว่า GAS_DEPLOYMENT_ID เป็น deployment ที่หน้าเว็บใช้อยู่ (ดูใน Deploy → Manage deployments)');
else {
  console.log(`::warning::ส่งและ Deploy แล้ว แต่เปิด URL ตรวจเวอร์ชันไม่ได้ (อาจตั้งผู้มีสิทธิ์เข้าถึงไว้เฉพาะบัญชีในองค์กร) — ตรวจเองที่หน้าตั้งค่าของระบบ บรรทัด "ระบบหลังบ้านเวอร์ชัน"`);
  summary(`### ⚠️ ส่ง Code.gs ${version} และ Deploy แล้ว แต่ตรวจเวอร์ชันจาก URL ไม่ได้\n\nเปิดระบบ → ตั้งค่า → ดูบรรทัด "ระบบหลังบ้านเวอร์ชัน" ต้องเป็น ${version} · ถ้าไม่ใช่ แปลว่า GAS_DEPLOYMENT_ID ไม่ใช่ตัวที่ระบบใช้ (ดูส่วนกลางของ URL ระหว่าง /s/ กับ /exec)`);
}
