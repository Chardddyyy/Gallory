'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let esbuild = null;
try { esbuild = require('esbuild'); } catch {}

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
let errors = 0;

function fail(msg) {
  console.error(`  [FAIL] ${msg}`);
  errors += 1;
}

function walkJs(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

// 1. JS syntax checks
const jsFiles = [
  path.join(ROOT, 'server.js'),
  path.join(PUBLIC, 'app.js'),
  path.join(PUBLIC, 'sw.js'),
  ...walkJs(path.join(ROOT, 'src')),
  ...walkJs(path.join(PUBLIC, 'js')),
  ...walkJs(path.join(ROOT, 'electron')),
  ...walkJs(path.join(ROOT, 'scripts'))
].filter((f) => fs.existsSync(f));

for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`Syntax error in ${path.relative(ROOT, file)}:\n${err.stderr.toString().trim()}`);
  }
}

// 2. Minification & JSON checks
if (esbuild) {
  for (const rel of ['app.js', 'sw.js', ...walkJs(path.join(PUBLIC, 'js')).map((f) => path.relative(PUBLIC, f))]) {
    try {
      esbuild.transformSync(fs.readFileSync(path.join(PUBLIC, rel), 'utf8'), { loader: 'js', minify: true });
    } catch (err) {
      fail(`JS minify error in public/${rel}: ${err.message}`);
    }
  }
  try {
    esbuild.transformSync(fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8'), { loader: 'css', minify: true });
  } catch (err) {
    fail(`CSS minify error in public/styles.css: ${err.message}`);
  }
}
for (const [label, full] of [['public/manifest.json', path.join(PUBLIC, 'manifest.json')], ['package.json', path.join(ROOT, 'package.json')]]) {
  try { JSON.parse(fs.readFileSync(full, 'utf8')); }
  catch (err) { fail(`Invalid JSON in ${label}: ${err.message}`); }
}

// 3. Frontend HTML <-> js/<page>.js <-> app.js exports cross-check
const appJs = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
const exportBlock = appJs.match(/global\.Gallory\s*=\s*\{([\s\S]*?)\};/)?.[1] || '';
const exported = new Set([...exportBlock.matchAll(/([a-zA-Z0-9_]+)\s*(?::|\(|,|$)/gm)].map((m) => m[1]));

for (const page of ['index', 'login', 'customer', 'admin', 'superadmin']) {
  const html = fs.readFileSync(path.join(PUBLIC, `${page}.html`), 'utf8');
  const scriptPath = path.join(PUBLIC, 'js', `${page}.js`);
  const code = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, 'utf8') : '';
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  const seenIds = new Set();
  for (const m of code.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (!seenIds.has(m[1]) && !ids.has(m[1]) && !code.includes(`id="${m[1]}"`)) {
      seenIds.add(m[1]);
      fail(`public/js/${page}.js references missing #${m[1]} in public/${page}.html`);
    }
  }

  const seenG = new Set();
  for (const m of code.matchAll(/\bG\.([a-zA-Z0-9_]+)\b/g)) {
    if (!seenG.has(m[1]) && !exported.has(m[1])) {
      seenG.add(m[1]);
      fail(`public/js/${page}.js calls G.${m[1]}, which is not exported by public/app.js`);
    }
  }

  for (const m of html.matchAll(/\bsrc="(images\/[^"]+)"/g)) {
    if (!fs.existsSync(path.join(PUBLIC, m[1]))) fail(`public/${page}.html references missing image ${m[1]}`);
  }
  for (const m of html.matchAll(/\bhref="([a-zA-Z0-9._/-]+)(?:#[^"]*)?(?:\?[^"]*)?"/g)) {
    const target = m[1];
    if (target.startsWith('http') || target.startsWith('/') || target.startsWith('mailto:')) continue;
    if (!fs.existsSync(path.join(PUBLIC, target))) fail(`public/${page}.html has broken link ${target}`);
  }
}

// 4. API route cross-check (app.js -> src/routes/*.js)
const routeSrc = walkJs(path.join(ROOT, 'src', 'routes')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
for (const m of appJs.matchAll(/api\(\s*['"`](\/api\/[^'"`?$]+)/g)) {
  const base = m[1].replace(/\/$/, '');
  if (!routeSrc.includes(base)) fail(`app.js calls ${m[1]}, not found in src/routes/*.js`);
}

if (errors === 0) {
  console.log(`All checks passed (${jsFiles.length} JS files, 5 pages, CSS, JSON, routes).`);
} else {
  console.error(`\nCheck failed with ${errors} error(s).`);
  process.exit(1);
}
