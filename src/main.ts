import './style.css';
import * as THREE from 'three';
import { SoundEngine } from './audio/SoundEngine';
import { HuntingCamera } from './camera/HuntingCamera';
import { InputManager } from './core/InputManager';
import { clamp } from './core/math';
import { AshDragon } from './entities/AshDragon';
import { Hunter } from './entities/Hunter';
import { PostRenderer } from './gfx/PostRenderer';
import { HudManager } from './ui/HudManager';
import { VfxSystem } from './vfx/VfxSystem';
import { ArenaWorld } from './world/ArenaWorld';
import { CrowdRatEcology } from './world/CrowdRatEcology';

function closestPointOnSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  out: THREE.Vector3
): THREE.Vector3 {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const abZ = b.z - a.z;
  const lenSq = abX * abX + abY * abY + abZ * abZ;
  if (lenSq < 1e-6) {
    return out.copy(a);
  }
  const t = clamp(
    ((p.x - a.x) * abX + (p.y - a.y) * abY + (p.z - a.z) * abZ) / lenSq,
    0,
    1
  );
  return out.set(a.x + abX * t, a.y + abY * t, a.z + abZ * t);
}

class AshHuntGame {
  public post: PostRenderer;
  public arena: ArenaWorld;
  public ecology: CrowdRatEcology;
  public vfx: VfxSystem;
  public hunter: Hunter;
  public dragon: AshDragon;
  public huntingCam: HuntingCamera;
  public input: InputManager;
  public sound: SoundEngine;
  public hud: HudManager;

  public state: 'title' | 'playing' | 'victory' | 'defeat' | 'icon_stage' = 'title';
  public elapsed = 0;
  public huntTimer = 0;
  private hitstopTimer = 0;
  private lastTime = performance.now();

  private _segClosest = new THREE.Vector3();
  private _knockDir = new THREE.Vector3();
  private _projTest = new THREE.Vector3();

  constructor(private appEl: HTMLElement) {
    this.post = new PostRenderer(appEl);
    this.huntingCam = new HuntingCamera(window.innerWidth / window.innerHeight);
    this.post.initComposer(this.huntingCam.camera);

    this.arena = new ArenaWorld(this.post.scene);
    this.ecology = new CrowdRatEcology(this.post.scene, this.arena.spectatorSeats);
    this.vfx = new VfxSystem(this.post.scene);

    this.hunter = new Hunter(this.post.scene);
    this.dragon = new AshDragon(this.post.scene);
    this.sound = new SoundEngine();

    this.input = new InputManager(appEl);
    this.hud = new HudManager(appEl, this.dragon.parts, this.input.mode);

    this.wireCallbacks();

    window.addEventListener('resize', () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.huntingCam.camera.aspect = w / Math.max(1, h);
      this.huntingCam.camera.updateProjectionMatrix();
      this.post.resize(w, h);
    });

