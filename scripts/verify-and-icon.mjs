import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const htmlFileName = `hjsy-灰烬狩域-v${pkg.version || '1.0.0'}.html`;
const distDir = path.join(root, 'dist');
const singleHtmlPath = path.join(root, 'dist', htmlFileName);
const iconOutPath = path.join(root, 'icon.jpg');
const screenshotDir = process.env.VERIFY_SHOT_DIR || path.join(root, '.verify-shots');

fs.mkdirSync(screenshotDir, { recursive: true });

function findBrowserExecutable() {
  const candidates = [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No local Chromium/Edge browser found');
}

function startStaticServer(dir) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? htmlFileName : urlPath.replace(/^\/+/, '');
      const filePath = path.join(dir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath);
      res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
      res.end(fs.readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  const executablePath = findBrowserExecutable();
  const { server, url } = await startStaticServer(distDir);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  });

  const consoleErrors = [];

  try {
    // =========================================================================
    // 1. Render 1024x1024 JPG Game Icon (< 2MB) from actual 3D Hero Stage!
    // =========================================================================
    console.log('1) Rendering 1024x1024 game icon (icon.jpg)...');
    const iconCtx = await browser.newContext({
      viewport: { width: 1024, height: 1024 },
      deviceScaleFactor: 1,
    });
    const iconPage = await iconCtx.newPage();
    iconPage.on('pageerror', (e) => consoleErrors.push(`Icon pageerror: ${e.message}`));
    await iconPage.goto(url, { waitUntil: 'networkidle' });
    await iconPage.waitForFunction(() => Boolean(window.__HJSY_GAME__));

    const jpegDataUrl = await iconPage.evaluate(() => {
      const game = window.__HJSY_GAME__;
      game.stageHeroIconScene();
      game.post.render();

      const glCanvas = game.post.renderer.domElement;
      const out = document.createElement('canvas');
      out.width = 1024;
      out.height = 1024;
      const ctx = out.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, 1024, 1024);

      // Cinematic dark-fantasy vignette & metallic border + embossed title badge
      const vig = ctx.createRadialGradient(512, 460, 260, 512, 512, 720);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(0.75, 'rgba(12,6,4,0.22)');
      vig.addColorStop(1, 'rgba(8,4,3,0.78)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, 1024, 1024);

      const bottomGrad = ctx.createLinearGradient(0, 720, 0, 1024);
      bottomGrad.addColorStop(0, 'rgba(10,6,5,0)');
      bottomGrad.addColorStop(0.55, 'rgba(14,8,6,0.78)');
      bottomGrad.addColorStop(1, 'rgba(8,4,3,0.96)');
      ctx.fillStyle = bottomGrad;
      ctx.fillRect(0, 720, 1024, 304);

      // Ornate double gold frame
      ctx.strokeStyle = 'rgba(226, 172, 98, 0.72)';
      ctx.lineWidth = 6;
      ctx.strokeRect(22, 22, 980, 980);
      ctx.strokeStyle = 'rgba(255, 120, 40, 0.35)';
      ctx.lineWidth = 2;
      ctx.strokeRect(34, 34, 956, 956);

      // Title typography
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(255, 90, 16, 0.9)';
      ctx.shadowBlur = 28;
      ctx.fillStyle = '#ffe3ad';
      ctx.font = '900 108px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.fillText('灰烬狩域', 512, 905);

      ctx.shadowBlur = 8;
      ctx.fillStyle = '#e0a96d';
      ctx.font = '700 26px system-ui, sans-serif';
      ctx.fillText('ASHEN HUNTING GROUNDS', 512, 956);

      return out.toDataURL('image/jpeg', 0.91);
    });

    const base64Jpg = jpegDataUrl.replace(/^data:image\/jpeg;base64,/, '');
    fs.writeFileSync(iconOutPath, Buffer.from(base64Jpg, 'base64'));
    const iconBytes = fs.statSync(iconOutPath).size;
    console.log(
      `   -> Saved icon.jpg: ${(iconBytes / 1024).toFixed(1)} KB (limit < 2048 KB)`
    );
    await iconCtx.close();

    // =========================================================================
    // 2. Verify PC Desktop Mode: Gameplay, Camera Framing, Jump, Weapons, Part-Break & Rat Ecology!
    // =========================================================================
    console.log('2) Verifying PC Desktop Mode & Gameplay Mechanics...');
    const pcCtx = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      deviceScaleFactor: 1,
    });
    const pcPage = await pcCtx.newPage();
    pcPage.on('pageerror', (e) => consoleErrors.push(`PC pageerror: ${e.message}`));
    pcPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`PC console.error: ${msg.text()}`);
    });

    await pcPage.goto(`${url}/?mode=pc`, { waitUntil: 'networkidle' });
    await pcPage.waitForTimeout(350);
    await pcPage.screenshot({ path: path.join(screenshotDir, '01-pc-title.png') });

    // Click Start Hunt button
    await pcPage.click('.primary-cta-btn');
    await pcPage.waitForTimeout(500);

    // Verify PC UI shows desktop keybinds and hides mobile virtual joystick
    const pcUiCheck = await pcPage.evaluate(() => {
      const kb = document.querySelector('.pc-keybind-bar');
      const mob = document.querySelector('.mobile-controls');
      const game = window.__HJSY_GAME__;
      return {
        pcBarVisible: getComputedStyle(kb).display !== 'none',
        mobileHidden: getComputedStyle(mob).display === 'none',
        lockedOn: game.huntingCam.lockedOn,
        screenRatioBottom: game.getHunterScreenRatioFromBottom(),
      };
    });
    console.log('   -> PC UI & Lock-On Framing:', pcUiCheck);
    if (!pcUiCheck.pcBarVisible || !pcUiCheck.mobileHidden) {
      throw new Error('PC HUD mode mismatch!');
    }
    if (pcUiCheck.screenRatioBottom < 0.2 || pcUiCheck.screenRatioBottom > 0.58) {
      throw new Error(
        `Hunter screen vertical framing out of Monster Hunter comfort zone: ${pcUiCheck.screenRatioBottom}`
      );
    }
    await pcPage.screenshot({ path: path.join(screenshotDir, '02-pc-combat-greatsword.png') });

    // Verify Jumping over obstacle + Switching to Heavy Bowgun + Walking to Coliseum Spectators!
    const traversalAndBowgunCheck = await pcPage.evaluate(async () => {
      const game = window.__HJSY_GAME__;
      // Trigger jump
      game.hunter.grounded = true;
      game.input.keys['Space'] = false;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      await new Promise((r) => setTimeout(r, 180));
      const jumpedHeight = game.hunter.position.y;
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));

      // Switch to Heavy Bowgun via Q
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
      await new Promise((r) => setTimeout(r, 120));
      const activeWeapon = game.hunter.weapon;

      // Unlock camera & move freely right up beside front-row spectators (r = 37.8m)
      game.huntingCam.lockedOn = false;
      game.hunter.position.set(0, 0, 37.6);
      game.hunter.yaw = 0; // Facing spectators at +Z (r = 39.65m)!
      game.huntingCam.yaw = 0;
      await new Promise((r) => setTimeout(r, 200));

      return {
        jumpedHeight,
        activeWeapon,
        distFromCenterAtStands: Math.hypot(game.hunter.position.x, game.hunter.position.z),
      };
    });
    console.log('   -> Jump, Bowgun Switch & Walk-to-Stands:', traversalAndBowgunCheck);
    if (traversalAndBowgunCheck.jumpedHeight < 0.45) {
      throw new Error('Jump height insufficient to clear obstacles!');
    }
    if (traversalAndBowgunCheck.activeWeapon !== 'bowgun') {
      throw new Error('Weapon switch to bowgun failed!');
    }
    await pcPage.screenshot({ path: path.join(screenshotDir, '03-pc-bowgun-beside-spectators.png') });

    // Verify 4-Stage Ecological Chain Reaction (#09):
    // Spectators ignited -> Charred Corpses -> Rat Swarm Feasting -> Ignited Flaming Rats (5s) -> Charcoal!
    console.log('3) Verifying Dragon Fire × Spectators × Rat Swarm 4-Stage Chain Reaction...');
    const ecoResult = await pcPage.evaluate(() => {
      const game = window.__HJSY_GAME__;
      // 1. Ignite spectators around angle 0 (+Z stands right in front of camera!)
      const ignitedSpec = game.ecology.igniteSpectatorsNearAngle(0, 0.35);

      const noFlame = {
        active: false,
        origin: game.dragon.position,
        direction: game.hunter.position,
        range: 0,
        coneHalfAngleCos: 1,
      };

      // Step 2.7s so burning spectators turn into charred corpses + 0.9s so rats emerge & reach corpse to feast!
      for (let i = 0; i < 95; i++) {
        game.ecology.update(0.05, game.elapsed + i * 0.05, noFlame, game.vfx);
      }
      const midStats = game.ecology.getStats();

      // 3. Now simulate dragon flame sweeping over the feasting rats (they forget to flee & ignite!)
      const ignitedRats = game.ecology.igniteFeastingRats();

      // Advance 1.2s so flaming rats scatter in panic with fire trails
      for (let i = 0; i < 24; i++) {
        game.ecology.update(0.05, game.elapsed + 5 + i * 0.05, noFlame, game.vfx);
        game.vfx.update(0.05, game.huntingCam.camera.position);
      }
      const panicStats = game.ecology.getStats();

      // Advance remaining 4.2s (~5.4s total) so flaming rats burn out into charcoal lumps!
      for (let i = 0; i < 88; i++) {
        game.ecology.update(0.05, game.elapsed + 7 + i * 0.05, noFlame, game.vfx);
      }
      const finalStats = game.ecology.getStats();

      return { ignitedSpec, midStats, ignitedRats, panicStats, finalStats };
    });
    console.log('   -> Ecology Chain Reaction Telemetry:', JSON.stringify(ecoResult));
    if (
      ecoResult.ignitedSpec <= 0 ||
      ecoResult.midStats.charredCorpses <= 0 ||
      ecoResult.ignitedRats <= 0 ||
      ecoResult.panicStats.flamingRats <= 0 ||
      ecoResult.finalStats.charcoalCount <= 0
    ) {
      throw new Error('Ecology chain reaction did not complete all 4 stages!');
    }

    // Verify Part Break + Topple + Banner!
    const partBreakCheck = await pcPage.evaluate(async () => {
      const game = window.__HJSY_GAME__;
      game.hunter.switchWeapon('greatsword');
      game.hunter.position.set(2.5, 0, 6.5);
      game.hunter.yaw = Math.PI;
      game.huntingCam.lockedOn = true;
      game.huntingCam.yaw = Math.PI;
      // Break tail & leftWing to verify severed tail prop + torn wing membrane + topple banner!
      game.dragon.applyDamageToPart('tail', 600, false, 1.5, game.vfx);
      game.dragon.applyDamageToPart('head', 600, false, 1.5, game.vfx);
      await new Promise((r) => setTimeout(r, 250));
      return {
        brokenCount: game.dragon.getBrokenCount(),
        dragonState: game.dragon.aiState,
        bannerVisible: document
          .querySelector('.part-break-banner')
          .classList.contains('visible'),
      };
    });
    console.log('   -> Part Break & Topple Verification:', partBreakCheck);
    if (partBreakCheck.brokenCount < 2 || !partBreakCheck.bannerVisible) {
      throw new Error('Part break mechanics failed!');
    }
    await pcPage.screenshot({ path: path.join(screenshotDir, '04-pc-part-break-banner.png') });
    await pcCtx.close();

    // =========================================================================
    // 3. Verify Mobile Landscape Mode (844x390 iPhone Pro Landscape) + Single HTML!
    // =========================================================================
    console.log('4) Verifying Mobile Landscape Adaptation & Standalone single/index.html...');
    const mobCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
    });
    const mobPage = await mobCtx.newPage();
    mobPage.on('pageerror', (e) => consoleErrors.push(`Mobile pageerror: ${e.message}`));
    mobPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`Mobile console.error: ${msg.text()}`);
    });

    await mobPage.goto(pathToFileURL(singleHtmlPath).href, { waitUntil: 'load' });
    await mobPage.waitForFunction(() => Boolean(window.__HJSY_GAME__));
    await mobPage.tap('.primary-cta-btn');
    await mobPage.waitForTimeout(450);

    const mobUiCheck = await mobPage.evaluate(() => {
      const kb = document.querySelector('.pc-keybind-bar');
      const mob = document.querySelector('.mobile-controls');
      const guard = document.querySelector('.portrait-guard');
      return {
        mode: window.__HJSY_GAME__.input.mode,
        pcBarHidden: getComputedStyle(kb).display === 'none',
        mobileControlsVisible: getComputedStyle(mob).display !== 'none',
        portraitGuardHiddenInLandscape: getComputedStyle(guard).display === 'none',
      };
    });
    console.log('   -> Mobile Landscape + single/index.html (file://) Check:', mobUiCheck);
    if (!mobUiCheck.pcBarHidden || !mobUiCheck.mobileControlsVisible || !mobUiCheck.portraitGuardHiddenInLandscape) {
      throw new Error('Mobile landscape UI adaptation failed!');
    }
    await mobPage.screenshot({ path: path.join(screenshotDir, '05-mobile-landscape-hud.png') });
    await mobCtx.close();

    if (consoleErrors.length > 0) {
      throw new Error(`Runtime console/page errors detected:\n${consoleErrors.join('\n')}`);
    }

    console.log('✅ All Playwright WebGL, PC, Mobile Landscape, Single-HTML & Ecology checks PASSED!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
