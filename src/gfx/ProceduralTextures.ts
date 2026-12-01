import * as THREE from 'three';
import { clamp, fbm2D, hash2D } from '../core/math';

export interface PbrMaterialMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }
  return { canvas, ctx };
}

function heightFieldToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  repeat = 1
): THREE.CanvasTexture {
  const { canvas, ctx } = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const hL = heights[y * size + xm];
      const hR = heights[y * size + xp];
      const hU = heights[ym * size + x];
      const hD = heights[yp * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

export class ProceduralTextures {
  private static cache: Record<string, unknown> = {};

  public static createArenaStoneMaps(): PbrMaterialMaps {
    if (this.cache['arenaStone']) return this.cache['arenaStone'] as PbrMaterialMaps;

    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size);
    const rough = makeCanvas(size);
    const emissive = makeCanvas(size);

    const aImg = albedo.ctx.createImageData(size, size);
    const rImg = rough.ctx.createImageData(size, size);
    const eImg = emissive.ctx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;

        // Tileable multi-frequency stone + mortar cracks
        const n1 = fbm2D(u * 8.0, v * 8.0, 4);
        const n2 = fbm2D(u * 22.0 + 13.7, v * 22.0 + 5.1, 3);
        const blockX = Math.abs(((u * 4 + (Math.floor(v * 4) % 2) * 0.5) % 1) - 0.5);
        const blockY = Math.abs(((v * 4) % 1) - 0.5);
        const groove = Math.min(0.5 - blockX, 0.5 - blockY);
        const seam = groove < 0.032 ? groove / 0.032 : 1.0;

        // Subtle crack veins
        const crackWave = Math.abs(fbm2D(u * 6.0 + n1 * 0.8, v * 6.0 + n2 * 0.8, 3) - 0.5);
        const crack = crackWave < 0.022 ? crackWave / 0.022 : 1.0;

        const h = clamp((n1 * 0.65 + n2 * 0.35) * seam * (0.45 + 0.55 * crack), 0, 1);
        heights[y * size + x] = h;

        const base = 36 + h * 46;
        const warmAsh = n2 * 14;
        const idx = (y * size + x) * 4;

        aImg.data[idx] = clamp(Math.round(base + warmAsh * 0.7), 16, 115);
        aImg.data[idx + 1] = clamp(Math.round(base * 0.94 + warmAsh * 0.35), 14, 108);
        aImg.data[idx + 2] = clamp(Math.round(base * 0.9), 14, 104);
        aImg.data[idx + 3] = 255;

        const rVal = clamp(Math.round(165 + (1 - h) * 75), 110, 245);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;

        // Faint ember glow deep inside stone cracks
        const glow = crack < 0.45 ? (1 - crack / 0.45) * (1 - seam * 0.3) : 0;
        eImg.data[idx] = Math.round(glow * 180);
        eImg.data[idx + 1] = Math.round(glow * 52);
        eImg.data[idx + 2] = Math.round(glow * 10);
        eImg.data[idx + 3] = 255;
      }
    }

    albedo.ctx.putImageData(aImg, 0, 0);
    rough.ctx.putImageData(rImg, 0, 0);
    emissive.ctx.putImageData(eImg, 0, 0);

    const repeat = 14;
    const map = new THREE.CanvasTexture(albedo.canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);

    const roughnessMap = new THREE.CanvasTexture(rough.canvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(repeat, repeat);

    const emissiveMap = new THREE.CanvasTexture(emissive.canvas);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.repeat.set(repeat, repeat);

    const normalMap = heightFieldToNormalTexture(heights, size, 3.2, repeat);

    const out: PbrMaterialMaps = { map, normalMap, roughnessMap, emissiveMap };
    this.cache['arenaStone'] = out;
    return out;
  }

  public static createArmorMetalMaps(): PbrMaterialMaps {
    if (this.cache['armorMetal']) return this.cache['armorMetal'] as PbrMaterialMaps;

    const size = 128;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size);
    const rough = makeCanvas(size);
    const aImg = albedo.ctx.createImageData(size, size);
    const rImg = rough.ctx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        // Brushed forged steel + subtle battle scratches
        const brush = fbm2D(u * 40.0, v * 5.0, 3);
        const dent = fbm2D(u * 9.0 + 3.1, v * 9.0 + 7.4, 3);
        const scratch = Math.abs(fbm2D(u * 18 + v * 14, v * 18 - u * 9, 2) - 0.5) < 0.015 ? 0.25 : 0;
        const h = clamp(brush * 0.45 + dent * 0.45 + scratch, 0, 1);
        heights[y * size + x] = h;

        const idx = (y * size + x) * 4;
        const lum = 68 + h * 58 + scratch * 95;
        aImg.data[idx] = clamp(Math.round(lum * 0.96), 30, 220);
        aImg.data[idx + 1] = clamp(Math.round(lum * 0.98), 30, 225);
        aImg.data[idx + 2] = clamp(Math.round(lum * 1.06), 35, 235);
        aImg.data[idx + 3] = 255;

        const rVal = clamp(Math.round(72 + (1 - h) * 85 - scratch * 40), 40, 190);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;
      }
    }

    albedo.ctx.putImageData(aImg, 0, 0);
    rough.ctx.putImageData(rImg, 0, 0);

    const map = new THREE.CanvasTexture(albedo.canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(2, 2);

    const roughnessMap = new THREE.CanvasTexture(rough.canvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(2, 2);

    const normalMap = heightFieldToNormalTexture(heights, size, 2.0, 2);
    const out: PbrMaterialMaps = { map, normalMap, roughnessMap };
    this.cache['armorMetal'] = out;
    return out;
  }

  public static createDragonScaleMaps(): PbrMaterialMaps {
    if (this.cache['dragonScale']) return this.cache['dragonScale'] as PbrMaterialMaps;

    const size = 256;
    const heights = new Float32Array(size * size);
    const albedo = makeCanvas(size);
    const rough = makeCanvas(size);
    const emissive = makeCanvas(size);

    const aImg = albedo.ctx.createImageData(size, size);
    const rImg = rough.ctx.createImageData(size, size);
    const eImg = emissive.ctx.createImageData(size, size);

    const scaleFreq = 14;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;

        // Overlapping hexagonal/diamond obsidian dragon scales
        const sy = v * scaleFreq;
        const row = Math.floor(sy);
        const sx = u * scaleFreq + (row % 2) * 0.5;
        const fx = (sx % 1) - 0.5;
        const fy = (sy % 1) - 0.5;

        const dist = Math.hypot(fx * 1.12, fy * 0.95);
        const scaleCrown = clamp(1.0 - dist * 1.65, 0, 1);
        const micro = fbm2D(u * 32, v * 32, 3);
        const h = clamp(Math.pow(scaleCrown, 0.65) * 0.8 + micro * 0.2, 0, 1);
        heights[y * size + x] = h;

        // Molten magma veins running between scales
        const veinNoise = fbm2D(u * 7.5 + 4.2, v * 7.5 + 9.1, 4);
        const crevice = clamp(1.0 - scaleCrown * 2.3, 0, 1);
        const magma = crevice * clamp((veinNoise - 0.42) * 3.2, 0, 1);

        const idx = (y * size + x) * 4;
        const base = 22 + h * 46;
        aImg.data[idx] = clamp(Math.round(base * 1.18 + magma * 190), 14, 255);
        aImg.data[idx + 1] = clamp(Math.round(base * 0.92 + magma * 65), 12, 220);
        aImg.data[idx + 2] = clamp(Math.round(base * 0.88 + magma * 18), 12, 180);
        aImg.data[idx + 3] = 255;

        const rVal = clamp(Math.round(88 + (1 - h) * 115), 55, 225);
        rImg.data[idx] = rVal;
        rImg.data[idx + 1] = rVal;
        rImg.data[idx + 2] = rVal;
        rImg.data[idx + 3] = 255;

        eImg.data[idx] = clamp(Math.round(magma * 255), 0, 255);
        eImg.data[idx + 1] = clamp(Math.round(magma * magma * 145), 0, 255);
        eImg.data[idx + 2] = clamp(Math.round(magma * magma * 28), 0, 255);
        eImg.data[idx + 3] = 255;
      }
    }

    albedo.ctx.putImageData(aImg, 0, 0);
    rough.ctx.putImageData(rImg, 0, 0);
    emissive.ctx.putImageData(eImg, 0, 0);

    const repeat = 3;
    const map = new THREE.CanvasTexture(albedo.canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeat, repeat);

    const roughnessMap = new THREE.CanvasTexture(rough.canvas);
    roughnessMap.wrapS = THREE.RepeatWrapping;
    roughnessMap.wrapT = THREE.RepeatWrapping;
    roughnessMap.repeat.set(repeat, repeat);

    const emissiveMap = new THREE.CanvasTexture(emissive.canvas);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.wrapS = THREE.RepeatWrapping;
    emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.repeat.set(repeat, repeat);

    const normalMap = heightFieldToNormalTexture(heights, size, 4.2, repeat);

    const out: PbrMaterialMaps = { map, normalMap, roughnessMap, emissiveMap };
    this.cache['dragonScale'] = out;
    return out;
  }

  public static createSoftParticleTexture(): THREE.CanvasTexture {
    if (this.cache['softParticle']) return this.cache['softParticle'] as THREE.CanvasTexture;

    const size = 64;
    const { canvas, ctx } = makeCanvas(size);
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      0,
      size * 0.5,
      size * 0.5,
      size * 0.5
    );
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 225, 175, 0.85)');
    grad.addColorStop(0.65, 'rgba(255, 120, 35, 0.28)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache['softParticle'] = tex;
    return tex;
  }

  public static createScorchDecalTexture(): THREE.CanvasTexture {
    if (this.cache['scorch']) return this.cache['scorch'] as THREE.CanvasTexture;

    const size = 128;
    const { canvas, ctx } = makeCanvas(size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x / size - 0.5) * 2;
        const dy = (y / size - 0.5) * 2;
        const r = Math.hypot(dx, dy);
        const n = fbm2D((x / size) * 7, (y / size) * 7, 3);
        const alpha = clamp((1.0 - r * (0.88 + n * 0.35)) * 1.4, 0, 1);
        const ember = clamp((0.45 - Math.abs(r - 0.35)) * n * 1.8, 0, 1);
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round(12 + ember * 210);
        img.data[idx + 1] = Math.round(10 + ember * 55);
        img.data[idx + 2] = Math.round(10 + ember * 12);
        img.data[idx + 3] = Math.round(alpha * 220);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache['scorch'] = tex;
    return tex;
  }

  public static createFabricCapeTexture(): THREE.CanvasTexture {
    if (this.cache['cape']) return this.cache['cape'] as THREE.CanvasTexture;

    const size = 128;
    const { canvas, ctx } = makeCanvas(size);
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const weave = ((x + y) % 2) * 0.08 + fbm2D(u * 16, v * 16, 3) * 0.35;
        // Soot darkening & tattered hem toward bottom (v -> 1)
        const soot = clamp(1.0 - v * 0.65, 0.25, 1.0);
        const tearNoise = fbm2D(u * 14 + 2.3, v * 8, 3);
        const tornAlpha = v > 0.84 && v + tearNoise * 0.22 > 1.0 ? 0 : 255;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round((105 + weave * 55) * soot);
        img.data[idx + 1] = Math.round((22 + weave * 18) * soot);
        img.data[idx + 2] = Math.round((24 + weave * 18) * soot);
        img.data[idx + 3] = tornAlpha;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache['cape'] = tex;
    return tex;
  }

  public static createSkyDomeTexture(): THREE.CanvasTexture {
    if (this.cache['sky']) return this.cache['sky'] as THREE.CanvasTexture;
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);

    for (let y = 0; y < h; y++) {
      const v = y / (h - 1); // 0 = zenith, 1 = nadir
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const cloud = fbm2D(u * 9.0, v * 5.0, 4);
        const horizonGlow = Math.exp(-Math.pow((v - 0.56) * 5.2, 2));
        const zenith = clamp(1 - v * 1.8, 0, 1);

        const r = clamp(
          16 + zenith * 10 + horizonGlow * (135 + cloud * 75) + cloud * 22,
          8,
          245
        );
        const g = clamp(
          15 + zenith * 16 + horizonGlow * (48 + cloud * 32) + cloud * 14,
          8,
          175
        );
        const b = clamp(
          24 + zenith * 34 + horizonGlow * (28 + cloud * 14) + cloud * 18,
          10,
          145
        );

        const idx = (y * w + x) * 4;
        img.data[idx] = Math.round(r);
        img.data[idx + 1] = Math.round(g);
        img.data[idx + 2] = Math.round(b);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache['sky'] = tex;
    return tex;
  }
}
