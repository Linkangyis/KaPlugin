import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getMaterialPreset } from '../materials/presets';
import { createPresetTile } from './material-compositor';
import { loadPresetImage, loadPresetMap } from './preset-images';

const thumbnails = new Map<string, Promise<string>>();
let renderer: THREE.WebGLRenderer | undefined;
let environment: THREE.WebGLRenderTarget | undefined;
let work: Promise<unknown> = Promise.resolve();
let idle: ReturnType<typeof setTimeout> | undefined;

function sharedRenderer() {
  renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(176, 176, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  if (!environment) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
  }
  return renderer;
}

/** All library thumbnails share one WebGL context and are rendered serially. */
export function getMaterialSwatch(id: string): Promise<string> {
  const known = thumbnails.get(id);
  if (known) {
    return known;
  }
  const preset = getMaterialPreset(id);
  if (!preset) {
    return Promise.reject(new Error(`未知材质球：${id}`));
  }
  const result = work.then(async () => {
    if (idle) {
      clearTimeout(idle);
    }
    const scene = new THREE.Scene();
    const pixels: HTMLCanvasElement[] = [];
    const textures: THREE.Texture[] = [];
    let material: THREE.MeshStandardMaterial | undefined;
    let geometry: THREE.SphereGeometry | undefined;
    try {
      const loaded = await Promise.allSettled([
        preset.scan ? loadPresetImage(preset, 'preview') : Promise.resolve(createPresetTile(preset)),
        preset.scan ? loadPresetMap(preset, 'normal') : Promise.resolve(undefined),
        preset.scan ? loadPresetMap(preset, 'roughness') : Promise.resolve(undefined),
      ]);
      for (const item of loaded) {
        if (item.status === 'fulfilled' && item.value) {
          pixels.push(item.value);
        }
      }
      const failure = loaded.find((item): item is PromiseRejectedResult => item.status === 'rejected');
      if (failure) {
        throw failure.reason;
      }
      const maps = loaded.map((item, index) => {
        const canvas = (item as PromiseFulfilledResult<HTMLCanvasElement | undefined>).value;
        if (!canvas) {
          return null;
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = index === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(1.8, 1);
        texture.anisotropy = 4;
        textures.push(texture);
        return texture;
      });
      const gl = sharedRenderer();
      const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
      camera.position.set(0, 0.12, 3.8);
      camera.lookAt(0, 0, 0);
      scene.environment = environment!.texture;
      material = new THREE.MeshStandardMaterial({
        map: maps[0],
        normalMap: maps[1],
        roughnessMap: maps[2],
        roughness: preset.roughness,
        metalness: preset.metalness,
        envMapIntensity: 1.15,
      });
      geometry = new THREE.SphereGeometry(0.97, 48, 32);
      const ball = new THREE.Mesh(geometry, material);
      ball.rotation.set(0.08, -0.55, -0.04);
      scene.add(ball);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x52473c, 0.7));
      const light = new THREE.DirectionalLight(0xfff0dc, 2.5);
      light.position.set(-3, 4, 5);
      scene.add(light);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      gl.setClearColor(0x000000, 0);
      gl.render(scene, camera);
      const result = gl.domElement.toDataURL('image/png');
      // Yield between thumbnails so opening the library does not stall interaction.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return result;
    } finally {
      for (const texture of textures) {
        texture.dispose();
      }
      for (const canvas of pixels) {
        canvas.width = canvas.height = 1;
      }
      geometry?.dispose();
      material?.dispose();
      scene.clear();
      renderer?.renderLists.dispose();
      idle = setTimeout(releaseIdleSwatchResources, 15000);
    }
  });
  work = result.catch(() => {});
  thumbnails.set(id, result);
  result.catch(() => thumbnails.delete(id));
  return result;
}

function releaseIdleSwatchResources() {
  environment?.dispose();
  environment = undefined;
  renderer?.renderLists.dispose();
  renderer?.setSize(1, 1, false);
  idle = undefined;
}
function disposeMaterialSwatchRenderer() {
  releaseIdleSwatchResources();
  renderer?.dispose();
  renderer?.forceContextLoss();
  renderer = undefined;
}
export async function disposeMaterialSwatches() {
  await work;
  if (idle) {
    clearTimeout(idle);
  }
  disposeMaterialSwatchRenderer();
  thumbnails.clear();
}
