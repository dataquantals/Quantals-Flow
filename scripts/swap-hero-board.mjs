#!/usr/bin/env node
/**
 * Swap the NexusFlow-branded board screenshot for a QuantalFlow one.
 *
 *   node scripts/swap-hero-board.mjs --source "C:\path\to\new-board.png" [--width 1600] [--dry-run]
 *
 * What it does:
 *   1. backs up the current hero-board.* into assets/img/legacy-nexusflow/
 *   2. animated .gif  -> copied as assets/img/hero-board.gif
 *      anything else  -> resized progressive JPEG: assets/img/hero-board.jpg
 *   3. repoints the MEDIA_SLOT in src/pages/home.html at the new file
 *   4. runs the build so index.html + public/ pick it up with a fresh ?v= hash
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const get = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i === -1 ? fallback : args[i + 1];
};
const source = get('--source');
const width = get('--width', '1600');
const dryRun = args.includes('--dry-run');

if (!source) {
  console.error('usage: node scripts/swap-hero-board.mjs --source <image> [--width 1600] [--dry-run]');
  process.exit(1);
}
if (!fs.existsSync(source)) {
  console.error(`source not found: ${source}`);
  process.exit(1);
}

const imgDir = path.join(root, 'assets', 'img');
const backupDir = path.join(imgDir, 'legacy-nexusflow');
const isGif = path.extname(source).toLowerCase() === '.gif';
const targetName = isGif ? 'hero-board.gif' : 'hero-board.jpg';
const target = path.join(imgDir, targetName);
const webSrc = `/assets/img/${targetName}`;

console.log(`source    : ${source}`);
console.log(`target    : ${target}`);
console.log(`mode      : ${isGif ? 'animated GIF (copied)' : `progressive JPEG @ ${width}px wide`}`);

if (dryRun) {
  console.log('\n[dry run] no files written');
  process.exit(0);
}

// 1. back up whatever is there now (the NexusFlow art)
fs.mkdirSync(backupDir, { recursive: true });
for (const stale of ['hero-board.jpg', 'hero-board.gif']) {
  const from = path.join(imgDir, stale);
  if (fs.existsSync(from) && path.basename(from) !== targetName) {
    const to = path.join(backupDir, stale);
    fs.copyFileSync(from, to);
    console.log(`backed up ${stale} -> legacy-nexusflow/${stale}`);
  }
}
const previous = path.join(backupDir, path.basename(target));
if (fs.existsSync(target)) {
  fs.copyFileSync(target, previous);
  console.log(`backed up ${path.basename(target)} -> legacy-nexusflow/${path.basename(target)}`);
}

// 2. write the new asset
if (isGif) {
  fs.copyFileSync(source, target);
  console.log('copied gif');
} else {
  execFileSync('python', [path.join(root, 'scripts', 'img_prep.py'), source, target, width], {
    stdio: 'inherit'
  });
}

// 3. repoint the MEDIA_SLOT (index.html is generated, so only the source matters)
const homePath = path.join(root, 'src', 'pages', 'home.html');
const before = fs.readFileSync(homePath, 'utf8');
const after = before.replace(
  /(<!--\s*MEDIA_SLOT\s+src=")\/assets\/img\/hero-board\.[a-z]+(")/,
  `$1${webSrc}$2`
);
if (after === before) {
  console.warn('WARN: no MEDIA_SLOT for hero-board.* found in src/pages/home.html — check by hand');
} else {
  fs.writeFileSync(homePath, after);
  console.log(`repointed MEDIA_SLOT -> ${webSrc}`);
}

// 4. rebuild route tree + public/
execFileSync('node', [path.join(root, 'src', 'tools', 'build.js')], { stdio: 'inherit', cwd: root });
const built = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/hero-board\.[a-z]+\?v=[0-9a-f]{8}/);
console.log(built ? `\nbuilt with: ${built[0]}` : '\nWARN: built index.html does not reference a versioned hero-board asset');
