import * as THREE from 'three';
import { clamp, lerp } from '../core/math';
import { ProceduralTextures } from '../gfx/ProceduralTextures';

interface ParticleItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  sizeStart: number;
  sizeEnd: number;
  gravity: number;
  colorStart: THREE.Color;
  colorEnd: THREE.Color;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxRadius: number;
}

export interface ProjectileBolt {
  active: boolean;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxLife: number;
  damage: number;
  partBreakMult: number;
  isPiercingCharged: boolean;
  hitParts: Record<string, boolean>;
  mesh: THREE.Group;
}

export class VfxSystem {
  private group: THREE.Group;

  // High-capacity instanced additive particle pool (flames, sparks, dragon breath, explosions, rat fire)
  private readonly maxParticles = 900;
  private particleMesh: THREE.InstancedMesh;
  private particles: ParticleItem[] = [];
  private nextParticleIdx = 0;
  private dummy = new THREE.Object3D();
  private tempColor = new THREE.Color();

  // Sword arc ribbon trail
  private ribbonMaxPoints = 22;
  private ribbonHistoryTip: THREE.Vector3[] = [];
  private ribbonHistoryBase: THREE.Vector3[] = [];
  private ribbonGeo: THREE.BufferGeometry;
  private ribbonMat: THREE.MeshBasicMaterial;
  private ribbonMesh: THREE.Mesh;
  private ribbonAlpha = 0;

