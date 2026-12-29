#!/usr/bin/env node
// CursorFlow open-source hygiene & clean-room audit (`npm run audit`).
//
// Verifies that the repository can be published safely:
//   • no proprietary brand strings or reference assets in source, tests or docs
//   • no hardcoded developer paths (C:\Users\..., D:\CursorFlow, /home/<user>/...)
//   • no secrets, tokens, private keys or environment files
//   • no reference installers, REA scratch files, test videos, binaries or build output tracked
//   • required .gitignore rules, community files, CI workflows, screenshots and icons exist
//
// Exits non-zero on the first category with failures and prints a concise report.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hasGit = existsSync(join(ROOT, '.git'));
const rel = (p) => relative(ROOT, p).split(sep).join('/');

// ───────────────────────────── file discovery ─────────────────────────────

const IGNORED_DIRS = new Set([
  'node_modules', 'dist', 'dist-electron', 'release', 'bin', '.cache', '.git',
  'test-results', 'playwright-report',
]);
const IGNORED_ROOT_PREFIXES = ['test_export', 'ffmpeg-setup', 'npm-install', 'e2e-run', 'faults-run', 'dist-win', 'build.log'];
const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.woff', '.woff2', '.ttf', '.otf',
  '.mp4', '.webm', '.mov', '.mkv', '.wav', '.mp3', '.ogg', '.zip', '.7z', '.gz', '.dmg',
  '.exe', '.dll', '.so', '.dylib', '.node', '.pdf', '.asar', '.pak', '.bin',
]);

function shouldIgnore(relPath) {
  const parts = relPath.split('/');
  if (parts.some((p) => IGNORED_DIRS.has(p))) return true;
  const base = parts[parts.length - 1];
  if (base.endsWith('.log')) return true;
  if (parts.some((p) => p.endsWith('.cflow'))) return true;
  if (parts.length === 1 && IGNORED_ROOT_PREFIXES.some((prefix) => base.startsWith(prefix))) return true;
  return false;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const r = rel(full);
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || entry.name.endsWith('.cflow')) continue;
      walk(full, out);
    } else if (entry.isFile()) {
      if (!shouldIgnore(r)) out.push(r);
    }
  }
  return out;
}

let files;
let trackedFiles = [];
if (hasGit) {
  const gitList = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean).map((p) => p.split('\\').join('/'));
  trackedFiles = gitList(['ls-files', '-z']);
  files = gitList(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).sort();
} else {
  files = walk(ROOT).sort();
  trackedFiles = files;
}

function readText(r) {
  const full = join(ROOT, r);
  const buf = readFileSync(full);
  const ext = extname(r).toLowerCase();
  if (BINARY_EXTS.has(ext)) return null;
  if (buf.subarray(0, 8000).includes(0)) return null;
  return buf.toString('utf8');
}

const textFiles = [];
for (const r of files) {
  const text = readText(r);
  if (text !== null) textFiles.push({ path: r, text });
}

// ───────────────────────────── check framework ─────────────────────────────

const results = [];
let currentCategory = null;

function category(name, description) {
  currentCategory = { name, description, checks: [] };
  results.push(currentCategory);
}
function record(ok, label, details = []) {
  currentCategory.checks.push({ ok, label, details });
}
function check(ok, label, details = []) {
  record(Boolean(ok), label, details);
}

function scanText(label, regex, { allow = [] } = {}) {
  const hits = [];
  for (const { path, text } of textFiles) {
    if (allow.some((a) => a.test(path))) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      regex.lastIndex = 0;
      if (regex.test(lines[i])) {
        const snippet = lines[i].trim().slice(0, 140);
        hits.push(`${path}:${i + 1}: ${snippet}`);
        if (hits.length >= 40) break;
      }
    }
    if (hits.length >= 40) break;
  }
  check(hits.length === 0, label, hits);
}

// ───────────────────────────── 1. clean-room / proprietary ─────────────────────────────

category('Clean-room & proprietary content', 'No reference brand strings, installers, dumps or scratch directories.');

