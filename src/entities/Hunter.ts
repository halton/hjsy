import * as THREE from 'three';
import { FrameInput } from '../core/InputManager';
import { clamp, damp, dampAngle, lerp, smoothstep } from '../core/math';
import { ArenaObstacle, WeaponType } from '../core/types';
import { MeshSculptor } from '../gfx/MeshSculptor';
import { ProceduralTextures } from '../gfx/ProceduralTextures';
import { VfxSystem } from '../vfx/VfxSystem';

export type HunterActionState =
  | 'locomotion'
  | 'charging_gs'
  | 'slash_gs'
  | 'aerial_slash'
  | 'charging_bg'
  | 'dodge'
  | 'stagger';

export interface ActiveMeleeHitbox {
  active: boolean;
  swingId: number;
  baseWorld: THREE.Vector3;
  tipWorld: THREE.Vector3;
  damage: number;
  partBreakMult: number;
}

export class Hunter {
  public root: THREE.Group;
  public position = new THREE.Vector3(0, 0, 20);
  public velocity = new THREE.Vector3();
  public yaw = Math.PI; // Facing -Z (toward center dragon at start)
  public grounded = true;

  // Stats
  public maxHp = 100;
  public hp = 100;
  public maxStamina = 100;
  public stamina = 100;

  // Combat & Weapons
  public weapon: WeaponType = 'greatsword';
  public action: HunterActionState = 'locomotion';
  public actionTimer = 0;
  public actionDuration = 0.6;
  public comboIndex = 0; // 0, 1, 2
  public comboWindowTimer = 0;
  public chargeTime = 0;
  public chargeTier = 0; // 0..3
  public isAimingBowgun = false;
  public bowgunCooldown = 0;
  public iframeTimer = 0;

  private swingCounter = 0;
  public currentSwingId = 0;
  public meleeHitDealtThisSwing = false;

  // Hierarchical 18-joint humanoid rig
  private pelvis!: THREE.Group;
  private spine!: THREE.Group;
  private chest!: THREE.Group;
  private neck!: THREE.Group;
  private head!: THREE.Group;

  private clavicleL!: THREE.Group;
  private upperArmL!: THREE.Group;
  private foreArmL!: THREE.Group;
  private handL!: THREE.Group;

  private clavicleR!: THREE.Group;
  private upperArmR!: THREE.Group;
  private foreArmR!: THREE.Group;
  private handR!: THREE.Group;

  private thighL!: THREE.Group;
  private shinL!: THREE.Group;
  private footL!: THREE.Group;

  private thighR!: THREE.Group;
  private shinR!: THREE.Group;
  private footR!: THREE.Group;

  private capeSegments: THREE.Group[] = [];

  // Weapons & anchors
  private greatswordHandGroup!: THREE.Group;
  private greatswordBackGroup!: THREE.Group;
  private gsRuneMat!: THREE.MeshStandardMaterial;
  private gsBaseAnchor!: THREE.Object3D;
  private gsTipAnchor!: THREE.Object3D;
  private gsOffhandGripAnchor!: THREE.Object3D;

  private bowgunHandGroup!: THREE.Group;
  private bowgunBackGroup!: THREE.Group;
  private bgMuzzleAnchor!: THREE.Object3D;
  private bgCoreMat!: THREE.MeshStandardMaterial;
  private bgOffhandGripAnchor!: THREE.Object3D;

  // Locomotion smoothing
  private gaitPhase = 0;
  private smoothedSpeed = 0;
  private dodgeDir = new THREE.Vector3(0, 0, 1);

  // Reusable math temporaries
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _v3 = new THREE.Vector3();
  private _invMat = new THREE.Matrix4();

  // Audio/Event callbacks
  public onSlashSwing?: (tier: number, isHeavy: boolean) => void;
  public onBowgunFire?: (isCharged: boolean) => void;
  public onJump?: () => void;
  public onDodge?: () => void;
  public onWeaponSwitch?: (weapon: WeaponType) => void;

  constructor(scene: THREE.Scene) {
    this.root = new THREE.Group();
    this.root.position.copy(this.position);
    scene.add(this.root);

    this.buildKnightRig();
    this.buildWeapons();
    this.syncWeaponVisibility();
  }

