import * as THREE from 'three';
import { clamp, CriticallyDampedSpring3, damp, dampAngle, lerp, shortestAngleDiff } from '../core/math';
import { DragonPartId } from '../core/types';
import { AshDragon } from '../entities/AshDragon';
import { Hunter } from '../entities/Hunter';

/**
 * Monster Hunter-inspired Target & Focus Camera:
 * 1. NEVER binds directly to raw animated dragon bones! Computes a critically-damped
 *    ground-projected virtual anchor + clamped part offset so dragon wing/neck/tail
 *    animations never jerk the camera.
 * 2. Protects player screen framing: keeps the hunter comfortably in the lower-third
 *    (~32%-38% from bottom edge) via weighted lookAt blending, pitch clamping, and
 *    dynamic close-range pull-back & FOV widening.
 */
export class HuntingCamera {
  public camera: THREE.PerspectiveCamera;
  public lockedOn = true;
  public lockedPartIndex = 0;

  // Camera spherical orientation: forward horizontal = (sin(yaw), 0, cos(yaw))
  public yaw = Math.PI; // Looking toward -Z (from +26 toward center)
  public pitch = 0.2;   // Positive = camera elevated above pivot looking slightly down

  private hunterPivotSpring: CriticallyDampedSpring3;
  private bossVirtualSpring: CriticallyDampedSpring3;
  private smoothedHunterY = 0;

  private currentDistance = 6.4;
  private currentFov = 56;

  // Screen shake state
  private shakeIntensity = 0;
  private shakeTimer = 0;