const forbiddenPaths = trackedFiles.filter((p) => (
  p === 'scripts/rea_inspect.py'
  || p === 'docs/REA_INVENTORY.json'
  || p.startsWith('_rea_temp/')
  || /(^|\/)_rea_temp(\/|$)/.test(p)
  || /\.dmg$/i.test(p)
  || /(^|\/)docs\/REA_INVENTORY\.json$/i.test(p)
));
check(forbiddenPaths.length === 0, 'No reference installer (.dmg), _rea_temp/, rea_inspect.py or REA_INVENTORY.json is tracked', forbiddenPaths);

const onDiskForbidden = [];
for (const p of ['_rea_temp', 'scripts/rea_inspect.py', 'docs/REA_INVENTORY.json']) {
  if (existsSync(join(ROOT, p))) onDiskForbidden.push(p);
}
function findDmg(dir, hits = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) findDmg(full, hits);
    else if (/\.dmg$/i.test(entry.name)) hits.push(rel(full));
  }
  return hits;
}
onDiskForbidden.push(...findDmg(ROOT));
check(onDiskForbidden.length === 0, 'Forbidden reference artifacts are absent from the working tree', onDiskForbidden);

// Proprietary product names / bundle identifiers from the clean-room audit.
const brandPatterns = [
  ['product name', /\bscreen[\s._-]*studio\b/i],
  ['document extension', /screenstudio(?:preset)?/i],
  ['bundle identifier', /timpler/i],
  ['reference helper name', /screen-studio-native/i],
];
for (const [label, regex] of brandPatterns) {
  // The scanner itself necessarily contains the detection regexes; every other file is scanned.
  scanText(`No proprietary ${label} strings in scanned text files`, regex, { allow: [/^scripts\/audit\.mjs$/] });
}

// ───────────────────────────── 2. local paths ─────────────────────────────

category('Hardcoded local paths', 'No developer-machine paths in code, tests, scripts, configs or docs.');