    // Initial idle render setup
    this.huntingCam.update(0.016, 0, 0, this.hunter, this.dragon, this.arena.playableRadius);
  }

  private wireCallbacks(): void {
    this.input.onFirstInteraction(() => {
      this.sound.unlock();
    });

    this.input.onModeChange((mode) => {
      this.hud.setInputMode(mode);
    });

    this.hud.onStartHunt = () => {
      this.sound.unlock();
      this.startHunt();
    };

    this.hud.onRetryHunt = () => {
      this.resetAndStartHunt();
    };

    this.hud.onToggleMute = () => this.sound.toggleMute();

    this.hud.onToggleInputMode = () => {
      const next = this.input.mode === 'pc' ? 'mobile' : 'pc';
      this.input.setMode(next);
    };

    // Hunter audio & UI hooks
    this.hunter.onSlashSwing = (tier, heavy) => {
      this.sound.playSwordSwing(tier, heavy);
    };
    this.hunter.onBowgunFire = (charged) => {
      this.sound.playBowgunFire(charged);
      this.huntingCam.addShake(charged ? 0.22 : 0.08, 0.14);
    };
    this.hunter.onJump = () => this.sound.playMovementFoley('jump');
    this.hunter.onDodge = () => this.sound.playMovementFoley('dodge');
    this.hunter.onWeaponSwitch = (w) => {
      this.sound.playMovementFoley('switch');
      this.input.updateWeaponButtonLabels(w === 'bowgun');
    };

    // Dragon audio & part-break hooks
    this.dragon.onRoar = () => {
      this.sound.playDragonRoar();
      this.huntingCam.addShake(0.38, 0.45);
    };
    this.dragon.onBreathStart = () => {
      this.sound.playDragonBreath();
    };
    this.dragon.onPartBroken = (part, brokenCount, totalCount) => {
      this.sound.playPartBreakFanfare();
      this.sound.enragedMode = this.dragon.enraged;
      this.hitstopTimer = 0.14;
      this.huntingCam.addShake(0.55, 0.45);
      this.hud.showPartBreakBanner(part.name, brokenCount, totalCount);
    };

    // Ecology chain-reaction hooks (#09)
    this.ecology.onSpectatorsIgnited = () => {
      this.sound.playSpectatorScream();
      this.hud.showEcologyToast('龙焰扫过看台！观众惨叫起火化为焦尸…');
    };
    this.ecology.onRatsSwarming = () => {
      this.sound.playRatSqueaks(false);
      this.hud.showEcologyToast('食腐鼠群涌出，正一拥而上啃食看台焦尸！');
    };
    this.ecology.onRatsIgnited = (count) => {
      this.sound.playRatSqueaks(true);
      this.hud.showEcologyToast(
        `${count} 只贪食老鼠忘逃被龙焰点燃！带火四处逃窜 5 秒后将化为焦炭！`
      );
    };
  }

  public startHunt(): void {
    this.state = 'playing';
    this.huntTimer = 0;
    this.input.setGameplayActive(true);
    this.input.updateWeaponButtonLabels(this.hunter.weapon === 'bowgun');
    this.input.requestDesktopPointerLock(this.post.renderer.domElement);
  }

  public resetAndStartHunt(): void {
    // Reset hunter
    this.hunter.hp = this.hunter.maxHp;
    this.hunter.stamina = this.hunter.maxStamina;
    this.hunter.position.set(0, 0, 20);
    this.hunter.velocity.set(0, 0, 0);
    this.hunter.yaw = Math.PI;
    this.hunter.action = 'locomotion';
    this.hunter.chargeTime = 0;
    this.hunter.chargeTier = 0;

    // Rebuild fresh dragon
    this.post.scene.remove(this.dragon.root);
    this.dragon = new AshDragon(this.post.scene);
    this.dragon.onRoar = () => {
      this.sound.playDragonRoar();
      this.huntingCam.addShake(0.38, 0.45);
    };
    this.dragon.onBreathStart = () => this.sound.playDragonBreath();
    this.dragon.onPartBroken = (part, brokenCount, totalCount) => {
      this.sound.playPartBreakFanfare();
      this.sound.enragedMode = this.dragon.enraged;
      this.hitstopTimer = 0.14;
      this.huntingCam.addShake(0.55, 0.45);
      this.hud.showPartBreakBanner(part.name, brokenCount, totalCount);
    };

    this.sound.enragedMode = false;
    this.huntingCam.lockedOn = true;
    this.huntingCam.lockedPartIndex = 0;
    this.hud.clearPopups();
    this.startHunt();
  }

  public tick = (now: number): void => {
    requestAnimationFrame(this.tick);

    const rawDt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.state === 'icon_stage') {
      this.post.render();
      return;
    }

    this.elapsed += rawDt;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= rawDt;
      this.post.render();
      return;
    }

    const dt = rawDt;
    const frameInput = this.input.poll();

    if (this.state === 'title') {
      // Cinematic slow camera orbit around hunter & roaring dragon on title screen
      const orbitAngle = Math.PI + Math.sin(this.elapsed * 0.28) * 0.38;
      this.huntingCam.yaw = orbitAngle;
      this.dragon.update(dt * 0.4, this.elapsed, this.hunter.position, null, this.vfx);
      this.hunter.update(
        dt,
        this.elapsed,
        {
          moveX: 0,
          moveZ: 0,
          lookDeltaX: 0,
          lookDeltaY: 0,
          attackHeld: false,
          attackJustPressed: false,
          attackJustReleased: false,
          secondaryHeld: false,
          secondaryJustPressed: false,
          jumpJustPressed: false,
          dodgeJustPressed: false,
          switchWeaponJustPressed: false,
          selectGreatsword: false,
          selectBowgun: false,
          toggleLockJustPressed: false,
          cycleTargetDelta: 0,
        },
        this.huntingCam.yaw,
        this.huntingCam.getAimDirection(),
        null,
        this.arena.obstacles,
        this.arena.playableRadius,
        this.vfx
      );
      this.huntingCam.update(dt, 0, 0, this.hunter, this.dragon, this.arena.playableRadius);
      this.arena.update(dt, this.elapsed, this.huntingCam.camera.position);
      this.vfx.update(dt, this.huntingCam.camera.position);
      this.post.render();
      return;
    }

    if (this.state === 'playing') {
      this.huntTimer += dt;

      if (frameInput.toggleLockJustPressed) {
        this.huntingCam.toggleLockOn(this.dragon, this.hunter);
      }
      if (frameInput.cycleTargetDelta !== 0) {
        this.huntingCam.lockedOn = true;
        this.huntingCam.cycleLockedPart(frameInput.cycleTargetDelta, this.dragon);
      }

      const lockedPart = this.huntingCam.getLockedPart(this.dragon);
      const lockPos = this.huntingCam.lockedOn ? lockedPart.worldCenter : null;

      // 1. Update Hunter
      const meleeHitbox = this.hunter.update(
        dt,
        this.elapsed,
        frameInput,
        this.huntingCam.yaw,
        this.huntingCam.getAimDirection(),
        lockPos,
        this.arena.obstacles,
        this.arena.playableRadius,
        this.vfx
      );

      // 2. Update Dragon AI
      const standTargetAngle = this.ecology.getPreferredDragonTargetAngle();
      const dragonStep = this.dragon.update(
        dt,
        this.elapsed,
        this.hunter.position,
        standTargetAngle,
        this.vfx
      );

      // Soft body separation between Hunter and Dragon core torso
      const dxCore = this.hunter.position.x - this.dragon.position.x;
      const dzCore = this.hunter.position.z - this.dragon.position.z;
      const distCore = Math.hypot(dxCore, dzCore);
      const minCoreDist = 2.65;
      if (distCore < minCoreDist && this.dragon.flyHeight < 1.8) {
        const nx = distCore > 0.001 ? dxCore / distCore : 0;
        const nz = distCore > 0.001 ? dzCore / distCore : 1;
        this.hunter.position.x = this.dragon.position.x + nx * minCoreDist;
        this.hunter.position.z = this.dragon.position.z + nz * minCoreDist;
      }

      // Dynamic fire light from dragon mouth/chest
      if (dragonStep.flameRay.active) {
        this.post.dragonFireLight.position
          .copy(dragonStep.flameRay.origin)
          .addScaledVector(dragonStep.flameRay.direction, 5);
        this.post.dragonFireLight.intensity = 9.5 + Math.sin(this.elapsed * 30) * 2.2;
      } else {
        this.post.dragonFireLight.position.copy(this.dragon.getPart('chest').worldCenter);
        this.post.dragonFireLight.intensity = this.dragon.getPart('chest').broken ? 0.6 : 2.4;
      }

      // 3. Resolve Hunter Greatsword Melee Hits against Dragon Parts
      if (meleeHitbox.active && !this.hunter.meleeHitDealtThisSwing) {
        let bestPart = null;
        let bestDist = Infinity;

        for (let i = 0; i < this.dragon.parts.length; i++) {
          const p = this.dragon.parts[i];
          closestPointOnSegment(
            p.worldCenter,
            meleeHitbox.baseWorld,
            meleeHitbox.tipWorld,
            this._segClosest
          );
          const d = this._segClosest.distanceTo(p.worldCenter);
          if (d <= p.hitRadius + 0.55) {
            // Prioritize unbroken parts when blade overlaps multiple hitzones!
            const score = d + (p.broken ? 1.5 : 0);
            if (score < bestDist) {
              bestDist = score;
              bestPart = p;
            }
          }
        }

        if (bestPart) {
          this.hunter.meleeHitDealtThisSwing = true;
          const res = this.dragon.applyDamageToPart(
            bestPart.id,
            meleeHitbox.damage,
            false,
            meleeHitbox.partBreakMult,
            this.vfx
          );

          this.vfx.emitHitSparks(bestPart.worldCenter, res.isWeakpoint ? 24 : 14, res.isWeakpoint);
          this.sound.playHitImpact(res.isWeakpoint, false);
          this.hitstopTimer = Math.max(
            this.hitstopTimer,
            this.hunter.chargeTier >= 2 ? 0.095 : 0.055
          );
          this.huntingCam.addShake(this.hunter.chargeTier >= 2 ? 0.32 : 0.16, 0.2);

          this.hud.spawnDamageNumber({
            worldPos: bestPart.worldCenter,
            amount: res.finalDamage,
            isWeakpoint: res.isWeakpoint,
            isPartBreak: res.brokeJustNow,
            label: res.brokeJustNow ? '击破!' : bestPart.shortName,
          });
        }
      }

      // 4. Resolve Heavy Bowgun Bolts against Dragon Parts
      for (let bIdx = 0; bIdx < this.vfx.bolts.length; bIdx++) {
        const bolt = this.vfx.bolts[bIdx];
        if (!bolt.active) continue;

        for (let pIdx = 0; pIdx < this.dragon.parts.length; pIdx++) {
          const p = this.dragon.parts[pIdx];
          if (bolt.hitParts[p.id]) continue;

          closestPointOnSegment(p.worldCenter, bolt.prevPos, bolt.pos, this._segClosest);
          if (this._segClosest.distanceTo(p.worldCenter) <= p.hitRadius + 0.35) {
            bolt.hitParts[p.id] = true;
            const res = this.dragon.applyDamageToPart(
              p.id,
              bolt.damage,
              true,
              bolt.partBreakMult,
              this.vfx
            );
            this.vfx.emitHitSparks(this._segClosest, bolt.isPiercingCharged ? 20 : 10, res.isWeakpoint);
            this.sound.playHitImpact(res.isWeakpoint, true);
            this.hud.spawnDamageNumber({
              worldPos: this._segClosest,
              amount: res.finalDamage,
              isWeakpoint: res.isWeakpoint,
              isPartBreak: res.brokeJustNow,
              label: res.brokeJustNow ? '击破!' : p.shortName,
            });

            if (!bolt.isPiercingCharged) {
              bolt.active = false;
              bolt.mesh.visible = false;
              break;
            }
          }
        }
      }

      // 5. Resolve Dragon Attacks against Hunter
      if (dragonStep.flameRay.active && this.hunter.iframeTimer <= 0) {
        const toHunter = this._knockDir
          .copy(this.hunter.position)
          .add(new THREE.Vector3(0, 1.0, 0))
          .sub(dragonStep.flameRay.origin);
        const dist = toHunter.length();
        if (dist < dragonStep.flameRay.range) {
          toHunter.normalize();
          if (toHunter.dot(dragonStep.flameRay.direction) >= dragonStep.flameRay.coneHalfAngleCos) {
            if (this.hunter.takeDamage(18, toHunter)) {
              this.vfx.emitEntityFlame(
                this.hunter.position.x,
                this.hunter.position.y + 1.0,
                this.hunter.position.z,
                1.2
              );
              this.huntingCam.addShake(0.35, 0.28);
            }
          }
        }
      }

      if (dragonStep.bodyHit.active && this.hunter.iframeTimer <= 0) {
        // Jumping high clears low tail swipes!
        const jumpedOverTail =
          this.dragon.aiState === 'tail_swipe' && this.hunter.position.y > 1.15;
        const dH = Math.hypot(
          this.hunter.position.x - dragonStep.bodyHit.center.x,
          this.hunter.position.z - dragonStep.bodyHit.center.z
        );
        if (!jumpedOverTail && dH <= dragonStep.bodyHit.radius) {
          this._knockDir
            .set(
              this.hunter.position.x - dragonStep.bodyHit.center.x,
              0,
              this.hunter.position.z - dragonStep.bodyHit.center.z
            )
            .normalize();
          if (this.hunter.takeDamage(dragonStep.bodyHit.damage, this._knockDir)) {
            this.dragon.markHunterHitThisMove();
            this.huntingCam.addShake(0.4, 0.3);
          }
        }
      }

      // 6. Update Coliseum Spectators & Rat Swarm Ecology (#09)
      this.ecology.update(dt, this.elapsed, dragonStep.flameRay, this.vfx);

      // 7. Check Victory / Defeat conditions
      if (this.dragon.isAllPartsBroken() && this.dragon.stateTimer > 1.6) {
        this.state = 'victory';
        this.input.setGameplayActive(false);
        this.hud.showHuntResult(true, this.huntTimer, this.ecology.getStats());
      } else if (this.hunter.hp <= 0) {
        this.state = 'defeat';
        this.input.setGameplayActive(false);
        this.hud.showHuntResult(false, this.huntTimer, this.ecology.getStats());
      }

      // 8. Update Camera & HUD
      this.huntingCam.update(
        dt,
        frameInput.lookDeltaX,
        frameInput.lookDeltaY,
        this.hunter,
        this.dragon,
        this.arena.playableRadius
      );
      this.hud.update(
        dt,
        this.hunter,
        this.dragon,
        this.huntingCam.lockedOn,
        this.huntingCam.getLockedPart(this.dragon),
        this.huntingCam.camera,
        this.ecology.getStats(),
        this.input.mode
      );
    } else {
      // Victory / Defeat slow dramatic camera drift
      this.dragon.update(dt, this.elapsed, this.hunter.position, null, this.vfx);
      this.ecology.update(
        dt,
        this.elapsed,
        {
          active: false,
          origin: new THREE.Vector3(),
          direction: new THREE.Vector3(0, 0, 1),
          range: 0,
          coneHalfAngleCos: 1,
        },
        this.vfx
      );
      this.huntingCam.yaw += dt * 0.22;
      this.huntingCam.update(dt, 0, 0, this.hunter, this.dragon, this.arena.playableRadius);
    }

    this.arena.update(dt, this.elapsed, this.huntingCam.camera.position);
    this.vfx.update(dt, this.huntingCam.camera.position);
    this.post.render();
  };

  /**
   * Computes normalized screen Y (0 = bottom edge, 1 = top edge) of hunter pelvis
   * for automated Monster Hunter camera composition verification!
   */
  public getHunterScreenRatioFromBottom(): number {
    this._projTest
      .set(this.hunter.position.x, this.hunter.position.y + 0.95, this.hunter.position.z)
      .project(this.huntingCam.camera);
    return this._projTest.y * 0.5 + 0.5;
  }

  /**
   * Stages a dramatic 3D key-art shot for generating icon.jpg!
   */
  public stageHeroIconScene(): void {
    this.state = 'icon_stage';
    this.hud.hideOverlaysForIconRender();
    this.input.setGameplayActive(false);

    // Position Dragon rearing & roaring flame in mid-ground
    this.dragon.position.set(-1.2, 0, -4.2);
    this.dragon.yaw = 0.28;
    this.dragon.aiState = 'sweeping_breath';
    this.dragon.stateDuration = 3.0;
    this.dragon.stateTimer = 1.25;

    // Position Knight Hunter coiled in Tier-3 glowing Greatsword charge in foreground right
    this.hunter.weapon = 'greatsword';
    this.hunter.position.set(2.1, 0, 5.8);
    this.hunter.yaw = -2.65;
    this.hunter.action = 'charging_gs';
    this.hunter.chargeTime = 1.6;
    this.hunter.chargeTier = 3;

    const dummyInput = this.input.poll();
    dummyInput.attackHeld = true;
    this.hunter.update(
      0.016,
      2.4,
      dummyInput,
      -2.65,
      new THREE.Vector3(-0.4, 0.1, -0.9).normalize(),
      this.dragon.position,
      this.arena.obstacles,
      this.arena.playableRadius,
      this.vfx
    );

    // Emit dramatic dragon breath & sparks for key art
    for (let s = 0; s < 5; s++) {
      const step = this.dragon.update(0.03, 2.4 + s * 0.03, this.hunter.position, null, this.vfx);
      if (step.flameRay.active) {
        this.post.dragonFireLight.position.set(0, 3.8, 0.5);
        this.post.dragonFireLight.intensity = 14;
      }
      this.vfx.update(0.02, new THREE.Vector3(3.6, 2.1, 9.6));
    }
    this.arena.update(0.016, 2.5, new THREE.Vector3(3.6, 2.1, 9.6));

    this.huntingCam.camera.fov = 46;
    this.huntingCam.camera.updateProjectionMatrix();
    this.huntingCam.camera.position.set(4.1, 1.85, 9.8);
    this.huntingCam.camera.lookAt(new THREE.Vector3(-0.2, 2.45, -1.2));
    this.post.bloomPass.strength = 0.72;
    this.post.render();
  }
}

const appContainer = document.getElementById('app');
if (appContainer) {
  const game = new AshHuntGame(appContainer);
  (window as unknown as { __HJSY_GAME__: AshHuntGame }).__HJSY_GAME__ = game;
  requestAnimationFrame(game.tick);
}
