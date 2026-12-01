import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp, shortestAngleDiff, smoothstep } from '../core/math';
import { DragonPartId, DragonPartState } from '../core/types';
import { MeshSculptor } from '../gfx/MeshSculptor';
import { ProceduralTextures } from '../gfx/ProceduralTextures';
import { VfxSystem } from '../vfx/VfxSystem';

export type DragonAiState =
  | 'intro_roar'
  | 'stalk'
  | 'sweeping_breath'
  | 'stand_inferno'
  | 'tail_swipe'
  | 'wing_swoop'
  | 'toppled'
  | 'slain';

export interface DragonFlameRay {
  active: boolean;
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  range: number;
  coneHalfAngleCos: number;
}

export interface DragonBodyAttackHit {
  active: boolean;
  center: THREE.Vector3;
  radius: number;
  damage: number;
}

export class AshDragon {
  public root: THREE.Group;
  public position = new THREE.Vector3(0, 0, -8);
  public yaw = 0; // +Z forward (towards hunter at +20)
  public flyHeight = 0;

  public aiState: DragonAiState = 'intro_roar';
  public stateTimer = 0;
  public stateDuration = 2.1;
  public enraged = false;

  // 5 Breakable Parts (Win Condition = Break ALL 5 parts!)
  public parts: DragonPartState[];
  public partOrder: DragonPartId[] = ['head', 'chest', 'leftWing', 'rightWing', 'tail'];

  // Anatomical hierarchy
  private bodyPivot!: THREE.Group;
  private chestCoreMesh!: THREE.Mesh;
  private chestCageGroup!: THREE.Group;
  private chestCoreMat!: THREE.MeshStandardMaterial;

  private neckSegs: THREE.Group[] = [];
  private headGroup!: THREE.Group;
  private lowerJaw!: THREE.Group;
  private mouthAnchor!: THREE.Object3D;
  private intactHornsGroup!: THREE.Group;
  private brokenHornsGroup!: THREE.Group;

  private wingLShoulder!: THREE.Group;
  private wingLElbow!: THREE.Group;
  private wingLMembraneIntact!: THREE.Mesh;
  private wingLMembraneTorn!: THREE.Mesh;
  private wingLHitAnchor!: THREE.Object3D;

  private wingRShoulder!: THREE.Group;
  private wingRElbow!: THREE.Group;
  private wingRMembraneIntact!: THREE.Mesh;
  private wingRMembraneTorn!: THREE.Mesh;
  private wingRHitAnchor!: THREE.Object3D;

  private legs: Array<{ hip: THREE.Group; knee: THREE.Group; phaseOffset: number }> = [];
  private tailSegs: THREE.Group[] = [];
  private severedTailProp: THREE.Group | null = null;

  private sceneRef: THREE.Scene;
  private walkCycle = 0;
  private attackCounter = 0;
  private swoopStart = new THREE.Vector3();
  private swoopTarget = new THREE.Vector3();
  private breathBaseYaw = 0;
  private hitHunterThisMove = false;

  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();

  public onRoar?: () => void;
  public onBreathStart?: () => void;
  public onPartBroken?: (part: DragonPartState, brokenCount: number, totalCount: number) => void;

  constructor(scene: THREE.Scene) {
    this.sceneRef = scene;
    this.root = new THREE.Group();
    this.root.position.copy(this.position);
    scene.add(this.root);

    this.parts = [
      {
        id: 'head',
        name: '头部龙角',
        shortName: '头部',
        hp: 300,
        maxHp: 300,
        broken: false,
        meleeMult: 1.38,
        rangedMult: 1.28,
        hitRadius: 1.65,
        worldCenter: new THREE.Vector3(),
      },
      {
        id: 'chest',
        name: '胸腔焰核',
        shortName: '胸核',
        hp: 320,
        maxHp: 320,
        broken: false,
        meleeMult: 1.2,
        rangedMult: 1.45,
        hitRadius: 1.95,
        worldCenter: new THREE.Vector3(),
      },
      {
        id: 'leftWing',
        name: '左翼翼膜',
        shortName: '左翼',
        hp: 250,
        maxHp: 250,
        broken: false,
        meleeMult: 1.1,
        rangedMult: 1.55,
        hitRadius: 2.35,
        worldCenter: new THREE.Vector3(),
      },
      {
        id: 'rightWing',
        name: '右翼翼膜',
        shortName: '右翼',
        hp: 250,
        maxHp: 250,
        broken: false,
        meleeMult: 1.1,
        rangedMult: 1.55,
        hitRadius: 2.35,
        worldCenter: new THREE.Vector3(),
      },
      {
        id: 'tail',
        name: '熔岩龙尾',
        shortName: '龙尾',
        hp: 280,
        maxHp: 280,
        broken: false,
        meleeMult: 1.52,
        rangedMult: 1.0,
        hitRadius: 1.85,
        worldCenter: new THREE.Vector3(),
      },
    ];

    this.buildSculptedDragonMesh();
    this.updatePartWorldCenters();
  }