const localPathPatterns = [
  ['Windows user profile path', /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/i],
  ['workspace drive path', /\bD:[\\/]CursorFlow\b/i],
  ['macOS user home path', /\/Users\/[A-Za-z0-9._-]+\//],
  ['Linux user home path', /\/home\/[A-Za-z0-9._-]+\//],
  ['developer username', /\bAkash\b/i],
];
for (const [label, regex] of localPathPatterns) {
  scanText(`No hardcoded ${label}`, regex, { allow: [/^scripts\/audit\.mjs$/] });
}

// ───────────────────────────── 3. secrets & credentials ─────────────────────────────

category('Secrets & credentials', 'No API keys, tokens, private keys or environment files are present.');

const secretPatterns = [
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['GitHub fine-grained PAT', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['OpenAI/Anthropic API key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/],
  ['Stripe live/test key', /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['npm access token', /\bnpm_[A-Za-z0-9]{30,}\b/],
  ['generic assigned secret', /(?:api[_-]?key|client[_-]?secret|access[_-]?token|auth[_-]?token|password)\s*[:=]\s*['"`][A-Za-z0-9_\-./+]{20,}['"`]/i],
];
for (const [label, regex] of secretPatterns) {
  scanText(`No ${label} pattern`, regex);
}

const sensitiveExts = /\.(?:pem|key|p12|pfx|keystore|jks)$/i;
const sensitiveNames = /(^|\/)(?:\.env(?:\.[^/]+)?|id_rsa|id_ed25519|credentials\.json|secrets?\.(?:json|yml|yaml|toml))$/i;
const sensitiveFiles = files.filter((p) => sensitiveExts.test(p) || sensitiveNames.test(p));
check(sensitiveFiles.length === 0, 'No key stores, certificates, .env files or credential files are tracked', sensitiveFiles);

// ───────────────────────────── 4. repo hygiene / ignore rules ─────────────────────────────

category('Repository hygiene', 'Generated output, binaries, test videos and local artifacts stay out of git.');

const gitignore = existsSync(join(ROOT, '.gitignore')) ? readFileSync(join(ROOT, '.gitignore'), 'utf8') : '';
const ignoreLines = new Set(gitignore.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
const requiredIgnores = [
  'node_modules/', 'dist/', 'dist-electron/', 'release/', 'bin/', '*.dmg', '_rea_temp/',
  'docs/REA_INVENTORY.json', 'test_export.*', 'test_export_*', '*.cflow/', 'native/CursorTelemetry.exe',
  'test-results/', 'playwright-report/', '*.log',
];
const missingIgnores = requiredIgnores.filter((line) => !ignoreLines.has(line));
check(missingIgnores.length === 0, 'Required .gitignore patterns are present', missingIgnores);

if (hasGit) {
  const ignoreSamples = [
    'node_modules/react/index.js', 'dist/index.html', 'dist-electron/main.cjs', 'release/CursorFlow-Setup-1.0.0.exe',
    'bin/ffmpeg.exe', 'bin/ffmpeg', 'native/CursorTelemetry.exe', 'native/CursorTelemetry', 'test_export.mp4',
    'test_export.webm', 'test_export.gif', 'test_export_x264.mp4', 'Sample Demo.cflow/project.json', '_rea_temp/x', 'installer.dmg',
    'docs/REA_INVENTORY.json', 'faults-run.log', 'test-results/.last-run.json', '.cache/encoder.json',
  ];
  const notIgnored = ignoreSamples.filter((sample) => (
    spawnSync('git', ['check-ignore', '-q', '--no-index', sample], { cwd: ROOT }).status !== 0
  ));
  check(notIgnored.length === 0, 'git check-ignore confirms build output, binaries, test media and scratch files are ignored', notIgnored);

  const trackedJunk = trackedFiles.filter((p) => {
    const base = p.split('/').pop();
    if (/^(?:test_export[._][^/]+|.*\.cflow\/.*|.*\.log|.*\.dmg)$/i.test(p) || p.includes('/.cflow/') || p.endsWith('.cflow')) return true;
    if (/^(node_modules|dist|dist-electron|release|bin|\.cache|test-results|playwright-report)\//.test(p)) return true;
    if (/^native\/CursorTelemetry(\.exe)?$/.test(p)) return true;
    if (base === '.DS_Store' || base === 'Thumbs.db') return true;
    if (/\.(?:exe|dll|so|dylib|node|mp4|webm|mov|wav|zip|7z|asar)$/i.test(base)) return true;
    return false;
  });
  check(trackedJunk.length === 0, 'No binaries, build output, logs, test videos or .cflow bundles are tracked', trackedJunk);
} else {
  record(true, 'Git repository not initialized yet — tracked-file checks run against the working tree', []);
  const visibleJunk = files.filter((p) => (
    /^(?:test_export[._][^/]+|.*\.cflow\/.*|node_modules\/|dist\/|dist-electron\/|release\/|bin\/)/.test(p)
    || /(?:^|\/)\.DS_Store$/.test(p)
  ));
  check(visibleJunk.length === 0, 'Working tree contains no build output, binaries, test videos or .cflow bundles', visibleJunk);
}

// ───────────────────────────── 5. required open-source files & docs ─────────────────────────────

category('Open-source release files', 'Community docs, workflows, packaging config, icons and screenshots are present.');

const requiredFiles = [
  'README.md', 'LICENSE', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md',
  '.gitignore', 'electron-builder.yml', 'playwright.config.ts', 'vite.config.ts',
  'build/icon.svg', 'build/icon.ico', 'build/icon.png',
  'docs/screenshots/studio-editor.png', 'docs/screenshots/timeline-zoom.png', 'docs/screenshots/export-modal.png',
  '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md',
  '.github/workflows/ci.yml', '.github/workflows/release.yml',
  'e2e/studio.spec.ts', 'scripts/test_faults.mjs', 'scripts/audit.mjs', 'scripts/build_icon.mjs',
  'docs/PARITY_COVERAGE_REPORT.md', 'docs/PARITY_CHECKLIST.md', 'docs/REA_PARITY_MATRIX.md',
  'docs/REA_SPEC.md', 'docs/ARCHITECTURE.md',
];
const missingFiles = requiredFiles.filter((p) => !existsSync(join(ROOT, p)));
check(missingFiles.length === 0, 'All required documentation, workflow, icon and screenshot files exist', missingFiles);

const notIncluded = requiredFiles.filter((p) => !files.includes(p) && existsSync(join(ROOT, p)));
check(notIncluded.length === 0, 'Required release files are not excluded by .gitignore', notIncluded);

for (const shot of ['studio-editor.png', 'timeline-zoom.png', 'export-modal.png']) {
  const p = join(ROOT, 'docs', 'screenshots', shot);
  const ok = existsSync(p) && statSync(p).size > 50_000 && readFileSync(p).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  check(ok, `docs/screenshots/${shot} is a non-trivial PNG`, existsSync(p) ? [`${statSync(p).size} bytes`] : ['missing']);
}
for (const asset of ['build/icon.png', 'build/icon.ico']) {
  const p = join(ROOT, asset);
  const ok = existsSync(p) && statSync(p).size > 5000;
  check(ok, `${asset} exists and is non-empty`, existsSync(p) ? [`${statSync(p).size} bytes`] : ['missing']);
}

const readme = existsSync(join(ROOT, 'README.md')) ? readFileSync(join(ROOT, 'README.md'), 'utf8') : '';
check(/img\.shields\.io\/badge\/license-MIT|License:\s*MIT/i.test(readme), 'README has an MIT license badge');
check(/```mermaid\b/.test(readme), 'README contains a Mermaid architecture diagram');
const shotRefs = ['docs/screenshots/studio-editor.png', 'docs/screenshots/timeline-zoom.png', 'docs/screenshots/export-modal.png'];
check(shotRefs.every((s) => readme.includes(s)), 'README embeds all three documentation screenshots', shotRefs.filter((s) => !readme.includes(s)));
const readmeCommands = ['npm test', 'npm run test:e2e', 'npm run test:faults', 'npm run dist:win', 'npm run audit'];
check(readmeCommands.every((c) => readme.includes(c)), 'README documents the full verification/packaging command set', readmeCommands.filter((c) => !readme.includes(c)));

const license = existsSync(join(ROOT, 'LICENSE')) ? readFileSync(join(ROOT, 'LICENSE'), 'utf8') : '';
check(/^MIT License/.test(license) && /Copyright \(c\) \d{4} CursorFlow Contributors/.test(license) && /THE SOFTWARE IS PROVIDED "AS IS"/.test(license), 'LICENSE is a complete MIT license');

const ci = existsSync(join(ROOT, '.github/workflows/ci.yml')) ? readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8') : '';
check(/windows-latest/.test(ci) && /ubuntu-latest/.test(ci) && /npm ci/.test(ci) && /npm test/.test(ci) && /npm run build/.test(ci), 'CI workflow covers npm ci/test/build on windows-latest + ubuntu-latest');
const release = existsSync(join(ROOT, '.github/workflows/release.yml')) ? readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf8') : '';
check(/v\*\.\*\.\*/.test(release) && /release/i.test(release) && /dist:win|electron-builder --win/.test(release) && /dist:linux|electron-builder --linux/.test(release), 'Release workflow builds Windows + Linux artifacts for v*.*.* tags and publishes a GitHub Release');

// ───────────────────────────── report ─────────────────────────────

let failures = 0;
let checks = 0;
console.log('\nCursorFlow open-source hygiene & clean-room audit');
console.log(`Scope: ${files.length} files (${textFiles.length} text files scanned)${hasGit ? ' — git-aware' : ' — working tree (no .git yet)'}\n`);
for (const cat of results) {
  const bad = cat.checks.filter((c) => !c.ok).length;
  checks += cat.checks.length;
  failures += bad;
  console.log(`${bad === 0 ? 'PASS' : 'FAIL'}  ${cat.name} — ${cat.description}`);
  for (const c of cat.checks) {
    console.log(`      ${c.ok ? '✓' : '✗'} ${c.label}`);
    if (!c.ok) for (const d of c.details.slice(0, 20)) console.log(`          ${d}`);
    if (!c.ok && c.details.length > 20) console.log(`          … and ${c.details.length - 20} more`);
  }
  console.log('');
}
console.log(`Audit summary: ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}.`);
if (failures) process.exit(1);
console.log('[audit] PASS — repository is clean for open-source publication');