  // Scorch marks on arena floor
  private scorchMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; age: number }> = [];
  private scorchCursor = 0;

  // Shockwave rings
  private rings: ShockwaveRing[] = [];

  // Ranged Bowgun Bolts
  public bolts: ProjectileBolt[] = [];

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    const pGeo = new THREE.PlaneGeometry(1, 1);
    const pMat = new THREE.MeshBasicMaterial({
      map: ProceduralTextures.createSoftParticleTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, this.maxParticles);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.instanceColor = new THREE.InstancedBufferAttribute(
      new Float32Array(this.maxParticles * 3),
      3
    );
    this.particleMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        sizeStart: 0.2,
        sizeEnd: 0.05,
        gravity: 0,
        colorStart: new THREE.Color(0xffffff),
        colorEnd: new THREE.Color(0xff4400),
      });
      this.dummy.position.set(0, -999, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
      this.particleMesh.setColorAt(i, this.tempColor.setHex(0x000000));
    }
    this.group.add(this.particleMesh);

    // Greatsword dynamic ribbon trail geometry
    const vertCount = this.ribbonMaxPoints * 2;
    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];
    for (let i = 0; i < this.ribbonMaxPoints - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.ribbonGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.ribbonGeo.setIndex(indices);

    this.ribbonMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.visible = false;
    this.group.add(this.ribbonMesh);

    // Pre-allocate scorch decals
    const scorchTex = ProceduralTextures.createScorchDecalTexture();
    const scorchGeo = new THREE.PlaneGeometry(3.8, 3.8);
    scorchGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: scorchTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(scorchGeo, mat);
      mesh.position.set(0, -50, 0);
      mesh.visible = false;
      this.group.add(mesh);
      this.scorchMeshes.push({ mesh, mat, age: 999 });
    }

    // Pre-allocate shockwave rings
    const ringGeo = new THREE.RingGeometry(0.65, 1.0, 36);
    ringGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffaa44,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, age: 99, life: 0.5, maxRadius: 4 });
    }

    // Pre-allocate Bowgun Bolts
    const boltShaftGeo = new THREE.CylinderGeometry(0.032, 0.05, 1.35, 6);
    boltShaftGeo.rotateX(Math.PI * 0.5);
    const boltTipGeo = new THREE.ConeGeometry(0.09, 0.35, 6);
    boltTipGeo.rotateX(Math.PI * 0.5);
    boltTipGeo.translate(0, 0, 0.72);

    for (let i = 0; i < 18; i++) {
      const bGrp = new THREE.Group();
      const shaft = new THREE.Mesh(
        boltShaftGeo,
        new THREE.MeshBasicMaterial({ color: 0xffc66d })
      );
      const tip = new THREE.Mesh(
        boltTipGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      bGrp.add(shaft);
      bGrp.add(tip);
      bGrp.visible = false;
      this.group.add(bGrp);

      this.bolts.push({
        active: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxLife: 1.6,
        damage: 36,
        partBreakMult: 1.25,
        isPiercingCharged: false,
        hitParts: {},
        mesh: bGrp,
      });
    }
  }

  public spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
    gravity: number,
    hexStart: number,
    hexEnd: number
  ): void {
    const p = this.particles[this.nextParticleIdx];
    this.nextParticleIdx = (this.nextParticleIdx + 1) % this.maxParticles;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.life = life;
    p.sizeStart = sizeStart;
    p.sizeEnd = sizeEnd;
    p.gravity = gravity;
    p.colorStart.setHex(hexStart);
    p.colorEnd.setHex(hexEnd);
  }

  public emitHitSparks(pos: THREE.Vector3, count: number, isWeakpoint: boolean): void {
    const c1 = isWeakpoint ? 0xfff3b0 : 0xffd28a;
    const c2 = isWeakpoint ? 0xff4500 : 0xcc3300;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 9.5;
      const vy = 2.0 + Math.random() * 6.5;
      this.spawnParticle(
        pos.x,
        pos.y,
        pos.z,
        Math.cos(ang) * spd,
        vy,
        Math.sin(ang) * spd,
        0.25 + Math.random() * 0.32,
        isWeakpoint ? 0.42 : 0.28,
        0.04,
        -16.0,
        c1,
        c2
      );
    }
  }

  public emitPartBreakExplosion(pos: THREE.Vector3): void {
    this.spawnShockwave(pos.x, Math.max(0.08, pos.y * 0.2), pos.z, 7.5, 0xffaa33);
    for (let i = 0; i < 55; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.3) * Math.PI;
      const spd = 4 + Math.random() * 14;
      this.spawnParticle(
        pos.x,
        pos.y,
        pos.z,
        Math.cos(theta) * Math.cos(phi) * spd,
        Math.abs(Math.sin(phi)) * spd + 2.5,
        Math.sin(theta) * Math.cos(phi) * spd,
        0.45 + Math.random() * 0.55,
        0.85,
        0.08,
        -12.0,
        0xffffcc,
        0xff3300
      );
    }
  }

  public emitDragonBreathCone(
    mouthPos: THREE.Vector3,
    dir: THREE.Vector3,
    range: number
  ): void {
    // Dense volumetric fire cone particles
    for (let i = 0; i < 14; i++) {
      const spreadX = (Math.random() - 0.5) * 0.26;
      const spreadY = (Math.random() - 0.5) * 0.18;
      const spreadZ = (Math.random() - 0.5) * 0.26;
      const vx = (dir.x + spreadX) * (range * 1.65);
      const vy = (dir.y + spreadY) * (range * 1.65);
      const vz = (dir.z + spreadZ) * (range * 1.65);
      this.spawnParticle(
        mouthPos.x + dir.x * 0.6,
        mouthPos.y + dir.y * 0.6,
        mouthPos.z + dir.z * 0.6,
        vx,
        vy,
        vz,
        0.52 + Math.random() * 0.22,
        0.95,
        3.4,
        2.2,
        0xfff2b2,
        0xd92600
      );
    }
  }

  public emitEntityFlame(x: number, y: number, z: number, scale = 1.0): void {
    this.spawnParticle(
      x + (Math.random() - 0.5) * 0.25 * scale,
      y + Math.random() * 0.35 * scale,
      z + (Math.random() - 0.5) * 0.25 * scale,
      (Math.random() - 0.5) * 0.8,
      1.6 + Math.random() * 2.2,
      (Math.random() - 0.5) * 0.8,
      0.28 + Math.random() * 0.22,
      0.55 * scale,
      0.08 * scale,
      1.5,
      0xffe484,
      0xff2a00
    );
  }

  public addScorchMark(x: number, z: number, scale = 1.0): void {
    const item = this.scorchMeshes[this.scorchCursor];
    this.scorchCursor = (this.scorchCursor + 1) % this.scorchMeshes.length;
    item.mesh.position.set(x, 0.025, z);
    item.mesh.rotation.y = Math.random() * Math.PI * 2;
    item.mesh.scale.setScalar(scale * (0.8 + Math.random() * 0.45));
    item.mesh.visible = true;
    item.mat.opacity = 0.82;
    item.age = 0;
  }

  public spawnShockwave(
    x: number,
    y: number,
    z: number,
    maxRadius: number,
    colorHex = 0xff9933
  ): void {
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.mesh.visible) {
        r.mesh.position.set(x, y, z);
        r.mesh.scale.setScalar(0.2);
        r.mesh.visible = true;
        r.mat.color.setHex(colorHex);
        r.mat.opacity = 0.9;
        r.age = 0;
        r.life = 0.42;
        r.maxRadius = maxRadius;
        return;
      }
    }
  }

  public fireBowgunBolt(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    isCharged: boolean
  ): void {
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        b.active = true;
        b.pos.copy(origin);
        b.prevPos.copy(origin);
        const speed = isCharged ? 66 : 52;
        b.vel.copy(direction).normalize().multiplyScalar(speed);
        b.age = 0;
        b.maxLife = 1.35;
        b.isPiercingCharged = isCharged;
        b.damage = isCharged ? 96 : 34;
        b.partBreakMult = isCharged ? 1.65 : 1.28;
        b.hitParts = {};
        b.mesh.position.copy(origin);
        b.mesh.lookAt(origin.clone().add(direction));
        b.mesh.scale.setScalar(isCharged ? 1.65 : 1.0);
        b.mesh.visible = true;
        return;
      }
    }
  }

  public pushSwordTrailSample(
    baseWorld: THREE.Vector3,
    tipWorld: THREE.Vector3,
    chargeTier: number
  ): void {
    this.ribbonHistoryBase.unshift(baseWorld.clone());
    this.ribbonHistoryTip.unshift(tipWorld.clone());
    if (this.ribbonHistoryBase.length > this.ribbonMaxPoints) {
      this.ribbonHistoryBase.pop();
      this.ribbonHistoryTip.pop();
    }
    this.ribbonAlpha = 1.0;
    this.rebuildRibbonGeometry(chargeTier);
  }

  public clearSwordTrail(): void {
    this.ribbonHistoryBase.length = 0;
    this.ribbonHistoryTip.length = 0;
    this.ribbonMesh.visible = false;
  }

  private rebuildRibbonGeometry(chargeTier: number): void {
    const n = this.ribbonHistoryBase.length;
    if (n < 2) {
      this.ribbonMesh.visible = false;
      return;
    }
    this.ribbonMesh.visible = true;
    const posAttr = this.ribbonGeo.attributes.position as THREE.BufferAttribute;
    const colAttr = this.ribbonGeo.attributes.color as THREE.BufferAttribute;

    const cHot =
      chargeTier >= 3
        ? new THREE.Color(0xfff5c0)
        : chargeTier === 2
        ? new THREE.Color(0xff7722)
        : new THREE.Color(0xffb86c);
    const cTail = new THREE.Color(0x551100);

    for (let i = 0; i < this.ribbonMaxPoints; i++) {
      const idx = Math.min(i, n - 1);
      const b = this.ribbonHistoryBase[idx];
      const t = this.ribbonHistoryTip[idx];
      const fade = Math.pow(1 - idx / Math.max(1, n - 1), 1.5) * this.ribbonAlpha;

      posAttr.setXYZ(i * 2, b.x, b.y, b.z);
      posAttr.setXYZ(i * 2 + 1, t.x, t.y, t.z);

      this.tempColor.copy(cTail).lerp(cHot, fade).multiplyScalar(fade);
      colAttr.setXYZ(i * 2, this.tempColor.r * 0.4, this.tempColor.g * 0.4, this.tempColor.b * 0.4);
      colAttr.setXYZ(i * 2 + 1, this.tempColor.r, this.tempColor.g, this.tempColor.b);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }

  public update(dt: number, cameraPos: THREE.Vector3): void {
    // Update particles
    let anyDirty = false;
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyDirty = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dummy.position.set(0, -999, 0);
        this.dummy.scale.setScalar(0.0001);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      const t = p.age / p.life;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.05 && p.gravity < 0) {
        p.y = 0.05;
        p.vy *= -0.25;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }

      const sz = lerp(p.sizeStart, p.sizeEnd, t);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.lookAt(cameraPos);
      this.dummy.scale.setScalar(sz);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);

      const fade = clamp(1 - Math.pow(t, 1.6), 0, 1);
      this.tempColor.copy(p.colorStart).lerp(p.colorEnd, t).multiplyScalar(fade);
      this.particleMesh.setColorAt(i, this.tempColor);
    }

    if (anyDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) {
        this.particleMesh.instanceColor.needsUpdate = true;
      }
    }

    // Fade sword ribbon
    if (this.ribbonMesh.visible) {
      this.ribbonAlpha = Math.max(0, this.ribbonAlpha - dt * 5.2);
      this.ribbonMat.opacity = this.ribbonAlpha * 0.88;
      if (this.ribbonAlpha <= 0.02) {
        this.clearSwordTrail();
      }
    }

    // Fade scorch decals gradually
    for (let i = 0; i < this.scorchMeshes.length; i++) {
      const s = this.scorchMeshes[i];
      if (!s.mesh.visible) continue;
      s.age += dt;
      if (s.age > 14) {
        s.mat.opacity = Math.max(0, 0.82 * (1 - (s.age - 14) / 4));
        if (s.mat.opacity <= 0.01) {
          s.mesh.visible = false;
        }
      }
    }

    // Expand shockwaves
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.mesh.visible) continue;
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) {
        r.mesh.visible = false;
      } else {
        const rad = lerp(0.5, r.maxRadius, 1 - Math.pow(1 - t, 2.4));
        r.mesh.scale.setScalar(rad);
        r.mat.opacity = (1 - t) * 0.85;
      }
    }

    // Advance bolts & emit glowing plasma trail
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.maxLife) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      b.prevPos.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);

      this.spawnParticle(
        b.pos.x,
        b.pos.y,
        b.pos.z,
        (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 0.6,
        0.16,
        b.isPiercingCharged ? 0.55 : 0.26,
        0.04,
        0,
        b.isPiercingCharged ? 0xfff5b8 : 0xffaa44,
        0xff3300
      );
    }
  }
}