  private _aimRayDir = new THREE.Vector3(0, 0, -1);
  private _rawBossAnchor = new THREE.Vector3();
  private _desiredCamPos = new THREE.Vector3();
  private _lookTarget = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(this.currentFov, aspect, 0.25, 320);
    this.hunterPivotSpring = new CriticallyDampedSpring3(new THREE.Vector3(0, 1.6, 20));
    this.bossVirtualSpring = new CriticallyDampedSpring3(new THREE.Vector3(0, 2.2, -8));
  }

  public addShake(intensity: number, duration = 0.26): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTimer = Math.max(this.shakeTimer, duration);
  }

  public toggleLockOn(dragon: AshDragon, hunter: Hunter): boolean {
    this.lockedOn = !this.lockedOn;
    if (this.lockedOn) {
      // Pick nearest unbroken part (or head if all broken)
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < dragon.parts.length; i++) {
        const p = dragon.parts[i];
        if (p.broken) continue;
        const d = p.worldCenter.distanceTo(hunter.position);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      this.lockedPartIndex = bestIdx;
    }
    return this.lockedOn;
  }

  public cycleLockedPart(delta: number, dragon: AshDragon): DragonPartId {
    const len = dragon.parts.length;
    // Prefer cycling across unbroken parts while any remain
    if (!dragon.isAllPartsBroken()) {
      for (let step = 1; step <= len; step++) {
        const idx = (this.lockedPartIndex + Math.sign(delta || 1) * step + len * 4) % len;
        if (!dragon.parts[idx].broken) {
          this.lockedPartIndex = idx;
          break;
        }
      }
    } else {
      this.lockedPartIndex = (this.lockedPartIndex + delta + len * 4) % len;
    }
    return dragon.parts[this.lockedPartIndex].id;
  }

  public getLockedPart(dragon: AshDragon) {
    // Auto-advance if current locked part just shattered and others remain
    const cur = dragon.parts[this.lockedPartIndex];
    if (cur.broken && !dragon.isAllPartsBroken()) {
      this.cycleLockedPart(1, dragon);
    }
    return dragon.parts[this.lockedPartIndex];
  }

  public getAimDirection(): THREE.Vector3 {
    this.camera.getWorldDirection(this._aimRayDir);
    return this._aimRayDir;
  }

  public update(
    dt: number,
    lookDeltaX: number,
    lookDeltaY: number,
    hunter: Hunter,
    dragon: AshDragon,
    arenaWallRadius: number
  ): void {
    // Smooth vertical jump follow so jumping over obstacles feels airy, not jarring
    this.smoothedHunterY = damp(this.smoothedHunterY, hunter.position.y, 8.5, dt);

    // Over-the-shoulder right offset when using Heavy Bowgun!
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);
    const shoulderOffset =
      hunter.weapon === 'bowgun' ? (hunter.isAimingBowgun ? 0.68 : 0.42) : 0.22;

    const targetHunterPivot = this._desiredCamPos.set(
      hunter.position.x + rightX * shoulderOffset,
      this.smoothedHunterY + 1.56,
      hunter.position.z + rightZ * shoulderOffset
    );
    const hunterPivot = this.hunterPivotSpring.update(targetHunterPivot, 20.0, dt);

    // Compute decoupled, jitter-free Boss Virtual Anchor:
    // Base = dragon ground root + damped 30% flight lift (ignores wing/neck/jaw high-freq motion!)
    const lockedPart = this.getLockedPart(dragon);
    const partOffset = this._lookTarget.copy(lockedPart.worldCenter).sub(dragon.position);
    // Clamp skeletal offset magnitude so violent tail whips or roaring rears NEVER yank camera!
    const horizOffsetLen = Math.hypot(partOffset.x, partOffset.z);
    if (horizOffsetLen > 2.2) {
      partOffset.x *= 2.2 / horizOffsetLen;
      partOffset.z *= 2.2 / horizOffsetLen;
    }

    this._rawBossAnchor.set(
      dragon.position.x + partOffset.x * 0.45,
      clamp(1.85 + dragon.flyHeight * 0.35 + (lockedPart.worldCenter.y - 2.2) * 0.25, 1.4, 3.3),
      dragon.position.z + partOffset.z * 0.45
    );
    const smoothBossAnchor = this.bossVirtualSpring.update(this._rawBossAnchor, 4.5, dt);

    const sensitivity = hunter.isAimingBowgun ? 0.0019 : 0.0031;

    if (this.lockedOn && dragon.aiState !== 'slain') {
      const dx = smoothBossAnchor.x - hunterPivot.x;
      const dz = smoothBossAnchor.z - hunterPivot.z;
      const horizDist = Math.max(0.5, Math.hypot(dx, dz));
      const targetYaw = Math.atan2(dx, dz);

      // Allow gentle manual camera nudge, smoothly re-centering toward monster
      this.yaw -= lookDeltaX * sensitivity * 0.45;
      const yawFollowRate = Math.abs(lookDeltaX) > 1.5 ? 2.2 : 6.2;
      this.yaw = dampAngle(this.yaw, targetYaw, yawFollowRate, dt);

      // Heroic Monster Hunter over-the-shoulder pitch: keeps hunter at ~32%-36% from bottom & dragon towering!
      const dy = smoothBossAnchor.y - hunterPivot.y;
      const idealPitch = clamp(0.11 - Math.atan2(dy, Math.max(9.0, horizDist)) * 0.28, 0.04, 0.28);
      this.pitch = clamp(this.pitch + lookDeltaY * sensitivity * 0.35, 0.02, 0.42);
      this.pitch = damp(this.pitch, idealPitch, 5.2, dt);

      // Dynamic Monster Hunter close-range camera pull-back & FOV widen!
      const closeFactor = 1.0 - clamp((horizDist - 5.0) / 12.0, 0, 1);
      const targetDist = hunter.isAimingBowgun
        ? 3.85
        : lerp(5.8, 8.0, closeFactor);
      const targetFov = hunter.isAimingBowgun
        ? 44
        : lerp(54, 62, closeFactor);

      this.currentDistance = damp(this.currentDistance, targetDist, 7.5, dt);
      this.currentFov = damp(this.currentFov, targetFov, 7.5, dt);

      // Weighted LookAt: keeps optical ray near hunter's upper chest (~1.65m) so hunter never drops to bottom edge!
      this._lookTarget.set(
        lerp(hunterPivot.x, smoothBossAnchor.x, 0.34),
        clamp(
          lerp(hunterPivot.y - 0.06, smoothBossAnchor.y - 0.15, 0.28),
          hunterPivot.y - 0.25,
          hunterPivot.y + 0.45
        ),
        lerp(hunterPivot.z, smoothBossAnchor.z, 0.34)
      );
    } else {
      // Free 360° Orbit Camera (great for exploring arena & walking up to coliseum spectators!)
      this.yaw -= lookDeltaX * sensitivity;
      this.pitch = clamp(this.pitch + lookDeltaY * sensitivity, -0.12, 0.72);

      const targetDist = hunter.isAimingBowgun ? 3.7 : 5.8;
      const targetFov = hunter.isAimingBowgun ? 44 : 55;
      this.currentDistance = damp(this.currentDistance, targetDist, 8.5, dt);
      this.currentFov = damp(this.currentFov, targetFov, 8.5, dt);

      this._lookTarget.set(
        hunterPivot.x + Math.sin(this.yaw) * 4.2,
        hunterPivot.y + 0.02 - Math.sin(this.pitch) * 2.2,
        hunterPivot.z + Math.cos(this.yaw) * 4.2
      );
    }

    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Place camera behind hunter along (-sin(yaw), +sin(pitch), -cos(yaw)) at heroic shoulder height
    const cosP = Math.cos(this.pitch);
    let camX = hunterPivot.x - Math.sin(this.yaw) * cosP * this.currentDistance;
    let camY = hunterPivot.y + Math.sin(this.pitch) * this.currentDistance + 0.08;
    let camZ = hunterPivot.z - Math.cos(this.yaw) * cosP * this.currentDistance;

    // Soft collision against coliseum stands & arena floor
    const camRadial = Math.hypot(camX, camZ);
    const maxCamR = arenaWallRadius + 1.8;
    if (camRadial > maxCamR) {
      camX *= maxCamR / camRadial;
      camZ *= maxCamR / camRadial;
      camY += (camRadial - maxCamR) * 0.25;
    }
    camY = Math.max(0.75, camY);

    // Apply directional combat screen shake
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const mag = this.shakeIntensity * (this.shakeTimer / 0.26);
      camX += (Math.random() - 0.5) * mag;
      camY += (Math.random() - 0.5) * mag;
      camZ += (Math.random() - 0.5) * mag;
      if (this.shakeTimer <= 0) this.shakeIntensity = 0;
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this._lookTarget);
  }
}
