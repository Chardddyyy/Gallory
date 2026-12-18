'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const WWW = path.join(ROOT, 'www');
const SKIP_DIRS = new Set(['proofs', 'cards']);

function copyDir(src, dest, rel = '') {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      if (rel === 'images' && SKIP_DIRS.has(entry.name)) continue;
      copyDir(s, d, nextRel);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

fs.rmSync(WWW, { recursive: true, force: true });
copyDir(PUBLIC, WWW);
console.log(`Prepared web bundle in ${WWW}`);
