import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const htmlFileName = `hjsy-灰烬狩域-v${version}.html`;
const distDir = path.join(root, 'dist');
const singleDir = path.join(root, 'single');
const zipPath = path.join(root, 'hjsy-main-hunt.zip');

console.log('1) Typechecking TypeScript...');
execSync('npx tsc --noEmit', { stdio: 'inherit', cwd: root });

console.log('2) Building optimized ES2019 / Safari 13.4 web bundle...');
fs.rmSync(distDir, { recursive: true, force: true });
fs.rmSync(singleDir, { recursive: true, force: true });
execSync('npx vite build', { stdio: 'inherit', cwd: root });

const assetsDir = path.join(distDir, 'assets');
const assetFiles = fs.readdirSync(assetsDir);
const jsFile = assetFiles.find((f) => f.endsWith('.js'));
const cssFile = assetFiles.find((f) => f.endsWith('.css'));

if (!jsFile) {
  throw new Error('Build failed: JS bundle not found in dist/assets');
}

const jsFullPath = path.join(assetsDir, jsFile);
let jsCode = fs.readFileSync(jsFullPath, 'utf8');

// Ensure classic IIFE wrapper so both http(s):// and file:// / WebView work without module CORS issues
if (jsCode.indexOf('Object.hasOwn(') !== -1) {
  jsCode = jsCode.split('Object.hasOwn(').join('Object.prototype.hasOwnProperty.call(');
}
const wrappedJs = '(function(){"use strict";\n' + jsCode.trim() + '\n})();\n';
const cssCode = cssFile ? fs.readFileSync(path.join(assetsDir, cssFile), 'utf8') : '';

console.log(`3) Inlining all CSS & JS into single standalone dist/${htmlFileName}...`);
const safeInlineJs = wrappedJs.replace(/<\/script/gi, '<\\/script');
const safeInlineCss = cssCode.replace(/<\/style/gi, '<\\/style');

const singleHtml = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN">',
  '<head>',
  '  <meta charset="UTF-8" />',
  '  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0, user-scalable=no, viewport-fit=cover" />',
  '  <meta name="apple-mobile-web-app-capable" content="yes" />',
  '  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '  <meta name="mobile-web-app-capable" content="yes" />',
  '  <meta name="screen-orientation" content="landscape" />',
  '  <meta name="x5-orientation" content="landscape" />',
  '  <meta name="x5-fullscreen" content="true" />',
  '  <link rel="icon" href="data:," />',
  `  <title>灰烬狩域 v${version} · Ashen Hunting Grounds</title>`,
  '  <style>',
  safeInlineCss,
  '  </style>',
  '</head>',
  '<body>',
  '  <div id="app"></div>',
  '  <script>',
  safeInlineJs,
  '  </script>',
  '</body>',
  '</html>',
  '',
].join('\n');

fs.rmSync(assetsDir, { recursive: true, force: true });
fs.rmSync(path.join(distDir, 'index.html'), { force: true });
const distHtmlPath = path.join(distDir, htmlFileName);
fs.writeFileSync(distHtmlPath, singleHtml, 'utf8');

console.log('4) Packaging hjsy-main-hunt.zip (< 8MB target)...');
fs.rmSync(zipPath, { force: true });
execSync(`cd "${distDir}" && zip -r -9 -q "${zipPath}" .`, { stdio: 'inherit' });

const zipBytes = fs.statSync(zipPath).size;
const singleBytes = fs.statSync(distHtmlPath).size;
console.log(
  `   -> dist/${htmlFileName} : ${(singleBytes / 1024 / 1024).toFixed(2)} MB (${singleBytes} bytes, 100% single-file!)`
);
console.log(
  `   -> hjsy-main-hunt.zip: ${(zipBytes / 1024 / 1024).toFixed(2)} MB (${zipBytes} bytes)`
);

console.log('5) Running static browser compatibility & security audit...');
execSync('node scripts/audit-compliance.mjs', { stdio: 'inherit', cwd: root });
