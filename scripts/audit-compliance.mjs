import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];

function checkTextFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing build artifact: ${label} (${filePath})`);
    return;
  }
  const content = fs.readFileSync(filePath, 'utf8');

  const rules = [
    {
      name: 'Browser Compat (iOS Safari < 15.4): Object.hasOwn()',
      regex: /Object\.hasOwn\s*\(/g,
    },
    {
      name: 'Browser Compat (iOS Safari < 14.0): replaceChildren()',
      regex: /\.replaceChildren\s*\(/g,
    },
    {
      name: 'Browser Compat (iOS Safari < 15.4): structuredClone()',
      regex: /\bstructuredClone\s*\(/g,
    },
    {
      name: 'Browser Compat (iOS Safari < 15.4): randomUUID()',
      regex: /\brandomUUID\s*\(/g,
    },
    {
      name: 'XSS Check: insertAdjacentHTML',
      regex: /\.insertAdjacentHTML\s*\(/g,
    },
    {
      name: 'XSS Check: innerHTML assignment/access',
      regex: /\.innerHTML\b/g,
    },
    {
      name: 'XSS Check: outerHTML assignment/access',
      regex: /\.outerHTML\b/g,
    },
    {
      name: 'XSS Check: document.write',
      regex: /document\.write\s*\(/g,
    },
    {
      name: 'Dynamic Code Check: eval()',
      regex: /\beval\s*\(/g,
    },
    {
      name: 'Dynamic Code Check: new Function()',
      regex: /new\s+Function\s*\(/g,
    },
  ];

  for (const rule of rules) {
    const matches = content.match(rule.regex);
    if (matches && matches.length > 0) {
      errors.push(`[${label}] Failed ${rule.name} (${matches.length} occurrence(s))`);
    }
  }

  if (filePath.endsWith('.html')) {
    // Check inline event attributes on HTML tags (outside <script> and <style>)
    const htmlOnly = content
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '');
    const inlineEventMatch = htmlOnly.match(/\son[a-z]+\s*=/gi);
    if (inlineEventMatch && inlineEventMatch.length > 0) {
      errors.push(
        `[${label}] Failed Inline Event Check: found ${inlineEventMatch.join(', ')}`
      );
    }
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const expectedHtmlName = `hjsy-灰烬狩域-v${pkg.version || '1.0.0'}.html`;
const distHtml = path.join(root, 'dist', expectedHtmlName);
const zipPath = path.join(root, 'hjsy-main-hunt.zip');
const iconPath = path.join(root, 'icon.jpg');

checkTextFile(distHtml, `dist/${expectedHtmlName}`);

const distEntries = fs.existsSync(path.join(root, 'dist'))
  ? fs.readdirSync(path.join(root, 'dist'))
  : [];
if (distEntries.length !== 1 || distEntries[0] !== expectedHtmlName) {
  errors.push(
    `dist/ must contain only single-file ${expectedHtmlName}, found: ${distEntries.join(', ')}`
  );
}

if (fs.existsSync(zipPath)) {
  const zipSize = fs.statSync(zipPath).size;
  const maxZip = 8 * 1024 * 1024;
  if (zipSize >= maxZip) {
    errors.push(`ZIP size ${(zipSize / 1024 / 1024).toFixed(2)} MB exceeds 8 MB limit!`);
  }
} else {
  errors.push('Missing hjsy-main-hunt.zip');
}

if (fs.existsSync(iconPath)) {
  const iconSize = fs.statSync(iconPath).size;
  const maxIcon = 2 * 1024 * 1024;
  const header = fs.readFileSync(iconPath).subarray(0, 3);
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  if (!isJpeg) {
    errors.push('icon.jpg does not have valid JPEG magic bytes (FF D8 FF)');
  }
  if (iconSize >= maxIcon) {
    errors.push(`icon.jpg size ${(iconSize / 1024 / 1024).toFixed(2)} MB exceeds 2 MB limit!`);
  }
}

if (errors.length > 0) {
  console.error('❌ Audit Compliance FAILED:');
  for (const e of errors) console.error('   -', e);
  process.exit(1);
} else {
  console.log('✅ Audit Compliance PASSED: Safari 13.4+, Zero XSS/Eval/Inline-Events, Size < 8MB!');
}
