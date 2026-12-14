import * as THREE from 'three';
import { CONFIG } from './config';

// Per-frame callback. `delta` is seconds elapsed since the previous frame
// (from THREE.Clock), needed e.g. to advance AnimationMixers.
export type Updater = (delta: number) => void;

export interface SceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  // Register a callback to run every animation frame; returns an unsubscribe fn.
  addUpdater: (fn: Updater) => () => void;
  // Invoked by the animation loop in main.ts each frame.
  runUpdaters: (delta: number) => void;
}

export function createScene(app: HTMLElement): SceneContext {
  const scene = new THREE.Scene();

  const updaters = new Set<Updater>();
  const addUpdater = (fn: Updater) => {
    updaters.add(fn);
    return () => updaters.delete(fn);
  };
  const runUpdaters = (delta: number) => {
    for (const fn of updaters) fn(delta);
  };

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.copy(CONFIG.cameraPos);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = CONFIG.exposure;
  app.appendChild(renderer.domElement);

  // The camera is fixed (no user orbiting); interactions.ts places and pans it.
  camera.lookAt(0, 0, 0);

  // Lights
  scene.add(
    new THREE.AmbientLight(
      CONFIG.ambientColor as THREE.ColorRepresentation,
      CONFIG.ambientIntensity,
    ),
  );
  const hemi = new THREE.HemisphereLight(
    CONFIG.hemiSkyColor as THREE.ColorRepresentation,
    CONFIG.hemiGroundColor as THREE.ColorRepresentation,
    CONFIG.hemiIntensity,
  );
  hemi.position.set(0, 8, 0);
  scene.add(hemi);
  const dirLight = new THREE.DirectionalLight(
    CONFIG.dirColor as THREE.ColorRepresentation,
    CONFIG.dirIntensity,
  );
  // Light from the left side of the screen (negative X)
  dirLight.position.set(-4, 6, 2);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  (dirLight.shadow as THREE.LightShadow & { radius?: number }).radius = 3;
  scene.add(dirLight);

  return { scene, camera, renderer, addUpdater, runUpdaters };
}
