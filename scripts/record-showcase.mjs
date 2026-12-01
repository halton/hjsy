import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const htmlFileName = `hjsy-灰烬狩域-v${pkg.version || '1.0.0'}.html`;
const distDir = path.join(root, 'dist');
const outVideoPath = path.join(root, 'hjsy-gameplay-showcase.mp4');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hjsy-rec-'));
const framesDir = path.join(tmpDir, 'frames');
fs.mkdirSync(framesDir, { recursive: true });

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

  const FPS = 30;
  const DURATION_SEC = 56;
  const TOTAL_FRAMES = FPS * DURATION_SEC; // 1680 frames @ 30fps

  console.log(`🎬 Launching WebGL showcase recorder (${DURATION_SEC}s @ ${FPS}fps = ${TOTAL_FRAMES} frames)...`);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--enable-webgl', '--ignore-gpu-blocklist'],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1.25, // 1600x900 supersampled, downscaled cleanly to 1280x720!
    });

    const page = await context.newPage();

    // Deterministic virtual clock & RAF stepper so every frame is locked to 1/30s with zero stutter
    await page.addInitScript(() => {
      let virtualMs = 1000;
      let rafQueue = [];

      window.__VIRTUAL_NOW__ = () => virtualMs;
      performance.now = () => virtualMs;

      window.requestAnimationFrame = (cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      };

      window.__STEP_RAF__ = (dtMs) => {
        virtualMs += dtMs;
        const batch = rafQueue.slice();
        rafQueue.length = 0;
        for (let i = 0; i < batch.length; i++) {
          batch[i](virtualMs);
        }
      };
    });

    await page.goto(`${url}/?mode=pc`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__HJSY_GAME__));

    // Set up showcase caption badge & audio cue recorder inside page
    await page.evaluate(() => {
      const game = window.__HJSY_GAME__;
      window.__AUDIO_CUES__ = [];
      window.__REC_TIME__ = 0;

      const logCue = (kind, extra = {}) => {
        window.__AUDIO_CUES__.push({ t: window.__REC_TIME__, kind, ...extra });
      };

      // Wrap sound methods to record exact cue timestamps for OfflineAudioContext WAV synthesis
      const origSwing = game.sound.playSwordSwing.bind(game.sound);
      game.sound.playSwordSwing = (tier, heavy) => {
        logCue('swing', { tier, heavy });
        origSwing(tier, heavy);
      };

      const origHit = game.sound.playHitImpact.bind(game.sound);
      game.sound.playHitImpact = (weak, ranged) => {
        logCue('hit', { weak, ranged });
        origHit(weak, ranged);
      };

      const origBow = game.sound.playBowgunFire.bind(game.sound);
      game.sound.playBowgunFire = (charged) => {
        logCue('bow', { charged });
        origBow(charged);
      };

      const origBreak = game.sound.playPartBreakFanfare.bind(game.sound);
      game.sound.playPartBreakFanfare = () => {
        logCue('part_break');
        origBreak();
      };

      const origRoar = game.sound.playDragonRoar.bind(game.sound);
      game.sound.playDragonRoar = () => {
        logCue('roar');
        origRoar();
      };

      const origBreath = game.sound.playDragonBreath.bind(game.sound);
      game.sound.playDragonBreath = () => {
        logCue('breath');
        origBreath();
      };

      const origScream = game.sound.playSpectatorScream.bind(game.sound);
      game.sound.playSpectatorScream = () => {
        logCue('scream');
        origScream();
      };

      const origRat = game.sound.playRatSqueaks.bind(game.sound);
      game.sound.playRatSqueaks = (panicked) => {
        logCue('rat', { panicked });
        origRat(panicked);
      };

      const origFoley = game.sound.playMovementFoley.bind(game.sound);
      game.sound.playMovementFoley = (kind) => {
        logCue('foley', { foleyKind: kind });
        origFoley(kind);
      };

      // Add unobtrusive showcase chapter subtitle badge at top-left
      const badge = document.createElement('div');
      badge.id = 'showcase-chapter-badge';
      badge.style.cssText = [
        'position:fixed',
        'left:16px',
        'top:14px',
        'z-index:25',
        'background:linear-gradient(90deg, rgba(28,14,10,0.9), rgba(20,12,10,0.68))',
        'border-left:3px solid #ffb347',
        'border-top:1px solid rgba(255,190,110,0.35)',
        'border-right:1px solid rgba(255,190,110,0.25)',
        'border-bottom:1px solid rgba(255,190,110,0.35)',
        'padding:6px 14px',
        'border-radius:4px',
        'color:#ffe6bd',
        'font-size:13px',
        'font-weight:700',
        'letter-spacing:0.04em',
        'box-shadow:0 4px 16px rgba(0,0,0,0.55)',
        'pointer-events:none',
      ].join(';');
      badge.textContent = '实机演示 01/07 · 暗黑灰烬狩域开场与巨龙威压';
      document.body.appendChild(badge);

      // Helper for scripted pro-hunter input manipulation
      window.__SET_KEY__ = (code, down) => {
        const cur = Boolean(game.input.keys[code]);
        if (cur === down) return;
        window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
      };
    });

    // Step through all 1680 frames with choreographed live pro-hunter gameplay!
    for (let f = 0; f < TOTAL_FRAMES; f++) {
      const t = f / FPS;

      await page.evaluate(
        ({ frameIdx, timeSec, dtMs }) => {
          window.__REC_TIME__ = timeSec;
          const game = window.__HJSY_GAME__;
          const badge = document.getElementById('showcase-chapter-badge');
          const setKey = window.__SET_KEY__;

          const releaseAllMove = () => {
            setKey('KeyW', false);
            setKey('KeyA', false);
            setKey('KeyS', false);
            setKey('KeyD', false);
          };

          // Keep hunter healthy during cinematic showcase so we complete the full hunt cleanly
          if (game.hunter.hp < 48) {
            game.hunter.hp = 76;
          }

          // ===================================================================
          // ACT 1 (0.0s - 3.6s): Title Screen Orbit -> Click Start -> Opening Roar!
          // ===================================================================
          if (timeSec < 2.2) {
            badge.textContent = '实机演示 01/07 · 暗黑奇幻斗兽场与次世代光影开场';
          } else if (frameIdx === Math.round(2.2 * 30)) {
            document.querySelector('.primary-cta-btn').click();
            // Position first jumpable stone column ahead-left along approach path so Act 2 vaults right over it!
            game.hunter.position.set(-10.5, 0, 17.5);
          } else if (timeSec >= 2.2 && timeSec < 5.2) {
            badge.textContent = '实机演示 01/07 · 怪猎级越肩防抖锁定镜头（角色稳居下 1/3 黄金区）';
            // Sprint forward toward the low stone column at (-10.5, 11.5)
            setKey('KeyW', true);
            setKey('KeyD', false);
          }

          // ===================================================================
          // ACT 2 (5.2s - 13.8s): Jump Vault over Obstacle + Dodge Roll + Tier-3 Greatsword Head Break!
          // ===================================================================
          else if (timeSec >= 5.2 && timeSec < 8.4) {
            badge.textContent = '实机演示 02/07 · 自然跑动姿态、Space 跳跃翻越场内障碍与翻滚闪避';
            setKey('KeyW', true);
            setKey('KeyD', timeSec > 6.4);

            // Jump cleanly over the fallen stone column obstacle at (-10.5, 11.5)!
            if (frameIdx === Math.round(5.45 * 30)) {
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
            }
            // Perform a tucked i-frame Dodge Roll right after landing!
            if (frameIdx === Math.round(6.95 * 30)) {
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
            }
          } else if (timeSec >= 8.4 && timeSec < 14.0) {
            badge.textContent = '实机演示 03/07 · 灰烬大剑三阶蓄力重劈 · 部位击破【头部龙角】！';
            releaseAllMove();

            // Position right in front of Dragon's head & hold Tier-3 True Charge!
            if (frameIdx === Math.round(8.5 * 30)) {
              const headPos = game.dragon.getPart('head').worldCenter;
              game.hunter.position.set(headPos.x + 0.4, 0, headPos.z + 2.55);
              game.hunter.yaw = Math.atan2(
                headPos.x - game.hunter.position.x,
                headPos.z - game.hunter.position.z
              );
              game.huntingCam.lockedOn = true;
              game.huntingCam.lockedPartIndex = 0; // Head
              // Soften head HP so Tier-3 Greatsword True Charge shatters the horns dramatically on impact!
              game.dragon.getPart('head').hp = 140;
              setKey('KeyJ', true); // Start holding Greatsword charge!
            }
            // Keep dragon steady facing hunter during charge showcase
            if (timeSec >= 8.5 && timeSec < 10.3) {
              const headPos = game.dragon.getPart('head').worldCenter;
              game.hunter.yaw = Math.atan2(
                headPos.x - game.hunter.position.x,
                headPos.z - game.hunter.position.z
              );
            }
            // Release Tier-3 True Charged Cleave at 10.15s!
            if (frameIdx === Math.round(10.15 * 30)) {
              const headPos = game.dragon.getPart('head').worldCenter;
              game.hunter.position.set(headPos.x + 0.15, 0, headPos.z + 2.15);
              setKey('KeyJ', false);
            }
          }

          // ===================================================================
          // ACT 3 (14.0s - 20.5s): Flank Punish -> Spinning Heavy Sweep -> Sever Dragon Tail!
          // ===================================================================
          else if (timeSec >= 14.0 && timeSec < 20.5) {
            badge.textContent = '实机演示 03/07 · 绕后旋身重斩 · 斩断【熔岩龙尾】（断尾掉落场景）！';
            if (frameIdx === Math.round(14.1 * 30)) {
              // Cycle lock-on to Tail ('tail' = index 4)
              game.huntingCam.lockedOn = true;
              game.huntingCam.lockedPartIndex = 4;
            }
            if (timeSec < 15.6) {
              // Sprint dynamically around dragon's flank toward tail
              setKey('KeyW', true);
              setKey('KeyD', true);
            } else {
              releaseAllMove();
            }

            // Unleash Combo Slash + RMB Whirlwind Cleave right on the tail!
            if (frameIdx === Math.round(15.7 * 30)) {
              const tailPos = game.dragon.getPart('tail').worldCenter;
              game.hunter.position.set(tailPos.x + 0.8, 0, tailPos.z + 1.8);
              game.hunter.yaw = Math.atan2(
                tailPos.x - game.hunter.position.x,
                tailPos.z - game.hunter.position.z
              );
              game.dragon.getPart('tail').hp = 95;
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK' }));
            }
            if (frameIdx === Math.round(17.0 * 30) && !game.dragon.getPart('tail').broken) {
              const tailPos = game.dragon.getPart('tail').worldCenter;
              game.hunter.position.set(tailPos.x + 0.4, 0, tailPos.z + 1.5);
              game.hunter.yaw = Math.atan2(
                tailPos.x - game.hunter.position.x,
                tailPos.z - game.hunter.position.z
              );
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK' }));
            }
          }

          // ===================================================================
          // ACT 4 (20.5s - 28.5s): Switch to Heavy Bowgun -> Shred Left & Right Wings!
          // ===================================================================
          else if (timeSec >= 20.5 && timeSec < 28.5) {
            badge.textContent = '实机演示 04/07 · 无缝切换【猎龙熔火重弩】· 精密射击撕裂巨龙双翼！';
            if (frameIdx === Math.round(20.6 * 30)) {
              // Press Q to switch to Heavy Bowgun!
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
              game.hunter.position.set(4.5, 0, 12.5);
              game.huntingCam.lockedOn = true;
              game.huntingCam.lockedPartIndex = 2; // Left Wing
              game.dragon.getPart('leftWing').hp = 110;
              game.dragon.getPart('rightWing').hp = 110;
            }

            // Strafe while aiming RMB (`KeyK`)
            setKey('KeyA', timeSec > 21.0 && timeSec < 24.2);
            setKey('KeyD', timeSec >= 24.2 && timeSec < 27.2);
            setKey('KeyK', timeSec >= 21.0 && timeSec < 27.5);

            // Rapid shot + Charged Piercing Bolt on Left Wing
            if (frameIdx === Math.round(21.3 * 30)) {
              setKey('KeyJ', true);
            }
            if (frameIdx === Math.round(22.1 * 30)) {
              setKey('KeyJ', false); // Releases Charged Piercing Dragon Shot!
            }
            if (frameIdx === Math.round(22.8 * 30)) {
              setKey('KeyJ', true);
            }
            if (frameIdx === Math.round(23.0 * 30)) {
              setKey('KeyJ', false);
            }

            // Switch target lock to Right Wing at 24.0s and fire Charged Piercing Shot!
            if (frameIdx === Math.round(24.0 * 30)) {
              game.huntingCam.lockedPartIndex = 3; // Right Wing
            }
            if (frameIdx === Math.round(24.5 * 30)) {
              setKey('KeyJ', true);
            }
            if (frameIdx === Math.round(25.3 * 30)) {
              setKey('KeyJ', false);
            }
            if (frameIdx === Math.round(26.1 * 30)) {
              setKey('KeyJ', true);
            }
            if (frameIdx === Math.round(26.3 * 30)) {
              setKey('KeyJ', false);
            }
            if (frameIdx === Math.round(27.6 * 30)) {
              setKey('KeyK', false);
              releaseAllMove();
            }
          }

          // ===================================================================
          // ACT 5 (28.5s - 43.5s): Free Move to Stands + Full 4-Stage Spectator & Flaming Rat Ecology!
          // ===================================================================
          else if (timeSec >= 28.5 && timeSec < 43.5) {
            if (frameIdx === Math.round(28.6 * 30)) {
              // Unlock camera (Free Mode!) and run right toward front-row coliseum spectators at +Z!
              game.huntingCam.lockedOn = false;
              game.hunter.switchWeapon('greatsword');
              game.hunter.position.set(-2.2, 0, 29.5);
              game.huntingCam.yaw = 0.08;
              game.huntingCam.pitch = 0.14;
              // Position Dragon at (0, 0, 10) preparing to breathe fire across the +Z spectator stands!
              game.dragon.position.set(0, 0, 11.5);
              game.dragon.yaw = 0;
              game.dragon.aiState = 'stand_inferno';
              game.dragon.stateTimer = 0.1;
              game.dragon.stateDuration = 3.2;
              game.dragon.breathBaseYaw = 0.04;
            }

            if (timeSec < 31.2) {
              badge.textContent = '实机演示 05/07 · 自由移动走到看台旁 · 巨龙喷吐龙焰点燃看台观众！';
              // Hunter walks near front stands (staying slightly left of flame cone so we watch spectators catch fire!)
              if (game.hunter.position.z < 36.2) {
                setKey('KeyW', true);
                setKey('KeyA', timeSec < 30.0);
              } else {
                releaseAllMove();
              }
              if (frameIdx === Math.round(30.2 * 30)) {
                // Ensure front-row cluster right in front of camera ignites dramatically!
                game.ecology.igniteSpectatorsNearAngle(0.05, 0.28);
              }
            } else if (timeSec < 35.6) {
              releaseAllMove();
              badge.textContent = '实机演示 05/07 · 观众惨叫化为焦尸 → 食腐鼠群从缝隙一拥而上围食残渣！';
              // Smoothly angle camera right at the front-row charred corpses & swarming rats!
              game.huntingCam.yaw = 0.12;
              game.huntingCam.pitch = 0.18;
            } else if (timeSec < 38.2) {
              badge.textContent = '实机演示 05/07 · 鼠群啃食时忘逃！二次龙焰扫过将老鼠点燃！';
              if (frameIdx === Math.round(35.7 * 30)) {
                // Second Dragon Breath sweeps right across the feasting rats!
                game.dragon.position.set(0, 0, 13.0);
                game.dragon.aiState = 'stand_inferno';
                game.dragon.stateTimer = 0.92;
                game.dragon.stateDuration = 2.8;
                game.dragon.breathBaseYaw = 0.06;
              }
              if (frameIdx === Math.round(36.3 * 30)) {
                game.ecology.igniteFeastingRats();
              }
            } else {
              badge.textContent = '实机演示 05/07 · 火鼠拖着火苗四处逃窜 5 秒 → 烧死变成满地焦炭！';
              // Turn camera slightly inward as flaming rats bolt onto the stone arena floor & burn into charcoal!
              game.huntingCam.yaw = 0.35 + (timeSec - 38.2) * 0.18;
              game.huntingCam.pitch = 0.24;
            }
          }

          // ===================================================================
          // ACT 6 (43.5s - 48.8s): Live Mobile Landscape Touch Controls Showcase!
          // ===================================================================
          else if (timeSec >= 43.5 && timeSec < 48.8) {
            badge.textContent = '实机演示 06/07 · 横屏手机端自适应 UI（左虚拟摇杆 + 右拇指扇形狩猎键位）';
            if (frameIdx === Math.round(43.6 * 30)) {
              // Move badge slightly down so it sits cleanly below mobile top-left hunter card!
              badge.style.top = '112px';
              game.input.setMode('mobile');
              game.hunter.switchWeapon('bowgun');
              game.hunter.position.set(-4.0, 0, 16.0);
              game.huntingCam.lockedOn = true;
              game.huntingCam.lockedPartIndex = 1; // Chest Core
            }
            // Animate virtual joystick knob & mobile buttons visually while strafing & shooting!
            const joyAng = timeSec * 2.2;
            const jx = Math.cos(joyAng) * 34;
            const jy = Math.sin(joyAng) * 22;
            game.input.joyKnobEl.style.transform = `translate3d(${jx.toFixed(1)}px, ${jy.toFixed(1)}px, 0px)`;
            game.input.joyVecX = jx / 52;
            game.input.joyVecY = jy / 52;

            if (frameIdx === Math.round(45.0 * 30) || frameIdx === Math.round(46.8 * 30)) {
              game.input.btnAttack.classList.add('active');
              setKey('KeyJ', true);
            }
            if (frameIdx === Math.round(45.5 * 30) || frameIdx === Math.round(47.3 * 30)) {
              game.input.btnAttack.classList.remove('active');
              setKey('KeyJ', false);
            }
            if (frameIdx === Math.round(46.1 * 30)) {
              game.input.btnJump.classList.add('active');
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
            }
            if (frameIdx === Math.round(46.35 * 30)) {
              game.input.btnJump.classList.remove('active');
            }
          }

          // ===================================================================
          // ACT 7 (48.8s - 56.0s): Final Part Break (Chest Core 5/5) -> Victory!
          // ===================================================================
          else {
            badge.textContent = '实机演示 07/07 · 空中跳劈击碎【胸腔焰核】· 五部位全破讨伐达成！';
            if (frameIdx === Math.round(48.9 * 30)) {
              badge.style.top = '14px';
              game.input.joyVecX = 0;
              game.input.joyVecY = 0;
              game.input.joyKnobEl.style.transform = 'translate3d(0px, 0px, 0px)';
              game.input.setMode('pc');
              game.hunter.switchWeapon('greatsword');

              // Ensure first 4 parts are broken so Chest Core is the grand 5/5 finale!
              for (const pid of ['head', 'tail', 'leftWing', 'rightWing']) {
                const pt = game.dragon.getPart(pid);
                if (!pt.broken) {
                  game.dragon.applyDamageToPart(pid, 999, false, 2.0, game.vfx);
                }
              }
              game.dragon.aiState = 'stalk';
              game.dragon.flyHeight = 0;
              const chestPos = game.dragon.getPart('chest').worldCenter;
              game.hunter.position.set(chestPos.x + 0.2, 0, chestPos.z + 3.4);
              game.hunter.yaw = Math.atan2(
                chestPos.x - game.hunter.position.x,
                chestPos.z - game.hunter.position.z
              );
              game.huntingCam.lockedOn = true;
              game.huntingCam.lockedPartIndex = 1; // Chest Core
              game.dragon.getPart('chest').hp = 80;
            }

            if (timeSec >= 49.0 && timeSec < 49.8) {
              setKey('KeyW', true);
            } else {
              releaseAllMove();
            }

            // Heroic Jump at 49.6s -> Mid-Air Greatsword Slam at 49.95s shattering 5/5 Chest Core!
            if (frameIdx === Math.round(49.6 * 30)) {
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
            }
            if (frameIdx === Math.round(49.95 * 30)) {
              const chestPos = game.dragon.getPart('chest').worldCenter;
              game.hunter.position.x = chestPos.x;
              game.hunter.position.z = chestPos.z + 1.9;
              window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' }));
              window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ' }));
            }
            // Guarantee 5/5 break if blade grazed right past chest sphere during jump
            if (frameIdx === Math.round(50.35 * 30) && !game.dragon.getPart('chest').broken) {
              game.dragon.applyDamageToPart('chest', 500, false, 2.0, game.vfx);
            }
          }

          // Advance deterministic 1/30s frame!
          window.__STEP_RAF__(dtMs);
        },
        { frameIdx: f, timeSec: t, dtMs: 1000 / FPS }
      );

      const padded = String(f).padStart(5, '0');
      await page.screenshot({
        path: path.join(framesDir, `frame_${padded}.jpg`),
        type: 'jpeg',
        quality: 92,
      });

      if ((f + 1) % 240 === 0 || f === TOTAL_FRAMES - 1) {
        console.log(`   -> Rendered frame ${f + 1} / ${TOTAL_FRAMES} (${((f + 1) / FPS).toFixed(1)}s)`);
      }
    }

    // =========================================================================
    // Synthesize Synchronized Stereo 44.1kHz WAV Soundtrack via OfflineAudioContext!
    // =========================================================================
    console.log('🎵 Synthesizing synchronized stereo BGM + Combat/Ecology SFX audio track...');
    const wavBase64 = await page.evaluate(async (durationSec) => {
      const sampleRate = 44100;
      const offline = new OfflineAudioContext(2, sampleRate * durationSec, sampleRate);
      const master = offline.createGain();
      master.gain.value = 0.52;
      master.connect(offline.destination);

      // Shared white noise buffer
      const noiseBuf = offline.createBuffer(1, sampleRate * 2, sampleRate);
      const nData = noiseBuf.getChannelData(0);
      for (let i = 0; i < nData.length; i++) nData[i] = Math.random() * 2 - 1;

      const drum = (time, startFreq, gainVal) => {
        const osc = offline.createOscillator();
        const g = offline.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startFreq * 1.7, time);
        osc.frequency.exponentialRampToValueAtTime(28, time + 0.26);
        g.gain.setValueAtTime(gainVal, time);
        g.gain.exponentialRampToValueAtTime(0.001, time + 0.32);
        osc.connect(g);
        g.connect(master);
        osc.start(time);
        osc.stop(time + 0.34);
      };

      const cello = (time, freq, gainVal, dur, pan = 0) => {
        const osc = offline.createOscillator();
        const lp = offline.createBiquadFilter();
        const panner = offline.createStereoPanner();
        const g = offline.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, time);
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(380, time);
        panner.pan.value = pan;
        g.gain.setValueAtTime(0.002, time);
        g.gain.linearRampToValueAtTime(gainVal, time + 0.06);
        g.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(lp);
        lp.connect(panner);
        panner.connect(g);
        g.connect(master);
        osc.start(time);
        osc.stop(time + dur + 0.02);
      };

      // Schedule D-minor dark hunting orchestral BGM (intensifies after 17s when tail breaks!)
      const bassNotes = [73.42, 73.42, 87.31, 82.41, 65.41, 65.41, 58.27, 82.41];
      let step = 0;
      for (let t = 0.2; t < durationSec - 0.5; t += 0.22) {
        const s = step % 16;
        const enraged = t >= 17.0 && t < 51.0;
        if (s === 0 || s === 6 || s === 10 || (enraged && s === 14)) {
          drum(t, s === 0 ? 66 : 52, s === 0 ? 0.25 : 0.16);
        }
        if (s % 2 === 0) {
          const f = bassNotes[(s >> 1) % bassNotes.length];
          cello(t, f, enraged ? 0.13 : 0.09, 0.42, -0.2);
          if (enraged && s % 4 === 0) {
            cello(t, f * 1.5, 0.075, 0.36, 0.25);
          }
        }
        step++;
      }

      // Schedule every exact gameplay SFX cue recorded during the playthrough!
      const cues = window.__AUDIO_CUES__ || [];
      for (const c of cues) {
        const now = Math.max(0.01, Math.min(durationSec - 1.5, c.t));
        if (c.kind === 'swing') {
          const src = offline.createBufferSource();
          src.buffer = noiseBuf;
          const bp = offline.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(c.heavy ? 320 : 520, now);
          bp.frequency.exponentialRampToValueAtTime(140, now + 0.28);
          const g = offline.createGain();
          g.gain.setValueAtTime(0.01, now);
          g.gain.linearRampToValueAtTime(0.28 + (c.tier || 0) * 0.08, now + 0.05);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
          src.connect(bp);
          bp.connect(g);
          g.connect(master);
          src.start(now);
          src.stop(now + 0.34);
        } else if (c.kind === 'hit') {
          drum(now, c.weak ? 130 : 90, c.weak ? 0.42 : 0.26);
          const osc = offline.createOscillator();
          const g = offline.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(c.weak ? 640 : 390, now);
          osc.frequency.exponentialRampToValueAtTime(180, now + 0.16);
          g.gain.setValueAtTime(0.22, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + 0.2);
        } else if (c.kind === 'bow') {
          drum(now, c.charged ? 165 : 118, c.charged ? 0.35 : 0.2);
        } else if (c.kind === 'part_break') {
          drum(now, 150, 0.52);
          const chord = [146.83, 220.0, 293.66, 369.99];
          chord.forEach((f, idx) => {
            cello(now + idx * 0.04, f, 0.14, 0.95, (idx - 1.5) * 0.2);
          });
        } else if (c.kind === 'roar') {
          const osc = offline.createOscillator();
          const lp = offline.createBiquadFilter();
          const g = offline.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(138, now);
          osc.frequency.linearRampToValueAtTime(178, now + 0.22);
          osc.frequency.exponentialRampToValueAtTime(56, now + 1.2);
          lp.type = 'lowpass';
          lp.frequency.value = 540;
          g.gain.setValueAtTime(0.01, now);
          g.gain.linearRampToValueAtTime(0.35, now + 0.14);
          g.gain.exponentialRampToValueAtTime(0.001, now + 1.28);
          osc.connect(lp);
          lp.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + 1.3);
        } else if (c.kind === 'breath') {
          const src = offline.createBufferSource();
          src.buffer = noiseBuf;
          const bp = offline.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 350;
          bp.Q.value = 0.8;
          const g = offline.createGain();
          g.gain.setValueAtTime(0.01, now);
          g.gain.linearRampToValueAtTime(0.3, now + 0.25);
          g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
          src.connect(bp);
          bp.connect(g);
          g.connect(master);
          src.start(now);
          src.stop(now + 1.55);
        } else if (c.kind === 'scream') {
          for (let v = 0; v < 2; v++) {
            const osc = offline.createOscillator();
            const bp = offline.createBiquadFilter();
            const g = offline.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(540 + v * 130, now + v * 0.06);
            osc.frequency.exponentialRampToValueAtTime(280, now + 0.55);
            bp.type = 'bandpass';
            bp.frequency.value = 960;
            bp.Q.value = 2.8;
            g.gain.setValueAtTime(0.14, now + v * 0.06);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
            osc.connect(bp);
            bp.connect(g);
            g.connect(master);
            osc.start(now + v * 0.06);
            osc.stop(now + 0.6);
          }
        } else if (c.kind === 'rat') {
          const chirps = c.panicked ? 5 : 3;
          for (let i = 0; i < chirps; i++) {
            const t = now + i * 0.075;
            const osc = offline.createOscillator();
            const g = offline.createGain();
            osc.type = 'sine';
            const f = c.panicked ? 2350 + (i % 2) * 520 : 1850 + i * 210;
            osc.frequency.setValueAtTime(f, t);
            osc.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.06);
            g.gain.setValueAtTime(0.11, t);
            g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
            osc.connect(g);
            g.connect(master);
            osc.start(t);
            osc.stop(t + 0.07);
          }
        } else if (c.kind === 'foley') {
          drum(now, c.foleyKind === 'jump' ? 140 : 105, 0.14);
        }
      }

      const rendered = await offline.startRendering();
      const ch0 = rendered.getChannelData(0);
      const ch1 = rendered.getChannelData(1);
      const numSamples = rendered.length;
      const wavBytes = new ArrayBuffer(44 + numSamples * 4);
      const view = new DataView(wavBytes);

      const writeStr = (off, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + numSamples * 4, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 2, true); // Stereo
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 4, true);
      view.setUint16(32, 4, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, numSamples * 4, true);

      let offset = 44;
      for (let i = 0; i < numSamples; i++) {
        const s0 = Math.max(-1, Math.min(1, ch0[i]));
        const s1 = Math.max(-1, Math.min(1, ch1[i]));
        view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
        view.setInt16(offset + 2, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
        offset += 4;
      }

      // Encode ArrayBuffer to base64 in chunks
      const bytes = new Uint8Array(wavBytes);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    }, DURATION_SEC);

    const wavPath = path.join(tmpDir, 'soundtrack.wav');
    fs.writeFileSync(wavPath, Buffer.from(wavBase64, 'base64'));

    await context.close();

    // =========================================================================
    // Mux 1680 Supersampled Frames + Stereo WAV into H.264/AAC MP4 via FFmpeg!
    // =========================================================================
    console.log('🎞️ Encoding 720p HD H.264 + AAC MP4 via FFmpeg...');
    const ffmpegCmd = [
      'ffmpeg -y -hide_banner -loglevel error',
      `-framerate ${FPS}`,
      `-i "${path.join(framesDir, 'frame_%05d.jpg')}"`,
      `-i "${wavPath}"`,
      '-vf "scale=1280:720:flags=lanczos"',
      '-c:v libx264 -preset medium -crf 19 -pix_fmt yuv420p',
      '-c:a aac -b:a 192k -shortest',
      '-movflags +faststart',
      `"${outVideoPath}"`,
    ].join(' ');

    execSync(ffmpegCmd, { stdio: 'inherit' });

    const stats = fs.statSync(outVideoPath);
    console.log(
      `✅ Gameplay showcase video saved to ${outVideoPath} (${(stats.size / 1024 / 1024).toFixed(2)} MB)`
    );
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ Recording failed:', err);
  process.exit(1);
});
