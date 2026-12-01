import * as THREE from 'three';
import { clamp, lerp } from '../core/math';

/**
 * High-detail procedural organic & dark-fantasy armored geometry builder.
 * Avoids boxy primitive silhouettes by sculpting cross-sections, ridges, tapers,
 * fuller grooves, curved horns, and ribbed wing membranes.
 */
export class MeshSculptor {
  /**
   * Sculpted anatomical/armored limb segment extending from y = 0 down to y = -length.
   */
  public static createArmoredLimb(
    length: number,
    topRadius: number,
    midRadius: number,
    bottomRadius: number,
    ridgeStrength = 0.14
  ): THREE.BufferGeometry {
    const radialSegs = 14;
    const heightSegs = 10;
    const geo = new THREE.CylinderGeometry(1, 1, length, radialSegs, heightSegs, false);
    geo.translate(0, -length * 0.5, 0);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const t = clamp(-y / length, 0, 1); // 0 at joint origin, 1 at distal tip

      let r =
        t < 0.45
          ? lerp(topRadius, midRadius, t / 0.45)
          : lerp(midRadius, bottomRadius, (t - 0.45) / 0.55);

      // Flared armor cuff near 0.18 and 0.82
      const cuff = Math.exp(-Math.pow((t - 0.22) * 8, 2)) * 0.08 + Math.exp(-Math.pow((t - 0.85) * 9, 2)) * 0.06;
      r *= 1 + cuff;

      const angle = Math.atan2(x, z); // 0 = front (+Z)
      // Shin / forearm armor front crest
      const frontCrest = Math.pow(Math.max(0, Math.cos(angle)), 3) * ridgeStrength * Math.sin(t * Math.PI);
      const rx = (r + frontCrest * 0.4) * 0.94;
      const rz = r + frontCrest;

      const radLen = Math.hypot(x, z);
      if (radLen > 1e-5) {
        pos.setX(i, (x / radLen) * rx);
        pos.setZ(i, (z / radLen) * rz);
      }
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted V-tapered knight cuirass (chestplate) with sternum ridge & waist plates.
   */
  public static createKnightCuirass(height = 0.52, width = 0.44, depth = 0.28): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.5, 18, 14);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i); // -0.5 .. 0.5
      let z = pos.getZ(i);

      const t = y + 0.5; // 0 = waist, 1 = collar
      const waistTaper = lerp(0.72, 1.12, Math.pow(t, 0.75));
      const chestPec = Math.exp(-Math.pow((t - 0.65) * 4.2, 2)) * 0.18 * (z > 0 ? 1 : 0.35);
      const sternumRidge = z > 0 ? Math.exp(-Math.pow(x * 7.5, 2)) * 0.06 : 0;

      x *= width * waistTaper;
      y *= height;
      z = z * depth * (0.88 + chestPec) + sternumRidge;

      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Fluted dark-fantasy knight sallet/close-helm with sharp nasal ridge & swept crown crest.
   */
  public static createKnightHelm(): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.155, 18, 14);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);

      // Elongate front visor (+Z) and sweep back neck guard (-Z)
      if (z > 0 && y < 0.04) {
        const visorSharp = clamp(1 - Math.abs(x) * 6.5, 0, 1);
        z += visorSharp * 0.065;
        y -= visorSharp * 0.02;
      }
      if (z < 0 && y < 0) {
        z -= 0.035;
        y -= 0.025;
      }
      // Crown dorsal crest
      if (y > 0.04) {
        const crest = clamp(1 - Math.abs(x) * 9.0, 0, 1);
        y += crest * 0.048;
        z -= crest * 0.02;
      }
      pos.setXYZ(i, x * 0.92, y * 1.08, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Layered flared shoulder pauldron.
   */
  public static createShoulderPauldron(side: 1 | -1): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(0.17, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Sweep outward spike along side
      if (x * side > 0) {
        const outRatio = (x * side) / 0.17;
        x += side * outRatio * 0.075;
        y += Math.pow(outRatio, 2) * 0.035;
      }
      pos.setXYZ(i, x, y * 0.85, z * 1.08);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Curved horn / talon / fang built along a quadratic 3D curve with tapered radius and twist ridges.
   */
  public static createCurvedHorn(
    points: THREE.Vector3[],
    baseRadius: number,
    tipRadius = 0.008,
    tubularSegs = 16,
    radialSegs = 9
  ): THREE.BufferGeometry {
    const curve = new THREE.CatmullRomCurve3(points);
    const geo = new THREE.TubeGeometry(curve, tubularSegs, 1, radialSegs, false);
    const pos = geo.attributes.position;
    const ringSize = radialSegs + 1;

    for (let s = 0; s <= tubularSegs; s++) {
      const t = s / tubularSegs;
      const center = curve.getPointAt(t);
      const radius = lerp(baseRadius, tipRadius, Math.pow(t, 0.82)) * (1 + Math.sin(t * 28) * 0.05 * (1 - t));
      for (let r = 0; r < ringSize; r++) {
        const idx = s * ringSize + r;
        const vx = pos.getX(idx) - center.x;
        const vy = pos.getY(idx) - center.y;
        const vz = pos.getZ(idx) - center.z;
        pos.setXYZ(idx, center.x + vx * radius, center.y + vy * radius, center.z + vz * radius);
      }
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Beveled Monster Hunter-style Obsidian Rune Greatsword blade (from y=0 crossguard to y=bladeLength tip).
   */
  public static createGreatswordBlade(bladeLength = 2.05): THREE.BufferGeometry {
    const segsY = 18;
    const segsX = 6;
    const geo = new THREE.BoxGeometry(0.32, bladeLength, 0.055, segsX, segsY, 2);
    geo.translate(0, bladeLength * 0.5, 0);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i); // -0.16 .. 0.16
      const y = pos.getY(i); // 0 .. bladeLength
      let z = pos.getZ(i); // -0.0275 .. 0.0275
      const t = clamp(y / bladeLength, 0, 1);

      // Heavy broad belly near 0.65, aggressive clipped point at tip
      let halfWidth = 0.145;
      if (t < 0.14) {
        halfWidth = lerp(0.18, 0.135, t / 0.14); // Ricasso flare
      } else if (t < 0.75) {
        halfWidth = lerp(0.135, 0.175, (t - 0.14) / 0.61); // Heavy cleaver swell
      } else {
        halfWidth = lerp(0.175, 0.006, Math.pow((t - 0.75) / 0.25, 0.85));
      }

      // Dorsal serrations on -X spine
      if (x < -0.05 && t > 0.18 && t < 0.72) {
        const tooth = Math.max(0, Math.sin(t * 38)) * 0.028;
        halfWidth += tooth;
      }

      const normX = clamp(Math.abs(x) / 0.16, 0, 1);
      x = Math.sign(x) * normX * halfWidth;

      // Diamond bevel edge: thin razor edge at normX -> 1, recessed fuller groove near center
      const edgeBevel = clamp(1.0 - Math.pow(normX, 1.65), 0.08, 1.0);
      const fuller = normX < 0.32 && t < 0.72 ? 0.68 : 1.0;
      const tipTaper = t > 0.78 ? lerp(1, 0.2, (t - 0.78) / 0.22) : 1.0;
      z *= edgeBevel * fuller * tipTaper;

      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted muscular quadruped wyvern/dragon torso along Z (+Z = chest/neck, -Z = hip/tail).
   */
  public static createDragonTorso(length = 4.6): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(1, 24, 18);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i); // -1 .. 1

      const t = (z + 1) * 0.5; // 0 = pelvis (-Z), 1 = chest (+Z)
      // Broad deep ribcage in front (t ~ 0.72), sleek muscular waist in rear (t ~ 0.22)
      const ribSwell = 0.68 + 0.52 * Math.sin(Math.pow(t, 0.75) * Math.PI * 0.92);
      const keel = y < 0 && t > 0.4 ? Math.exp(-Math.pow(x * 2.5, 2)) * 0.28 * t : 0;
      const spineRidge = y > 0.5 ? Math.exp(-Math.pow(x * 4.5, 2)) * 0.22 : 0;

      x *= 1.18 * ribSwell;
      y = y * (1.05 * ribSwell) - keel + spineRidge;
      z *= length * 0.5;

      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted fierce dragon upper skull (+Z = snout tip, -Z = cranium back).
   */
  public static createDragonSkull(): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(0.95, 0.68, 1.65, 8, 6, 12);
    geo.translate(0, 0.08, 0.55);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i); // -0.275 .. 1.375
      const t = clamp((z + 0.275) / 1.65, 0, 1); // 0 = cranium, 1 = snout tip

      const widthTaper = lerp(1.08, 0.36, Math.pow(t, 0.85));
      const brow = Math.exp(-Math.pow((t - 0.32) * 5.5, 2)) * 0.22 * (Math.abs(x) > 0.2 ? 1 : 0.3);
      const nasalBridge = y > 0 ? Math.exp(-Math.pow(x * 3.5, 2)) * 0.12 : 0;
      const heightTaper = lerp(1.0, 0.46, Math.pow(t, 0.9));

      x *= widthTaper;
      y = y * heightTaper + brow + nasalBridge - t * 0.08;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Bat-like scalloped dragon wing membrane spanned between bone finger tips.
   * Supports torn/shredded visual state when wing is broken!
   */
  public static createWingMembrane(side: 1 | -1, torn: boolean): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    const s = side;
    shape.moveTo(0, 0);
    shape.lineTo(s * 2.2, 0.85);
    shape.lineTo(s * 5.2, 1.35);
    shape.lineTo(s * 6.4, 0.25);

    if (torn) {
      // Jagged ripped membrane silhouette when part is broken
      shape.lineTo(s * 4.9, -0.35);
      shape.lineTo(s * 4.4, 0.45);
      shape.lineTo(s * 3.3, -0.75);
      shape.lineTo(s * 2.7, 0.15);
      shape.lineTo(s * 1.6, -0.85);
      shape.lineTo(s * 0.9, -0.35);
    } else {
      // Scalloped leathery bat-wing arches
      shape.quadraticCurveTo(s * 5.1, -0.65, s * 4.2, -1.35);
      shape.quadraticCurveTo(s * 3.1, -0.85, s * 2.35, -1.55);
      shape.quadraticCurveTo(s * 1.25, -1.05, 0, -1.15);
    }
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape, 8);
    // Rotate from XY into XZ horizontal wing plane (+X/-X span, -Z trailing edge)
    geo.rotateX(-Math.PI * 0.5);
    // Slight aerodynamic camber arch
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const spanRatio = clamp(Math.abs(x) / 6.4, 0, 1);
      const camber = Math.sin(spanRatio * Math.PI) * 0.26 - Math.max(0, z) * 0.08;
      pos.setY(i, pos.getY(i) + camber);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted tapered V-shaped reptilian lower jaw (+Z = chin tip, 0 = jaw hinge).
   */
  public static createDragonLowerJaw(): THREE.BufferGeometry {
    const geo = new THREE.BoxGeometry(0.66, 0.22, 1.24, 6, 4, 10);
    geo.translate(0, -0.04, 0.56);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const t = clamp((z + 0.06) / 1.24, 0, 1);
      const wTaper = lerp(0.95, 0.24, Math.pow(t, 0.85));
      const hTaper = lerp(1.0, 0.42, t);
      const chinHook = t > 0.82 ? (t - 0.82) * 0.22 : 0;
      x *= wTaper;
      y = y * hTaper + chinHook;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Sculpted robed & hooded coliseum spectator silhouette (with draped robe, shoulders & cheering arms)
   * merged into one BufferGeometry for fast InstancedMesh rendering!
   */
  public static createSpectatorFigureGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];

    const robe = new THREE.CylinderGeometry(0.19, 0.28, 0.92, 12, 4);
    robe.translate(0, 0.46, 0);
    const rPos = robe.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const x = rPos.getX(i);
      const y = rPos.getY(i);
      const z = rPos.getZ(i);
      const ang = Math.atan2(x, z);
      const pleat = 1 + Math.sin(ang * 7) * 0.05 * (1 - y / 0.95);
      rPos.setXYZ(i, x * pleat * 1.08, y, z * pleat * 0.86);
    }
    parts.push(robe);

    const mantle = new THREE.SphereGeometry(0.24, 12, 8);
    mantle.scale(1.12, 0.58, 0.82);
    mantle.translate(0, 0.88, 0);
    parts.push(mantle);

    for (const s of [-1, 1] as const) {
      const arm = new THREE.CylinderGeometry(0.052, 0.068, 0.46, 7);
      arm.translate(0, 0.21, 0);
      arm.rotateZ(-s * 0.48);
      arm.rotateX(-0.45);
      arm.translate(s * 0.2, 0.84, 0.04);
      parts.push(arm);
    }

    let totalVerts = 0;
    let totalIndices = 0;
    for (let i = 0; i < parts.length; i++) {
      parts[i].computeVertexNormals();
      totalVerts += parts[i].attributes.position.count;
      totalIndices += parts[i].index ? parts[i].index!.count : 0;
    }

    const mergedPos = new Float32Array(totalVerts * 3);
    const mergedNorm = new Float32Array(totalVerts * 3);
    const mergedIdx = new Uint16Array(totalIndices);

    let vOffset = 0;
    let iOffset = 0;
    for (let p = 0; p < parts.length; p++) {
      const g = parts[p];
      const posArr = g.attributes.position.array as Float32Array;
      const normArr = g.attributes.normal.array as Float32Array;
      mergedPos.set(posArr, vOffset * 3);
      mergedNorm.set(normArr, vOffset * 3);

      if (g.index) {
        const idxArr = g.index.array;
        for (let k = 0; k < idxArr.length; k++) {
          mergedIdx[iOffset + k] = idxArr[k] + vOffset;
        }
        iOffset += idxArr.length;
      }
      vOffset += g.attributes.position.count;
      g.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
    out.setIndex(new THREE.BufferAttribute(mergedIdx, 1));
    return out;
  }
}
