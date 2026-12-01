import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export class PostRenderer {
  public renderer: THREE.WebGLRenderer;
  public scene: THREE.Scene;
  public composer: EffectComposer;
  public bloomPass: UnrealBloomPass;
  public sunLight: THREE.DirectionalLight;
  public rimLight: THREE.DirectionalLight;
  public dragonFireLight: THREE.PointLight;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // Allows clean screenshot / icon capture
    });

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x130e10);
    this.scene.fog = new THREE.FogExp2(0x1a1110, 0.0105);

    // Procedural HDR-feel PMREM environment map (warm volcanic horizon + cool moonlit zenith)
    this.setupProceduralEnvironment();

    // Rich 3-point + dynamic fire lighting
    const hemi = new THREE.HemisphereLight(0x7c8db5, 0x3d2116, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffcb99, 2.35);
    this.sunLight.position.set(28, 42, 22);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 125;
    const shadowExtent = 44;
    this.sunLight.shadow.camera.left = -shadowExtent;
    this.sunLight.shadow.camera.right = shadowExtent;
    this.sunLight.shadow.camera.top = shadowExtent;
    this.sunLight.shadow.camera.bottom = -shadowExtent;
    this.sunLight.shadow.bias = -0.00045;
    this.scene.add(this.sunLight);

    // Cool steel-blue rim light from opposite angle for dramatic 3A silhouette separation
    this.rimLight = new THREE.DirectionalLight(0x6e9eff, 1.15);
    this.rimLight.position.set(-34, 20, -30);
    this.scene.add(this.rimLight);

    // Dynamic fire breath / core point light
    this.dragonFireLight = new THREE.PointLight(0xff6b1a, 0, 32, 1.6);
    this.scene.add(this.dragonFireLight);

    // Composer initialized lazily when camera is attached
    this.composer = new EffectComposer(this.renderer);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.52, // strength
      0.62, // radius
      0.78  // threshold — only fire, molten veins, rune glow & sparks bloom!
    );
  }

  public initComposer(camera: THREE.PerspectiveCamera): void {
    const renderPass = new RenderPass(this.scene, camera);
    const outputPass = new OutputPass();
    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(outputPass);
  }

  private setupProceduralEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();

    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const colors: number[] = [];
    const pos = domeGeo.attributes.position;
    const cTop = new THREE.Color(0x283655);
    const cMid = new THREE.Color(0x6c3522);
    const cBot = new THREE.Color(0x1f120d);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const ny = pos.getY(i) / 20; // -1 .. 1
      if (ny >= 0) {
        tmp.copy(cMid).lerp(cTop, Math.pow(ny, 0.65));
      } else {
        tmp.copy(cMid).lerp(cBot, Math.min(1, -ny * 1.5));
      }
      colors.push(tmp.r, tmp.g, tmp.b);
    }
    domeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const domeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    // Bright ember sun patch for crisp metallic specular highlights on knight armor & greatsword
    const sunOrb = new THREE.Mesh(
      new THREE.SphereGeometry(2.2, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffd2a0 })
    );
    sunOrb.position.set(10, 11, 8);
    envScene.add(sunOrb);

    const lavaOrb = new THREE.Mesh(
      new THREE.SphereGeometry(3.0, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xff5a18 })
    );
    lavaOrb.position.set(-9, -3, -10);
    envScene.add(lavaOrb);

    const envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = envRT.texture;
    pmrem.dispose();
    domeGeo.dispose();
    domeMat.dispose();
  }

  public resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  }

  public render(): void {
    this.composer.render();
  }
}
