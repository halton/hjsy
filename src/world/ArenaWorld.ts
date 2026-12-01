import * as THREE from 'three';
import { createSeededRandom, fbm2D } from '../core/math';
import { ArenaObstacle } from '../core/types';
import { ProceduralTextures } from '../gfx/ProceduralTextures';

export interface SpectatorSeat {
  position: THREE.Vector3;
  facingAngle: number;
  tier: number;
}

export class ArenaWorld {
  public readonly playableRadius = 38.0; // Hunter can walk all the way to r = 38.0m right beside stands!
  public readonly standInnerRadius = 38.8;
  public obstacles: ArenaObstacle[] = [];
  public spectatorSeats: SpectatorSeat[] = [];

  public group: THREE.Group;
  private brazierFlames: THREE.Mesh[] = [];
  private brazierLights: THREE.PointLight[] = [];
  private banners: Array<{ mesh: THREE.Mesh; baseRotZ: number; phase: number }> = [];

  // Instanced drifting embers & ash
  private emberInstanced!: THREE.InstancedMesh;
  private emberCount = 420;
  private emberData: Array<{
    x: number;
    y: number;
    z: number;
    vy: number;
    drift: number;
    phase: number;
    scale: number;
  }> = [];
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.buildSkyAndMountains();
    this.buildArenaFloor();
    this.buildColiseumStandsAndArches();
    this.buildArenaObstacles();
    this.buildFloatingEmbers();
  }

  private buildSkyAndMountains(): void {
    const skyTex = ProceduralTextures.createSkyDomeTexture();
    const skyGeo = new THREE.SphereGeometry(230, 32, 20);
    const skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      fog: false,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.group.add(skyMesh);

    // Distant organic volcanic mountain range (broad sculpted massifs instead of sharp cones)
    const rng = createSeededRandom(9012);
    const cragMat = new THREE.MeshStandardMaterial({
      color: 0x2c1d1a,
      emissive: new THREE.Color(0x280d06),
      emissiveIntensity: 0.45,
      roughness: 0.95,
      metalness: 0.05,
      fog: true,
    });
    const peakCount = 22;
    for (let i = 0; i < peakCount; i++) {
      const ang = (i / peakCount) * Math.PI * 2 + rng() * 0.14;
      const dist = 128 + rng() * 28;
      const h = 24 + rng() * 26;
      const rTop = 5 + rng() * 8;
      const rBot = 26 + rng() * 18;
      const massif = new THREE.CylinderGeometry(rTop, rBot, h, 12, 5);
      const pos = massif.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const vx = pos.getX(v);
        const vy = pos.getY(v);
        const vz = pos.getZ(v);
        const n = fbm2D(vx * 0.06 + i * 2.1, vz * 0.06 + vy * 0.04, 3);
        const ridge = Math.sin(Math.atan2(vx, vz) * 3 + i) * 0.16;
        pos.setXYZ(v, vx * (0.82 + n * 0.4 + ridge), vy + n * 4.5, vz * (0.82 + n * 0.4 - ridge));
      }
      massif.computeVertexNormals();
      const m = new THREE.Mesh(massif, cragMat);
      m.position.set(Math.sin(ang) * dist, h * 0.36 - 5, Math.cos(ang) * dist);
      m.rotation.y = rng() * Math.PI;
      this.group.add(m);
    }
  }

  private buildArenaFloor(): void {
    const stoneMaps = ProceduralTextures.createArenaStoneMaps();
    const floorMat = new THREE.MeshStandardMaterial({
      map: stoneMaps.map,
      normalMap: stoneMaps.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: stoneMaps.roughnessMap,
      roughness: 0.88,
      metalness: 0.08,
      emissive: new THREE.Color(0xff4a12),
      emissiveMap: stoneMaps.emissiveMap,
      emissiveIntensity: 0.55,
    });

    const floorGeo = new THREE.CircleGeometry(this.standInnerRadius + 2.5, 96);
    floorGeo.rotateX(-Math.PI * 0.5);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.receiveShadow = true;
    this.group.add(floorMesh);

    // Ancient carved concentric bronze/obsidian hunter seal rings on arena center
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x553b29,
      roughness: 0.48,
      metalness: 0.72,
      emissive: new THREE.Color(0x521605),
      emissiveIntensity: 0.35,
    });

    const radii = [8.5, 20.5, 34.5];
    for (let i = 0; i < radii.length; i++) {
      const r = radii[i];
      const ringGeo = new THREE.RingGeometry(r - 0.32, r + 0.32, 84);
      ringGeo.rotateX(-Math.PI * 0.5);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.018;
      ring.receiveShadow = true;
      this.group.add(ring);
    }
  }

  private buildColiseumStandsAndArches(): void {
    const stoneMaps = ProceduralTextures.createArenaStoneMaps();
    const standMat = new THREE.MeshStandardMaterial({
      map: stoneMaps.map,
      normalMap: stoneMaps.normalMap,
      roughness: 0.9,
      metalness: 0.08,
      color: 0x8b7e76,
    });

    // Low perimeter curb (0.48m high) right at standInnerRadius so hunter can walk right up beside front-row spectators!
    const tiers = [
      { innerR: 38.8, outerR: 41.2, height: 0.75 },
      { innerR: 41.0, outerR: 43.6, height: 1.85 },
      { innerR: 43.4, outerR: 46.2, height: 3.05 },
      { innerR: 46.0, outerR: 49.5, height: 4.35 },
    ];

    for (let t = 0; t < tiers.length; t++) {
      const tier = tiers[t];
      // Counter-clockwise profile in XY so LatheGeometry outward normals face UP (+Y) and INWARD (-R) toward the arena!
      const pts = [
        new THREE.Vector2(tier.outerR, 0),
        new THREE.Vector2(tier.outerR, tier.height),
        new THREE.Vector2(tier.innerR, tier.height),
        new THREE.Vector2(tier.innerR, 0),
      ];
      const lathe = new THREE.LatheGeometry(pts, 72);
      lathe.computeVertexNormals();
      const mesh = new THREE.Mesh(lathe, standMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // Generate spectator seats around tiers 0, 1, 2 (dense around the coliseum, reachable at tier 0!)
    const rng = createSeededRandom(4477);
    const tierSeatConfigs = [
      { r: 39.65, y: 0.76, count: 68, tier: 0 },
      { r: 42.1, y: 1.86, count: 74, tier: 1 },
      { r: 44.6, y: 3.06, count: 64, tier: 2 },
    ];

    for (let tc = 0; tc < tierSeatConfigs.length; tc++) {
      const cfg = tierSeatConfigs[tc];
      for (let i = 0; i < cfg.count; i++) {
        const baseAngle = (i / cfg.count) * Math.PI * 2 + (rng() - 0.5) * 0.04;
        // Leave narrow archway gaps every quarter circle for architectural realism
        const modQuarter = Math.abs(((baseAngle + 0.1) % (Math.PI * 0.5)) - 0.1);
        if (modQuarter < 0.055) continue;

        const rJitter = cfg.r + (rng() - 0.5) * 0.45;
        const x = Math.cos(baseAngle) * rJitter;
        const z = Math.sin(baseAngle) * rJitter;
        this.spectatorSeats.push({
          position: new THREE.Vector3(x, cfg.y, z),
          facingAngle: Math.atan2(-x, -z),
          tier: cfg.tier,
        });
      }
    }

    // Towering ruined coliseum outer colonnade & war banners
    const pillarMat = new THREE.MeshStandardMaterial({
      map: stoneMaps.map,
      normalMap: stoneMaps.normalMap,
      color: 0x6f635c,
      roughness: 0.86,
      metalness: 0.1,
    });
    const bannerTex = ProceduralTextures.createFabricCapeTexture();
    const bannerMat = new THREE.MeshStandardMaterial({
      map: bannerTex,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });

    const archCount = 24;
    for (let i = 0; i < archCount; i++) {
      const ang = (i / archCount) * Math.PI * 2;
      const r = 50.2;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const colHeight = 11.5 + (i % 3 === 0 ? -2.4 : (i % 5) * 0.7);

      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(1.05, 1.32, colHeight, 12),
        pillarMat
      );
      col.position.set(x, 4.2 + colHeight * 0.5, z);
      col.castShadow = true;
      col.receiveShadow = true;
      this.group.add(col);

      // Capital stone block & lintel arch on intact pairs
      const cap = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.9, 2.8), pillarMat);
      cap.position.set(x, 4.2 + colHeight, z);
      cap.rotation.y = -ang;
      this.group.add(cap);

      if (i % 2 === 0) {
        const bannerGeo = new THREE.PlaneGeometry(1.75, 4.6, 3, 6);
        bannerGeo.translate(0, -2.3, 0);
        const banner = new THREE.Mesh(bannerGeo, bannerMat);
        const bx = Math.cos(ang) * (r - 1.45);
        const bz = Math.sin(ang) * (r - 1.45);
        banner.position.set(bx, 4.2 + colHeight - 0.5, bz);
        banner.rotation.y = Math.atan2(-x, -z);
        this.group.add(banner);
        this.banners.push({ mesh: banner, baseRotZ: 0, phase: i * 0.9 });
      }
    }
  }

  private buildArenaObstacles(): void {
    const stoneMaps = ProceduralTextures.createArenaStoneMaps();
    const ruinMat = new THREE.MeshStandardMaterial({
      map: stoneMaps.map,
      normalMap: stoneMaps.normalMap,
      color: 0x7c6f67,
      roughness: 0.85,
      metalness: 0.12,
    });

    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x2c2625,
      roughness: 0.5,
      metalness: 0.82,
    });

    const flameTex = ProceduralTextures.createSoftParticleTexture();
    const flameMat = new THREE.MeshBasicMaterial({
      map: flameTex,
      color: 0xff8a2b,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // 1) Vaultable sculpted ruined columns & shattered stone barricades (jumpable = true! Spacebar vaults right over them!)
    // Kept clear of (0, 20) centerline so initial sightline to Ash Dragon is grand and unobstructed!
    const lowBarricadeSpecs = [
      { x: -10.5, z: 11.5, rot: 0.55, radius: 1.55, height: 1.04 },
      { x: 10.8, z: 11.2, rot: -0.52, radius: 1.55, height: 1.04 },
      { x: -14.5, z: -9.5, rot: 2.3, radius: 1.65, height: 1.08 },
      { x: 14.5, z: -9.5, rot: -2.2, radius: 1.65, height: 1.08 },
      { x: -8.2, z: 22.0, rot: 0.35, radius: 1.55, height: 0.98 },
      { x: 8.2, z: 22.0, rot: -0.35, radius: 1.55, height: 0.98 },
      { x: -22.5, z: 2.0, rot: 1.48, radius: 1.65, height: 1.05 },
      { x: 22.8, z: 1.5, rot: -1.52, radius: 1.65, height: 1.05 },
    ];

    const goldRuneMat = new THREE.MeshStandardMaterial({
      color: 0xb88444,
      roughness: 0.42,
      metalness: 0.78,
      emissive: new THREE.Color(0x5c1f06),
      emissiveIntensity: 0.5,
    });

    for (let i = 0; i < lowBarricadeSpecs.length; i++) {
      const s = lowBarricadeSpecs[i];
      const grp = new THREE.Group();
      grp.position.set(s.x, 0, s.z);
      grp.rotation.y = s.rot;

      // Fallen fluted ancient column + shattered end pedestals (organic ruined silhouette, not a plain box!)
      const plinthL = new THREE.Mesh(
        new THREE.CylinderGeometry(0.58, 0.72, s.height, 8),
        ruinMat
      );
      plinthL.position.set(-s.radius * 0.65, s.height * 0.5, 0);
      plinthL.castShadow = true;
      plinthL.receiveShadow = true;
      grp.add(plinthL);

      const plinthR = new THREE.Mesh(
        new THREE.CylinderGeometry(0.52, 0.68, s.height * 0.88, 8),
        ruinMat
      );
      plinthR.position.set(s.radius * 0.65, s.height * 0.44, 0.08);
      plinthR.castShadow = true;
      plinthR.receiveShadow = true;
      grp.add(plinthR);

      const fallenDrum = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.5, s.radius * 1.55, 12),
        ruinMat
      );
      fallenDrum.rotation.z = Math.PI * 0.47;
      fallenDrum.position.set(0, s.height * 0.62, 0);
      fallenDrum.castShadow = true;
      fallenDrum.receiveShadow = true;
      grp.add(fallenDrum);

      const runeBand = new THREE.Mesh(
        new THREE.TorusGeometry(0.48, 0.045, 6, 14),
        goldRuneMat
      );
      runeBand.rotation.y = Math.PI * 0.5;
      runeBand.position.set(0, s.height * 0.62, 0);
      grp.add(runeBand);

      this.group.add(grp);
      this.obstacles.push({
        id: `barricade_${i}`,
        x: s.x,
        z: s.z,
        radius: s.radius,
        height: s.height,
        jumpable: true,
        kind: 'barricade',
      });
    }

    // 2) Flaming iron braziers around outer-mid ring (jumpable = true with high jump, illuminates arena!)
    const brazierAngles = [0.42, 1.95, 2.75, -0.42, -1.95, -2.75];
    for (let i = 0; i < brazierAngles.length; i++) {
      const a = brazierAngles[i];
      const r = 28.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;

      const bGrp = new THREE.Group();
      bGrp.position.set(x, 0, z);

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.75, 1.05, 0.95, 10),
        ruinMat
      );
      pedestal.position.y = 0.475;
      pedestal.castShadow = true;
      pedestal.receiveShadow = true;
      bGrp.add(pedestal);

      const bowl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.98, 0.55, 0.5, 12),
        ironMat
      );
      bowl.position.y = 1.12;
      bowl.castShadow = true;
      bGrp.add(bowl);

      // Glowing coal bed
      const coals = new THREE.Mesh(
        new THREE.SphereGeometry(0.72, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xff5912 })
      );
      coals.scale.set(1, 0.35, 1);
      coals.position.y = 1.3;
      bGrp.add(coals);

      // Crossed additive flame planes
      for (let p = 0; p < 2; p++) {
        const fPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 2.1), flameMat);
        fPlane.position.y = 2.05;
        fPlane.rotation.y = (p * Math.PI) / 2;
        bGrp.add(fPlane);
        this.brazierFlames.push(fPlane);
      }

      if (i % 2 === 0) {
        const pt = new THREE.PointLight(0xff7728, 3.8, 22, 1.7);
        pt.position.set(x, 2.5, z);
        this.group.add(pt);
        this.brazierLights.push(pt);
      }

      this.group.add(bGrp);
      this.obstacles.push({
        id: `brazier_${i}`,
        x,
        z,
        radius: 1.15,
        height: 1.35,
        jumpable: true,
        kind: 'brazier',
      });
    }

    // 3) Four monumental shattered ancient pillars (tall non-jumpable landmarks)
    const tallSpots = [
      { x: -24.0, z: -19.0, h: 5.8 },
      { x: 24.0, z: -19.0, h: 6.4 },
      { x: -25.0, z: 18.0, h: 5.2 },
      { x: 25.0, z: 18.0, h: 6.1 },
    ];
    for (let i = 0; i < tallSpots.length; i++) {
      const t = tallSpots[i];
      const pGrp = new THREE.Group();
      pGrp.position.set(t.x, 0, t.z);

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.8, 2.9), ruinMat);
      plinth.position.y = 0.4;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      pGrp.add(plinth);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(1.02, 1.18, t.h, 14),
        ruinMat
      );
      shaft.position.y = 0.8 + t.h * 0.5;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      pGrp.add(shaft);

      this.group.add(pGrp);
      this.obstacles.push({
        id: `pillar_${i}`,
        x: t.x,
        z: t.z,
        radius: 1.55,
        height: t.h + 0.8,
        jumpable: false,
        kind: 'pillar',
      });
    }
  }

  private buildFloatingEmbers(): void {
    const rng = createSeededRandom(2026);
    const geo = new THREE.PlaneGeometry(0.18, 0.18);
    const mat = new THREE.MeshBasicMaterial({
      map: ProceduralTextures.createSoftParticleTexture(),
      color: 0xff8a30,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.emberInstanced = new THREE.InstancedMesh(geo, mat, this.emberCount);
    this.emberInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.emberInstanced.frustumCulled = false;

    for (let i = 0; i < this.emberCount; i++) {
      const r = Math.sqrt(rng()) * 46;
      const a = rng() * Math.PI * 2;
      this.emberData.push({
        x: Math.cos(a) * r,
        y: rng() * 18 + 0.3,
        z: Math.sin(a) * r,
        vy: 0.7 + rng() * 1.5,
        drift: 0.5 + rng() * 1.2,
        phase: rng() * Math.PI * 2,
        scale: 0.55 + rng() * 1.35,
      });
    }

    this.group.add(this.emberInstanced);
  }

  public update(dt: number, elapsed: number, cameraPos: THREE.Vector3): void {
    // Flicker braziers
    for (let i = 0; i < this.brazierFlames.length; i++) {
      const f = this.brazierFlames[i];
      const s = 0.88 + Math.sin(elapsed * 13 + i * 2.1) * 0.14;
      f.scale.set(s, 0.9 + Math.cos(elapsed * 17 + i) * 0.16, s);
    }
    for (let i = 0; i < this.brazierLights.length; i++) {
      this.brazierLights[i].intensity = 3.5 + Math.sin(elapsed * 11 + i * 1.7) * 0.65;
    }

    // Sway war banners in warm volcanic wind
    for (let i = 0; i < this.banners.length; i++) {
      const b = this.banners[i];
      b.mesh.rotation.x = Math.sin(elapsed * 1.9 + b.phase) * 0.12 + 0.05;
      b.mesh.rotation.z = Math.cos(elapsed * 1.4 + b.phase) * 0.06;
    }

    // Update drifting ash & glowing embers
    for (let i = 0; i < this.emberCount; i++) {
      const e = this.emberData[i];
      e.y += e.vy * dt;
      e.x += Math.sin(elapsed * 0.9 + e.phase) * e.drift * dt;
      e.z += Math.cos(elapsed * 0.75 + e.phase) * e.drift * dt;
      if (e.y > 20) {
        e.y = 0.2;
      }

      this.dummy.position.set(e.x, e.y, e.z);
      this.dummy.lookAt(cameraPos);
      const pulse = e.scale * (0.75 + 0.35 * Math.sin(elapsed * 6 + e.phase));
      this.dummy.scale.setScalar(pulse);
      this.dummy.updateMatrix();
      this.emberInstanced.setMatrixAt(i, this.dummy.matrix);
    }
    this.emberInstanced.instanceMatrix.needsUpdate = true;
  }
}
