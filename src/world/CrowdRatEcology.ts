import * as THREE from 'three';
import { clamp, createSeededRandom, lerp } from '../core/math';
import { EcologyStats } from '../core/types';
import { DragonFlameRay } from '../entities/AshDragon';
import { MeshSculptor } from '../gfx/MeshSculptor';
import { VfxSystem } from '../vfx/VfxSystem';
import { SpectatorSeat } from './ArenaWorld';

type SpectatorState = 'alive' | 'burning' | 'corpse' | 'consumed';
type RatState = 'inactive' | 'emerging' | 'feasting' | 'scattering' | 'flaming_panic' | 'charcoal';

interface SpectatorUnit {
  index: number;
  state: SpectatorState;
  pos: THREE.Vector3;
  baseY: number;
  facing: number;
  tier: number;
  timer: number;
  remainAmount: number; // 1.0 -> 0.0 as rats devour corpse
  ratsSpawned: boolean;
  cheerPhase: number;
  tunicColor: THREE.Color;
}

interface RatUnit {
  index: number;
  state: RatState;
  pos: THREE.Vector3;
  yaw: number;
  speed: number;
  targetCorpseIdx: number;
  feastAngle: number;
  originCrevice: THREE.Vector3;
  panicTimer: number;
  burnDuration: number; // ~5.0 seconds!
  zigZagTimer: number;
  scurryPhase: number;
}

export class CrowdRatEcology {
  private group: THREE.Group;
  private spectators: SpectatorUnit[] = [];
  private rats: RatUnit[] = [];
  private readonly maxRats = 160;

  private spectatorBodyMesh!: THREE.InstancedMesh;
  private spectatorHeadMesh!: THREE.InstancedMesh;
  private ratMesh!: THREE.InstancedMesh;

  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();
  private _toUnit = new THREE.Vector3();

  public onSpectatorsIgnited?: (count: number) => void;
  public onRatsSwarming?: () => void;
  public onRatsIgnited?: (count: number) => void;

  private screamCooldown = 0;
  private ratToastCooldown = 0;
  private fireRatToastCooldown = 0;

