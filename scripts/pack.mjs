#!/usr/bin/env node
// Build a Chrome Web Store submission ZIP in dist/kirikae-v<version>.zip.
// - Strips "key" from manifest.json (required for Chrome Web Store uploads)
// - Includes only runtime extension files (no tests, docs, or dev configs)
// - Validates manifest constraints and locale string length limits

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'dist');

const RUNTIME_FILES = ['background.js', 'content.js', 'ui.js', 'picker.html', 'picker.js', 'LICENSE'];
const RUNTIME_DIRS = ['_locales', 'icons'];

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function copyFilteredDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredDir(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

function validateManifest(manifest, pkg) {
  if (manifest.manifest_version !== 3) {
    fail(`Expected manifest_version 3, got ${manifest.manifest_version}`);
  }
  if (!manifest.version || !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
    fail(`Invalid manifest version: ${manifest.version}`);
  }
  if (pkg.version && manifest.version !== pkg.version) {
    fail(`Version mismatch: manifest.json (${manifest.version}) !== package.json (${pkg.version})`);
  }

  // Verify referenced files exist
  const referenced = [];
  if (manifest.background?.service_worker) referenced.push(manifest.background.service_worker);
  for (const cs of manifest.content_scripts || []) {
    for (const f of cs.js || []) referenced.push(f);
    for (const f of cs.css || []) referenced.push(f);
  }
  for (const iconPath of Object.values(manifest.icons || {})) {
    referenced.push(iconPath);
  }
  for (const rel of referenced) {
    if (!fs.existsSync(path.join(ROOT, rel))) {
      fail(`Manifest references missing file: ${rel}`);
    }
  }

  // Validate locale files & CWS length limits (name <= 75, description <= 132)
  const localesDir = path.join(ROOT, '_locales');
  if (manifest.default_locale) {
    const defaultMessages = path.join(localesDir, manifest.default_locale, 'messages.json');
    if (!fs.existsSync(defaultMessages)) {
      fail(`Missing default_locale messages: ${defaultMessages}`);
    }
  }
  if (fs.existsSync(localesDir)) {
    for (const locale of fs.readdirSync(localesDir)) {
      if (locale.startsWith('.')) continue;
      const msgPath = path.join(localesDir, locale, 'messages.json');
      if (!fs.existsSync(msgPath)) continue;
      const messages = readJson(msgPath);
      const name = messages.extName?.message || '';
      const desc = messages.extDescription?.message || '';
      if (name.length > 75) fail(`_locales/${locale}: extName exceeds 75 chars (${name.length})`);
      if (desc.length > 132) fail(`_locales/${locale}: extDescription exceeds 132 chars (${desc.length})`);
    }
  }
}

const pkg = readJson(path.join(ROOT, 'package.json'));
const manifest = readJson(path.join(ROOT, 'manifest.json'));
validateManifest(manifest, pkg);

// Strip "key" so Chrome Web Store accepts the package
const { key: _removedKey, ...storeManifest } = manifest;
if ('key' in storeManifest) {
  fail('Failed to remove "key" from manifest.json');
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kirikae-pack-'));
try {
  fs.writeFileSync(
    path.join(stageDir, 'manifest.json'),
    JSON.stringify(storeManifest, null, 2) + '\n',
    'utf8'
  );

  for (const file of RUNTIME_FILES) {
    const src = path.join(ROOT, file);
    if (!fs.existsSync(src)) fail(`Missing runtime file: ${file}`);
    fs.copyFileSync(src, path.join(stageDir, file));
  }

  for (const dir of RUNTIME_DIRS) {
    const src = path.join(ROOT, dir);
    if (!fs.existsSync(src)) fail(`Missing runtime directory: ${dir}`);
    copyFilteredDir(src, path.join(stageDir, dir));
  }

  fs.mkdirSync(DIST_DIR, { recursive: true });
  const zipName = `kirikae-v${manifest.version}.zip`;
  const zipPath = path.join(DIST_DIR, zipName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: stageDir, stdio: 'inherit' });

  // Verify the built ZIP
  const packagedManifest = JSON.parse(
    execFileSync('unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' })
  );
  if ('key' in packagedManifest) {
    fail('Packaged manifest.json still contains "key"');
  }

  const list = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .filter((line) => !line.endsWith('/'))
    .sort();
  const sizeKb = (fs.statSync(zipPath).size / 1024).toFixed(1);

  console.log(`Built ${path.relative(ROOT, zipPath)} (${sizeKb} KB, ${list.length} files)`);
  console.log('Removed "key" from packaged manifest.json.');
  for (const f of list) console.log(`  - ${f}`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