  private buildKnightRig(): void {
    const metalMaps = ProceduralTextures.createArmorMetalMaps();
    const armorMat = new THREE.MeshStandardMaterial({
      map: metalMaps.map,
      normalMap: metalMaps.normalMap,
      roughnessMap: metalMaps.roughnessMap,
      color: 0x7a818e,
      metalness: 0.84,
      roughness: 0.34,
    });

    const darkUnderMat = new THREE.MeshStandardMaterial({
      color: 0x231e1d,
      roughness: 0.78,
      metalness: 0.22,
    });

    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: 0xc89b4f,
      metalness: 0.88,
      roughness: 0.28,
    });

    const visorGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff8c32,
    });

    // 1. Pelvis (standing hip height = 0.94m)
    this.pelvis = new THREE.Group();
    this.pelvis.position.set(0, 0.94, 0);
    this.root.add(this.pelvis);

    const hipBelt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.175, 0.16, 14),
      darkUnderMat
    );
    hipBelt.scale.set(1.12, 1, 0.82);
    hipBelt.castShadow = true;
    this.pelvis.add(hipBelt);

    // Curved layered fauld/tassets (sculpted hip armor skirts, never boxy)
    for (const side of [-1, 1] as const) {
      const tasset = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.17, 0.2, 10, 1, true, -0.7, 1.4),
        armorMat
      );
      tasset.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      tasset.position.set(side * 0.04, -0.09, 0);
      tasset.castShadow = true;
      this.pelvis.add(tasset);
    }

    // 2. Spine & Chest
    this.spine = new THREE.Group();
    this.spine.position.set(0, 0.08, 0);
    this.pelvis.add(this.spine);

    const abdomen = new THREE.Mesh(
      new THREE.CylinderGeometry(0.155, 0.145, 0.2, 14),
      darkUnderMat
    );
    abdomen.position.y = 0.1;
    abdomen.scale.set(1.08, 1, 0.78);
    this.spine.add(abdomen);

    this.chest = new THREE.Group();
    this.chest.position.set(0, 0.18, 0);
    this.spine.add(this.chest);

    const cuirass = new THREE.Mesh(
      MeshSculptor.createKnightCuirass(0.42, 0.42, 0.27),
      armorMat
    );
    cuirass.position.set(0, 0.17, 0.01);
    cuirass.castShadow = true;
    cuirass.receiveShadow = true;
    this.chest.add(cuirass);

    const collarGold = new THREE.Mesh(
      new THREE.TorusGeometry(0.135, 0.022, 8, 18),
      goldTrimMat
    );
    collarGold.rotation.x = Math.PI * 0.5;
    collarGold.position.set(0, 0.35, 0.01);
    this.chest.add(collarGold);

    // 3. Neck & Knight Helm
    this.neck = new THREE.Group();
    this.neck.position.set(0, 0.37, 0);
    this.chest.add(this.neck);

    this.head = new THREE.Group();
    this.head.position.set(0, 0.07, 0);
    this.neck.add(this.head);

    const helm = new THREE.Mesh(MeshSculptor.createKnightHelm(), armorMat);
    helm.position.set(0, 0.08, 0.01);
    helm.castShadow = true;
    this.head.add(helm);

    const visorSlit = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.02, 0.06),
      visorGlowMat
    );
    visorSlit.position.set(0, 0.08, 0.152);
    this.head.add(visorSlit);

    // Flowing crimson helm plume
    const plume = new THREE.Mesh(
      MeshSculptor.createCurvedHorn(
        [
          new THREE.Vector3(0, 0.21, -0.02),
          new THREE.Vector3(0, 0.26, -0.16),
          new THREE.Vector3(0, 0.14, -0.32),
        ],
        0.045,
        0.01,
        10,
        7
      ),
      new THREE.MeshStandardMaterial({ color: 0x9b1d1d, roughness: 0.75 })
    );
    this.head.add(plume);

    // 4. Multi-segment articulated tattered cape
    const capeTex = ProceduralTextures.createFabricCapeTexture();
    const capeMat = new THREE.MeshStandardMaterial({
      map: capeTex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.05,
    });

    let parentCape: THREE.Group = this.chest;
    const segLen = 0.26;
    for (let s = 0; s < 4; s++) {
      const segGrp = new THREE.Group();
      if (s === 0) {
        segGrp.position.set(0, 0.33, -0.14);
      } else {
        segGrp.position.set(0, -segLen, 0);
      }
      const wTop = lerp(0.36, 0.56, s / 4);
      const wBot = lerp(0.36, 0.56, (s + 1) / 4);
      const plane = new THREE.PlaneGeometry(1, segLen, 4, 2);
      plane.translate(0, -segLen * 0.5, 0);
      const pos = plane.attributes.position;
      const uv = plane.attributes.uv;
      for (let k = 0; k < pos.count; k++) {
        const localT = clamp(-pos.getY(k) / segLen, 0, 1);
        const w = lerp(wTop, wBot, localT);
        pos.setX(k, pos.getX(k) * w);
        uv.setY(k, 1 - (s + localT) / 4);
      }
      plane.computeVertexNormals();
      const m = new THREE.Mesh(plane, capeMat);
      m.castShadow = true;
      segGrp.add(m);
      parentCape.add(segGrp);
      this.capeSegments.push(segGrp);
      parentCape = segGrp;
    }

    // 5. Left & Right Arms (Remember: +X = Hunter's Left, -X = Hunter's Right!)
    const upperArmGeo = MeshSculptor.createArmoredLimb(0.29, 0.068, 0.062, 0.052, 0.01);
    const foreArmGeo = MeshSculptor.createArmoredLimb(0.27, 0.058, 0.055, 0.044, 0.018);

    const buildArm = (side: 1 | -1) => {
      const clav = new THREE.Group();
      clav.position.set(side * 0.225, 0.29, 0);
      this.chest.add(clav);

      const pauldron = new THREE.Mesh(
        MeshSculptor.createShoulderPauldron(side),
        armorMat
      );
      pauldron.position.set(side * 0.02, 0.04, 0);
      pauldron.castShadow = true;
      clav.add(pauldron);

      const trim = new THREE.Mesh(
        new THREE.TorusGeometry(0.12, 0.014, 6, 14),
        goldTrimMat
      );
      trim.position.set(side * 0.03, -0.01, 0);
      trim.rotation.x = Math.PI * 0.5;
      trim.rotation.y = side * 0.35;
      clav.add(trim);

      const uArm = new THREE.Group();
      clav.add(uArm);
      const uMesh = new THREE.Mesh(upperArmGeo, armorMat);
      uMesh.castShadow = true;
      uArm.add(uMesh);

      const fArm = new THREE.Group();
      fArm.position.set(0, -0.29, 0);
      uArm.add(fArm);
      const fMesh = new THREE.Mesh(foreArmGeo, armorMat);
      fMesh.castShadow = true;
      fArm.add(fMesh);

      const hand = new THREE.Group();
      hand.position.set(0, -0.27, 0);
      fArm.add(hand);
      const gauntlet = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 10, 8),
        armorMat
      );
      gauntlet.scale.set(0.9, 1.15, 1.05);
      gauntlet.castShadow = true;
      hand.add(gauntlet);

      return { clav, uArm, fArm, hand };
    };

    const armL = buildArm(1);
    this.clavicleL = armL.clav;
    this.upperArmL = armL.uArm;
    this.foreArmL = armL.fArm;
    this.handL = armL.hand;

    const armR = buildArm(-1);
    this.clavicleR = armR.clav;
    this.upperArmR = armR.uArm;
    this.foreArmR = armR.fArm;
    this.handR = armR.hand;

    // 6. Left & Right Legs
    const thighGeo = MeshSculptor.createArmoredLimb(0.43, 0.095, 0.085, 0.068, 0.02);
    const shinGeo = MeshSculptor.createArmoredLimb(0.43, 0.074, 0.068, 0.052, 0.026);

    const buildLeg = (side: 1 | -1) => {
      const thigh = new THREE.Group();
      thigh.position.set(side * 0.115, -0.04, 0);
      this.pelvis.add(thigh);

      const tMesh = new THREE.Mesh(thighGeo, armorMat);
      tMesh.castShadow = true;
      thigh.add(tMesh);

      const shin = new THREE.Group();
      shin.position.set(0, -0.43, 0);
      thigh.add(shin);

      // Poleyn (knee guard)
      const kneeGuard = new THREE.Mesh(
        new THREE.ConeGeometry(0.068, 0.13, 6),
        goldTrimMat
      );
      kneeGuard.rotation.x = Math.PI * 0.5;
      kneeGuard.position.set(0, 0.01, 0.065);
      shin.add(kneeGuard);

      const sMesh = new THREE.Mesh(shinGeo, armorMat);
      sMesh.castShadow = true;
      shin.add(sMesh);

      const foot = new THREE.Group();
      foot.position.set(0, -0.43, 0);
      shin.add(foot);

      const sabaton = new THREE.Mesh(
        new THREE.BoxGeometry(0.105, 0.075, 0.24),
        armorMat
      );
      sabaton.position.set(0, -0.025, 0.055);
      sabaton.castShadow = true;
      foot.add(sabaton);

      return { thigh, shin, foot };
    };

    const legL = buildLeg(1);
    this.thighL = legL.thigh;
    this.shinL = legL.shin;
    this.footL = legL.foot;

    const legR = buildLeg(-1);
    this.thighR = legR.thigh;
    this.shinR = legR.shin;
    this.footR = legR.foot;
  }

  private makeGreatswordMesh(withAnchors: boolean): THREE.Group {
    const grp = new THREE.Group();
    const metalMaps = ProceduralTextures.createArmorMetalMaps();
    const bladeMat = new THREE.MeshStandardMaterial({
      map: metalMaps.map,
      normalMap: metalMaps.normalMap,
      color: 0x5c6270,
      metalness: 0.9,
      roughness: 0.25,
    });
    const hiltMat = new THREE.MeshStandardMaterial({
      color: 0x3b261c,
      roughness: 0.78,
      metalness: 0.25,
    });
    const guardMat = new THREE.MeshStandardMaterial({
      color: 0xc99642,
      metalness: 0.88,
      roughness: 0.28,
    });
    const runeMat = new THREE.MeshStandardMaterial({
      color: 0xff6218,
      emissive: new THREE.Color(0xff4c08),
      emissiveIntensity: 1.6,
      roughness: 0.3,
    });
    if (withAnchors) {
      this.gsRuneMat = runeMat;
    }

    // Long two-handed hilt along -Y..+Y, blade extends along +Z when held forward!
    // Orient sword local space so +Z is forward point of blade, origin is right-hand grip!
    const inner = new THREE.Group();
    inner.rotation.x = Math.PI * 0.5; // +Y of blade becomes +Z!
    grp.add(inner);

    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.46, 10), hiltMat);
    grip.position.y = -0.14;
    inner.add(grip);

    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), guardMat);
    pommel.position.y = -0.4;
    inner.add(pommel);

    // Winged dragon-fang crossguard
    const guardCenter = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.09, 0.12), guardMat);
    guardCenter.position.y = 0.1;
    guardCenter.castShadow = true;
    inner.add(guardCenter);

    for (const s of [-1, 1] as const) {
      const horn = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(s * 0.18, 0.1, 0),
            new THREE.Vector3(s * 0.34, 0.18, 0),
            new THREE.Vector3(s * 0.42, 0.3, 0),
          ],
          0.042,
          0.008,
          8,
          6
        ),
        guardMat
      );
      inner.add(horn);
    }

    // Sculpted 2.05m Great-blade
    const blade = new THREE.Mesh(MeshSculptor.createGreatswordBlade(2.05), bladeMat);
    blade.position.y = 0.14;
    blade.castShadow = true;
    inner.add(blade);

    // Molten glowing rune core strip along fuller
    const runeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.48, 0.062), runeMat);
    runeStrip.position.y = 0.92;
    inner.add(runeStrip);

    if (withAnchors) {
      this.gsBaseAnchor = new THREE.Object3D();
      this.gsBaseAnchor.position.set(0, 0.22, 0);
      inner.add(this.gsBaseAnchor);

      this.gsTipAnchor = new THREE.Object3D();
      this.gsTipAnchor.position.set(0, 2.18, 0);
      inner.add(this.gsTipAnchor);

      this.gsOffhandGripAnchor = new THREE.Object3D();
      this.gsOffhandGripAnchor.position.set(0, -0.26, 0);
      inner.add(this.gsOffhandGripAnchor);
    }

    return grp;
  }

  private makeHeavyBowgunMesh(withAnchors: boolean): THREE.Group {
    const grp = new THREE.Group();
    const darkSteel = new THREE.MeshStandardMaterial({
      color: 0x414652,
      metalness: 0.85,
      roughness: 0.32,
    });
    const woodStock = new THREE.MeshStandardMaterial({
      color: 0x4b2d1f,
      roughness: 0.76,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc99642,
      metalness: 0.86,
      roughness: 0.3,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xff8022,
      emissive: new THREE.Color(0xff5510),
      emissiveIntensity: 1.8,
    });
    if (withAnchors) {
      this.bgCoreMat = coreMat;
    }

    // Main barrel & stock extending along +Z
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.55), woodStock);
    stock.position.set(0, -0.02, -0.08);
    grp.add(stock);

    const barrelUpper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.068, 0.95, 10),
      darkSteel
    );
    barrelUpper.rotation.x = Math.PI * 0.5;
    barrelUpper.position.set(0, 0.05, 0.42);
    barrelUpper.castShadow = true;
    grp.add(barrelUpper);

    const magmaChamber = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.068, 0.36, 10),
      coreMat
    );
    magmaChamber.rotation.x = Math.PI * 0.5;
    magmaChamber.position.set(0, 0.05, 0.34);
    grp.add(magmaChamber);

    // Heavy twin bow limbs curving outward from front prod
    for (const s of [-1, 1] as const) {
      const limb = new THREE.Mesh(
        MeshSculptor.createCurvedHorn(
          [
            new THREE.Vector3(s * 0.06, 0.05, 0.72),
            new THREE.Vector3(s * 0.38, 0.07, 0.64),
            new THREE.Vector3(s * 0.62, 0.05, 0.42),
          ],
          0.042,
          0.015,
          10,
          7
        ),
        brassMat
      );
      limb.castShadow = true;
      grp.add(limb);
    }

    if (withAnchors) {
      this.bgMuzzleAnchor = new THREE.Object3D();
      this.bgMuzzleAnchor.position.set(0, 0.05, 0.96);
      grp.add(this.bgMuzzleAnchor);

      this.bgOffhandGripAnchor = new THREE.Object3D();
      this.bgOffhandGripAnchor.position.set(0.04, -0.06, 0.42);
      grp.add(this.bgOffhandGripAnchor);
    }

    return grp;
  }

  private buildWeapons(): void {
    // Active right-hand weapons
    this.greatswordHandGroup = this.makeGreatswordMesh(true);
    this.handR.add(this.greatswordHandGroup);

    this.bowgunHandGroup = this.makeHeavyBowgunMesh(true);
    this.handR.add(this.bowgunHandGroup);

    // Holstered secondary weapons on back of chest
    this.greatswordBackGroup = this.makeGreatswordMesh(false);
    this.greatswordBackGroup.position.set(-0.08, 0.36, -0.18);
    this.greatswordBackGroup.rotation.set(-1.35, 0.15, -0.58);
    this.greatswordBackGroup.scale.setScalar(0.88);
    this.chest.add(this.greatswordBackGroup);

    this.bowgunBackGroup = this.makeHeavyBowgunMesh(false);
    this.bowgunBackGroup.position.set(0.12, 0.22, -0.19);
    this.bowgunBackGroup.rotation.set(1.25, 0.2, 0.45);
    this.bowgunBackGroup.scale.setScalar(0.82);
    this.chest.add(this.bowgunBackGroup);
  }

  private syncWeaponVisibility(): void {
    const isGS = this.weapon === 'greatsword';
    this.greatswordHandGroup.visible = isGS;
    this.bowgunBackGroup.visible = isGS;

    this.bowgunHandGroup.visible = !isGS;
    this.greatswordBackGroup.visible = !isGS;
  }

  public switchWeapon(target?: WeaponType): void {
    const next: WeaponType =
      target !== undefined ? target : this.weapon === 'greatsword' ? 'bowgun' : 'greatsword';
    if (next === this.weapon) return;
    if (this.action === 'dodge' || this.action === 'stagger') return;

    this.weapon = next;
    this.action = 'locomotion';
    this.chargeTime = 0;
    this.chargeTier = 0;
    this.isAimingBowgun = false;
    this.syncWeaponVisibility();
    if (this.onWeaponSwitch) {
      this.onWeaponSwitch(this.weapon);
    }
  }

  public takeDamage(amount: number, knockDir: THREE.Vector3): boolean {
    if (this.iframeTimer > 0 || this.hp <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.action = 'stagger';
    this.actionTimer = 0;
    this.actionDuration = 0.46;
    this.chargeTime = 0;
    this.chargeTier = 0;
    this.iframeTimer = 0.85;
    this.velocity.x = knockDir.x * 9.5;
    this.velocity.z = knockDir.z * 9.5;
    if (this.grounded) {
      this.velocity.y = 3.2;
      this.grounded = false;
    }
    return true;
  }

  /**
   * Analytical 2-bone IK solver for Left Arm (`upperArmL` len=0.29, `foreArmL` len=0.27)
   * so the hunter's left gauntlet firmly grips the two-handed Greatsword hilt / Bowgun foregrip!
   */
  private solveLeftArmTwoHandedIK(worldGripTarget: THREE.Vector3): void {
    this.clavicleL.updateWorldMatrix(true, false);
    this._invMat.copy(this.clavicleL.matrixWorld).invert();
    const localTarget = this._v1.copy(worldGripTarget).applyMatrix4(this._invMat);

    const l1 = 0.29;
    const l2 = 0.27;
    const dist = clamp(localTarget.length(), 0.12, l1 + l2 - 0.006);

    // Law of cosines for elbow interior angle
    const cosElbow = clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1);
    const elbowInterior = Math.acos(cosElbow);
    const elbowBend = -(Math.PI - elbowInterior); // negative X bends forearm forward!

    const cosShoulderOffset = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const shoulderOffset = Math.acos(cosShoulderOffset);

    // Aim upperArm (-Y rest axis) toward localTarget with outward/downward elbow pole
    const dir = this._v2.copy(localTarget).normalize();
    // Rest axis is (0, -1, 0). Pitch around X (`rx < 0` moves -Y toward +Z) and roll around Z (`rz < 0` moves -Y toward -X across chest)
    const pitchToTarget = -Math.atan2(dir.z, Math.max(0.05, -dir.y));
    const rollAcrossChest = Math.asin(clamp(dir.x, -0.95, 0.95));

    this.upperArmL.rotation.set(
      pitchToTarget - shoulderOffset * 0.82,
      0.22,
      rollAcrossChest - shoulderOffset * 0.28
    );
    this.foreArmL.rotation.set(elbowBend, 0, 0);
  }

  public update(
    dt: number,
    elapsed: number,
    input: FrameInput,
    cameraYaw: number,
    cameraAimDir: THREE.Vector3,
    lockTargetPos: THREE.Vector3 | null,
    obstacles: ArenaObstacle[],
    arenaRadius: number,
    vfx: VfxSystem
  ): ActiveMeleeHitbox {
    this.iframeTimer = Math.max(0, this.iframeTimer - dt);
    this.bowgunCooldown = Math.max(0, this.bowgunCooldown - dt);
    this.comboWindowTimer = Math.max(0, this.comboWindowTimer - dt);

    if (this.action !== 'dodge' && this.action !== 'charging_gs') {
      this.stamina = Math.min(this.maxStamina, this.stamina + 22 * dt);
    }

    // Weapon hotkeys
    if (input.switchWeaponJustPressed) {
      this.switchWeapon();
    } else if (input.selectGreatsword) {
      this.switchWeapon('greatsword');
    } else if (input.selectBowgun) {
      this.switchWeapon('bowgun');
    }

    // Camera-relative 360° free movement vector (NEVER locked to face dragon!)
    const sinCam = Math.sin(cameraYaw);
    const cosCam = Math.cos(cameraYaw);
    // Camera forward on XZ plane is (-sinCam, -cosCam) or (+sinCam, +cosCam) depending on camera convention:
    // In HuntingCamera: camera sits behind hunter along (-sin(yaw), +cos(yaw))? Let's standardize:
    // HuntingCamera look direction horizontal forward = (Math.sin(cameraYaw), 0, Math.cos(cameraYaw))!
    // Camera right = (-Math.cos(cameraYaw), 0, Math.sin(cameraYaw))? Wait: (+Y) x (+Forward):
    // Forward = (sinY, 0, cosY). Up = (0, 1, 0). Forward x Up = (-cosY, 0, sinY) = RIGHT!
    const fwdX = Math.sin(cameraYaw);
    const fwdZ = Math.cos(cameraYaw);
    const rightX = -Math.cos(cameraYaw);
    const rightZ = Math.sin(cameraYaw);

    const wishX = fwdX * input.moveZ + rightX * input.moveX;
    const wishZ = fwdZ * input.moveZ + rightZ * input.moveX;
    const wishMag = clamp(Math.hypot(wishX, wishZ), 0, 1);

    // Dodge roll trigger (cancels charge / recovery / locomotion)
    if (
      input.dodgeJustPressed &&
      this.action !== 'dodge' &&
      this.action !== 'stagger' &&
      this.stamina >= 20
    ) {
      this.stamina -= 20;
      this.action = 'dodge';
      this.actionTimer = 0;
      this.actionDuration = 0.52;
      this.iframeTimer = 0.38;
      this.chargeTime = 0;
      this.chargeTier = 0;
      vfx.clearSwordTrail();
      if (wishMag > 0.12) {
        this.dodgeDir.set(wishX / wishMag, 0, wishZ / wishMag);
        this.yaw = Math.atan2(this.dodgeDir.x, this.dodgeDir.z);
      } else {
        this.dodgeDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      }
      if (this.onDodge) this.onDodge();
    }

    // Jump trigger (leap over arena obstacles!)
    if (
      input.jumpJustPressed &&
      this.grounded &&
      this.action !== 'dodge' &&
      this.action !== 'stagger' &&
      this.action !== 'slash_gs'
    ) {
      this.grounded = false;
      this.velocity.y = 8.4; // Comfortably clears 1.0m-1.4m arena barricades & braziers!
      this.action = 'locomotion';
      this.chargeTime = 0;
      if (this.onJump) this.onJump();
    }

    // Weapon state machine
    const hitbox: ActiveMeleeHitbox = {
      active: false,
      swingId: this.currentSwingId,
      baseWorld: new THREE.Vector3(),
      tipWorld: new THREE.Vector3(),
      damage: 0,
      partBreakMult: 1,
    };

    if (this.weapon === 'greatsword') {
      this.updateGreatswordCombat(dt, input, wishX, wishZ, wishMag, lockTargetPos, vfx, hitbox);
    } else {
      this.updateBowgunCombat(dt, input, cameraYaw, cameraAimDir, lockTargetPos, vfx);
    }

    // Horizontal velocity & rotation update
    if (this.action === 'dodge') {
      this.actionTimer += dt;
      const t = this.actionTimer / this.actionDuration;
      const rollSpd = t < 0.72 ? 12.2 : lerp(12.2, 4.5, (t - 0.72) / 0.28);
      this.velocity.x = this.dodgeDir.x * rollSpd;
      this.velocity.z = this.dodgeDir.z * rollSpd;
      if (t >= 1) {
        this.action = 'locomotion';
      }
    } else if (this.action === 'stagger') {
      this.actionTimer += dt;
      this.velocity.x = damp(this.velocity.x, 0, 6.5, dt);
      this.velocity.z = damp(this.velocity.z, 0, 6.5, dt);
      if (this.actionTimer >= this.actionDuration) {
        this.action = 'locomotion';
      }
    } else if (this.action === 'charging_gs') {
      // Slow grounded walk/pivot allowed during Greatsword charge
      const moveScale = 1.65;
      this.velocity.x = damp(this.velocity.x, wishX * moveScale, 10, dt);
      this.velocity.z = damp(this.velocity.z, wishZ * moveScale, 10, dt);
      if (lockTargetPos) {
        const toBossYaw = Math.atan2(
          lockTargetPos.x - this.position.x,
          lockTargetPos.z - this.position.z
        );
        this.yaw = dampAngle(this.yaw, toBossYaw, 5.5, dt);
      } else if (wishMag > 0.15) {
        this.yaw = dampAngle(this.yaw, Math.atan2(wishX, wishZ), 5.5, dt);
      }
    } else if (this.action === 'slash_gs') {
      // Forward lunge inertia during strike window
      const t = this.actionTimer / this.actionDuration;
      const lunge = t > 0.14 && t < 0.42 ? 5.6 : 0.6;
      this.velocity.x = damp(this.velocity.x, Math.sin(this.yaw) * lunge, 11, dt);
      this.velocity.z = damp(this.velocity.z, Math.cos(this.yaw) * lunge, 11, dt);
    } else {
      // Free 360° locomotion (or strafing when aiming Bowgun)
      const maxRunSpeed =
        this.weapon === 'bowgun' && (this.isAimingBowgun || this.action === 'charging_bg')
          ? 4.8
          : 7.9;
      this.velocity.x = damp(this.velocity.x, wishX * maxRunSpeed, 12, dt);
      this.velocity.z = damp(this.velocity.z, wishZ * maxRunSpeed, 12, dt);

      if (this.weapon === 'bowgun' && (this.isAimingBowgun || this.action === 'charging_bg' || input.attackHeld)) {
        // Face camera aim direction while shooting/aiming Bowgun
        this.yaw = dampAngle(this.yaw, cameraYaw, 16, dt);
      } else if (wishMag > 0.08) {
        // Free movement: smoothly face movement direction (NEVER forced to face dragon!)
        const moveYaw = Math.atan2(wishX, wishZ);
        this.yaw = dampAngle(this.yaw, moveYaw, 13, dt);
      }
    }

    // Apply physics & obstacle / jump-vault collision
    this.applyPhysicsAndObstacles(dt, obstacles, arenaRadius);

    // Update 18-joint skeletal pose & secondary cape physics
    this.animateRig(dt, elapsed);

    // Sample world-space sword ribbon & melee hitbox after rig matrix update
    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;
    this.root.updateMatrixWorld(true);

    if (this.weapon === 'greatsword' && (this.action === 'slash_gs' || this.action === 'aerial_slash')) {
      const t = this.actionTimer / this.actionDuration;
      const activeStart = this.action === 'aerial_slash' ? 0.12 : 0.17;
      const activeEnd = this.action === 'aerial_slash' ? 0.72 : 0.52;
      if (t >= activeStart && t <= activeEnd) {
        this.gsBaseAnchor.getWorldPosition(hitbox.baseWorld);
        this.gsTipAnchor.getWorldPosition(hitbox.tipWorld);
        hitbox.active = true;
        vfx.pushSwordTrailSample(hitbox.baseWorld, hitbox.tipWorld, Math.max(1, this.chargeTier));
      }
    }

    return hitbox;
  }

  private updateGreatswordCombat(
    dt: number,
    input: FrameInput,
    wishX: number,
    wishZ: number,
    wishMag: number,
    lockTargetPos: THREE.Vector3 | null,
    vfx: VfxSystem,
    hitbox: ActiveMeleeHitbox
  ): void {
    // Mid-air jumping cleave!
    if (!this.grounded && (input.attackJustPressed || input.secondaryJustPressed) && this.action === 'locomotion') {
      this.startGreatswordSlash(2, 0.58, lockTargetPos, wishX, wishZ, wishMag);
      this.action = 'aerial_slash';
      this.velocity.y = Math.min(this.velocity.y, -2.5);
      return;
    }

    if (this.action === 'locomotion') {
      if (input.attackJustPressed) {
        this.action = 'charging_gs';
        this.chargeTime = 0;
        this.chargeTier = 0;
        if (lockTargetPos) {
          this.yaw = Math.atan2(
            lockTargetPos.x - this.position.x,
            lockTargetPos.z - this.position.z
          );
        } else if (wishMag > 0.15) {
          this.yaw = Math.atan2(wishX, wishZ);
        }
      } else if (input.secondaryJustPressed) {
        // Wide spinning heavy sweep (combo index 2)
        this.comboIndex = 2;
        this.startGreatswordSlash(1, 0.78, lockTargetPos, wishX, wishZ, wishMag);
      }
    } else if (this.action === 'charging_gs') {
      this.chargeTime += dt;
      const prevTier = this.chargeTier;
      if (this.chargeTime >= 1.45) {
        this.chargeTier = 3;
      } else if (this.chargeTime >= 0.72) {
        this.chargeTier = 2;
      } else if (this.chargeTime >= 0.22) {
        this.chargeTier = 1;
      }

      if (this.chargeTier > prevTier) {
        vfx.spawnShockwave(
          this.position.x,
          this.position.y + 0.12,
          this.position.z,
          1.8 + this.chargeTier * 0.7,
          this.chargeTier === 3 ? 0xfff0a0 : 0xff6622
        );
      }

      // Emit gathering ember aura around blade while charging
      if (Math.random() < 0.65) {
        this.gsTipAnchor.getWorldPosition(this._v1);
        vfx.emitEntityFlame(this._v1.x, this._v1.y, this._v1.z, 0.45 + this.chargeTier * 0.22);
      }

      // Release to unleash slash (or auto-release shortly after full Tier 3 overcharge)
      if (!input.attackHeld || input.attackJustReleased || this.chargeTime >= 2.15) {
        if (this.chargeTier <= 0) {
          // Quick tap combo slash!
          if (this.comboWindowTimer <= 0) this.comboIndex = 0;
          const dur = this.comboIndex === 2 ? 0.8 : 0.64;
          this.startGreatswordSlash(0, dur, lockTargetPos, wishX, wishZ, wishMag);
          this.comboIndex = (this.comboIndex + 1) % 3;
        } else {
          // True Charged Heavy Cleave!
          this.comboIndex = 0;
          this.startGreatswordSlash(this.chargeTier, 0.86, lockTargetPos, wishX, wishZ, wishMag);
        }
      }
    } else if (this.action === 'slash_gs' || this.action === 'aerial_slash') {
      this.actionTimer += dt;
      const tierMult =
        this.chargeTier === 3 ? 2.65 : this.chargeTier === 2 ? 1.85 : this.chargeTier === 1 ? 1.35 : 1.0;
      const comboBonus = this.comboIndex === 0 && this.chargeTier === 0 ? 1.2 : 1.0;
      hitbox.damage = Math.round(58 * tierMult * comboBonus);
      hitbox.partBreakMult = this.chargeTier >= 2 ? 1.75 : 1.35;

      // Ground slam shockwave when heavy charged slash impacts floor!
      if (
        this.chargeTier >= 2 &&
        this.actionTimer >= this.actionDuration * 0.4 &&
        this.actionTimer - dt < this.actionDuration * 0.4
      ) {
        this.gsTipAnchor.getWorldPosition(this._v1);
        vfx.spawnShockwave(this._v1.x, Math.max(0.08, this.position.y + 0.08), this._v1.z, 3.6, 0xff8822);
        vfx.emitHitSparks(this._v1, 16, this.chargeTier >= 3);
      }

      if (this.actionTimer >= this.actionDuration) {
        this.action = 'locomotion';
        this.comboWindowTimer = 0.9;
        this.chargeTier = 0;
        this.chargeTime = 0;
      }
    }

    // Glow rune intensity by charge tier
    const targetGlow =
      this.action === 'charging_gs' || this.action === 'slash_gs'
        ? 1.6 + this.chargeTier * 1.9
        : 1.25;
    this.gsRuneMat.emissiveIntensity = damp(this.gsRuneMat.emissiveIntensity, targetGlow, 10, dt);
  }

  private startGreatswordSlash(
    tier: number,
    duration: number,
    lockTargetPos: THREE.Vector3 | null,
    wishX: number,
    wishZ: number,
    wishMag: number
  ): void {
    this.action = 'slash_gs';
    this.actionTimer = 0;
    this.actionDuration = duration;
    this.chargeTier = tier;
    this.swingCounter += 1;
    this.currentSwingId = this.swingCounter;
    this.meleeHitDealtThisSwing = false;

    if (wishMag > 0.25) {
      this.yaw = Math.atan2(wishX, wishZ);
    } else if (lockTargetPos) {
      this.yaw = Math.atan2(
        lockTargetPos.x - this.position.x,
        lockTargetPos.z - this.position.z
      );
    }

    if (this.onSlashSwing) {
      this.onSlashSwing(tier, tier >= 2 || this.comboIndex === 2);
    }
  }

  private updateBowgunCombat(
    dt: number,
    input: FrameInput,
    _cameraYaw: number,
    cameraAimDir: THREE.Vector3,
    lockTargetPos: THREE.Vector3 | null,
    vfx: VfxSystem
  ): void {
    this.isAimingBowgun = input.secondaryHeld;

    if (this.action === 'locomotion') {
      if (input.attackJustPressed && this.bowgunCooldown <= 0) {
        this.action = 'charging_bg';
        this.chargeTime = 0;
        this.chargeTier = 0;
      }
    } else if (this.action === 'charging_bg') {
      this.chargeTime += dt;
      this.chargeTier = this.chargeTime >= 0.65 ? 3 : this.chargeTime >= 0.25 ? 1 : 0;

      if (!input.attackHeld || input.attackJustReleased || this.chargeTime >= 1.35) {
        const isChargedPiercer = this.chargeTime >= 0.55;
        this.root.updateMatrixWorld(true);
        this.bgMuzzleAnchor.getWorldPosition(this._v1);

        // Compute projectile direction: toward lockTarget if locked & not manually free-aiming far away, else cameraAimDir
        const shotDir = this._v2.copy(cameraAimDir);
        if (lockTargetPos) {
          this._v3.copy(lockTargetPos).sub(this._v1).normalize();
          // Soft precision blend toward locked dragon part!
          shotDir.lerp(this._v3, this.isAimingBowgun ? 0.55 : 0.85).normalize();
        }

        vfx.fireBowgunBolt(this._v1, shotDir, isChargedPiercer);
        vfx.emitHitSparks(this._v1, isChargedPiercer ? 14 : 6, isChargedPiercer);

        this.bowgunCooldown = isChargedPiercer ? 0.42 : 0.2;
        this.action = 'locomotion';
        this.chargeTime = 0;
        this.chargeTier = 0;

        if (this.onBowgunFire) {
          this.onBowgunFire(isChargedPiercer);
        }
      }
    }

    this.bgCoreMat.emissiveIntensity =
      this.action === 'charging_bg' ? 2.2 + this.chargeTime * 4.5 : 1.5;
  }

  private applyPhysicsAndObstacles(
    dt: number,
    obstacles: ArenaObstacle[],
    arenaRadius: number
  ): void {
    const prevY = this.position.y;
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    if (!this.grounded) {
      this.velocity.y -= 21.5 * dt;
      this.position.y += this.velocity.y * dt;
    }

    // Check floor + obstacle top surfaces (allows jumping onto AND vaulting right over arena obstacles!)
    let supportHeight = 0;
    const hunterRadius = 0.46;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const dx = this.position.x - obs.x;
      const dz = this.position.z - obs.z;
      const dist = Math.hypot(dx, dz);
      const minDist = obs.radius + hunterRadius;

      if (dist < minDist) {
        // Can the hunter stand on or vault over this obstacle?
        if (obs.jumpable && (prevY >= obs.height - 0.25 || this.position.y >= obs.height - 0.2)) {
          supportHeight = Math.max(supportHeight, obs.height);
        } else if (obs.jumpable && !this.grounded && this.velocity.y > 0.5 && this.position.y > obs.height * 0.42) {
          // Smooth mid-jump hurdle assist so hunter never snags awkwardly on barricade lip!
          this.position.y = Math.max(this.position.y, obs.height + 0.05);
          supportHeight = Math.max(supportHeight, obs.height);
        } else {
          // Horizontal push-out
          const nx = dist > 0.0001 ? dx / dist : 1;
          const nz = dist > 0.0001 ? dz / dist : 0;
          this.position.x = obs.x + nx * minDist;
          this.position.z = obs.z + nz * minDist;
        }
      }
    }

    // Check landing or stepping off obstacle
    if (this.position.y <= supportHeight + 0.02 && this.velocity.y <= 0) {
      this.position.y = supportHeight;
      this.velocity.y = 0;
      this.grounded = true;
      if (this.action === 'aerial_slash' && this.actionTimer > 0.25) {
        // Allow aerial landing slam follow-through
      }
    } else if (this.position.y > supportHeight + 0.04) {
      this.grounded = false;
    }

    // Arena perimeter boundary: playable all the way to playableRadius (38.0m), right next to front-row spectators!
    const radialDist = Math.hypot(this.position.x, this.position.z);
    if (radialDist > arenaRadius) {
      const scale = arenaRadius / radialDist;
      this.position.x *= scale;
      this.position.z *= scale;
    }
  }

  /**
   * 18-joint AAA-style procedural pose synthesis with two-handed weapon IK.
   * Strict coordinate rule:
   * - Limbs hang along -Y: rotation.x < 0 swings FORWARD (+Z), rotation.x > 0 swings BACKWARD (-Z).
   * - Knees ALWAYS bend with shin.rotation.x >= 0.
   * - Elbows ALWAYS bend with foreArm.rotation.x <= 0.
   * - Spine/Chest extend along +Y: rotation.x > 0 leans FORWARD (+Z).
   */
  private animateRig(dt: number, elapsed: number): void {
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.smoothedSpeed = damp(this.smoothedSpeed, horizSpeed, 12, dt);
    const runRatio = clamp(this.smoothedSpeed / 7.8, 0, 1);

    if (this.grounded && runRatio > 0.05) {
      this.gaitPhase += dt * (5.2 + runRatio * 6.8);
    }

    // Reset neutral base rotations
    let pelvisY = 0.94;
    let pelvisPitch = 0;
    let pelvisYaw = 0;
    let pelvisRoll = 0;

    let spinePitch = 0;
    let chestPitch = 0;
    let chestYaw = 0;
    let headPitch = 0;
    let headYaw = 0;

    let thighLPitch = 0, thighLRoll = 0.05, shinLPitch = 0.06, footLPitch = 0;
    let thighRPitch = 0, thighRRoll = -0.05, shinRPitch = 0.06, footRPitch = 0;

    // Right arm + weapon hand pose
    let clavRPitch = 0, clavRYaw = 0;
    let uArmRPitch = 0.12, uArmRYaw = 0, uArmRRoll = -0.14;
    let fArmRPitch = -0.45, fArmRYaw = 0;
    let handRPitch = 0, handRYaw = 0, handRRoll = 0;
    let useTwoHandIK = true;

    // --- 1. Lower Body Gait / Jump / Dodge ---
    if (this.action === 'dodge') {
      const t = clamp(this.actionTimer / this.actionDuration, 0, 1);
      // Full tucked forward somersault!
      pelvisY = 0.62 + Math.sin(t * Math.PI) * 0.24;
      pelvisPitch = t * Math.PI * 2;
      spinePitch = 0.45;
      chestPitch = 0.35;
      thighLPitch = -1.15;
      shinLPitch = 1.65;
      thighRPitch = -1.05;
      shinRPitch = 1.55;
      useTwoHandIK = false;
    } else if (!this.grounded) {
      // Heroic mid-air jump / vault pose
      const rising = clamp(this.velocity.y / 8.0, -1, 1);
      pelvisY = 0.94;
      spinePitch = 0.14 - rising * 0.1;
      thighLPitch = -0.78 - rising * 0.18;
      shinLPitch = 1.15;
      footLPitch = 0.25;
      thighRPitch = 0.22 - rising * 0.12;
      shinRPitch = 0.68;
      footRPitch = 0.3;
    } else if (runRatio > 0.06) {
      // Grounded athletic knight run cycle!
      const p = this.gaitPhase;
      const sinP = Math.sin(p);
      const cosP = Math.cos(p);

      // Double-frequency hip bounce + subtle hip sway & counter-twist
      pelvisY = 0.92 - runRatio * 0.05 + Math.abs(cosP) * 0.065 * runRatio;
      pelvisYaw = -sinP * 0.12 * runRatio;
      pelvisRoll = cosP * 0.04 * runRatio;

      // Forward athletic torso lean + shoulder counter-rotation!
      spinePitch = 0.14 * runRatio;
      chestPitch = 0.12 * runRatio;
      chestYaw = sinP * 0.18 * runRatio;
      headPitch = -0.18 * runRatio;
      headYaw = -chestYaw * 0.55;

      // Left leg (phase p) & Right leg (phase p + PI)
      // Recall: negative pitch = forward swing (+Z), positive shin = natural knee bend!
      const strideAmp = 0.66 * runRatio;
      thighLPitch = -sinP * strideAmp - 0.06 * runRatio;
      shinLPitch = 0.14 + Math.max(0, cosP * 0.75 + 0.35) * 0.88 * runRatio;
      footLPitch = -thighLPitch * 0.35;

      const sinPR = Math.sin(p + Math.PI);
      const cosPR = Math.cos(p + Math.PI);
      thighRPitch = -sinPR * strideAmp - 0.06 * runRatio;
      shinRPitch = 0.14 + Math.max(0, cosPR * 0.75 + 0.35) * 0.88 * runRatio;
      footRPitch = -thighRPitch * 0.35;
    } else {
      // Grounded combat ready breathing stance
      const breath = Math.sin(elapsed * 2.4);
      pelvisY = 0.91 + breath * 0.012;
      pelvisYaw = -0.18;
      chestYaw = 0.18;
      chestPitch = 0.04 + breath * 0.018;
      thighLPitch = -0.16;
      thighLRoll = 0.1;
      shinLPitch = 0.28;
      footLPitch = -0.1;
      thighRPitch = 0.14;
      thighRRoll = -0.1;
      shinRPitch = 0.24;
      footRPitch = -0.12;
    }

    // --- 2. Upper Body & Two-Handed Weapon Choreography ---
    if (this.action === 'stagger') {
      const t = clamp(this.actionTimer / this.actionDuration, 0, 1);
      const recoil = Math.sin(t * Math.PI);
      spinePitch = -0.38 * recoil;
      chestPitch = -0.28 * recoil;
      uArmRPitch = 0.45 * recoil;
      fArmRPitch = -0.6;
      useTwoHandIK = false;
    } else if (this.weapon === 'greatsword') {
      this.greatswordHandGroup.position.set(0, -0.03, 0.02);
      this.greatswordHandGroup.rotation.set(0, 0, 0);

      if (this.action === 'charging_gs') {
        // Monster Hunter iconic True Charge wide crouched power-coil!
        const coil = smoothstep(0, 0.45, this.chargeTime);
        const tremor = this.chargeTier >= 2 ? Math.sin(elapsed * 46) * 0.018 : 0;
        pelvisY = lerp(pelvisY, 0.76, coil);
        thighLPitch = lerp(thighLPitch, -0.46, coil);
        shinLPitch = lerp(shinLPitch, 0.74, coil);
        thighRPitch = lerp(thighRPitch, 0.32, coil);
        shinRPitch = lerp(shinRPitch, 0.62, coil);

        spinePitch = lerp(spinePitch, 0.12, coil);
        chestPitch = lerp(chestPitch, -0.18, coil);
        chestYaw = lerp(chestYaw, -0.78, coil) + tremor;
        headYaw = 0.65 * coil;

        // Hoist Greatsword behind right shoulder ready to cleave
        clavRPitch = -0.25 * coil;
        uArmRPitch = lerp(0.1, -1.35, coil) + tremor;
        uArmRRoll = -0.42;
        fArmRPitch = -1.18;
        handRPitch = -0.95;
        handRYaw = -0.25;
      } else if (this.action === 'slash_gs' || this.action === 'aerial_slash') {
        const t = clamp(this.actionTimer / this.actionDuration, 0, 1);

        if (this.comboIndex === 2 && this.chargeTier <= 1 && this.action !== 'aerial_slash') {
          // Combo 3 / RMB: 360-degree heavy horizontal whirlwind cleave!
          const spin = smoothstep(0.1, 0.68, t);
          pelvisY = 0.82;
          pelvisYaw = spin * Math.PI * 2;
          spinePitch = 0.24;
          chestPitch = 0.16;
          uArmRPitch = -0.75;
          uArmRRoll = -0.85;
          fArmRPitch = -0.35;
          handRPitch = 0.25;
          handRRoll = -1.25;
        } else if (this.comboIndex === 1 && this.chargeTier === 0 && this.action !== 'aerial_slash') {
          // Combo 2: Rising diagonal cross-slash (low-left to high-right)
          const swing = smoothstep(0.12, 0.48, t);
          const settle = smoothstep(0.55, 1.0, t);
          chestYaw = lerp(0.72, -0.68, swing) * (1 - settle * 0.5);
          chestPitch = lerp(0.32, -0.12, swing);
          uArmRPitch = lerp(-0.35, -1.55, swing);
          uArmRRoll = lerp(0.35, -0.55, swing);
          fArmRPitch = lerp(-0.45, -0.75, swing);
          handRPitch = lerp(0.35, -0.35, swing);
          handRRoll = 0.65;
        } else {
          // Heavy Overhead / Diagonal Charged Cleave (3-phase: Anticipation -> Explosive Cleave -> Heavy Slam Recovery)
          if (t < 0.18) {
            const p = smoothstep(0, 0.18, t);
            pelvisY = lerp(0.82, 0.95, p);
            chestPitch = lerp(-0.15, -0.32, p);
            chestYaw = lerp(-0.65, -0.82, p);
            uArmRPitch = lerp(-1.25, -2.05, p); // Hoisted high overhead!
            uArmRRoll = -0.25;
            fArmRPitch = -0.95;
            handRPitch = -0.85;
          } else if (t < 0.48) {
            const p = smoothstep(0.18, 0.44, t);
            pelvisY = lerp(0.95, 0.74, p);
            thighLPitch = lerp(-0.2, -0.62, p);
            shinLPitch = lerp(0.3, 0.85, p);
            spinePitch = lerp(0.05, 0.36, p);
            chestPitch = lerp(-0.32, 0.42, p);
            chestYaw = lerp(-0.82, 0.48, p);
            headPitch = -0.28 * p;

            // Slam great-blade cleanly forward & down into arena stone!
            uArmRPitch = lerp(-2.05, -0.42, p);
            uArmRRoll = lerp(-0.25, 0.18, p);
            fArmRPitch = lerp(-0.95, -0.18, p);
            handRPitch = lerp(-0.85, 0.46, p);
          } else {
            // Heavy blade inertia settle -> smooth heave back to guard stance
            const p = smoothstep(0.52, 1.0, t);
            pelvisY = lerp(0.74, 0.9, p);
            thighLPitch = lerp(-0.62, -0.18, p);
            shinLPitch = lerp(0.85, 0.28, p);
            spinePitch = lerp(0.36, 0.08, p);
            chestPitch = lerp(0.42, 0.05, p);
            chestYaw = lerp(0.48, -0.22, p);

            uArmRPitch = lerp(-0.42, -0.52, p);
            uArmRRoll = lerp(0.18, -0.35, p);
            fArmRPitch = lerp(-0.18, -0.88, p);
            handRPitch = lerp(0.46, -0.55, p);
          }
        }
      } else {
        // Greatsword Idle & Athletic Running Carry (two-handed diagonal across chest / right shoulder!)
        const bob = Math.sin(this.gaitPhase) * 0.06 * runRatio;
        uArmRPitch = -0.52 + bob;
        uArmRYaw = -0.22;
        uArmRRoll = -0.38;
        fArmRPitch = -0.96 - bob * 0.5;
        handRPitch = -0.62;
        handRYaw = 0.32;
        handRRoll = -0.28;
      }
    } else {
      // Heavy Bowgun Over-the-Shoulder Aiming & Recoil Stance!
      const recoil = this.bowgunCooldown > 0.08 ? (this.bowgunCooldown - 0.08) * 1.4 : 0;
      chestYaw = 0.28;
      chestPitch = 0.06 - recoil * 0.22;
      headYaw = -0.24;

      uArmRPitch = -0.88 - recoil * 0.25;
      uArmRYaw = 0.12;
      uArmRRoll = -0.2;
      fArmRPitch = -0.68 - recoil * 0.2;

      this.bowgunHandGroup.position.set(0.04, -0.02, 0.06);
      // Compensate arm pitch so barrel points horizontally forward (+Z)
      this.bowgunHandGroup.rotation.set(1.52, -0.26, 0);
      handRPitch = 0;
      handRYaw = 0;
      handRRoll = 0;
    }

    // Apply transforms to skeletal hierarchy
    this.pelvis.position.y = pelvisY;
    this.pelvis.rotation.set(pelvisPitch, pelvisYaw, pelvisRoll);
    this.spine.rotation.set(spinePitch, 0, 0);
    this.chest.rotation.set(chestPitch, chestYaw, 0);
    this.head.rotation.set(headPitch, headYaw, 0);

    this.thighL.rotation.set(thighLPitch, 0, thighLRoll);
    this.shinL.rotation.set(shinLPitch, 0, 0);
    this.footL.rotation.set(footLPitch, 0, 0);

    this.thighR.rotation.set(thighRPitch, 0, thighRRoll);
    this.shinR.rotation.set(shinRPitch, 0, 0);
    this.footR.rotation.set(footRPitch, 0, 0);

    this.clavicleR.rotation.set(clavRPitch, clavRYaw, 0);
    this.upperArmR.rotation.set(uArmRPitch, uArmRYaw, uArmRRoll);
    this.foreArmR.rotation.set(fArmRPitch, fArmRYaw, 0);
    this.handR.rotation.set(handRPitch, handRYaw, handRRoll);

    // Solve Two-Handed Left Arm IK onto active weapon's secondary grip!
    if (useTwoHandIK) {
      this.root.position.copy(this.position);
      this.root.rotation.y = this.yaw;
      this.root.updateMatrixWorld(true);

      const gripObj =
        this.weapon === 'greatsword' ? this.gsOffhandGripAnchor : this.bgOffhandGripAnchor;
      gripObj.getWorldPosition(this._v3);
      this.solveLeftArmTwoHandedIK(this._v3);
    } else {
      // Tucked arms during dodge / stagger
      this.upperArmL.rotation.set(-0.85, 0, 0.25);
      this.foreArmL.rotation.set(-1.25, 0, 0);
    }

    // Dynamic 4-segment cloth cape billow
    const billowBase = 0.16 + runRatio * 0.62 + (this.grounded ? 0 : 0.35);
    for (let i = 0; i < this.capeSegments.length; i++) {
      const seg = this.capeSegments[i];
      const wave = Math.sin(elapsed * (5.5 + runRatio * 6) - i * 0.85) * (0.06 + runRatio * 0.09);
      seg.rotation.x = -(i === 0 ? billowBase : 0.08 + wave);
      seg.rotation.y = -chestYaw * 0.25 + Math.cos(elapsed * 3.8 - i * 0.7) * 0.05;
    }
  }
}