  constructor(scene: THREE.Scene, seats: SpectatorSeat[]) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.initSpectators(seats);
    this.initRats();
  }

  private initSpectators(seats: SpectatorSeat[]): void {
    const rng = createSeededRandom(7788);
    const count = seats.length;

    // Sculpted robed coliseum spectator silhouette (with draped mantle & cheering arms!)
    const torsoGeo = MeshSculptor.createSpectatorFigureGeometry();
    const torsoMat = new THREE.MeshStandardMaterial({
      roughness: 0.82,
      metalness: 0.08,
    });

    const headGeo = new THREE.SphereGeometry(0.145, 8, 8);
    const headMat = new THREE.MeshStandardMaterial({
      roughness: 0.8,
      metalness: 0.05,
    });

    this.spectatorBodyMesh = new THREE.InstancedMesh(torsoGeo, torsoMat, count);
    this.spectatorBodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spectatorBodyMesh.castShadow = true;
    this.spectatorBodyMesh.frustumCulled = false;

    this.spectatorHeadMesh = new THREE.InstancedMesh(headGeo, headMat, count);
    this.spectatorHeadMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spectatorHeadMesh.frustumCulled = false;

    const palette = [0x6e473b, 0x4c5866, 0x735d3f, 0x5c3a3a, 0x4b5345, 0x6b5344];

    for (let i = 0; i < count; i++) {
      const s = seats[i];
      const col = new THREE.Color(palette[Math.floor(rng() * palette.length)]);
      col.multiplyScalar(0.75 + rng() * 0.4);

      this.spectators.push({
        index: i,
        state: 'alive',
        pos: s.position.clone(),
        baseY: s.position.y,
        facing: s.facingAngle,
        tier: s.tier,
        timer: 0,
        remainAmount: 1.0,
        ratsSpawned: false,
        cheerPhase: rng() * Math.PI * 2,
        tunicColor: col,
      });

      this.spectatorBodyMesh.setColorAt(i, col);
      this.spectatorHeadMesh.setColorAt(i, this.tempColor.setHex(0xd4b299));
    }

    this.group.add(this.spectatorBodyMesh);
    this.group.add(this.spectatorHeadMesh);
  }

  private initRats(): void {
    // Sleek rodent silhouette: elongated body + pointed snout + trailing tail combined
    const ratGeo = new THREE.ConeGeometry(0.13, 0.52, 7);
    ratGeo.rotateX(Math.PI * 0.5); // Pointed snout faces +Z!
    ratGeo.scale(0.85, 0.65, 1.0);
    ratGeo.translate(0, 0.08, 0);

    const ratMat = new THREE.MeshStandardMaterial({
      roughness: 0.78,
      metalness: 0.06,
    });

    this.ratMesh = new THREE.InstancedMesh(ratGeo, ratMat, this.maxRats);
    this.ratMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ratMesh.castShadow = true;
    this.ratMesh.frustumCulled = false;

    for (let i = 0; i < this.maxRats; i++) {
      this.rats.push({
        index: i,
        state: 'inactive',
        pos: new THREE.Vector3(0, -99, 0),
        yaw: 0,
        speed: 5.5,
        targetCorpseIdx: -1,
        feastAngle: 0,
        originCrevice: new THREE.Vector3(),
        panicTimer: 0,
        burnDuration: 5.0,
        zigZagTimer: 0,
        scurryPhase: Math.random() * Math.PI * 2,
      });

      this.dummy.position.set(0, -99, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.ratMesh.setMatrixAt(i, this.dummy.matrix);
      this.ratMesh.setColorAt(i, this.tempColor.setHex(0x3d3530));
    }

    this.group.add(this.ratMesh);
  }

  /**
   * Helps Dragon AI aim breath toward stands:
   * Prioritizes corpses currently swarmed by FEASTING rats (so players witness greedy rats getting ignited!),
   * otherwise picks an alive spectator cluster!
   */
  public getPreferredDragonTargetAngle(): number | null {
    // 1. Check if any rats are currently FEASTING on a corpse!
    for (let i = 0; i < this.rats.length; i++) {
      const r = this.rats[i];
      if (r.state === 'feasting' && r.targetCorpseIdx >= 0) {
        const c = this.spectators[r.targetCorpseIdx];
        if (c && c.state === 'corpse') {
          return Math.atan2(c.pos.x, c.pos.z);
        }
      }
    }
    // 2. Otherwise pick an alive front/mid-row spectator
    const start = Math.floor(Math.random() * this.spectators.length);
    for (let k = 0; k < this.spectators.length; k++) {
      const s = this.spectators[(start + k) % this.spectators.length];
      if (s.state === 'alive' && s.tier <= 1) {
        return Math.atan2(s.pos.x, s.pos.z);
      }
    }
    return null;
  }

  /**
   * Direct trigger helper (also useful for deterministic automated verification or special breath hits).
   */
  public igniteSpectatorsNearAngle(angleRad: number, arcHalfRad = 0.22): number {
    let ignited = 0;
    for (let i = 0; i < this.spectators.length; i++) {
      const s = this.spectators[i];
      if (s.state !== 'alive') continue;
      const sAng = Math.atan2(s.pos.x, s.pos.z);
      let diff = Math.abs(sAng - angleRad) % (Math.PI * 2);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff <= arcHalfRad) {
        s.state = 'burning';
        s.timer = 0;
        ignited++;
      }
    }
    if (ignited > 0 && this.onSpectatorsIgnited && this.screamCooldown <= 0) {
      this.screamCooldown = 2.0;
      this.onSpectatorsIgnited(ignited);
    }
    return ignited;
  }

  private spawnRatSwarmForCorpse(corpseIdx: number): void {
    const corpse = this.spectators[corpseIdx];
    const swarmSize = 7;
    let spawned = 0;
    const radialAngle = Math.atan2(corpse.pos.x, corpse.pos.z);

    for (let i = 0; i < this.rats.length && spawned < swarmSize; i++) {
      const r = this.rats[i];
      if (r.state !== 'inactive') continue;

      const angleJitter = radialAngle + (Math.random() - 0.5) * 0.16;
      const spawnRadius = Math.hypot(corpse.pos.x, corpse.pos.z) + 3.2 + Math.random() * 1.4;

      r.state = 'emerging';
      // radialAngle = atan2(x, z), so X = sin(angle) * R and Z = cos(angle) * R!
      r.originCrevice.set(
        Math.sin(angleJitter) * spawnRadius,
        corpse.baseY,
        Math.cos(angleJitter) * spawnRadius
      );
      r.pos.copy(r.originCrevice);
      r.targetCorpseIdx = corpseIdx;
      r.feastAngle = (spawned / swarmSize) * Math.PI * 2 + Math.random() * 0.3;
      r.speed = 5.8 + Math.random() * 1.8;
      r.panicTimer = 0;
      spawned++;
    }

    if (spawned > 0 && this.onRatsSwarming && this.ratToastCooldown <= 0) {
      this.ratToastCooldown = 5.0;
      this.onRatsSwarming();
    }
  }

  private isPointInFlameRay(pos: THREE.Vector3, flame: DragonFlameRay): boolean {
    if (!flame.active) return false;
    this._toUnit.copy(pos).sub(flame.origin);
    const dist = this._toUnit.length();
    if (dist > flame.range || dist < 0.5) return false;
    // Check horizontal + permissive vertical cone so tiered bleachers get swept reliably!
    const horizDot =
      (this._toUnit.x * flame.direction.x + this._toUnit.z * flame.direction.z) /
      (Math.hypot(this._toUnit.x, this._toUnit.z) *
        Math.max(0.001, Math.hypot(flame.direction.x, flame.direction.z)));
    return horizDot >= flame.coneHalfAngleCos && Math.abs(pos.y - flame.origin.y) < 5.5;
  }

  public update(dt: number, elapsed: number, flame: DragonFlameRay, vfx: VfxSystem): void {
    this.screamCooldown = Math.max(0, this.screamCooldown - dt);
    this.ratToastCooldown = Math.max(0, this.ratToastCooldown - dt);
    this.fireRatToastCooldown = Math.max(0, this.fireRatToastCooldown - dt);

    let newlyIgnitedSpectators = 0;
    let newlyIgnitedRats = 0;

    // --- 1. Update Spectators ---
    for (let i = 0; i < this.spectators.length; i++) {
      const s = this.spectators[i];

      if (s.state === 'alive') {
        if (this.isPointInFlameRay(s.pos, flame)) {
          s.state = 'burning';
          s.timer = 0;
          newlyIgnitedSpectators++;
        } else {
          // Animated cheering & bobbing in stands
          const cheer = Math.max(0, Math.sin(elapsed * 4.5 + s.cheerPhase));
          this.dummy.position.set(s.pos.x, s.baseY + cheer * 0.14, s.pos.z);
          this.dummy.rotation.set(0, s.facing + Math.sin(elapsed * 2 + s.cheerPhase) * 0.15, 0);
          this.dummy.scale.set(1, 1 + cheer * 0.08, 1);
          this.dummy.updateMatrix();
          this.spectatorBodyMesh.setMatrixAt(i, this.dummy.matrix);
          this.spectatorBodyMesh.setColorAt(i, s.tunicColor);

          this.dummy.position.set(s.pos.x, s.baseY + 1.06 + cheer * 0.18, s.pos.z);
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.spectatorHeadMesh.setMatrixAt(i, this.dummy.matrix);
          this.spectatorHeadMesh.setColorAt(i, this.tempColor.setHex(0xd4b299));
        }
      }

      if (s.state === 'burning') {
        s.timer += dt;
        // Painful writhing on fire for 2.5s before dying & becoming a charred corpse!
        const writheX = Math.sin(elapsed * 24 + s.cheerPhase) * 0.25;
        const writheZ = Math.cos(elapsed * 21 + s.cheerPhase) * 0.25;
        this.dummy.position.set(s.pos.x + writheX * 0.35, s.baseY, s.pos.z + writheZ * 0.35);
        this.dummy.rotation.set(writheX, s.facing + elapsed * 7, writheZ);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.spectatorBodyMesh.setMatrixAt(i, this.dummy.matrix);
        this.spectatorBodyMesh.setColorAt(i, this.tempColor.setHex(0xff5511));

        this.dummy.position.set(
          s.pos.x + writheX * 0.5,
          s.baseY + 1.04,
          s.pos.z + writheZ * 0.5
        );
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.spectatorHeadMesh.setMatrixAt(i, this.dummy.matrix);
        this.spectatorHeadMesh.setColorAt(i, this.tempColor.setHex(0xffaa33));

        if (Math.random() < 0.55) {
          vfx.emitEntityFlame(s.pos.x, s.baseY + 0.55, s.pos.z, 0.95);
        }

        if (s.timer >= 2.5) {
          s.state = 'corpse';
          s.timer = 0;
          s.remainAmount = 1.0;
          s.ratsSpawned = false;
        }
      } else if (s.state === 'corpse') {
        s.timer += dt;
        // Spawn hungry rat swarm shortly after corpse forms!
        if (!s.ratsSpawned && s.timer >= 0.75) {
          s.ratsSpawned = true;
          this.spawnRatSwarmForCorpse(i);
        }

        // Lying collapsed as blackened charred corpse (shrinks as rats devour remains!)
        const remScale = clamp(s.remainAmount, 0.15, 1.0);
        this.dummy.position.set(s.pos.x, s.baseY + 0.14, s.pos.z);
        this.dummy.rotation.set(Math.PI * 0.47, s.facing + 0.4, 0);
        this.dummy.scale.set(0.92 * remScale, 0.88 * remScale, 0.65 * remScale);
        this.dummy.updateMatrix();
        this.spectatorBodyMesh.setMatrixAt(i, this.dummy.matrix);
        this.spectatorBodyMesh.setColorAt(i, this.tempColor.setHex(0x161211));

        this.dummy.position.set(
          s.pos.x + Math.sin(s.facing + 0.4) * 0.75 * remScale,
          s.baseY + 0.14,
          s.pos.z + Math.cos(s.facing + 0.4) * 0.75 * remScale
        );
        this.dummy.scale.setScalar(0.85 * remScale);
        this.dummy.updateMatrix();
        this.spectatorHeadMesh.setMatrixAt(i, this.dummy.matrix);
        this.spectatorHeadMesh.setColorAt(i, this.tempColor.setHex(0x151110));

        if (s.remainAmount <= 0.02) {
          s.state = 'consumed';
          this.dummy.position.set(0, -99, 0);
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.spectatorBodyMesh.setMatrixAt(i, this.dummy.matrix);
          this.spectatorHeadMesh.setMatrixAt(i, this.dummy.matrix);
        }
      }
    }

    if (newlyIgnitedSpectators > 0 && this.onSpectatorsIgnited && this.screamCooldown <= 0) {
      this.screamCooldown = 2.2;
      this.onSpectatorsIgnited(newlyIgnitedSpectators);
    }

    // --- 2. Update Rat Swarm State Machine ---
    for (let i = 0; i < this.rats.length; i++) {
      const r = this.rats[i];
      if (r.state === 'inactive') continue;

      if (r.state === 'emerging') {
        const corpse = this.spectators[r.targetCorpseIdx];
        if (!corpse || corpse.state !== 'corpse') {
          r.state = 'scattering';
        } else {
          const tx = corpse.pos.x + Math.cos(r.feastAngle) * 0.55;
          const tz = corpse.pos.z + Math.sin(r.feastAngle) * 0.55;
          const dx = tx - r.pos.x;
          const dz = tz - r.pos.z;
          const dist = Math.hypot(dx, dz);
          r.yaw = Math.atan2(dx, dz);

          if (dist < 0.22) {
            r.state = 'feasting';
          } else {
            r.pos.x += (dx / dist) * r.speed * dt;
            r.pos.z += (dz / dist) * r.speed * dt;
            r.pos.y = lerp(r.pos.y, corpse.baseY, 8 * dt);
          }

          if (this.isPointInFlameRay(r.pos, flame)) {
            this.igniteRat(r);
            newlyIgnitedRats++;
          }
        }
      } else if (r.state === 'feasting') {
        // CRITICAL GAMEPLAY RULE (#09):
        // While feasting on the corpse, rats FORGET TO FLEE when dragon fire approaches!
        // If dragon breath sweeps them, they catch fire!
        if (this.isPointInFlameRay(r.pos, flame)) {
          this.igniteRat(r);
          newlyIgnitedRats++;
        } else {
          const corpse = this.spectators[r.targetCorpseIdx];
          if (!corpse || corpse.state !== 'corpse' || corpse.remainAmount <= 0.02) {
            // Finished devouring corpse -> scatter away!
            r.state = 'scattering';
          } else {
            // Greedy nibbling motion around corpse (~9.5s for full swarm to devour)
            corpse.remainAmount = Math.max(0, corpse.remainAmount - dt * 0.017);
            const nibble = Math.sin(elapsed * 26 + r.scurryPhase) * 0.09;
            r.pos.x = corpse.pos.x + Math.cos(r.feastAngle) * (0.48 + nibble);
            r.pos.z = corpse.pos.z + Math.sin(r.feastAngle) * (0.48 + nibble);
            r.pos.y = corpse.baseY;
            r.yaw = Math.atan2(corpse.pos.x - r.pos.x, corpse.pos.z - r.pos.z);
          }
        }
      } else if (r.state === 'scattering') {
        const dx = r.originCrevice.x - r.pos.x;
        const dz = r.originCrevice.z - r.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.35) {
          r.state = 'inactive';
          this.dummy.position.set(0, -99, 0);
          this.dummy.scale.setScalar(0.0001);
          this.dummy.updateMatrix();
          this.ratMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        r.yaw = Math.atan2(dx, dz);
        r.pos.x += (dx / dist) * (r.speed * 1.15) * dt;
        r.pos.z += (dz / dist) * (r.speed * 1.15) * dt;
      } else if (r.state === 'flaming_panic') {
        // Ignited rat runs wildly carrying flames for ~5 seconds, then burns into charcoal!
        r.panicTimer += dt;
        r.zigZagTimer -= dt;
        if (r.zigZagTimer <= 0) {
          r.zigZagTimer = 0.22 + Math.random() * 0.32;
          // Bias panic direction inward onto arena floor & along stands so player clearly sees flaming rats running!
          const toCenterYaw = Math.atan2(-r.pos.x, -r.pos.z);
          const radialDist = Math.hypot(r.pos.x, r.pos.z);
          if (radialDist > 38.2) {
            r.yaw = toCenterYaw + (Math.random() - 0.5) * 1.3;
          } else {
            r.yaw += (Math.random() - 0.5) * 2.4;
          }
        }

        const panicSpeed = 7.4;
        r.pos.x += Math.sin(r.yaw) * panicSpeed * dt;
        r.pos.z += Math.cos(r.yaw) * panicSpeed * dt;

        // Drop smoothly from front stands onto arena stone floor if running inside r < 38.5!
        const rad = Math.hypot(r.pos.x, r.pos.z);
        if (rad < 38.5) {
          r.pos.y = Math.max(0, r.pos.y - 6.5 * dt);
        } else if (rad > 45.0) {
          r.pos.x *= 45.0 / rad;
          r.pos.z *= 45.0 / rad;
          r.yaw += Math.PI * 0.8;
        }

        // Trail bright fire & embers while fleeing!
        if (Math.random() < 0.75) {
          vfx.emitEntityFlame(r.pos.x, r.pos.y + 0.14, r.pos.z, 0.55);
        }

        if (r.panicTimer >= r.burnDuration) {
          r.state = 'charcoal';
          vfx.addScorchMark(r.pos.x, r.pos.z, 0.28);
        }
      }

      // Render rat matrix & color
      if (r.state === 'charcoal') {
        // Burned to death -> blackened shriveled charcoal lump!
        this.dummy.position.set(r.pos.x, r.pos.y + 0.04, r.pos.z);
        this.dummy.rotation.set(0, r.yaw, 0.45);
        this.dummy.scale.set(0.82, 0.58, 0.72);
        this.dummy.updateMatrix();
        this.ratMesh.setMatrixAt(i, this.dummy.matrix);
        this.ratMesh.setColorAt(i, this.tempColor.setHex(0x110e0d));
      } else {
        const hop = Math.abs(Math.sin(elapsed * 22 + r.scurryPhase)) * 0.06;
        this.dummy.position.set(r.pos.x, r.pos.y + hop, r.pos.z);
        this.dummy.rotation.set(0, r.yaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.ratMesh.setMatrixAt(i, this.dummy.matrix);

        if (r.state === 'flaming_panic') {
          this.ratMesh.setColorAt(i, this.tempColor.setHex(0xff6a14));
        } else {
          this.ratMesh.setColorAt(i, this.tempColor.setHex(0x463c35));
        }
      }
    }

    if (newlyIgnitedRats > 0 && this.onRatsIgnited && this.fireRatToastCooldown <= 0) {
      this.fireRatToastCooldown = 3.5;
      this.onRatsIgnited(newlyIgnitedRats);
    }

    this.spectatorBodyMesh.instanceMatrix.needsUpdate = true;
    this.spectatorHeadMesh.instanceMatrix.needsUpdate = true;
    if (this.spectatorBodyMesh.instanceColor) this.spectatorBodyMesh.instanceColor.needsUpdate = true;
    if (this.spectatorHeadMesh.instanceColor) this.spectatorHeadMesh.instanceColor.needsUpdate = true;

    this.ratMesh.instanceMatrix.needsUpdate = true;
    if (this.ratMesh.instanceColor) this.ratMesh.instanceColor.needsUpdate = true;
  }

  private igniteRat(r: RatUnit): void {
    r.state = 'flaming_panic';
    r.panicTimer = 0;
    r.burnDuration = 4.8 + Math.random() * 0.45; // ~5 seconds!
    r.zigZagTimer = 0;
  }

  /**
   * Ignites any currently feasting rats on a corpse (used when dragon breath sweeps their corpse).
   */
  public igniteFeastingRats(): number {
    let count = 0;
    for (let i = 0; i < this.rats.length; i++) {
      if (this.rats[i].state === 'feasting') {
        this.igniteRat(this.rats[i]);
        count++;
      }
    }
    if (count > 0 && this.onRatsIgnited) {
      this.onRatsIgnited(count);
    }
    return count;
  }

  public getStats(): EcologyStats {
    let spectatorsAlive = 0;
    let charredCorpses = 0;
    let activeRats = 0;
    let flamingRats = 0;
    let charcoalCount = 0;

    for (let i = 0; i < this.spectators.length; i++) {
      const st = this.spectators[i].state;
      if (st === 'alive') spectatorsAlive++;
      else if (st === 'corpse') charredCorpses++;
    }
    for (let i = 0; i < this.rats.length; i++) {
      const st = this.rats[i].state;
      if (st === 'emerging' || st === 'feasting' || st === 'scattering') activeRats++;
      else if (st === 'flaming_panic') {
        activeRats++;
        flamingRats++;
      } else if (st === 'charcoal') {
        charcoalCount++;
      }
    }

    return {
      spectatorsAlive,
      charredCorpses,
      activeRats,
      flamingRats,
      charcoalCount,
    };
  }
}