  public getPart(id: DragonPartId): DragonPartState {
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i].id === id) return this.parts[i];
    }
    return this.parts[0];
  }

  public getBrokenCount(): number {
    let c = 0;
    for (let i = 0; i < this.parts.length; i++) {
      if (this.parts[i].broken) c++;
    }
    return c;
  }

  public isAllPartsBroken(): boolean {
    return this.getBrokenCount() === this.parts.length;
  }

  private buildSculptedDragonMesh(): void {
    const scaleMaps = ProceduralTextures.createDragonScaleMaps();
    const scaleMat = new THREE.MeshStandardMaterial({
      map: scaleMaps.map,
      normalMap: scaleMaps.normalMap,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: scaleMaps.roughnessMap,
      emissive: new THREE.Color(0xff4c10),
      emissiveMap: scaleMaps.emissiveMap,
      emissiveIntensity: 0.95,
      roughness: 0.55,
      metalness: 0.25,
    });

    const hornBoneMat = new THREE.MeshStandardMaterial({
      color: 0x3b302a,
      roughness: 0.42,
      metalness: 0.35,
    });

    const brokenScarMat = new THREE.MeshStandardMaterial({
      color: 0xff5a18,
      emissive: new THREE.Color(0xd93800),
      emissiveIntensity: 1.4,
      roughness: 0.5,
    });

    const wingMembraneMat = new THREE.MeshStandardMaterial({
      color: 0x451c16,
      emissive: new THREE.Color(0x521205),
      emissiveIntensity: 0.45,
      roughness: 0.72,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    this.chestCoreMat = new THREE.MeshStandardMaterial({
      color: 0xffaa44,
      emissive: new THREE.Color(0xff5500),
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });

    // Body pivot at hip/shoulder height y = 2.35m
    this.bodyPivot = new THREE.Group();
    this.bodyPivot.position.set(0, 2.35, 0);
    this.root.add(this.bodyPivot);

    const torsoMesh = new THREE.Mesh(MeshSculptor.createDragonTorso(4.9), scaleMat);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    this.bodyPivot.add(torsoMesh);

    // Dorsal obsidian ridge spikes along spine
    for (let i = 0; i < 8; i++) {
      const z = lerp(-2.1, 2.1, i / 7);
      const h = 0.45 + Math.sin((i / 7) * Math.PI) * 0.45;
      const spike = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(0, 0.95, z),
            new THREE.Vector3(0, 0.95 + h * 0.65, z - 0.16),
            new THREE.Vector3(0, 0.95 + h, z - 0.38),
          ],
          0.14,
          0.015,
          6,
          6
        ),
        hornBoneMat
      );
      spike.castShadow = true;
      this.bodyPivot.add(spike);
    }

    // Blazing Molten Chest Core & Rib Armor Cage (Breakable Part: 'chest')
    this.chestCoreMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 16, 14),
      this.chestCoreMat
    );
    this.chestCoreMesh.scale.set(1.05, 0.88, 1.25);
    this.chestCoreMesh.position.set(0, -0.58, 1.38);
    this.bodyPivot.add(this.chestCoreMesh);

    this.chestCageGroup = new THREE.Group();
    this.chestCageGroup.position.set(0, -0.58, 1.38);
    for (let r = -1; r <= 1; r++) {
      for (const s of [-1, 1] as const) {
        const rib = new THREE.Mesh(
          MeshSculptor.createCurvedHorn(
            [
              new THREE.Vector3(s * 0.72, 0.25, r * 0.32),
              new THREE.Vector3(s * 0.55, -0.35, r * 0.34),
              new THREE.Vector3(s * 0.08, -0.58, r * 0.36),
            ],
            0.09,
            0.04,
            6,
            6
          ),
          hornBoneMat
        );
        this.chestCageGroup.add(rib);
      }
    }
    this.bodyPivot.add(this.chestCageGroup);

    // 3-Segment Muscular Neck + Fierce Horned Skull (Breakable Part: 'head')
    let neckParent: THREE.Group = this.bodyPivot;
    for (let n = 0; n < 3; n++) {
      const seg = new THREE.Group();
      if (n === 0) {
        seg.position.set(0, 0.38, 2.15);
      } else {
        seg.position.set(0, 0.24, 0.76);
      }
      const r = lerp(0.72, 0.48, n / 3);
      const neckCyl = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.86, r, 0.92, 12),
        scaleMat
      );
      neckCyl.rotation.x = Math.PI * 0.42;
      neckCyl.position.set(0, 0.1, 0.38);
      neckCyl.castShadow = true;
      seg.add(neckCyl);

      neckParent.add(seg);
      this.neckSegs.push(seg);
      neckParent = seg;
    }

    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.18, 0.72);
    neckParent.add(this.headGroup);

    const skull = new THREE.Mesh(MeshSculptor.createDragonSkull(), scaleMat);
    skull.castShadow = true;
    this.headGroup.add(skull);

    // Glowing fierce dragon eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
    for (const s of [-1, 1] as const) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), eyeMat);
      eye.scale.set(0.6, 0.8, 1.5);
      eye.position.set(s * 0.36, 0.2, 0.45);
      this.headGroup.add(eye);
    }

    // Upper fangs
    const fangMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.35 });
    for (const s of [-1, 1] as const) {
      for (let f = 0; f < 4; f++) {
        const fang = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.22, 6), fangMat);
        fang.rotation.x = Math.PI;
        fang.position.set(s * lerp(0.32, 0.16, f / 3), -0.16, lerp(0.45, 1.18, f / 3));
        this.headGroup.add(fang);
      }
    }

    // Articulated Lower Jaw + Throat Flame Glow
    this.lowerJaw = new THREE.Group();
    this.lowerJaw.position.set(0, -0.11, 0.12);
    this.headGroup.add(this.lowerJaw);

    const jawMesh = new THREE.Mesh(MeshSculptor.createDragonLowerJaw(), scaleMat);
    jawMesh.castShadow = true;
    this.lowerJaw.add(jawMesh);

    // Lower fangs
    for (const s of [-1, 1] as const) {
      const lFang = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.17, 6), fangMat);
      lFang.position.set(s * 0.16, 0.09, 0.88);
      this.lowerJaw.add(lFang);
    }

    const throatFire = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xff7711 })
    );
    throatFire.position.set(0, 0.04, 0.35);
    this.lowerJaw.add(throatFire);

    this.mouthAnchor = new THREE.Object3D();
    this.mouthAnchor.position.set(0, -0.05, 1.28);
    this.headGroup.add(this.mouthAnchor);

    // Twin Grand Swept Horns (Intact vs Shattered Stumps!)
    this.intactHornsGroup = new THREE.Group();
    this.brokenHornsGroup = new THREE.Group();
    this.brokenHornsGroup.visible = false;
    this.headGroup.add(this.intactHornsGroup);
    this.headGroup.add(this.brokenHornsGroup);

    for (const s of [-1, 1] as const) {
      const grandHorn = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(s * 0.28, 0.32, 0.08),
            new THREE.Vector3(s * 0.62, 0.68, -0.45),
            new THREE.Vector3(s * 0.85, 1.15, -1.18),
            new THREE.Vector3(s * 0.68, 1.48, -1.72),
          ],
          0.16,
          0.018,
          14,
          8
        ),
        hornBoneMat
      );
      grandHorn.castShadow = true;
      this.intactHornsGroup.add(grandHorn);

      const stump = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(s * 0.28, 0.32, 0.08),
            new THREE.Vector3(s * 0.52, 0.54, -0.28),
          ],
          0.16,
          0.11,
          6,
          7
        ),
        brokenScarMat
      );
      this.brokenHornsGroup.add(stump);
    }

    // Dual Articulated Dragon Wings (Breakable Parts: 'leftWing' = +X, 'rightWing' = -X)
    const buildWing = (side: 1 | -1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.92, 0.65, 1.25);
      this.bodyPivot.add(shoulder);

      const humerus = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(side * 1.15, 0.45, 0.42),
            new THREE.Vector3(side * 2.2, 0.55, 0.85),
          ],
          0.18,
          0.12,
          8,
          7
        ),
        scaleMat
      );
      humerus.castShadow = true;
      shoulder.add(humerus);

      const elbow = new THREE.Group();
      elbow.position.set(side * 2.15, 0.52, 0.82);
      shoulder.add(elbow);

      // Wing leading edge & bone fingers
      const fingerTips = [
        new THREE.Vector3(side * 4.3, 0.15, 0.52),
        new THREE.Vector3(side * 4.1, -0.05, -0.85),
        new THREE.Vector3(side * 2.4, -0.1, -1.95),
        new THREE.Vector3(side * 0.8, -0.12, -2.1),
      ];
      for (let f = 0; f < fingerTips.length; f++) {
        const rib = new THREE.Mesh(
          MeshSculptor.createCurvedHorn(
            [
              new THREE.Vector3(0, 0, 0),
              fingerTips[f].clone().multiplyScalar(0.55).add(new THREE.Vector3(0, 0.12, 0)),
              fingerTips[f],
            ],
            f === 0 ? 0.12 : 0.065,
            0.015,
            8,
            6
          ),
          hornBoneMat
        );
        rib.castShadow = true;
        elbow.add(rib);
      }

      // Intact vs Torn Wing Membrane attached to shoulder frame
      const memIntact = new THREE.Mesh(
        MeshSculptor.createWingMembrane(side, false),
        wingMembraneMat
      );
      memIntact.position.set(0, 0.35, 0);
      memIntact.castShadow = true;
      shoulder.add(memIntact);

      const memTorn = new THREE.Mesh(
        MeshSculptor.createWingMembrane(side, true),
        wingMembraneMat
      );
      memTorn.position.set(0, 0.35, 0);
      memTorn.visible = false;
      shoulder.add(memTorn);

      const hitAnchor = new THREE.Object3D();
      hitAnchor.position.set(side * 3.1, 0.35, -0.15);
      shoulder.add(hitAnchor);

      return { shoulder, elbow, memIntact, memTorn, hitAnchor };
    };

    const wL = buildWing(1);
    this.wingLShoulder = wL.shoulder;
    this.wingLElbow = wL.elbow;
    this.wingLMembraneIntact = wL.memIntact;
    this.wingLMembraneTorn = wL.memTorn;
    this.wingLHitAnchor = wL.hitAnchor;

    const wR = buildWing(-1);
    this.wingRShoulder = wR.shoulder;
    this.wingRElbow = wR.elbow;
    this.wingRMembraneIntact = wR.memIntact;
    this.wingRMembraneTorn = wR.memTorn;
    this.wingRHitAnchor = wR.hitAnchor;

    // 4 Muscular Clawed Legs
    const legConfigs = [
      { x: 1.05, y: -0.25, z: 1.45, phase: 0 },
      { x: -1.05, y: -0.25, z: 1.45, phase: Math.PI },
      { x: 1.12, y: -0.15, z: -1.45, phase: Math.PI * 0.5 },
      { x: -1.12, y: -0.15, z: -1.45, phase: Math.PI * 1.5 },
    ];

    for (let i = 0; i < legConfigs.length; i++) {
      const lc = legConfigs[i];
      const hip = new THREE.Group();
      hip.position.set(lc.x, lc.y, lc.z);
      this.bodyPivot.add(hip);

      const upper = new THREE.Mesh(
        MeshSculptor.createArmoredLimb(1.18, 0.44, 0.36, 0.26, 0.06),
        scaleMat
      );
      upper.castShadow = true;
      hip.add(upper);

      const knee = new THREE.Group();
      knee.position.set(0, -1.12, 0);
      hip.add(knee);

      const lower = new THREE.Mesh(
        MeshSculptor.createArmoredLimb(1.08, 0.28, 0.22, 0.2, 0.04),
        scaleMat
      );
      lower.castShadow = true;
      knee.add(lower);

      // 3 Curved Dragon Talons on each foot
      for (let c = -1; c <= 1; c++) {
        const talon = new THREE.Mesh(
          MeshSculptor.createCurvedHorn(
            [
              new THREE.Vector3(c * 0.13, -1.02, 0.08),
              new THREE.Vector3(c * 0.16, -1.04, 0.38),
              new THREE.Vector3(c * 0.17, -1.12, 0.56),
            ],
            0.065,
            0.012,
            6,
            6
          ),
          hornBoneMat
        );
        knee.add(talon);
      }

      this.legs.push({ hip, knee, phaseOffset: lc.phase });
    }

    // 6-Segment Articulated Whip Tail (Breakable Part: 'tail')
    let tailParent: THREE.Group = this.bodyPivot;
    for (let t = 0; t < 6; t++) {
      const seg = new THREE.Group();
      if (t === 0) {
        seg.position.set(0, 0.08, -2.25);
      } else {
        seg.position.set(0, -0.06, -1.08);
      }
      const rTop = lerp(0.68, 0.18, t / 6);
      const rBot = lerp(0.68, 0.12, (t + 1) / 6);
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(rBot, rTop, 1.18, 10),
        scaleMat
      );
      cyl.rotation.x = Math.PI * 0.5;
      cyl.position.set(0, 0, -0.54);
      cyl.castShadow = true;
      seg.add(cyl);

      // Tail blade spikes on distal segments
      if (t >= 3) {
        for (const s of [-1, 1] as const) {
          const blade = new THREE.Mesh(
            new THREE.ConeGeometry(0.14, 0.55, 5),
            hornBoneMat
          );
          blade.rotation.z = -s * Math.PI * 0.42;
          blade.position.set(s * (rTop + 0.15), 0.05, -0.55);
          seg.add(blade);
        }
      }

      tailParent.add(seg);
      this.tailSegs.push(seg);
      tailParent = seg;
    }
  }

  public applyDamageToPart(
    partId: DragonPartId,
    rawDamage: number,
    isRanged: boolean,
    partBreakMult: number,
    vfx: VfxSystem
  ): { finalDamage: number; isWeakpoint: boolean; brokeJustNow: boolean } {
    const part = this.getPart(partId);
    const hitzoneMult = isRanged ? part.rangedMult : part.meleeMult;
    // Slight bonus damage on already-broken exposed wound, or full part break damage before break
    const finalDamage = Math.max(8, Math.round(rawDamage * hitzoneMult));
    const isWeakpoint = hitzoneMult >= 1.25;

    let brokeJustNow = false;
    if (!part.broken) {
      part.hp = Math.max(0, part.hp - finalDamage * partBreakMult);
      if (part.hp <= 0) {
        part.broken = true;
        brokeJustNow = true;
        this.applyPermanentBrokenVisual(part.id, part.worldCenter, vfx);

        const brokenCount = this.getBrokenCount();
        if (brokenCount >= 2) {
          this.enraged = true;
        }

        if (brokenCount >= this.parts.length) {
          this.aiState = 'slain';
          this.stateTimer = 0;
          this.stateDuration = 4.0;
        } else {
          // Monster Hunter Part-Break Topple!
          this.aiState = 'toppled';
          this.stateTimer = 0;
          this.stateDuration = 3.6;
          this.flyHeight = 0;
        }

        if (this.onPartBroken) {
          this.onPartBroken(part, brokenCount, this.parts.length);
        }
      }
    }

    return { finalDamage, isWeakpoint, brokeJustNow };
  }

  private applyPermanentBrokenVisual(
    partId: DragonPartId,
    worldPos: THREE.Vector3,
    vfx: VfxSystem
  ): void {
    vfx.emitPartBreakExplosion(worldPos);

    if (partId === 'head') {
      this.intactHornsGroup.visible = false;
      this.brokenHornsGroup.visible = true;
    } else if (partId === 'chest') {
      this.chestCageGroup.visible = false;
      this.chestCoreMat.emissiveIntensity = 0.55;
      this.chestCoreMat.color.setHex(0x552211);
    } else if (partId === 'leftWing') {
      this.wingLMembraneIntact.visible = false;
      this.wingLMembraneTorn.visible = true;
    } else if (partId === 'rightWing') {
      this.wingRMembraneIntact.visible = false;
      this.wingRMembraneTorn.visible = true;
    } else if (partId === 'tail') {
      // Physically sever distal tail segments 4 & 5 and drop a severed tail on the arena floor!
      if (this.tailSegs[4]) this.tailSegs[4].visible = false;
      if (!this.severedTailProp) {
        const prop = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({
          color: 0x2c2220,
          roughness: 0.7,
          emissive: new THREE.Color(0x661a00),
          emissiveIntensity: 0.5,
        });
        const chunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.34, 2.1, 10), mat);
        chunk.rotation.x = Math.PI * 0.5;
        chunk.castShadow = true;
        prop.add(chunk);
        prop.position.set(worldPos.x, 0.28, worldPos.z);
        prop.rotation.y = this.yaw + 0.7;
        this.sceneRef.add(prop);
        this.severedTailProp = prop;
      }
    }
  }

  public updatePartWorldCenters(): void {
    this.root.position.set(this.position.x, this.position.y + this.flyHeight, this.position.z);
    this.root.rotation.y = this.yaw;
    this.root.updateMatrixWorld(true);

    this.headGroup.getWorldPosition(this.getPart('head').worldCenter);
    this.chestCoreMesh.getWorldPosition(this.getPart('chest').worldCenter);
    this.wingLHitAnchor.getWorldPosition(this.getPart('leftWing').worldCenter);
    this.wingRHitAnchor.getWorldPosition(this.getPart('rightWing').worldCenter);

    const tailIdx = this.getPart('tail').broken ? 2 : 4;
    this.tailSegs[tailIdx].getWorldPosition(this.getPart('tail').worldCenter);
  }

  public update(
    dt: number,
    elapsed: number,
    hunterPos: THREE.Vector3,
    preferredStandTargetAngle: number | null,
    vfx: VfxSystem
  ): { flameRay: DragonFlameRay; bodyHit: DragonBodyAttackHit } {
    this.stateTimer += dt;
    const speedScale = this.enraged ? 1.18 : 1.0;

    const flameRay: DragonFlameRay = {
      active: false,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, 1),
      range: 34,
      coneHalfAngleCos: Math.cos(0.24),
    };

    const bodyHit: DragonBodyAttackHit = {
      active: false,
      center: new THREE.Vector3(),
      radius: 0,
      damage: 0,
    };

    const dxH = hunterPos.x - this.position.x;
    const dzH = hunterPos.z - this.position.z;
    const distToHunter = Math.hypot(dxH, dzH);
    const yawToHunter = Math.atan2(dxH, dzH);

    // --- Boss State Machine ---
    if (this.aiState === 'intro_roar') {
      this.yaw = dampAngle(this.yaw, yawToHunter, 3.0, dt);
      if (this.stateTimer >= 0.45 && this.stateTimer - dt < 0.45 && this.onRoar) {
        this.onRoar();
        vfx.spawnShockwave(this.position.x, 0.2, this.position.z, 18, 0xff6622);
      }
      if (this.stateTimer >= this.stateDuration) {
        this.enterStalk();
      }
    } else if (this.aiState === 'stalk') {
      this.flyHeight = damp(this.flyHeight, 0, 6, dt);
      this.yaw = dampAngle(this.yaw, yawToHunter, 2.8 * speedScale, dt);

      if (distToHunter > 9.5) {
        const moveSpd = 5.4 * speedScale;
        this.position.x += Math.sin(this.yaw) * moveSpd * dt;
        this.position.z += Math.cos(this.yaw) * moveSpd * dt;
        this.walkCycle += dt * 5.2 * speedScale;
      } else {
        this.walkCycle += dt * 2.2;
      }

      if (this.stateTimer >= this.stateDuration) {
        this.chooseNextAttack(distToHunter, yawToHunter, preferredStandTargetAngle, hunterPos);
      }
    } else if (this.aiState === 'sweeping_breath' || this.aiState === 'stand_inferno') {
      const t = this.stateTimer / this.stateDuration;
      // 0..0.30 = rearing fiery inhale telegraph; 0.30..0.85 = sweeping flame torrent across arena & stands!
      if (t >= 0.3 && this.stateTimer - dt < this.stateDuration * 0.3 && this.onBreathStart) {
        this.onBreathStart();
      }

      if (t < 0.3) {
        this.yaw = dampAngle(this.yaw, this.breathBaseYaw - 0.48, 4.5, dt);
        // Chest & mouth gather embers
        this.mouthAnchor.getWorldPosition(this._v1);
        vfx.emitEntityFlame(this._v1.x, this._v1.y, this._v1.z, 1.3);
      } else if (t <= 0.86) {
        const sweepP = (t - 0.3) / 0.56;
        const sweepArc = this.aiState === 'stand_inferno' ? 1.15 : 0.96;
        this.yaw = this.breathBaseYaw - sweepArc * 0.5 + sweepP * sweepArc;

        this.updatePartWorldCenters();
        this.mouthAnchor.getWorldPosition(flameRay.origin);

        // Aim flame downward slightly so it hits hunter on arena floor AND sweeps right onto coliseum stands!
        const pitchDown = this.aiState === 'stand_inferno' ? -0.05 : -0.14;
        flameRay.direction
          .set(
            Math.sin(this.yaw) * Math.cos(pitchDown),
            Math.sin(pitchDown),
            Math.cos(this.yaw) * Math.cos(pitchDown)
          )
          .normalize();
        const chestBrokenPenalty = this.getPart('chest').broken ? 0.82 : 1.0;
        flameRay.range = (this.aiState === 'stand_inferno' ? 46 : 36) * chestBrokenPenalty;
        flameRay.active = true;

        vfx.emitDragonBreathCone(flameRay.origin, flameRay.direction, flameRay.range * 0.72);

        if (Math.random() < 0.35) {
          const hitGroundDist = Math.min(flameRay.range * 0.65, 24);
          const sx = flameRay.origin.x + Math.sin(this.yaw) * hitGroundDist;
          const sz = flameRay.origin.z + Math.cos(this.yaw) * hitGroundDist;
          if (Math.hypot(sx, sz) < 37.5) {
            vfx.addScorchMark(sx, sz, 1.15);
          }
        }
      }

      if (t >= 1) {
        this.enterStalk();
      }
    } else if (this.aiState === 'tail_swipe') {
      const t = this.stateTimer / this.stateDuration;
      if (t >= 0.32 && t <= 0.74) {
        const spinRate = (Math.PI * 2) / (this.stateDuration * 0.42);
        this.yaw += spinRate * dt;
        const tailBroken = this.getPart('tail').broken;
        if (!this.hitHunterThisMove) {
          bodyHit.active = true;
          bodyHit.center.copy(this.position);
          bodyHit.radius = tailBroken ? 5.8 : 9.4;
          bodyHit.damage = tailBroken ? 16 : 24;
        }
      }
      if (t >= 1) {
        this.enterStalk();
      }
    } else if (this.aiState === 'wing_swoop') {
      const t = this.stateTimer / this.stateDuration;
      const wingsBroken =
        (this.getPart('leftWing').broken ? 1 : 0) + (this.getPart('rightWing').broken ? 1 : 0);
      const maxLift = wingsBroken === 2 ? 2.4 : 5.8;

      if (t < 0.38) {
        const liftP = smoothstep(0, 0.38, t);
        this.flyHeight = liftP * maxLift;
        this.yaw = dampAngle(this.yaw, yawToHunter, 5, dt);
        this.swoopTarget.copy(hunterPos);
        const r = Math.hypot(this.swoopTarget.x, this.swoopTarget.z);
        if (r > 30) {
          this.swoopTarget.multiplyScalar(30 / r);
        }
      } else if (t < 0.72) {
        const diveP = smoothstep(0.38, 0.72, t);
        this.position.x = lerp(this.swoopStart.x, this.swoopTarget.x, diveP);
        this.position.z = lerp(this.swoopStart.z, this.swoopTarget.z, diveP);
        this.flyHeight = (1 - diveP) * maxLift;

        if (diveP > 0.55 && !this.hitHunterThisMove) {
          bodyHit.active = true;
          bodyHit.center.copy(this.position);
          bodyHit.radius = 4.8;
          bodyHit.damage = 28;
        }
        if (diveP >= 0.96 && this.flyHeight < 0.35) {
          vfx.spawnShockwave(this.position.x, 0.15, this.position.z, 7.5, 0xff7722);
        }
      } else {
        this.flyHeight = 0;
      }

      if (t >= 1) {
        this.enterStalk();
      }
    } else if (this.aiState === 'toppled') {
      this.flyHeight = damp(this.flyHeight, 0, 10, dt);
      if (this.stateTimer >= this.stateDuration) {
        this.enterStalk();
      }
    } else if (this.aiState === 'slain') {
      this.flyHeight = damp(this.flyHeight, 0, 10, dt);
    }

    // Clamp dragon within arena bounds (r <= 29m so its body stays gracefully inside coliseum while breath reaches stands at r=44m!)
    const bossR = Math.hypot(this.position.x, this.position.z);
    if (bossR > 28.5) {
      this.position.x *= 28.5 / bossR;
      this.position.z *= 28.5 / bossR;
    }

    this.animateDragonAnatomy(dt, elapsed);
    this.updatePartWorldCenters();

    return { flameRay, bodyHit };
  }

  public markHunterHitThisMove(): void {
    this.hitHunterThisMove = true;
  }

  private enterStalk(): void {
    this.aiState = 'stalk';
    this.stateTimer = 0;
    this.stateDuration = this.enraged ? 1.45 : 2.05;
    this.hitHunterThisMove = false;
  }

  private chooseNextAttack(
    distToHunter: number,
    yawToHunter: number,
    preferredStandTargetAngle: number | null,
    hunterPos: THREE.Vector3
  ): void {
    this.attackCounter += 1;
    this.stateTimer = 0;
    this.hitHunterThisMove = false;

    const hunterRadial = Math.hypot(hunterPos.x, hunterPos.z);

    // Ensure dragon fire regularly sweeps both hunter AND spectator stands / feasting rats!
    if (
      (this.attackCounter % 3 === 1 && preferredStandTargetAngle !== null) ||
      hunterRadial > 26
    ) {
      this.aiState = 'stand_inferno';
      this.stateDuration = 3.15;
      if (hunterRadial > 25) {
        this.breathBaseYaw = yawToHunter;
      } else if (preferredStandTargetAngle !== null) {
        // Aim from dragon position toward target stand sector! (angle = atan2(x, z) -> sin=X, cos=Z)
        const tx = Math.sin(preferredStandTargetAngle) * 41;
        const tz = Math.cos(preferredStandTargetAngle) * 41;
        this.breathBaseYaw = Math.atan2(tx - this.position.x, tz - this.position.z);
      } else {
        this.breathBaseYaw = yawToHunter;
      }
      return;
    }

    if (distToHunter < 8.5 && this.attackCounter % 2 === 0) {
      this.aiState = 'tail_swipe';
      this.stateDuration = 1.95;
    } else if (distToHunter > 14.5 && this.attackCounter % 3 === 2) {
      this.aiState = 'wing_swoop';
      const wingsBroken =
        (this.getPart('leftWing').broken ? 1 : 0) + (this.getPart('rightWing').broken ? 1 : 0);
      this.stateDuration = 2.25 + wingsBroken * 0.35;
      this.swoopStart.copy(this.position);
      this.swoopTarget.copy(hunterPos);
    } else {
      this.aiState = 'sweeping_breath';
      this.stateDuration = 2.95;
      this.breathBaseYaw = yawToHunter;
    }
  }

  private animateDragonAnatomy(dt: number, elapsed: number): void {
    let bodyY = 2.35;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let neckPitch = -0.14;
    let neckYaw = 0;
    let jawOpen = 0.12 + Math.sin(elapsed * 2.5) * 0.05;
    let wingFlap = Math.sin(elapsed * 3.1) * 0.24 + 0.18;
    let wingFold = 0.25;

    if (this.aiState === 'intro_roar') {
      const p = Math.sin(clamp(this.stateTimer / this.stateDuration, 0, 1) * Math.PI);
      bodyPitch = -0.35 * p;
      neckPitch = -0.45 * p;
      jawOpen = 0.72 * p;
      wingFlap = 0.65 * p;
      wingFold = -0.15 * p;
    } else if (this.aiState === 'sweeping_breath' || this.aiState === 'stand_inferno') {
      const t = this.stateTimer / this.stateDuration;
      if (t < 0.3) {
        const p = smoothstep(0, 0.3, t);
        bodyPitch = -0.26 * p;
        neckPitch = -0.38 * p;
        jawOpen = 0.35 * p;
        wingFlap = 0.5 * p;
      } else if (t <= 0.86) {
        bodyPitch = 0.16;
        neckPitch = 0.2;
        jawOpen = 0.46 + Math.sin(elapsed * 32) * 0.05;
        wingFlap = 0.38;
      }
    } else if (this.aiState === 'tail_swipe') {
      const t = this.stateTimer / this.stateDuration;
      if (t < 0.32) {
        // Clear coil telegraph!
        const p = smoothstep(0, 0.32, t);
        bodyRoll = 0.18 * p;
        neckYaw = -0.55 * p;
      } else {
        bodyPitch = 0.12;
        wingFlap = 0.45;
      }
    } else if (this.aiState === 'wing_swoop') {
      wingFlap = Math.sin(elapsed * 14) * 0.62 + 0.2;
      wingFold = -0.2;
      bodyPitch = this.stateTimer / this.stateDuration > 0.38 ? 0.28 : -0.2;
    } else if (this.aiState === 'toppled') {
      // Dramatic Monster Hunter side-topple flailing on ground!
      const p = smoothstep(0, 0.25, this.stateTimer);
      const recover = smoothstep(this.stateDuration - 0.45, this.stateDuration, this.stateTimer);
      const down = p * (1 - recover);
      bodyY = lerp(2.35, 1.25, down);
      bodyRoll = 1.18 * down;
      neckYaw = Math.sin(elapsed * 9) * 0.25 * down;
      jawOpen = 0.45 * down;
      wingFlap = Math.sin(elapsed * 11) * 0.35 * down;
    } else if (this.aiState === 'slain') {
      const p = smoothstep(0, 1.2, this.stateTimer);
      bodyY = lerp(2.35, 1.05, p);
      bodyRoll = 0.95 * p;
      bodyPitch = 0.22 * p;
      neckPitch = 0.38 * p;
      jawOpen = 0.35 * p;
      wingFlap = -0.35 * p;
    } else {
      // Quadruped stalk
      bodyY = 2.32 + Math.sin(this.walkCycle * 2) * 0.09;
      bodyRoll = Math.sin(this.walkCycle) * 0.05;
    }

    this.bodyPivot.position.y = damp(this.bodyPivot.position.y, bodyY, 10, dt);
    this.bodyPivot.rotation.set(
      damp(this.bodyPivot.rotation.x, bodyPitch, 9, dt),
      0,
      damp(this.bodyPivot.rotation.z, bodyRoll, 9, dt)
    );

    for (let i = 0; i < this.neckSegs.length; i++) {
      this.neckSegs[i].rotation.x = neckPitch * 0.45;
      this.neckSegs[i].rotation.y = neckYaw * 0.4;
    }
    this.headGroup.rotation.x = neckPitch * 0.5;
    this.lowerJaw.rotation.x = jawOpen;

    // Wings (+X left wing, -X right wing)
    this.wingLShoulder.rotation.z = wingFlap;
    this.wingLShoulder.rotation.y = -wingFold;
    this.wingLElbow.rotation.z = -wingFlap * 0.45;

    this.wingRShoulder.rotation.z = -wingFlap;
    this.wingRShoulder.rotation.y = wingFold;
    this.wingRElbow.rotation.z = wingFlap * 0.45;

    // 4 Legs quadruped gait
    const isMoving = this.aiState === 'stalk';
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      const ph = this.walkCycle + leg.phaseOffset;
      const swing = isMoving ? -Math.sin(ph) * 0.36 : 0;
      const kneeBend = isMoving ? 0.22 + Math.max(0, Math.cos(ph)) * 0.35 : 0.24;
      leg.hip.rotation.x = swing - bodyPitch * 0.6;
      leg.knee.rotation.x = kneeBend;
    }

    // 6-Segment Whip Tail sinuous wave
    const tailAmp = this.aiState === 'tail_swipe' ? 0.34 : 0.16;
    for (let t = 0; t < this.tailSegs.length; t++) {
      this.tailSegs[t].rotation.y = Math.sin(elapsed * 4.2 - t * 0.65) * tailAmp;
      this.tailSegs[t].rotation.x = -0.04 + Math.cos(elapsed * 2.8 - t * 0.5) * 0.04;
    }
  }
}
