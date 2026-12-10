// ตรวจก่อนขึ้นระบบ (ใช้ใน GitHub Actions และรันเองได้:  node tools/check.mjs)
//  1) ไวยากรณ์ JavaScript ทุกไฟล์ในหน้าเว็บ และ backend/Code.gs
//  2) ไม่มีรหัสเข้าใช้งานจริงหรือข้อมูลลับฝังใน Code.gs (repo เปิดเป็นสาธารณะ)
//  3) เลขเวอร์ชันและไฟล์ที่หน้าเว็บอ้างถึงมีอยู่จริง
import { readFileSync, readdirSync, statSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const bad = (msg) => problems.push(msg);
const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const syntax = (file, asModule) => {
  const tmp = mkdtempSync(join(tmpdir(), 'pt-check-'));
  const copy = join(tmp, asModule ? 'f.mjs' : 'f.cjs');
  writeFileSync(copy, readFileSync(file));
  const r = spawnSync(process.execPath, ['--check', copy], { encoding: 'utf8' });
  if (r.status !== 0) bad(`ไวยากรณ์ผิดใน ${relative(root, file)}:\n${(r.stderr || '').split('\n').slice(0, 6).join('\n')}`);
};

// 1) ไวยากรณ์
const js = walk(join(root, 'assets/js')).filter((f) => f.endsWith('.js'));
const classic = new Set(['rules.js', 'theme-init.js']); // ไฟล์ที่หน้าเว็บโหลดแบบ <script> ธรรมดา
for (const f of js) syntax(f, !classic.has(f.split(/[\\/]/).pop()) || /^\s*(import|export)\s/m.test(readFileSync(f, 'utf8')));
const gsPath = join(root, 'backend/Code.gs');
syntax(gsPath, false);
syntax(join(root, 'sw.js'), false); // 1.0.23 service worker
for (const f of ['manifest.webmanifest']) { try { JSON.parse(readFileSync(join(root, f), 'utf8')); } catch (e) { bad(`${f} ไม่ใช่ JSON ที่ถูกต้อง: ${e.message}`); } }

// 2) ข้อมูลลับใน Code.gs
const gs = readFileSync(gsPath, 'utf8');
const cfg = /var CONFIG = \{([\s\S]*?)\n\};/.exec(gs)?.[1] || '';
if (!cfg) bad('หา CONFIG ใน Code.gs ไม่เจอ');
const key = /ACCESS_KEY:\s*'([^']*)'/.exec(cfg);
if (!key) bad('หา CONFIG.ACCESS_KEY ใน Code.gs ไม่เจอ');
else if (key[1]) bad('CONFIG.ACCESS_KEY ใน Code.gs ต้องเว้นว่าง (\'\') — repo เป็นสาธารณะ รหัสจริงเก็บใน Script Properties ที่ setup สร้างให้');
if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(gs)) bad('พบ private key ใน Code.gs');
if (/\bAIza[0-9A-Za-z_-]{30,}/.test(gs)) bad('พบ Google API key ใน Code.gs');
if (/"refresh_token"\s*:/.test(gs)) bad('พบ refresh_token ใน Code.gs');
for (const f of walk(root).filter((p) => !/[\\/](node_modules|\.git|test-results|\.gas-deploy)[\\/]/.test(p) && /(^|[\\/])\.clasprc\.json$/.test(p))) bad(`ห้ามเก็บไฟล์ ${relative(root, f)} ใน repo (มีข้อมูลเข้าบัญชี Google)`);

// 3) เวอร์ชันและไฟล์ที่อ้างถึง
const appVer = /APP_VERSION\s*=\s*'([\d.]+)'/.exec(readFileSync(join(root, 'assets/js/defaults.js'), 'utf8'))?.[1];
const gsVer = /var VERSION = '([\d.]+)'/.exec(gs)?.[1];
if (!appVer) bad('หา APP_VERSION ใน assets/js/defaults.js ไม่เจอ');
if (!gsVer) bad('หา VERSION ใน Code.gs ไม่เจอ');
const html = readFileSync(join(root, 'index.html'), 'utf8');
for (const m of html.matchAll(/(?:src|href)="((?:assets|manifest)[^"?#]*)/g)) if (!existsSync(join(root, m[1]))) bad(`index.html อ้างถึงไฟล์ที่ไม่มี: ${m[1]}`);

if (problems.length) {
  console.error(`พบปัญหา ${problems.length} ข้อ:\n\n${problems.map((p, i) => `${i + 1}. ${p}`).join('\n\n')}`);
  process.exit(1);
}
console.log(`ตรวจแล้วผ่าน: JavaScript ${js.length} ไฟล์ + Code.gs · ไม่มีข้อมูลลับ · หน้าเว็บ ${appVer} / Code.gs ${gsVer}`);
